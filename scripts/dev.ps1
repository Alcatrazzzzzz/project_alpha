# Запускает dev-скрипты life_scheduler и e_brain одновременно.
# Ctrl+C останавливает оба дерева процессов и освобождает порты.
param(
  [switch] $NoBrowser,
  [switch] $NoLocalAi,
  [switch] $CheckOnly,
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

$lifeArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$lifeScript`"")
if ($NoBrowser) { $lifeArgs += '-NoBrowser' }
if ($NoLocalAi) { $lifeArgs += '-NoLocalAi' }
if ($CheckOnly) { $lifeArgs += '-CheckOnly' }

$brainArgs = @(
  '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$brainScript`"",
  '-BindAddr', $EBrainBindAddr
)
if ($CheckOnly) { $brainArgs += '-CheckOnly' }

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
  Write-Host 'Проверяю конфигурацию life_scheduler и e_brain...' -ForegroundColor Cyan
} else {
  Write-Host 'Запускаю life_scheduler и e_brain...' -ForegroundColor Cyan
  Write-Host 'life_scheduler: API http://localhost:5148, Web http://localhost:5173' -ForegroundColor Cyan
  Write-Host "e_brain: http://$EBrainBindAddr" -ForegroundColor Cyan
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
