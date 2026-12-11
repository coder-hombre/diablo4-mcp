<#
.SYNOPSIS
  One-click launcher for the local Diablo 4 MCP server, screenshot watcher, and optional HTTPS tunnel.

.EXAMPLE
  .\start-d4-mcp.bat
  powershell -ExecutionPolicy Bypass -File .\start-d4-mcp.ps1
  powershell -ExecutionPolicy Bypass -File .\start-d4-mcp.ps1 -Tunnel cloudflared
  powershell -ExecutionPolicy Bypass -File .\start-d4-mcp.ps1 -NoWatch
#>
param(
  [ValidateSet("auto", "cloudflared", "tailscale", "none")]
  [string]$Tunnel = "auto",
  [switch]$NoWatch,
  [switch]$SkipUpdateCheck
)

$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not (Test-Path ".env")) {
  Write-Error "Missing .env file. Copy .env.example to .env and configure INGEST_API_KEY and MCP_PATH_PREFIX first."
  exit 1
}

# Parse basic key=value pairs from .env for banner display
$envVars = @{}
Get-Content ".env" | ForEach-Object {
  $line = $_.Trim()
  if ($line -and -not $line.StartsWith("#") -and $line.Contains("=")) {
    $parts = $line.Split("=", 2)
    $envVars[$parts[0].Trim()] = $parts[1].Trim()
  }
}

$port = if ($envVars["PORT"]) { $envVars["PORT"] } else { "8787" }
$prefix = if ($envVars["MCP_PATH_PREFIX"]) { $envVars["MCP_PATH_PREFIX"].TrimEnd("/") } else { "" }
$mcpPath = "$prefix/mcp"

if (-not (Test-Path "packages/mcp-server/dist/main.js") -or -not (Test-Path "packages/local-ingest/dist/cli.js")) {
  Write-Host "Building TypeScript workspaces..." -ForegroundColor Cyan
  npm.cmd run build
}

Write-Host ""
Write-Host "=== Diablo 4 MCP Launcher ===" -ForegroundColor Yellow
Write-Host "Local Health:   http://127.0.0.1:$port/health"
Write-Host "Local MCP URL:  http://127.0.0.1:$port$mcpPath"
Write-Host "Gemini Suffix:  $mcpPath" -ForegroundColor Green

# Quick check (2s timeout) for a newer GitHub Release and offer one-key inline update
if (-not $SkipUpdateCheck) {
  try {
    if (Test-Path "package.json") {
      $pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
      $localVerStr = [string]$pkg.version
      $repoUrl = if ($pkg.repository -is [string]) { $pkg.repository } else { $pkg.repository.url }
      $slug = if ($repoUrl -and ($repoUrl -match "github\.com[:/]([^/]+/[^/.]+)")) { $Matches[1] } else { $null }
      if ($slug -and $localVerStr) {
        $rel = Invoke-RestMethod -Uri "https://api.github.com/repos/$slug/releases/latest" -Headers @{ "User-Agent" = "diablo4-mcp-launcher/1.0" } -TimeoutSec 2
        if ($rel.tag_name) {
          $remoteVer = [version](([string]$rel.tag_name).TrimStart("v", "V") -replace "-.*$", "")
          $localVer = [version]($localVerStr.TrimStart("v", "V") -replace "-.*$", "")
          if ($remoteVer -gt $localVer) {
            Write-Host ""
            Write-Host "[update] New version $($rel.tag_name) available (you have v$localVerStr)!" -ForegroundColor Magenta
            $doUpdate = Read-Host "Update now before starting? [Y/n]"
            if ([string]::IsNullOrWhiteSpace($doUpdate) -or $doUpdate -match "^[yY]") {
              $updaterScript = Join-Path $PSScriptRoot "scripts\update-windows.ps1"
              if (Test-Path $updaterScript) {
                & $updaterScript -Inline
              }
            }
          }
        }
      }
    }
  } catch {
    # Offline, non-interactive, or rate-limited — continue startup silently
  }
}

Write-Host ""

$children = @()

try {
  Write-Host "[1/3] Starting MCP Server..." -ForegroundColor Cyan
  $serverProc = Start-Process -FilePath "node" -ArgumentList "packages/mcp-server/dist/main.js" -WorkingDirectory $PSScriptRoot -PassThru -NoNewWindow
  $children += $serverProc

  if (-not $NoWatch) {
    Write-Host "[2/3] Starting Screenshot Inbox Watcher (inbox/screenshots)..." -ForegroundColor Cyan
    $watchProc = Start-Process -FilePath "node" -ArgumentList "packages/local-ingest/dist/cli.js", "watch" -WorkingDirectory $PSScriptRoot -PassThru -NoNewWindow
    $children += $watchProc
  } else {
    Write-Host "[2/3] Screenshot watcher skipped (-NoWatch)." -ForegroundColor DarkGray
  }

  # Resolve tunnel binary (checks PATH and default Windows install folders)
  function Find-ToolPath([string]$name, [string[]]$fallbacks) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($candidate in $fallbacks) {
      if (Test-Path $candidate) { return $candidate }
    }
    return $null
  }

  $cloudflaredBin = Find-ToolPath "cloudflared" @(
    "C:\Program Files (x86)\cloudflared\cloudflared.exe",
    "C:\Program Files\cloudflared\cloudflared.exe",
    "$env:LOCALAPPDATA\Microsoft\WinGet\Links\cloudflared.exe"
  )
  $tailscaleBin = Find-ToolPath "tailscale" @(
    "C:\Program Files\Tailscale\tailscale.exe",
    "C:\Program Files\Tailscale IPN\tailscale.exe"
  )

  $resolvedTunnel = $Tunnel
  if ($resolvedTunnel -eq "auto") {
    if ($tailscaleBin) {
      $resolvedTunnel = "tailscale"
    } elseif ($cloudflaredBin) {
      $resolvedTunnel = "cloudflared"
    } else {
      $resolvedTunnel = "none"
    }
  }

  if ($resolvedTunnel -eq "cloudflared" -and $cloudflaredBin) {
    Write-Host "[3/3] Starting Cloudflare Tunnel -> http://127.0.0.1:$port ..." -ForegroundColor Cyan
    Write-Host "      Copy the https://*.trycloudflare.com URL below and append:" -ForegroundColor Green
    Write-Host "      $mcpPath" -ForegroundColor Green
    $tunnelProc = Start-Process -FilePath $cloudflaredBin -ArgumentList "tunnel", "--url", "http://127.0.0.1:$port" -WorkingDirectory $PSScriptRoot -PassThru -NoNewWindow
    $children += $tunnelProc
  } elseif ($resolvedTunnel -eq "tailscale" -and $tailscaleBin) {
    Write-Host "[3/3] Starting Tailscale Funnel (permanent HTTPS) -> http://127.0.0.1:$port ..." -ForegroundColor Cyan
    Write-Host "      Your permanent Gemini MCP URL is your https://*.ts.net URL below plus:" -ForegroundColor Green
    Write-Host "      $mcpPath" -ForegroundColor Green
    $tunnelProc = Start-Process -FilePath $tailscaleBin -ArgumentList "funnel", $port -WorkingDirectory $PSScriptRoot -PassThru -NoNewWindow
    $children += $tunnelProc
  } else {
    Write-Host "[3/3] No tunnel started (cloudflared/tailscale not installed or -Tunnel none)." -ForegroundColor DarkYellow
    Write-Host "      Install one to connect Gemini Web:" -ForegroundColor DarkYellow
    Write-Host "        winget install --id Cloudflare.cloudflared"
    Write-Host "        winget install Tailscale.Tailscale"
  }

  Write-Host ""
  Write-Host "All services running. Press Ctrl+C to stop." -ForegroundColor Green
  Wait-Process -Id $serverProc.Id
}
finally {
  Write-Host "`nStopping Diablo 4 MCP services..." -ForegroundColor Yellow
  foreach ($proc in $children) {
    if ($proc -and -not $proc.HasExited) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    }
  }
}
