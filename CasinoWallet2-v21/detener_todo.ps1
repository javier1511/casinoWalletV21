param(
  [switch]$DryRun
)

# Detiene únicamente los procesos pertenecientes a CasinoWallet2-v21
# sin afectar otros proyectos Node/PowerShell (como IdentiFlow).
$projectRoot = $PSScriptRoot
if (-not $projectRoot) {
  $projectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
}
$needle = [regex]::Escape($projectRoot)
$allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
$byId = @{}
$childrenByParent = @{}

foreach ($proc in $allProcs) {
  $procId = [int]$proc.ProcessId
  $parentId = [int]$proc.ParentProcessId
  $byId[$procId] = $proc
  if (-not $childrenByParent.ContainsKey($parentId)) {
    $childrenByParent[$parentId] = New-Object System.Collections.Generic.List[int]
  }
  $childrenByParent[$parentId].Add($procId)
}

# Excluir el proceso actual y su cadena de ancestros (para no cerrar una terminal ajena que lo invoque)
$selfAndAncestors = New-Object System.Collections.Generic.HashSet[int]
$walkId = $PID
for ($d = 0; $d -lt 8; $d++) {
  if ($walkId -le 0 -or -not $selfAndAncestors.Add($walkId)) { break }
  if (-not $byId.ContainsKey($walkId)) { break }
  $walkId = [int]$byId[$walkId].ParentProcessId
}

$targets = New-Object System.Collections.Generic.HashSet[int]

# 1) Semilla: procesos cuya línea de comandos referencia directamente CasinoWallet2-v21
foreach ($proc in $allProcs) {
  $procId = [int]$proc.ProcessId
  if ($selfAndAncestors.Contains($procId)) { continue }
  $cmd = [string]$proc.CommandLine
  if ($cmd -and ($cmd -imatch $needle) -and ($cmd -notmatch 'detener_todo\.ps1')) {
    [void]$targets.Add($procId)
  }
}

# 2) Subir únicamente por padres node/cmd de CasinoWallet (npm run dev / scripts/dev.cjs)
$toAscend = @($targets)
foreach ($startId in $toAscend) {
  $cur = $startId
  for ($depth = 0; $depth -lt 5; $depth++) {
    if (-not $byId.ContainsKey($cur)) { break }
    $parentId = [int]$byId[$cur].ParentProcessId
    if ($parentId -le 0 -or $parentId -eq $PID -or -not $byId.ContainsKey($parentId)) { break }
    $parent = $byId[$parentId]
    $pName = [string]$parent.Name
    $pCmd = [string]$parent.CommandLine
    $isRunner =
      ($pName -imatch '^node\.exe$' -and $pCmd -imatch 'npm-cli\.js|scripts[/\\]dev\.cjs|nodemon|babel-node|webpack') -or
      ($pName -imatch '^cmd\.exe$' -and $pCmd -imatch 'npm|scripts[/\\]dev\.cjs|CasinoWallet2-v21')
    if (-not $isRunner) { break }
    [void]$targets.Add($parentId)
    $cur = $parentId
  }
}

# 3) Incluir todos los descendientes de los procesos de CasinoWallet identificados
$queue = New-Object System.Collections.Generic.Queue[int]
foreach ($tId in $targets) { $queue.Enqueue($tId) }
while ($queue.Count -gt 0) {
  $cur = $queue.Dequeue()
  if (-not $childrenByParent.ContainsKey($cur)) { continue }
  foreach ($childId in $childrenByParent[$cur]) {
    if ($childId -ne $PID -and $targets.Add($childId)) {
      $queue.Enqueue($childId)
    }
  }
}

if ($targets.Count -eq 0) {
  Write-Host "No hay procesos activos de CasinoWallet2-v21."
  exit 0
}

foreach ($procId in ($targets | Sort-Object)) {
  $proc = $byId[$procId]
  if ($DryRun) {
    Write-Host ("[DRY-RUN] PID {0} ({1}): {2}" -f $procId, $proc.Name, $proc.CommandLine)
  } else {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
}

if (-not $DryRun) {
  Write-Host ("Procesos de CasinoWallet2-v21 detenidos: {0} (otros proyectos intactos)." -f $targets.Count)
}
