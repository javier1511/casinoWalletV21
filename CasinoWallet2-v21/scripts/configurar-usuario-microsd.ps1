param([string]$Bootfs = 'D:\', [string]$Hostname = 'raspberry-casino-003')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Bootfs).Path
if ($root -notmatch '^[A-Z]:\\$' -or $root -ieq "$env:SystemDrive\") { throw 'Selecciona exclusivamente la microSD bootfs.' }
$partition = Get-Partition -DriveLetter $root.Substring(0,1)
$disk = Get-Disk -Number $partition.DiskNumber
$volume = Get-Volume -DriveLetter $root.Substring(0,1)
if ($disk.BusType -ne 'USB' -or $disk.IsBoot -or $disk.IsSystem -or $volume.FileSystemLabel -ne 'bootfs' -or $volume.FileSystem -ne 'FAT32') { throw 'No se reconoce una microSD USB bootfs.' }
if ($Hostname -notmatch '^[a-z0-9][a-z0-9-]{2,62}$') { throw 'Hostname invalido.' }
$file = Join-Path $root 'user-data'
$original = [IO.File]::ReadAllText($file)
if (-not $original.StartsWith('#cloud-config') -or ($original -split '\r?\n' | Where-Object {$_ -match '^\s*[^#\s]'})) { throw 'La tarjeta ya tiene personalizacion activa. No se sobrescribe.' }
$openssl = Join-Path $env:ProgramFiles 'Git\usr\bin\openssl.exe'
if (-not (Test-Path -LiteralPath $openssl)) { throw 'No se encontro OpenSSL de Git.' }
Write-Host 'PASO 1. Cuenta local nueva para Raspberry Pi: casino'
Write-Host 'La contrasena no se muestra, ni se escribe sin cifrar en la tarjeta.'
$first = Read-Host 'Contrasena local de Raspberry (minimo 12 caracteres)' -AsSecureString
$second = Read-Host 'Repite la contrasena' -AsSecureString
$p1 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($first)
$p2 = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($second)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p1)
    $confirmation = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p2)
    if ($plain.Length -lt 12 -or $plain -cne $confirmation -or $plain -match '[\r\n\x00]') { throw 'Las contrasenas no coinciden o no cumplen el minimo.' }
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = $openssl
    $info.Arguments = 'passwd -6 -stdin'
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.CreateNoWindow = $true
    $process = [Diagnostics.Process]::Start($info)
    $bytes = [Text.Encoding]::UTF8.GetBytes($plain + "`n")
    try { $process.StandardInput.BaseStream.Write($bytes,0,$bytes.Length); $process.StandardInput.Close(); $hash = $process.StandardOutput.ReadToEnd().Trim(); $process.WaitForExit() }
    finally { [Array]::Clear($bytes,0,$bytes.Length) }
    if ($process.ExitCode -ne 0 -or $hash -notmatch '^\$6\$[A-Za-z0-9./$]+$') { throw 'No se pudo generar el hash de Linux.' }
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p1)
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p2)
    $plain = $null; $confirmation = $null
    $first.Dispose(); $second.Dispose()
}
$yaml = @"

hostname: $Hostname
manage_etc_hosts: true
timezone: America/Mexico_City
users:
  - name: casino
    groups: users,adm,dialout,audio,netdev,video,plugdev,cdrom,games,input,gpio,spi,i2c,render,sudo
    shell: /bin/bash
    lock_passwd: false
    passwd: '$hash'
ssh_pwauth: true
"@
$utf8 = New-Object Text.UTF8Encoding($false)
$backup = Join-Path $root 'user-data.imager-original'
if (Test-Path -LiteralPath $backup) { throw 'Ya existe respaldo de configuracion: no se reemplaza.' }
[IO.File]::WriteAllText($backup,$original,$utf8)
[IO.File]::WriteAllText($file,$original.TrimEnd()+"`n"+$yaml+"`n",$utf8)
$hash = $null
Write-Host 'Usuario nuevo guardado en bootfs. No arranques la Raspberry aun.' -ForegroundColor Green
