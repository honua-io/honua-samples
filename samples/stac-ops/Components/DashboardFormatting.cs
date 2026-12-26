using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Components;

internal static class DashboardFormatting
{
    public static string GetLevelCss(SignalLevel level) => level switch
    {
        SignalLevel.Pass => "pass",
        SignalLevel.Warn => "warn",
        SignalLevel.Fail => "fail",
        _ => "info"
    };

    public static string Shorten(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return "none";
        }

        return value.Length <= 22
            ? value
            : $"{value[..10]}...{value[^8..]}";
    }
}
