from fastapi import FastAPI, HTTPException

app = FastAPI()


@app.post("/orders")
def create_order(order: dict):
    db.add(order)
    db.commit()
    return order


@app.get("/orders")
def list_orders():
    return session.query(Order).all()


@app.put("/orders/{order_id}")
def update_order(order_id: int, order: dict):
    try:
        db.update(order_id, order)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    return order
