# save-session-log.ps1
# Читает stdin как UTF-8, независимо от кодовой страницы консоли Windows.

$stdin = [Console]::OpenStandardInput()
$reader = New-Object System.IO.StreamReader($stdin, [System.Text.Encoding]::UTF8)
$raw = $reader.ReadToEnd()
$reader.Close()

if (-not $raw) { exit 0 }

try {
    $data = $raw | ConvertFrom-Json
} catch {
    exit 0
}

$summary = $data.last_assistant_message
if (-not $summary -or $summary.Length -lt 200) { exit 0 }

$date = Get-Date -Format "yyyy-MM-dd"
$time = Get-Date -Format "HH-mm"

# Логи всегда общие для репозитория: скрипт лежит в <repo>/.claude/hooks/,
# поэтому корень считаем от него, а не от папки запуска сессии.
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$rootFull = [System.IO.Path]::GetFullPath($root).TrimEnd([char[]]@('\', '/'))

# Возвращает путь относительно корня репозитория или $null для путей вне него.
function Get-RepoRelative([string]$path) {
    if (-not $path) { return $null }
    try {
        $full = [System.IO.Path]::GetFullPath($path).TrimEnd([char[]]@('\', '/'))
    } catch {
        return $null
    }
    if ($full -ieq $rootFull) { return '.' }
    if ($full.StartsWith($rootFull + '\', [System.StringComparison]::OrdinalIgnoreCase)) {
        return $full.Substring($rootFull.Length + 1)
    }
    return $null
}

function Get-TopFolder([string]$relativePath) {
    if (-not $relativePath -or $relativePath -eq '.') { return '.' }
    if ($relativePath -notmatch '[\\/]') { return '.' }
    return ($relativePath -split '[\\/]')[0]
}

# Папка, из которой запущена сессия. Абсолютный путь в лог не пишем.
$launchFolder = '.'
if ($data.cwd) {
    $launchRelative = Get-RepoRelative $data.cwd
    if ($launchRelative) {
        $launchFolder = Get-TopFolder $launchRelative
    } else {
        $launchFolder = 'вне репозитория'
    }
}

# Какие папки менялись: читаем транскрипт и берём пути из Edit/Write-инструментов.
$folderCounts = @{}
$seenFiles = @{}
if ($data.transcript_path -and (Test-Path -LiteralPath $data.transcript_path)) {
    $toolLines = Select-String -LiteralPath $data.transcript_path `
        -Pattern '"type":"tool_use"' -SimpleMatch |
        ForEach-Object { $_.Line }

    foreach ($line in $toolLines) {
        try {
            $entry = $line | ConvertFrom-Json
        } catch {
            continue
        }
        if ($entry.type -ne 'assistant' -or -not $entry.message) { continue }

        foreach ($block in @($entry.message.content)) {
            if ($block.type -ne 'tool_use') { continue }
            if (@('Edit', 'Write', 'MultiEdit', 'NotebookEdit') -notcontains $block.name) {
                continue
            }

            $filePath = $block.input.file_path
            if (-not $filePath) { $filePath = $block.input.notebook_path }
            if (-not $filePath) { $filePath = $block.input.path }
            if (-not $filePath) { continue }

            $relativePath = Get-RepoRelative $filePath
            if (-not $relativePath) { continue }

            $fileKey = $relativePath.ToLowerInvariant()
            if ($seenFiles.ContainsKey($fileKey)) { continue }
            $seenFiles[$fileKey] = $true

            $folder = Get-TopFolder $relativePath
            if ($folderCounts.ContainsKey($folder)) {
                $folderCounts[$folder] = $folderCounts[$folder] + 1
            } else {
                $folderCounts[$folder] = 1
            }
        }
    }
}

$knownProjects = @('life_scheduler', 'e_brain')
$projectParts = @()
$otherParts = @()

foreach ($folder in ($folderCounts.Keys | Sort-Object)) {
    $count = $folderCounts[$folder]
    $entry = '`' + $folder + '` (' + $count + ')'
    if ($knownProjects -contains $folder) {
        $projectParts += $entry
    } else {
        $otherParts += $entry
    }
}

$projectsLine = if ($projectParts.Count -gt 0) { $projectParts -join ', ' } else { '—' }

# Убираем машинно-специфичные абсолютные пути из текста перед записью.
if ($env:TEMP) { $summary = $summary.Replace($env:TEMP, '%TEMP%') }
if ($env:TMP) { $summary = $summary.Replace($env:TMP, '%TEMP%') }
if ($env:USERPROFILE) { $summary = $summary.Replace($env:USERPROFILE, '~') }
$summary = $summary.Replace($rootFull + '\', './').
    Replace($rootFull + '/', './').
    Replace($rootFull, '.')

$headerLines = @(
    "# Сессия $date $time",
    '',
    "**Папка запуска:** ``$launchFolder``",
    "**Проекты с изменениями:** $projectsLine"
)
if ($otherParts.Count -gt 0) {
    $headerLines += "**Другие изменённые папки:** $($otherParts -join ', ')"
}

$dir = Join-Path $root "docs/sessions"
$file = Join-Path $dir "$date-$time.md"

New-Item -ItemType Directory -Force -Path $dir | Out-Null
$content = ($headerLines -join "`n") + "`n`n" + $summary

# WriteAllText по умолчанию пишет UTF-8 без BOM.
[System.IO.File]::WriteAllText($file, $content)

exit 0
