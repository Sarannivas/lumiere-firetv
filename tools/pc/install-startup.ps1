# Puts start-stremio-server.vbs in the Windows Startup folder, so Stremio's streaming server starts
# hidden every time you sign in. To undo, run:  .\install-startup.ps1 -Remove
param([switch]$Remove)
$target = Join-Path ([Environment]::GetFolderPath('Startup')) 'Lumiere - Stremio server.vbs'
if ($Remove) {
  if (Test-Path $target) { Remove-Item $target -Confirm:$false; "Removed: $target" } else { "Not installed." }
  return
}
Copy-Item (Join-Path $PSScriptRoot 'start-stremio-server.vbs') $target -Force
"Installed: $target"
