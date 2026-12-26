namespace Honua.StacOpsDemo.Services;

internal sealed class DashboardSourceState
{
    public string InputText { get; set; } = string.Empty;

    public string? AppliedSource { get; private set; }

    public void SyncFromLocation(string? sourceFromLocation)
    {
        var normalized = Normalize(sourceFromLocation);
        AppliedSource = normalized;
        InputText = normalized ?? string.Empty;
    }

    public string? NormalizeDraftForApply() => Normalize(InputText);

    public string? ClearDraft()
    {
        InputText = string.Empty;
        return null;
    }

    private static string? Normalize(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
