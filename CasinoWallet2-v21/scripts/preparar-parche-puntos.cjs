"use strict";
const fs=require("node:fs"),path=require("node:path"),{createHash,randomUUID}=require("node:crypto");
const {readCredential}=require("./preparar-microsd.cjs");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const previous={
    "gateway/display/playerDisplay.routes.js":"c754913599fc6b849645ce6a855909a2f6fcdd2c225a4825b2259bd6a0c0e7ce",
    "gateway/rfid/rfid.service.js":"e6697c51cae3168abbe3c93cc290e25f16bc8439be4b18275ceb5b278430e7d9",
    "display/index.html":"8cf27ff7b0a5591bb762ec2522bf25ba584e49bb73a8946d977cf1de6bceb7bf",
    "display/main.js":"6cc026622a2d5662ebf4b5b620bcb560ea29a937c4d8edf8fac92dae3af97406",
    "display/display.css":"3627ed523c3aed72990ac7886167a4cfceecb287e11ee19e54bd72d95ab9f894",
};
const files=[...Object.keys(previous),"gateway/display/loyaltyDisplay.service.js","display/LoyaltyScreen.js"];
const normalize=filename=>Buffer.from(fs.readFileSync(filename,"utf8").replace(/\r\n/g,"\n"));
try{
    const args=process.argv.slice(2),at=args.indexOf("--bootfs"),apply=args.includes("--aplicar");
    if(at<0||!args[at+1])throw Error("Indica --bootfs D:\\");
    const root=fs.realpathSync(args[at+1]);
    if(process.platform==="win32"&&(!/^[A-Z]:\\$/i.test(root)||root.toUpperCase()===(process.env.SystemDrive||"C:").toUpperCase()+"\\"))throw Error("Selecciona solamente bootfs.");
    const credential=readCredential(path.join(root,"casino-node.env"),{acceptedVersions:["2.0.0-rc.4"]});
    if(credential.deviceId!=="raspberry-casino-003")throw Error("Parche exclusivo de la Raspberry 003 verificada.");
    const statusFile=path.join(root,"casino-ip-estado.sh"),status=fs.readFileSync(statusFile),updated=normalize(path.join(__dirname,"casino-ip-estado.sh"));
    if(hash(status)!=="0b902dfd0edc1ac816d150cb47927b311e70944cb4af34e466385b2618c89436"&&!status.equals(updated))throw Error("Iniciador de calibración no reconocido.");
    const payload={},manifest=[];
    for(const file of files){if(previous[file]){const old=fs.readFileSync(path.join(root,"casino-node",file));if(hash(old)!==previous[file])throw Error("Archivo anterior distinto: "+file);payload[`old/${file}`]=old;}
        const replacement=normalize(path.join(__dirname,"..","casino-node",file));payload[`new/${file}`]=replacement;manifest.push(`${hash(replacement)}  ${file}`);}
    payload.SHA256SUMS=Buffer.from(manifest.join("\n")+"\n");payload["aplicar-usuario.sh"]=normalize(path.join(__dirname,"casino-parche-puntos.sh"));
    const folder=path.join(root,"casino-parche-puntos"),backup=statusFile+".antes-lealtad";
    for(const [file,bytes] of Object.entries(payload)){const dest=path.join(folder,file);if(fs.existsSync(dest)&&!fs.readFileSync(dest).equals(bytes))throw Error("Existe otra revisión: "+file);}
    if(apply){for(const [file,bytes] of Object.entries(payload)){const dest=path.join(folder,file);fs.mkdirSync(path.dirname(dest),{recursive:true});if(!fs.existsSync(dest))fs.writeFileSync(dest,bytes,{flag:"wx"});if(!fs.readFileSync(dest).equals(bytes))throw Error("No se pudo verificar "+file);}
        if(!status.equals(updated)){if(fs.existsSync(backup)&&!fs.readFileSync(backup).equals(status))throw Error("Respaldo distinto.");if(!fs.existsSync(backup))fs.writeFileSync(backup,status,{flag:"wx"});const staged=statusFile+`.${randomUUID()}.tmp`;fs.writeFileSync(staged,updated,{flag:"wx"});fs.renameSync(staged,statusFile);}
        if(!fs.readFileSync(statusFile).equals(updated))throw Error("No se verificó el iniciador.");}
    console.log(JSON.stringify({deviceId:credential.deviceId,apply,files,verified:true}));
}catch(error){console.error(error.message);process.exitCode=1;}
