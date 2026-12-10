import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import db from "../database/db.js";
import gatewayRepository from "./gateway.repository.js";
import gatewayEventsService from "./gatewayEvents.service.js";
import machineRepository from "./machine.repository.js";
import {
    managedGatewayConfig,
    gatewayProvisioningStatus,
    hasActiveGatewayOperations,
} from "./gatewayProvisioning.service.js";
import {
    privateIPv4,
    gatewayApiUrlForIp,
    validateGatewayApiUrl,
    gatewayNetworkVariables,
    gatewayReleaseVersion,
} from "./gatewayProvisioningDefaults.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const validSshUser = (value) =>
    typeof value === "string" && /^[a-z_][a-z0-9_-]{0,31}$/.test(value) && value !== "root";

const findProvisioning = (id) => db.prepare(`
    SELECT *
    FROM gateway_provisioning
    WHERE gateway_id = ?
`).get(id);

const findExecutable = (name) => {
    const candidates = [];
    if (process.platform === "win32") {
        const systemRoot = process.env.SystemRoot || "C:\\Windows";
        candidates.push(path.join(systemRoot, "System32", "OpenSSH", `${name}.exe`));
        candidates.push(`${name}.exe`);
    } else {
        candidates.push(`/usr/bin/${name}`, `/bin/${name}`, name);
    }
    for (const candidate of candidates) {
        if (path.isAbsolute(candidate)) {
            try {
                if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
            } catch {
                // Probar siguiente ruta.
            }
        }
    }
    const envPath = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    const filename = process.platform === "win32" ? `${name}.exe` : name;
    for (const dir of envPath) {
        const full = path.join(dir, filename);
        try {
            if (fs.existsSync(full) && fs.statSync(full).isFile()) return full;
        } catch {
            // Probar siguiente ruta.
        }
    }
    return null;
};

const readReleaseManifest = () => {
    const manifestPath = path.join(repoRoot, "scripts", "casino-node-release.json");
    if (!fs.existsSync(manifestPath)) return null;
    try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        const archivePath = path.join(repoRoot, manifest.filename);
        if (!fs.existsSync(archivePath)) return null;
        return { ...manifest, archivePath };
    } catch {
        return null;
    }
};

const probeTcpPort = (host, port, timeoutMs = 2000) => new Promise((resolve) => {
    const startedAt = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const finish = (result) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        resolve({ ...result, latencyMs: Date.now() - startedAt });
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish({ open: true, error: null }));
    socket.once("timeout", () => finish({ open: false, error: "Tiempo de espera agotado" }));
    socket.once("error", (error) => finish({ open: false, error: error.code || error.message }));
    socket.connect(port, host);
});

const probeGatewayHealth = async (host, port, timeoutMs = 2000) => {
    try {
        const response = await fetch(`http://${host}:${port}/api/health`, {
            method: "GET",
            redirect: "error",
            signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        const respondingAsCasinoNode =
            response.status === 200 ||
            (response.status === 401 && /BACKEND_AUTH_REQUIRED|gateway/i.test(text));
        return {
            httpStatus: response.status,
            respondingAsCasinoNode,
        };
    } catch (error) {
        return {
            httpStatus: null,
            respondingAsCasinoNode: false,
            error: error.code || error.message,
        };
    }
};

export const getGatewayInstallationPlan = (gatewayId) => {
    const id = Number(gatewayId);
    if (!Number.isSafeInteger(id) || id <= 0) throw failure("ID de gateway inválido.");
    const gateway = gatewayRepository.findById(id);
    if (!gateway) throw failure("Gateway no encontrado.", 404);
    const machine = machineRepository.findByGatewayId(id);
    const provisioning = gatewayProvisioningStatus(gateway, machine);
    const assignedIp = provisioning?.assignedIp ?? gateway.ip ?? gateway.last_ip ?? null;
    let detectedApiUrl = null;
    if (assignedIp && privateIPv4(assignedIp)) {
        try {
            detectedApiUrl = gatewayApiUrlForIp(assignedIp);
        } catch {
            detectedApiUrl = null;
        }
    }
    const release = readReleaseManifest();
    return {
        gatewayId: gateway.id,
        deviceId: gateway.device_id,
        managed: Boolean(provisioning),
        assignedIp,
        port: provisioning?.port ?? 3001,
        authorizationStatus: gateway.authorization_status,
        connectionStatus: gateway.connection_status,
        reportedAt: provisioning?.reportedAt ?? null,
        lastSeenAt: gateway.last_seen_at ?? null,
        ready: provisioning?.ready ?? false,
        missing: provisioning?.missing ?? [],
        hasActiveOperations: hasActiveGatewayOperations(id),
        releaseVersion: gatewayReleaseVersion,
        releaseArchiveAvailable: Boolean(release),
        sshBinaryAvailable: Boolean(findExecutable("ssh")),
        detectedApiUrl,
        machine: machine
            ? {
                  id: machine.id,
                  name: machine.name,
                  serialNumber: machine.serial_number,
                  zone: machine.zone,
                  manufacturer: machine.manufacturer,
              }
            : null,
    };
};

export const probeGatewayConnectivity = async (
    gatewayId,
    payload = {},
    { tcpProbe = probeTcpPort, healthProbe = probeGatewayHealth } = {},
) => {
    const plan = getGatewayInstallationPlan(gatewayId);
    const host = payload?.host ? String(payload.host).trim() : plan.assignedIp;
    const sshPort = payload?.sshPort !== undefined && payload?.sshPort !== "" ? Number(payload.sshPort) : 22;
    if (!privateIPv4(host)) throw failure("Indica una IPv4 privada válida de la Raspberry.");
    if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) throw failure("Puerto SSH inválido.");
    const gatewayPort = Number(plan.port || 3001);

    const [ssh, gatewayTcp] = await Promise.all([
        tcpProbe(host, sshPort, 2200),
        tcpProbe(host, gatewayPort, 2200),
    ]);
    let gatewayHealth = { httpStatus: null, respondingAsCasinoNode: false };
    if (gatewayTcp.open) {
        gatewayHealth = await healthProbe(host, gatewayPort, 2200);
    }

    let diagnosis;
    let suggestedAction = "wait";
    if (plan.reportedAt && plan.ready) {
        diagnosis = "La Raspberry ya está conectada y con diagnóstico completo. Puedes autorizarla en la pestaña Autorización.";
        suggestedAction = "authorize";
    } else if (gatewayTcp.open && !plan.reportedAt) {
        diagnosis =
            "casino-node ya está ejecutándose en esta Raspberry, pero aún no se reporta con esta credencial. " +
            "Si ya tenía casino-node instalado, cambiar /boot/firmware/casino-node.env no actualiza /opt/casino-node/.env automáticamente. " +
            "Aplica el reprovisionamiento por SSH desde esta pantalla para actualizarlo y reiniciarlo.";
        suggestedAction = "reprovision_ssh";
    } else if (ssh.open && !gatewayTcp.open) {
        diagnosis =
            "La Raspberry responde por SSH, pero casino-node aún no está escuchando en el puerto " +
            `${gatewayPort}. Puede estar instalándose todavía o detenido; puedes aplicar la credencial por SSH.`;
        suggestedAction = "reprovision_ssh";
    } else {
        diagnosis =
            `No se detectó respuesta en ${host} (SSH :${sshPort} ni casino-node :${gatewayPort}). ` +
            "Verifica que la Raspberry esté encendida en la misma subred LAN y que no haya una VPN activa bloqueando la red local.";
        suggestedAction = "check_network";
    }

    return {
        gatewayId: plan.gatewayId,
        deviceId: plan.deviceId,
        host,
        sshPort,
        gatewayPort,
        ssh,
        gatewayService: {
            ...gatewayTcp,
            httpStatus: gatewayHealth.httpStatus,
            respondingAsCasinoNode: gatewayHealth.respondingAsCasinoNode,
        },
        detectedApiUrl: plan.detectedApiUrl,
        reportedAt: plan.reportedAt,
        diagnosis,
        suggestedAction,
    };
};

const scrubSecrets = (text, secrets) => {
    let clean = String(text ?? "");
    for (const secret of secrets) {
        if (typeof secret === "string" && secret.length >= 4) {
            clean = clean.split(secret).join("[REDACTED]");
        }
    }
    return clean;
};

const createAskpassWrapper = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cw-askpass-"));
    try {
        fs.chmodSync(dir, 0o700);
    } catch {
        // En Windows los permisos ACL heredan del perfil del usuario.
    }
    const isWindows = process.platform === "win32";
    const file = path.join(dir, isWindows ? "askpass.cmd" : "askpass.sh");
    // El archivo nunca contiene ninguna contraseña: solo lee CW_SSH_AUTH_SECRET en memoria.
    const body = isWindows
        ? `@echo off\r\n"${process.execPath}" -e "process.stdout.write(process.env.CW_SSH_AUTH_SECRET || '')"\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" -e 'process.stdout.write(process.env.CW_SSH_AUTH_SECRET || "")'\n`;
    fs.writeFileSync(file, body, { mode: 0o700 });
    return {
        file,
        cleanup: () => {
            try {
                fs.rmSync(dir, { recursive: true, force: true });
            } catch {
                // Limpieza mejor esfuerzo.
            }
        },
    };
};

const runExternalCommand = (executable, args, { stdinData = null, env = process.env, timeoutMs = 45000 } = {}) =>
    new Promise((resolve) => {
        const child = spawn(executable, args, {
            env,
            stdio: ["pipe", "pipe", "pipe"],
            shell: false,
            windowsHide: true,
        });
        let stdout = "";
        let stderr = "";
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            try {
                child.kill("SIGTERM");
            } catch {
                // Ya terminó.
            }
        }, timeoutMs);
        child.stdout.on("data", (chunk) => {
            if (stdout.length < 32768) stdout += chunk.toString("utf8");
        });
        child.stderr.on("data", (chunk) => {
            if (stderr.length < 16384) stderr += chunk.toString("utf8");
        });
        child.once("error", (error) => {
            clearTimeout(timer);
            resolve({ code: -1, stdout, stderr: `${stderr}\n${error.message}`.trim(), timedOut });
        });
        child.once("close", (code) => {
            clearTimeout(timer);
            resolve({ code: code ?? -1, stdout, stderr, timedOut });
        });
        if (stdinData !== null) {
            child.stdin.write(stdinData);
        }
        child.stdin.end();
    });

export const buildRemoteReprovisionScript = ({
    deviceId,
    targetPort,
    apiUrl,
    envBase64,
    allowIdentityChange,
    remotePackagePath = "",
    expectedPackageSha256 = "",
    sudoPasswordBase64 = "",
}) => {
    const safeDeviceId = deviceId.replace(/[^a-zA-Z0-9_-]/g, "");
    const safePort = Number(targetPort);
    const safeApiUrl = apiUrl;
    const allowFlag = allowIdentityChange ? "1" : "0";
    const lines = [
        "set -Eeuo pipefail",
        "set +x",
        "umask 077",
        "WORK_DIR=$(mktemp -d /tmp/casino-reprovision.XXXXXX)",
        'cleanup() { rm -rf -- "$WORK_DIR"; }',
        "trap cleanup EXIT",
        'step() { printf "STEP|%s|%s|%s\\n" "$1" "$2" "$3"; }',
        `TARGET_DEVICE_ID='${safeDeviceId}'`,
        `TARGET_PORT='${safePort}'`,
        `TARGET_API_URL='${safeApiUrl.replace(/'/g, "")}'`,
        `ALLOW_IDENTITY_CHANGE='${allowFlag}'`,
        `REMOTE_PACKAGE='${remotePackagePath.replace(/'/g, "")}'`,
        `EXPECTED_SHA256='${expectedPackageSha256.replace(/'/g, "")}'`,
        'cat > "$WORK_DIR/new.env.b64" <<\'CW_ENV_EOF\'',
        envBase64,
        "CW_ENV_EOF",
        'base64 -d "$WORK_DIR/new.env.b64" > "$WORK_DIR/new.env"',
        'chmod 600 "$WORK_DIR/new.env"',
        'rm -f -- "$WORK_DIR/new.env.b64"',
        "",
        "SUDO_MODE=nopass",
        "if ! sudo -n true 2>/dev/null; then",
        sudoPasswordBase64
            ? `  cat > "$WORK_DIR/sp.b64" <<'CW_SP_EOF'\n${sudoPasswordBase64}\nCW_SP_EOF\n  base64 -d "$WORK_DIR/sp.b64" > "$WORK_DIR/sp"\n  chmod 600 "$WORK_DIR/sp"\n  rm -f -- "$WORK_DIR/sp.b64"\n  SUDO_MODE=pass`
            : '  step "sudo" "error" "La cuenta SSH requiere contraseña para sudo."\n  exit 12',
        "fi",
        "run_root() {",
        '  if [[ "$SUDO_MODE" == "pass" ]]; then',
        '    sudo -S -p "" "$@" < "$WORK_DIR/sp"',
        "  else",
        '    sudo -n "$@"',
        "  fi",
        "}",
        "",
        'if [[ ! -f /var/lib/casino-node-installed || ! -d /opt/casino-node ]]; then',
        '  if [[ -f /boot/firmware/casino-node/scripts/instalar-casino-node.sh ]]; then',
        '    run_root install -m 600 "$WORK_DIR/new.env" /boot/firmware/casino-node.env',
        '    step "check_install" "ok" "Primera instalación detectada; casino-node.env guardado en /boot/firmware/."',
        '    if systemctl list-unit-files casino-node-firstboot.service >/dev/null 2>&1; then',
        '      run_root systemctl enable --now --no-block casino-node-firstboot.service || true',
        '      step "firstboot" "ok" "Instalador automático casino-node-firstboot.service iniciado."',
        "    else",
        '      step "firstboot" "warn" "Credencial copiada a /boot/firmware/casino-node.env; reinicia la Raspberry para completar el primer arranque."',
        "    fi",
        "    exit 0",
        "  fi",
        '  step "check_install" "error" "No se encontró /opt/casino-node ni /boot/firmware/casino-node. Prepara la microSD primero."',
        "  exit 15",
        "fi",
        'step "check_install" "ok" "Instalación existente detectada en /opt/casino-node."',
        "",
        'SVC_USER=$(systemctl show casino-node.service --property=User --value 2>/dev/null || true)',
        'if [[ -z "$SVC_USER" || "$SVC_USER" == "root" ]]; then SVC_USER=$(stat -c %U /opt/casino-node); fi',
        'SVC_GROUP=$(id -gn "$SVC_USER")',
        'SVC_UID=$(id -u "$SVC_USER")',
        "",
        'if pgrep -u "$SVC_UID" -f "(^|/)(python3|python3\\.[0-9]+) /opt/casino-node/scripts/calibrar-pantalla\\.py( |$)" >/dev/null 2>&1; then',
        '  step "check_safety" "error" "Hay una calibración táctil en curso. Termínala antes de reprovisionar."',
        "  exit 18",
        "fi",
        'OLD_PORT=$(run_root awk -F= \'$1=="PORT" {gsub(/\\r/,"",$2); print $2; exit}\' /opt/casino-node/.env 2>/dev/null || true)',
        'OLD_PORT=${OLD_PORT:-3001}',
        'if systemctl is-active --quiet casino-node.service 2>/dev/null; then',
        '  DISP_STATE=$(curl --noproxy "*" --silent --fail --max-time 3 "http://127.0.0.1:${OLD_PORT}/display/state" 2>/dev/null | sed -n \'s/.*"state"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p\' || true)',
        '  case "$DISP_STATE" in',
        '    ""|idle|offline) ;;',
        '    *) step "check_safety" "error" "Hay una sesión de jugador activa en la pantalla (${DISP_STATE}). Finalízala antes de reprovisionar."; exit 19 ;;',
        "  esac",
        "fi",
        'step "check_safety" "ok" "Sin calibración ni sesión de jugador activa."',
        "",
        'OLD_DEVICE_ID=$(run_root awk -F= \'$1=="DEVICE_ID" {gsub(/\\r/,"",$2); print $2; exit}\' /opt/casino-node/.env 2>/dev/null || true)',
        'if [[ -n "$OLD_DEVICE_ID" && "$OLD_DEVICE_ID" != "$TARGET_DEVICE_ID" && "$ALLOW_IDENTITY_CHANGE" != "1" ]]; then',
        '  step "check_identity" "error" "La Raspberry tiene instalado ${OLD_DEVICE_ID} (distinto a ${TARGET_DEVICE_ID}). Activa la opción Permitir cambio de Device ID para confirmar."',
        "  exit 20",
        "fi",
        'if [[ -n "$OLD_DEVICE_ID" && "$OLD_DEVICE_ID" != "$TARGET_DEVICE_ID" ]]; then',
        '  step "check_identity" "ok" "Cambio de identidad confirmado (${OLD_DEVICE_ID} -> ${TARGET_DEVICE_ID})."',
        "else",
        '  step "check_identity" "ok" "Identidad verificada (${TARGET_DEVICE_ID})."',
        "fi",
        "",
        'STAMP=$(date -u +%Y%m%dT%H%M%SZ)',
        'BACKUP_DIR="/opt/casino-node/data/env-backups"',
        'run_root install -d -m 700 -o "$SVC_USER" -g "$SVC_GROUP" "$BACKUP_DIR"',
        'if run_root test -f /opt/casino-node/.env; then',
        '  run_root cp -p /opt/casino-node/.env "$BACKUP_DIR/.env.${STAMP}.bak"',
        '  run_root chmod 600 "$BACKUP_DIR/.env.${STAMP}.bak"',
        '  run_root chown "$SVC_USER:$SVC_GROUP" "$BACKUP_DIR/.env.${STAMP}.bak"',
        "fi",
        'if run_root test -f /boot/firmware/casino-node.env; then',
        '  run_root cp -p /boot/firmware/casino-node.env "$BACKUP_DIR/boot-casino-node.${STAMP}.bak"',
        '  run_root chmod 600 "$BACKUP_DIR/boot-casino-node.${STAMP}.bak"',
        '  run_root chown "$SVC_USER:$SVC_GROUP" "$BACKUP_DIR/boot-casino-node.${STAMP}.bak"',
        "fi",
        '# El vinculo de maquina (machine-binding.json) NUNCA se retira: es la evidencia que',
        '# permite al servidor nuevo ofrecer el traslado conciliado del historial SAS local.',
        '# Si una version anterior del asistente lo archivo, se restaura el respaldo mas reciente.',
        'if ! run_root test -f /opt/casino-node/data/machine-binding.json; then',
        '  LAST_BINDING=$(run_root sh -c "ls -1t $BACKUP_DIR/machine-binding.*.bak.json 2>/dev/null | head -n 1" || true)',
        '  if [[ -n "$LAST_BINDING" ]]; then',
        '    run_root cp -p "$LAST_BINDING" /opt/casino-node/data/machine-binding.json',
        '    run_root chmod 600 /opt/casino-node/data/machine-binding.json',
        '    run_root chown "$SVC_USER:$SVC_GROUP" /opt/casino-node/data/machine-binding.json',
        '    step "restore_binding" "ok" "Vinculo de maquina anterior restaurado para habilitar el traslado conciliado."',
        '  elif run_root test -f /opt/casino-node/data/aft-state-v2.sqlite; then',
        '    step "restore_binding" "warn" "No existe respaldo de machine-binding.json en env-backups y hay historial local SAS en aft-state-v2.sqlite."',
        '  fi',
        "fi",
        'step "backup_env" "ok" "Respaldo privado creado en /opt/casino-node/data/env-backups (diarios SAS conservados)."',
        "",
        "run_root systemctl stop casino-node.service || true",
        'run_root install -m 600 -o "$SVC_USER" -g "$SVC_GROUP" "$WORK_DIR/new.env" /opt/casino-node/.env',
        'if [[ -d /boot/firmware && -w /boot/firmware ]] || run_root test -d /boot/firmware; then',
        '  run_root install -m 600 "$WORK_DIR/new.env" /boot/firmware/casino-node.env || true',
        "fi",
        'step "apply_env" "ok" "Nueva credencial instalada en /opt/casino-node/.env y sincronizada en /boot/firmware/casino-node.env."',
        "",
        'if [[ -n "$REMOTE_PACKAGE" && -f "$REMOTE_PACKAGE" ]]; then',
        '  ACTUAL_SHA=$(sha256sum "$REMOTE_PACKAGE" | awk \'{print $1}\')',
        '  if [[ -n "$EXPECTED_SHA256" && "$ACTUAL_SHA" != "$EXPECTED_SHA256" ]]; then',
        '    rm -f -- "$REMOTE_PACKAGE"',
        '    step "update_package" "error" "La verificación SHA-256 del paquete casino-node falló."',
        "    exit 22",
        "  fi",
        '  PKG_STAGE="$WORK_DIR/pkg"',
        '  mkdir -p "$PKG_STAGE"',
        '  if command -v unzip >/dev/null 2>&1; then unzip -q "$REMOTE_PACKAGE" -d "$PKG_STAGE"; else python3 -m zipfile -e "$REMOTE_PACKAGE" "$PKG_STAGE"; fi',
        '  rm -f -- "$REMOTE_PACKAGE"',
        '  SRC="$PKG_STAGE/casino-node"',
        '  RUNTIME_NODE="/opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node"',
        '  if [[ -x "$RUNTIME_NODE" ]]; then',
        '    "$RUNTIME_NODE" "$SRC/scripts/release-upgrade.cjs" verify "$SRC" >/dev/null',
        "  fi",
        '  for entry in config display gateway modules routes scripts security tests app.js config.js package.json package-lock.json SHA256SUMS; do',
        '    if [[ -e "$SRC/$entry" ]]; then',
        '      run_root rm -rf -- "/opt/casino-node/$entry"',
        '      run_root cp -a -- "$SRC/$entry" "/opt/casino-node/$entry"',
        '      run_root chown -R "$SVC_USER:$SVC_GROUP" "/opt/casino-node/$entry"',
        "    fi",
        "  done",
        '  run_root sh -c "chmod 755 /opt/casino-node/scripts/*.sh /opt/casino-node/scripts/*.py 2>/dev/null || true"',
        '  if run_root test -d /boot/firmware/casino-node; then',
        '    for boot_file in casino-ip-estado.sh casino-instalar-con-estado.sh; do',
        '      if [[ -f "$SRC/scripts/$boot_file" ]]; then run_root cp -f -- "$SRC/scripts/$boot_file" "/boot/firmware/$boot_file"; fi',
        "    done",
        '    run_root cp -f -- "$SRC/scripts/casino-ip-estado.py" /boot/firmware/casino-node/scripts/casino-ip-estado.py || true',
        "  fi",
        '  step "update_package" "ok" "Paquete casino-node actualizado (incluye pantalla HTML de carga y estado en vivo)."',
        "fi",
        "",
        "run_root systemctl enable --now casino-node.service",
        "sleep 2.5",
        "if run_root systemctl is-active --quiet casino-node.service; then",
        '  step "restart_service" "ok" "Servicio casino-node.service activo con la nueva credencial."',
        "else",
        '  step "restart_service" "error" "casino-node.service no permaneció activo. Revisa journalctl -u casino-node.service."',
        "  exit 25",
        "fi",
        "",
        'if curl --noproxy "*" --silent --fail --max-time 4 "${TARGET_API_URL}/ping" >/dev/null 2>&1; then',
        '  step "verify_backend" "ok" "La Raspberry alcanzó correctamente al servidor (${TARGET_API_URL}/ping)."',
        "else",
        '  step "verify_backend" "warn" "casino-node arrancó, pero la Raspberry no pudo alcanzar ${TARGET_API_URL}/ping. Revisa red, firewall o VPN del servidor."',
        "fi",
    ];
    return lines.join("\n") + "\n";
};

export const parseRemoteSteps = (stdout) => {
    const steps = [];
    for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith("STEP|")) continue;
        const parts = line.split("|");
        if (parts.length < 4) continue;
        const [, key, status, ...rest] = parts;
        steps.push({
            key,
            status: ["ok", "warn", "error"].includes(status) ? status : "warn",
            detail: rest.join("|").trim(),
        });
    }
    return steps;
};

export const applyReprovisionViaSsh = async (
    gatewayId,
    payload = {},
    userId = null,
    { execCommand = runExternalCommand, executableFinder = findExecutable } = {},
) => {
    const id = Number(gatewayId);
    if (!Number.isSafeInteger(id) || id <= 0) throw failure("ID de gateway inválido.");
    const gateway = gatewayRepository.findById(id);
    const provisioningRow = findProvisioning(id);
    if (!gateway || !provisioningRow) throw failure("Gateway no aprovisionado.", 404);
    const managed = managedGatewayConfig(gateway.device_id);
    if (!managed?.secret) throw failure("No se encontró credencial administrada para este gateway.", 404);
    if (hasActiveGatewayOperations(id)) {
        throw failure("Hay sesiones, cargas o comandos pendientes; concilia antes de reprovisionar.", 409);
    }

    const sshUser = String(payload?.sshUser ?? "").trim();
    if (!validSshUser(sshUser)) {
        throw failure("Indica el usuario local de Raspberry Pi OS (por ejemplo: casino o pi; no root).");
    }
    const sshHost = payload?.sshHost ? String(payload.sshHost).trim() : provisioningRow.assigned_ip;
    if (!privateIPv4(sshHost)) throw failure("Indica una IPv4 privada válida de la Raspberry.");
    const sshPort = payload?.sshPort !== undefined && payload?.sshPort !== "" ? Number(payload.sshPort) : 22;
    if (!Number.isInteger(sshPort) || sshPort < 1 || sshPort > 65535) throw failure("Puerto SSH inválido.");
    const sshPassword = typeof payload?.sshPassword === "string" && payload.sshPassword.length > 0 ? payload.sshPassword : null;
    if (sshPassword && (sshPassword.length > 256 || /[\u0000\r\n]/.test(sshPassword))) {
        throw failure("Contraseña SSH inválida.");
    }

    const apiUrl = payload?.apiUrl
        ? validateGatewayApiUrl(String(payload.apiUrl).trim())
        : gatewayApiUrlForIp(provisioningRow.assigned_ip);
    const network = gatewayNetworkVariables(provisioningRow.assigned_ip, payload);
    const allowIdentityChange = payload?.allowIdentityChange === true;
    const updatePackage = payload?.updatePackage === true;

    const sshBin = executableFinder("ssh");
    if (!sshBin) {
        throw failure("El cliente OpenSSH (ssh) no está disponible en este servidor. Descarga el script automático para ejecutarlo manualmente.", 503);
    }
    let release = null;
    let scpBin = null;
    if (updatePackage) {
        release = readReleaseManifest();
        scpBin = executableFinder("scp");
        if (!release || !scpBin) {
            throw failure("El paquete casino-node o scp no está disponible en este servidor para actualizar el código.", 503);
        }
        const archiveSha = createHash("sha256").update(fs.readFileSync(release.archivePath)).digest("hex");
        if (archiveSha !== release.sha256) {
            throw failure("La integridad del archivo ZIP local de casino-node no coincide con el manifiesto.", 500);
        }
    }

    const envVariables = {
        DEVICE_ID: gateway.device_id,
        GATEWAY_SHARED_SECRET: managed.secret,
        GATEWAY_ASSIGNED_IP: provisioningRow.assigned_ip,
        PORT: String(provisioningRow.assigned_port || 3001),
        GATEWAY_PROVISIONING: "true",
        GATEWAY_VERSION: gatewayReleaseVersion,
        ...network,
        API_URL: apiUrl,
    };
    const envContent = Object.entries(envVariables).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";

    const baseSshOptions = [
        "-o", "ConnectTimeout=10",
        "-o", "StrictHostKeyChecking=accept-new",
        "-o", "ServerAliveInterval=10",
        "-o", "ServerAliveCountMax=3",
    ];
    if (!sshPassword) {
        baseSshOptions.push("-o", "BatchMode=yes");
    } else {
        baseSshOptions.push("-o", "NumberOfPasswordPrompts=1");
    }

    const askpass = sshPassword ? createAskpassWrapper() : null;
    const childEnv = sshPassword
        ? {
              ...process.env,
              SSH_ASKPASS: askpass.file,
              SSH_ASKPASS_REQUIRE: "force",
              DISPLAY: process.env.DISPLAY || "1",
              CW_SSH_AUTH_SECRET: sshPassword,
          }
        : { ...process.env };

    const secretsToScrub = [managed.secret, ...(sshPassword ? [sshPassword] : [])];
    const steps = [];
    let remotePackagePath = "";

    try {
        if (updatePackage && release && scpBin) {
            remotePackagePath = `/tmp/casino-node-release-${randomUUID()}.zip`;
            const scpArgs = [
                ...baseSshOptions,
                "-P", String(sshPort),
                release.archivePath,
                `${sshUser}@${sshHost}:${remotePackagePath}`,
            ];
            const upload = await execCommand(scpBin, scpArgs, { env: childEnv, timeoutMs: 90000 });
            if (upload.code !== 0) {
                const detail = scrubSecrets(upload.stderr || upload.stdout || "No se pudo subir el paquete por SCP.", secretsToScrub);
                steps.push({ key: "upload_package", status: "error", detail });
                gatewayEventsService.createGatewayEvent({
                    gatewayId: id,
                    eventType: "reprovision_ssh_failed",
                    description: JSON.stringify({ host: sshHost, sshUser, step: "upload_package", allowIdentityChange, updatePackage }),
                    userId,
                });
                return {
                    ok: false,
                    gatewayId: id,
                    deviceId: gateway.device_id,
                    host: sshHost,
                    sshUser,
                    apiUrl,
                    steps,
                    summary: /permission denied|publickey|authentication/i.test(detail)
                        ? "Autenticación SSH rechazada. Verifica usuario, contraseña o llave SSH de la Raspberry."
                        : "No se pudo transferir el paquete casino-node a la Raspberry.",
                    errorDetail: detail.slice(0, 400),
                };
            }
            steps.push({
                key: "upload_package",
                status: "ok",
                detail: `Paquete ${release.filename} transferido por SCP.`,
            });
        }

        const remoteScript = buildRemoteReprovisionScript({
            deviceId: gateway.device_id,
            targetPort: provisioningRow.assigned_port || 3001,
            apiUrl,
            envBase64: Buffer.from(envContent, "utf8").toString("base64"),
            allowIdentityChange,
            remotePackagePath,
            expectedPackageSha256: release?.sha256 || "",
            sudoPasswordBase64: sshPassword ? Buffer.from(sshPassword, "utf8").toString("base64") : "",
        });

        const sshArgs = [
            ...baseSshOptions,
            "-T",
            "-p", String(sshPort),
            `${sshUser}@${sshHost}`,
            "bash -s",
        ];
        const execResult = await execCommand(sshBin, sshArgs, {
            stdinData: remoteScript,
            env: childEnv,
            timeoutMs: updatePackage ? 120000 : 45000,
        });

        const safeStdout = scrubSecrets(execResult.stdout, secretsToScrub);
        const safeStderr = scrubSecrets(execResult.stderr, secretsToScrub);
        const parsedSteps = parseRemoteSteps(safeStdout);
        steps.push(...parsedSteps);

        const ok = execResult.code === 0 && !steps.some((item) => item.status === "error");
        let summary;
        if (ok) {
            const backendWarn = steps.find((item) => item.key === "verify_backend" && item.status === "warn");
            summary = backendWarn
                ? "Credencial aplicada en /opt/casino-node/.env y servicio reiniciado, pero revisa la conectividad hacia el servidor."
                : "Credencial aplicada en /opt/casino-node/.env y casino-node reiniciado correctamente. Esperando diagnóstico automático.";
        } else {
            const errorStep = steps.find((item) => item.status === "error");
            if (errorStep) {
                summary = errorStep.detail;
            } else if (execResult.timedOut) {
                summary = "La conexión SSH excedió el tiempo de espera. Verifica que la Raspberry responda en la red.";
            } else if (/permission denied|publickey|authentication/i.test(safeStderr)) {
                summary = "Autenticación SSH rechazada. Ingresa la contraseña correcta del usuario de la Raspberry o configura una llave SSH.";
            } else if (/connection refused|no route to host|timed out|could not resolve/i.test(safeStderr)) {
                summary = `No se pudo conectar por SSH a ${sshHost}:${sshPort}. Verifica red, SSH habilitado y VPN.`;
            } else {
                summary = "No se pudo completar el reprovisionamiento por SSH.";
            }
        }

        gatewayEventsService.createGatewayEvent({
            gatewayId: id,
            eventType: ok ? "reprovision_ssh_applied" : "reprovision_ssh_failed",
            description: JSON.stringify({
                host: sshHost,
                sshUser,
                allowIdentityChange,
                updatePackage,
                ok,
                steps: steps.map((item) => ({ key: item.key, status: item.status })),
            }),
            userId,
        });

        return {
            ok,
            gatewayId: id,
            deviceId: gateway.device_id,
            host: sshHost,
            sshUser,
            apiUrl,
            allowIdentityChange,
            updatePackage,
            steps,
            summary,
            errorDetail: ok ? null : safeStderr.slice(0, 400) || null,
        };
    } finally {
        askpass?.cleanup();
    }
};
