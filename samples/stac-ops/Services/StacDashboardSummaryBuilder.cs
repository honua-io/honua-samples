using System.Globalization;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal sealed record DashboardSummaryContext(
    string SourceBaseUrl,
    ProbeEnvelope<string> Live,
    ProbeEnvelope<string> Ready,
    ProbeEnvelope<StacCatalogDocument> Catalog,
    ProbeEnvelope<StacCollectionsResponseDocument> Collections,
    CollectionInsight[] CollectionInsights,
    QueryProbeInsight[] QueryProbes,
    HashSet<string> CatalogChildIds,
    HashSet<string> CollectionIds,
    MetadataDriftSummary Drift);

internal static class StacDashboardSummaryBuilder
{
    public static StatusCard[] BuildStatusCards(DashboardSummaryContext context)
        => BuildStatusCardsCore(
            context,
            new StatusCard(
                Title: "Discovery Freshness",
                Level: SignalLevel.Pass,
                Summary: "Search and metadata stayed aligned",
                Detail: "The global search sample stayed inside the cached metadata footprint."));

    public static StatusCard[] BuildStatusCardsWithDrift(DashboardSummaryContext context)
        => BuildStatusCardsCore(
            context,
            new StatusCard(
                Title: "Discovery Freshness",
                Level: SignalLevel.Warn,
                Summary: "Metadata cache drift suspected",
                Detail: StacQueryProbeEvaluators.BuildStaleMetadataDetail(context.Drift)));

    public static string[] BuildNotes(DashboardSummaryContext context)
        => BuildNotesCore(context, driftNote: null);

    public static string[] BuildNotesWithDrift(DashboardSummaryContext context)
        => BuildNotesCore(context, $"Stale metadata risk: {StacQueryProbeEvaluators.BuildStaleMetadataDetail(context.Drift)}");

    public static ExtensionInsight[] BuildExtensionInsights(IEnumerable<CollectionInsight> collections)
    {
        var collectionList = collections.ToArray();
        var allKeys = collectionList
            .SelectMany(static collection => collection.DeclaredExtensionKeys.Concat(collection.ObservedExtensionKeys))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(StacItemInspector.GetExtensionLabel, StringComparer.OrdinalIgnoreCase);

        return allKeys
            .Select(key => BuildExtensionInsight(key, collectionList))
            .ToArray();
    }

    private static StatusCard[] BuildStatusCardsCore(DashboardSummaryContext context, StatusCard freshnessCard)
    {
        var catalogDrift = context.CatalogChildIds
            .Except(context.CollectionIds, StringComparer.OrdinalIgnoreCase)
            .OrderBy(static id => id, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        var cacheValidatorWarning = string.IsNullOrWhiteSpace(context.Catalog.Request.ETag) ||
            string.IsNullOrWhiteSpace(context.Collections.Request.ETag) ||
            context.CollectionInsights.Any(static collection => string.IsNullOrWhiteSpace(collection.DetailETag));

        return
        [
            CreateHealthStatusCard("Liveness", context.Live, "Healthy"),
            CreateHealthStatusCard("Readiness", context.Ready, "Ready"),
            new StatusCard(
                Title: "Catalog",
                Level: context.Catalog.IsSuccess && context.Collections.IsSuccess
                    ? catalogDrift.Length == 0 ? SignalLevel.Pass : SignalLevel.Warn
                    : SignalLevel.Fail,
                Summary: context.Catalog.IsSuccess && context.Collections.IsSuccess
                    ? "Catalog and collection listing resolved"
                    : "Catalog discovery failed",
                Detail: catalogDrift.Length == 0
                    ? $"{context.CollectionInsights.Length} collection(s) are visible in the current STAC listing."
                    : $"Catalog child links missing from /stac/collections: {string.Join(", ", catalogDrift)}."),
            new StatusCard(
                Title: "Cache Validators",
                Level: cacheValidatorWarning ? SignalLevel.Warn : SignalLevel.Pass,
                Summary: cacheValidatorWarning ? "Metadata validators are incomplete" : "Metadata validators are present",
                Detail: cacheValidatorWarning
                    ? "One or more STAC metadata routes did not expose an ETag header during this run."
                    : "The sampled /stac, /stac/collections, and /stac/collections/{id} responses all advertised strong ETags."),
            freshnessCard,
            new StatusCard(
                Title: "Compatibility",
                Level: StacItemInspector.HighestLevel(
                    context.CollectionInsights.Select(static collection => collection.Level)
                        .Concat(context.QueryProbes.Select(static probe => probe.Level))),
                Summary: BuildCompatibilitySummary(context.CollectionInsights, context.QueryProbes),
                Detail: BuildCompatibilityDetail(context.CollectionInsights, context.QueryProbes))
        ];
    }

    private static string[] BuildNotesCore(DashboardSummaryContext context, string? driftNote)
    {
        var notes = new List<string>
        {
            $"Source: {context.SourceBaseUrl}",
            "Declared STAC support is taken from conformsTo and stac_extensions. Observed extension usage is inferred from live namespaced properties and assets."
        };

        if (driftNote is not null)
        {
            notes.Add(driftNote);
        }

        var warningCollections = context.CollectionInsights
            .Where(static collection => collection.Level == SignalLevel.Warn)
            .Select(static collection => $"{collection.Id}: {collection.Verdict}")
            .ToArray();
        if (warningCollections.Length > 0)
        {
            notes.Add($"Collection warnings: {string.Join(" | ", warningCollections)}");
        }

        var warningProbes = context.QueryProbes
            .Where(static probe => probe.Level is SignalLevel.Warn or SignalLevel.Fail)
            .Select(static probe => $"{probe.Label}: {probe.Verdict}")
            .ToArray();
        if (warningProbes.Length > 0)
        {
            notes.Add($"Workbench findings: {string.Join(" | ", warningProbes)}");
        }

        return notes.ToArray();
    }

    private static ExtensionInsight BuildExtensionInsight(string key, CollectionInsight[] collections)
    {
        var relatedCollections = collections
            .Where(collection => collection.DeclaredExtensionKeys.Contains(key, StringComparer.OrdinalIgnoreCase) ||
                collection.ObservedExtensionKeys.Contains(key, StringComparer.OrdinalIgnoreCase))
            .ToArray();
        var declaredCollections = relatedCollections
            .Where(collection => collection.DeclaredExtensionKeys.Contains(key, StringComparer.OrdinalIgnoreCase))
            .Select(static collection => collection.Title)
            .ToArray();
        var observedCollections = relatedCollections
            .Where(collection => collection.ObservedExtensionKeys.Contains(key, StringComparer.OrdinalIgnoreCase))
            .Select(static collection => collection.Title)
            .ToArray();
        var label = StacItemInspector.GetExtensionLabel(key);
        var driftCollections = relatedCollections
            .Where(collection => collection.DriftNotes.Any(note =>
                note.Contains(label, StringComparison.OrdinalIgnoreCase) ||
                note.Contains(key, StringComparison.OrdinalIgnoreCase)))
            .Select(static collection => collection.Title)
            .ToArray();
        var metricSummary = string.Join(
            " | ",
            relatedCollections
                .Select(collection => BuildExtensionMetricSummary(collection, key))
                .Where(static summary => !string.IsNullOrWhiteSpace(summary)));
        var level = driftCollections.Length > 0
            ? SignalLevel.Warn
            : declaredCollections.Length > 0 || observedCollections.Length > 0
                ? SignalLevel.Pass
                : SignalLevel.Info;

        return new ExtensionInsight(
            Key: key,
            Label: label,
            Level: level,
            DeclaredSummary: declaredCollections.Length == 0
                ? "Not declared"
                : $"Declared by {declaredCollections.Length.ToString(CultureInfo.InvariantCulture)} collection(s)",
            ObservedSummary: observedCollections.Length == 0
                ? "No observed usage"
                : $"Observed in {observedCollections.Length.ToString(CultureInfo.InvariantCulture)} collection(s)",
            Verdict: driftCollections.Length == 0 ? "Aligned" : "Declaration drift",
            Detail: driftCollections.Length == 0
                ? "Declared and observed extension signals stayed aligned in the sampled data."
                : $"Observed usage drifted in: {string.Join(", ", driftCollections)}.",
            MetricSummary: string.IsNullOrWhiteSpace(metricSummary)
                ? "No extension-specific metric observed in the sampled items."
                : metricSummary);
    }

    private static string BuildExtensionMetricSummary(CollectionInsight collection, string key) => key switch
    {
        "eo" when !string.IsNullOrWhiteSpace(collection.EoMetric) => $"{collection.Title}: {collection.EoMetric}",
        "proj" when !string.IsNullOrWhiteSpace(collection.ProjectionMetric) => $"{collection.Title}: {collection.ProjectionMetric}",
        "view" when !string.IsNullOrWhiteSpace(collection.ViewMetric) => $"{collection.Title}: {collection.ViewMetric}",
        _ => string.Empty
    };

    private static StatusCard CreateHealthStatusCard(string title, ProbeEnvelope<string> probe, string expectedValue)
    {
        var body = probe.BodyText?.Trim();
        var isExpected = probe.IsSuccess && string.Equals(body, expectedValue, StringComparison.OrdinalIgnoreCase);

        return new StatusCard(
            Title: title,
            Level: isExpected ? SignalLevel.Pass : SignalLevel.Fail,
            Summary: isExpected ? body ?? expectedValue : "Health check did not return the expected payload",
            Detail: isExpected
                ? $"{title} endpoint returned '{body}' with HTTP {probe.Request.StatusCode.ToString(CultureInfo.InvariantCulture)}."
                : $"{title} endpoint returned HTTP {probe.Request.StatusCode.ToString(CultureInfo.InvariantCulture)} and body '{body ?? "<empty>"}'.");
    }

    private static string BuildCompatibilitySummary(CollectionInsight[] collections, QueryProbeInsight[] probes)
    {
        var warnings = collections.Count(static collection => collection.Level == SignalLevel.Warn) +
            probes.Count(static probe => probe.Level == SignalLevel.Warn);
        var failures = collections.Count(static collection => collection.Level == SignalLevel.Fail) +
            probes.Count(static probe => probe.Level == SignalLevel.Fail);

        return failures > 0
            ? $"{failures.ToString(CultureInfo.InvariantCulture)} blocking finding(s), {warnings.ToString(CultureInfo.InvariantCulture)} warning(s)"
            : warnings > 0
                ? $"{warnings.ToString(CultureInfo.InvariantCulture)} warning signal(s) surfaced"
                : "All sampled compatibility checks passed";
    }

    private static string BuildCompatibilityDetail(CollectionInsight[] collections, QueryProbeInsight[] probes)
    {
        var findings = collections
            .Where(static collection => collection.Level is SignalLevel.Warn or SignalLevel.Fail)
            .Select(static collection => $"{collection.Title}: {collection.Detail}")
            .Concat(probes
                .Where(static probe => probe.Level is SignalLevel.Warn or SignalLevel.Fail)
                .Select(static probe => $"{probe.Label}: {probe.Detail}"))
            .Take(3)
            .ToArray();

        return findings.Length == 0
            ? "The sampled metadata, collection probes, and query workbench did not surface compatibility drift."
            : string.Join(" ", findings);
    }
}
