import { supabase } from '@/lib/supabase'
import { convertUnit, roundQty } from '@/services/stockService'
import type {
  Order, OrderItem, OrderExtra, OrderWithDetails,
  PaymentMethod, OrderStatus, StockUnit
} from '@/lib/database.types'

// ─── STOCK DEDUCTION HELPERS ──────────────────────────────────────────────────

function isOrderCompleted(o: {
  status: OrderStatus
  delivered_at?: string | null
  paid_at?: string | null
}): boolean {
  return o.status === 'delivered' || o.status === 'paid' || !!o.delivered_at || !!o.paid_at
}

interface IngredientWithStockRow {
  product_id: string
  stock_item_id: string
  quantity_used: number
  unit: StockUnit
  stock_items: {
    id: string
    name: string
    unit: StockUnit
    current_quantity: number
  } | null
}

async function applyOrderStockDelta(
  items: { product_id?: string | null; quantity: number }[],
  direction: 'deduct' | 'restore'
): Promise<void> {
  const validItems = items.filter(i => i.product_id && Number(i.quantity) > 0)
  if (validItems.length === 0) return

  const productIds = [...new Set(validItems.map(i => i.product_id as string))]
  const { data: ingredients, error: ingError } = await supabase
    .from('product_ingredients')
    .select('product_id, stock_item_id, quantity_used, unit, stock_items (id, name, unit, current_quantity)')
    .in('product_id', productIds)

  if (ingError) throw ingError
  if (!ingredients || ingredients.length === 0) return

  // Group ingredients by product_id
  const ingByProduct = new Map<string, IngredientWithStockRow[]>()
  for (const row of ingredients as unknown as IngredientWithStockRow[]) {
    if (!row.stock_items) continue
    const list = ingByProduct.get(row.product_id) ?? []
    list.push(row)
    ingByProduct.set(row.product_id, list)
  }

  // Aggregate total delta per stock_item_id so each item gets ONE clean update
  const deltas = new Map<string, { currentQty: number; delta: number }>()
  for (const item of validItems) {
    const productIngs = ingByProduct.get(item.product_id as string)
    if (!productIngs) continue
    const orderQty = Number(item.quantity) || 0
    for (const ing of productIngs) {
      const stockItem = ing.stock_items!
      const rawUsed = (Number(ing.quantity_used) || 0) * orderQty
      const usedInStockUnit = convertUnit(rawUsed, ing.unit, stockItem.unit)
      const existing = deltas.get(stockItem.id)
      if (existing) {
        existing.delta += usedInStockUnit
      } else {
        deltas.set(stockItem.id, {
          currentQty: Number(stockItem.current_quantity) || 0,
          delta: usedInStockUnit,
        })
      }
    }
  }

  const sign = direction === 'deduct' ? -1 : 1
  const updates = [...deltas.entries()].map(async ([stockItemId, { currentQty, delta }]) => {
    const nextQty = Math.max(0, roundQty(currentQty + sign * delta))
    const { error } = await supabase
      .from('stock_items')
      .update({ current_quantity: nextQty })
      .eq('id', stockItemId)
    if (error) throw error
  })

  await Promise.all(updates)
}

// ─── ORDERS ───────────────────────────────────────────────────────────────────

export async function fetchOrders(userId: string, filters?: {
  status?: OrderStatus
  payment_method?: PaymentMethod
  customer_id?: string
  date_from?: string
  date_to?: string
}): Promise<OrderWithDetails[]> {
  let query = supabase
    .from('orders')
    .select(`
      *,
      order_items (*),
      order_extras (*)
    `)
    .eq('user_id', userId)
    .order('ordered_at', { ascending: false })

  if (filters?.status) query = query.eq('status', filters.status)
  if (filters?.customer_id) query = query.eq('customer_id', filters.customer_id)
  if (filters?.date_from) query = query.gte('ordered_at', filters.date_from)
  if (filters?.date_to) query = query.lte('ordered_at', filters.date_to)

  const { data, error } = await query
  if (error) throw error

  return (data ?? []).map(enrichOrder)
}

export async function fetchOrder(id: string): Promise<OrderWithDetails | null> {
  const { data, error } = await supabase
    .from('orders')
    .select(`*, order_items (*), order_extras (*)`)
    .eq('id', id)
    .single()
  if (error) return null
  return enrichOrder(data)
}

function enrichOrder(o: Order & { order_items: OrderItem[]; order_extras: OrderExtra[] }): OrderWithDetails {
  const items = o.order_items ?? []
  const extras = o.order_extras ?? []

  const total_cost = items.reduce((s, i) => s + i.cost_price * i.quantity, 0)
    + extras.filter(e => e.type === 'cost').reduce((s, e) => s + e.amount, 0)

  const total_selling = items.reduce((s, i) => s + i.selling_price * i.quantity, 0)
    + extras.filter(e => e.type === 'revenue').reduce((s, e) => s + e.amount, 0)

  return {
    ...o,
    items,
    extras,
    total_cost,
    total_selling,
    total_profit: total_selling - total_cost,
  }
}

export async function createOrder(
  userId: string,
  payload: {
    customer_id?: string
    customer_name?: string
    customer_phone?: string
    customer_address?: string
    status: OrderStatus
    payment_method: PaymentMethod
    notes?: string
    ordered_at: string
    items: {
      product_id?: string
      product_name: string
      quantity: number
      cost_price: number
      selling_price: number
      notes?: string
    }[]
    extras: {
      description: string
      amount: number
      type: 'cost' | 'revenue'
    }[]
  }
): Promise<Order> {
  const { items, extras, ...orderData } = payload
  const insertData: Record<string, unknown> = { ...orderData, user_id: userId }
  if (orderData.status === 'delivered') {
    insertData.delivered_at = orderData.ordered_at
  } else if (orderData.status === 'paid') {
    insertData.delivered_at = orderData.ordered_at
    insertData.paid_at = orderData.ordered_at
  }

  const { data: order, error } = await supabase
    .from('orders')
    .insert(insertData)
    .select()
    .single()
  if (error) throw error

  if (items.length > 0) {
    const { error: ie } = await supabase
      .from('order_items')
      .insert(items.map(i => ({ ...i, order_id: order.id })))
    if (ie) throw ie
  }

  if (extras.length > 0) {
    const { error: ee } = await supabase
      .from('order_extras')
      .insert(extras.map(e => ({ ...e, order_id: order.id })))
    if (ee) throw ee
  }

  // Deduct recipe ingredients immediately when created as delivered or paid
  if (orderData.status === 'delivered' || orderData.status === 'paid') {
    await applyOrderStockDelta(items, 'deduct')
  }

  return order
}

export async function updateOrderStatus(
  id: string,
  status: OrderStatus,
  payment_method?: PaymentMethod
): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from('orders')
    .select('id, status, delivered_at, paid_at, order_items (product_id, quantity)')
    .eq('id', id)
    .single()
  if (fetchError) throw fetchError

  const wasCompleted = isOrderCompleted(existing as Order)
  const willBeCompleted = status === 'delivered' || status === 'paid'
  const nowIso = new Date().toISOString()

  const update: Partial<Order> = { status }
  if (status === 'pending') {
    update.delivered_at = null
    update.paid_at = null
    update.payment_method = null
  } else if (status === 'delivered') {
    if (!existing.delivered_at) update.delivered_at = nowIso
  } else if (status === 'paid') {
    if (!existing.delivered_at) update.delivered_at = nowIso
    if (!existing.paid_at) update.paid_at = nowIso
    if (payment_method) update.payment_method = payment_method
  }

  const { error } = await supabase.from('orders').update(update).eq('id', id)
  if (error) throw error

  const orderItems = (existing.order_items ?? []) as { product_id: string | null; quantity: number }[]
  if (!wasCompleted && willBeCompleted) {
    await applyOrderStockDelta(orderItems, 'deduct')
  } else if (wasCompleted && !willBeCompleted) {
    await applyOrderStockDelta(orderItems, 'restore')
  }
}

export async function updateOrder(
  id: string,
  payload: Partial<{
    customer_name: string; customer_phone: string; customer_address: string
    status: OrderStatus; payment_method: PaymentMethod; notes: string
  }>
): Promise<void> {
  if (payload.status !== undefined) {
    const { data: existing, error: fetchError } = await supabase
      .from('orders')
      .select('id, status, delivered_at, paid_at, order_items (product_id, quantity)')
      .eq('id', id)
      .single()
    if (fetchError) throw fetchError

    const wasCompleted = isOrderCompleted(existing as Order)
    const willBeCompleted = payload.status === 'delivered' || payload.status === 'paid'

    const { error } = await supabase.from('orders').update(payload).eq('id', id)
    if (error) throw error

    const orderItems = (existing.order_items ?? []) as { product_id: string | null; quantity: number }[]
    if (!wasCompleted && willBeCompleted) {
      await applyOrderStockDelta(orderItems, 'deduct')
    } else if (wasCompleted && !willBeCompleted) {
      await applyOrderStockDelta(orderItems, 'restore')
    }
    return
  }

  const { error } = await supabase.from('orders').update(payload).eq('id', id)
  if (error) throw error
}

export async function deleteOrder(id: string): Promise<void> {
  const { data: existing, error: fetchError } = await supabase
    .from('orders')
    .select('id, status, delivered_at, paid_at, order_items (product_id, quantity)')
    .eq('id', id)
    .single()
  if (fetchError) throw fetchError

  const wasCompleted = isOrderCompleted(existing as Order)
  const orderItems = (existing.order_items ?? []) as { product_id: string | null; quantity: number }[]

  const { error } = await supabase.from('orders').delete().eq('id', id)
  if (error) throw error

  if (wasCompleted) {
    await applyOrderStockDelta(orderItems, 'restore')
  }
}

// ─── REPORTS DATA ─────────────────────────────────────────────────────────────

export async function fetchMonthlyReport(userId: string, year: number) {
  const from = `${year}-01-01`
  const to   = `${year}-12-31`

  const orders = await fetchOrders(userId, { date_from: from, date_to: to })

  // Group by month
  const months: Record<number, { revenue: number; cost: number; profit: number; count: number }> = {}
  for (let m = 1; m <= 12; m++) {
    months[m] = { revenue: 0, cost: 0, profit: 0, count: 0 }
  }

  for (const o of orders) {
    const month = new Date(o.ordered_at).getMonth() + 1
    months[month].revenue += o.total_selling
    months[month].cost    += o.total_cost
    months[month].profit  += o.total_profit
    months[month].count++
  }

  return Object.entries(months).map(([m, d]) => ({
    month: parseInt(m),
    name: new Date(year, parseInt(m) - 1).toLocaleString('default', { month: 'short' }),
    ...d,
  }))
}
