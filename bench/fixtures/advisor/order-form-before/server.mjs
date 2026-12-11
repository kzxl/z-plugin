// Minimal order API (before): works, but has no safety net around writes, lists, or errors.
const db = {
  rows: [],
  insert(row) {
    this.rows.push(row);
    return row;
  },
  findAll() {
    return this.rows;
  },
};

export function createApp() {
  const routes = [];
  const app = {
    get: (path, handler) => routes.push(['GET', path, handler]),
    post: (path, handler) => routes.push(['POST', path, handler]),
    async handle(method, path, body = {}) {
      const route = routes.find(([m, p]) => m === method && p === path);
      if (!route) return { status: 404, body: { error: 'not found' } };
      let out = { status: 200, body: null };
      const res = {
        status(code) {
          out.status = code;
          return res;
        },
        json(payload) {
          out.body = payload;
        },
        send(text) {
          out.body = text;
        },
      };
      await route[2]({ body }, res);
      return out;
    },
  };

  app.post('/api/orders', async (req, res) => {
    try {
      const order = db.insert({ id: db.rows.length + 1, ...req.body });
      res.status(201).json(order);
    } catch (err) {
      res.status(500).send(err.message);
    }
  });

  app.get('/api/orders', (req, res) => {
    res.json(db.findAll());
  });

  return app;
}
