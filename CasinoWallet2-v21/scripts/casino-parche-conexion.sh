#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
project=/opt/casino-node
boot=/boot/firmware
config="$project/.env"
target="$boot/casino-node.env"
marker="$project/data/.conexion-backend-5000"
old_url='http://192.168.1.99:4000/gateway'
new_url='http://192.168.1.88:5000/gateway'

[[ $(id -un) == casino && $(id -u) -ne 0 ]] || { echo 'Cuenta local no reconocida.'; exit 1; }
[[ -f /var/lib/casino-node-installed && -f "$config" && -f "$target" && ! -L "$config" ]] || { echo 'Instalacion pendiente.'; exit 1; }
[[ $(realpath "$project") == "$project" && $(stat -c %u "$project") == "$(id -u)" && $(stat -c %u "$config") == "$(id -u)" ]] || exit 1
[[ $(tr -d '\r' < "$target" | grep -Fxc 'DEVICE_ID=raspberry-casino-003') == 1 ]] || exit 1
[[ $(tr -d '\r' < "$target" | grep -Fxc "API_URL=$new_url") == 1 ]] || { echo 'URL objetivo no reconocida.'; exit 1; }

if ! cmp -s "$config" "$target"; then
    temporary=$(mktemp "$project/.env.conexion.XXXXXX")
    trap 'rm -f -- "$temporary"' EXIT
    [[ $(tr -d '\r' < "$config" | grep -Fxc "API_URL=$old_url") == 1 ]] || { echo 'La URL instalada es distinta; no se modifica la credencial.'; exit 1; }
    sed "s|^API_URL=$old_url|API_URL=$new_url|" "$config" > "$temporary"
    cmp -s "$temporary" "$target" || { echo 'La configuracion difiere en otros campos; no se modifica la credencial.'; exit 1; }
    backup="$project/.env.antes-conexion-5000"
    [[ ! -L "$backup" ]] || exit 1
    if [[ -e "$backup" ]]; then
        cmp -s "$backup" "$config" || { echo 'Respaldo distinto; no se modifica la credencial.'; exit 1; }
    else
        install -m 0600 "$config" "$backup"
    fi
    chmod 0600 "$temporary"
    mv -f -- "$temporary" "$config"
    cmp -s "$config" "$target"
fi
printf '%s\n' 'URL del backend actualizada. Reinicio pendiente.' > "$marker"
echo 'Conexion actualizada a 192.168.1.88:5000. Credencial e historial conservados.'
