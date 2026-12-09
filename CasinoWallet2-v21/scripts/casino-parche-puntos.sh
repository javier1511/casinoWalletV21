#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
project=/opt/casino-node
patch=/boot/firmware/casino-parche-puntos
marker="$project/data/.lealtad-rc7"
[[ $(id -un) == casino && $(id -u) -ne 0 ]] || { echo 'Cuenta local no reconocida.'; exit 1; }
[[ ! -e "$marker" ]] || { echo 'Programa de puntos ya instalado.'; exit 0; }
[[ -f /var/lib/casino-node-installed && -f "$project/.env" && -f /boot/firmware/casino-node.env ]] || { echo 'Casino-node no esta instalado.'; exit 1; }
cmp -s "$project/.env" /boot/firmware/casino-node.env || { echo 'La configuracion no coincide.'; exit 1; }
[[ $(realpath "$project") == "$project" && $(stat -c %u "$project") == "$(id -u)" ]] || exit 1
existing=(gateway/display/playerDisplay.routes.js gateway/rfid/rfid.service.js display/index.html display/main.js display/display.css)
additions=(gateway/display/loyaltyDisplay.service.js display/LoyaltyScreen.js)
(cd "$patch/new"; sha256sum -c "$patch/SHA256SUMS")
for file in "${existing[@]}"; do
    [[ -f "$project/$file" && ! -L "$project/$file" && $(realpath "$project/$file") == "$project/$file" ]] || exit 1
    cmp -s "$project/$file" "$patch/old/$file" || cmp -s "$project/$file" "$patch/new/$file" || { echo "Archivo distinto: $file"; exit 1; }
done
for file in "${additions[@]}"; do
    [[ $(realpath "$(dirname "$project/$file")") == "$(dirname "$project/$file")" && ! -L "$project/$file" ]] || exit 1
    [[ ! -e "$project/$file" ]] || cmp -s "$project/$file" "$patch/new/$file" || { echo "Archivo distinto: $file"; exit 1; }
done
for file in "${existing[@]}" "${additions[@]}"; do
    if ! cmp -s "$project/$file" "$patch/new/$file"; then
        temporary=$(mktemp "$project/$file.lealtad.XXXXXX")
        install -m 0644 "$patch/new/$file" "$temporary"
        mv -f -- "$temporary" "$project/$file"
    fi
    cmp -s "$project/$file" "$patch/new/$file"
done
printf '%s\n' 'Programa de lealtad instalado. Reinicio pendiente.' > "$marker"
echo 'Archivos de pantalla y RFID actualizados. Tus datos se conservan.'
