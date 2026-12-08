<#
.SYNOPSIS
  Interactive one-click Windows setup wizard for Diablo 4 MCP.
  Installs dependencies, builds the project, generates .env secrets, prompts for a Vision API key,
  builds Diablo4-MCP.exe, optionally creates a Desktop shortcut, and checks for Tailscale/Cloudflare.
#>
$ErrorActionPreference = "Stop"
$repoDir = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $repoDir

Write-Host ""
Write-Host "=============================================" -ForegroundColor Yellow
Write-Host "   Diablo 4 MCP - Windows Setup Wizard" -ForegroundColor Yellow
Write-Host "=============================================" -ForegroundColor Yellow
Write-Host ""

# Helper to refresh PATH in the current PowerShell session after winget installs
function Refresh-SessionPath {
  $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $combined = @($machinePath, $userPath) -join ";"
  if ((Test-Path "C:\Program Files\nodejs\node.exe") -and ($combined -notlike "*C:\Program Files\nodejs*")) {
    $combined = "C:\Program Files\nodejs;$combined"
  }
  $env:Path = $combined
}

function Get-NodeMajorVersion {
  $cmd = Get-Command "node" -ErrorAction SilentlyContinue
  if (-not $cmd) {
    if (Test-Path "C:\Program Files\nodejs\node.exe") {
      Refresh-SessionPath
      $cmd = Get-Command "node" -ErrorAction SilentlyContinue
    }
  }
  if (-not $cmd) { return @{ Found = $false; Raw = ""; Major = 0 } }
  $raw = (& node -v).Trim()
  $major = 0
  [void][int]::TryParse($raw.TrimStart("v").Split(".")[0], [ref]$major)
  return @{ Found = $true; Raw = $raw; Major = $major }
}

# 1. Verify or auto-install Node.js 22+ LTS
$nodeInfo = Get-NodeMajorVersion
if (-not $nodeInfo.Found -or $nodeInfo.Major -lt 22) {
  if (-not $nodeInfo.Found) {
    Write-Host "[1/6] Node.js was not found on this PC." -ForegroundColor Yellow
  } else {
    Write-Host "[1/6] Node.js $($nodeInfo.Raw) found, but Node.js 22+ is required." -ForegroundColor Yellow
  }

  $hasWinget = Get-Command "winget" -ErrorAction SilentlyContinue
  if ($hasWinget) {
    $installNode = Read-Host "      Install/upgrade Node.js 22+ LTS automatically via winget now? [Y/n]"
    if ([string]::IsNullOrWhiteSpace($installNode) -or $installNode -match "^[yY]") {
      Write-Host "      Installing OpenJS.NodeJS.LTS via winget (approve any UAC prompt if shown)..." -ForegroundColor Cyan
      winget install --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
      Refresh-SessionPath
      $nodeInfo = Get-NodeMajorVersion
    }
  }

  if (-not $nodeInfo.Found -or $nodeInfo.Major -lt 22) {
    Write-Host "[ERROR] Node.js 22+ is still not available in PATH." -ForegroundColor Red
    Write-Host "        If Node.js just finished installing, close this window and double-click setup-windows.bat again." -ForegroundColor Yellow
    Write-Host "        Otherwise install Node.js 22+ LTS from https://nodejs.org/ and re-run setup-windows.bat." -ForegroundColor Yellow
    exit 1
  }
}
Write-Host "[1/6] Node.js $($nodeInfo.Raw) ready." -ForegroundColor Green

# 2. Install & build
Write-Host "[2/6] Installing npm packages (this may take a moment)..." -ForegroundColor Cyan
npm.cmd install
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Host "[3/6] Building TypeScript workspaces..." -ForegroundColor Cyan
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }

# 3. Create .env with fresh random secrets if missing
Write-Host "[4/6] Configuring .env..." -ForegroundColor Cyan
if (-not (Test-Path ".env")) {
  node scripts/init-env.mjs
  if ($LASTEXITCODE -ne 0) { throw "init-env failed." }
} else {
  Write-Host "      Existing .env detected (keeping your current secret URL prefix & ingest key)." -ForegroundColor DarkGray
}

# Helper to read/update key=value in .env cleanly
function Get-EnvValue([string]$key) {
  $line = Get-Content ".env" | Where-Object { $_ -match "^$([regex]::Escape($key))=" } | Select-Object -First 1
  if (-not $line) { return "" }
  return ($line -split "=", 2)[1].Trim()
}

function Set-EnvValue([string]$key, [string]$value) {
  $lines = Get-Content ".env"
  $updated = $false
  $newLines = foreach ($line in $lines) {
    if ($line -match "^$([regex]::Escape($key))=") {
      $updated = $true
      "$key=$value"
    } else {
      $line
    }
  }
  if (-not $updated) {
    $newLines += "$key=$value"
  }
  Set-Content -Path ".env" -Value $newLines -Encoding UTF8
}

$existingVisionKey = (Get-EnvValue "GEMINI_API_KEY") -or (Get-EnvValue "OPENAI_API_KEY") -or (Get-EnvValue "ANTHROPIC_API_KEY")
$shouldPromptKey = $true
if ($existingVisionKey) {
  $replace = Read-Host "      A Vision API key is already set in .env. Replace it? [y/N]"
  if ($replace -notmatch "^[yY]") {
    $shouldPromptKey = $false
  }
}

if ($shouldPromptKey) {
  Write-Host ""
  Write-Host "Choose a Vision API provider for automatic screenshot parsing:" -ForegroundColor Yellow
  Write-Host "  1) Google Gemini API Key  (Recommended - free tier at https://aistudio.google.com/apikey)"
  Write-Host "  2) OpenAI API Key"
  Write-Host "  3) Anthropic API Key"
  Write-Host "  4) Skip for now (you can still update gear by chatting with Gemini)"
  $choice = Read-Host "Enter 1, 2, 3, or 4 [1]"
  if ([string]::IsNullOrWhiteSpace($choice)) { $choice = "1" }

  switch ($choice.Trim()) {
    "1" {
      $key = Read-Host "Paste your GEMINI_API_KEY (leave blank to skip)"
      if (-not [string]::IsNullOrWhiteSpace($key)) {
        Set-EnvValue "GEMINI_API_KEY" $key.Trim()
        Set-EnvValue "OPENAI_API_KEY" ""
        Set-EnvValue "ANTHROPIC_API_KEY" ""
        Set-EnvValue "VISION_PROVIDER" "auto"
        Write-Host "      Saved GEMINI_API_KEY to .env." -ForegroundColor Green
      }
    }
    "2" {
      $key = Read-Host "Paste your OPENAI_API_KEY (leave blank to skip)"
      if (-not [string]::IsNullOrWhiteSpace($key)) {
        Set-EnvValue "OPENAI_API_KEY" $key.Trim()
        Set-EnvValue "GEMINI_API_KEY" ""
        Set-EnvValue "ANTHROPIC_API_KEY" ""
        Set-EnvValue "VISION_PROVIDER" "auto"
        Write-Host "      Saved OPENAI_API_KEY to .env." -ForegroundColor Green
      }
    }
    "3" {
      $key = Read-Host "Paste your ANTHROPIC_API_KEY (leave blank to skip)"
      if (-not [string]::IsNullOrWhiteSpace($key)) {
        Set-EnvValue "ANTHROPIC_API_KEY" $key.Trim()
        Set-EnvValue "GEMINI_API_KEY" ""
        Set-EnvValue "OPENAI_API_KEY" ""
        Set-EnvValue "VISION_PROVIDER" "auto"
        Write-Host "      Saved ANTHROPIC_API_KEY to .env." -ForegroundColor Green
      }
    }
    default {
      Write-Host "      Skipped API key setup (you can re-run setup-windows.bat or edit .env later)." -ForegroundColor DarkGray
    }
  }
}

# 4. Build Diablo4-MCP.exe
Write-Host ""
Write-Host "[5/6] Building native Windows launcher (Diablo4-MCP.exe)..." -ForegroundColor Cyan
try {
  npm.cmd run build:exe
  if ($LASTEXITCODE -eq 0 -and (Test-Path "Diablo4-MCP.exe")) {
    Write-Host "      Built Diablo4-MCP.exe successfully." -ForegroundColor Green
    $makeShortcut = Read-Host "      Create a 'Diablo 4 MCP' shortcut on your Desktop? [Y/n]"
    if ([string]::IsNullOrWhiteSpace($makeShortcut) -or $makeShortcut -match "^[yY]") {
      & powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "scripts/launcher/create-desktop-shortcut.ps1"
    }
  } else {
    Write-Host "      Could not build Diablo4-MCP.exe (you can still use start-d4-mcp.bat)." -ForegroundColor DarkYellow
  }
} catch {
  Write-Host "      Skipped Diablo4-MCP.exe build ($($_.Exception.Message)). You can still use start-d4-mcp.bat." -ForegroundColor DarkYellow
}

# 5. Check HTTPS tunnel tool (Tailscale / Cloudflare)
Write-Host ""
Write-Host "[6/6] Checking HTTPS tunnel tool for Gemini Web..." -ForegroundColor Cyan
$hasTailscale = (Get-Command "tailscale" -ErrorAction SilentlyContinue) -or (Test-Path "C:\Program Files\Tailscale\tailscale.exe")
$hasCloudflared = (Get-Command "cloudflared" -ErrorAction SilentlyContinue) -or (Test-Path "C:\Program Files (x86)\cloudflared\cloudflared.exe") -or (Test-Path "C:\Program Files\cloudflared\cloudflared.exe")

if ($hasTailscale) {
  Write-Host "      Tailscale detected (permanent HTTPS Funnel ready)." -ForegroundColor Green
} elseif ($hasCloudflared) {
  Write-Host "      Cloudflare Tunnel (cloudflared) detected." -ForegroundColor Green
} else {
  Write-Host "      Neither Tailscale nor cloudflared is installed yet (Gemini Web requires HTTPS)." -ForegroundColor Yellow
  $hasWinget = Get-Command "winget" -ErrorAction SilentlyContinue
  if ($hasWinget) {
    $installTs = Read-Host "      Install Tailscale now for a free permanent HTTPS URL? [Y/n]"
    if ([string]::IsNullOrWhiteSpace($installTs) -or $installTs -match "^[yY]") {
      winget install --id Tailscale.Tailscale --accept-package-agreements --accept-source-agreements
    }
  } else {
    Write-Host "      Install Tailscale from https://tailscale.com/download/windows" -ForegroundColor Yellow
  }
}

$prefix = (Get-EnvValue "MCP_PATH_PREFIX").TrimEnd("/")
$mcpPath = "$prefix/mcp"
$screenshotsFolder = Join-Path $repoDir "inbox\screenshots"

Write-Host ""
Write-Host "=============================================" -ForegroundColor Green
Write-Host "   Setup Complete!" -ForegroundColor Green
Write-Host "=============================================" -ForegroundColor Green
Write-Host ""
Write-Host "Next steps:" -ForegroundColor Yellow
Write-Host "  1. If using Tailscale, open Tailscale from the Start Menu and sign in (one-time)."
Write-Host "  2. Launch Diablo4-MCP.exe (from Desktop or this folder) - or right-click it to Pin to Taskbar."
Write-Host "  3. In Gemini Web -> Settings -> Personal Intelligence -> Connected Apps -> + Custom, paste your HTTPS URL plus:"
Write-Host "     $mcpPath" -ForegroundColor Green
Write-Host "  4. (Optional) Point ShareX / Greenshot / Snipping Tool to save captures here:"
Write-Host "     $screenshotsFolder" -ForegroundColor Cyan
Write-Host "     (See README.md Step 7 for click-by-click ShareX hotkey setup; clear Sub folder pattern.)" -ForegroundColor DarkGray
Write-Host ""
