// Pushes pending orders to the warehouse system every minute.
export function startSync(pushOrder, listPending) {
  setInterval(async () => {
    for (const order of listPending()) {
      await pushOrder(order);
    }
  }, 60000);
}
