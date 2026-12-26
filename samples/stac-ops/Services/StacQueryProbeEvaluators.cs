using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal static class StacQueryProbeEvaluators
{
    public static QueryProbeInsight EvaluatePagingAdvancement(
        ProbeEnvelope<StacItemCollectionDocument> firstPage,
        ProbeEnvelope<StacItemCollectionDocument> secondPage)
    {
        if (!secondPage.IsSuccess)
        {
            return new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Fail,
                Verdict: "Follow-up page request failed",
                Detail: "The next link returned by the first page did not produce a healthy follow-up response.",
                RequestPath: secondPage.Request.Url);
        }

        var firstIds = ReadItemIds(firstPage.Document);
        var secondIds = ReadItemIds(secondPage.Document);
        if (secondIds.Count == 0)
        {
            return new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Warn,
                Verdict: "Page advancement not established",
                Detail: "The next link returned no identifiable items, so continuity could not be proven from live data.",
                RequestPath: secondPage.Request.Url);
        }

        var overlap = firstIds.Intersect(secondIds, StringComparer.OrdinalIgnoreCase).ToArray();
        return overlap.Length == 0
            ? new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Pass,
                Verdict: "Pages advanced cleanly",
                Detail: "The next link returned a non-overlapping second page for the sampled collection.",
                RequestPath: secondPage.Request.Url)
            : new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Warn,
                Verdict: "Overlapping page contents",
                Detail: $"The sampled next link repeated item ids across pages: {string.Join(", ", overlap)}.",
                RequestPath: secondPage.Request.Url);
    }

    public static QueryProbeInsight EvaluateSortOrder(
        ProbeEnvelope<StacItemCollectionDocument> probe,
        string sortField)
    {
        if (!probe.IsSuccess)
        {
            return new QueryProbeInsight(
                Label: "Sort probe",
                Level: SignalLevel.Fail,
                Verdict: "Sort request failed",
                Detail: $"Sorting by '{sortField}' did not produce a successful response.",
                RequestPath: probe.Request.Url);
        }

        var sampledItems = probe.Document?.Features ?? [];
        if (sampledItems.Length < 2)
        {
            return new QueryProbeInsight(
                Label: "Sort probe",
                Level: SignalLevel.Warn,
                Verdict: $"Not enough samples to confirm '{sortField}'",
                Detail: "The sampled search response did not return enough items to prove descending order from live data.",
                RequestPath: probe.Request.Url);
        }

        var comparableValues = sampledItems
            .Select(item => StacItemInspector.TryReadComparable(item.Properties, sortField))
            .ToArray();
        if (comparableValues.Any(static value => !value.HasValue))
        {
            return new QueryProbeInsight(
                Label: "Sort probe",
                Level: SignalLevel.Warn,
                Verdict: $"Order not asserted for '{sortField}'",
                Detail: "The sort request succeeded, but the sampled field values were not uniformly numeric or RFC 3339 timestamps, so the dashboard did not treat their order as proof of sorting behavior.",
                RequestPath: probe.Request.Url);
        }

        var values = comparableValues.Select(static value => value!.Value).ToArray();
        var isDescending = values.Length < 2 || values.SequenceEqual(values.OrderDescending());
        return new QueryProbeInsight(
            Label: "Sort probe",
            Level: isDescending ? SignalLevel.Pass : SignalLevel.Warn,
            Verdict: isDescending ? $"Sort honored for '{sortField}'" : $"Sort order drift for '{sortField}'",
            Detail: isDescending
                ? "The sampled search response preserved descending order across the comparable values returned."
                : "The returned sequence did not match the expected descending order for the sampled field.",
            RequestPath: probe.Request.Url);
    }

    public static string BuildStaleMetadataDetail(MetadataDriftSummary drift)
    {
        var details = new List<string>();
        if (drift.MissingCollectionIds.Length > 0)
        {
            details.Add($"Search surfaced collection ids missing from cached metadata: {string.Join(", ", drift.MissingCollectionIds)}.");
        }

        if (drift.StaleCollectionIds.Length > 0)
        {
            details.Add($"Live item timestamps exceeded cached temporal extents for collection ids: {string.Join(", ", drift.StaleCollectionIds)}.");
        }

        return details.Count == 0
            ? "The global search sample stayed inside the cached metadata footprint."
            : string.Join(" ", details);
    }

    public static QueryProbeInsight EvaluateFilterResponse(ProbeEnvelope<StacItemCollectionDocument> probe)
    {
        if (!probe.IsSuccess)
        {
            return new QueryProbeInsight(
                Label: "Filter probe",
                Level: SignalLevel.Fail,
                Verdict: "Filter request failed",
                Detail: "The sampled CQL2 text filter request did not return a successful response.",
                RequestPath: probe.Request.Url);
        }

        var mismatches = probe.Document?.Features?
            .Where(static item => StacItemInspector.TryReadNumeric(item.Properties, "quality_score") is not { } score ||
                !double.IsFinite(score) ||
                score < 70d)
            .Select(static item => item.Id ?? "unknown")
            .ToArray() ?? [];

        return new QueryProbeInsight(
            Label: "Filter probe",
            Level: mismatches.Length == 0 ? SignalLevel.Pass : SignalLevel.Warn,
            Verdict: mismatches.Length == 0 ? "CQL2 filter matched the sampled values" : "Filter/search mismatch detected",
            Detail: mismatches.Length == 0
                ? "Every returned item satisfied the sampled quality_score threshold."
                : $"Returned item ids with missing, nonnumeric, nonfinite or below-threshold scores: {string.Join(", ", mismatches)}.",
            RequestPath: probe.Request.Url);
    }

    private static HashSet<string> ReadItemIds(StacItemCollectionDocument? document)
        => document?.Features?
            .Select(static item => item.Id)
            .Where(static id => !string.IsNullOrWhiteSpace(id))
            .Cast<string>()
            .ToHashSet(StringComparer.OrdinalIgnoreCase)
            ?? new HashSet<string>(StringComparer.OrdinalIgnoreCase);
}
