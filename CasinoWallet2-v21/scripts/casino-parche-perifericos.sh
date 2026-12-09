#!/usr/bin/env bash
# Corrección local de tres archivos de RC4; no cambia .env ni diarios SAS.
set -Eeuo pipefail
umask 077
[[ $(id -u) -eq 0 ]] || exit 1
account=casino
project=/opt/casino-node
patch=/boot/firmware/casino-parche-perifericos
marker=/var/lib/casino-node-perifericos-rc4-p1
[[ ! -e "$marker" ]] || exit 0
[[ -f /var/lib/casino-node-installed && -f "$project/.env" && -f /boot/firmware/casino-node.env ]] || { echo 'Instalacion previa no reconocida.' >&2; exit 1; }
cmp -s "$project/.env" /boot/firmware/casino-node.env || { echo 'La credencial no coincide; no se modifica.' >&2; exit 1; }
grep -q '^GATEWAY_VERSION=2.0.0-rc.4$' "$project/.env" || exit 1
[[ -d "$project" && $(realpath "$project") == "$project" ]] || exit 1
files=(scripts/labwc_calibration.py gateway/provisioning/hardware.service.js gateway/provisioning/provisioning.service.js)
for file in "${files[@]}"; do
    [[ -f "$project/$file" && ! -L "$project/$file" && -f "$patch/new/$file" && -f "$patch/old/$file" ]] || exit 1
    cmp -s "$project/$file" "$patch/old/$file" || cmp -s "$project/$file" "$patch/new/$file" || { echo 'Archivo local diferente; se conserva.' >&2; exit 1; }
done
(cd "$patch/new"; sha256sum -c "$patch/SHA256SUMS")
systemctl stop casino-node.service
trap 'systemctl start --no-block casino-node.service || true' ERR
for file in "${files[@]}"; do
    if ! cmp -s "$project/$file" "$patch/new/$file"; then
        runuser -u "$account" -- bash -c 'set -e; temporary=$(mktemp "${2}.casino-p1.XXXXXX"); install -m 0644 "$1" "$temporary"; mv -f -- "$temporary" "$2"' _ "$patch/new/$file" "$project/$file"
    fi
    cmp -s "$project/$file" "$patch/new/$file"
done
systemctl start --no-block casino-node.service
trap - ERR
touch "$marker"
echo 'Correccion de perifericos RC4 aplicada. Se conservaron configuracion y datos.'
