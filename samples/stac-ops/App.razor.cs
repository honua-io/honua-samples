using Honua.StacOpsDemo.Models;
using Honua.StacOpsDemo.Services;
using Microsoft.AspNetCore.Components;
using Microsoft.AspNetCore.Components.Routing;

namespace Honua.StacOpsDemo;

public partial class App : IDisposable
{
    private readonly DashboardLoadCoordinator _loadCoordinator = new();
    private readonly DashboardSourceState _sourceState = new();
    private DashboardSnapshot? _snapshot;
    private string? _errorMessage;
    private bool _isLoading = true;
    private bool _disposed;

    protected override void OnInitialized()
    {
        _sourceState.SyncFromLocation(ReadSourceOverrideFromLocation());
        NavigationManager.LocationChanged += OnLocationChanged;
    }

    protected override Task OnInitializedAsync() => ReloadAsync();

    private async Task ReloadAsync()
    {
        if (string.IsNullOrWhiteSpace(_sourceState.AppliedSource))
        {
            _loadCoordinator.CancelActiveLoad();
            _snapshot = null;
            _errorMessage = null;
            _isLoading = false;
            return;
        }

        using var load = _loadCoordinator.BeginLoad();
        _isLoading = true;
        _errorMessage = null;

        try
        {
            var snapshot = await DashboardService.LoadAsync(_sourceState.AppliedSource, load.Token);
            if (!load.IsActive || _disposed)
            {
                return;
            }

            _snapshot = snapshot;
        }
        catch (OperationCanceledException) when (load.Token.IsCancellationRequested)
        {
            return;
        }
        catch (Exception caughtException) when (caughtException is not OutOfMemoryException)
        {
            // The UI load boundary keeps network and parser failures visible without crashing the page.
            if (!load.IsActive || _disposed)
            {
                return;
            }

            _snapshot = null;
            _errorMessage = "Unable to load the STAC operations demo data.";
        }
        finally
        {
            if (load.IsActive)
            {
                _isLoading = false;
                await InvokeAsync(StateHasChanged);
            }
        }
    }

    private Task ApplySourceOverrideAsync()
    {
        var destination = NavigationManager.GetUriWithQueryParameter("source", _sourceState.NormalizeDraftForApply());
        NavigationManager.NavigateTo(destination);
        return Task.CompletedTask;
    }

    private Task ClearSourceAsync()
    {
        var destination = NavigationManager.GetUriWithQueryParameter("source", _sourceState.ClearDraft());
        NavigationManager.NavigateTo(destination);
        return Task.CompletedTask;
    }

    private void OnLocationChanged(object? sender, LocationChangedEventArgs args)
    {
        if (_disposed)
        {
            return;
        }

        _sourceState.SyncFromLocation(ReadSourceOverrideFromLocation());
        _ = InvokeAsync(async () =>
        {
            await ReloadAsync();
            if (!_disposed)
            {
                StateHasChanged();
            }
        });
    }

    private string? ReadSourceOverrideFromLocation()
    {
        var uri = NavigationManager.ToAbsoluteUri(NavigationManager.Uri);
        var query = uri.Query;
        if (string.IsNullOrWhiteSpace(query))
        {
            return null;
        }

        var match = query.TrimStart('?')
            .Split('&', StringSplitOptions.RemoveEmptyEntries)
            .Select(static pair => pair.Split('=', 2))
            .FirstOrDefault(static segments =>
                string.Equals(Uri.UnescapeDataString(segments[0]), "source", StringComparison.OrdinalIgnoreCase));

        return match is null ? null : match.Length == 2 ? Uri.UnescapeDataString(match[1]) : string.Empty;
    }

    public void Dispose()
    {
        _disposed = true;
        NavigationManager.LocationChanged -= OnLocationChanged;
        _loadCoordinator.Dispose();
    }
}
