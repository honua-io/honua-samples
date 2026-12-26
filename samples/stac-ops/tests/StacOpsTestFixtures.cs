// Copyright (c) Honua Geo Inc. All rights reserved.
// Licensed under the Fair Core License, Version 1.0, ALv2 Future License. See LICENSE in the project root.

using System.Net;
using System.Net.Http.Headers;
using System.Text;
using FluentAssertions;
using Honua.StacOpsDemo.Models;
using Honua.StacOpsDemo.Services;

namespace Honua.Samples.StacOps.Tests;

internal static class StacOpsTestFixtures
{
    private const string DefaultIntervalEnd = "2026-03-03T00:00:00Z";
    private const string DriftIntervalEnd = "2026-03-31T00:00:00Z";

    private const string DefaultItemsJson =
        """
        {
          "features": [
            { "id": "item-1", "collection": "alpha", "properties": { "platform": "drone-beta" }, "assets": {} },
            { "id": "item-2", "collection": "alpha", "properties": { "platform": "drone-alpha" }, "assets": {} }
          ],
          "links": [],
          "numberMatched": 2,
          "numberReturned": 2
        }
        """;

    private const string TemporalDriftItemsJson =
        """
        {
          "features": [
            {
              "id": "item-1",
              "collection": "alpha",
              "properties": { "datetime": "2026-03-31T00:30:00+14:00", "quality_score": 90, "platform": "drone-alpha" },
              "assets": {}
            },
            {
              "id": "item-2",
              "collection": "alpha",
              "properties": { "datetime": "2026-03-30T23:45:00-10:00", "quality_score": 70, "platform": "drone-beta" },
              "assets": {}
            }
          ],
          "links": [],
          "numberMatched": 2,
          "numberReturned": 2
        }
        """;

    private const string NullDatetimeItemsJson =
        """
        {
          "features": [
            { "id": "item-1", "collection": "alpha", "properties": { "datetime": null, "platform": "drone-beta" }, "assets": {} },
            { "id": "item-2", "collection": "alpha", "properties": { "datetime": null, "platform": "drone-alpha" }, "assets": {} }
          ],
          "links": [],
          "numberMatched": 2,
          "numberReturned": 2
        }
        """;

    public static async Task<DashboardSnapshot> LoadSnapshotAsync(Func<HttpRequestMessage, HttpResponseMessage> responder)
    {
        using var client = new HttpClient(new StubHttpMessageHandler(responder))
        {
            BaseAddress = new Uri("https://demo.example/")
        };

        var service = new StacOpsDashboardService(client);
        var snapshot = await service.LoadAsync("https://demo.example", CancellationToken.None);
        snapshot.Should().NotBeNull();
        return snapshot;
    }

    public static QueryProbeInsight GetQueryProbe(DashboardSnapshot snapshot, string label)
        => snapshot.QueryProbes.Single(probe => string.Equals(probe.Label, label, StringComparison.Ordinal));

    public static CollectionInsight GetCollection(DashboardSnapshot snapshot, string collectionId)
        => snapshot.Collections.Single(collection => string.Equals(collection.Id, collectionId, StringComparison.Ordinal));

    public static HttpResponseMessage HandleRequest(HttpRequestMessage request)
    {
        var pathAndQuery = request.RequestUri?.PathAndQuery ?? string.Empty;
        if (TryHandleBaseMetadata(pathAndQuery, DefaultIntervalEnd, out var metadataResponse))
        {
            return metadataResponse;
        }

        return pathAndQuery switch
        {
            "/stac/collections/alpha/items?limit=2" => CreateJsonResponse(DefaultItemsJson),
            "/stac/search?limit=50" => CreateJsonResponse(
                """
                {
                  "features": [
                    { "id": "item-1", "collection": "alpha", "properties": { "platform": "drone-beta" }, "assets": {} }
                  ],
                  "links": [],
                  "numberMatched": 1,
                  "numberReturned": 1
                }
                """),
            "/stac/search?collections=alpha&limit=3" => CreateJsonResponse(DefaultItemsJson),
            "/stac/search?collections=alpha&limit=2" => CreateJsonResponse(DefaultItemsJson),
            "/stac/search?collections=alpha&limit=3&sortby=-platform" => CreateJsonResponse(DefaultItemsJson),
            "/stac/search?collections=alpha&limit=1&fields=properties%2C-platform" or
            "/stac/search?collections=alpha&limit=1&fields=properties%252C-platform" => CreateJsonResponse(
                """
                {
                  "features": [
                    { "id": "item-1", "collection": "alpha", "properties": {}, "assets": {} }
                  ],
                  "links": [],
                  "numberMatched": 1,
                  "numberReturned": 1
                }
                """),
            "/stac/search?collections=alpha&limit=5&filter=quality_score%20%3E%3D%2070&filter-lang=cql2-text" or
            "/stac/search?collections=alpha&limit=5&filter=quality_score%2520%253E%253D%252070&filter-lang=cql2-text" => CreateJsonResponse(
                """
                { "features": [], "links": [], "numberMatched": 0, "numberReturned": 0 }
                """),
            _ => throw new InvalidOperationException($"Unhandled request path: {pathAndQuery}")
        };
    }

    public static HttpResponseMessage HandleRequestWithTemporalDriftFixture(HttpRequestMessage request)
    {
        var pathAndQuery = request.RequestUri?.PathAndQuery ?? string.Empty;
        if (TryHandleBaseMetadata(pathAndQuery, DriftIntervalEnd, out var metadataResponse))
        {
            return metadataResponse;
        }

        return pathAndQuery switch
        {
            "/stac/collections/alpha/items?limit=2" => CreateJsonResponse(TemporalDriftItemsJson),
            "/stac/search?limit=50" => CreateJsonResponse(TemporalDriftItemsJson),
            "/stac/search?collections=alpha&limit=3" => CreateJsonResponse(TemporalDriftItemsJson),
            "/stac/search?collections=alpha&limit=2" => CreateJsonResponse(TemporalDriftItemsJson),
            "/stac/search?collections=alpha&limit=3&sortby=-quality_score" => CreateJsonResponse(TemporalDriftItemsJson),
            "/stac/search?collections=alpha&limit=1&fields=properties%2C-platform" or
            "/stac/search?collections=alpha&limit=1&fields=properties%252C-platform" => CreateJsonResponse(
                """
                {
                  "features": [
                    {
                      "id": "item-1",
                      "collection": "alpha",
                      "properties": { "datetime": "2026-03-31T00:30:00+14:00", "quality_score": 90 },
                      "assets": {}
                    }
                  ],
                  "links": [],
                  "numberMatched": 1,
                  "numberReturned": 1
                }
                """),
            "/stac/search?collections=alpha&limit=5&filter=quality_score%20%3E%3D%2070&filter-lang=cql2-text" or
            "/stac/search?collections=alpha&limit=5&filter=quality_score%2520%253E%253D%252070&filter-lang=cql2-text" => CreateJsonResponse(TemporalDriftItemsJson),
            _ => throw new InvalidOperationException($"Unhandled request path: {pathAndQuery}")
        };
    }

    public static HttpResponseMessage HandleRequestWithNullDatetimeFixture(HttpRequestMessage request)
    {
        var pathAndQuery = request.RequestUri?.PathAndQuery ?? string.Empty;
        return pathAndQuery switch
        {
            "/stac/collections/alpha/items?limit=2" => CreateJsonResponse(NullDatetimeItemsJson),
            "/stac/search?limit=50" => CreateJsonResponse(NullDatetimeItemsJson),
            "/stac/search?collections=alpha&limit=3" => CreateJsonResponse(NullDatetimeItemsJson),
            "/stac/search?collections=alpha&limit=2" => CreateJsonResponse(NullDatetimeItemsJson),
            "/stac/search?collections=alpha&limit=3&sortby=-datetime" => CreateJsonResponse(NullDatetimeItemsJson),
            _ => HandleRequest(request)
        };
    }

    public static HttpResponseMessage CreateJsonResponse(string body, string? etag = null)
    {
        var response = new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, "application/json")
        };

        if (!string.IsNullOrWhiteSpace(etag))
        {
            response.Headers.ETag = EntityTagHeaderValue.Parse(etag);
        }

        return response;
    }

    private static bool TryHandleBaseMetadata(string pathAndQuery, string intervalEnd, out HttpResponseMessage response)
    {
        response = pathAndQuery switch
        {
            "/healthz/live" => CreateTextResponse("Healthy"),
            "/healthz/ready" => CreateTextResponse("Ready"),
            "/stac" => CreateJsonResponse(
                """
                {
                  "conformsTo": ["https://api.stacspec.org/v1.0.0/core"],
                  "links": [
                    { "rel": "child", "href": "https://demo.example/stac/collections/alpha" }
                  ]
                }
                """,
                "\"catalog-v1\""),
            "/stac/collections" => CreateJsonResponse(
                $$"""
                {
                  "collections": [{{CreateCollectionJson(intervalEnd)}}],
                  "links": []
                }
                """,
                "\"collections-stale\""),
            "/stac/collections/alpha" => CreateJsonResponse(CreateCollectionJson(intervalEnd), "\"collection-alpha-fresh\""),
            _ => null!
        };

        return response is not null;
    }

    private static string CreateCollectionJson(string intervalEnd)
        => $$"""
            {
              "id": "alpha",
              "title": "Alpha Collection",
              "license": "proprietary",
              "keywords": ["demo"],
              "extent": {
                "temporal": {
                  "interval": [["2026-03-01T00:00:00Z", "{{intervalEnd}}"]]
                }
              },
              "links": [
                { "rel": "items", "href": "https://demo.example/stac/collections/alpha/items" }
              ]
            }
            """;

    private static HttpResponseMessage CreateTextResponse(string body)
        => new(HttpStatusCode.OK)
        {
            Content = new StringContent(body, Encoding.UTF8, "text/plain")
        };

    private sealed class StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder) : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _responder = responder;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => Task.FromResult(_responder(request));
    }
}
