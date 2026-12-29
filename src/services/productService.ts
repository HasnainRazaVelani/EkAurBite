import { supabase } from '@/lib/supabase'
import { convertUnit } from '@/services/stockService'
import type { Product, ProductIngredient, ProductWithIngredients, StockItem } from '@/lib/database.types'

// ─── PRODUCTS ─────────────────────────────────────────────────────────────────

export async function fetchProducts(userId: string): Promise<ProductWithIngredients[]> {
  const [productsRes, purchasesRes] = await Promise.all([
    supabase
      .from('products')
      .select(`
        *,
        product_ingredients (
          *,
          stock_items (*)
        )
      `)
      .eq('user_id', userId)
      .order('name'),
    supabase
      .from('stock_purchases')
      .select('stock_item_id, cost_per_unit, purchased_at, created_at')
      .eq('user_id', userId)
      .order('purchased_at', { ascending: false })
      .order('created_at', { ascending: false }),
  ])

  if (productsRes.error) throw productsRes.error

  // Map stock_item_id -> latest cost_per_unit (in stock_item's unit)
  const latestCostMap = new Map<string, number>()
  if (!purchasesRes.error && purchasesRes.data) {
    for (const row of purchasesRes.data) {
      if (!latestCostMap.has(row.stock_item_id)) {
        latestCostMap.set(row.stock_item_id, Number(row.cost_per_unit) || 0)
      }
    }
  }

  return (productsRes.data ?? []).map(p => {
    const ingredients = (p.product_ingredients ?? []).map((ing: ProductIngredient & { stock_items: StockItem }) => ({
      ...ing,
      stock_item: ing.stock_items,
    }))

    // Calculate recipe cost from latest stock purchase price (converting units cleanly)
    const rawCost = ingredients.reduce((sum: number, ing: ProductIngredient & { stock_item: StockItem }) => {
      if (!ing.stock_item) return sum
      const unitCost = latestCostMap.get(ing.stock_item_id) ?? 0
      if (!unitCost) return sum
      const qtyInStockUnit = convertUnit(Number(ing.quantity_used) || 0, ing.unit, ing.stock_item.unit)
      return sum + qtyInStockUnit * unitCost
    }, 0)
    const estimated_cost = Math.round(rawCost * 100) / 100

    return {
      ...p,
      ingredients,
      estimated_cost,
    } as ProductWithIngredients
  })
}

export async function createProduct(
  userId: string,
  payload: {
    name: string
    description?: string
    default_selling_price: number
    photo_url?: string
    ingredients: { stock_item_id: string; quantity_used: number; unit: string }[]
  }
): Promise<Product> {
  const { ingredients, ...productData } = payload

  // Create product
  const { data: product, error: productError } = await supabase
    .from('products')
    .insert({ ...productData, user_id: userId, is_active: true })
    .select()
    .single()
  if (productError) throw productError

  // Create ingredients
  if (ingredients.length > 0) {
    const { error: ingError } = await supabase
      .from('product_ingredients')
      .insert(ingredients.map(i => ({ ...i, product_id: product.id })))
    if (ingError) throw ingError
  }

  return product
}

export async function updateProduct(
  id: string,
  payload: {
    name?: string
    description?: string
    default_selling_price?: number
    photo_url?: string
    is_active?: boolean
    ingredients?: { stock_item_id: string; quantity_used: number; unit: string }[]
  }
): Promise<Product> {
  const { ingredients, ...productData } = payload

  const { data: product, error } = await supabase
    .from('products')
    .update(productData)
    .eq('id', id)
    .select()
    .single()
  if (error) throw error

  // Replace ingredients if provided
  if (ingredients !== undefined) {
    await supabase.from('product_ingredients').delete().eq('product_id', id)
    if (ingredients.length > 0) {
      await supabase
        .from('product_ingredients')
        .insert(ingredients.map(i => ({ ...i, product_id: id })))
    }
  }

  return product
}

export async function deleteProduct(id: string): Promise<void> {
  // Ingredients cascade delete via FK
  const { error } = await supabase.from('products').delete().eq('id', id)
  if (error) throw error
}

// ─── PHOTO UPLOAD ─────────────────────────────────────────────────────────────

export async function uploadProductPhoto(file: File, productId: string): Promise<string> {
  const ext = file.name.split('.').pop()
  const path = `products/${productId}.${ext}`

  const { error } = await supabase.storage
    .from('product-photos')
    .upload(path, file, { upsert: true })
  if (error) throw error

  const { data } = supabase.storage.from('product-photos').getPublicUrl(path)
  return data.publicUrl
}
