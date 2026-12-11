<#
.SYNOPSIS
  One-click updater for Diablo 4 MCP (works for both git clones and GitHub Release ZIP installs).
  Strictly preserves .env, data/character.json, data/build-target.json, data/pending-compare.json, and inbox/.

.EXAMPLE
  .\update-diablo-mcp.bat
  powershell -ExecutionPolicy Bypass -File .\scripts\update-windows.ps1 -Force
#>
param(
  [switch]$Force,
  [switch]$Inline
)

$ErrorActionPreference = "Stop"
$repoDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Set-Location $repoDir

Write-Host ""
Write-Host "=============================================" -ForegroundColor Yellow
Write-Host "   Diablo 4 MCP - Updater" -ForegroundColor Yellow
Write-Host "=============================================" -ForegroundColor Yellow
Write-Host ""

function Parse-Version([string]$v) {
  $clean = $v.Trim().TrimStart("v", "V") -replace "-.*$", ""
  try { return [version]$clean } catch { return [version]"0.0.0" }
}

function Get-RepoSlug {
  $defaultSlug = "coder-hombre/diablo4-mcp"
  if (-not (Test-Path "package.json")) { return $defaultSlug }
  $pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
  $repoUrl = if ($pkg.repository -is [string]) { $pkg.repository } else { $pkg.repository.url }
  if ($repoUrl -and ($repoUrl -match "github\.com[:/]([^/]+/[^/.]+)")) {
    return $Matches[1]
  }
  return $defaultSlug
}

function Get-LocalVersion {
  if (-not (Test-Path "package.json")) { return "0.0.0" }
  $pkg = Get-Content "package.json" -Raw | ConvertFrom-Json
  return [string]$pkg.version
}

$oldVersion = Get-LocalVersion
$repoSlug = Get-RepoSlug
Write-Host "Current version: v$oldVersion ($repoSlug)" -ForegroundColor Cyan

# Check if Diablo4-MCP.exe is running so we don't hit file locks during standalone rebuild
if (-not $Inline) {
  $runningLauncher = Get-Process -Name "Diablo4-MCP" -ErrorAction SilentlyContinue
  if ($runningLauncher) {
    Write-Host ""
    Write-Host "Diablo4-MCP.exe is currently running." -ForegroundColor Yellow
    $stopAns = Read-Host "Stop Diablo4-MCP.exe now so the update can rebuild cleanly? [Y/n]"
    if ([string]::IsNullOrWhiteSpace($stopAns) -or $stopAns -match "^[yY]") {
      foreach ($p in $runningLauncher) {
        & taskkill.exe /PID $p.Id /T /F | Out-Null
      }
      Start-Sleep -Milliseconds 600
      Write-Host "Stopped Diablo4-MCP.exe." -ForegroundColor Green
    } else {
      Write-Host "Please close Diablo4-MCP.exe first, then re-run update-diablo-mcp.bat." -ForegroundColor Yellow
      exit 1
    }
  }
}

$isGitInstall = (Test-Path ".git") -and (Get-Command "git" -ErrorAction SilentlyContinue)
$beforeSha = ""
$afterSha = ""
$targetTagDisplay = ""

if ($isGitInstall) {
  Write-Host "[1/4] Git install detected — pulling latest changes..." -ForegroundColor Cyan
  $beforeSha = (& git rev-parse --short HEAD).Trim()
  git fetch --tags origin
  git pull --ff-only
  if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "[ERROR] git pull --ff-only failed (you may have local edits to tracked files)." -ForegroundColor Red
    Write-Host "        Run 'git status' to inspect, then retry update-diablo-mcp.bat." -ForegroundColor Yellow
    exit 1
  }
  $afterSha = (& git rev-parse --short HEAD).Trim()
  if (-not $Force -and $beforeSha -eq $afterSha) {
    Write-Host ""
    Write-Host "Already up to date (v$oldVersion, commit $afterSha)." -ForegroundColor Green
    Write-Host "(Run with -Force to reinstall dependencies and rebuild anyway.)" -ForegroundColor DarkGray
    exit 0
  }
} else {
  Write-Host "[1/4] Checking GitHub for latest release ($repoSlug)..." -ForegroundColor Cyan
  $headers = @{ "User-Agent" = "diablo4-mcp-updater/1.0"; "Accept" = "application/vnd.github+json" }
  $zipUrl = $null
  $targetLabel = "main"

  try {
    $release = Invoke-RestMethod -Uri "https://api.github.com/repos/$repoSlug/releases/latest" -Headers $headers -TimeoutSec 10
    $remoteTag = [string]$release.tag_name
    if ($remoteTag) {
      $targetLabel = $remoteTag
      $targetTagDisplay = $remoteTag.TrimStart("v", "V")
      if (-not $Force -and (Parse-Version $remoteTag) -le (Parse-Version $oldVersion)) {
        Write-Host "You are already on the latest release (v$oldVersion)." -ForegroundColor Green
        Write-Host "(Run with -Force to reinstall anyway.)" -ForegroundColor DarkGray
        exit 0
      }
      $zipUrl = $release.zipball_url
    }
  } catch {
    Write-Host "      No published release tag found (or API rate-limited); falling back to latest main branch." -ForegroundColor DarkYellow
  }

  if (-not $zipUrl) {
    $zipUrl = "https://github.com/$repoSlug/archive/refs/heads/main.zip"
  }

  $tempId = [guid]::NewGuid().ToString("N")
  $tempZip = Join-Path $env:TEMP "diablo4-mcp-$tempId.zip"
  $tempExtract = Join-Path $env:TEMP "diablo4-mcp-$tempId"

  try {
    Write-Host "      Downloading $targetLabel..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $zipUrl -Headers $headers -OutFile $tempZip -TimeoutSec 60

    Write-Host "      Extracting update (preserving .env, character/build JSONs, and inbox)..." -ForegroundColor Cyan
    Expand-Archive -Path $tempZip -DestinationPath $tempExtract -Force

    $extractedRoot = Get-ChildItem -Path $tempExtract -Directory | Select-Object -First 1
    if (-not $extractedRoot) { throw "Extracted archive did not contain a root folder." }

    # Files and folders that MUST NEVER be overwritten
    $protectedRelativePaths = @(
      ".env",
      "data\character.json",
      "data\build-target.json",
      "data\pending-compare.json"
    )
    $protectedPrefixes = @(
      "data\profiles\",
      "inbox\",
      "node_modules\",
      ".git\"
    )

    $sourceRoot = $extractedRoot.FullName
    Get-ChildItem -Path $sourceRoot -Recurse -File | ForEach-Object {
      $relPath = $_.FullName.Substring($sourceRoot.Length).TrimStart("\")
      if ($protectedRelativePaths -contains $relPath) { return }
      foreach ($prefix in $protectedPrefixes) {
        if ($relPath.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)) { return }
      }
      $destPath = Join-Path $repoDir $relPath
      $destParent = Split-Path -Parent $destPath
      if (-not (Test-Path $destParent)) {
        New-Item -ItemType Directory -Path $destParent -Force | Out-Null
      }
      Copy-Item -Path $_.FullName -Destination $destPath -Force
    }
    Write-Host "      Applied files from $targetLabel safely." -ForegroundColor Green

    # Ensure local package.json version matches the installed release tag so startup won't re-prompt
    if ($targetTagDisplay -and (Test-Path "package.json")) {
      $pkgObj = Get-Content "package.json" -Raw | ConvertFrom-Json
      if ((Parse-Version $targetTagDisplay) -gt (Parse-Version ([string]$pkgObj.version))) {
        $pkgObj.version = $targetTagDisplay
        $pkgObj | ConvertTo-Json -Depth 10 | Set-Content -Path "package.json" -Encoding UTF8
      }
    }
  } finally {
    Remove-Item -Path $tempZip -Force -ErrorAction SilentlyContinue
    Remove-Item -Path $tempExtract -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "[2/4] Updating npm dependencies..." -ForegroundColor Cyan
npm.cmd install
if ($LASTEXITCODE -ne 0) { throw "npm install failed." }

Write-Host "[3/4] Rebuilding TypeScript workspaces..." -ForegroundColor Cyan
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "npm run build failed." }

if (-not $Inline) {
  Write-Host "[4/4] Rebuilding Diablo4-MCP.exe..." -ForegroundColor Cyan
  try {
    npm.cmd run build:exe
  } catch {
    Write-Host "      Skipped Diablo4-MCP.exe rebuild ($($_.Exception.Message))." -ForegroundColor DarkYellow
  }
} else {
  Write-Host "[4/4] Inline update complete — continuing startup..." -ForegroundColor Cyan
}

$newVersion = Get-LocalVersion
$displayNew = if ($newVersion -ne $oldVersion) {
  "v$oldVersion -> v$newVersion"
} elseif ($targetTagDisplay -and $targetTagDisplay -ne $oldVersion) {
  "v$oldVersion -> v$targetTagDisplay"
} elseif ($beforeSha -and $afterSha -and $beforeSha -ne $afterSha) {
  "v$newVersion ($beforeSha -> $afterSha)"
} else {
  "v$newVersion (rebuilt)"
}

Write-Host ""
Write-Host "=============================================" -ForegroundColor Green
Write-Host "   Update Complete! ($displayNew)" -ForegroundColor Green
Write-Host "=============================================" -ForegroundColor Green
Write-Host "Your .env, character.json, build-target.json, and inbox were preserved." -ForegroundColor Green
if (-not $Inline) {
  Write-Host "Double-click Diablo4-MCP.exe (or start-d4-mcp.bat) to start!" -ForegroundColor Yellow
}
Write-Host ""
