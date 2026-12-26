using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using Honua.StacOpsDemo.Models;

namespace Honua.StacOpsDemo.Services;

internal sealed record LedgerEntryContext(
    string Method,
    Uri RequestUri,
    HttpResponseMessage Response,
    long DurationMs,
    string Note);

internal sealed class StacProbeClient(HttpClient httpClient, string sourceBaseUrl)
{
    private readonly HttpClient _httpClient = httpClient;

    public string SourceBaseUrl { get; } = sourceBaseUrl;

    public ConcurrentQueue<RequestLedgerEntry> Ledger { get; } = new();

    public static string ResolveSourceBaseUrl(HttpClient httpClient, string? sourceInput)
    {
        var origin = new Uri(httpClient.BaseAddress ?? new Uri("http://localhost/"), "/");
        if (string.IsNullOrWhiteSpace(sourceInput))
        {
            return origin.ToString().TrimEnd('/');
        }

        if (Uri.TryCreate(sourceInput, UriKind.Absolute, out var absoluteUri))
        {
            return absoluteUri.ToString().TrimEnd('/');
        }

        return new Uri(origin, sourceInput).ToString().TrimEnd('/');
    }

    public async Task<ProbeEnvelope<T>> ProbeJsonAsync<T>(
        string pathOrUrl,
        string note,
        JsonTypeInfo<T> typeInfo,
        CancellationToken cancellationToken)
    {
        var requestUri = BuildRequestUri(SourceBaseUrl, pathOrUrl);
        using var request = new HttpRequestMessage(HttpMethod.Get, requestUri);
        var (response, durationMs) = await SendAsync(request, cancellationToken).ConfigureAwait(false);
        using (response)
        {
            var bodyBytes = await response.Content.ReadAsByteArrayAsync(cancellationToken).ConfigureAwait(false);
            var ledgerEntry = CreateLedgerEntry(new LedgerEntryContext(
                request.Method.Method,
                requestUri,
                response,
                durationMs,
                note));
            Ledger.Enqueue(ledgerEntry);

            if (!response.IsSuccessStatusCode)
            {
                return new ProbeEnvelope<T>(
                    Document: default,
                    Request: ledgerEntry,
                    BodyText: ReadBodyText(bodyBytes),
                    IsSuccess: false);
            }

            var document = JsonSerializer.Deserialize(bodyBytes, typeInfo);
            return new ProbeEnvelope<T>(
                Document: document,
                Request: ledgerEntry,
                BodyText: null,
                IsSuccess: true);
        }
    }

    public async Task<ProbeEnvelope<string>> ProbeTextAsync(
        string pathOrUrl,
        string note,
        CancellationToken cancellationToken)
    {
        var requestUri = BuildRequestUri(SourceBaseUrl, pathOrUrl);
        using var request = new HttpRequestMessage(HttpMethod.Get, requestUri);
        var (response, durationMs) = await SendAsync(request, cancellationToken).ConfigureAwait(false);
        using (response)
        {
            var bodyText = await response.Content.ReadAsStringAsync(cancellationToken).ConfigureAwait(false);
            var ledgerEntry = CreateLedgerEntry(new LedgerEntryContext(
                request.Method.Method,
                requestUri,
                response,
                durationMs,
                note));
            Ledger.Enqueue(ledgerEntry);

            return new ProbeEnvelope<string>(
                Document: bodyText,
                Request: ledgerEntry,
                BodyText: bodyText,
                IsSuccess: response.IsSuccessStatusCode);
        }
    }

    private async Task<(HttpResponseMessage Response, long DurationMs)> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        var response = await _httpClient.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cancellationToken).ConfigureAwait(false);
        stopwatch.Stop();
        return (response, stopwatch.ElapsedMilliseconds);
    }

    private static RequestLedgerEntry CreateLedgerEntry(LedgerEntryContext context)
    {
        return new RequestLedgerEntry(
            Method: context.Method,
            Url: context.RequestUri.ToString(),
            StatusCode: (int)context.Response.StatusCode,
            DurationMs: context.DurationMs,
            ETag: context.Response.Headers.ETag?.ToString(),
            CacheControl: context.Response.Headers.CacheControl?.ToString(),
            Age: context.Response.Headers.TryGetValues("Age", out var ages) ? ages.FirstOrDefault() : null,
            Note: context.Note);
    }

    private static string ReadBodyText(byte[] payload)
    {
        if (payload.Length == 0)
        {
            return string.Empty;
        }

        try
        {
            return Encoding.UTF8.GetString(payload);
        }
        catch (Exception caughtException) when (caughtException is not OutOfMemoryException)
        {
            // Intentional catch-all: any non-UTF8/invalid byte sequence should render as a
            // placeholder for the request ledger rather than throw out of the demo UI.
            return "<binary>";
        }
    }

    private static Uri BuildRequestUri(string sourceBaseUrl, string pathOrUrl)
    {
        if (Uri.TryCreate(pathOrUrl, UriKind.Absolute, out var absoluteUri) &&
            absoluteUri.Scheme is "http" or "https")
        {
            return absoluteUri;
        }

        return new Uri(new Uri(EnsureTrailingSlash(sourceBaseUrl)), pathOrUrl.TrimStart('/'));
    }

    private static string EnsureTrailingSlash(string value)
        => value.EndsWith('/') ? value : $"{value}/";
}
