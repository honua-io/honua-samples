using System.Globalization;
using System.Text.Json;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal static class StacItemInspector
{
    private static readonly ExtensionDescriptor[] KnownExtensions =
    [
        new("eo", "EO", "/eo/"),
        new("proj", "Projection", "/projection/"),
        new("view", "View", "/view/")
    ];

    private static readonly Dictionary<string, ExtensionDescriptor> KnownExtensionsByKey =
        KnownExtensions.ToDictionary(static descriptor => descriptor.Key, StringComparer.OrdinalIgnoreCase);

    public static string BuildItemSummary(StacItemDocument item)
    {
        if (item.Properties.ValueKind == JsonValueKind.Object &&
            item.Properties.TryGetProperty("name", out var name) &&
            name.ValueKind == JsonValueKind.String)
        {
            return name.GetString() ?? item.Id ?? "item";
        }

        return item.Collection is null
            ? item.Id ?? "item"
            : $"{item.Collection}:{item.Id}";
    }

    public static string? GetLatestObservedDatetime(IEnumerable<StacItemDocument> items)
    {
        string? latestRawValue = null;
        DateTimeOffset latestInstant = default;
        var foundLatestInstant = false;

        foreach (var value in items.Select(GetObservedTimestamp))
        {
            if (string.IsNullOrWhiteSpace(value) ||
                !DateTimeOffset.TryParse(
                    value,
                    CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind,
                    out var candidateInstant))
            {
                continue;
            }

            if (!foundLatestInstant || candidateInstant > latestInstant)
            {
                latestInstant = candidateInstant;
                latestRawValue = value;
                foundLatestInstant = true;
            }
        }

        return latestRawValue;
    }

    public static string? GetAdvertisedLatestDatetime(StacCollectionDocument collection)
    {
        var intervals = collection.Extent?.Temporal?.Interval;
        if (intervals is null || intervals.Length == 0)
        {
            return null;
        }

        var primaryInterval = intervals[0];
        if (primaryInterval is null || primaryInterval.Length == 0)
        {
            return null;
        }

        return primaryInterval.Length > 1
            ? primaryInterval[1] ?? primaryInterval[0]
            : primaryInterval[0];
    }

    public static bool HasCachedTemporalExtentDrift(string? advertisedLatestDatetime, string? latestObservedDatetime)
    {
        if (string.IsNullOrWhiteSpace(advertisedLatestDatetime) || string.IsNullOrWhiteSpace(latestObservedDatetime))
        {
            return false;
        }

        return DateTimeOffset.TryParse(
                advertisedLatestDatetime,
                CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind,
                out var advertised) &&
            DateTimeOffset.TryParse(
                latestObservedDatetime,
                CultureInfo.InvariantCulture,
                DateTimeStyles.RoundtripKind,
                out var observed) &&
            observed > advertised;
    }

    public static string[] CollectObservedPrefixes(IEnumerable<StacItemDocument> items)
    {
        return items
            .SelectMany(GetObservedPrefixes)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(static prefix => prefix, StringComparer.OrdinalIgnoreCase)
            .ToArray();
    }

    public static string[] CollectObservedProperties(IEnumerable<StacItemDocument> items)
    {
        var properties = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var item in items)
        {
            if (item.Properties.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            foreach (var property in item.Properties.EnumerateObject())
            {
                properties.Add(property.Name);
            }
        }

        return properties.OrderBy(static property => property, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    public static string[] GetObservedPrefixes(StacItemDocument item)
    {
        var prefixes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        CollectPrefixesFromObject(item.Properties, prefixes);
        CollectPrefixesFromAssets(item.Assets, prefixes);
        return prefixes.OrderBy(static prefix => prefix, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    public static string? BuildNumericMetric(IEnumerable<StacItemDocument> items, string propertyName, string label)
    {
        var values = items
            .Select(item => TryReadNumeric(item.Properties, propertyName))
            .Where(static value => value.HasValue)
            .Select(static value => value!.Value)
            .ToArray();

        if (values.Length == 0)
        {
            return null;
        }

        var average = values.Average();
        return $"{label} {average.ToString("0.0", CultureInfo.InvariantCulture)}";
    }

    public static string? BuildDistinctMetric(IEnumerable<StacItemDocument> items, string propertyName, string label)
    {
        var values = items
            .Select(item => TryReadString(item.Properties, propertyName))
            .Where(static value => !string.IsNullOrWhiteSpace(value))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToArray();

        if (values.Length == 0)
        {
            return null;
        }

        return $"{label} {string.Join(", ", values)}";
    }

    public static string? GetDatetime(StacItemDocument item)
        => TryReadString(item.Properties, "datetime");

    public static bool HasDatetimeProperty(StacItemDocument item)
        => HasProperty(item.Properties, "datetime");

    public static string? TryReadString(JsonElement properties, string propertyName)
    {
        if (!HasProperty(properties, propertyName) ||
            !properties.TryGetProperty(propertyName, out var element))
        {
            return null;
        }

        return element.ValueKind switch
        {
            JsonValueKind.String => element.GetString(),
            JsonValueKind.Number => element.GetRawText(),
            JsonValueKind.True => bool.TrueString,
            JsonValueKind.False => bool.FalseString,
            _ => null
        };
    }

    public static double? TryReadNumeric(JsonElement properties, string propertyName)
    {
        if (properties.ValueKind != JsonValueKind.Object ||
            !properties.TryGetProperty(propertyName, out var element))
        {
            return null;
        }

        if (element.ValueKind == JsonValueKind.Number && element.TryGetDouble(out var numeric))
        {
            return numeric;
        }

        if (element.ValueKind == JsonValueKind.String &&
            double.TryParse(element.GetString(), NumberStyles.Float, CultureInfo.InvariantCulture, out numeric))
        {
            return numeric;
        }

        return null;
    }

    public static double? TryReadComparable(JsonElement properties, string propertyName)
    {
        if (TryReadNumeric(properties, propertyName) is { } numeric)
        {
            return numeric;
        }

        var value = TryReadString(properties, propertyName);
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        if (DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var datetime))
        {
            return datetime.ToUnixTimeMilliseconds();
        }

        return null;
    }

    public static HashSet<string> ExtractCatalogChildIds(StacCatalogDocument? catalog)
    {
        return catalog?.Links?
            .Where(static link => string.Equals(link.Rel, "child", StringComparison.OrdinalIgnoreCase))
            .Select(static link => ExtractCollectionIdFromHref(link.Href))
            .Where(static id => !string.IsNullOrWhiteSpace(id))
            .Cast<string>()
            .ToHashSet(StringComparer.OrdinalIgnoreCase)
            ?? new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    }

    public static string[] ExtractSearchCollectionIds(StacItemCollectionDocument? document)
    {
        return document?.Features?
            .Select(static feature => feature.Collection)
            .Where(static collection => !string.IsNullOrWhiteSpace(collection))
            .Cast<string>()
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(static collection => collection, StringComparer.OrdinalIgnoreCase)
            .ToArray() ?? [];
    }

    public static SignalLevel HighestLevel(IEnumerable<SignalLevel> levels)
    {
        var result = SignalLevel.Info;
        foreach (var level in levels)
        {
            if (level == SignalLevel.Fail)
            {
                return SignalLevel.Fail;
            }

            if (level == SignalLevel.Warn)
            {
                result = SignalLevel.Warn;
            }
            else if (level == SignalLevel.Pass && result == SignalLevel.Info)
            {
                result = SignalLevel.Pass;
            }
        }

        return result;
    }

    public static string GetExtensionKeyFromUri(string extensionUri)
        => KnownExtensions.FirstOrDefault(descriptor =>
            extensionUri.Contains(descriptor.UriMarker, StringComparison.OrdinalIgnoreCase))?.Key
           ?? extensionUri;

    public static string GetExtensionKeyFromPrefix(string prefix)
        => KnownExtensionsByKey.ContainsKey(prefix) ? prefix : prefix;

    public static string GetExtensionLabel(string key)
        => KnownExtensionsByKey.TryGetValue(key, out var descriptor)
            ? descriptor.Label
            : key;

    private static string? GetObservedTimestamp(StacItemDocument item)
        => GetDatetime(item) ?? TryReadString(item.Properties, "observed_at");

    private static bool HasProperty(JsonElement properties, string propertyName)
        => properties.ValueKind == JsonValueKind.Object &&
           properties.TryGetProperty(propertyName, out _);

    private static void CollectPrefixesFromObject(JsonElement element, HashSet<string> prefixes)
    {
        if (element.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        foreach (var property in element.EnumerateObject())
        {
            AddPrefix(property.Name, prefixes);
        }
    }

    private static void CollectPrefixesFromAssets(JsonElement assets, HashSet<string> prefixes)
    {
        if (assets.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        foreach (var asset in assets.EnumerateObject())
        {
            AddPrefix(asset.Name, prefixes);
            CollectPrefixesFromObject(asset.Value, prefixes);
        }
    }

    private static void AddPrefix(string propertyName, HashSet<string> prefixes)
    {
        var separatorIndex = propertyName.IndexOf(':');
        if (separatorIndex <= 0)
        {
            return;
        }

        prefixes.Add(propertyName[..separatorIndex]);
    }

    private static string? ExtractCollectionIdFromHref(string? href)
    {
        if (string.IsNullOrWhiteSpace(href))
        {
            return null;
        }

        var trimmed = href.TrimEnd('/');
        var segments = trimmed.Split('/', StringSplitOptions.RemoveEmptyEntries);
        return segments.LastOrDefault();
    }

    private sealed record ExtensionDescriptor(string Key, string Label, string UriMarker);
}
