#!/usr/bin/env bash
# Estado inicial de red de la Raspberry; no cambia la IP ni pide sudo.
set -euo pipefail
script=$(readlink -f -- "${BASH_SOURCE[0]}")
credential=/boot/firmware/casino-node.env
private_credential=/opt/casino-node/.env
runtime_node=/opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node
credential_helper=/opt/casino-node/scripts/release-upgrade.cjs
installed_package=/opt/casino-node/package.json
boot_package=/boot/firmware/casino-node/package.json
upgrade_transaction=/opt/.casino-node-upgrade
installed=/var/lib/casino-node-installed
installer=casino-node-firstboot.service
gateway=casino-node.service

fase() {
    local processes="${1:-}"
    if grep -Eq '(^| )(dpkg|dpkg-deb)( |$)' <<< "$processes"; then echo 'Instalando paquetes del sistema'
    elif grep -Eq '(^| )(apt|apt-get)( |$)' <<< "$processes"; then echo 'Descargando dependencias del sistema'
    elif grep -Eq '(^| )(curl|xz|tar)( |$)' <<< "$processes"; then echo 'Descargando/verificando Node.js'
    elif grep -Eq '(^| )(npm|npm ci|node-gyp)( |$)' <<< "$processes"; then echo 'Instalando dependencias de casino-node'
    elif grep -Eq '(^| )(gcc|cc1|cc1plus|g\+\+|make)( |$)' <<< "$processes"; then echo 'Compilando motor SAS y componentes'
    elif grep -Eq '(^| )(pcsc_scan|pkcheck|python3|udevadm)( |$)' <<< "$processes"; then echo 'Configurando RFID y pantalla'
    else echo 'Preparando componentes de casino-node'; fi
}

descendientes() {
    local pid="${1:-0}"
    [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 0
    ps -eo pid=,ppid=,comm= | awk -v root="$pid" '
        { parent[$1]=$2; name[$1]=$3 }
        END { found[root]=1; for (i=0;i<32;i++) {
            changed=0; for(p in parent) if(found[parent[p]]&&!found[p]) { found[p]=1; changed=1 }
            if(!changed) break
        } for(p in found) if(name[p]) printf "%s ",name[p] }'
}

propiedad() { systemctl show "$1" --property="$2" --value 2>/dev/null || true; }

direcciones_ip() {
    ip -4 -o addr show scope global 2>/dev/null | awk '{sub(/\/.*/,"",$4); printf "%s: %s\n",$2,$4}' || true
}

# Consultar el mismo permiso efimero que utiliza el kiosco. No se usa la
# credencial ni se supone que un servicio activo este autorizado.
autorizacion() {
    local port=''
    if [[ -r "$private_credential" ]]; then
        port=$(tr -d '\r' < "$private_credential" 2>/dev/null | awk -F= '$1=="PORT" && $2 ~ /^[0-9]+$/ {print $2; exit}' || true)
    fi
    port=${port:-3001}
    [[ "$port" =~ ^[0-9]{1,5}$ ]] && ((10#$port >= 1 && 10#$port <= 65535)) || port=3001
    curl --noproxy '*' --silent --fail --max-time 2 "http://127.0.0.1:$port/display/authorization" 2>/dev/null | python3 -c '
import json, sys
try:
    status = json.load(sys.stdin)
    if type(status.get("version")) is not int or status["version"] != 1:
        print("UNKNOWN")
    elif status.get("reason") == "AUTHORIZED" and all(status.get(key) is True for key in ("authorized", "canOperate", "fresh", "launchAllowed")):
        print("AUTHORIZED")
    else:
        print(status.get("reason", "UNKNOWN") if status.get("reason") in ("REGISTRATION_PENDING", "BACKEND_UNAVAILABLE", "BACKEND_AUTH_INVALID", "DIAGNOSTIC_UNAVAILABLE", "MACHINE_ASSIGNMENT_REQUIRED", "GATEWAY_NOT_AUTHORIZED", "WAITING_FOR_AUTHORIZATION", "HEARTBEAT_UNAVAILABLE", "HEARTBEAT_INVALID", "BACKEND_INSTANCE_REQUIRED", "AUTHORIZATION_EXPIRED") else "UNKNOWN")
except (ValueError, AttributeError, TypeError):
    print("UNAVAILABLE")
' 2>/dev/null || true
}

calibrando() {
    pgrep -u "$(id -u)" -f '(^|/)(python3|python3\.[0-9]+) /opt/casino-node/scripts/calibrar-pantalla\.py( |$)' >/dev/null 2>&1
}

kiosco_abierto() {
    pgrep -u "$(id -u)" -f '(^|/)(chromium|chromium-browser|chrome)( |$).*--user-data-dir=/opt/casino-node/data/display-profile( |$)' >/dev/null 2>&1
}

ceder_pantalla() {
    calibrando && return 0
    [[ -f "$installed" && $(propiedad "$gateway" ActiveState) == active && $(autorizacion) == AUTHORIZED ]] && kiosco_abierto
}

estado_gateway() {
    case "${1:-UNAVAILABLE}" in
        AUTHORIZED) printf 'GATEWAY INSTALADO AUTORIZADO\n\nEsperando apertura de Diamante.\n' ;;
        MACHINE_ASSIGNMENT_REQUIRED) printf 'PENDIENTE DE ASIGNACION\n\nRevisa Gateways en el servidor.\n' ;;
        GATEWAY_NOT_AUTHORIZED) printf 'PENDIENTE DE AUTORIZACION\n\nRevisa el diagnostico en Gateways.\n' ;;
        REGISTRATION_PENDING|WAITING_FOR_AUTHORIZATION) printf 'ESPERANDO REGISTRO O RESPUESTA DEL SERVIDOR\n\nGateway local activo; aun no autorizado.\n' ;;
        BACKEND_UNAVAILABLE|HEARTBEAT_UNAVAILABLE) printf 'SIN CONEXION CON EL BACKEND\n\nGateway local activo; reintentando conexion.\nRevisa la red, direccion y puerto del backend.\n' ;;
        BACKEND_AUTH_INVALID|HEARTBEAT_INVALID|BACKEND_INSTANCE_REQUIRED) printf 'RESPUESTA DEL BACKEND NO VERIFICADA\n\nGateway local activo; operacion no autorizada.\nRevisa la credencial y configuracion del servidor.\n' ;;
        DIAGNOSTIC_UNAVAILABLE) printf 'DIAGNOSTICO PENDIENTE\n\nGateway local activo; aun no autorizado.\nRevisa el diagnostico en Gateways.\n' ;;
        AUTHORIZATION_EXPIRED) printf 'SIN AUTORIZACION VIGENTE\n\nGateway local activo. Esperando nueva autorizacion.\n' ;;
        *) printf 'ESPERANDO RESPUESTA LOCAL\n\nServicio activo; autorizacion sin verificar.\n' ;;
    esac
}

version_paquete() {
    # Estos archivos son datos (posiblemente incompletos o ajenos), no codigo.
    # No publicar valores arbitrarios del paquete de arranque.
    python3 - "$1" <<'PY' 2>/dev/null || true
import json, re, sys
try:
    with open(sys.argv[1], encoding="utf-8") as file:
        info = json.load(file)
    version = info.get("version")
    if info.get("name") == "casino-node-gateway" and isinstance(version, str) and re.fullmatch(r"2\.0\.0-rc\.[0-9]{1,8}", version):
        print(version)
except (OSError, ValueError, AttributeError):
    pass
PY
}

estado_version() {
    local current="$1" available="$2"
    printf 'Version instalada (/opt): %s\n' "${current:-no verificada}"
    printf 'Paquete preparado (bootfs): %s\n' "${available:-no verificado}"
    if [[ -z "$current" ]]; then
        printf 'INSTALACION SIN VERIFICAR: falta la version local valida.\n'
    elif [[ -z "$available" && -e "$boot_package" ]]; then
        printf 'PAQUETE DE ARRANQUE NO VALIDO\nRevisa la preparacion de la microSD.\n'
    elif [[ -n "$available" && "$current" != "$available" ]]; then
        if (( 10#${available##*.} > 10#${current##*.} )); then
            printf 'ACTUALIZACION PENDIENTE: el paquete de bootfs aun no esta instalado.\n'
        else
            printf 'PAQUETE DE ARRANQUE ANTERIOR\nLa version local no se debe degradar.\n'
        fi
    fi
}

# El mismo comparador que usa el actualizador solo devuelve un estado.
# La credencial instalada y la preparada se leen sin publicar sus valores.
comparar_credencial() {
    if [[ ! -f "$credential" ]]; then
        printf missing
        return 0
    fi
    # El comparador pertenece a la version instalada. Nunca ejecutar el
    # preparado en bootfs ni el codigo de /opt (propiedad del usuario) como root.
    if [[ $(id -u) -eq 0 || ! -r "$private_credential" || ! -r "$credential" || ! -r "$credential_helper" ]] || ! command -v "$runtime_node" >/dev/null; then
        printf unavailable
        return 0
    fi
    local comparison
    comparison=$("$runtime_node" "$credential_helper" credencial-estado "$private_credential" "$credential" 2>/dev/null) || comparison=unavailable
    case "$comparison" in same|pending|different-device|invalid) printf '%s' "$comparison" ;; *) printf unavailable ;; esac
}

estado_credencial() {
    case "$1" in
        same) printf 'Credencial de arranque: coincide con la instalada.\n' ;;
        missing) printf 'No hay credencial de arranque preparada.\n' ;;
        pending)
            printf 'CREDENCIAL NUEVA PENDIENTE\nLa instalacion conserva su credencial anterior.\n' ;;
        different-device) printf 'CREDENCIAL DE OTRO DISPOSITIVO\nSe conserva la identidad instalada.\nPrepara la credencial de este equipo.\n' ;;
        invalid) printf 'CREDENCIAL NO VALIDA\nRevisa la credencial preparada y descargala desde Gateways.\n' ;;
        *) printf 'Credencial preparada: comprobacion pendiente.\n' ;;
    esac
}

recomendar_actualizador() {
    local prepared="$1" previous="$2" comparison="$3" account operation=''
    if [[ -z "$prepared" || -z "$previous" ]]; then return 0; fi
    if (( 10#${prepared##*.} < 10#${previous##*.} )); then return 0; fi
    case "$comparison" in
        pending) operation=' --reprovisionar' ;;
        same|missing) [[ "$prepared" != "$previous" || -e "$upgrade_transaction" ]] || return 0 ;;
        *) return 0 ;;
    esac
    account=$(propiedad "$gateway" User)
    if [[ ! "$account" =~ ^[a-z_][a-z0-9_-]{0,31}$ || "$account" == root ]]; then
        printf 'Aplica la actualizacion por SSH con el usuario local de Raspberry.\n'
        return 0
    fi
    printf 'Con un paquete de origen confiable, ejecuta por SSH:\nsudo bash /boot/firmware/casino-node/scripts/actualizar-casino-node.sh %s%s\n' "$account" "$operation"
    if [[ "$comparison" == pending ]]; then
        printf 'Confirma antes que la credencial pertenece a este equipo y que su IP es la correcta.\n'
    fi
}

motivo_error() {
    local log
    log=$(journalctl -u "$installer" -b -n 100 --no-pager --output=cat 2>/dev/null || true)
    log+=$'\n'$(tail -n 100 /boot/firmware/casino-instalacion.log 2>/dev/null || true)
    if grep -Eqi 'temporary failure resolving|could not resolve|network is unreachable|failed to fetch|curl: \([0-9]+\)' <<< "$log"; then echo 'Red, DNS o descarga de paquetes.'
    elif grep -Eqi 'no space left|not enough free space' <<< "$log"; then echo 'Espacio insuficiente en microSD.'
    elif grep -Eqi 'npm (ERR!|error)|node-gyp.*error' <<< "$log"; then echo 'Fallo en dependencias de Node.js.'
    elif grep -Eqi 'Falta casino-node.env|ConditionPathExists' <<< "$log"; then echo 'Revisar archivo casino-node.env.'
    elif grep -Eqi 'checksum|sha256sum.*FAILED' <<< "$log"; then echo 'Verificacion de descarga fallida.'
    elif grep -Eqi 'permission denied|permiso denegado|PCSC_' <<< "$log"; then echo 'Revisar permisos o lector RFID.'
    else echo 'Consultar el registro del instalador.'; fi
}

# Mostrar solo causas conocidas y generales, sin copiar lineas del journal.
# Un registro correcto posterior descarta el error de arranque anterior.
motivo_error_gateway() {
    local log last
    local args=(-u "$gateway" -b -n 100 --no-pager --output=cat)
    if [[ "${1:-}" == recent ]]; then args+=(--since '45 seconds ago'); fi
    log=$(journalctl "${args[@]}" 2>/dev/null || true)
    last=$(grep -Ei 'No se pudo iniciar el gateway:|\[APROVISIONAMIENTO\]|Gateway registrado correctamente:|Casino Gateway iniciado correctamente|Casino Gateway: esperando diagn|^Error: (Falta la variable|GATEWAY_|Cannot find|listen EADDRINUSE)' <<< "$log" | tail -n 1 || true)
    if [[ -z "$last" ]] || grep -Eqi 'Gateway registrado correctamente:|Casino Gateway iniciado correctamente|Casino Gateway: esperando diagn' <<< "$last"; then return 0; fi
    if grep -Eqi 'fetch failed|failed to fetch|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|network is unreachable|timed out|timeout' <<< "$last"; then
        printf 'Fallo de conexion con el servidor. Revisa red, direccion y puerto del backend.\n'
    elif grep -Eqi 'BACKEND_RESPONSE_SIGNATURE_INVALID|BACKEND_AUTH_REQUIRED|GATEWAY_SECRET_NOT_CONFIGURED|BACKEND_ORIGIN_NOT_ALLOWED|GATEWAY_IDENTITY_CONFLICT|Falta la variable|credencial' <<< "$last"; then
        printf 'Revisa la credencial y la direccion del backend.\n'
    else
        printf 'Consulta el registro del servicio casino-node.\n'
    fi
}

fase_registrada() {
    local last
    last=$(grep -E '^CASINO FASE: (Verificando credencial|Instalando dependencias del sistema|Preparando Node.js|Verificando paquete|Instalando dependencias Node.js|Compilando motor SAS|Configurando RFID y pantalla|Iniciando gateway|Instalacion terminada)$' /boot/firmware/casino-instalacion.log 2>/dev/null | tail -n 1 || true)
    if [[ -n "$last" ]]; then printf '%s\n' "$last"; fi
}

estado_instalacion() {
    local state sub result pid gateway_state loaded attempts
    state=$(propiedad "$installer" ActiveState)
    sub=$(propiedad "$installer" SubState)
    result=$(propiedad "$installer" Result)
    gateway_state=$(propiedad "$gateway" ActiveState)
    loaded=$(propiedad "$installer" LoadState)
    attempts=$(propiedad "$installer" NRestarts)
    if [[ -f "$installed" ]]; then
        local gateway_sub gateway_result gateway_attempts authorization gateway_error current prepared comparison
        gateway_sub=$(propiedad "$gateway" SubState)
        gateway_result=$(propiedad "$gateway" Result)
        gateway_attempts=$(propiedad "$gateway" NRestarts)
        current=$(version_paquete "$installed_package")
        prepared=$(version_paquete "$boot_package")
        comparison=$(comparar_credencial)
        printf 'INSTALACION LOCAL DETECTADA\n\n'
        estado_version "$current" "$prepared"
        estado_credencial "$comparison"
        if [[ -e "$upgrade_transaction" ]]; then
            printf 'ACTUALIZACION INTERRUMPIDA\nNo se opera con una instalacion incompleta.\n'
        fi
        recomendar_actualizador "$prepared" "$current" "$comparison"
        printf '\n'
        if [[ "$gateway_sub" == auto-restart || "$gateway_state" == failed || ( -n "$gateway_result" && "$gateway_result" != success && "$gateway_state" != active && "$gateway_state" != activating ) ]]; then
            gateway_error=$(motivo_error_gateway)
            printf 'ERROR DE GATEWAY\nEstado: %s (%s)\nResultado: %s\nReintentos del servicio: %s\n' "${gateway_state:-desconocido}" "${gateway_sub:-desconocido}" "${gateway_result:-desconocido}" "${gateway_attempts:-0}"
            printf '%s\n' "${gateway_error:-Consulta el registro del servicio casino-node.}"
        elif [[ "$gateway_state" == active ]]; then
            authorization=$(autorizacion)
            printf 'Servicio local: activo\n'
            # La respuesta estructurada actual tiene prioridad sobre el journal.
            # Para versiones anteriores, un mensaje reciente puede aportar
            # contexto, pero no convertir un proceso vivo en servicio caido.
            estado_gateway "$authorization"
            if [[ "$authorization" == AUTHORIZED && ( "$comparison" == pending || "$current" != "$prepared" && -n "$prepared" ) ]]; then
                printf 'La autorizacion corresponde a la configuracion instalada, no a los cambios preparados.\n'
            fi
            case "$authorization" in
                ''|UNKNOWN|UNAVAILABLE|WAITING_FOR_AUTHORIZATION)
                    gateway_error=$(motivo_error_gateway recent)
                    if [[ -n "$gateway_error" ]]; then printf '%s\n' "$gateway_error"; fi ;;
            esac
        else
            printf 'Gateway: %s\n' "${gateway_state:-desconocido}"
            printf 'Esperando que inicie casino-node.\n'
        fi
    elif [[ "$loaded" == not-found || -z "$loaded" ]]; then
        printf 'PENDIENTE\n\nServicio instalador no encontrado.\nRevisar preparacion de microSD.\n'
    elif [[ "$sub" == auto-restart || "$state" == failed || ( -n "$result" && "$result" != success && "$state" != activating ) ]]; then
        printf 'ERROR DE INSTALACION\n\nEstado: %s\nResultado: %s\nReintentos: %s\n' "${state:-desconocido}" "${result:-desconocido}" "${attempts:-0}"
        printf '%s\nEl instalador reintenta si falla.\n' "$(motivo_error)"
    elif [[ "$state" == activating || "$state" == active ]]; then
        pid=$(propiedad "$installer" MainPID)
        printf 'INSTALANDO...\n\n%s\n\nNo desconectes el equipo.\n' "$(fase "$(descendientes "$pid")")"
        fase_registrada
    else
        printf 'ESPERANDO INSTALACION\n\nEstado del servicio: %s\n' "${state:-desconocido}"
        printf 'Credencial encontrada.\nEsperando el servicio de arranque.\n'
    fi
}

instantanea() {
    local ips
    ips=$(direcciones_ip)
    printf 'Equipo: %s\n' "$(hostname)"
    if [[ -n "$ips" ]]; then
        printf 'Direcciones IP:\n%s\n' "$ips"
    else
        printf 'Esperando direccion IP. Conecta Ethernet o Wi-Fi.\n'
    fi
    if [[ $(propiedad ssh.service ActiveState) == active ]]; then
        printf 'SSH activo: usuario %s\n' "$(id -un)"
    else
        printf 'SSH: pendiente\n'
    fi
    if [[ -f "$credential" ]]; then printf 'Archivo .env de arranque: encontrado\n'; else printf 'Archivo .env de arranque: no encontrado\n'; fi
    printf '\n'
    if [[ ! -f "$credential" && ! -f "$installed" ]]; then
        printf 'Anota la IP y crea la credencial\nen Gateways del servidor.\n\nSin limite de tiempo.\n'
    else
        estado_instalacion
    fi
    if calibrando; then printf '\nCalibracion en curso.\n'; fi
    printf '\nActualizacion del estado: %s\n' "$(date +%H:%M:%S)"
}

directorio_estado() {
    local directory="${XDG_RUNTIME_DIR:-$HOME/.cache}/casino-ip-estado"
    mkdir -p -m 700 -- "$directory"
    printf '%s\n' "$directory"
}

guardar_estado() {
    local directory
    directory=$(directorio_estado)
    local temporary
    temporary=$(mktemp "$directory/estado.XXXXXX")
    instantanea > "$temporary"
    mv -f -- "$temporary" "$directory/estado.txt"
    cat -- "$directory/estado.txt"
}

mostrar_texto() {
    if [[ ! -t 0 ]]; then guardar_estado; return 0; fi
    while true; do
        printf '\033[H\033[2J'
        printf 'CASINOWALLET - ESTADO DE RASPBERRY\n\n'
        guardar_estado
        printf '\nEnter: salir al escritorio.\n'
        if read -r -t 4 _; then return 0; fi
    done
}

abrir_terminal() {
    if command -v lxterminal >/dev/null; then
        lxterminal --title='CasinoWallet - Estado de Raspberry' --command="/usr/bin/bash $script --texto"
    elif command -v x-terminal-emulator >/dev/null; then
        x-terminal-emulator -e /usr/bin/bash "$script" --texto
    else
        return 1
    fi
}

abrir_ventana() {
    local directory
    directory=$(directorio_estado)
    exec 8>"$directory/ventana.lock"
    flock -n 8 || return 0
    # Los escritorios que ejecutan XDG y labwc pueden invocar dos veces el
    # inicio automatico. La apertura manual sigue disponible tras cerrar.
    if [[ "${1:-}" == automatico && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
        local session
        session="${XDG_SESSION_ID:-${WAYLAND_DISPLAY:-${DISPLAY:-sesion}}}"
        session="${session//[^a-zA-Z0-9_.-]/_}"
        local opened="$directory/inicio-${session}"
        [[ ! -e "$opened" ]] || return 0
        : > "$opened"
    fi
    # El script de bootfs sigue siendo el punto de entrada de las tarjetas
    # anteriores. El modulo grafico vive con el paquete completo.
    local gui="$(dirname -- "$script")/casino-ip-estado.py"
    if [[ ! -f "$gui" ]]; then gui="$(dirname -- "$script")/casino-node/scripts/casino-ip-estado.py"; fi
    if [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
        if [[ -f "$gui" ]] && command -v python3 >/dev/null && python3 "$gui" "$script" 2> "$directory/ventana.log"; then
            return 0
        fi
        guardar_estado > /dev/null
        if abrir_terminal; then return 0; fi
    fi
    mostrar_texto
}

instalar_acceso_manual() {
    [[ $(id -u) -ne 0 && -n "$HOME" ]] || return 0
    local directory="$HOME/.local/share/applications"
    mkdir -p -- "$directory"
    local file="$directory/casino-ip-estado.desktop"
    if [[ ! -e "$file" && ! -L "$file" ]]; then
        printf '%s\n' '[Desktop Entry]' 'Type=Application' 'Name=CasinoWallet - Estado de Raspberry' \
            'Exec=/usr/bin/bash /boot/firmware/casino-ip-estado.sh --mostrar' 'Terminal=false' \
            'Icon=utilities-system-monitor' 'Categories=System;' > "$file"
    fi
}

main() {
case "${1:---mostrar}" in
    --mostrar|--mostrar-vigilado)
        instalar_acceso_manual || true
        abrir_ventana ;;
    --ventana)
        instalar_acceso_manual || true
        abrir_ventana automatico ;;
    --texto) mostrar_texto ;;
    --instantanea) guardar_estado ;;
    --instalar)
        [[ $(id -u) -ne 0 && -n "$HOME" ]] || { echo 'Ejecuta como usuario local de Raspberry.' >&2; exit 1; }
        directory="$HOME/.config/autostart"
        mkdir -p -- "$directory"
        file="$directory/casino-ip-estado.desktop"
        [[ ! -L "$file" ]] || { echo 'No se reemplaza un enlace simbolico.' >&2; exit 1; }
        content='[Desktop Entry]
Type=Application
Name=CasinoWallet - IP de Raspberry
Exec=/usr/bin/bash /boot/firmware/casino-ip-estado.sh --ventana
Terminal=false
NoDisplay=false'
        if [[ -f "$file" && $(cat -- "$file") != "$content" ]]; then
            echo 'Ya hay otra configuracion de estado IP; se conserva.' >&2; exit 1
        fi
        printf '%s\n' "$content" > "$file"
        instalar_acceso_manual
        if command -v labwc >/dev/null; then
            helper="$(dirname -- "$script")/rfid-pantalla-config.py"
            if [[ ! -f "$helper" ]]; then helper="$(dirname -- "$script")/casino-node/scripts/rfid-pantalla-config.py"; fi
            python3 "$helper" estado-arranque
        fi ;;
    --fase) fase "${2:-}" ;;
    --direcciones-ip) direcciones_ip ;;
    --estado-gateway) estado_gateway "${2:-}" ;;
    *) echo 'Uso: casino-ip-estado.sh [--mostrar|--instalar|--ventana]' >&2; exit 2 ;;
esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then main "$@"; fi
