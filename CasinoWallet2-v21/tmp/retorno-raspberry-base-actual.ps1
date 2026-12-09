$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
$known = (Resolve-Path 'tmp/raspberry-known-hosts').Path
$log = Join-Path $PSScriptRoot 'raspberry-retorno-20261202-180912.txt'
$status = Invoke-RestMethod 'http://127.0.0.1:5001/maintenance/status' -TimeoutSec 5
if ($status.instanceId -ne '2b47fb86-cf4c-40ca-9cb1-04ac9b7a8b0b' -or $status.session.status -ne 'completed' -or $status.session.reconciliation_status -ne 'resolved' -or $status.proposal.mode -ne 'sas' -or $status.proposal.status -ne 'settled') {
  throw 'La recuperación histórica no está confirmada; no se cambia el equipo.'
}
Start-Transcript -Path $log -Force | Out-Null
try {
  Write-Host 'Sesión histórica conciliada. Introduce la contraseña local de casino para volver al backend actual.' -ForegroundColor Cyan
  $remote = @'
set -Eeuo pipefail
umask 077
stage="$HOME/.casino-recovery-20261202-180912"
backup=/opt/casino-recovery-20261202-180912
release="$stage/extracted/casino-node"
runtime=/opt/casino-node-runtime/node-v24.11.1-linux-arm64/bin/node
test "$(hostname)" = raspberry-casino-003
grep -Fxq 'DEVICE_ID=raspberry-casino-003' /opt/casino-node/.env
grep -Fxq 'API_URL=http://192.168.1.66:5001/gateway' /opt/casino-node/.env
curl --noproxy '*' --fail --silent --show-error --max-time 8 http://192.168.1.66:5000/api/health
printf '\n'
test "$(sha256sum "$stage/release.zip" | awk '{print $1}')" = '6a48b17854e25080b8db22d1ff5d984a5f51dc41d560cf2f145057e4f851c645'
(cd "$release" && sha256sum -c SHA256SUMS >/dev/null)
sudo -v
sudo grep -Fxq 'DEVICE_ID=raspberry-casino-003' "$backup/installed-before.env"
sudo grep -Fxq 'GATEWAY_ASSIGNED_IP=192.168.1.106' "$backup/installed-before.env"
sudo grep -Fxq 'API_URL=http://192.168.1.66:5000/gateway' "$backup/installed-before.env"
# El actualizador verifica que no haya actividad de jugador ni calibración.
sudo install -m 600 "$backup/installed-before.env" /boot/firmware/casino-node.env
printf '\n=== RETORNO A BASE ACTUAL, RC14 ===\n'
if ! sudo bash "$release/scripts/actualizar-casino-node.sh" casino --reprovisionar; then
  sudo install -m 600 "$stage/gateway-recuperacion.env" /boot/firmware/casino-node.env
  printf 'RETORNO_NO_CONFIRMADO; se conserva historial.\n'
  exit 1
fi
systemctl show casino-node.service -p ActiveState -p SubState -p NRestarts -p Result
grep -E '^(DEVICE_ID|GATEWAY_ASSIGNED_IP|GATEWAY_VERSION|API_URL)=' /opt/casino-node/.env
printf '\nRETORNO_APLICADO\n'
'@
  $payload = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($remote -replace "`r`n","`n")))
  $command = "printf %s $payload | base64 -d | bash"
  & ssh.exe -tt -o ConnectTimeout=12 -o "UserKnownHostsFile=$known" -o StrictHostKeyChecking=yes casino@192.168.1.106 $command
  Write-Host ('Código SSH: ' + $LASTEXITCODE)
} finally {
  Stop-Transcript | Out-Null
  Write-Host ('Registro guardado: ' + $log) -ForegroundColor Green
}
