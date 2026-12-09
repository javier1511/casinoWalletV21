$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$known = (Resolve-Path 'tmp/raspberry-known-hosts').Path
$dir = (Resolve-Path 'data/recuperacion-raspberry-003-20261202-180912/transfer-private').Path
$log = Join-Path $PSScriptRoot 'raspberry-recuperacion-20261202-180912.txt'
$remoteDir = '.casino-recovery-20261202-180912'
Start-Transcript -Path $log -Force | Out-Null
try {
  Write-Host 'MANTENIMIENTO: copia segura de RC14 y credencial historica.' -ForegroundColor Cyan
  Write-Host 'Introduce la contrasena LOCAL de casino y pulsa Enter. No se muestran caracteres.' -ForegroundColor Cyan
  & ssh.exe -tt -o ConnectTimeout=12 -o "UserKnownHostsFile=$known" -o StrictHostKeyChecking=yes casino@192.168.1.106 'umask 077; mkdir -m 700 "$HOME/.casino-recovery-20261202-180912" && test -d "$HOME/.casino-recovery-20261202-180912" && echo DIRECTORIO_PRIVADO_LISTO'
  if ($LASTEXITCODE -ne 0) { Write-Host 'No se preparo el directorio privado; no se cambia la Raspberry.' -ForegroundColor Red; return }
  Write-Host 'Copia de archivos: introduce otra vez la contrasena de casino y pulsa Enter.' -ForegroundColor Cyan
  & scp.exe -o ConnectTimeout=12 -o "UserKnownHostsFile=$known" -o StrictHostKeyChecking=yes (Join-Path $dir 'release.zip') (Join-Path $dir 'gateway-recuperacion.env') "casino@192.168.1.106:$remoteDir/"
  if ($LASTEXITCODE -ne 0) { Write-Host 'No se transfirio el paquete; no se cambia la Raspberry.' -ForegroundColor Red; return }
  Write-Host 'Ahora introduce de nuevo la contrasena de SSH (y la de sudo si aparece).' -ForegroundColor Cyan
  $remote = @'
set -Eeuo pipefail
umask 077
stage="$HOME/.casino-recovery-20261202-180912"
test "$(id -un)" = casino
test -d "$stage" && test ! -L "$stage"
chmod 700 "$stage"
chmod 600 "$stage/release.zip" "$stage/gateway-recuperacion.env"
test "$(hostname)" = raspberry-casino-003
grep -Fxq 'DEVICE_ID=raspberry-casino-003' /opt/casino-node/.env
grep -Fxq 'GATEWAY_ASSIGNED_IP=192.168.1.106' /opt/casino-node/.env
grep -Fxq 'DEVICE_ID=raspberry-casino-003' "$stage/gateway-recuperacion.env"
grep -Fxq 'GATEWAY_ASSIGNED_IP=192.168.1.106' "$stage/gateway-recuperacion.env"
grep -Fxq 'API_URL=http://192.168.1.66:5001/gateway' "$stage/gateway-recuperacion.env"
printf '\n=== COMPROBACION BACKEND DE RECUPERACION ===\n'
curl --noproxy '*' --fail --silent --show-error --max-time 8 http://192.168.1.66:5001/api/health
printf '\n'
expected='6a48b17854e25080b8db22d1ff5d984a5f51dc41d560cf2f145057e4f851c645'
actual=$(sha256sum "$stage/release.zip" | awk '{print $1}')
test "$actual" = "$expected"
mkdir -m 700 "$stage/extracted"
python3 -m zipfile -e "$stage/release.zip" "$stage/extracted"
release="$stage/extracted/casino-node"
(cd "$release" && sha256sum -c SHA256SUMS >/dev/null)
runtime=/opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node
state=$("$runtime" "$release/scripts/release-upgrade.cjs" credencial-estado /opt/casino-node/.env "$stage/gateway-recuperacion.env")
test "$state" = pending
sudo -v
backup=/opt/casino-recovery-20261202-180912
sudo mkdir -m 700 "$backup"
sudo install -m 600 /opt/casino-node/.env "$backup/installed-before.env"
if sudo test -f /boot/firmware/casino-node.env; then
  sudo install -m 600 /boot/firmware/casino-node.env "$backup/boot-before.env"
fi
sudo install -m 600 "$stage/gateway-recuperacion.env" /boot/firmware/casino-node.env
printf '\n=== REPROVISIONAMIENTO TEMPORAL RC14 ===\n'
if ! sudo bash "$release/scripts/actualizar-casino-node.sh" casino --reprovisionar; then
  if sudo test -f "$backup/boot-before.env"; then
    sudo install -m 600 "$backup/boot-before.env" /boot/firmware/casino-node.env
  fi
  printf 'RESULTADO=NO_APLICADO; se conserva historial y respaldo privado.\n'
  exit 1
fi
printf '\n=== SERVICIO ===\n'
systemctl show casino-node.service -p ActiveState -p SubState -p NRestarts -p Result
grep -E '^(DEVICE_ID|GATEWAY_ASSIGNED_IP|GATEWAY_VERSION|API_URL)=' /opt/casino-node/.env
printf '\n=== ESTADO LOCAL ===\n'
curl --noproxy '*' --silent --max-time 4 http://127.0.0.1:3001/display/authorization || true
printf '\nRESULTADO=APLICADO; esperando diagnostico autentico.\n'
'@
  $payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($remote -replace "`r`n","`n")))
  $command = "printf %s $payload | base64 -d | bash"
  & ssh.exe -tt -o ConnectTimeout=12 -o "UserKnownHostsFile=$known" -o StrictHostKeyChecking=yes casino@192.168.1.106 $command
  Write-Host ('Codigo SSH: ' + $LASTEXITCODE)
} finally {
  Stop-Transcript | Out-Null
  Write-Host ('Registro guardado: ' + $log) -ForegroundColor Green
}
