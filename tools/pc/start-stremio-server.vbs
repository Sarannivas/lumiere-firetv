' Starts Stremio's streaming server in the background (no window) when you sign in to Windows,
' so Lumiere on the Fire TV can play torrents without opening the Stremio app.
' A copy of this file lives in the Windows Startup folder (tools\pc\install-startup.ps1 puts it there).
' If the server is already running, the second copy simply exits.
Set sh = CreateObject("WScript.Shell")
dir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\Stremio"
sh.CurrentDirectory = dir
sh.Run """" & dir & "\stremio-runtime.exe"" server.js", 0, False
