namespace LifeScheduler.Api.Shared.Data;

public enum ScheduleRecurrence
{
    None,
    Daily,
    Weekly,
}

public enum ScheduleStatus
{
    Active,
    Archived,
}

public enum ScheduleKind
{
    Event,
    Task,
    Habit,
}

public sealed class ScheduleEntry
{
    public Guid Id { get; init; }
    public required string Title { get; set; }
    // Имя иконки из набора веба (например, "dumbbell"). null — показать иконку по типу записи.
    public string? Icon { get; set; }
    // Event — обычная запись, Task — разовая задача с отметкой выполнения,
    // Habit — повторяющаяся задача с отметками по дням.
    public ScheduleKind Kind { get; set; }
    // для повторяющейся записи это дата первого вхождения (seed), остальные считаются от неё
    public DateOnly Date { get; set; }
    // null Start/End означает «дело на день без конкретного времени», оба поля либо заданы, либо пусты
    public TimeOnly? Start { get; set; }
    public TimeOnly? End { get; set; }
    public string? Notes { get; set; }
    // Необязательная награда привычки: показывается после отметки дня.
    public string? Reward { get; set; }
    // Привычка-триггер: «после неё я делаю эту». Только для Habit.
    public Guid? StackAfterId { get; set; }
    public ScheduleRecurrence Recurrence { get; set; }
    // Archived — прошедшая неповторяющаяся запись, переведённая в историю архиватором
    public ScheduleStatus Status { get; set; }
    public DateTimeOffset? ArchivedAt { get; set; }
    // Заполняется только для Task в момент отметки выполнения.
    public DateTimeOffset? CompletedAt { get; set; }
    // Идентификатор последнего опубликованного в Kafka события. Ack с другим id
    // пришёл на устаревшую версию записи и игнорируется.
    public Guid? LastPublishedEventId { get; set; }
    // Когда e_brain подтвердил сохранение последней опубликованной версии.
    // null — текущая версия ещё не сохранена в памяти.
    public DateTimeOffset? MemorySyncedAt { get; set; }
    public DateTimeOffset CreatedAt { get; init; }
}
