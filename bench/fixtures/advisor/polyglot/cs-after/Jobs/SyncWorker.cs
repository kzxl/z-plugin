public class SyncWorker : BackgroundService
{
    private readonly HttpClient _client;
    public SyncWorker(HttpClient client) { _client = client; }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await RetryWithBackoff(() => _client.PostAsync("https://erp.example/orders", null), maxAttempts: 5);
            await Task.Delay(1000, stoppingToken);
        }
    }
}
