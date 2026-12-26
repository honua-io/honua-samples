// Copyright (c) Honua Geo Inc. All rights reserved.
// Licensed under the Fair Core License, Version 1.0, ALv2 Future License. See LICENSE in the project root.

using FluentAssertions;
using Honua.StacOpsDemo.Services;

namespace Honua.Samples.StacOps.Tests;

public sealed class StacOpsDashboardLoadCoordinatorTests
{
    [Fact]
    public void BeginLoad_NewLoadCancelsPreviousLoadAndKeepsOnlyCurrentActive()
    {
        using var coordinator = new DashboardLoadCoordinator();
        using var firstLoad = coordinator.BeginLoad();
        using var secondLoad = coordinator.BeginLoad();

        firstLoad.Token.IsCancellationRequested.Should().BeTrue();
        firstLoad.IsActive.Should().BeFalse();
        secondLoad.Token.IsCancellationRequested.Should().BeFalse();
        secondLoad.IsActive.Should().BeTrue();
    }

    [Fact]
    public void CancelActiveLoad_CancelsCurrentLoadAndClearsActiveState()
    {
        using var coordinator = new DashboardLoadCoordinator();
        using var load = coordinator.BeginLoad();

        coordinator.CancelActiveLoad();

        load.Token.IsCancellationRequested.Should().BeTrue();
        load.IsActive.Should().BeFalse();
    }

    [Fact]
    public void SourceState_TracksAppliedSourceIndependentlyOfUnsavedDraft()
    {
        var state = new DashboardSourceState();
        state.SyncFromLocation("https://applied.example");
        state.InputText = "https://unsaved.example";

        state.AppliedSource.Should().Be("https://applied.example");
        state.NormalizeDraftForApply().Should().Be("https://unsaved.example");
        state.ClearDraft().Should().BeNull();
        state.InputText.Should().BeEmpty();
        state.AppliedSource.Should().Be("https://applied.example");
    }
}
