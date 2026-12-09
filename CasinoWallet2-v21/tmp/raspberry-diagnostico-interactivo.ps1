$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$known = (Resolve-Path 'tmp/raspberry-known-hosts').Path
$log = Join-Path $PSScriptRoot ('raspberry-diagnostico-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
Start-Transcript -Path $log -Force | Out-Null
Write-Host 'Introduce la contraseña LOCAL de casino y pulsa Enter. No se mostrarán caracteres.' -ForegroundColor Cyan
$remote = @'
printf '\n=== IDENTIDAD ===\n'
hostname
ip -4 -br addr show scope global
uptime
printf '\n=== SERVICIO GATEWAY ===\n'
systemctl show casino-node.service -p ActiveState -p SubState -p Result -p NRestarts -p ExecMainStatus
systemctl is-enabled casino-node.service
printf '\n=== SERVICIO INSTALACION ===\n'
systemctl show casino-node-firstboot.service -p ActiveState -p SubState -p Result -p ExecMainStatus
printf '\n=== VERSIONES ===\n'
runtime=/opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node
if ! test -x "$runtime"; then runtime=$(command -v node || true); fi
for f in /opt/casino-node/package.json /boot/firmware/casino-node/package.json; do
  printf '%s: ' "$f"
  if test -r "$f" && test -n "$runtime"; then "$runtime" -p "require('$f').version" 2>/dev/null || echo 'no verificable'; else echo 'no disponible'; fi
done
printf '\n=== CONFIGURACION NO SECRETA ===\n'
for f in /opt/casino-node/.env /boot/firmware/casino-node.env; do
  printf '%s\n' "$f"
  if test -r "$f"; then grep -E '^(DEVICE_ID|GATEWAY_ASSIGNED_IP|GATEWAY_VERSION|API_URL|GATEWAY_PROVISIONING)=' "$f"; else echo 'no legible'; fi
done
if test -r /opt/casino-node/.env && test -r /boot/firmware/casino-node.env; then
  if cmp -s /opt/casino-node/.env /boot/firmware/casino-node.env; then echo 'ARCHIVOS_ENV_IDENTICOS=true'; else echo 'ARCHIVOS_ENV_IDENTICOS=false'; fi
fi
printf '\n=== BACKEND DESDE RASPBERRY ===\n'
backend_ok=false
if curl --fail --silent --show-error --max-time 6 http://192.168.1.66:5000/api/health; then backend_ok=true; fi
printf '\n'
printf '\n=== PROCESOS GRAFICOS ===\n'
ps -eo comm | grep -Ei 'chromium|firefox|labwc|wayfire|lxsession|node' | sort | uniq -c || true
printf '\n=== REGISTRO RECIENTE ===\n'
journalctl -u casino-node.service -n 55 --no-pager -o short-iso 2>/dev/null | grep -Ei 'Iniciando Casino|Servidor local|No se pudo|fetch failed|status=|Failed|error|reprovision|registrad|401|403|connection' | tail -25 || true
printf '\n=== ESTADO DE REPROVISIONAMIENTO ===\n'
helper=/boot/firmware/casino-node/scripts/release-upgrade.cjs
updater=/boot/firmware/casino-node/scripts/actualizar-casino-node.sh
if test -n "$runtime" && test -r "$helper" && test -r "$updater"; then
  installed_version=$("$runtime" -p 'require("/opt/casino-node/package.json").version' 2>/dev/null || true)
  boot_version=$("$runtime" -p 'require("/boot/firmware/casino-node/package.json").version' 2>/dev/null || true)
  credential_state=$("$runtime" "$helper" credencial-estado /opt/casino-node/.env /boot/firmware/casino-node.env 2>/dev/null || true)
  printf 'Instalada: %s | Bootfs: %s | Credencial: %s\n' "$installed_version" "$boot_version" "$credential_state"
  if test "$backend_ok" = true && test "$boot_version" = '2.0.0-rc.13' && { test "$credential_state" = pending || { test "$credential_state" = same && test "$installed_version" != "$boot_version"; }; }; then
    printf '\nSe detecto actualizacion pendiente. El actualizador verifica identidad, IP y estado de maquina y conserva datos locales.\n'
    printf 'Con la maquina fuera de servicio, escribe SI para aplicar RC13 (o Enter para solo diagnosticar): '
    read -r confirmacion </dev/tty
    if test "$confirmacion" = SI; then
      printf '\n=== APLICACION RC13 ===\n'
      sudo bash "$updater" casino --reprovisionar
      codigo=$?
      printf '\nRESULTADO_ACTUALIZADOR=%s\n' "$codigo"
      systemctl show casino-node.service -p ActiveState -p SubState -p Result -p NRestarts -p ExecMainStatus
      printf 'Version instalada: '
      "$runtime" -p 'require("/opt/casino-node/package.json").version' 2>/dev/null || true
    fi
  fi
fi
printf '\n=== FIN DIAGNOSTICO ===\n'
'@
try {
    # Codificar el texto local únicamente para preservar las comillas de bash
    # al pasar por la interfaz de comandos de OpenSSH para Windows.
    $payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($remote -replace "`r`n","`n")))
    $remoteCommand = "printf %s $payload | base64 -d | bash"
    & ssh.exe -tt -o 'ConnectTimeout=12' -o "UserKnownHostsFile=$known" -o 'StrictHostKeyChecking=yes' casino@192.168.1.106 $remoteCommand
    Write-Host ('SSH terminado. Codigo: ' + $LASTEXITCODE)
} finally {
    Stop-Transcript | Out-Null
    Write-Host ('Diagnostico guardado: ' + $log) -ForegroundColor Green
}
