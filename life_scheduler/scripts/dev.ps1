# Запускает API (dotnet watch) и фронтенд (vite) одновременно. Ctrl+C останавливает оба
# и закрывает окно браузера, открытое скриптом.
# При первом старте API загружает Whisper и Phi-4-mini ONNX (10–40 с).
# Для работы над UI без моделей используйте -NoLocalAi.
param(
  [switch] $NoLocalAi,
  [switch] $CheckOnly,
  [switch] $NoBrowser
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$dotnet = (Get-Command dotnet -ErrorAction SilentlyContinue).Source
if (-not $dotnet) { $dotnet = 'C:\Program Files\dotnet\dotnet.exe' }

# Dev-хранилище — MinIO из корневого compose.yaml. Креды читает стандартная цепочка AWS SDK.
if (-not $env:AWS_ACCESS_KEY_ID) { $env:AWS_ACCESS_KEY_ID = 'minioadmin' }
if (-not $env:AWS_SECRET_ACCESS_KEY) { $env:AWS_SECRET_ACCESS_KEY = 'minioadmin' }

$s3Ready = $false
try {
  $s3Client = [System.Net.Sockets.TcpClient]::new()
  $s3Client.Connect('127.0.0.1', 9000)
  $s3Client.Dispose()
  $s3Ready = $true
} catch {
  # Хранилище может быть ещё не запущено — API работает, но вложения не загрузятся.
}
if (-not $s3Ready -and -not $CheckOnly) {
  $docker = (Get-Command docker -ErrorAction SilentlyContinue).Source
  if ($docker) {
    Write-Host 'S3-хранилище не запущено — запускаю docker compose up -d из корня репозитория.' -ForegroundColor Yellow
    Push-Location (Split-Path -Parent $root)
    try {
      & $docker compose up -d
      for ($attempt = 0; $attempt -lt 30; $attempt++) {
        Start-Sleep -Seconds 1
        try {
          $probe = [System.Net.Sockets.TcpClient]::new()
          $probe.Connect('127.0.0.1', 9000)
          $probe.Dispose()
          $s3Ready = $true
          break
        } catch {
          # Контейнер ещё стартует.
        }
      }
    } finally {
      Pop-Location
    }
  }
}
if (-not $s3Ready) {
  Write-Host 'S3-хранилище недоступно: выполните docker compose up -d в корне репозитория. Загрузка вложений будет недоступна.' -ForegroundColor Yellow
}

$modelsRoot = Join-Path $root 'src\LifeScheduler.Api\models'
$whisperModel = Join-Path $modelsRoot 'ggml-small-q8_0.bin'
$onnxModelDir = Join-Path $modelsRoot 'phi-4-mini-onnx-cpu-int4'
$onnxConfig = Join-Path $onnxModelDir 'genai_config.json'
$onnxData = Join-Path $onnxModelDir 'model.onnx.data'

if ($NoLocalAi) {
  $env:LocalAi__Enabled = 'false'
  Write-Host 'Локальный AI отключён (-NoLocalAi): модели не загружаются.' -ForegroundColor Yellow
} else {
  $missingModels = @(
    @($whisperModel, $onnxConfig, $onnxData) | Where-Object { -not (Test-Path -LiteralPath $_) }
  )

  if ($missingModels.Count -gt 0) {
    Write-Host 'Не найдены модели локального AI:' -ForegroundColor Red
    foreach ($model in $missingModels) {
      Write-Host "  $model" -ForegroundColor Red
    }
    Write-Host 'Скачайте модели по инструкции из README.md или запустите .\scripts\dev.ps1 -NoLocalAi.' -ForegroundColor Yellow
    exit 1
  }

  $env:LocalAi__Enabled = 'true'
}

if ($CheckOnly) {
  Write-Host 'Конфигурация запуска проверена.' -ForegroundColor Green
  exit 0
}

# Windows не переписывает ParentProcessId после смерти родителя, поэтому обход находит
# и осиротевшие процессы: dotnet watch успевает выйти по Ctrl+C раньше, чем сработает cleanup,
# а его дочерние dotnet-watch и LifeScheduler.Api.exe остаются жить.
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

# Браузер запускаем отдельным процессом со своим профилем во временной папке: только так
# окно можно закрыть по Ctrl+C, не затронув сессии и вкладки основного браузера.
function Find-Browser {
  $candidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  )

  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) { return $candidate }
  }

  return $null
}

# Второй монитор, если он подключён, иначе основной.
function Get-TargetScreen {
  Add-Type -AssemblyName System.Windows.Forms
  $screens = [System.Windows.Forms.Screen]::AllScreens

  $secondary = $screens | Where-Object { -not $_.Primary } | Select-Object -First 1
  if ($secondary) { return $secondary }

  return $screens | Where-Object { $_.Primary } | Select-Object -First 1
}

# Ждём, пока порт начнёт принимать соединения: так следующий шаг стартует только тогда,
# когда предыдущий процесс уже готов отвечать.
# Ждём появления слушающего сокета на порту. Проверяем все адреса (IPv4 и IPv6):
# Vite на Windows слушает ::1, а TcpClient с 'localhost' уходит в 127.0.0.1 и падает.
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

Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class NativeWindow {
  public delegate bool EnumProc(IntPtr window, IntPtr state);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr state);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out RECT rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
}
"@

# Окно браузера ищем среди видимых окон его процессов: наше - самое крупное из них.
function Get-LargestWindow([int[]] $ProcessIds) {
  $candidates = [System.Collections.Generic.List[IntPtr]]::new()

  $callback = [NativeWindow+EnumProc] {
    param($window, $state)
    if (-not [NativeWindow]::IsWindowVisible($window)) { return $true }

    $windowProcessId = 0
    [void] [NativeWindow]::GetWindowThreadProcessId($window, [ref] $windowProcessId)
    if ($ProcessIds -notcontains [int] $windowProcessId) { return $true }

    $candidates.Add($window)
    return $true
  }

  [void] [NativeWindow]::EnumWindows($callback, [IntPtr]::Zero)

  $largest = [IntPtr]::Zero
  $largestArea = 0
  foreach ($candidate in $candidates) {
    $rect = New-Object NativeWindow+RECT
    [void] [NativeWindow]::GetWindowRect($candidate, [ref] $rect)
    $area = ($rect.Right - $rect.Left) * ($rect.Bottom - $rect.Top)

    if ($area -gt $largestArea) {
      $largestArea = $area
      $largest = $candidate
    }
  }

  return $largest
}

# Chrome не умеет одновременно вставать на заданный монитор и максимизироваться, поэтому
# монитор задаём позицией окна, а разворачиваем его сами.
function Expand-BrowserWindow([int[]] $ProcessIds) {
  # Окно появляется не сразу после Start-Process, поэтому ждём его до 15 секунд.
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    $window = Get-LargestWindow $ProcessIds
    if ($window -ne [IntPtr]::Zero) {
      [void] [NativeWindow]::ShowWindow($window, 3)
      return
    }
    Start-Sleep -Milliseconds 300
  }
}

Write-Host 'API: http://localhost:5148' -ForegroundColor Cyan
Write-Host 'Web: http://localhost:5173' -ForegroundColor Cyan

# dotnet watch перезапускает API и заново грузит модели на каждое изменение C# (10–40 с).
$api = Start-Process $dotnet `
  -ArgumentList 'watch', '--project', "$root\src\LifeScheduler.Api", 'run', '--launch-profile', 'http' `
  -NoNewWindow -PassThru

$web = $null
$browser = $null
$browserProfile = Join-Path $env:TEMP 'life-scheduler-dev-browser'

try {
  # Фронтенд стартует только после того, как API начнёт принимать соединения: иначе Vite
  # отдаёт страницу раньше бэкенда, первые запросы к /api падают, и ошибка висит до перезагрузки.
  if (-not (Wait-ForPort 5148 180 $api)) {
    if ($api.HasExited) {
      Write-Host "API завершился с кодом $($api.ExitCode). Смотрите сообщение выше." -ForegroundColor Red
    } else {
      Write-Host 'API не ответил за 180 с: модели могут ещё загружаться, проверьте консоль API.' -ForegroundColor Yellow
    }
    return
  }

  $web = Start-Process 'npm.cmd' -ArgumentList 'run', 'dev' `
    -WorkingDirectory "$root\src\Web" `
    -NoNewWindow -PassThru

  # Открываем страницу, только когда Vite начнёт принимать соединения, — иначе браузер
  # покажет ошибку «сайт недоступен» и её придётся обновлять вручную.
  if (Wait-ForPort 5173 60 $web) {
    if ($NoBrowser) {
      Write-Host 'Браузер не запускается (-NoBrowser). Откройте http://localhost:5173 вручную.' -ForegroundColor Cyan
    } else {
      $browserPath = Find-Browser
      if ($browserPath) {
        $screen = Get-TargetScreen
        $position = '{0},{1}' -f ($screen.WorkingArea.Left + 40), ($screen.WorkingArea.Top + 40)

        # Профиль временный, поэтому выданные разрешения не переживают перезапуск. Чтобы при
        # тесте голосового ввода не подтверждать доступ к микрофону каждый раз, включаем
        # автосогласие на запросы getUserMedia (сам микрофон при этом настоящий).
        $browser = Start-Process $browserPath `
          -ArgumentList '--app=http://localhost:5173', ('--user-data-dir="{0}"' -f $browserProfile), '--no-first-run', '--no-default-browser-check', '--use-fake-ui-for-media-stream', "--window-position=$position" `
          -PassThru

        Expand-BrowserWindow (Get-ProcessTree @($browser.Id))
      } else {
        # Браузер по умолчанию не даёт handle для закрытия - окно останется открытым.
        Start-Process 'http://localhost:5173'
      }
    }
  } else {
    Write-Host 'Vite did not answer in 60s - open http://localhost:5173 manually.' -ForegroundColor Yellow
  }

  Wait-Process -Id $api.Id, $web.Id -ErrorAction SilentlyContinue
} finally {
  $rootIds = @($api.Id)
  if ($web) { $rootIds += $web.Id }
  if ($browser) { $rootIds += $browser.Id }

  foreach ($procId in Get-ProcessTree $rootIds) {
    Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
  }

  if ($browser) {
    Remove-Item $browserProfile -Recurse -Force -ErrorAction SilentlyContinue
  }
}
