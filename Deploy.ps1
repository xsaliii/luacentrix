param(
  [switch]$SkipSecrets,
  [switch]$SkipTests,
  [switch]$SkipInstall,
  [switch]$DryRun,
  [switch]$ConfigOnly,
  [switch]$NonInteractive,
  [switch]$AllowDirty,
  [switch]$NoCustomDomain,
  [string]$WorkerName = 'luacentrix-api',
  [string]$DbName = 'luacentrix',
  [string]$KvName = 'LUCENTRIX_KV',
  [string]$ApexDomain = 'getcentrix.online',
  [string]$OwnerDiscordId = ''
)

$ErrorActionPreference = 'Stop'

function Write-Step($message) {
  Write-Host ""
  Write-Host "==> $message" -ForegroundColor Cyan
}

function Read-Required($prompt, $default) {
  if ($NonInteractive) { return $default }
  $value = Read-Host "$prompt [$default]"
  if ([string]::IsNullOrWhiteSpace($value)) { $value = $default }
  return $value
}

function Read-Secret($prompt) {
  $value = Read-Host "$prompt" -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($value)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

function New-RandomSecret([int]$bytes = 32) {
  $raw = [System.Security.Cryptography.RandomNumberGenerator]::GetBytes($bytes)
  return [Convert]::ToHexString($raw).ToLowerInvariant()
}

function Invoke-Checked($label, $command) {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try { $output = & $command 2>&1 | Out-String } finally { $ErrorActionPreference = $previousPreference }
  $code = $LASTEXITCODE
  if ($code -ne 0) {
    Write-Host $output
    throw "$label failed (exit $code)."
  }
  $lines = @($output -split "`r?`n" | Where-Object { $_ -ne '' })
  $tail = if ($lines.Count -gt 12) { $lines[($lines.Count - 12)..($lines.Count - 1)] } else { $lines }
  if ($tail.Count -gt 0) { Write-Host ($tail -join "`n") }
}

function Get-TomlValue($content, $key) {
  $m = [regex]::Match($content, "(?m)^\s*$key\s*=\s*""([^""]*)""")
  if ($m.Success) { return $m.Groups[1].Value }
  return ''
}

function Get-Apex($hostName) {
  $parts = $hostName.Trim().ToLowerInvariant() -split '\.'
  if ($parts.Count -le 2) { return $hostName.Trim().ToLowerInvariant() }
  return ($parts[($parts.Count - 2)..($parts.Count - 1)] -join '.')
}

function Write-WorkerConfig($path, $name, $dbName, $dbId, $kvId, $origin, $apex, $ownerId, $existingVars) {
  $routeBlock = ''
  if ($apex) {
    $routeBlock = @"

[[routes]]
pattern = "$apex"
zone_name = "$apex"
custom_domain = true

[[routes]]
pattern = "www.$apex"
zone_name = "$apex"
custom_domain = true

[[routes]]
pattern = "lua.$apex"
zone_name = "$apex"
custom_domain = true
"@
  }
  $allowedOrigin = if ($apex) { "https://$apex, https://www.$apex, https://lua.$apex" } else { $origin }
  $extraVars = ''
  foreach ($line in $existingVars) { $extraVars += "`n$line" }
  $content = @"
name = "$name"
main = "src/index.ts"
compatibility_date = "2026-01-01"
compatibility_flags = ["nodejs_compat"]

[assets]
directory = "../dist"
not_found_handling = "single-page-application"
binding = "ASSETS"
run_worker_first = ["/api/*", "/l/*", "/p/*", "/reward/*", "/get/*", "/getkey", "/getkey/*", "/go/*"]

[[d1_databases]]
binding = "DB"
database_name = "$dbName"
database_id = "$dbId"

[[kv_namespaces]]
binding = "KV"
id = "$kvId"

[[durable_objects.bindings]]
name = "RATE_LIMITER"
class_name = "RateLimiter"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["RateLimiter"]

[vars]
OWNER_DISCORD_ID = "$ownerId"
ALLOWED_ORIGIN = "$allowedOrigin"
REQUIRE_VERIFY = "true"$extraVars
$routeBlock
"@
  Set-Content -Path $path -Value $content -NoNewline
}

function Assert-RateLimitConfig($path) {
  $content = Get-Content $path -Raw
  foreach ($needle in @('name = "RATE_LIMITER"', 'class_name = "RateLimiter"', 'new_sqlite_classes = ["RateLimiter"]')) {
    if (-not $content.Contains($needle)) { throw "Worker config is missing the rate limiter Durable Object binding or migration ($needle). Refusing to deploy without it." }
  }
  Write-Host "Rate limiter config OK (RATE_LIMITER binding + v1 migration present)."
}

Set-Location $PSScriptRoot

Write-Step "Checking tools"
foreach ($tool in @('node', 'npm', 'npx')) {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { throw "$tool is not installed." }
}
Write-Host "Node $(node -v) · npm $(npm -v)"
if (-not (Test-Path 'C:\Program Files\Git\cmd\git.exe') -and -not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "Git not found; dirty-tree check will be skipped." -ForegroundColor Yellow
} elseif (-not $AllowDirty -and -not $DryRun -and -not $ConfigOnly) {
  $gitCmd = if (Get-Command git -ErrorAction SilentlyContinue) { 'git' } else { 'C:\Program Files\Git\cmd\git.exe' }
  $dirty = & $gitCmd status --porcelain 2>$null
  if ($dirty) {
    Write-Host "Working tree has uncommitted changes:" -ForegroundColor Yellow
    Write-Host ($dirty | Select-Object -First 10 | Out-String)
    if ($NonInteractive) { throw "Uncommitted changes present. Commit first or pass -AllowDirty." }
    $answer = Read-Host "Deploy anyway? [y/N]"
    if ($answer -notin @('y', 'Y')) { throw "Aborted: dirty working tree." }
  }
}

if (-not $SkipInstall) {
  Write-Step "Installing dependencies"
  if (Test-Path 'package-lock.json') { Invoke-Checked 'Dependency install (npm ci)' { npm.cmd ci } } else { Invoke-Checked 'Dependency install (npm install)' { npm.cmd install } }
}

if (-not $SkipTests -and -not $DryRun -and -not $ConfigOnly) {
  Write-Step "Running lint, type checks and full test suite"
  Invoke-Checked 'Lint' { npm.cmd run lint }
  Invoke-Checked 'Worker typecheck' { npm.cmd run typecheck:worker }
  Invoke-Checked 'Test suite' { npm.cmd test }
}

$configPath = Join-Path $PSScriptRoot 'worker\wrangler.toml'
$existingToml = if (Test-Path $configPath) { Get-Content $configPath -Raw } else { '' }
$existingDbId = Get-TomlValue $existingToml 'database_id'
$existingKvId = Get-TomlValue $existingToml 'id'
$existingVars = @()
foreach ($line in ($existingToml -split "`n")) {
  if ($line -match '^\s*(DISCORD_CLIENT_ID|DISCORD_CLIENT_SECRET|DISCORD_REDIRECT_URI)\s*=') { $existingVars += $line.Trim() }
}
if (-not $OwnerDiscordId) {
  $OwnerDiscordId = Get-TomlValue $existingToml 'OWNER_DISCORD_ID'
  if (-not $OwnerDiscordId) { $OwnerDiscordId = $env:OWNER_DISCORD_ID }
  if (-not $OwnerDiscordId) { $OwnerDiscordId = '849513829527453746' }
}

if ($NoCustomDomain) { $ApexDomain = '' }
elseif (-not $NonInteractive) {
  $ApexDomain = Read-Required 'Apex domain (routes: apex + www + lua subdomains)' $ApexDomain
}
$ApexDomain = Get-Apex $ApexDomain
$WorkerName = Read-Required 'Worker name' $WorkerName
$DbName = Read-Required 'D1 database name' $DbName
$KvName = Read-Required 'KV namespace name' $KvName

$d1Id = $existingDbId
$kvId = $existingKvId
if ($d1Id -eq 'REPLACE_WITH_D1_DATABASE_ID') { $d1Id = '' }
if ($kvId -eq 'REPLACE_WITH_KV_NAMESPACE_ID') { $kvId = '' }

if ($ConfigOnly) {
  if (-not $d1Id) { $d1Id = 'REPLACE_WITH_D1_DATABASE_ID' }
  if (-not $kvId) { $kvId = 'REPLACE_WITH_KV_NAMESPACE_ID' }
  $publicUrl = if ($ApexDomain) { "https://$ApexDomain" } else { "https://$WorkerName.workers.dev" }
  Write-Step "Writing worker config (config only)"
  Write-WorkerConfig $configPath $WorkerName $DbName $d1Id $kvId $publicUrl $ApexDomain $OwnerDiscordId $existingVars
  Assert-RateLimitConfig $configPath
  Write-Host "Config written to worker/wrangler.toml" -ForegroundColor Green
  return
}

Write-Step "Checking Cloudflare authentication"
if ($DryRun) {
  Write-Host "Dry-run mode: authentication check skipped, --dry-run validates locally."
} elseif ($env:CLOUDFLARE_API_TOKEN) {
  Write-Host "Using CLOUDFLARE_API_TOKEN from environment."
} else {
  $whoami = & npx.cmd wrangler whoami 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $whoami -match 'not authenticated|Please login') {
    throw "Not authenticated with Cloudflare. Run 'npx wrangler login' or set CLOUDFLARE_API_TOKEN."
  }
  Write-Host "Authenticated (wrangler whoami OK)."
}
if ($DryRun) { Write-Host "Dry-run mode: provisioning, schema and secret uploads will be skipped." -ForegroundColor Yellow }

if (-not $DryRun) {
  if (-not $d1Id) {
    Write-Step "Provisioning D1 database"
    $d1List = & npx.cmd wrangler d1 list --json 2>$null | Out-String
    try {
      $d1Json = $d1List | ConvertFrom-Json
      $match = $d1Json | Where-Object { $_.name -eq $DbName } | Select-Object -First 1
      if ($match) { $d1Id = $match.uuid }
    } catch {}
    if (-not $d1Id) {
      $created = & npx.cmd wrangler d1 create $DbName 2>&1 | Out-String
      Write-Host $created
      $m = [regex]::Match($created, 'database_id\s*=\s*"([a-f0-9-]+)"')
      if (-not $m.Success) { $m = [regex]::Match($created, '([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})') }
      if (-not $m.Success) { throw 'Could not parse D1 database id. Create it manually and rerun.' }
      $d1Id = $m.Groups[1].Value
    }
  }
  Write-Host "D1 database id: $d1Id"

  if (-not $kvId) {
    Write-Step "Provisioning KV namespace"
    $kvList = & npx.cmd wrangler kv namespace list --json 2>$null | Out-String
    try {
      $kvJson = $kvList | ConvertFrom-Json
      $match = $kvJson | Where-Object { $_.title -eq $KvName } | Select-Object -First 1
      if ($match) { $kvId = $match.id }
    } catch {}
    if (-not $kvId) {
      $created = & npx.cmd wrangler kv namespace create $KvName 2>&1 | Out-String
      Write-Host $created
      $m = [regex]::Match($created, 'id\s*=\s*"([a-f0-9-]+)"')
      if (-not $m.Success) { $m = [regex]::Match($created, '([a-f0-9]{32})') }
      if (-not $m.Success) { throw 'Could not parse KV namespace id. Create it manually and rerun.' }
      $kvId = $m.Groups[1].Value
    }
  }
  Write-Host "KV namespace id: $kvId"

  Write-Step "Applying D1 schema"
  & npx.cmd wrangler d1 execute $DbName --file=worker/schema.sql --remote
  if ($LASTEXITCODE -ne 0) { throw 'D1 schema apply failed.' }
  foreach ($migration in @(
    'ALTER TABLE projects ADD COLUMN lootlabs_tier INTEGER NOT NULL DEFAULT 1',
    'ALTER TABLE projects ADD COLUMN lootlabs_tasks INTEGER NOT NULL DEFAULT 3',
    'ALTER TABLE reward_sessions ADD COLUMN key_value TEXT NOT NULL DEFAULT ''''',
    'ALTER TABLE users ADD COLUMN plan_expires_at INTEGER',
    'ALTER TABLE project_webhooks ADD COLUMN template TEXT NOT NULL DEFAULT ''generic'''
  )) {
    $output = & npx.cmd wrangler d1 execute $DbName --remote --command=$migration 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0 -and $output -notmatch 'duplicate column') {
      Write-Host "Migration warning: $migration" -ForegroundColor Yellow
      Write-Host $output -ForegroundColor Yellow
    }
  }
} else {
  if (-not $d1Id) { $d1Id = 'REPLACE_WITH_D1_DATABASE_ID' }
  if (-not $kvId) { $kvId = 'REPLACE_WITH_KV_NAMESPACE_ID' }
}

$publicUrl = if ($ApexDomain) { "https://$ApexDomain" } else { "https://$WorkerName.workers.dev" }

Write-Step "Updating worker config"
Write-WorkerConfig $configPath $WorkerName $DbName $d1Id $kvId $publicUrl $ApexDomain $OwnerDiscordId $existingVars
Assert-RateLimitConfig $configPath

if (-not $SkipSecrets -and -not $DryRun) {
  Write-Step "Secrets"
  $existingSecrets = & npx.cmd wrangler secret list --config worker/wrangler.toml 2>$null | Out-String
  foreach ($secretName in @('SIGNING_SECRET', 'INTEGRATION_ENCRYPTION_KEY')) {
    $envValue = [Environment]::GetEnvironmentVariable($secretName)
    if ($envValue) {
      Write-Host "Setting $secretName from environment."
      $envValue | & npx.cmd wrangler secret put $secretName --config worker/wrangler.toml | Out-Null
      continue
    }
    if ($existingSecrets -match $secretName) {
      if (-not $NonInteractive) {
        $replacement = Read-Secret "$secretName already set. Enter new value to rotate, or press Enter to keep"
        if ($replacement) {
          if ($replacement.Length -lt 16) { throw "$secretName must be at least 16 characters." }
          $replacement | & npx.cmd wrangler secret put $secretName --config worker/wrangler.toml | Out-Null
          Write-Host "Rotated $secretName."
        }
      }
      continue
    }
    $generated = New-RandomSecret
    $generated | & npx.cmd wrangler secret put $secretName --config worker/wrangler.toml | Out-Null
    Write-Host "$secretName was not set; generated and uploaded a new 64-char secret." -ForegroundColor Yellow
    Write-Host "Save it outside the repo now (it cannot be read back from Cloudflare):" -ForegroundColor Yellow
    Write-Host "$secretName=$generated" -ForegroundColor Yellow
  }
}

$env:VITE_WORKSPACE_MODE = 'remote'
$env:VITE_API_BASE = ''

Write-Step "Building frontend"
Invoke-Checked 'Build' { npm.cmd run build }

Write-Step "Deploying worker + SPA"
if ($DryRun) {
  & npx.cmd wrangler deploy --dry-run --config worker/wrangler.toml
} else {
  & npx.cmd wrangler deploy --config worker/wrangler.toml
}
if ($LASTEXITCODE -ne 0) {
  Write-Host "Deploy failed. If this is a custom-domain/zone error, the Cloudflare zone may not be active yet." -ForegroundColor Yellow
  Write-Host "Point the domain's nameservers to Cloudflare, then rerun, or use: .\Deploy.ps1 -NoCustomDomain" -ForegroundColor Yellow
  throw 'Deploy failed.'
}
if ($DryRun) {
  Write-Host "Dry-run complete: bundle and config validated, nothing deployed." -ForegroundColor Green
  return
}

Write-Host ""
Write-Host "Deployment complete: $publicUrl" -ForegroundColor Green

Write-Step "Smoke testing deployed worker"
$healthy = $false
foreach ($attempt in 1..5) {
  try {
    $health = Invoke-RestMethod -Uri "$publicUrl/api/health" -TimeoutSec 15
    if ($health.ok) { $healthy = $true; break }
  } catch {}
  Start-Sleep -Seconds 3
}
if ($healthy) {
  Write-Host "/api/health OK" -ForegroundColor Green
  try {
    $challenge = Invoke-RestMethod -Method Post -Uri "$publicUrl/api/verify/challenge" -TimeoutSec 15
    if ($challenge.id) {
      Write-Host "/api/verify/challenge OK (rate limiter path healthy)" -ForegroundColor Green
    } else {
      Write-Host "Rate limiter smoke check returned no challenge id; check worker logs." -ForegroundColor Yellow
    }
  } catch {
    $status = $null
    try { $status = $_.Exception.Response.StatusCode.value__ } catch {}
    if ($status -eq 429) {
      Write-Host "Rate limiter smoke check got HTTP 429 on the first request; the limiter may be fail-closed. Check the RATE_LIMITER binding and migration in wrangler.toml." -ForegroundColor Yellow
    } else {
      Write-Host "Rate limiter smoke check failed ($status); check worker logs." -ForegroundColor Yellow
    }
  }
  try {
    $probe = Invoke-RestMethod -Uri "$publicUrl/api/key/check?key=smoke-probe-invalid&scriptid=smoke&hwid=smoke" -TimeoutSec 15
    if ($probe.status -eq 'DENIED') { Write-Host "/api/key/check probe OK (invalid key denied, not rate limited)" -ForegroundColor Green }
  } catch {
    $status = $null
    try { $status = $_.Exception.Response.StatusCode.value__ } catch {}
    if ($status -eq 429) {
      Write-Host "Key check probe got HTTP 429 on the first request; the limiter may be fail-closed. Check the RATE_LIMITER binding and migration in wrangler.toml." -ForegroundColor Yellow
    }
  }
  Write-Host "Rate limits active: key checks 60/min per IP + 240/hour per IP + 30 attempts/5 min per key; login 10/5 min per IP; register 5/hour per IP; password change 8/15 min per IP; human verification 20/min per IP; payload fetch 60/5 min per IP; reward steps 30/10 min per IP; inbox requests 10/10 min per IP."
} else {
  Write-Host "Smoke test did not pass yet. The deploy succeeded, but check the worker logs; custom domains can take DNS time to propagate." -ForegroundColor Yellow
}

if ($ApexDomain) {
  Write-Host "Domains live: https://$ApexDomain , https://www.$ApexDomain , https://lua.$ApexDomain" -ForegroundColor Green
  Write-Host "In Hostinger, set nameservers to the two Cloudflare nameservers shown when you added $ApexDomain." -ForegroundColor Yellow
} else {
  Write-Host "Deployed to workers.dev only. Add the domain to Cloudflare, then rerun without -NoCustomDomain." -ForegroundColor Yellow
}
Write-Host "Creators configure providers and checkpoints in Scripts -> Settings -> Monetization." -ForegroundColor Green
