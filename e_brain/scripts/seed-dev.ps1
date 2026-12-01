# Наполняет запущенный e_brain демо-событиями для UI: теги, события за 2019–2026, связи parent-child.
# Требует работающий сервис (scripts/dev.ps1). Повторный запуск безопасен: события, которые уже
# есть в графе (совпали title и occurred_at), не дублируются.
param(
  [string] $BaseUrl = 'http://127.0.0.1:8081'
)

$ErrorActionPreference = 'Stop'

# Preset-теги создаются миграциями; этот вызов страхует свежую БД и не падает на существующих.
function Get-DemoTag([string] $Name, [string] $Color) {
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

# Индекс уже существующих событий: пропускаем то, что когда-то было засеяно этим же скриптом.
$existing = Invoke-RestMethod -Method Get -Uri "$BaseUrl/graph"
$existingIds = @{}
foreach ($node in $existing.nodes) {
  $existingIds["$($node.title)|$($node.occurred_at)"] = $node.id
}

function New-DemoEvent($Event, $ParentId) {
  $key = "$($Event.title)|$($Event.occurred_at)"
  if ($existingIds.ContainsKey($key)) {
    Write-Host ("event exists: {0}" -f $Event.title)

    return $existingIds[$key]
  }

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

$eventTag = Get-DemoTag 'Event' '#5b8cc7'
$habitTag = Get-DemoTag 'Habit' '#6f9e6b'
$taskTag = Get-DemoTag 'Task' '#d97757'
$milestoneTag = Get-DemoTag 'Milestone' '#c9a227'

# parent — key события выше в этом же списке, $null — корневое событие.
$events = @(
  # 2019
  @{ key = 'trip';     title = 'First long trip abroad';      occurred_at = '2019-06-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = $null }
  @{ key = 'uni';      title = 'Started university';          occurred_at = '2019-09-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'city';     title = 'Moved to another city';       occurred_at = '2019-09-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'club';     title = 'Joined student robotics club'; occurred_at = '2019-10-12T08:00:00Z'; tag = $eventTag;    kind = 'Event'; parent = 'uni' }
  @{ key = 'firstcode'; title = 'First programming course';   occurred_at = '2019-11-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'nye';      title = 'New Year in the new city';    occurred_at = '2019-12-31T20:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }

  # 2020
  @{ key = 'journal';  title = 'Started journaling';          occurred_at = '2020-02-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'remote';   title = 'First remote semester';       occurred_at = '2020-03-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'lockdown'; title = 'Lockdown daily walks';        occurred_at = '2020-04-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'remote' }
  @{ key = 'pet';      title = 'Built first pet project';     occurred_at = '2020-05-10T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'city' }
  @{ key = 'gig';      title = 'First freelance gig';         occurred_at = '2020-06-15T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'pet' }
  @{ key = 'git';      title = 'Learned Git properly';        occurred_at = '2020-07-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'pet' }
  @{ key = 'sea';      title = 'Family trip to the sea';      occurred_at = '2020-08-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'linux';    title = 'Switched to Linux';           occurred_at = '2020-09-10T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'pet' }
  @{ key = 'run';      title = 'Started running daily';       occurred_at = '2020-10-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'trip' }
  @{ key = 'hack';     title = 'First hackathon';             occurred_at = '2020-11-14T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'pet' }
  @{ key = 'spanish';  title = 'Started learning Spanish';    occurred_at = '2020-12-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }

  # 2021
  @{ key = 'interview'; title = 'First internship interview'; occurred_at = '2021-01-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'rust';     title = 'Learned Rust';                occurred_at = '2021-02-14T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'pet' }
  @{ key = 'gym';      title = 'Started going to the gym';    occurred_at = '2021-03-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'run' }
  @{ key = 'oss';      title = 'First open-source pull request'; occurred_at = '2021-04-20T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'pet' }
  @{ key = 'partner';  title = 'Moved in with partner';       occurred_at = '2021-05-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'city' }
  @{ key = 'intern';   title = 'Summer internship';           occurred_at = '2021-06-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'docker';   title = 'Learned Docker';              occurred_at = '2021-08-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'intern' }
  @{ key = 'parttime'; title = 'Switched to part-time study'; occurred_at = '2021-09-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'talk1';    title = 'Lightning talk at a meetup';  occurred_at = '2021-10-10T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'intern' }
  @{ key = 'laptop';   title = 'Bought first serious laptop'; occurred_at = '2021-11-25T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'pet' }
  @{ key = 'term';     title = 'Finished part-time semester'; occurred_at = '2021-12-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'parttime' }

  # 2022
  @{ key = 'freelance'; title = 'First paid freelance project'; occurred_at = '2022-01-10T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'intern' }
  @{ key = 'books';    title = 'Started a reading habit';     occurred_at = '2022-02-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'thesis';   title = 'Thesis defense';              occurred_at = '2022-03-10T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'uni' }
  @{ key = 'finish';   title = 'Finished university';         occurred_at = '2022-04-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'uni' }
  @{ key = 'lead';     title = 'First team lead task';        occurred_at = '2022-05-01T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'finish' }
  @{ key = 'vacation'; title = 'Summer vacation abroad';      occurred_at = '2022-07-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'invest';   title = 'Started investing';           occurred_at = '2022-08-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'job';      title = 'Joined a product team';       occurred_at = '2022-09-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'finish' }
  @{ key = 'ts';       title = 'Learned TypeScript';          occurred_at = '2022-06-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'flat';     title = 'Moved to a new apartment';    occurred_at = '2022-10-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'city' }
  @{ key = 'incident'; title = 'First production incident';   occurred_at = '2022-11-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'middle';   title = 'Promoted to middle';          occurred_at = '2022-12-20T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'job' }

  # 2023
  @{ key = 'jp';       title = 'Started learning Japanese';    occurred_at = '2023-02-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'jpclass';  title = 'Started Japanese classes';     occurred_at = '2023-01-15T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'jp' }
  @{ key = 'n5';       title = 'Passed JLPT N5';               occurred_at = '2023-03-05T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'jp' }
  @{ key = 'swim';     title = 'Started swimming';             occurred_at = '2023-04-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'gym' }
  @{ key = 'cat';      title = 'Adopted a cat';                occurred_at = '2023-05-01T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = $null }
  @{ key = 'jptrip';   title = 'First trip to Japan';          occurred_at = '2023-06-10T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'jp' }
  @{ key = 'go';       title = 'Learned Go';                   occurred_at = '2023-07-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'feature';  title = 'Shipped a feature end-to-end'; occurred_at = '2023-08-15T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'job' }
  @{ key = 'balcony';  title = 'Moved to an apartment with a balcony'; occurred_at = '2023-09-01T08:00:00Z'; tag = $eventTag; kind = 'Event'; parent = 'flat' }
  @{ key = 'mentor';   title = 'Started mentoring juniors';    occurred_at = '2023-10-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'job' }
  @{ key = 'sickcat';  title = 'Cat got sick';                 occurred_at = '2023-11-11T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'cat' }
  @{ key = 'review';   title = 'Year-end review';              occurred_at = '2023-12-31T18:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = $null }

  # 2024
  @{ key = 'strength'; title = 'Started strength training';    occurred_at = '2024-01-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'gym' }
  @{ key = 'pg';       title = 'Learned PostgreSQL internals'; occurred_at = '2024-02-14T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'run10';    title = 'First 10 km race';             occurred_at = '2024-03-20T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'strength' }
  @{ key = 'remotejob'; title = 'Moved to fully remote work';  occurred_at = '2024-04-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'family';   title = 'Family reunion';               occurred_at = '2024-05-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = $null }
  @{ key = 'news';     title = 'Started a tech newsletter';    occurred_at = '2024-06-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'office';   title = 'Home office upgrade';          occurred_at = '2024-07-10T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'remotejob' }
  @{ key = 'rustwork'; title = 'First Rust service at work';   occurred_at = '2024-08-20T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'rust' }
  @{ key = 'n4';       title = 'Passed JLPT N4';               occurred_at = '2024-09-10T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'jp' }
  @{ key = 'georgia';  title = 'Trip to Georgia';              occurred_at = '2024-10-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'therapy';  title = 'Started therapy';              occurred_at = '2024-11-20T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'design';   title = 'Led the architecture design for a service'; occurred_at = '2024-12-15T08:00:00Z'; tag = $taskTag; kind = 'Task'; parent = 'job' }

  # 2025
  @{ key = 'rustteam'; title = 'Joined the Rust team';         occurred_at = '2025-01-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'job' }
  @{ key = 'cka';      title = 'Started studying for the CKA'; occurred_at = '2025-02-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'senior';   title = 'Promotion to senior';          occurred_at = '2025-03-15T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'job' }
  @{ key = 'talk2';    title = 'First conference talk';        occurred_at = '2025-04-12T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'talk1' }
  @{ key = 'bike';     title = 'Bought a bicycle';             occurred_at = '2025-05-15T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'run' }
  @{ key = 'century';  title = 'Cycled 100 km in a day';       occurred_at = '2025-06-20T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'bike' }
  @{ key = 'italy';    title = 'Summer trip to Italy';         occurred_at = '2025-07-10T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'notes';    title = 'Started writing book notes';   occurred_at = '2025-08-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'books' }
  @{ key = 'mentee';   title = 'First mentee promoted';        occurred_at = '2025-09-15T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'mentor' }
  @{ key = 'wasm';     title = 'Learned WebAssembly basics';   occurred_at = '2025-11-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'rustteam' }
  @{ key = 'xmas';     title = 'Family dinner traditions';     occurred_at = '2025-12-25T18:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'family' }

  # 2026
  @{ key = 'german';   title = 'Started learning German';      occurred_at = '2026-02-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'solo';     title = 'First solo trip';              occurred_at = '2026-03-15T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'trip' }
  @{ key = 'kafka';    title = 'Kafka deep dive';              occurred_at = '2026-04-20T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'rustteam' }
  @{ key = 'runprog';  title = 'Started a 10 km training plan'; occurred_at = '2026-05-10T08:00:00Z'; tag = $habitTag;    kind = 'Habit'; parent = 'run' }
  @{ key = 'proto';    title = 'Built a second-brain prototype'; occurred_at = '2026-06-15T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'job' }
  @{ key = 'belgrade'; title = 'Moved to Belgrade';            occurred_at = '2026-07-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'flat' }
  @{ key = 'yoga';     title = 'Started yoga';                 occurred_at = '2026-08-10T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'brain';    title = 'Started building e_brain';     occurred_at = '2026-09-01T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'job' }
  @{ key = 'release';  title = 'First e_brain release';        occurred_at = '2026-10-05T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'brain' }
  @{ key = 'review26'; title = 'Year review';                  occurred_at = '2026-11-30T18:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = $null }

  # Независимые группы: у каждой свой корень (parent = $null), внутри — свои связи.
  # Так граф заполняется несколькими созвездиями, а не одной большой веткой.

  # Музыка
  @{ key = 'm_root';   title = 'Bought first guitar';          occurred_at = '2019-08-10T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = $null }
  @{ key = 'm_lessons'; title = 'Started guitar lessons';      occurred_at = '2019-10-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'm_root' }
  @{ key = 'm_song';   title = 'Wrote first song';             occurred_at = '2020-02-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'm_root' }
  @{ key = 'm_band';   title = 'Joined a student band';        occurred_at = '2020-09-12T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'm_lessons' }
  @{ key = 'm_gig';    title = 'First live gig';               occurred_at = '2021-05-15T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'm_band' }
  @{ key = 'm_rec';    title = 'Recorded a demo';              occurred_at = '2022-03-05T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'm_band' }
  @{ key = 'm_release'; title = 'Released an EP';              occurred_at = '2023-04-22T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'm_rec' }
  @{ key = 'm_studio'; title = 'Built a home studio';          occurred_at = '2024-11-02T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'm_rec' }

  # Фотография
  @{ key = 'p_cam';    title = 'Bought a camera';              occurred_at = '2019-12-05T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = $null }
  @{ key = 'p_walk';   title = 'Started photo walks';          occurred_at = '2020-01-20T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'p_cam' }
  @{ key = 'p_course'; title = 'Photography course';           occurred_at = '2020-06-10T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'p_cam' }
  @{ key = 'p_expo';   title = 'First photo exhibition';       occurred_at = '2021-11-19T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'p_course' }
  @{ key = 'p_print';  title = 'Sold first print';             occurred_at = '2022-05-08T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'p_expo' }
  @{ key = 'p_trip';   title = 'Photo trip to the mountains';  occurred_at = '2023-07-14T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'p_cam' }
  @{ key = 'p_book';   title = 'Published a photo book';       occurred_at = '2025-02-18T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'p_print' }
  @{ key = 'p_kit';    title = 'Upgraded lens kit';            occurred_at = '2025-09-30T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'p_cam' }

  # Кухня
  @{ key = 'c_start';  title = 'Started cooking every day';    occurred_at = '2020-04-15T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'c_bake';   title = 'Learned to bake bread';        occurred_at = '2020-08-20T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'c_start' }
  @{ key = 'c_course'; title = 'Took a culinary course';       occurred_at = '2021-02-06T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'c_start' }
  @{ key = 'c_dinner'; title = 'Hosted first dinner party';    occurred_at = '2021-12-12T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'c_course' }
  @{ key = 'c_blog';   title = 'Started a recipe blog';        occurred_at = '2022-04-01T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'c_dinner' }
  @{ key = 'c_market'; title = 'First farmers market stall';   occurred_at = '2023-06-03T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'c_dinner' }
  @{ key = 'c_supper'; title = 'Hosted a supper club';         occurred_at = '2024-03-09T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'c_dinner' }
  @{ key = 'c_book';   title = 'Wrote a mini cookbook';        occurred_at = '2025-10-12T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'c_blog' }

  # Волонтёрство
  @{ key = 'v_shelter'; title = 'Started at the animal shelter'; occurred_at = '2020-11-07T08:00:00Z'; tag = $habitTag;   kind = 'Habit'; parent = $null }
  @{ key = 'v_foster'; title = 'Fostered first kitten';        occurred_at = '2021-01-16T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'v_shelter' }
  @{ key = 'v_fund';   title = 'Ran a fundraising campaign';   occurred_at = '2021-09-25T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'v_shelter' }
  @{ key = 'v_team';   title = 'Became volunteer coordinator'; occurred_at = '2022-07-30T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'v_shelter' }
  @{ key = 'v_event';  title = 'Organized adoption day';       occurred_at = '2023-03-11T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'v_team' }
  @{ key = 'v_award';  title = 'Volunteer of the year';        occurred_at = '2024-12-05T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'v_team' }
  @{ key = 'v_new';    title = 'Helped open a second shelter'; occurred_at = '2025-06-21T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'v_team' }

  # Тексты
  @{ key = 'w_blog';   title = 'Started a personal blog';      occurred_at = '2021-03-18T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'w_post';   title = 'First post went viral';        occurred_at = '2021-08-27T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'w_blog' }
  @{ key = 'w_article'; title = 'Wrote for a magazine';        occurred_at = '2022-02-12T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'w_blog' }
  @{ key = 'w_news';   title = 'Launched a newsletter';        occurred_at = '2023-01-09T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'w_blog' }
  @{ key = 'w_book';   title = 'Started writing a book';       occurred_at = '2024-04-25T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'w_article' }
  @{ key = 'w_pub';    title = 'Signed with a publisher';      occurred_at = '2025-08-14T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'w_book' }
  @{ key = 'w_launch'; title = 'Book launch party';            occurred_at = '2026-05-22T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'w_pub' }

  # Спорт
  @{ key = 's_team';   title = 'Joined an amateur football team'; occurred_at = '2020-05-30T08:00:00Z'; tag = $habitTag;  kind = 'Habit'; parent = $null }
  @{ key = 's_tour';   title = 'First tournament';             occurred_at = '2021-06-05T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 's_team' }
  @{ key = 's_captain'; title = 'Became team captain';         occurred_at = '2022-10-15T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 's_team' }
  @{ key = 's_injury'; title = 'Knee injury';                  occurred_at = '2023-02-14T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 's_team' }
  @{ key = 's_rehab';  title = 'Rehab and return';             occurred_at = '2023-08-19T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 's_injury' }
  @{ key = 's_marathon'; title = 'Ran a marathon';             occurred_at = '2024-10-06T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 's_rehab' }
  @{ key = 's_coach';  title = 'Started coaching kids';        occurred_at = '2025-09-07T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 's_captain' }
  @{ key = 's_club';   title = 'Co-founded a sports club';     occurred_at = '2026-08-29T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 's_coach' }

  # Дом и мастерская
  @{ key = 'h_flat';   title = 'Rented first flat alone';      occurred_at = '2019-11-11T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = $null }
  @{ key = 'h_furniture'; title = 'Built first furniture';     occurred_at = '2020-07-04T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'h_flat' }
  @{ key = 'h_reno';   title = 'Renovated the kitchen';        occurred_at = '2021-04-17T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'h_flat' }
  @{ key = 'h_plants'; title = 'Started a balcony garden';     occurred_at = '2022-06-11T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'h_flat' }
  @{ key = 'h_smart';  title = 'Set up a smart home';          occurred_at = '2023-09-23T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'h_reno' }
  @{ key = 'h_shop';   title = 'Opened an Etsy shop';          occurred_at = '2024-08-30T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'h_furniture' }
  @{ key = 'h_move';   title = 'Bought a place';               occurred_at = '2026-04-12T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'h_flat' }

  # Деньги
  @{ key = 'f_budget'; title = 'Started budgeting';            occurred_at = '2020-01-05T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = $null }
  @{ key = 'f_invest'; title = 'Opened a brokerage account';   occurred_at = '2021-01-25T08:00:00Z'; tag = $taskTag;      kind = 'Task';  parent = 'f_budget' }
  @{ key = 'f_first';  title = 'First dividend payout';        occurred_at = '2022-12-08T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'f_invest' }
  @{ key = 'f_course'; title = 'Personal finance course';      occurred_at = '2023-05-27T08:00:00Z'; tag = $eventTag;     kind = 'Event'; parent = 'f_budget' }
  @{ key = 'f_fund';   title = 'Built an emergency fund';      occurred_at = '2024-02-19T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'f_budget' }
  @{ key = 'f_property'; title = 'Bought investment property'; occurred_at = '2025-11-08T08:00:00Z'; tag = $milestoneTag; kind = 'Event'; parent = 'f_invest' }
  @{ key = 'f_advisor'; title = 'Started advising friends';    occurred_at = '2026-06-30T08:00:00Z'; tag = $habitTag;     kind = 'Habit'; parent = 'f_course' }
)

$ids = @{}
$created = 0
$skipped = 0
foreach ($event in $events) {
  $parentId = $null
  if ($null -ne $event.parent) {
    if (-not $ids.ContainsKey($event.parent)) {
      throw "unknown parent '$($event.parent)' for '$($event.key)': parent must come earlier in the list"
    }
    $parentId = $ids[$event.parent]
  }

  $wasKnown = $existingIds.ContainsKey("$($event.title)|$($event.occurred_at)")
  $ids[$event.key] = New-DemoEvent $event $parentId
  if ($wasKnown) { $skipped += 1 } else { $created += 1 }
}

Write-Host ''
Write-Host "Seeded into ${BaseUrl}: $created new, $skipped already present, $($events.Count) total in script" -ForegroundColor Green
Write-Host "  $BaseUrl/graph" -ForegroundColor Cyan
Write-Host "  $BaseUrl/tags" -ForegroundColor Cyan
