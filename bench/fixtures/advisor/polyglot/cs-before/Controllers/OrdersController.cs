[ApiController]
[Route("orders")]
public class OrdersController : ControllerBase
{
    private readonly AppDb _db;
    public OrdersController(AppDb db) { _db = db; }

    [HttpPost]
    public IActionResult Create(Order order)
    {
        _db.Orders.Add(order);
        _db.SaveChanges();
        return Ok(order);
    }

    [HttpGet]
    public IActionResult List()
    {
        return Ok(_db.Orders.ToList());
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
            return StatusCode(500, ex.Message);
        }
    }
}
