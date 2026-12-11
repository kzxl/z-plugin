from apscheduler.schedulers.background import BackgroundScheduler
import requests

sched = BackgroundScheduler()


@sched.scheduled_job("interval", seconds=5)
def push_orders():
    retry(lambda: requests.post("https://erp.example/orders", json=collect()), max_attempts=5, backoff=2)


def shutdown():
    sched.shutdown(wait=True)


sched.start()
