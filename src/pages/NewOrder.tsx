import { useState, useEffect, useCallback } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, LoadingSpinner } from '@/components/shared/Layout'
import { Currency } from '@/components/shared/Badges'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchProducts } from '@/services/productService'
import { fetchStockItems, convertUnit } from '@/services/stockService'
import { searchCustomers, createCustomer } from '@/services/customerService'
import { createOrder, encodeCustomStockMeta, type CustomStockUsage } from '@/services/orderService'
import type {
  ProductWithIngredients, StockItemWithStatus, StockUnit, Customer, OrderStatus, PaymentMethod
} from '@/lib/database.types'
import { Search, Plus, Trash2, User, Package, Layers } from 'lucide-react'

const UNITS: StockUnit[] = ['gram', 'kg', 'piece', 'litre', 'ml']

function formatStockQty(unit: StockUnit, qty: number) {
  if (unit === 'gram') return `${qty}g`
  if (unit === 'kg') return `${qty}kg`
  if (unit === 'ml') return `${qty}ml`
  if (unit === 'litre') return `${qty}L`
  return `${qty} pcs`
}

interface OrderItemDraft {
  product_id?: string
  product_name: string
  quantity: number
  cost_price: number
  selling_price: number
  notes: string
  custom_ingredients?: CustomStockUsage[]
  auto_cost?: boolean
}

interface OrderExtraDraft {
  description: string
  amount: number
  type: 'cost' | 'revenue'
}

export default function NewOrderPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()

  const [products, setProducts] = useState<ProductWithIngredients[]>([])
  const [stockItems, setStockItems] = useState<StockItemWithStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Customer
  const [customerSearch, setCustomerSearch] = useState('')
  const [customerSuggestions, setCustomerSuggestions] = useState<Customer[]>([])
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null)
  const [customerName, setCustomerName] = useState('')
  const [customerPhone, setCustomerPhone] = useState('')
  const [customerAddress, setCustomerAddress] = useState('')
  const [saveNewCustomer, setSaveNewCustomer] = useState(false)
  const [searchTimeout, setSearchTimeout] = useState<ReturnType<typeof setTimeout> | null>(null)

  // Order items
  const [items, setItems] = useState<OrderItemDraft[]>([])
  const [extras, setExtras] = useState<OrderExtraDraft[]>([])
  const [productSearch, setProductSearch] = useState('')
  const [showProductPicker, setShowProductPicker] = useState(false)

  // Order meta
  const [status, setStatus] = useState<OrderStatus>('pending')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(null)
  const [notes, setNotes] = useState('')

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [prods, stock] = await Promise.all([
        fetchProducts(user.id),
        fetchStockItems(user.id),
      ])
      setProducts(prods)
      setStockItems(stock)
      // Pre-select if came from product page
      const preselect = params.get('product')
      if (preselect) {
        const p = prods.find(pr => pr.id === preselect)
        if (p) addProduct(p)
      }
    } finally { setLoading(false) }
  }, [user, params])

  useEffect(() => { void load() }, [load])

  // Customer search
  useEffect(() => {
    if (!user || customerSearch.length < 2) { setCustomerSuggestions([]); return }
    if (searchTimeout) clearTimeout(searchTimeout)
    const t = setTimeout(async () => {
      const results = await searchCustomers(user.id, customerSearch)
      setCustomerSuggestions(results)
    }, 300)
    setSearchTimeout(t)
    return () => clearTimeout(t)
  }, [customerSearch, user])

  const selectCustomer = (c: Customer) => {
    setSelectedCustomer(c)
    setCustomerName(c.name)
    setCustomerPhone(c.phone ?? '')
    setCustomerAddress(c.address ?? '')
    setCustomerSearch('')
    setCustomerSuggestions([])
  }

  const clearCustomer = () => {
    setSelectedCustomer(null)
    setCustomerName('')
    setCustomerPhone('')
    setCustomerAddress('')
  }

  const addProduct = (p: ProductWithIngredients) => {
    setItems(prev => [...prev, {
      product_id: p.id,
      product_name: p.name,
      quantity: 1,
      cost_price: p.estimated_cost || 0,
      selling_price: p.default_selling_price,
      notes: '',
    }])
    setShowProductPicker(false)
    setProductSearch('')
  }

  const updateItem = (idx: number, field: keyof OrderItemDraft, value: string | number) => {
    setItems(prev => prev.map((item, i) => {
      if (i !== idx) return item
      if (field === 'cost_price') return { ...item, cost_price: Number(value) || 0, auto_cost: false }
      return { ...item, [field]: value }
    }))
  }

  const removeItem = (idx: number) => setItems(prev => prev.filter((_, i) => i !== idx))

  // Custom item stock ingredient helpers
  const calcCustomIngredientsCost = (ings: CustomStockUsage[]): number => {
    const raw = ings.reduce((sum, ing) => {
      if (!ing.stock_item_id || ing.quantity_used <= 0) return sum
      const stock = stockItems.find(s => s.id === ing.stock_item_id)
      if (!stock?.last_purchase?.cost_per_unit) return sum
      const qtyInStockUnit = convertUnit(ing.quantity_used, ing.unit, stock.unit)
      return sum + qtyInStockUnit * Number(stock.last_purchase.cost_per_unit)
    }, 0)
    return Math.round(raw * 100) / 100
  }

  const addCustomIngredient = (itemIdx: number) => {
    setItems(prev => prev.map((item, i) => {
      if (i !== itemIdx) return item
      const next = [...(item.custom_ingredients ?? []), { stock_item_id: '', quantity_used: 0, unit: 'gram' as StockUnit }]
      return { ...item, custom_ingredients: next }
    }))
  }

  const updateCustomIngredient = (
    itemIdx: number,
    ingIdx: number,
    field: keyof CustomStockUsage,
    value: string | number
  ) => {
    setItems(prev => prev.map((item, i) => {
      if (i !== itemIdx) return item
      const nextIngs = (item.custom_ingredients ?? []).map((ing, j) => {
        if (j !== ingIdx) return ing
        if (field === 'stock_item_id') {
          const picked = stockItems.find(s => s.id === value)
          return {
            ...ing,
            stock_item_id: String(value),
            unit: picked ? picked.unit : ing.unit,
          }
        }
        return { ...ing, [field]: value }
      })
      const cost = calcCustomIngredientsCost(nextIngs)
      return {
        ...item,
        custom_ingredients: nextIngs,
        cost_price: cost > 0 ? cost : item.cost_price,
        auto_cost: cost > 0,
      }
    }))
  }

  const removeCustomIngredient = (itemIdx: number, ingIdx: number) => {
    setItems(prev => prev.map((item, i) => {
      if (i !== itemIdx) return item
      const nextIngs = (item.custom_ingredients ?? []).filter((_, j) => j !== ingIdx)
      const cost = calcCustomIngredientsCost(nextIngs)
      return {
        ...item,
        custom_ingredients: nextIngs,
        cost_price: nextIngs.length === 0 ? (item.auto_cost ? 0 : item.cost_price) : cost,
        auto_cost: nextIngs.length > 0 && cost > 0,
      }
    }))
  }

  const addExtra = () => setExtras(prev => [...prev, { description: '', amount: 0, type: 'cost' }])
  const updateExtra = (idx: number, field: keyof OrderExtraDraft, value: string | number) => {
    setExtras(prev => prev.map((e, i) => i === idx ? { ...e, [field]: value } : e))
  }
  const removeExtra = (idx: number) => setExtras(prev => prev.filter((_, i) => i !== idx))

  // Totals
  const itemsCost    = items.reduce((s, i) => s + i.cost_price * i.quantity, 0)
  const itemsSell    = items.reduce((s, i) => s + i.selling_price * i.quantity, 0)
  const extrasCost   = extras.filter(e => e.type === 'cost').reduce((s, e) => s + e.amount, 0)
  const extrasRev    = extras.filter(e => e.type === 'revenue').reduce((s, e) => s + e.amount, 0)
  const totalCost    = itemsCost + extrasCost
  const totalSelling = itemsSell + extrasRev
  const profit       = totalSelling - totalCost

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase())
  )

  const handleSubmit = async () => {
    if (!user || items.length === 0) return
    setSaving(true)
    try {
      // Save new customer if needed
      let customerId = selectedCustomer?.id
      if (!selectedCustomer && customerName && saveNewCustomer) {
        const newC = await createCustomer(user.id, {
          name: customerName, phone: customerPhone || undefined, address: customerAddress || undefined
        })
        customerId = newC.id
      }

      await createOrder(user.id, {
        customer_id: customerId,
        customer_name: customerName || undefined,
        customer_phone: customerPhone || undefined,
        customer_address: customerAddress || undefined,
        status,
        payment_method: status === 'paid' ? paymentMethod : null,
        notes: notes || undefined,
        ordered_at: new Date().toISOString(),
        items: items.map(i => ({
          product_id: i.product_id,
          product_name: i.product_name,
          quantity: i.quantity,
          cost_price: i.cost_price,
          selling_price: i.selling_price,
          notes: !i.product_id
            ? encodeCustomStockMeta(i.notes, i.custom_ingredients)
            : (i.notes || undefined),
        })),
        extras: extras.filter(e => e.description && e.amount > 0),
      })

      navigate('/orders')
    } finally { setSaving(false) }
  }

  if (loading) return (
    <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
  )

  return (
    <div className="animate-fade-in space-y-4 sm:space-y-5 pb-4">
      <PageHeader title="New Order" subtitle="Create an order and calculate profit" back={() => navigate('/orders')} />

      {/* ── CUSTOMER ─────────────────────────────── */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-3.5">
        <div className="flex items-center gap-2">
          <span className="w-7 h-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
            <User size={15} />
          </span>
          <h2 className="font-semibold text-sm text-gray-900">Customer <span className="text-gray-400 font-normal">(optional)</span></h2>
        </div>

        {selectedCustomer ? (
          <div className="flex items-center justify-between gap-3 bg-purple-50/80 border border-purple-200 rounded-xl p-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg gradient-brand text-white font-bold text-sm flex items-center justify-center shrink-0">
                {selectedCustomer.name.charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-gray-900 font-semibold text-sm truncate">{selectedCustomer.name}</p>
                <p className="text-gray-500 text-xs truncate">
                  {[selectedCustomer.phone, selectedCustomer.address].filter(Boolean).join(' · ') || 'Saved customer'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearCustomer}
              aria-label="Clear customer"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-gray-400 hover:text-rose-500 hover:bg-rose-50 text-lg shrink-0"
            >
              ×
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={15} />
              <Input
                placeholder="Search saved customer..."
                value={customerSearch}
                onChange={e => setCustomerSearch(e.target.value)}
                className="pl-10 h-10 rounded-xl border-gray-200 bg-gray-50/80 focus:bg-white text-sm text-gray-900"
              />
              {customerSuggestions.length > 0 && (
                <div className="absolute top-full left-0 right-0 mt-1.5 bg-white border border-gray-200 rounded-xl overflow-hidden z-20 shadow-xl divide-y divide-gray-100">
                  {customerSuggestions.map(c => (
                    <button
                      type="button"
                      key={c.id}
                      onClick={() => selectCustomer(c)}
                      className="w-full text-left px-4 py-2.5 hover:bg-purple-50 transition-colors"
                    >
                      <p className="text-gray-900 text-sm font-medium">{c.name}</p>
                      <p className="text-gray-500 text-xs truncate">
                        {[c.phone, c.address].filter(Boolean).join(' · ')}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <Label className="text-[11px] font-medium text-gray-500 mb-1 block">Name</Label>
                <Input
                  placeholder="Customer name"
                  value={customerName}
                  onChange={e => setCustomerName(e.target.value)}
                  className="h-10 rounded-xl border-gray-200 bg-gray-50/80 focus:bg-white text-sm text-gray-900"
                />
              </div>
              <div>
                <Label className="text-[11px] font-medium text-gray-500 mb-1 block">Phone</Label>
                <Input
                  type="tel"
                  placeholder="Phone number"
                  value={customerPhone}
                  onChange={e => setCustomerPhone(e.target.value)}
                  className="h-10 rounded-xl border-gray-200 bg-gray-50/80 focus:bg-white text-sm text-gray-900"
                />
              </div>
              <div>
                <Label className="text-[11px] font-medium text-gray-500 mb-1 block">Address</Label>
                <Input
                  placeholder="Delivery address"
                  value={customerAddress}
                  onChange={e => setCustomerAddress(e.target.value)}
                  className="h-10 rounded-xl border-gray-200 bg-gray-50/80 focus:bg-white text-sm text-gray-900"
                />
              </div>
            </div>

            {customerName && !selectedCustomer && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-600 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={saveNewCustomer}
                  onChange={e => setSaveNewCustomer(e.target.checked)}
                  className="w-4 h-4 rounded accent-purple-600"
                />
                Save to customer directory
              </label>
            )}
          </div>
        )}
      </div>

      {/* ── ORDER ITEMS ──────────────────────────── */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center shrink-0">
              <Package size={15} />
            </span>
            <h2 className="font-semibold text-sm text-gray-900">Products</h2>
          </div>
          <button
            type="button"
            onClick={() => setShowProductPicker(!showProductPicker)}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-purple-50 text-purple-700 hover:bg-purple-100 text-xs font-semibold transition-colors"
          >
            <Plus size={14} /> Add Product
          </button>
        </div>

        {/* Product picker */}
        {showProductPicker && (
          <div className="rounded-xl bg-purple-50/60 border border-purple-200 p-3 space-y-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
              <Input
                placeholder="Search products..."
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
                className="pl-9 h-9 rounded-lg border-purple-200 bg-white text-sm text-gray-900"
                autoFocus
              />
            </div>
            <div className="space-y-1 max-h-52 overflow-y-auto">
              {filteredProducts.map(p => (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => addProduct(p)}
                  className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-white border border-purple-100 hover:border-purple-300 transition-colors text-left"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {p.photo_url ? (
                      <img src={p.photo_url} alt="" className="w-8 h-8 rounded-md object-cover shrink-0" />
                    ) : (
                      <img src="/logo.png" alt="" className="w-8 h-8 rounded-full object-cover shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-gray-900 text-sm font-medium truncate">{p.name}</p>
                      {p.estimated_cost > 0 && (
                        <p className="text-gray-400 text-[11px]">Cost: ₹{p.estimated_cost}</p>
                      )}
                    </div>
                  </div>
                  <span className="text-purple-700 text-sm font-bold shrink-0">
                    <Currency amount={p.default_selling_price} />
                  </span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setItems(prev => [...prev, { product_name: productSearch || 'Custom item', quantity: 1, cost_price: 0, selling_price: 0, notes: '' }])
                  setShowProductPicker(false)
                  setProductSearch('')
                }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg hover:bg-purple-100/70 transition-colors text-left text-purple-700 text-xs font-medium"
              >
                <Plus size={13} /> Add custom item: "{productSearch || 'Custom item'}"
              </button>
            </div>
          </div>
        )}

        {/* Items list */}
        {items.length === 0 ? (
          <div className="text-center py-8 rounded-xl border border-dashed border-gray-200 bg-gray-50/50">
            <Package size={28} className="mx-auto mb-2 text-gray-300" />
            <p className="text-sm font-medium text-gray-500">No products added yet</p>
            <p className="text-xs text-gray-400 mt-0.5">Tap "+ Add Product" above to start</p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item, idx) => {
              const lineSell = item.selling_price * item.quantity
              const lineProfit = (item.selling_price - item.cost_price) * item.quantity
              return (
                <div
                  key={idx}
                  className="rounded-xl bg-gray-50/80 border border-gray-200 p-3 space-y-2.5"
                >
                  {/* Top row: full-width Product Name + Delete */}
                  <div className="flex items-center gap-2">
                    <Input
                      value={item.product_name}
                      onChange={e => updateItem(idx, 'product_name', e.target.value)}
                      placeholder="Product name"
                      className="flex-1 min-w-0 h-10 rounded-lg border-gray-200 bg-white text-sm font-medium text-gray-900"
                    />
                    <button
                      type="button"
                      onClick={() => removeItem(idx)}
                      aria-label="Remove item"
                      className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200/70 text-rose-500 hover:bg-rose-100 flex items-center justify-center shrink-0 transition-colors"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>

                  {/* Middle row: Spacious 3-column Qty / Cost / Sell */}
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-gray-500 mb-1">Qty</label>
                      <Input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={e => updateItem(idx, 'quantity', Math.max(1, parseFloat(e.target.value) || 1))}
                        className="h-10 rounded-lg border-gray-200 bg-white text-sm font-semibold text-center text-gray-900 px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-gray-500 mb-1">
                        Cost (₹) {item.auto_cost && <span className="text-purple-600">· auto</span>}
                      </label>
                      <Input
                        type="number"
                        min="0"
                        value={item.cost_price}
                        onChange={e => updateItem(idx, 'cost_price', parseFloat(e.target.value) || 0)}
                        className="h-10 rounded-lg border-gray-200 bg-white text-sm font-semibold text-center text-gray-900 px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-gray-500 mb-1">Sell (₹)</label>
                      <Input
                        type="number"
                        min="0"
                        value={item.selling_price}
                        onChange={e => updateItem(idx, 'selling_price', parseFloat(e.target.value) || 0)}
                        className="h-10 rounded-lg border-gray-200 bg-white text-sm font-semibold text-center text-gray-900 px-2"
                      />
                    </div>
                  </div>

                  {/* Custom item: Optional Stock Ingredients picker */}
                  {!item.product_id && (
                    <div className="rounded-lg bg-white border border-purple-100 p-2.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-purple-700">
                          <Layers size={12} />
                          Stock ingredients <span className="text-gray-400 font-normal">(per 1 qty)</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => addCustomIngredient(idx)}
                          className="text-[11px] font-semibold text-purple-700 hover:underline"
                        >
                          + Pick from Stock
                        </button>
                      </div>

                      {(item.custom_ingredients ?? []).length > 0 && (
                        <div className="space-y-2">
                          {(item.custom_ingredients ?? []).map((ing, ingIdx) => {
                            const selectedStock = stockItems.find(s => s.id === ing.stock_item_id)
                            const estLineCost =
                              selectedStock?.last_purchase?.cost_per_unit && ing.quantity_used > 0
                                ? Math.round(
                                    convertUnit(ing.quantity_used, ing.unit, selectedStock.unit) *
                                      Number(selectedStock.last_purchase.cost_per_unit) *
                                      100
                                  ) / 100
                                : null
                            return (
                              <div
                                key={ingIdx}
                                className="rounded-lg bg-purple-50/40 border border-purple-100 p-2 space-y-1.5"
                              >
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={ing.stock_item_id}
                                    onChange={e => updateCustomIngredient(idx, ingIdx, 'stock_item_id', e.target.value)}
                                    className="flex-1 min-w-0 h-9 rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-900 focus:outline-none focus:border-purple-500"
                                  >
                                    <option value="">Select stock item...</option>
                                    {stockItems.map(s => (
                                      <option key={s.id} value={s.id}>
                                        {s.name} ({formatStockQty(s.unit, s.current_quantity)} left)
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => removeCustomIngredient(idx, ingIdx)}
                                    aria-label="Remove stock ingredient"
                                    className="w-8 h-8 rounded-lg flex items-center justify-center text-rose-500 hover:bg-rose-50 shrink-0 text-lg leading-none"
                                  >
                                    ×
                                  </button>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <Input
                                    type="number"
                                    min="0"
                                    placeholder="Qty"
                                    value={ing.quantity_used || ''}
                                    onChange={e =>
                                      updateCustomIngredient(
                                        idx,
                                        ingIdx,
                                        'quantity_used',
                                        parseFloat(e.target.value) || 0
                                      )
                                    }
                                    className="flex-1 min-w-0 h-8 rounded-lg border-gray-200 bg-white text-xs text-gray-900 px-2"
                                  />
                                  <select
                                    value={ing.unit}
                                    onChange={e => updateCustomIngredient(idx, ingIdx, 'unit', e.target.value)}
                                    className="flex-1 min-w-0 h-8 rounded-lg border border-gray-200 bg-white px-2 text-xs text-gray-900 focus:outline-none focus:border-purple-500"
                                  >
                                    {UNITS.map(u => (
                                      <option key={u} value={u}>{u}</option>
                                    ))}
                                  </select>
                                  {estLineCost !== null && (
                                    <span className="text-[11px] font-semibold text-purple-700 whitespace-nowrap shrink-0 px-1">
                                      ₹{estLineCost}
                                    </span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Bottom row: Line total & Profit pill */}
                  <div className="flex items-center justify-between pt-2 border-t border-gray-200/80 text-xs">
                    <span className="text-gray-500">
                      Subtotal: <strong className="text-gray-900">₹{lineSell.toFixed(0)}</strong>
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full font-semibold ${
                        lineProfit >= 0
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-600'
                      }`}
                    >
                      Profit: {lineProfit >= 0 ? '+' : ''}₹{lineProfit.toFixed(0)}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── EXTRAS ───────────────────────────────── */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-sm text-gray-900">Extras / Add-ons</h2>
          <button
            type="button"
            onClick={addExtra}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-gray-100 text-gray-700 hover:bg-gray-200 text-xs font-semibold transition-colors"
          >
            <Plus size={13} /> Add Extra
          </button>
        </div>

        {extras.length === 0 ? (
          <p className="text-gray-400 text-xs text-center py-2">
            Delivery charge, packaging cost, special ingredient, etc.
          </p>
        ) : (
          <div className="space-y-2.5">
            {extras.map((extra, idx) => (
              <div key={idx} className="rounded-xl bg-gray-50/80 border border-gray-200 p-2.5 space-y-2">
                <div className="flex items-center gap-2">
                  <Input
                    placeholder="e.g. Delivery charge"
                    value={extra.description}
                    onChange={e => updateExtra(idx, 'description', e.target.value)}
                    className="flex-1 min-w-0 h-9 rounded-lg border-gray-200 bg-white text-sm text-gray-900"
                  />
                  <button
                    type="button"
                    onClick={() => removeExtra(idx)}
                    aria-label="Remove extra"
                    className="w-8 h-8 rounded-lg bg-rose-50 text-rose-500 hover:bg-rose-100 flex items-center justify-center shrink-0"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    type="number"
                    placeholder="Amount (₹)"
                    value={extra.amount || ''}
                    onChange={e => updateExtra(idx, 'amount', parseFloat(e.target.value) || 0)}
                    className="h-9 rounded-lg border-gray-200 bg-white text-sm text-gray-900"
                  />
                  <select
                    value={extra.type}
                    onChange={e => updateExtra(idx, 'type', e.target.value)}
                    className="h-9 rounded-lg border border-gray-200 bg-white px-2.5 text-sm text-gray-900 focus:outline-none focus:border-purple-500"
                  >
                    <option value="cost">Cost (expense)</option>
                    <option value="revenue">Revenue (charge)</option>
                  </select>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── ORDER SUMMARY ─────────────────────────── */}
      {items.length > 0 && (
        <div className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-purple-50 via-white to-pink-50 border border-purple-200 shadow-sm space-y-2.5">
          <h2 className="font-bold text-sm text-gray-900">Order Summary</h2>
          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between text-gray-600">
              <span>Items ({items.reduce((s, i) => s + i.quantity, 0)})</span>
              <span className="font-medium text-gray-900"><Currency amount={itemsSell} /></span>
            </div>
            {extrasRev > 0 && (
              <div className="flex justify-between text-gray-600">
                <span>Extras (revenue)</span>
                <span className="font-medium text-gray-900"><Currency amount={extrasRev} /></span>
              </div>
            )}
            <div className="flex justify-between text-xs text-gray-500">
              <span>Total Cost</span>
              <span><Currency amount={totalCost} /></span>
            </div>
            <div className="flex justify-between items-center font-bold text-base text-gray-900 border-t border-purple-200/70 pt-2">
              <span>Total Bill</span>
              <span className="text-purple-700 text-lg"><Currency amount={totalSelling} /></span>
            </div>
            <div className="flex justify-between items-center pt-0.5">
              <span className="text-xs font-medium text-gray-600">Estimated Profit</span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                  profit >= 0 ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                }`}
              >
                {profit >= 0 ? '+' : ''}₹{profit.toFixed(0)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* ── STATUS & NOTES ─────────────────────────── */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-4">
        <div>
          <Label className="text-gray-700 text-xs font-semibold uppercase tracking-wider">Order Status</Label>
          <div className="grid grid-cols-3 gap-2 mt-2">
            {(['pending', 'delivered', 'paid'] as OrderStatus[]).map(s => (
              <button
                type="button"
                key={s}
                onClick={() => setStatus(s)}
                className={`py-2.5 rounded-xl text-xs font-semibold transition-all ${
                  status === s
                    ? 'gradient-brand text-white shadow-sm'
                    : 'bg-gray-50 border border-gray-200 text-gray-700 hover:bg-gray-100'
                }`}
              >
                {s === 'pending' ? '⏳ Pending' : s === 'delivered' ? '📦 Delivered' : '✅ Paid'}
              </button>
            ))}
          </div>
          {(status === 'delivered' || status === 'paid') && (
            <p className="text-[11px] text-purple-600 mt-1.5">
              Recipe ingredients will be deducted from Stock automatically when saved.
            </p>
          )}
        </div>

        {status === 'paid' && (
          <div>
            <Label className="text-gray-700 text-xs font-semibold uppercase tracking-wider">Payment Method</Label>
            <div className="grid grid-cols-2 gap-2 mt-2">
              {(['cash', 'online'] as PaymentMethod[]).map(m => (
                <button
                  type="button"
                  key={m!}
                  onClick={() => setPaymentMethod(m)}
                  className={`py-2.5 rounded-xl text-sm font-semibold transition-all ${
                    paymentMethod === m
                      ? 'gradient-brand text-white shadow-sm'
                      : 'bg-gray-50 border border-gray-200 text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {m === 'cash' ? '💵 Cash' : '📱 Online'}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <Label className="text-gray-700 text-xs font-semibold uppercase tracking-wider">Notes <span className="text-gray-400 font-normal normal-case">(optional)</span></Label>
          <Input
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder="Any special notes..."
            className="mt-1.5 h-10 rounded-xl border-gray-200 bg-gray-50/80 focus:bg-white text-sm text-gray-900"
          />
        </div>
      </div>

      {/* Submit */}
      <Button
        onClick={handleSubmit}
        disabled={saving || items.length === 0}
        className="w-full gradient-brand border-0 text-white py-6 text-base font-bold rounded-2xl shadow-md hover:opacity-95 transition-opacity"
      >
        {saving ? 'Creating Order...' : `Create Order${items.length > 0 ? ` · ₹${totalSelling.toFixed(0)}` : ''}`}
      </Button>
    </div>
  )
}


