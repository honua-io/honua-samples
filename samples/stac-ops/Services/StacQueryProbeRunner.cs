using System.Globalization;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal sealed record MetadataDriftSummary(
    string[] MissingCollectionIds,
    string[] StaleCollectionIds)
{
    public bool HasDrift => MissingCollectionIds.Length > 0 || StaleCollectionIds.Length > 0;
}

internal sealed class StacQueryProbeRunner(StacProbeClient probeClient)
{
    private static readonly HashSet<string> NonRemovableFieldProperties = new(StringComparer.OrdinalIgnoreCase)
    {
        "datetime"
    };

    private readonly StacProbeClient _probeClient = probeClient;

    public async Task<QueryProbeInsight[]> BuildQueryProbesAsync(
        CollectionInsight[] collections,
        CancellationToken cancellationToken)
    {
        var primaryCollection = SelectPrimaryCollection(collections);
        if (primaryCollection is null)
        {
            return [BuildNoCollectionsProbe()];
        }

        var probes = await RunCoreSearchProbesAsync(primaryCollection, cancellationToken).ConfigureAwait(false);
        probes.Add(new QueryProbeInsight(
            Label: "Metadata/search drift",
            Level: SignalLevel.Pass,
            Verdict: "Search scope matches metadata listings",
            Detail: "The global search sample stayed within the collections advertised by the catalog and collection listing.",
            RequestPath: "/stac/search?limit=50"));
        return probes.ToArray();
    }

    public async Task<QueryProbeInsight[]> BuildQueryProbesWithDriftAsync(
        CollectionInsight[] collections,
        MetadataDriftSummary drift,
        CancellationToken cancellationToken)
    {
        var primaryCollection = SelectPrimaryCollection(collections);
        if (primaryCollection is null)
        {
            return [BuildNoCollectionsProbe()];
        }

        var probes = await RunCoreSearchProbesAsync(primaryCollection, cancellationToken).ConfigureAwait(false);
        probes.Add(new QueryProbeInsight(
            Label: "Metadata/search drift",
            Level: SignalLevel.Warn,
            Verdict: "Freshness drift detected",
            Detail: StacQueryProbeEvaluators.BuildStaleMetadataDetail(drift),
            RequestPath: "/stac/search?limit=50"));
        return probes.ToArray();
    }

    private async Task<List<QueryProbeInsight>> RunCoreSearchProbesAsync(
        CollectionInsight primaryCollection,
        CancellationToken cancellationToken)
    {
        return
        [
            await BuildBaselineProbeAsync(primaryCollection, cancellationToken).ConfigureAwait(false),
            await BuildPagingProbeAsync(primaryCollection, cancellationToken).ConfigureAwait(false),
            await BuildSortProbeAsync(primaryCollection, cancellationToken).ConfigureAwait(false),
            await BuildFieldsProbeAsync(primaryCollection, cancellationToken).ConfigureAwait(false),
            await BuildFilterProbeAsync(primaryCollection, cancellationToken).ConfigureAwait(false)
        ];
    }

    private async Task<QueryProbeInsight> BuildBaselineProbeAsync(
        CollectionInsight collection,
        CancellationToken cancellationToken)
    {
        var escapedCollectionId = Uri.EscapeDataString(collection.Id);
        var baselineSearch = await _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit={StacCollectionAnalyzer.CollectionItemsLimit.ToString(CultureInfo.InvariantCulture)}",
            "Query workbench baseline search",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);
        return new QueryProbeInsight(
            Label: "Baseline search",
            Level: baselineSearch.IsSuccess ? SignalLevel.Pass : SignalLevel.Fail,
            Verdict: baselineSearch.IsSuccess ? "Search returned a live sample" : "Search request failed",
            Detail: baselineSearch.IsSuccess
                ? $"{baselineSearch.Document?.NumberReturned ?? baselineSearch.Document?.Features?.Length ?? 0} item(s) returned for collection {collection.Id}."
                : "The baseline STAC search request did not return a 200 response.",
            RequestPath: baselineSearch.Request.Url);
    }

    private async Task<QueryProbeInsight> BuildPagingProbeAsync(
        CollectionInsight collection,
        CancellationToken cancellationToken)
    {
        var escapedCollectionId = Uri.EscapeDataString(collection.Id);
        var firstPage = await _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit={StacCollectionAnalyzer.CollectionItemsLimit.ToString(CultureInfo.InvariantCulture)}",
            "Query workbench paging page 1",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        if (!firstPage.IsSuccess)
        {
            return new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Fail,
                Verdict: "Initial page request failed",
                Detail: "The workbench could not retrieve the first search page to validate pagination.",
                RequestPath: firstPage.Request.Url);
        }

        var nextLink = firstPage.Document?.Links?.FirstOrDefault(static link =>
            string.Equals(link.Rel, "next", StringComparison.OrdinalIgnoreCase));
        if (string.IsNullOrWhiteSpace(nextLink?.Href))
        {
            return new QueryProbeInsight(
                Label: "Paging continuity",
                Level: SignalLevel.Warn,
                Verdict: "Single-page sample",
                Detail: "The selected collection did not expose a next link in the sampled response, so continuity could not be proven from live data.",
                RequestPath: firstPage.Request.Url);
        }

        var secondPage = await _probeClient.ProbeJsonAsync(
            nextLink.Href!,
            "Query workbench paging page 2",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        return StacQueryProbeEvaluators.EvaluatePagingAdvancement(firstPage, secondPage);
    }

    private async Task<QueryProbeInsight> BuildSortProbeAsync(
        CollectionInsight collection,
        CancellationToken cancellationToken)
    {
        var sortField = SelectSortField(collection);
        if (string.IsNullOrWhiteSpace(sortField))
        {
            return new QueryProbeInsight(
                Label: "Sort probe",
                Level: SignalLevel.Warn,
                Verdict: "No sortable sample field",
                Detail: "The sampled collection did not expose a stable property to use for a live sort probe.",
                RequestPath: $"/stac/search?collections={collection.Id}&sortby=-<field>");
        }

        var escapedCollectionId = Uri.EscapeDataString(collection.Id);
        var escapedSortField = Uri.EscapeDataString($"-{sortField}");
        var probe = await _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit=3&sortby={escapedSortField}",
            "Query workbench sort probe",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        return StacQueryProbeEvaluators.EvaluateSortOrder(probe, sortField);
    }

    private async Task<QueryProbeInsight> BuildFieldsProbeAsync(
        CollectionInsight collection,
        CancellationToken cancellationToken)
    {
        var removableField = collection.ObservedProperties.FirstOrDefault(static property =>
            string.Equals(property, "name", StringComparison.OrdinalIgnoreCase))
            ?? collection.ObservedProperties.FirstOrDefault(static property => !NonRemovableFieldProperties.Contains(property));

        if (string.IsNullOrWhiteSpace(removableField))
        {
            return new QueryProbeInsight(
                Label: "Fields probe",
                Level: SignalLevel.Warn,
                Verdict: "No removable property found",
                Detail: "The sampled collection did not expose a stable property that could be removed with the fields extension.",
                RequestPath: $"/stac/search?collections={collection.Id}&fields=properties,-<field>");
        }

        var escapedCollectionId = Uri.EscapeDataString(collection.Id);
        var fieldsValue = Uri.EscapeDataString($"properties,-{removableField}");
        var probe = await _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit=1&fields={fieldsValue}",
            "Query workbench fields probe",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        if (!probe.IsSuccess)
        {
            return new QueryProbeInsight(
                Label: "Fields probe",
                Level: SignalLevel.Fail,
                Verdict: "Fields request failed",
                Detail: $"The fields extension request that excluded '{removableField}' did not complete successfully.",
                RequestPath: probe.Request.Url);
        }

        var feature = probe.Document?.Features?.FirstOrDefault();
        var removed = feature is not null && !feature.Properties.TryGetProperty(removableField, out _);
        return new QueryProbeInsight(
            Label: "Fields probe",
            Level: removed ? SignalLevel.Pass : SignalLevel.Warn,
            Verdict: removed ? $"Property '{removableField}' excluded" : $"Property '{removableField}' still present",
            Detail: removed
                ? "The sampled item omitted the requested property while preserving the rest of the STAC envelope."
                : "The sampled response still contained the property that the fields extension requested to remove.",
            RequestPath: probe.Request.Url);
    }

    private async Task<QueryProbeInsight> BuildFilterProbeAsync(
        CollectionInsight collection,
        CancellationToken cancellationToken)
    {
        if (!collection.ObservedProperties.Contains("quality_score", StringComparer.OrdinalIgnoreCase))
        {
            return new QueryProbeInsight(
                Label: "Filter probe",
                Level: SignalLevel.Warn,
                Verdict: "No deterministic filter field",
                Detail: "The sampled collection did not expose the seeded quality_score field used for the live CQL2 filter probe.",
                RequestPath: $"/stac/search?collections={collection.Id}&filter=quality_score >= 70");
        }

        var escapedCollectionId = Uri.EscapeDataString(collection.Id);
        var filterValue = Uri.EscapeDataString("quality_score >= 70");
        var probe = await _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit=5&filter={filterValue}&filter-lang=cql2-text",
            "Query workbench filter probe",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);

        return StacQueryProbeEvaluators.EvaluateFilterResponse(probe);
    }

    private static CollectionInsight? SelectPrimaryCollection(CollectionInsight[] collections)
        => collections
            .OrderByDescending(static collection => collection.NumberMatched ?? collection.SampleCount)
            .ThenBy(static collection => collection.Title, StringComparer.OrdinalIgnoreCase)
            .FirstOrDefault();

    private static QueryProbeInsight BuildNoCollectionsProbe()
        => new(
            Label: "Search baseline",
            Level: SignalLevel.Fail,
            Verdict: "No collections discovered",
            Detail: "The demo could not find a collection to exercise live STAC search.",
            RequestPath: "/stac/search");

    private static string? SelectSortField(CollectionInsight collection)
        => collection.ObservedProperties.FirstOrDefault(static property =>
            string.Equals(property, "observed_at", StringComparison.OrdinalIgnoreCase))
            ?? collection.ObservedProperties.FirstOrDefault(static property =>
                string.Equals(property, "quality_score", StringComparison.OrdinalIgnoreCase))
            ?? collection.ObservedProperties.FirstOrDefault();
}
