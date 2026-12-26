using System.Globalization;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal sealed class StacOpsDashboardService(HttpClient httpClient)
{
    private const int GlobalSearchLimit = 50;

    private readonly HttpClient _httpClient = httpClient;

    public async Task<DashboardSnapshot> LoadAsync(string? sourceInput, CancellationToken cancellationToken)
    {
        var sourceBaseUrl = StacProbeClient.ResolveSourceBaseUrl(_httpClient, sourceInput);
        var probeClient = new StacProbeClient(_httpClient, sourceBaseUrl);
        var discovery = await FetchDiscoveryAsync(probeClient, cancellationToken).ConfigureAwait(false);

        var collectionAnalyzer = new StacCollectionAnalyzer(probeClient);
        var collectionDocuments = discovery.Collections.Document?.Collections ?? [];
        var collectionInsights = await collectionAnalyzer
            .AnalyzeCollectionsAsync(collectionDocuments, discovery.Collections.Request.ETag, cancellationToken)
            .ConfigureAwait(false);

        var globalSearch = await probeClient.ProbeJsonAsync(
            $"/stac/search?limit={GlobalSearchLimit.ToString(CultureInfo.InvariantCulture)}",
            "Global search sample",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        var collectionIds = collectionInsights
            .Select(static collection => collection.Id)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);
        var drift = ComputeMetadataDrift(collectionIds, collectionInsights, globalSearch.Document);
        var queryProbeRunner = new StacQueryProbeRunner(probeClient);
        var queryProbes = drift.HasDrift
            ? await queryProbeRunner.BuildQueryProbesWithDriftAsync(collectionInsights, drift, cancellationToken).ConfigureAwait(false)
            : await queryProbeRunner.BuildQueryProbesAsync(collectionInsights, cancellationToken).ConfigureAwait(false);

        var summaryContext = new DashboardSummaryContext(
            SourceBaseUrl: sourceBaseUrl,
            Live: discovery.Live,
            Ready: discovery.Ready,
            Catalog: discovery.Catalog,
            Collections: discovery.Collections,
            CollectionInsights: collectionInsights,
            QueryProbes: queryProbes,
            CatalogChildIds: StacItemInspector.ExtractCatalogChildIds(discovery.Catalog.Document),
            CollectionIds: collectionIds,
            Drift: drift);

        return new DashboardSnapshot(
            SourceBaseUrl: sourceBaseUrl,
            GeneratedAt: DateTimeOffset.UtcNow,
            StatusCards: drift.HasDrift
                ? StacDashboardSummaryBuilder.BuildStatusCardsWithDrift(summaryContext)
                : StacDashboardSummaryBuilder.BuildStatusCards(summaryContext),
            Collections: collectionInsights,
            Extensions: StacDashboardSummaryBuilder.BuildExtensionInsights(collectionInsights),
            QueryProbes: queryProbes,
            RequestLedger: probeClient.Ledger.ToArray(),
            ConformanceClasses: discovery.Catalog.Document?.ConformsTo ?? [],
            StaleMetadataSuspected: drift.HasDrift,
            Notes: drift.HasDrift
                ? StacDashboardSummaryBuilder.BuildNotesWithDrift(summaryContext)
                : StacDashboardSummaryBuilder.BuildNotes(summaryContext));
    }

    private static async Task<DiscoveryResults> FetchDiscoveryAsync(
        StacProbeClient probeClient,
        CancellationToken cancellationToken)
    {
        var liveTask = probeClient.ProbeTextAsync("/healthz/live", "Liveness check", cancellationToken);
        var readyTask = probeClient.ProbeTextAsync("/healthz/ready", "Readiness check", cancellationToken);
        var catalogTask = probeClient.ProbeJsonAsync(
            "/stac",
            "Catalog discovery",
            StacOpsJsonContext.Default.StacCatalogDocument,
            cancellationToken);
        var collectionsTask = probeClient.ProbeJsonAsync(
            "/stac/collections",
            "Collection discovery",
            StacOpsJsonContext.Default.StacCollectionsResponseDocument,
            cancellationToken);

        await Task.WhenAll(liveTask, readyTask, catalogTask, collectionsTask).ConfigureAwait(false);

        return new DiscoveryResults(
            await liveTask.ConfigureAwait(false),
            await readyTask.ConfigureAwait(false),
            await catalogTask.ConfigureAwait(false),
            await collectionsTask.ConfigureAwait(false));
    }

    private static MetadataDriftSummary ComputeMetadataDrift(
        HashSet<string> collectionIds,
        CollectionInsight[] collectionInsights,
        StacItemCollectionDocument? globalSearchDocument)
    {
        var missingCollectionIds = StacItemInspector.ExtractSearchCollectionIds(globalSearchDocument)
            .Where(id => !collectionIds.Contains(id))
            .OrderBy(static id => id, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        var staleCollectionIds = collectionInsights
            .Where(static collection => collection.CachedTemporalDriftDetected)
            .Select(static collection => collection.Id)
            .OrderBy(static id => id, StringComparer.OrdinalIgnoreCase)
            .ToArray();

        return new MetadataDriftSummary(missingCollectionIds, staleCollectionIds);
    }

    private sealed record DiscoveryResults(
        ProbeEnvelope<string> Live,
        ProbeEnvelope<string> Ready,
        ProbeEnvelope<StacCatalogDocument> Catalog,
        ProbeEnvelope<StacCollectionsResponseDocument> Collections);
}
