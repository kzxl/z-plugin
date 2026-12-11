[ApiController]
[Route("orders")]
public class OrdersController : ControllerBase
{
    private readonly AppDb _db;
    private readonly ILogger<OrdersController> _log;
    public OrdersController(AppDb db, ILogger<OrdersController> log) { _db = db; _log = log; }

    [HttpPost]
    public IActionResult Create([FromHeader(Name = "Idempotency-Key")] string idempotencyKey, Order order)
    {
        var existing = _db.Orders.FirstOrDefault(o => o.IdempotencyKey == idempotencyKey);
        if (existing != null) return Ok(existing);
        order.IdempotencyKey = idempotencyKey;
        _db.Orders.Add(order);
        _db.SaveChanges();
        return Ok(order);
    }

    [HttpGet]
    public IActionResult List(int skip = 0, int take = 50)
    {
        return Ok(_db.Orders.OrderBy(o => o.Id).Skip(skip).Take(take).ToList());
    }

    [HttpPut("{id}")]
    public IActionResult Update(int id, Order order)
    {
        try
        {
            _db.Update(order);
            _db.SaveChanges();
            return Ok(order);
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "update failed");
            return StatusCode(500, new { code = "INTERNAL" });
        }
    }
}
