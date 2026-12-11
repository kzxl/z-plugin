from apscheduler.schedulers.background import BackgroundScheduler
import requests

sched = BackgroundScheduler()


@sched.scheduled_job("interval", seconds=5)
def push_orders():
    requests.post("https://erp.example/orders", json=collect())


sched.start()
