param(
  [switch]$AllowDirty
)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

$nodeVersion = (& node -v).Trim()
$nodeMajor = [int](($nodeVersion -replace '^v', '') -split '\.')[0]
if ($nodeMajor -ne 22) {
  throw "Node 22 is required, found $nodeVersion"
}

if (-not $AllowDirty) {
  $dirty = & git status --porcelain
  if ($dirty) {
    throw 'Working tree is dirty. Commit changes or rerun with -AllowDirty.'
  }
}

$releaseDir = Join-Path $repoRoot 'release'
$resolvedReleaseDir = [System.IO.Path]::GetFullPath($releaseDir)
$resolvedRepoRoot = [System.IO.Path]::GetFullPath($repoRoot)
if (-not $resolvedReleaseDir.StartsWith($resolvedRepoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'Release directory is outside the repository.'
}

$env:VITE_WORKSPACE_MODE = 'remote'
$env:VITE_API_BASE = ''

$previousPreference = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& npm.cmd run build
$buildExitCode = $LASTEXITCODE
$ErrorActionPreference = $previousPreference
if ($buildExitCode -ne 0) { throw 'Frontend build failed.' }

if (Test-Path $releaseDir) {
  Remove-Item -LiteralPath $releaseDir -Recurse -Force
}
New-Item -ItemType Directory -Force $releaseDir | Out-Null

$ErrorActionPreference = 'Continue'
& npm.cmd install --prefix release better-sqlite3@12
$installExitCode = $LASTEXITCODE
$ErrorActionPreference = $previousPreference
if ($installExitCode -ne 0) { throw 'Release dependency install failed.' }

$ErrorActionPreference = 'Continue'
& npm.cmd run build:server
$serverExitCode = $LASTEXITCODE
$ErrorActionPreference = $previousPreference
if ($serverExitCode -ne 0) { throw 'Server build failed.' }

& node --check release/server.mjs
if ($LASTEXITCODE -ne 0) { throw 'Server bundle syntax check failed.' }

$bundle = Get-Content release/server.mjs -Raw
if ($bundle -notmatch 'from\s+"better-sqlite3"|from\s+''better-sqlite3''') {
  throw 'Server bundle does not contain the expected external better-sqlite3 import.'
}

Write-Host ''
Write-Host 'Release hashes'
Get-FileHash release/server.mjs, release/package.json, release/package-lock.json, dist/index.html | Format-Table Hash, Path -AutoSize

Write-Host ''
Write-Host 'Upload set: release/server.mjs, release/package.json, release/package-lock.json and the contents of dist/'
Write-Host 'Do not upload release/node_modules.'
