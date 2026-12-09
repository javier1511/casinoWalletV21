#!/usr/bin/env bash
# Ejecutado por la unidad de primer arranque. Conserva salida en journal y
# en un registro local para recuperar el diagnóstico sin teclado.
set -Eeuo pipefail
[[ $(id -u) -eq 0 ]] || { echo 'El instalador debe ejecutarse desde systemd.' >&2; exit 1; }
account=${1:?Falta cuenta local}
[[ "$account" =~ ^[a-z_][a-z0-9_-]{0,31}$ && "$account" != root ]] || exit 1
log=/boot/firmware/casino-instalacion.log
[[ ! -L "$log" && ! -L "$log.anterior" ]] || exit 1
# Limita el historial cuando un fallo produce numerosos reintentos.
if [[ -f "$log" && $(stat -c %s "$log") -gt 1048576 ]]; then mv -f -- "$log" "$log.anterior"; fi
printf '\n=== Instalacion %s ===\n' "$(date -Is)" | tee -a "$log"
/usr/bin/bash /boot/firmware/casino-node/scripts/instalar-casino-node.sh "$account" 2>&1 | tee -a "$log"
