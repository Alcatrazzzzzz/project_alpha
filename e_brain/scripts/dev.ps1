# Запускает e_brain: API и dev-сервер UI. Ctrl+C останавливает оба дерева процессов.
# Первый запуск скачивает модель (~465 МБ) в .fastembed_cache.
param(
  [switch] $CheckOnly,
  [switch] $NoWeb,
  [switch] $NoBrowser,
  [string] $BindAddr = '127.0.0.1:8081'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$cargo = (Get-Command cargo -ErrorAction SilentlyContinue).Source
if (-not $cargo) { $cargo = Join-Path $env:USERPROFILE '.cargo\bin\cargo.exe' }

if (-not (Test-Path -LiteralPath $cargo)) {
  Write-Host 'Не найден cargo. Установите Rust: https://rustup.rs' -ForegroundColor Red
  exit 1
}

$cargoToml = Join-Path $root 'Cargo.toml'
if (-not (Test-Path -LiteralPath $cargoToml)) {
  Write-Host "Не найден $cargoToml" -ForegroundColor Red
  exit 1
}

if (-not $env:DATABASE_URL) { $env:DATABASE_URL = 'sqlite:memory.db' }
if (-not $env:EMBEDDING_MODEL) { $env:EMBEDDING_MODEL = 'multilingual-e5-small' }
if (-not $env:KAFKA_BROKERS) { $env:KAFKA_BROKERS = 'localhost:9092' }
if (-not $env:KAFKA_TOPIC) { $env:KAFKA_TOPIC = 'schedule.events' }
if (-not $env:KAFKA_SYNC_TOPIC) { $env:KAFKA_SYNC_TOPIC = 'schedule.sync' }
if (-not $env:KAFKA_GROUP_ID) { $env:KAFKA_GROUP_ID = 'e_brain' }
if (-not $env:RUST_LOG) { $env:RUST_LOG = 'info' }
$env:BIND_ADDR = $BindAddr

$port = [int]($BindAddr -replace '^.*:', '')
$cacheDir = if ($env:FASTEMBED_CACHE_DIR) { $env:FASTEMBED_CACHE_DIR } else { Join-Path $root '.fastembed_cache' }

$webRoot = Join-Path $root 'web'
$webPort = 5174
$webEnabled = -not $NoWeb
# npm — .cmd-обёртка; Get-Command npm в PowerShell может вернуть npm.ps1, который
# cmd.exe не запускает, поэтому ищем именно npm.cmd.
$npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
if (-not $npm) {
  $npmCandidate = Join-Path $env:ProgramFiles 'nodejs\npm.cmd'
  if (Test-Path -LiteralPath $npmCandidate) { $npm = $npmCandidate }
}
if ($webEnabled -and -not $npm) {
  Write-Host 'npm не найден: UI не будет запущен. Установите Node.js 20+.' -ForegroundColor Yellow
  $webEnabled = $false
}
if ($webEnabled -and -not (Test-Path -LiteralPath (Join-Path $webRoot 'package.json'))) {
  Write-Host "Не найден $webRoot\package.json: UI не будет запущен." -ForegroundColor Yellow
  $webEnabled = $false
}

if ($CheckOnly) {
  Write-Host 'Конфигурация запуска e_brain проверена:' -ForegroundColor Green
  Write-Host "  cargo:           $cargo"
  Write-Host "  DATABASE_URL:    $env:DATABASE_URL"
  Write-Host "  EMBEDDING_MODEL: $env:EMBEDDING_MODEL"
  Write-Host "  KAFKA_BROKERS:   $env:KAFKA_BROKERS"
  Write-Host "  KAFKA_TOPIC:     $env:KAFKA_TOPIC"
  Write-Host "  KAFKA_SYNC_TOPIC: $env:KAFKA_SYNC_TOPIC"
  Write-Host "  BIND_ADDR:       $env:BIND_ADDR"
  if ($webEnabled) {
    Write-Host "  web:             http://localhost:$webPort (npm: $npm)"
    if (-not (Test-Path -LiteralPath (Join-Path $webRoot 'node_modules'))) {
      Write-Host '  web deps:        не установлены (npm install выполнится при запуске)' -ForegroundColor Yellow
    }
  } else {
    Write-Host '  web:             disabled'
  }
  if (Test-Path -LiteralPath $cacheDir) {
    Write-Host "  cache:           $cacheDir" -ForegroundColor Green
  } else {
    Write-Host "  cache:           $cacheDir (будет создан, модель скачается при первом запуске)" -ForegroundColor Yellow
  }
  exit 0
}

# Windows не переписывает ParentProcessId после смерти родителя, поэтому обход находит
# и осиротевшие процессы: cargo успевает выйти по Ctrl+C раньше, чем сработает cleanup,
# а его дочерний e_brain.exe остаётся жить.
function Get-ProcessTree([int[]] $RootIds) {
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  $queue = [System.Collections.Generic.Queue[int]]::new()

  foreach ($rootId in $RootIds) { $queue.Enqueue($rootId) }

  while ($queue.Count -gt 0) {
    $parentId = $queue.Dequeue()
    if (-not $seen.Add($parentId)) { continue }

    foreach ($child in $all) {
      if ($child.ParentProcessId -eq $parentId) {
        $queue.Enqueue([int] $child.ProcessId)
      }
    }
  }

  return @($seen)
}

# Ждём появления слушающего сокета на порту. Проверяем все адреса (IPv4 и IPv6):
# сервис может слушать ::1, а TcpClient с 'localhost' уходит в 127.0.0.1 и падает.
function Wait-ForPort([int] $Port, [int] $TimeoutSeconds, $Process = $null) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if ($null -ne $Process -and $Process.HasExited) { return $false }

    try {
      $properties = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties()
      $ports = $properties.GetActiveTcpListeners() | Select-Object -ExpandProperty Port
      if ($ports -contains $Port) { return $true }
    } catch {
      # временная ошибка перечисления сокетов — просто ждём дальше
    }

    Start-Sleep -Milliseconds 250
  }

  return $false
}

# Запускает `npm run dev` через cmd.exe: npm — это .cmd-обёртка, и Start-Process
# с -NoNewWindow не запускает её напрямую. Дерево cmd → npm → node чистится
# общим Get-ProcessTree.
function Start-WebDev([string] $NpmPath, [string] $WorkingDirectory) {
  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $env:ComSpec
  $startInfo.Arguments = "/c `"`"$NpmPath`" run dev`""
  $startInfo.UseShellExecute = $false
  $startInfo.WorkingDirectory = $WorkingDirectory
  return [System.Diagnostics.Process]::Start($startInfo)
}

Write-Host "e_brain: http://$BindAddr" -ForegroundColor Cyan
if ($webEnabled) { Write-Host "UI: http://localhost:$webPort" -ForegroundColor Cyan }
Write-Host "DB: $env:DATABASE_URL | model: $env:EMBEDDING_MODEL" -ForegroundColor Cyan
if (-not (Test-Path -LiteralPath $cacheDir)) {
  Write-Host "Первый запуск скачает модель (~465 МБ) в $cacheDir — это может занять время." -ForegroundColor Yellow
}

if ($webEnabled -and -not (Test-Path -LiteralPath (Join-Path $webRoot 'node_modules'))) {
  Write-Host 'Устанавливаю зависимости web...' -ForegroundColor Cyan
  Push-Location $webRoot
  try {
    & $npm install
  } finally {
    Pop-Location
  }
  if ($LASTEXITCODE -ne 0) {
    Write-Host 'npm install завершился с ошибкой: UI не будет запущен.' -ForegroundColor Yellow
    $webEnabled = $false
  }
}

$service = Start-Process $cargo -ArgumentList 'run' -WorkingDirectory $root -NoNewWindow -PassThru
$web = $null

try {
  if (-not (Wait-ForPort $port 900 $service)) {
    if ($service.HasExited) {
      Write-Host "e_brain завершился с кодом $($service.ExitCode). Смотрите сообщение выше." -ForegroundColor Red
    } else {
      Write-Host 'e_brain не ответил за 900 с: возможно, модель ещё скачивается или грузится.' -ForegroundColor Yellow
    }
    return
  }

  Write-Host "e_brain готов: http://$BindAddr/health" -ForegroundColor Green

  if ($webEnabled) {
    $web = Start-WebDev $npm $webRoot
    if (Wait-ForPort $webPort 120 $web) {
      Write-Host "UI готов: http://localhost:$webPort" -ForegroundColor Green
      if (-not $NoBrowser) { Start-Process "http://localhost:$webPort" }
    } else {
      Write-Host 'UI не ответил за 120 с. Смотрите вывод Vite выше.' -ForegroundColor Yellow
    }
  }

  Wait-Process -Id $service.Id -ErrorAction SilentlyContinue
} finally {
  $rootIds = @($service.Id)
  if ($null -ne $web) { $rootIds += $web.Id }
  foreach ($procId in Get-ProcessTree $rootIds) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
}
