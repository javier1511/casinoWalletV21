$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$disk=Get-Disk -Number 1
$partition=Get-Partition -DiskNumber 1 -PartitionNumber 2
$volume=Get-Volume -DriveLetter D
if($disk.BusType -ne 'USB' -or $disk.Size -ne 15931539456 -or $disk.IsBoot -or $disk.IsSystem -or $partition.Offset -ne 545259520 -or $volume.FileSystemLabel -ne 'bootfs'){throw 'No es la microSD USB verificada.'}
$report=Join-Path $root 'data\diagnostico-raspberry-003.txt'
& node.exe (Join-Path $PSScriptRoot 'leer-diagnostico-microsd.cjs') '\\.\PhysicalDrive1' ([string]$partition.Offset) ([string]$partition.Size) 2>&1 | Set-Content -LiteralPath $report -Encoding UTF8
if($LASTEXITCODE -ne 0){throw 'No se pudo leer el sistema ext4.'}
Write-Host 'Diagnostico guardado en la laptop. No se modifico la tarjeta.' -ForegroundColor Green
