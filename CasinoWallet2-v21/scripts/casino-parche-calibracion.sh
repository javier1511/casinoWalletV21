#!/usr/bin/env bash
# Actualización local del calibrador, sin modificar credenciales ni datos SAS.
set -Eeuo pipefail
umask 077
project=/opt/casino-node
patch=/boot/firmware/casino-parche-calibracion
marker="$project/data/.calibracion-persistente"
[[ $(id -un) == casino && $(id -u) -ne 0 ]] || { echo 'Cuenta local no reconocida.'; exit 1; }
[[ ! -e "$marker" ]] || { echo 'La actualizacion ya fue aplicada.'; exit 0; }
[[ -f /var/lib/casino-node-installed && -f "$project/.env" && -f /boot/firmware/casino-node.env ]] || { echo 'Casino-node no esta instalado.'; exit 1; }
cmp -s "$project/.env" /boot/firmware/casino-node.env || { echo 'La configuracion no coincide.'; exit 1; }
[[ $(realpath "$project") == "$project" && $(stat -c %u "$project") == "$(id -u)" ]] || exit 1
files=(gateway/provisioning/hardware.service.js scripts/calibrar-pantalla.py scripts/diagnostico-perifericos.mjs)
(cd "$patch/new"; sha256sum -c "$patch/SHA256SUMS")
for file in "${files[@]}"; do
    [[ -f "$project/$file" && ! -L "$project/$file" && $(realpath "$project/$file") == "$project/$file" ]] || exit 1
    cmp -s "$project/$file" "$patch/old/$file" || cmp -s "$project/$file" "$patch/new/$file" || { echo "Archivo local distinto: $file. Se conserva."; exit 1; }
done
for file in "${files[@]}"; do
    if ! cmp -s "$project/$file" "$patch/new/$file"; then
        temporary=$(mktemp "$project/$file.calibracion.XXXXXX")
        install -m "$(stat -c %a "$project/$file")" "$patch/new/$file" "$temporary"
        mv -f -- "$temporary" "$project/$file"
    fi
    cmp -s "$project/$file" "$patch/new/$file"
done
printf '%s\n' 'Calibracion persistente instalada. Reinicio pendiente.' > "$marker"
echo 'La calibracion existente se conserva.'
