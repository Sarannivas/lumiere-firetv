# Starts Stremio's streaming server when the PC boots, before anyone signs in, so Lumiere on the
# Fire TV works as soon as the PC is powered on. Uses a Windows scheduled task that runs as the
# built-in SYSTEM account (no password is stored). Must be run as administrator.
#   Install:  powershell -ExecutionPolicy Bypass -File install-boot-task.ps1
#   Undo:     powershell -ExecutionPolicy Bypass -File install-boot-task.ps1 -Remove
# Results are written to boot-task.log next to this script.
param([string]$StremioDir, [switch]$Remove)
$log = Join-Path $PSScriptRoot 'boot-task.log'
$name = 'Lumiere - Stremio server'
function Say($m) { Add-Content -Path $log -Value ((Get-Date -Format s) + ' ' + $m); $m }
try {
  if ($Remove) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction Stop
    Say "removed task '$name'"
    return
  }
  if (-not $StremioDir) { $StremioDir = Join-Path $env:LOCALAPPDATA 'Programs\Stremio' }
  $exe = Join-Path $StremioDir 'stremio-runtime.exe'
  if (-not (Test-Path $exe)) { throw "Stremio not found: $exe" }

  $action = New-ScheduledTaskAction -Execute $exe -Argument 'server.js' -WorkingDirectory $StremioDir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'NT AUTHORITY\SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  # No time limit; restart if it stops with an error; run on battery too.
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 1)
  Register-ScheduledTask -TaskName $name -Description 'Stremio streaming server for the Lumiere app on the Fire TV (starts at boot).' `
    -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Say "registered task '$name' for $exe"

  # Switch now from the copy started at sign-in to the boot task.
  Get-Process stremio-runtime -ErrorAction SilentlyContinue | Stop-Process -Force
  Start-Sleep 2
  Start-ScheduledTask -TaskName $name
  Start-Sleep 10
  $procs = Get-CimInstance Win32_Process -Filter "Name='stremio-runtime.exe'"
  foreach ($p in $procs) { $o = Invoke-CimMethod -InputObject $p -MethodName GetOwner; Say ("running pid " + $p.ProcessId + " as " + $o.Domain + '\' + $o.User) }
  if (-not $procs) { Say 'ERROR server did not start' }
  $info = Get-ScheduledTaskInfo -TaskName $name
  Say ("task state: " + (Get-ScheduledTask -TaskName $name).State + ", last result " + $info.LastTaskResult)
} catch { Say ("ERROR " + $_) }
