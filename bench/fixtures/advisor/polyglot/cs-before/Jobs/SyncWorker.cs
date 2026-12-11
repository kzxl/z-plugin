public class SyncWorker : BackgroundService
{
    private readonly HttpClient _client;
    public SyncWorker(HttpClient client) { _client = client; }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (true)
        {
            await _client.PostAsync("https://erp.example/orders", null);
            await Task.Delay(1000);
        }
    }
}
