const orderRows = [
  { _id: 'DEMO-2401', orderStatus: 'preparing', createdAt: '2026-12-06T10:35:00.000Z', user: { name: 'Maya Haddad', email: 'maya@example.test' }, payment: { status: 'paid', method: 'card' }, deliveryAddress: { fullName: 'Maya Haddad', street: '12 Garden City', city: 'Cairo', phone: '+20 100 000 0101' }, items: [{ quantity: 1, pizza: { name: 'Margherita' }, size: { name: 'Large' }, base: { name: 'Classic' }, sauce: { name: 'Tomato' }, cheese: { name: 'Mozzarella' }, vegetables: [{ name: 'Basil' }], subtotal: 245 }], pricing: { subtotal: 245, deliveryFee: 25, totalPrice: 270 } },
  { _id: 'DEMO-2402', orderStatus: 'pending', createdAt: '2026-12-06T09:50:00.000Z', user: { name: 'Omar Nabil', email: 'omar@example.test' }, payment: { status: 'pending', method: 'cash' }, deliveryAddress: { fullName: 'Omar Nabil', street: '8 Zamalek Street', city: 'Cairo', phone: '+20 100 000 0102' }, items: [{ quantity: 2, pizza: { name: 'Pepperoni' }, size: { name: 'Medium' }, base: { name: 'Classic' }, sauce: { name: 'Tomato' }, cheese: { name: 'Mozzarella' }, vegetables: [], subtotal: 420 }], pricing: { subtotal: 420, deliveryFee: 25, totalPrice: 445 } },
  { _id: 'DEMO-2403', orderStatus: 'delivered', createdAt: '2026-12-05T18:20:00.000Z', user: { name: 'Lina Farouk', email: 'lina@example.test' }, payment: { status: 'paid', method: 'card' }, deliveryAddress: { fullName: 'Lina Farouk', street: '21 Maadi Avenue', city: 'Cairo', phone: '+20 100 000 0103' }, items: [{ quantity: 1, pizza: { name: 'Four Cheese' }, size: { name: 'Large' }, base: { name: 'Thin' }, sauce: { name: 'White' }, cheese: { name: 'Four cheese blend' }, vegetables: [], subtotal: 310 }], pricing: { subtotal: 310, deliveryFee: 25, totalPrice: 335 } },
  { _id: 'DEMO-2404', orderStatus: 'cancelled', createdAt: '2026-12-05T14:10:00.000Z', user: { name: 'Youssef Adel', email: 'youssef@example.test' }, payment: { status: 'refunded', method: 'card' }, deliveryAddress: { fullName: 'Youssef Adel', street: '5 Heliopolis Square', city: 'Cairo', phone: '+20 100 000 0104' }, items: [{ quantity: 1, pizza: { name: 'BBQ Chicken' }, size: { name: 'Medium' }, base: { name: 'Classic' }, sauce: { name: 'BBQ' }, cheese: { name: 'Mozzarella' }, vegetables: [], subtotal: 265 }], pricing: { subtotal: 265, deliveryFee: 25, totalPrice: 290 } },
]

const toppings = [
  { _id: 'demo-stock-1', name: 'Mozzarella', category: 'cheese', description: 'Fresh shredded mozzarella', price: 35, stock: 8, lowStockThreshold: 15, isAvailable: true },
  { _id: 'demo-stock-2', name: 'Fresh basil', category: 'vegetable', description: 'Fragrant basil leaves', price: 12, stock: 6, lowStockThreshold: 10, isAvailable: true },
  { _id: 'demo-stock-3', name: 'Pizza dough', category: 'base', description: 'Slow fermented dough balls', price: 20, stock: 42, lowStockThreshold: 12, isAvailable: true },
  { _id: 'demo-stock-4', name: 'Tomato sauce', category: 'sauce', description: 'San Marzano style tomato sauce', price: 10, stock: 24, lowStockThreshold: 12, isAvailable: true },
]

const pizzas = [
  { _id: 'demo-pizza-1', name: 'Margherita', description: 'Tomato, mozzarella and fresh basil.', basePrice: 220, image: '/images/pizzas/margherita.webp', isAvailable: true },
  { _id: 'demo-pizza-2', name: 'Pepperoni', description: 'Classic pepperoni with mozzarella.', basePrice: 245, image: '/images/pizzas/pepperoni.webp', isAvailable: true },
  { _id: 'demo-pizza-3', name: 'Four Cheese', description: 'A generous blend of four cheeses.', basePrice: 285, image: '/images/pizzas/four-cheese.webp', isAvailable: true },
]

function envelope(data) { return { success: true, data } }
export function adminDemoResponse(path) {
  const url = new URL(path, window.location.origin)
  const pathname = url.pathname
  if (pathname === '/orders/admin') {
    const status = url.searchParams.get('status')
    const results = orderRows.filter((order) => !status || order.orderStatus === status)
    return envelope({ orders: results, pagination: { page: 1, totalPages: 1, total: results.length } })
  }
  if (pathname === '/toppings/low-stock') return envelope({ toppings: toppings.filter((item) => item.stock <= item.lowStockThreshold) })
  if (pathname === '/toppings') {
    let results = toppings.filter((item) => !url.searchParams.get('category') || item.category === url.searchParams.get('category'))
    if (url.searchParams.get('lowStock') === 'true') results = results.filter((item) => item.stock <= item.lowStockThreshold)
    return { ...envelope({ toppings: results }), pagination: { page: 1, totalPages: 1, total: results.length } }
  }
  if (pathname === '/pizzas') return envelope(pizzas)
  const orderMatch = pathname.match(/^\/orders\/admin\/([^/]+)$/)
  if (orderMatch) return envelope({ order: orderRows.find((order) => order._id === decodeURIComponent(orderMatch[1])) || null })
  return envelope({})
}

export const isAdminDemoPath = () => window.location.pathname === '/admin-demo' || window.location.pathname.startsWith('/admin-demo/')
