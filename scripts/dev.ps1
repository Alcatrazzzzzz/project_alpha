# Запускает dev-скрипты life_scheduler и e_brain одновременно.
# Ctrl+C останавливает оба дерева процессов и освобождает порты.
param(
  [switch] $NoBrowser,
  [switch] $NoLocalAi,
  [switch] $CheckOnly,
  [switch] $SkipBroker,
  [switch] $NoWeb,
  [string] $EBrainBindAddr = '127.0.0.1:8081'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$powershell = (Get-Command powershell.exe -ErrorAction SilentlyContinue).Source
if (-not $powershell) { $powershell = (Get-Command pwsh -ErrorAction SilentlyContinue).Source }
if (-not $powershell) {
  Write-Host 'Не найден PowerShell для запуска дочерних скриптов.' -ForegroundColor Red
  exit 1
}

$lifeScript = Join-Path $root 'life_scheduler\scripts\dev.ps1'
$brainScript = Join-Path $root 'e_brain\scripts\dev.ps1'

foreach ($script in @($lifeScript, $brainScript)) {
  if (-not (Test-Path -LiteralPath $script)) {
    Write-Host "Не найден $script" -ForegroundColor Red
    exit 1
  }
}

function Get-DockerCommand {
  $command = Get-Command docker -ErrorAction SilentlyContinue
  if ($command) { return $command.Source }

  # Docker Desktop может быть установлен, но не добавлен в PATH текущей оболочки.
  $fallback = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe'
  if (Test-Path -LiteralPath $fallback) { return $fallback }

  return $null
}

# Поднимает Kafka и прогоняет kafka-init, чтобы топики существовали даже после
# пересоздания тома или правки compose.yaml. One-shot kafka-init не перезапускается
# сам, поэтому вызываем его через `compose run`.
function Invoke-BrokerUpdate {
  if ($SkipBroker) {
    Write-Host 'Kafka не обновляется (-SkipBroker).' -ForegroundColor Yellow
    return
  }

  $docker = Get-DockerCommand
  if (-not $docker) {
    Write-Host 'Docker не найден: Kafka не запущена.' -ForegroundColor Yellow
    Write-Host 'Планировщик продолжит работу, публикация и e_brain будут ждать брокера.' -ForegroundColor Yellow
    return
  }

  Push-Location $root
  try {
    Write-Host 'Обновляю Kafka и создаю топики...' -ForegroundColor Cyan

    & $docker compose up -d --wait --wait-timeout 60 kafka
    if ($LASTEXITCODE -ne 0) {
      throw "docker compose up завершился с кодом $LASTEXITCODE"
    }

    & $docker compose run --rm --no-deps kafka-init
    if ($LASTEXITCODE -ne 0) {
      throw "kafka-init завершился с кодом $LASTEXITCODE"
    }
  }
  catch {
    Write-Host "Kafka не обновилась: $_" -ForegroundColor Yellow
    Write-Host 'Продолжаю запуск без гарантии брокера.' -ForegroundColor Yellow
  }
  finally {
    Pop-Location
  }
}

$lifeArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$lifeScript`"")
if ($NoBrowser) { $lifeArgs += '-NoBrowser' }
if ($NoLocalAi) { $lifeArgs += '-NoLocalAi' }
if ($CheckOnly) { $lifeArgs += '-CheckOnly' }

$brainArgs = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$brainScript`"",
  '-BindAddr', $EBrainBindAddr
)
if ($CheckOnly) { $brainArgs += '-CheckOnly' }
if ($NoBrowser) { $brainArgs += '-NoBrowser' }
if ($NoWeb) { $brainArgs += '-NoWeb' }

# Windows не переписывает ParentProcessId после смерти родителя, поэтому обход находит
# и осиротевшие процессы: дочерний dev-скрипт успевает выйти по Ctrl+C раньше, чем
# сработает cleanup, а его dotnet/node/cargo-потомки остаются жить.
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

function Start-DevScript([string[]] $arguments) {
  $startInfo = [System.Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = $powershell
  $startInfo.Arguments = ($arguments -join ' ')
  $startInfo.UseShellExecute = $false
  $startInfo.WorkingDirectory = $root
  return [System.Diagnostics.Process]::Start($startInfo)
}

if ($CheckOnly) {
  if (-not $SkipBroker -and -not (Get-DockerCommand)) {
    Write-Host 'Docker не найден: при обычном запуске Kafka не поднимется.' -ForegroundColor Yellow
  }
  Write-Host 'Проверяю конфигурацию life_scheduler и e_brain...' -ForegroundColor Cyan
} else {
  Invoke-BrokerUpdate
  Write-Host 'Запускаю life_scheduler и e_brain...' -ForegroundColor Cyan
  Write-Host 'life_scheduler: API http://localhost:5148, Web http://localhost:5173' -ForegroundColor Cyan
  Write-Host "e_brain: API http://$EBrainBindAddr" -ForegroundColor Cyan
  if (-not $NoWeb) {
    Write-Host 'e_brain: Web http://localhost:5174' -ForegroundColor Cyan
  } else {
    Write-Host 'e_brain: Web отключён (-NoWeb)' -ForegroundColor Yellow
  }
  Write-Host 'Ctrl+C останавливает оба сервиса.' -ForegroundColor Cyan
}

$life = Start-DevScript $lifeArgs
$brain = Start-DevScript $brainArgs

try {
  while (-not $life.HasExited -or -not $brain.HasExited) {
    Start-Sleep -Seconds 1
  }

  # Start-Process без -Wait теряет ExitCode в Windows PowerShell 5.1,
  # поэтому процесс запускается через ProcessStartInfo и WaitForExit.
  $life.WaitForExit()
  $brain.WaitForExit()

  if ($CheckOnly) {
    Write-Host "Проверка завершена: life_scheduler=$($life.ExitCode), e_brain=$($brain.ExitCode)." -ForegroundColor Green
    if ($life.ExitCode -ne 0) { exit $life.ExitCode }
    if ($brain.ExitCode -ne 0) { exit $brain.ExitCode }
  } else {
    if ($life.HasExited) {
      Write-Host "life_scheduler dev-скрипт завершился с кодом $($life.ExitCode)." -ForegroundColor Yellow
    }
    if ($brain.HasExited) {
      Write-Host "e_brain dev-скрипт завершился с кодом $($brain.ExitCode)." -ForegroundColor Yellow
    }
  }
} finally {
  foreach ($procId in Get-ProcessTree @($life.Id, $brain.Id)) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }
}
