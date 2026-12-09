import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import dotenv from "dotenv";

const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(backend,"..");
const local = address => ["127.0.0.1","::1","::ffff:127.0.0.1"].includes(address);
const ipv4 = address => address?.replace(/^::ffff:/,"");

// La aplicación conserva HMAC, sesión, CSRF, roles y reautenticación normales.
// Este filtro agrega aislamiento: no habilita RFID, depósitos, cargas, cambios
// de vinculación, ajustes de auditoría ni recuperación de otras sesiones.
export function maintenanceRequestAllowed({address, method, url, device}, config, resolutionLookup = () => null) {
    const route = String(url ?? "").split("?")[0];
    const endpoint = route.startsWith("/api/") ? route.slice(4) : route;
    if (local(address)) {
        if (["GET","HEAD"].includes(method)) return true;
        if (method !== "POST") return false;
        if (["/auth/signin","/auth/signout","/auth/reauthenticate","/audit/sync"].includes(endpoint)) return true;
        if ([`/recovery/sessions/${config.sessionId}/diagnose`,`/recovery/sessions/${config.sessionId}/settlement-preview`].includes(endpoint)) return true;
        const match = /^\/recovery\/settlements\/([a-zA-Z0-9-]{1,80})\/(approve|resume|release)$/.exec(endpoint);
        if (!match) return false;
        const resolution = resolutionLookup(match[1]);
        return resolution?.session_id === config.sessionId && resolution?.mode === "sas";
    }
    if (ipv4(address) !== config.gatewayIp) return false;
    if (method === "GET" && endpoint === "/health") return true;
    if (device !== config.deviceId || !route.startsWith("/gateway/")) return false;
    if (method === "GET") return endpoint === "/gateway/player-display" || /^\/gateway\/\d+\/commands\/pending$/.test(endpoint);
    if (method !== "POST") return false;
    return ["/gateway/register","/gateway/heartbeat","/gateway/provisioning/status","/gateway/meter-snapshots","/gateway/sas-events"].includes(endpoint) ||
        /^\/gateway\/commands\/\d+\/(processing|completed|failed|dispatch-report)$/.test(endpoint);
}

async function start({directory,port,sessionId,deviceId,gatewayIp}) {
    if (!Number.isSafeInteger(port) || port < 1024 || port > 65535 || !Number.isSafeInteger(sessionId) || sessionId < 1 ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,79}$/.test(deviceId ?? "") || !/^192\.168\.\d{1,3}\.\d{1,3}$/.test(gatewayIp ?? "")) throw new Error("Parámetros de mantenimiento inválidos.");
    if (process.env.CASINO_FINANCIAL_TEST === "1" || process.env.CASINO_ALLOW_CREATE_DB === "1") throw new Error("El mantenimiento real no utiliza simulación ni autoriza crear una base.");
    directory = fs.realpathSync(directory);
    if (path.dirname(directory) !== fs.realpathSync(path.join(root,"data")) || !path.basename(directory).startsWith("recuperacion-")) throw new Error("Directorío de recuperación no reconocido.");
    const manifest = JSON.parse(fs.readFileSync(path.join(directory,"preparacion.json"),"utf8"));
    const target = fs.realpathSync(path.join(directory,"casino_v20.sqlite"));
    const selectionPath = path.join(backend,"database.config.json");
    const selection = fs.readFileSync(selectionPath,"utf8");
    const selected = fs.realpathSync(path.resolve(backend,JSON.parse(selection).path));
    if (manifest.estado !== "PREPARADA_NO_ACTIVADA" || fs.realpathSync(manifest.target) !== target || target === selected ||
        fs.existsSync(path.join(directory,"PREPARACION_INCOMPLETA.txt")) || !fs.existsSync(`${target}.audit.sqlite`)) throw new Error("Pareja de recuperación no aprobada o seleccionada actualmente.");

    // Raíz independiente, de manera que el config normal del proyecto no se
    // toca. No se copia .env; las variables vigentes se leen en este proceso.
    const runtime = fs.mkdtempSync(path.join(directory,"runtime-"));
    const stagedBackend = path.join(runtime,"backend");
    fs.mkdirSync(stagedBackend);
    fs.cpSync(path.join(backend,"build"),path.join(stagedBackend,"build"),{recursive:true});
    fs.copyFileSync(path.join(backend,"package.json"),path.join(stagedBackend,"package.json"));
    fs.symlinkSync(path.join(backend,"node_modules"),path.join(stagedBackend,"node_modules"),process.platform === "win32" ? "junction" : "dir");
    fs.mkdirSync(path.join(runtime,"frontend"));
    fs.cpSync(path.join(root,"frontend","dist"),path.join(runtime,"frontend","dist"),{recursive:true});
    fs.writeFileSync(path.join(stagedBackend,"database.config.json"),JSON.stringify({schemaVersion:20,path:target})+"\n",{flag:"wx",mode:0o600});
    dotenv.config({path:path.join(backend,".env"),quiet:true});
    if (process.env.CASINO_FINANCIAL_TEST === "1" || process.env.CASINO_ALLOW_CREATE_DB === "1") throw new Error("Configuración de mantenimiento incompatible.");
    const db = (await import(pathToFileURL(path.join(stagedBackend,"build/database/db.js")).href)).default;
    const actualInstance = db.prepare("SELECT value FROM security_metadata WHERE key='instance_id'").pluck().get();
    const gateway = db.prepare("SELECT id FROM gateways WHERE device_id=?").get(deviceId);
    const session = db.prepare("SELECT s.id,s.status,m.gateway_id FROM machine_sessions s JOIN machines m ON m.id=s.machine_id WHERE s.id=?").get(sessionId);
    const credential = db.prepare("SELECT assigned_ip FROM gateway_credentials WHERE device_id=?").get(deviceId);
    if (actualInstance !== manifest.instance || !gateway || session?.gateway_id !== gateway.id || credential?.assigned_ip !== gatewayIp) throw new Error("La identidad, sesión o credencial no pertenecen a esta recuperación.");
    if (fs.readFileSync(selectionPath,"utf8") !== selection) throw new Error("Cambió el selector normal.");
    const app = (await import(pathToFileURL(path.join(stagedBackend,"build/app.js")).href)).default;
    const findResolution = db.prepare("SELECT session_id,mode FROM session_resolutions WHERE id=?");
    const config = {sessionId,deviceId,gatewayIp};
    const server = http.createServer((req,res) => {
        const address = req.socket.remoteAddress;
        if (local(address) && req.method === "GET" && req.url === "/maintenance/status") {
            const status = db.prepare("SELECT status,reconciliation_status FROM machine_sessions WHERE id=?").get(sessionId);
            const gatewayStatus = db.prepare("SELECT authorization_status,connection_status,last_seen_at FROM gateways WHERE id=?").get(gateway.id);
            const proposal = db.prepare("SELECT id,mode,status,last_error FROM session_resolutions WHERE session_id=?").get(sessionId) ?? null;
            res.writeHead(200,{"Content-Type":"application/json","Cache-Control":"no-store"});
            return res.end(JSON.stringify({ok:true,instanceId:actualInstance,sessionId,session:status,gateway:gatewayStatus,proposal}));
        }
        if (!maintenanceRequestAllowed({address,method:req.method,url:req.url,device:req.headers["x-gateway-device"]},config,id=>findResolution.get(id))) {
            res.writeHead(403,{"Content-Type":"application/json","Cache-Control":"no-store"});
            return res.end(JSON.stringify({ok:false,message:"MANTENIMIENTO: solicitud no permitida."}));
        }
        app(req,res);
    });
    server.on("error",error=>{console.error("Servidor de recuperación no iniciado:",error.message);process.exitCode=1;db.close();});
    server.listen(port,"0.0.0.0",()=>console.log(`RECUPERACION_LISTA http://127.0.0.1:${port}/operacionesSas.html · sesión ${sessionId} · NO se iniciaron trabajadores automáticos.`));
    const stop = () => server.close(()=>db.close());
    process.once("SIGINT",stop); process.once("SIGTERM",stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const [directory,port,sessionId,deviceId,gatewayIp,...extra]=process.argv.slice(2);
    if (!directory || extra.length) {
        console.error("Uso: node backend/scripts/iniciar_recuperacion_controlada.mjs DIRECTORIO PUERTO SESION DEVICE_ID IP_RASPBERRY");
        process.exitCode=1;
    } else start({directory,port:Number(port),sessionId:Number(sessionId),deviceId,gatewayIp}).catch(error=>{console.error("RECUPERACION NO INICIADA:",error.message);process.exitCode=1;});
}
