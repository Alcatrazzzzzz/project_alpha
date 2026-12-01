# Наполняет запущенный e_brain демо-событиями для UI: теги, события за 2019–2026, связи parent-child.
# Требует работающий сервис (scripts/dev.ps1). Повторный запуск создаёт дубли ручных событий.
param(
  [string] $BaseUrl = 'http://127.0.0.1:8081'
)

$ErrorActionPreference = 'Stop'

function Ensure-DemoTag([string] $Name, [string] $Color) {
  $body = @{ name = $Name; color = $Color } | ConvertTo-Json -Compress
  try {
    Invoke-RestMethod -Method Post -Uri "$BaseUrl/tags" -ContentType 'application/json' -Body $body | Out-Null
    Write-Host "tag created: $Name"
  } catch {
    Write-Host "tag exists:  $Name"
  }

  $tags = Invoke-RestMethod -Method Get -Uri "$BaseUrl/tags"
  return ($tags | Where-Object { $_.name -eq $Name }).id
}

function New-DemoEvent($Event, $ParentId) {
  $body = @{
    occurred_at = $Event.occurred_at
    source      = 'e_brain.manual'
    title       = $Event.title
    raw_content = $Event.title
    payload     = @{ schedule = @{ kind = $Event.kind } }
    tag_id      = $Event.tag
  }
  if ($null -ne $ParentId) {
    $body.parent_id = $ParentId
  }

  $response = Invoke-RestMethod -Method Post -Uri "$BaseUrl/events" -ContentType 'application/json' `
    -Body ($body | ConvertTo-Json -Depth 6 -Compress)

  Write-Host ("event created: {0} ({1})" -f $Event.title, $response.id)
  return $response.id
}

$milestone = Ensure-DemoTag 'Milestone' '#c9a227'

# parent — индекс события выше в этом же списке, $null — корневое событие.
$events = @(
  @{ title = 'First long trip abroad';    occurred_at = '2019-06-01T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = $null }
  @{ title = 'Started university';        occurred_at = '2019-09-01T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 0 }
  @{ title = 'Moved to another city';     occurred_at = '2019-09-15T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 1 }
  @{ title = 'First remote semester';     occurred_at = '2020-03-01T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 1 }
  @{ title = 'Built first pet project';   occurred_at = '2020-05-10T08:00:00Z'; tag = $milestone;  kind = 'Event'; parent = 2 }
  @{ title = 'Started running daily';     occurred_at = '2020-10-01T08:00:00Z'; tag = 'habit';     kind = 'Habit'; parent = 0 }
  @{ title = 'Learned Rust';              occurred_at = '2021-02-14T08:00:00Z'; tag = $milestone;  kind = 'Event'; parent = 4 }
  @{ title = 'Summer internship';         occurred_at = '2021-06-20T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 1 }
  @{ title = 'Switched to part-time study'; occurred_at = '2021-09-01T08:00:00Z'; tag = 'event';   kind = 'Event'; parent = 1 }
  @{ title = 'First paid freelance project'; occurred_at = '2022-01-10T08:00:00Z'; tag = $milestone; kind = 'Task'; parent = 7 }
  @{ title = 'Finished university';       occurred_at = '2022-04-05T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 1 }
  @{ title = 'Joined a product team';     occurred_at = '2022-09-01T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = 10 }
  @{ title = 'Started learning Japanese'; occurred_at = '2023-02-01T08:00:00Z'; tag = 'habit';     kind = 'Habit'; parent = $null }
  @{ title = 'Adopted a cat';             occurred_at = '2023-05-01T08:00:00Z'; tag = 'event';     kind = 'Event'; parent = $null }
  @{ title = 'Promotion to senior';       occurred_at = '2025-03-15T08:00:00Z'; tag = $milestone;  kind = 'Event'; parent = 11 }
  @{ title = 'Started building e_brain';  occurred_at = '2026-09-01T08:00:00Z'; tag = 'task';      kind = 'Task'; parent = 11 }
)

$ids = @()
foreach ($event in $events) {
  $parentId = if ($null -ne $event.parent) { $ids[$event.parent] } else { $null }
  $ids += New-DemoEvent $event $parentId
}

Write-Host ''
Write-Host "Seeded $($ids.Count) events into $BaseUrl" -ForegroundColor Green
Write-Host "  $BaseUrl/graph" -ForegroundColor Cyan
Write-Host "  $BaseUrl/tags" -ForegroundColor Cyan
