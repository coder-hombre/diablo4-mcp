$ErrorActionPreference = "Stop"
$repoDir = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$exePath = Join-Path $repoDir "Diablo4-MCP.exe"
$icoPath = Join-Path $PSScriptRoot "d4-mcp.ico"

if (-not (Test-Path $exePath)) {
  Write-Error "Diablo4-MCP.exe not found at $exePath"
  exit 1
}

$desktop = [Environment]::GetFolderPath("Desktop")
if (-not $desktop) {
  Write-Error "Could not resolve Desktop folder."
  exit 1
}

$shortcutPath = Join-Path $desktop "Diablo 4 MCP.lnk"
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $exePath
$shortcut.WorkingDirectory = $repoDir
$shortcut.IconLocation = $icoPath
$shortcut.Description = "Launch Diablo 4 MCP Server, Screenshot Watcher, and Tailscale Funnel"
$shortcut.Save()

Write-Host "Created Desktop shortcut: $shortcutPath"
