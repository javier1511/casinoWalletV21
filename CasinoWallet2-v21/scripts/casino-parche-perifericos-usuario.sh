#!/usr/bin/env bash
# Actualización local ejecutada por la cuenta propietaria de casino-node.
# No usa sudo, no modifica permisos del sistema ni lee datos financieros.
set -Eeuo pipefail
umask 077
project=/opt/casino-node
patch=/boot/firmware/casino-parche-perifericos
marker="$project/data/.perifericos-rc4-p1"
[[ $(id -un) == casino && $(id -u) -ne 0 ]] || { echo 'Cuenta local no reconocida.'; exit 1; }
[[ ! -e "$marker" ]] || { echo 'La correccion ya fue aplicada.'; exit 0; }
[[ -f /var/lib/casino-node-installed && -f "$project/.env" && -f /boot/firmware/casino-node.env && ! -e "$project/data/machine-binding.json" ]] || { echo 'La instalacion no es una unidad pendiente sin asignacion operativa.'; exit 1; }
cmp -s "$project/.env" /boot/firmware/casino-node.env || { echo 'La configuracion no coincide.'; exit 1; }
[[ $(realpath "$project") == "$project" && $(stat -c %u "$project") == "$(id -u)" ]] || exit 1
files=(scripts/labwc_calibration.py gateway/provisioning/hardware.service.js gateway/provisioning/provisioning.service.js)
(cd "$patch/new"; sha256sum -c "$patch/SHA256SUMS")
for file in "${files[@]}"; do
    [[ -f "$project/$file" && ! -L "$project/$file" && $(realpath "$project/$file") == "$project/$file" ]] || exit 1
    cmp -s "$project/$file" "$patch/old/$file" || cmp -s "$project/$file" "$patch/new/$file" || { echo 'Archivo local distinto: se conserva.'; exit 1; }
done
echo 'Aplicando correccion de calibracion y RFID...'
for file in "${files[@]}"; do
    if ! cmp -s "$project/$file" "$patch/new/$file"; then
        temporary=$(mktemp "$project/$file.casino-p1.XXXXXX")
        install -m 0644 "$patch/new/$file" "$temporary"
        mv -f -- "$temporary" "$project/$file"
    fi
    cmp -s "$project/$file" "$patch/new/$file"
done
# Reinicia exclusivamente el proceso de la aplicación que pertenece a la
# propia cuenta casino; systemd lo vuelve a iniciar por Restart=always.
pid=$(systemctl show casino-node.service -p MainPID --value || true)
if [[ "$pid" =~ ^[1-9][0-9]*$ && -d "/proc/$pid" ]]; then
    [[ $(stat -c %u "/proc/$pid") == "$(id -u)" ]] || { echo 'PID no pertenece a casino.'; exit 1; }
    mapfile -d '' -t command < "/proc/$pid/cmdline"
    [[ ${#command[@]} -eq 2 && ${command[0]} == /opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node && ${command[1]} == /opt/casino-node/app.js ]] || { echo 'Proceso de gateway no reconocido.'; exit 1; }
    kill -TERM "$pid"
fi
printf '%s\n' 'Correccion de perifericos RC4 aplicada.' > "$marker"
echo 'Correccion instalada. Esperando nuevo diagnostico.'
