import { supabase } from '@/lib/supabase'
import type {
  StockItem, StockItemWithStatus, StockPurchase,
  StockUnit
} from '@/lib/database.types'

// ─── Helper: unit conversion & rounding ───────────────────────────────────────
export function roundQty(qty: number): number {
  return Math.round(qty * 1000) / 1000
}

export function convertUnit(qty: number, fromUnit: StockUnit, toUnit: StockUnit): number {
  if (!qty || fromUnit === toUnit) return qty
  // Weight
  if (fromUnit === 'gram' && toUnit === 'kg') return qty / 1000
  if (fromUnit === 'kg' && toUnit === 'gram') return qty * 1000
  // Volume
  if (fromUnit === 'ml' && toUnit === 'litre') return qty / 1000
  if (fromUnit === 'litre' && toUnit === 'ml') return qty * 1000
  // Fallback for mismatched unit families
  console.warn(`Incompatible stock unit conversion: ${fromUnit} -> ${toUnit}`)
  return qty
}

// ─── Helper: compute stock percentage & status ────────────────────────────────
// Full/healthy >= 60% (green), 30–59% (yellow), < 30% (red)
export function getStockPercent(currentQty: number, referenceQty?: number): number {
  const qty = Number(currentQty) || 0
  if (qty <= 0) return 0
  const ref = referenceQty && referenceQty > 0 ? Math.max(qty, referenceQty) : qty
  return Math.min(100, Math.round((qty / ref) * 100))
}

function getStockStatusFromPercent(percent: number): 'good' | 'low' | 'out' {
  if (percent >= 60) return 'good'
  if (percent >= 30) return 'low'
  return 'out'
}

// Kept for backward compatibility if threshold mode is re-enabled later
export function getStockStatusByThreshold(item: StockItem): 'good' | 'low' | 'out' {
  if (item.current_quantity <= 0) return 'out'
  if (item.current_quantity <= item.low_stock_threshold) return 'low'
  return 'good'
}

function withStatus(item: StockItem, lastPurchase?: StockPurchase): StockItemWithStatus {
  const stock_percent = getStockPercent(
    Number(item.current_quantity) || 0,
    lastPurchase ? Number(lastPurchase.quantity_purchased) || 0 : undefined
  )
  return {
    ...item,
    stock_percent,
    status: getStockStatusFromPercent(stock_percent),
    last_purchase: lastPurchase,
  }
}

// ─── STOCK ITEMS ─────────────────────────────────────────────────────────────

export async function fetchStockItems(userId: string): Promise<StockItemWithStatus[]> {
  const [itemsRes, purchasesRes] = await Promise.all([
    supabase
      .from('stock_items')
      .select('*')
      .eq('user_id', userId)
      .order('name'),
    supabase
      .from('stock_purchases')
      .select('*')
      .eq('user_id', userId)
      .order('purchased_at', { ascending: false })
      .order('created_at', { ascending: false }),
  ])
  if (itemsRes.error) throw itemsRes.error

  const latestPurchaseByItem = new Map<string, StockPurchase>()
  if (!purchasesRes.error && purchasesRes.data) {
    for (const p of purchasesRes.data as StockPurchase[]) {
      if (!latestPurchaseByItem.has(p.stock_item_id)) {
        latestPurchaseByItem.set(p.stock_item_id, p)
      }
    }
  }

  return (itemsRes.data ?? []).map((item: StockItem) =>
    withStatus(item, latestPurchaseByItem.get(item.id))
  )
}

export async function createStockItem(
  userId: string,
  payload: { name: string; unit: StockUnit; current_quantity: number; low_stock_threshold: number }
): Promise<StockItem> {
  const { data, error } = await supabase
    .from('stock_items')
    .insert({ ...payload, user_id: userId })
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateStockItem(
  id: string,
  payload: Partial<{ name: string; unit: StockUnit; current_quantity: number; low_stock_threshold: number }>
): Promise<StockItem> {
  const { data, error } = await supabase
    .from('stock_items')
    .update(payload)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteStockItem(id: string): Promise<void> {
  const { error } = await supabase.from('stock_items').delete().eq('id', id)
  if (error) throw error
}

// ─── STOCK PURCHASES ─────────────────────────────────────────────────────────

export async function fetchPurchases(stockItemId: string): Promise<StockPurchase[]> {
  const { data, error } = await supabase
    .from('stock_purchases')
    .select('*')
    .eq('stock_item_id', stockItemId)
    .order('purchased_at', { ascending: false })
  if (error) throw error
  return data ?? []
}

export async function createPurchase(
  userId: string,
  payload: {
    stock_item_id: string
    quantity_purchased: number
    cost_per_unit: number
    purchased_at: string
    notes?: string
  }
): Promise<StockPurchase> {
  const total_cost = payload.quantity_purchased * payload.cost_per_unit

  // Insert purchase
  const { data: purchase, error: purchaseError } = await supabase
    .from('stock_purchases')
    .insert({ ...payload, total_cost, user_id: userId })
    .select()
    .single()
  if (purchaseError) throw purchaseError

  // Update stock quantity (add to existing)
  const { data: existing } = await supabase
    .from('stock_items')
    .select('current_quantity')
    .eq('id', payload.stock_item_id)
    .single()

  const newQty = (existing?.current_quantity ?? 0) + payload.quantity_purchased
  await supabase
    .from('stock_items')
    .update({ current_quantity: newQty })
    .eq('id', payload.stock_item_id)

  return purchase
}

export async function deletePurchase(id: string, stockItemId: string, qty: number): Promise<void> {
  // Reverse the quantity
  const { data: existing } = await supabase
    .from('stock_items')
    .select('current_quantity')
    .eq('id', stockItemId)
    .single()

  const newQty = Math.max(0, (existing?.current_quantity ?? 0) - qty)
  await supabase.from('stock_items').update({ current_quantity: newQty }).eq('id', stockItemId)
  const { error } = await supabase.from('stock_purchases').delete().eq('id', id)
  if (error) throw error
}

// ─── LOW STOCK ALERTS ────────────────────────────────────────────────────────

export function getLowStockItems(items: StockItemWithStatus[]): StockItemWithStatus[] {
  return items.filter(i => i.status !== 'good')
}
