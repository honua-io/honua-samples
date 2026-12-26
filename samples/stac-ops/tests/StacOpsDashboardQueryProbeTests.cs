// Copyright (c) Honua Geo Inc. All rights reserved.
// Licensed under the Fair Core License, Version 1.0, ALv2 Future License. See LICENSE in the project root.

using FluentAssertions;
using Honua.StacOpsDemo.Models;

namespace Honua.Samples.StacOps.Tests;

public sealed class StacOpsDashboardQueryProbeTests
{
    [Theory]
    [InlineData("{}", "Warn")]
    [InlineData("{\"quality_score\":null}", "Warn")]
    [InlineData("{\"quality_score\":\"unknown\"}", "Warn")]
    [InlineData("{\"quality_score\":\"NaN\"}", "Warn")]
    [InlineData("{\"quality_score\":\"Infinity\"}", "Warn")]
    [InlineData("{\"quality_score\":69}", "Warn")]
    [InlineData("{\"quality_score\":70}", "Pass")]
    [InlineData("{\"quality_score\":90}", "Pass")]
    public async Task LoadAsync_FilteredScore_OnlyPassesVerifiedThreshold(string properties, string expectedLevel)
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(request =>
            request.RequestUri!.Query.Contains("filter=", StringComparison.Ordinal)
                ? StacOpsTestFixtures.CreateJsonResponse($$"""
                    {"features":[{"id":"filtered-item","properties":{{properties}}}],"links":[]}
                    """)
                : StacOpsTestFixtures.HandleRequestWithTemporalDriftFixture(request));
        var probe = StacOpsTestFixtures.GetQueryProbe(snapshot, "Filter probe");

        probe.Level.ToString().Should().Be(expectedLevel);
        if (expectedLevel == "Warn")
        {
            probe.Detail.Should().Contain("filtered-item");
        }
    }

    [Theory]
    [InlineData("[]", "Warn")]
    [InlineData("[{\"id\":\"\"}]", "Warn")]
    [InlineData("[{}]", "Warn")]
    [InlineData("[{\"id\":\"item-1\"}]", "Warn")]
    [InlineData("[{\"id\":\"item-3\"}]", "Pass")]
    public async Task LoadAsync_NextPage_OnlyPassesIdentifiableAdvancement(string features, string expectedLevel)
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(request => request.RequestUri!.PathAndQuery switch
        {
            "/stac/search?collections=alpha&limit=2" => StacOpsTestFixtures.CreateJsonResponse("""
                {"features":[{"id":"item-1"}],"links":[{"rel":"next","href":"/stac/search?cursor=next"}]}
                """),
            "/stac/search?cursor=next" => StacOpsTestFixtures.CreateJsonResponse($$"""
                {"features":{{features}},"links":[]}
                """),
            _ => StacOpsTestFixtures.HandleRequest(request)
        });
        var probe = StacOpsTestFixtures.GetQueryProbe(snapshot, "Paging continuity");

        probe.Level.ToString().Should().Be(expectedLevel);
    }

    [Fact]
    public async Task LoadAsync_RootRelativeProbePaths_UseSelectedHttpOrigin()
    {
        var requestedUris = new List<Uri>();
        await StacOpsTestFixtures.LoadSnapshotAsync(request =>
        {
            requestedUris.Add(request.RequestUri!);
            return StacOpsTestFixtures.HandleRequest(request);
        });

        requestedUris.Should().NotBeEmpty();
        requestedUris.Should().OnlyContain(uri =>
            uri.GetLeftPart(UriPartial.Authority) == "https://demo.example");
    }

    [Fact]
    public async Task LoadAsync_StringOnlySortField_ReportsWarningInsteadOfPass()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequest);
        var sortProbe = StacOpsTestFixtures.GetQueryProbe(snapshot, "Sort probe");

        sortProbe.Level.Should().Be(SignalLevel.Warn);
        sortProbe.Verdict.Should().Be("Order not asserted for 'platform'");
        sortProbe.Detail.Should().Contain("not uniformly numeric or RFC 3339 timestamps");
    }

    [Fact]
    public async Task LoadAsync_FieldsProbeSkipsMandatoryDatetimeProperty()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequestWithTemporalDriftFixture);
        var fieldsProbe = StacOpsTestFixtures.GetQueryProbe(snapshot, "Fields probe");

        fieldsProbe.Level.Should().Be(SignalLevel.Pass);
        fieldsProbe.Verdict.Should().Be("Property 'platform' excluded");
        fieldsProbe.RequestPath.Should().Contain("-platform").And.NotContain("-datetime");
    }
}
