const escapeHtml = (value) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");

const sanitizeFileToken = (value) =>
    String(value ?? "gateway").replace(/[^a-zA-Z0-9_-]/g, "_");

export const formatEnvVariables = (variables) =>
    Object.entries(variables ?? {})
        .map(([key, value]) => `${key}=${value}`)
        .join("\n") + "\n";

export const buildMicrosdCommand = ({
    drive = "E:\\",
    sshUser = "casino",
    configFile = "casino-node.env",
    tft = false,
} = {}) => {
    const cleanUser = String(sshUser || "casino").trim() || "casino";
    const cleanDrive = String(drive || "E:\\").trim() || "E:\\";
    const cleanConfig = String(configFile || "casino-node.env").trim() || "casino-node.env";
    return `npm run preparar:microsd -- --bootfs ${cleanDrive} --usuario ${cleanUser} --config ${cleanConfig}${tft ? " --pantalla-tft" : ""} --aplicar`;
};

export const buildBashReprovisionScript = ({
    deviceId,
    ip,
    port = 3001,
    apiUrl = "",
    envContent,
    sshUser = "casino",
    sshPort = 22,
    allowIdentityChange = false,
} = {}) => {
    const base64Env = btoa(unescape(encodeURIComponent(envContent || "")));
    return [
        "#!/usr/bin/env bash",
        `# Reprovisionamiento automatico para ${deviceId || "gateway"} (${ip || ""})`,
        "set -Eeuo pipefail",
        `RPI_USER="${sshUser || "casino"}"`,
        `RPI_HOST="${ip || ""}"`,
        `RPI_PORT="${Number(sshPort) || 22}"`,
        `ALLOW_ID_CHANGE="${allowIdentityChange ? "1" : "0"}"`,
        `TARGET_DEVICE_ID="${deviceId || ""}"`,
        `TARGET_API_URL="${apiUrl || ""}"`,
        `ENV_B64="${base64Env}"`,
        "",
        'echo "Conectando por SSH a ${RPI_USER}@${RPI_HOST}:${RPI_PORT}..."',
        'ssh -p "$RPI_PORT" "${RPI_USER}@${RPI_HOST}" "bash -s" <<REMOTE_EOF',
        "set -Eeuo pipefail",
        "umask 077",
        'WORK=$(mktemp -d /tmp/casino-reprov.XXXXXX)',
        'trap "rm -rf -- \\"$WORK\\"" EXIT',
        `printf '%s' '${base64Env}' | base64 -d > "\$WORK/new.env"`,
        'chmod 600 "$WORK/new.env"',
        'SVC_USER=$(systemctl show casino-node.service --property=User --value 2>/dev/null || id -un)',
        'SVC_GROUP=$(id -gn "$SVC_USER")',
        'OLD_ID=$(sudo awk -F= \'$1=="DEVICE_ID"{gsub(/\\r/,"",$2);print $2;exit}\' /opt/casino-node/.env 2>/dev/null || true)',
        `if [[ -n "\$OLD_ID" && "\$OLD_ID" != "${deviceId || ""}" && "${allowIdentityChange ? "1" : "0"}" != "1" ]]; then`,
        '  echo "ERROR: La Raspberry tiene instalado $OLD_ID. Vuelve a generar el script permitiendo cambio de Device ID." >&2',
        "  exit 20",
        "fi",
        'STAMP=$(date -u +%Y%m%dT%H%M%SZ)',
        'sudo install -d -m 700 -o "$SVC_USER" -g "$SVC_GROUP" /opt/casino-node/data/env-backups',
        'sudo test -f /opt/casino-node/.env && sudo cp -p /opt/casino-node/.env "/opt/casino-node/data/env-backups/.env.${STAMP}.bak" || true',
        `if ! sudo test -f /opt/casino-node/data/machine-binding.json; then`,
        '  LAST=$(sudo sh -c "ls -1t /opt/casino-node/data/env-backups/machine-binding.*.bak.json 2>/dev/null | head -n 1" || true)',
        '  [[ -n "$LAST" ]] && sudo cp -p "$LAST" /opt/casino-node/data/machine-binding.json && sudo chown "$SVC_USER:$SVC_GROUP" /opt/casino-node/data/machine-binding.json',
        "fi",
        "sudo systemctl stop casino-node.service || true",
        'sudo install -m 600 -o "$SVC_USER" -g "$SVC_GROUP" "$WORK/new.env" /opt/casino-node/.env',
        'sudo test -d /boot/firmware && sudo install -m 600 "$WORK/new.env" /boot/firmware/casino-node.env || true',
        "sudo systemctl enable --now casino-node.service",
        "sleep 2",
        "sudo systemctl is-active casino-node.service",
        apiUrl ? `curl --noproxy '*' --silent --fail --max-time 4 "${apiUrl}/ping" && echo "Backend alcanzable"` : 'echo "Listo"',
        "REMOTE_EOF",
        `echo "Listo: ${deviceId || "gateway"} (${port}) reprovisionado."`,
        "",
    ].join("\n");
};

export const buildPowerShellReprovisionScript = ({
    deviceId,
    ip,
    apiUrl = "",
    envContent,
    sshUser = "casino",
    sshPort = 22,
    allowIdentityChange = false,
} = {}) => {
    const base64Env = btoa(unescape(encodeURIComponent(envContent || "")));
    const remoteScript = [
        "set -Eeuo pipefail",
        "umask 077",
        'WORK=$(mktemp -d /tmp/casino-reprov.XXXXXX)',
        'trap "rm -rf -- \\"$WORK\\"" EXIT',
        `printf '%s' '${base64Env}' | base64 -d > "$WORK/new.env"`,
        'chmod 600 "$WORK/new.env"',
        'SVC_USER=$(systemctl show casino-node.service --property=User --value 2>/dev/null || id -un)',
        'SVC_GROUP=$(id -gn "$SVC_USER")',
        'OLD_ID=$(sudo awk -F= \'$1=="DEVICE_ID"{gsub(/\\r/,"",$2);print $2;exit}\' /opt/casino-node/.env 2>/dev/null || true)',
        `if [[ -n "$OLD_ID" && "$OLD_ID" != "${deviceId || ""}" && "${allowIdentityChange ? "1" : "0"}" != "1" ]]; then`,
        '  echo "ERROR: La Raspberry tiene instalado $OLD_ID. Marca cambio de Device ID para continuar." >&2',
        "  exit 20",
        "fi",
        'STAMP=$(date -u +%Y%m%dT%H%M%SZ)',
        'sudo install -d -m 700 -o "$SVC_USER" -g "$SVC_GROUP" /opt/casino-node/data/env-backups',
        'sudo test -f /opt/casino-node/.env && sudo cp -p /opt/casino-node/.env "/opt/casino-node/data/env-backups/.env.${STAMP}.bak" || true',
        `if ! sudo test -f /opt/casino-node/data/machine-binding.json; then`,
        '  LAST=$(sudo sh -c "ls -1t /opt/casino-node/data/env-backups/machine-binding.*.bak.json 2>/dev/null | head -n 1" || true)',
        '  [[ -n "$LAST" ]] && sudo cp -p "$LAST" /opt/casino-node/data/machine-binding.json && sudo chown "$SVC_USER:$SVC_GROUP" /opt/casino-node/data/machine-binding.json',
        "fi",
        "sudo systemctl stop casino-node.service || true",
        'sudo install -m 600 -o "$SVC_USER" -g "$SVC_GROUP" "$WORK/new.env" /opt/casino-node/.env',
        'sudo test -d /boot/firmware && sudo install -m 600 "$WORK/new.env" /boot/firmware/casino-node.env || true',
        "sudo systemctl enable --now casino-node.service",
        "sleep 2",
        "sudo systemctl is-active casino-node.service",
        apiUrl ? `curl --noproxy '*' --silent --fail --max-time 4 "${apiUrl}/ping" | head -c 200; echo ""` : 'echo "OK"',
    ].join("\n");
    const remoteScriptB64 = btoa(unescape(encodeURIComponent(remoteScript)));
    return [
        `# Reprovisionamiento automatico para ${deviceId || "gateway"} (${ip || ""})`,
        '$ErrorActionPreference = "Stop"',
        `$RpiUser = "${sshUser || "casino"}"`,
        `$RpiHost = "${ip || ""}"`,
        `$RpiPort = ${Number(sshPort) || 22}`,
        `$Payload = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String("${remoteScriptB64}"))`,
        'Write-Host "Aplicando credencial en $RpiUser@$RpiHost (puerto $RpiPort)..." -ForegroundColor Cyan',
        '$Payload | ssh -T -p $RpiPort "$RpiUser@$RpiHost" "bash -s"',
        'if ($LASTEXITCODE -ne 0) { Write-Error "No se pudo completar el reprovisionamiento (codigo $LASTEXITCODE)."; exit $LASTEXITCODE }',
        'Write-Host "Credencial aplicada y casino-node.service reiniciado. Revisa Gateways." -ForegroundColor Green',
        "",
    ].join("\r\n");
};

const downloadTextFile = (filename, content, mime = "text/plain;charset=utf-8") => {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const copyText = async (text) => {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
    }
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.appendChild(helper);
    helper.select();
    const ok = document.execCommand("copy");
    helper.remove();
    return ok;
};

const STEP_LABELS = {
    upload_package: "Transferencia de paquete casino-node",
    restore_binding: "Restauración del vínculo de máquina",
    check_install: "Verificación de instalación en Raspberry",
    firstboot: "Arranque de instalador automático",
    sudo: "Permisos administrativos (sudo)",
    check_safety: "Validación de sesión y calibración",
    check_identity: "Verificación de Device ID",
    backup_env: "Respaldo de credencial anterior",
    apply_env: "Instalación de /opt/casino-node/.env",
    update_package: "Actualización de código y pantalla HTML",
    restart_service: "Reinicio de casino-node.service",
    verify_backend: "Prueba de enlace Raspberry → Servidor",
};

export default class GatewayInstallationPanel {
    constructor({
        gateway,
        apiUrl,
        fetchImpl,
        alertModal,
        canAdmin = true,
        freshCredentials = null,
        onGatewayUpdated = () => {},
        onOpenDiagnostic = () => {},
        onOpenAuthorization = () => {},
    }) {
        this.gateway = gateway;
        this.apiUrl = apiUrl;
        this.fetchImpl = fetchImpl;
        this.alertModal = alertModal;
        this.canAdmin = canAdmin;
        this.freshCredentials = freshCredentials;
        this.onGatewayUpdated = onGatewayUpdated;
        this.onOpenDiagnostic = onOpenDiagnostic;
        this.onOpenAuthorization = onOpenAuthorization;
        this.plan = null;
        this.probeResult = null;
        this.reprovisionResult = null;
        this.mode = "reprovision";
        this.container = null;
        this.fastPollTimer = null;
        this.formState = {
            sshUser: "casino",
            sshHost: gateway?.provisioning?.assignedIp || gateway?.ip || "",
            sshPort: "22",
            apiUrl: freshCredentials?.variables?.API_URL || "",
            allowIdentityChange: true,
            updatePackage: true,
            microsdDrive: "E:\\",
            microsdTft: false,
        };
    }

    destroy() {
        if (this.fastPollTimer) {
            window.clearInterval(this.fastPollTimer);
            this.fastPollTimer = null;
        }
    }

    updateGateway(gateway) {
        this.gateway = gateway;
        if (!this.container || !this.container.isConnected) {
            this.destroy();
            return;
        }
        this.renderStepper();
        if (gateway?.provisioning?.reportedAt && this.fastPollTimer) {
            this.destroy();
            const liveBanner = this.container.querySelector("[data-install-live-connected]");
            if (liveBanner) {
                liveBanner.hidden = false;
            }
        }
    }

    async render(targetContainer) {
        this.destroy();
        this.container = document.createElement("section");
        this.container.className = "gw-install";
        this.container.dataset.gatewayInstallationPanel = String(this.gateway.id);
        targetContainer.replaceChildren(this.container);
        this.container.innerHTML = `<p class="gw-install__loading">Consultando estado de instalación de ${escapeHtml(this.gateway.device_id)}...</p>`;
        await this.loadPlan();
    }

    async loadPlan() {
        try {
            const response = await this.fetchImpl(`${this.apiUrl}/gateway/${this.gateway.id}/installation`);
            const body = await response.json();
            if (!response.ok) throw new Error(body.message || "No se pudo consultar el estado de instalación.");
            this.plan = body.data;
            if (!this.formState.sshHost && this.plan.assignedIp) {
                this.formState.sshHost = this.plan.assignedIp;
            }
            if (!this.formState.apiUrl && this.plan.detectedApiUrl) {
                this.formState.apiUrl = this.plan.detectedApiUrl;
            }
            if (!this.plan.releaseArchiveAvailable) {
                this.formState.updatePackage = false;
            }
            this.renderFull();
        } catch (error) {
            this.container.innerHTML = `<p class="gw-install__error">${escapeHtml(error.message)}</p>`;
        }
    }

    getStepsState() {
        const prov = this.gateway?.provisioning;
        const managed = Boolean(prov || this.plan?.managed);
        const reported = Boolean(prov?.reportedAt || this.plan?.reportedAt);
        const ready = Boolean(prov?.ready || this.plan?.ready);
        const authorized = this.gateway?.authorization_status === "authorized";
        return [
            {
                num: 1,
                label: "Credencial",
                state: managed ? "done" : "active",
                hint: managed ? (prov?.assignedIp || this.plan?.assignedIp || "Creada") : "Pendiente",
            },
            {
                num: 2,
                label: "Instalar en Raspberry",
                state: reported ? "done" : (this.reprovisionResult?.ok ? "done" : "active"),
                hint: reported ? "Conectada" : (this.reprovisionResult?.ok ? "Aplicada · esperando reporte" : "Pendiente"),
            },
            {
                num: 3,
                label: "Diagnóstico",
                state: ready ? "done" : (reported ? "active" : "pending"),
                hint: ready ? "Completo" : (reported ? "Faltan datos/checks" : "Sin reporte"),
            },
            {
                num: 4,
                label: "Pantalla Diamante",
                state: authorized ? "done" : (ready ? "active" : "pending"),
                hint: authorized ? "Aprobada y operando" : (ready ? "Lista para aprobar" : "Pendiente"),
            },
        ];
    }

    renderStepper() {
        const host = this.container?.querySelector("[data-install-stepper]");
        if (!host) return;
        const steps = this.getStepsState();
        host.innerHTML = steps
            .map(
                (step) => `
                <div class="gw-install__step gw-install__step--${step.state}">
                    <span class="gw-install__step-num">${step.state === "done" ? "✓" : step.num}</span>
                    <div class="gw-install__step-copy">
                        <strong>${escapeHtml(step.label)}</strong>
                        <span>${escapeHtml(step.hint)}</span>
                    </div>
                </div>`,
            )
            .join("");
    }

    renderFull() {
        if (!this.container || !this.plan) return;
        const p = this.plan;
        const hasFresh = Boolean(this.freshCredentials?.variables);
        const envContent = hasFresh ? formatEnvVariables(this.freshCredentials.variables) : "";

        this.container.innerHTML = `
            <div class="gw-install__stepper" data-install-stepper></div>

            <div class="gw-install__banner gw-install__banner--success" data-install-live-connected ${p.reportedAt ? "" : "hidden"}>
                <div>
                    <strong>${p.ready ? "Raspberry lista para aprobar" : "Raspberry conectada con el servidor"}</strong>
                    <p>${
                        p.ready
                            ? "Todos los diagnósticos pasaron. Al autorizarla, su pantalla HTML pasará automáticamente a la interfaz Diamante."
                            : "La Raspberry ya está enviando diagnósticos al servidor. Revisa el detalle en Diagnóstico o Datos de máquina."
                    }</p>
                </div>
                <div class="gw-install__banner-actions">
                    <button type="button" class="gw-install__btn gw-install__btn--ghost" data-go-diagnostic>Ver diagnóstico</button>
                    <button type="button" class="gw-install__btn gw-install__btn--primary" data-go-auth>Ir a Autorización</button>
                </div>
            </div>

            ${
                !p.managed
                    ? `<div class="gw-install__card">
                        <h3>Gateway sin aprovisionamiento administrado</h3>
                        <p>Este gateway se registró mediante configuración manual anterior. Crea una nueva credencial desde el botón <strong>Crear credencial de Raspberry</strong> para usar el asistente automatizado.</p>
                      </div>`
                    : `
            <div class="gw-install__summary-bar">
                <div class="gw-install__meta-chip">
                    <span>Device ID</span>
                    <strong>${escapeHtml(p.deviceId)}</strong>
                </div>
                <div class="gw-install__meta-chip">
                    <span>IP asignada</span>
                    <strong>${escapeHtml(p.assignedIp || "Sin IP")}:${escapeHtml(p.port)}</strong>
                </div>
                <div class="gw-install__meta-chip">
                    <span>Backend detectado</span>
                    <strong>${escapeHtml(p.detectedApiUrl || "Indicar manualmente")}</strong>
                </div>
                <div class="gw-install__meta-chip">
                    <span>Paquete</span>
                    <strong>v${escapeHtml(p.releaseVersion)}</strong>
                </div>
            </div>

            <div class="gw-install__probe-card">
                <div class="gw-install__probe-head">
                    <div>
                        <h4>Comprobar conectividad de red con la Raspberry</h4>
                        <p>Verifica si el servidor alcanza SSH (:22) y si <code>casino-node</code> ya está corriendo en la Raspberry.</p>
                    </div>
                    <button type="button" class="gw-install__btn gw-install__btn--secondary" data-probe-btn ${!this.canAdmin ? "disabled" : ""}>
                        Probar conexión ahora
                    </button>
                </div>
                <div class="gw-install__probe-result" data-probe-result></div>
            </div>

            <div class="gw-install__mode-tabs" role="tablist">
                <button type="button" role="tab" class="gw-install__mode-tab ${this.mode === "reprovision" ? "gw-install__mode-tab--active" : ""}" data-mode="reprovision">
                    Raspberry ya instalada (Reprovisionar por SSH)
                </button>
                <button type="button" role="tab" class="gw-install__mode-tab ${this.mode === "new_sd" ? "gw-install__mode-tab--active" : ""}" data-mode="new_sd">
                    Raspberry nueva (MicroSD limpia)
                </button>
            </div>

            <div class="gw-install__pane" data-pane="reprovision" ${this.mode === "reprovision" ? "" : "hidden"}>
                <div class="gw-install__callout">
                    <strong>¿Por qué usar reprovisionamiento automático?</strong>
                    <p>Cuando una Raspberry ya tenía <code>casino-node</code> instalado, reemplazar <code>/boot/firmware/casino-node.env</code> en la microSD no actualiza automáticamente <code>/opt/casino-node/.env</code> por seguridad. Este asistente respalda la configuración previa, actualiza <code>/opt/casino-node/.env</code> y <code>/boot/firmware/casino-node.env</code>, conserva los diarios SAS y reinicia el servicio en un solo paso.</p>
                </div>

                ${
                    p.hasActiveOperations
                        ? `<div class="gw-install__banner gw-install__banner--warn">
                            <strong>Operación activa detectada:</strong> Hay sesiones, cargas o comandos pendientes en este gateway. Concilia antes de reprovisionar.
                           </div>`
                        : ""
                }

                <form class="gw-install__form" data-ssh-form>
                    <label>
                        IP de la Raspberry
                        <input name="sshHost" required value="${escapeHtml(this.formState.sshHost)}" placeholder="192.168.1.106" autocomplete="off" />
                    </label>
                    <label>
                        Usuario SSH de Raspberry
                        <input name="sshUser" required value="${escapeHtml(this.formState.sshUser)}" placeholder="casino" pattern="[a-z_][a-z0-9_\\-]{0,31}" autocomplete="off" />
                    </label>
                    <label>
                        Puerto SSH
                        <input name="sshPort" type="number" min="1" max="65535" required value="${escapeHtml(this.formState.sshPort)}" />
                    </label>
                    <label>
                        Contraseña SSH (opcional si usas llave)
                        <input name="sshPassword" type="password" placeholder="Contraseña del usuario en Raspberry" autocomplete="new-password" />
                        <small>Solo se usa en memoria durante esta conexión; nunca se guarda ni se registra.</small>
                    </label>
                    <label class="gw-install__full">
                        URL del backend para la Raspberry (API_URL)
                        <input name="apiUrl" type="url" required value="${escapeHtml(this.formState.apiUrl)}" placeholder="http://192.168.1.104:5000/gateway" />
                    </label>
                    <label class="gw-install__check gw-install__full">
                        <input type="checkbox" name="allowIdentityChange" ${this.formState.allowIdentityChange ? "checked" : ""} />
                        <span><strong>Permitir cambio de Device ID (base nueva / reutilizar Raspberry)</strong> — reemplaza <code>/opt/casino-node/.env</code> aunque tuviera otro Device ID. Conserva el vínculo de máquina y los diarios SAS para que Diagnóstico ofrezca el <em>traslado conciliado</em> a esta base.</span>
                    </label>
                    <label class="gw-install__check gw-install__full">
                        <input type="checkbox" name="updatePackage" ${this.formState.updatePackage ? "checked" : ""} ${!p.releaseArchiveAvailable ? "disabled" : ""} />
                        <span><strong>Actualizar también paquete casino-node (v${escapeHtml(p.releaseVersion)})</strong> — instala la nueva pantalla HTML de carga y estado en vivo en la Raspberry.</span>
                    </label>
                    <div class="gw-install__actions gw-install__full">
                        <button type="submit" class="gw-install__btn gw-install__btn--primary" data-ssh-submit ${!this.canAdmin || p.hasActiveOperations || !p.sshBinaryAvailable ? "disabled" : ""}>
                            Aplicar credencial y reiniciar casino-node por SSH
                        </button>
                        <button type="button" class="gw-install__btn gw-install__btn--secondary" data-rotate-btn ${!this.canAdmin || p.hasActiveOperations ? "disabled" : ""}>
                            ${hasFresh ? "Regenerar / rotar credencial" : "Rotar credencial y generar scripts locales"}
                        </button>
                    </div>
                </form>

                ${
                    !p.sshBinaryAvailable
                        ? `<p class="gw-install__warn-text">El cliente OpenSSH no se detectó en el servidor; usa los scripts descargables (.ps1 / .sh) abajo.</p>`
                        : ""
                }

                <div class="gw-install__steps-output" data-ssh-output></div>
            </div>

            <div class="gw-install__pane" data-pane="new_sd" ${this.mode === "new_sd" ? "" : "hidden"}>
                <div class="gw-install__sd-guide">
                    <ol class="gw-install__olist">
                        <li>
                            <strong>Prepara la imagen en Raspberry Pi Imager</strong>
                            <p>Graba Raspberry Pi OS (64-bit) configurando el usuario local (por ejemplo <code>casino</code>) y habilitando SSH.</p>
                        </li>
                        <li>
                            <strong>Descarga el archivo <code>casino-node.env</code></strong>
                            <p>${
                                hasFresh
                                    ? "Tu credencial recién generada está lista abajo para descarga inmediata."
                                    : "Por seguridad, la clave secreta solo se muestra una vez. Si no conservas el archivo .env, usa el botón <em>Rotar credencial</em> para emitir una nueva."
                            }</p>
                        </li>
                        <li>
                            <strong>Ejecuta el preparador de microSD en tu PC</strong>
                            <div class="gw-install__sd-inputs">
                                <label>Unidad bootfs <input type="text" data-sd-drive value="${escapeHtml(this.formState.microsdDrive)}" placeholder="E:\\" /></label>
                                <label>Usuario Pi <input type="text" data-sd-user value="${escapeHtml(this.formState.sshUser)}" placeholder="casino" /></label>
                                <label class="gw-install__check"><input type="checkbox" data-sd-tft ${this.formState.microsdTft ? "checked" : ""} /> <span>Pantalla TFT GPIO 3.5"</span></label>
                            </div>
                            <div class="gw-install__code-row">
                                <code data-sd-command>${escapeHtml(buildMicrosdCommand({ drive: this.formState.microsdDrive, sshUser: this.formState.sshUser, tft: this.formState.microsdTft }))}</code>
                                <button type="button" class="gw-install__btn gw-install__btn--ghost" data-copy-sd>Copiar</button>
                            </div>
                        </li>
                        <li>
                            <strong>Enciende la Raspberry y aprueba en Gateways</strong>
                            <p>La Raspberry mostrará la pantalla HTML de carga Diamante con el avance de instalación, IP y diagnóstico. Al aprobarla en <strong>Autorización</strong>, pasará automáticamente a la interfaz del jugador.</p>
                        </li>
                    </ol>
                </div>
            </div>

            ${
                hasFresh
                    ? `<div class="gw-install__credentials-box" data-fresh-credentials>
                        <div class="gw-install__credentials-head">
                            <div>
                                <h4>Credencial generada (entrega única)</h4>
                                <p>Guárdala de forma privada o usa los scripts automáticos de un solo clic. Esta clave no volverá a mostrarse al cerrar el modal.</p>
                            </div>
                            <div class="gw-install__credentials-btns">
                                <button type="button" class="gw-install__btn gw-install__btn--primary" data-dl-env>Descargar casino-node.env</button>
                                <button type="button" class="gw-install__btn gw-install__btn--secondary" data-dl-ps1>Script automático Windows (.ps1)</button>
                                <button type="button" class="gw-install__btn gw-install__btn--ghost" data-dl-sh>Script Linux / Mac (.sh)</button>
                            </div>
                        </div>
                        <textarea class="gw-install__env-preview" readonly rows="8">${escapeHtml(envContent)}</textarea>
                    </div>`
                    : ""
            }
            `
            }
        `;

        this.renderStepper();
        this.renderProbeResult();
        this.renderSshResult();
        this.bindEvents();
    }

    renderProbeResult() {
        const host = this.container?.querySelector("[data-probe-result]");
        if (!host) return;
        if (!this.probeResult) {
            host.innerHTML = "";
            return;
        }
        const r = this.probeResult;
        host.innerHTML = `
            <div class="gw-install__probe-chips">
                <span class="gw-install__badge gw-install__badge--${r.ssh?.open ? "ok" : "error"}">
                    SSH :${escapeHtml(r.sshPort)} — ${r.ssh?.open ? `Activo (${r.ssh.latencyMs} ms)` : `Cerrado (${escapeHtml(r.ssh?.error || "sin respuesta")})`}
                </span>
                <span class="gw-install__badge gw-install__badge--${r.gatewayService?.open ? "ok" : "warn"}">
                    casino-node :${escapeHtml(r.gatewayPort)} — ${
                        r.gatewayService?.open
                            ? r.gatewayService.respondingAsCasinoNode
                                ? `Ejecutándose (HTTP ${r.gatewayService.httpStatus})`
                                : `Puerto abierto (${r.gatewayService.latencyMs} ms)`
                            : "No responde"
                    }
                </span>
            </div>
            <p class="gw-install__probe-diagnosis">${escapeHtml(r.diagnosis)}</p>
        `;
    }

    renderSshResult() {
        const host = this.container?.querySelector("[data-ssh-output]");
        if (!host) return;
        if (!this.reprovisionResult) {
            host.innerHTML = "";
            return;
        }
        const r = this.reprovisionResult;
        const items = (r.steps || [])
            .map(
                (step) => `
                <li class="gw-install__result-item gw-install__result-item--${escapeHtml(step.status)}">
                    <span class="gw-install__result-icon">${step.status === "ok" ? "✓" : step.status === "warn" ? "!" : "✕"}</span>
                    <div>
                        <strong>${escapeHtml(STEP_LABELS[step.key] || step.key)}</strong>
                        <p>${escapeHtml(step.detail)}</p>
                    </div>
                </li>`,
            )
            .join("");
        host.innerHTML = `
            <div class="gw-install__banner gw-install__banner--${r.ok ? "success" : "error"}">
                <div>
                    <strong>${r.ok ? "Reprovisionamiento aplicado" : "No se completó el reprovisionamiento"}</strong>
                    <p>${escapeHtml(r.summary)}</p>
                    ${r.errorDetail ? `<pre class="gw-install__stderr">${escapeHtml(r.errorDetail)}</pre>` : ""}
                </div>
            </div>
            ${items ? `<ul class="gw-install__result-list">${items}</ul>` : ""}
        `;
    }

    startFastPoll() {
        this.destroy();
        let ticks = 0;
        this.fastPollTimer = window.setInterval(async () => {
            ticks++;
            if (!this.container?.isConnected || ticks > 12) {
                this.destroy();
                return;
            }
            try {
                const response = await this.fetchImpl(`${this.apiUrl}/gateway/${this.gateway.id}`);
                const body = await response.json();
                if (response.ok && body.data?.gateway) {
                    this.gateway = body.data.gateway;
                    this.plan = {
                        ...this.plan,
                        reportedAt: this.gateway.provisioning?.reportedAt ?? null,
                        ready: this.gateway.provisioning?.ready ?? false,
                        missing: this.gateway.provisioning?.missing ?? [],
                    };
                    this.onGatewayUpdated(this.gateway);
                    this.updateGateway(this.gateway);
                }
            } catch {
                // Reintento silencioso.
            }
        }, 3000);
    }

    bindEvents() {
        this.container.querySelector("[data-go-diagnostic]")?.addEventListener("click", () => {
            this.destroy();
            this.onOpenDiagnostic();
        });
        this.container.querySelector("[data-go-auth]")?.addEventListener("click", () => {
            this.destroy();
            this.onOpenAuthorization();
        });

        for (const tab of this.container.querySelectorAll("[data-mode]")) {
            tab.addEventListener("click", () => {
                this.mode = tab.dataset.mode;
                this.renderFull();
            });
        }

        const probeBtn = this.container.querySelector("[data-probe-btn]");
        probeBtn?.addEventListener("click", async () => {
            const sshForm = this.container.querySelector("[data-ssh-form]");
            const host = sshForm?.elements.sshHost?.value?.trim() || this.formState.sshHost;
            const sshPort = Number(sshForm?.elements.sshPort?.value || this.formState.sshPort || 22);
            probeBtn.disabled = true;
            probeBtn.textContent = "Probando conexión…";
            try {
                const response = await this.fetchImpl(`${this.apiUrl}/gateway/${this.gateway.id}/installation/probe`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ host, sshPort }),
                });
                const body = await response.json();
                if (!response.ok) throw new Error(body.message || "No se pudo probar la conexión.");
                this.probeResult = body.data;
                this.renderProbeResult();
            } catch (error) {
                this.alertModal.open(error.message);
            } finally {
                probeBtn.disabled = false;
                probeBtn.textContent = "Probar conexión ahora";
            }
        });

        const sshForm = this.container.querySelector("[data-ssh-form]");
        sshForm?.addEventListener("submit", async (event) => {
            event.preventDefault();
            const submitBtn = sshForm.querySelector("[data-ssh-submit]");
            const values = new FormData(sshForm);
            this.formState.sshHost = String(values.get("sshHost") || "").trim();
            this.formState.sshUser = String(values.get("sshUser") || "").trim();
            this.formState.sshPort = String(values.get("sshPort") || "22").trim();
            this.formState.apiUrl = String(values.get("apiUrl") || "").trim();
            this.formState.allowIdentityChange = values.get("allowIdentityChange") === "on";
            this.formState.updatePackage = values.get("updatePackage") === "on";
            const sshPassword = String(values.get("sshPassword") || "");

            submitBtn.disabled = true;
            submitBtn.textContent = this.formState.updatePackage
                ? "Aplicando credencial y actualizando paquete por SSH…"
                : "Aplicando credencial por SSH…";
            try {
                const response = await this.fetchImpl(`${this.apiUrl}/gateway/${this.gateway.id}/reprovision/ssh`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        sshHost: this.formState.sshHost,
                        sshUser: this.formState.sshUser,
                        sshPort: Number(this.formState.sshPort),
                        sshPassword: sshPassword || undefined,
                        apiUrl: this.formState.apiUrl,
                        allowIdentityChange: this.formState.allowIdentityChange,
                        updatePackage: this.formState.updatePackage,
                    }),
                });
                const body = await response.json();
                if (!response.ok && !body.data?.steps) {
                    throw new Error(body.message || "No se pudo ejecutar el reprovisionamiento.");
                }
                this.reprovisionResult = body.data;
                if (sshForm.elements.sshPassword) sshForm.elements.sshPassword.value = "";
                this.renderSshResult();
                this.renderStepper();
                if (body.data?.ok) {
                    this.startFastPoll();
                }
            } catch (error) {
                this.alertModal.open(error.message);
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = "Aplicar credencial y reiniciar casino-node por SSH";
            }
        });

        const rotateBtn = this.container.querySelector("[data-rotate-btn]");
        rotateBtn?.addEventListener("click", async () => {
            const sshFormEl = this.container.querySelector("[data-ssh-form]");
            const apiUrlValue = sshFormEl?.elements.apiUrl?.value?.trim() || this.formState.apiUrl;
            const ipValue = sshFormEl?.elements.sshHost?.value?.trim() || this.formState.sshHost;
            rotateBtn.disabled = true;
            rotateBtn.textContent = "Generando credencial…";
            try {
                const response = await this.fetchImpl(`${this.apiUrl}/gateway/${this.gateway.id}/reprovision/credentials`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        ip: ipValue || undefined,
                        apiUrl: apiUrlValue || undefined,
                    }),
                });
                const body = await response.json();
                if (!response.ok) throw new Error(body.message || "No se pudo rotar la credencial.");
                this.freshCredentials = body.data;
                this.formState.apiUrl = body.data.variables?.API_URL || this.formState.apiUrl;
                this.formState.sshHost = body.data.ip || this.formState.sshHost;
                this.plan.reportedAt = null;
                this.plan.ready = false;
                this.reprovisionResult = null;
                this.renderFull();
                this.alertModal.open("Credencial rotada. Aplícala ahora por SSH o descarga los archivos antes de cerrar esta ventana.");
            } catch (error) {
                this.alertModal.open(error.message);
                rotateBtn.disabled = false;
                rotateBtn.textContent = "Rotar credencial y generar scripts locales";
            }
        });

        const updateSdCmd = () => {
            const drive = this.container.querySelector("[data-sd-drive]")?.value || "E:\\";
            const user = this.container.querySelector("[data-sd-user]")?.value || "casino";
            const tft = Boolean(this.container.querySelector("[data-sd-tft]")?.checked);
            this.formState.microsdDrive = drive;
            this.formState.sshUser = user;
            this.formState.microsdTft = tft;
            const codeEl = this.container.querySelector("[data-sd-command]");
            if (codeEl) codeEl.textContent = buildMicrosdCommand({ drive, sshUser: user, tft });
        };
        this.container.querySelector("[data-sd-drive]")?.addEventListener("input", updateSdCmd);
        this.container.querySelector("[data-sd-user]")?.addEventListener("input", updateSdCmd);
        this.container.querySelector("[data-sd-tft]")?.addEventListener("change", updateSdCmd);
        this.container.querySelector("[data-copy-sd]")?.addEventListener("click", async (event) => {
            const code = this.container.querySelector("[data-sd-command]")?.textContent || "";
            await copyText(code);
            event.currentTarget.textContent = "Copiado ✓";
            setTimeout(() => {
                if (event.currentTarget) event.currentTarget.textContent = "Copiar";
            }, 1800);
        });

        if (this.freshCredentials?.variables) {
            const envContent = formatEnvVariables(this.freshCredentials.variables);
            const deviceToken = sanitizeFileToken(this.freshCredentials.deviceId || this.gateway.device_id);
            const scriptOpts = () => ({
                deviceId: this.freshCredentials.deviceId || this.gateway.device_id,
                ip: this.formState.sshHost || this.freshCredentials.ip,
                port: this.freshCredentials.port,
                apiUrl: this.freshCredentials.variables.API_URL || this.formState.apiUrl,
                envContent,
                sshUser: this.container.querySelector('[name="sshUser"]')?.value?.trim() || this.formState.sshUser,
                sshPort: Number(this.container.querySelector('[name="sshPort"]')?.value || this.formState.sshPort || 22),
                allowIdentityChange: Boolean(this.container.querySelector('[name="allowIdentityChange"]')?.checked ?? this.formState.allowIdentityChange),
            });
            this.container.querySelector("[data-dl-env]")?.addEventListener("click", () => {
                downloadTextFile("casino-node.env", envContent);
            });
            this.container.querySelector("[data-dl-ps1]")?.addEventListener("click", () => {
                downloadTextFile(`reprovisionar-${deviceToken}.ps1`, buildPowerShellReprovisionScript(scriptOpts()));
            });
            this.container.querySelector("[data-dl-sh]")?.addEventListener("click", () => {
                downloadTextFile(`reprovisionar-${deviceToken}.sh`, buildBashReprovisionScript(scriptOpts()));
            });
        }
    }
}
