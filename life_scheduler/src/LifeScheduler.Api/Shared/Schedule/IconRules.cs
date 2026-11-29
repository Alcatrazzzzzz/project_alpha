using System.Text.RegularExpressions;

namespace LifeScheduler.Api.Shared.Schedule;

/// <summary>Храним имя иконки из набора веба; null означает «иконка по типу записи».</summary>
public static partial class IconRules
{
    public const int MaxLength = 64;

    public static string? Normalize(string? icon) =>
        string.IsNullOrWhiteSpace(icon) ? null : icon.Trim();

    public static void Validate(string? icon, Dictionary<string, string[]> errors)
    {
        var normalized = Normalize(icon);

        if (normalized is null)
            return;

        if (normalized.Length > MaxLength || !Pattern().IsMatch(normalized))
            errors[nameof(icon)] =
                ["Иконка задаётся латиницей: строчные a–z, цифры и дефис."];
    }

    [GeneratedRegex("^[a-z0-9-]+$")]
    private static partial Regex Pattern();
}
