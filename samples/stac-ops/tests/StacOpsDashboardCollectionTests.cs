// Copyright (c) Honua Geo Inc. All rights reserved.
// Licensed under the Fair Core License, Version 1.0, ALv2 Future License. See LICENSE in the project root.

using FluentAssertions;

namespace Honua.Samples.StacOps.Tests;

public sealed class StacOpsDashboardCollectionTests
{
    [Fact]
    public async Task LoadAsync_MixedOffsetObservedDatetimes_UsesLatestInstantForTemporalDrift()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequestWithTemporalDriftFixture);
        var collection = StacOpsTestFixtures.GetCollection(snapshot, "alpha");

        collection.CachedTemporalDriftDetected.Should().BeTrue();
        collection.LatestObservedDatetime.Should().Be("2026-03-30T23:45:00-10:00");
        collection.AdvertisedLatestDatetime.Should().Be("2026-03-31T00:00:00Z");
        collection.DriftNotes.Should().Contain(note =>
            note.Contains("Live item timestamps reached 2026-03-30T23:45:00-10:00", StringComparison.Ordinal));
    }

    [Fact]
    public async Task LoadAsync_StaleCollectionListing_KeepsListingAndDetailValidatorsSeparate()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequestWithTemporalDriftFixture);
        var collection = StacOpsTestFixtures.GetCollection(snapshot, "alpha");

        collection.CollectionListETag.Should().Be("\"collections-stale\"");
        collection.DetailETag.Should().Be("\"collection-alpha-fresh\"");
        collection.DriftNotes.Should().Contain(note =>
            note.Contains("cached /stac/collections extent", StringComparison.Ordinal));
    }

    [Fact]
    public async Task LoadAsync_DatetimePropertyPresentButNull_DoesNotFlagMissingDatetime()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequestWithNullDatetimeFixture);
        var collection = StacOpsTestFixtures.GetCollection(snapshot, "alpha");

        collection.MissingDatetimeCount.Should().Be(0);
        collection.Detail.Should().NotContainEquivalentOf("missing datetime");
        collection.DriftNotes.Should().NotContain(note =>
            note.Contains("required datetime field", StringComparison.OrdinalIgnoreCase));
    }

    [Fact]
    public async Task LoadAsync_DatetimePropertyAbsent_FlagsMissingDatetime()
    {
        var snapshot = await StacOpsTestFixtures.LoadSnapshotAsync(StacOpsTestFixtures.HandleRequest);
        var collection = StacOpsTestFixtures.GetCollection(snapshot, "alpha");

        collection.MissingDatetimeCount.Should().Be(2);
        collection.Detail.Should().Contain("2 sampled item(s) are missing datetime.");
        collection.DriftNotes.Should().Contain(note =>
            note.Contains("required datetime field", StringComparison.OrdinalIgnoreCase));
    }
}
