using System.Globalization;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal sealed record CollectionDriftContext(
    string[] DeclaredKeys,
    string[] ObservedKeys,
    IReadOnlyList<StacItemDocument> SampleItems,
    StacItemCollectionDocument? ItemsPage,
    StacItemCollectionDocument? NextPage,
    string? AdvertisedLatestDatetime,
    string? LatestObservedDatetime);

internal sealed record CollectionLevelInput(
    ProbeEnvelope<StacCollectionDocument> Detail,
    ProbeEnvelope<StacItemCollectionDocument> Items,
    ProbeEnvelope<StacItemCollectionDocument> Search,
    string[] DriftNotes,
    int SampleCount);

internal sealed record CollectionAnalysisResult(
    string CollectionId,
    StacCollectionDocument DetailDocument,
    StacItemCollectionDocument? ItemsDocument,
    StacItemCollectionDocument? SearchDocument,
    ProbeEnvelope<StacCollectionDocument> Detail,
    ProbeEnvelope<StacItemCollectionDocument> Items,
    ProbeEnvelope<StacItemCollectionDocument> Search,
    ProbeEnvelope<StacItemCollectionDocument>? NextPage,
    string? CollectionListETag);

internal sealed class StacCollectionAnalyzer(StacProbeClient probeClient)
{
    internal const int CollectionItemsLimit = 2;
    private const int CollectionSearchLimit = 3;

    private readonly StacProbeClient _probeClient = probeClient;

    public async Task<CollectionInsight[]> AnalyzeCollectionsAsync(
        StacCollectionDocument[] collections,
        string? collectionListETag,
        CancellationToken cancellationToken)
    {
        using var concurrencyGate = new SemaphoreSlim(4);
        var tasks = collections.Select(async collection =>
        {
            await concurrencyGate.WaitAsync(cancellationToken).ConfigureAwait(false);
            try
            {
                return await AnalyzeCollectionAsync(collection, collectionListETag, cancellationToken)
                    .ConfigureAwait(false);
            }
            finally
            {
                concurrencyGate.Release();
            }
        });

        var insights = await Task.WhenAll(tasks).ConfigureAwait(false);
        return insights
            .OrderBy(static collection => collection.Title, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    private async Task<CollectionInsight> AnalyzeCollectionAsync(
        StacCollectionDocument collection,
        string? collectionListETag,
        CancellationToken cancellationToken)
    {
        var fetched = await FetchCollectionDataAsync(collection, collectionListETag, cancellationToken)
            .ConfigureAwait(false);
        return BuildCollectionInsight(collection, fetched);
    }

    private async Task<CollectionAnalysisResult> FetchCollectionDataAsync(
        StacCollectionDocument collection,
        string? collectionListETag,
        CancellationToken cancellationToken)
    {
        var collectionId = collection.Id ?? "unknown";
        var escapedCollectionId = Uri.EscapeDataString(collectionId);

        var detailTask = _probeClient.ProbeJsonAsync(
            $"/stac/collections/{escapedCollectionId}",
            $"Collection detail {collectionId}",
            StacOpsJsonContext.Default.StacCollectionDocument,
            cancellationToken);
        var itemsTask = _probeClient.ProbeJsonAsync(
            $"/stac/collections/{escapedCollectionId}/items?limit={CollectionItemsLimit.ToString(CultureInfo.InvariantCulture)}",
            $"Collection items {collectionId}",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken);
        var searchTask = _probeClient.ProbeJsonAsync(
            $"/stac/search?collections={escapedCollectionId}&limit={CollectionSearchLimit.ToString(CultureInfo.InvariantCulture)}",
            $"Collection search sample {collectionId}",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken);

        await Task.WhenAll(detailTask, itemsTask, searchTask).ConfigureAwait(false);

        var detail = await detailTask.ConfigureAwait(false);
        var items = await itemsTask.ConfigureAwait(false);
        var search = await searchTask.ConfigureAwait(false);
        var nextPage = await FetchNextPageAsync(collectionId, items.Document, cancellationToken)
            .ConfigureAwait(false);

        return new CollectionAnalysisResult(
            collectionId,
            detail.Document ?? collection,
            items.Document,
            search.Document,
            detail,
            items,
            search,
            nextPage,
            collectionListETag);
    }

    private Task<ProbeEnvelope<StacItemCollectionDocument>?> FetchNextPageAsync(
        string collectionId,
        StacItemCollectionDocument? itemsDocument,
        CancellationToken cancellationToken)
    {
        var nextLink = itemsDocument?.Links?.FirstOrDefault(static link =>
            string.Equals(link.Rel, "next", StringComparison.OrdinalIgnoreCase));
        if (string.IsNullOrWhiteSpace(nextLink?.Href))
        {
            return Task.FromResult<ProbeEnvelope<StacItemCollectionDocument>?>(null);
        }

        return FetchNextPageCoreAsync(collectionId, nextLink.Href!, cancellationToken);
    }

    private async Task<ProbeEnvelope<StacItemCollectionDocument>?> FetchNextPageCoreAsync(
        string collectionId,
        string href,
        CancellationToken cancellationToken)
    {
        return await _probeClient.ProbeJsonAsync(
            href,
            $"Collection page follow-up {collectionId}",
            StacOpsJsonContext.Default.StacItemCollectionDocument,
            cancellationToken).ConfigureAwait(false);
    }

    private static CollectionInsight BuildCollectionInsight(
        StacCollectionDocument collection,
        CollectionAnalysisResult fetched)
    {
        var sampleItems = fetched.SearchDocument?.Features ?? fetched.ItemsDocument?.Features ?? [];
        var observedPrefixes = StacItemInspector.CollectObservedPrefixes(sampleItems);
        var observedProperties = StacItemInspector.CollectObservedProperties(sampleItems);
        var declaredExtensions = fetched.DetailDocument.StacExtensions ?? [];
        var declaredKeys = declaredExtensions
            .Select(StacItemInspector.GetExtensionKeyFromUri)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        var observedKeys = observedPrefixes
            .Select(StacItemInspector.GetExtensionKeyFromPrefix)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();
        var drift = ComputeCollectionDrift(collection, fetched, new DriftKeys(declaredKeys, observedKeys, sampleItems));
        var numberMatched = fetched.SearchDocument?.NumberMatched ?? fetched.ItemsDocument?.NumberMatched;
        var missingDatetimeCount = sampleItems.Count(static item => !StacItemInspector.HasDatetimeProperty(item));
        var level = DetermineCollectionLevel(new CollectionLevelInput(
            fetched.Detail, fetched.Items, fetched.Search, drift.Notes, sampleItems.Length));

        return new CollectionInsight(
            Id: fetched.CollectionId,
            Title: fetched.DetailDocument.Title ?? fetched.DetailDocument.Id ?? fetched.CollectionId,
            Level: level,
            Verdict: BuildCollectionVerdict(level),
            Detail: BuildCollectionDetail(sampleItems.Length, numberMatched, missingDatetimeCount, drift.Notes),
            NumberMatched: numberMatched,
            SampleCount: sampleItems.Length,
            HasItemsLink: fetched.DetailDocument.Links?.Any(static link =>
                string.Equals(link.Rel, "items", StringComparison.OrdinalIgnoreCase)) ?? false,
            SupportsPaging: fetched.NextPage?.Document != null || HasUnresolvedMoreResults(fetched.ItemsDocument),
            MissingDatetimeCount: missingDatetimeCount,
            LatestObservedDatetime: drift.LatestObservedDatetime,
            AdvertisedLatestDatetime: drift.AdvertisedLatestDatetime,
            License: fetched.DetailDocument.License,
            Keywords: fetched.DetailDocument.Keywords ?? [],
            DeclaredExtensions: declaredExtensions,
            DeclaredExtensionKeys: declaredKeys,
            ObservedPrefixes: observedPrefixes,
            ObservedExtensionKeys: observedKeys,
            CachedTemporalDriftDetected: drift.TemporalDriftDetected,
            DriftNotes: drift.Notes,
            CollectionListETag: fetched.CollectionListETag,
            DetailETag: fetched.Detail.Request.ETag,
            EoMetric: StacItemInspector.BuildNumericMetric(sampleItems, "eo:cloud_cover", "avg cloud"),
            ProjectionMetric: StacItemInspector.BuildDistinctMetric(sampleItems, "proj:epsg", "EPSG"),
            ViewMetric: StacItemInspector.BuildNumericMetric(sampleItems, "view:sun_azimuth", "sun azimuth"),
            SampleItems: BuildSamplePreviews(sampleItems),
            ObservedProperties: observedProperties);
    }

    private static CollectionDriftOutcome ComputeCollectionDrift(
        StacCollectionDocument collection,
        CollectionAnalysisResult fetched,
        DriftKeys keys)
    {
        var advertisedLatestDatetime = StacItemInspector.GetAdvertisedLatestDatetime(collection);
        var latestObservedDatetime = StacItemInspector.GetLatestObservedDatetime(keys.SampleItems);
        var cachedTemporalDriftDetected = StacItemInspector.HasCachedTemporalExtentDrift(
            advertisedLatestDatetime,
            latestObservedDatetime);
        var driftContext = new CollectionDriftContext(
            keys.DeclaredKeys,
            keys.ObservedKeys,
            keys.SampleItems,
            fetched.ItemsDocument,
            fetched.NextPage?.Document,
            advertisedLatestDatetime,
            latestObservedDatetime);
        var driftNotes = cachedTemporalDriftDetected
            ? BuildCollectionDriftNotesWithTemporalDrift(driftContext)
            : BuildCollectionDriftNotes(driftContext);

        return new CollectionDriftOutcome(advertisedLatestDatetime, latestObservedDatetime, cachedTemporalDriftDetected, driftNotes);
    }

    private sealed record DriftKeys(string[] DeclaredKeys, string[] ObservedKeys, StacItemDocument[] SampleItems);

    private sealed record CollectionDriftOutcome(
        string? AdvertisedLatestDatetime,
        string? LatestObservedDatetime,
        bool TemporalDriftDetected,
        string[] Notes);

    private static CollectionSampleItem[] BuildSamplePreviews(StacItemDocument[] sampleItems)
        => sampleItems
            .Select(static item => new CollectionSampleItem(
                Id: item.Id ?? "unknown",
                Datetime: StacItemInspector.GetDatetime(item),
                Summary: StacItemInspector.BuildItemSummary(item),
                ObservedPrefixes: StacItemInspector.GetObservedPrefixes(item)))
            .ToArray();

    private static string BuildCollectionVerdict(SignalLevel level) => level switch
    {
        SignalLevel.Fail => "Collection probe failed",
        SignalLevel.Warn => "Compatibility warning",
        _ => "Healthy"
    };

    private static SignalLevel DetermineCollectionLevel(CollectionLevelInput input)
    {
        if (!input.Detail.IsSuccess || !input.Items.IsSuccess || !input.Search.IsSuccess)
        {
            return SignalLevel.Fail;
        }

        if (input.SampleCount == 0 || input.DriftNotes.Length > 0)
        {
            return SignalLevel.Warn;
        }

        return SignalLevel.Pass;
    }

    private static string BuildCollectionDetail(
        int sampleCount,
        long? numberMatched,
        int missingDatetimeCount,
        string[] driftNotes)
    {
        var parts = new List<string>
        {
            numberMatched.HasValue
                ? $"Matched {numberMatched.Value.ToString(CultureInfo.InvariantCulture)} item(s)."
                : $"Sampled {sampleCount.ToString(CultureInfo.InvariantCulture)} item(s)."
        };

        if (missingDatetimeCount > 0)
        {
            parts.Add($"{missingDatetimeCount.ToString(CultureInfo.InvariantCulture)} sampled item(s) are missing datetime.");
        }

        if (driftNotes.Length > 0)
        {
            parts.AddRange(driftNotes);
        }

        return string.Join(" ", parts);
    }

    private static string[] BuildCollectionDriftNotes(CollectionDriftContext context)
        => BuildBaseCollectionDriftNotes(context).ToArray();

    private static string[] BuildCollectionDriftNotesWithTemporalDrift(CollectionDriftContext context)
    {
        var notes = BuildBaseCollectionDriftNotes(context);
        notes.Add(
            $"Live item timestamps reached {context.LatestObservedDatetime}, but the cached /stac/collections extent still ended at {context.AdvertisedLatestDatetime}.");
        return notes.ToArray();
    }

    private static List<string> BuildBaseCollectionDriftNotes(CollectionDriftContext context)
    {
        var notes = new List<string>();
        var undeclaredObserved = context.ObservedKeys
            .Except(context.DeclaredKeys, StringComparer.OrdinalIgnoreCase)
            .OrderBy(StacItemInspector.GetExtensionLabel, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (undeclaredObserved.Length > 0)
        {
            notes.Add($"Observed {string.Join(", ", undeclaredObserved.Select(StacItemInspector.GetExtensionLabel))} signals without matching declarations.");
        }

        var declaredWithoutEvidence = context.DeclaredKeys
            .Except(context.ObservedKeys, StringComparer.OrdinalIgnoreCase)
            .OrderBy(StacItemInspector.GetExtensionLabel, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        if (declaredWithoutEvidence.Length > 0)
        {
            notes.Add($"Declared {string.Join(", ", declaredWithoutEvidence.Select(StacItemInspector.GetExtensionLabel))} without sampled item evidence.");
        }

        var missingDatetime = context.SampleItems.Count(static item => !StacItemInspector.HasDatetimeProperty(item));
        if (missingDatetime > 0)
        {
            notes.Add("Sampled items omitted the required datetime field.");
        }

        if (context.NextPage == null && HasUnresolvedMoreResults(context.ItemsPage))
        {
            notes.Add("The items listing advertised more results than were returned, but the next page did not resolve.");
        }

        return notes;
    }

    private static bool HasUnresolvedMoreResults(StacItemCollectionDocument? itemsPage)
        => (itemsPage?.NumberMatched ?? itemsPage?.NumberReturned ?? 0) > (itemsPage?.NumberReturned ?? 0);
}
