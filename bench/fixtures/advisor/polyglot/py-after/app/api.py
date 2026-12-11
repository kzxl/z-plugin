import logging

from fastapi import FastAPI, HTTPException, Header

app = FastAPI()
log = logging.getLogger(__name__)


@app.post("/orders")
def create_order(order: dict, idempotency_key: str = Header(...)):
    existing = db.find_by_key(idempotency_key)
    if existing:
        return existing
    db.add(order, key=idempotency_key)
    db.commit()
    return order


@app.get("/orders")
def list_orders(limit: int = 50, offset: int = 0):
    return session.query(Order).limit(limit).offset(offset).all()


@app.put("/orders/{order_id}")
def update_order(order_id: int, order: dict):
    try:
        db.update(order_id, order)
    except Exception as e:
        log.exception(e)
        raise HTTPException(status_code=500, detail="INTERNAL")
    return order
