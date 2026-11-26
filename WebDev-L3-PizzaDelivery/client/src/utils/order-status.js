function normalizeStatus(status) {
  return String(status ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function filterOrdersByStatus(orders, status) {
  if (!status) return orders;

  const selectedStatus = normalizeStatus(status);
  return orders.filter(
    (order) => normalizeStatus(order?.orderStatus) === selectedStatus,
  );
}
