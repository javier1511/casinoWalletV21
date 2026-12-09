#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
project=/opt/casino-node
patch=/boot/firmware/casino-parche-canje-directo
marker="$project/data/.canje-directo-pantalla"

[[ $(id -un) == casino && $(id -u) -ne 0 ]] || exit 1
[[ ! -e "$marker" ]] || { echo 'Canje directo ya instalado.'; exit 0; }
[[ -f "$project/data/.lealtad-rc7" && -f "$project/.env" ]] || { echo 'Instala primero el programa de lealtad.'; exit 1; }
cmp -s "$project/.env" /boot/firmware/casino-node.env || { echo 'La configuracion no coincide.'; exit 1; }
[[ $(realpath "$project") == "$project" && $(stat -c %u "$project") == "$(id -u)" ]] || exit 1
files=(display/LoyaltyScreen.js display/display.css gateway/display/loyaltyDisplay.service.js)
(cd "$patch/new"; sha256sum -c "$patch/SHA256SUMS")
(cd "$patch/old"; sha256sum -c "$patch/SHA256SUMS.old")
for file in "${files[@]}"; do
    [[ -f "$project/$file" && ! -L "$project/$file" && $(realpath "$project/$file") == "$project/$file" ]] || exit 1
    cmp -s "$project/$file" "$patch/old/$file" || cmp -s "$project/$file" "$patch/new/$file" || { echo "Archivo distinto: $file"; exit 1; }
done
for file in "${files[@]}"; do
    if ! cmp -s "$project/$file" "$patch/new/$file"; then
        temporary=$(mktemp "$project/$file.canje.XXXXXX")
        install -m 0644 "$patch/new/$file" "$temporary"
        mv -f -- "$temporary" "$project/$file"
    fi
    cmp -s "$project/$file" "$patch/new/$file"
done
printf '%s\n' 'Pantalla de canje directo instalada. Reinicio pendiente.' > "$marker"
echo 'Canje directo por cortesia actualizado. No se modificaron puntos ni saldos.'
