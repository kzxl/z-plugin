// Minimal order API (after): idempotent writes, bounded lists, stable error contract.
const MAX_PAGE = 100;

function createDb() {
  return {
    rows: [],
    insert(row) {
      this.rows.push(row);
      return row;
    },
    page(afterId, size) {
      const start = this.rows.findIndex((r) => r.id > afterId);
      return start === -1 ? [] : this.rows.slice(start, start + size);
    },
  };
}

function fail(res, status, code, message) {
  res.status(status).json({ error: { code, message } });
}

export function createApp({ db = createDb(), log = console.error } = {}) {
  const routes = [];
  const seen = new Map(); // idempotency key -> stored response
  const app = {
    get: (path, handler) => routes.push(['GET', path, handler]),
    post: (path, handler) => routes.push(['POST', path, handler]),
    async handle(method, path, { body = {}, query = {}, headers = {} } = {}) {
      const route = routes.find(([m, p]) => m === method && p === path);
      if (!route) return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Unknown route' } } };
      const out = { status: 200, body: null };
      const res = {
        status(code) {
          out.status = code;
          return res;
        },
        json(payload) {
          out.body = payload;
        },
      };
      await route[2]({ body, query, headers }, res);
      return out;
    },
  };

  app.post('/api/orders', async (req, res) => {
    const key = req.headers['idempotency-key'];
    if (!key) return fail(res, 400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header.');
    if (seen.has(key)) return res.status(200).json(seen.get(key));
    try {
      const { customer, sku, qty, price } = req.body;
      if (!customer || !sku || !(qty > 0) || !(price >= 0)) {
        return fail(res, 422, 'INVALID_ORDER', 'Customer, SKU, a positive qty and a price are required.');
      }
      const order = db.insert({ id: db.rows.length + 1, customer, sku, qty, price });
      seen.set(key, order);
      res.status(201).json(order);
    } catch (err) {
      log(err); // detail stays in the log; the caller gets a stable code
      fail(res, 500, 'INTERNAL', 'Something went wrong. Try again.');
    }
  });

  app.get('/api/orders', (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), MAX_PAGE);
    const cursor = Number(req.query.cursor) || 0;
    const items = db.page(cursor, limit);
    const nextCursor = items.length === limit ? items[items.length - 1].id : null;
    res.json({ items, nextCursor });
  });

  return app;
}
