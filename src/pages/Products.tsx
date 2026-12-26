import { useState, useEffect, useCallback, useRef } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, EmptyState, LoadingSpinner, SectionHeader } from '@/components/shared/Layout'
import { Portal } from '@/components/shared/Portal'
import { Currency } from '@/components/shared/Badges'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  fetchProducts, createProduct, updateProduct, deleteProduct, uploadProductPhoto
} from '@/services/productService'
import { fetchStockItems } from '@/services/stockService'
import type { ProductWithIngredients, StockItemWithStatus, StockUnit } from '@/lib/database.types'
import { Link } from 'react-router-dom'
import { Plus, Pencil, Trash2, Camera, ShoppingBag, Copy, Package, Search, ChevronDown, ChevronUp } from 'lucide-react'

const UNITS: StockUnit[] = ['gram', 'kg', 'piece', 'litre', 'ml']

function unitLabel(u: string, qty: number) {
  if (u === 'gram') return `${qty}g`
  if (u === 'kg') return `${qty}kg`
  if (u === 'ml') return `${qty}ml`
  if (u === 'litre') return `${qty}L`
  return `${qty} pcs`
}

export default function ProductsPage() {
  const { user } = useAuth()
  const [products, setProducts] = useState<ProductWithIngredients[]>([])
  const [stockItems, setStockItems] = useState<StockItemWithStatus[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')

  const [modal, setModal] = useState<{ open: boolean; editing?: ProductWithIngredients }>({ open: false })
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [expandedRecipes, setExpandedRecipes] = useState<Record<string, boolean>>({})

  const toggleRecipe = (id: string) =>
    setExpandedRecipes(prev => ({ ...prev, [id]: !prev[id] }))

  // Form state
  const [fName, setFName] = useState('')
  const [fDesc, setFDesc] = useState('')
  const [fPrice, setFPrice] = useState('')
  const [fPhoto, setFPhoto] = useState<File | null>(null)
  const [fPhotoPreview, setFPhotoPreview] = useState('')
  const [fIngredients, setFIngredients] = useState<
    { stock_item_id: string; quantity_used: number; unit: StockUnit }[]
  >([])
  const photoInputRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [prods, stock] = await Promise.all([fetchProducts(user.id), fetchStockItems(user.id)])
      setProducts(prods)
      setStockItems(stock)
    } finally { setLoading(false) }
  }, [user])

  useEffect(() => { void load() }, [load])

  const openAdd = () => {
    setFName(''); setFDesc(''); setFPrice(''); setFPhoto(null); setFPhotoPreview('')
    setFIngredients([{ stock_item_id: '', quantity_used: 0, unit: 'gram' }])
    setModal({ open: true })
  }

  const openEdit = (p: ProductWithIngredients) => {
    setFName(p.name); setFDesc(p.description ?? ''); setFPrice(String(p.default_selling_price))
    setFPhotoPreview(p.photo_url ?? ''); setFPhoto(null)
    setFIngredients(p.ingredients.map(i => ({
      stock_item_id: i.stock_item_id, quantity_used: i.quantity_used, unit: i.unit
    })))
    setModal({ open: true, editing: p })
  }

  const openClone = (p: ProductWithIngredients) => {
    setFName(`${p.name} (copy)`); setFDesc(p.description ?? '')
    setFPrice(String(p.default_selling_price)); setFPhotoPreview(''); setFPhoto(null)
    setFIngredients(p.ingredients.map(i => ({
      stock_item_id: i.stock_item_id, quantity_used: i.quantity_used, unit: i.unit
    })))
    setModal({ open: true })
  }

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    setFPhoto(file)
    setFPhotoPreview(URL.createObjectURL(file))
  }

  const addIngredient = () =>
    setFIngredients(prev => [...prev, { stock_item_id: '', quantity_used: 0, unit: 'gram' }])

  const removeIngredient = (idx: number) =>
    setFIngredients(prev => prev.filter((_, i) => i !== idx))

  const updateIngredient = (idx: number, field: string, value: string | number) =>
    setFIngredients(prev => prev.map((ing, i) => i === idx ? { ...ing, [field]: value } : ing))

  const save = async () => {
    if (!user || !fName.trim()) return
    setSaving(true)
    try {
      const validIngredients = fIngredients.filter(i => i.stock_item_id && i.quantity_used > 0)
      const payload = {
        name: fName.trim(),
        description: fDesc || undefined,
        default_selling_price: parseFloat(fPrice) || 0,
        ingredients: validIngredients,
      }

      let photoUrl = modal.editing?.photo_url ?? undefined
      if (fPhoto) {
        try {
          const id = modal.editing?.id ?? crypto.randomUUID()
          photoUrl = await uploadProductPhoto(fPhoto, id)
        } catch {
          // Storage bucket not configured — save without photo
          console.warn('Photo upload failed, saving without photo')
        }
      }

      if (modal.editing) {
        await updateProduct(modal.editing.id, { ...payload, photo_url: photoUrl })
      } else {
        await createProduct(user.id, { ...payload, photo_url: photoUrl })
      }
      setModal({ open: false })
      await load()
    } finally { setSaving(false) }
  }

  const deleteP = async (id: string) => {
    setSaving(true)
    try { await deleteProduct(id); setDeleteConfirm(null); await load() }
    finally { setSaving(false) }
  }

  const filtered = products.filter(p => p.name.toLowerCase().includes(search.toLowerCase()))

  return (
    <div className="animate-fade-in space-y-6">
      <PageHeader
        title="Products"
        subtitle="Your chocolate recipes & creations"
        action={
          <Button onClick={openAdd} className="gradient-brand border-0 text-white gap-2">
            <Plus size={16} /> Add Product
          </Button>
        }
      />

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 text-center">
          <p className="text-2xl font-bold font-display text-gray-900">{products.length}</p>
          <p className="text-gray-500 text-xs mt-0.5">Total Products</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 text-center">
          <p className="text-2xl font-bold font-display text-emerald-600">{products.filter(p => p.is_active).length}</p>
          <p className="text-gray-500 text-xs mt-0.5">Active</p>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
        <Input
          placeholder="Search products..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-10 h-11 rounded-xl border-gray-200 bg-white shadow-sm"
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<ShoppingBag />}
          title="No products yet"
          description="Create your first product recipe — like Choco Turffi or Baraka Chocolate. Set ingredients and pricing."
          action={<Button onClick={openAdd} className="gradient-brand border-0 text-white gap-2"><Plus size={16} /> Add First Product</Button>}
        />
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4">
          {filtered.map(p => {
            const isExpanded = !!expandedRecipes[p.id]
            return (
              <div
                key={p.id}
                className="bg-white rounded-2xl overflow-hidden border border-gray-200 shadow-sm hover:shadow-md transition-all flex flex-col"
              >
                {/* Clean unobstructed photo */}
                <div className="relative aspect-[4/3] bg-gradient-to-br from-purple-50 to-pink-50 flex items-center justify-center overflow-hidden">
                  {p.photo_url ? (
                    <img src={p.photo_url} alt={p.name} className="w-full h-full object-cover" />
                  ) : (
                    <img src="/logo.png" alt="" className="w-16 h-16 rounded-full object-cover opacity-80 shadow-sm" />
                  )}
                </div>

                {/* Card body */}
                <div className="p-3 sm:p-4 flex flex-col flex-1">
                  <h3 className="font-bold text-gray-900 text-sm sm:text-base leading-snug line-clamp-2">
                    {p.name}
                  </h3>
                  {p.description && (
                    <p className="hidden sm:block text-gray-500 text-xs mt-1 line-clamp-2">{p.description}</p>
                  )}

                  {/* Price */}
                  <div className="mt-1.5 flex items-baseline gap-1.5">
                    <span className="text-purple-700 font-bold text-base sm:text-lg">
                      <Currency amount={p.default_selling_price} />
                    </span>
                    <span className="text-gray-400 text-[11px]">sell price</span>
                  </div>

                  {/* Ingredients / Recipe: collapsible pill on mobile, clean list on desktop */}
                  {p.ingredients.length > 0 && (
                    <div className="mt-2.5">
                      <button
                        type="button"
                        onClick={() => toggleRecipe(p.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-purple-50 text-purple-700 hover:bg-purple-100 text-[11px] font-medium transition-colors sm:hidden"
                      >
                        <Package size={11} />
                        <span>{p.ingredients.length} items</span>
                        {isExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                      </button>

                      <div className={`${isExpanded ? 'block' : 'hidden'} sm:block mt-2 space-y-1.5`}>
                        <p className="hidden sm:block text-gray-400 text-[10px] font-semibold uppercase tracking-wider mb-1">
                          Recipe
                        </p>
                        {p.ingredients.map(ing => (
                          <div
                            key={ing.id}
                            className="flex items-start justify-between gap-2 text-[11px] sm:text-xs"
                          >
                            <span className="text-gray-600 flex items-start gap-1 min-w-0">
                              <Package size={10} className="text-gray-400 shrink-0 mt-0.5 hidden sm:block" />
                              <span className="truncate sm:whitespace-normal">{ing.stock_item?.name}</span>
                            </span>
                            <span className="text-gray-900 font-semibold whitespace-nowrap shrink-0">
                              {unitLabel(ing.unit, ing.quantity_used)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Footer CTA + Actions */}
                  <div className="mt-auto pt-3 space-y-2">
                    <Link to={`/orders/new?product=${p.id}`} className="block">
                      <Button
                        size="sm"
                        className="w-full h-9 rounded-xl gradient-brand border-0 text-white text-xs sm:text-sm font-semibold gap-1.5 shadow-sm"
                      >
                        <ShoppingBag size={13} /> Order
                      </Button>
                    </Link>

                    <div className="flex items-center justify-around pt-1.5 border-t border-gray-100">
                      <button
                        type="button"
                        onClick={() => openClone(p)}
                        title="Clone product"
                        aria-label="Clone product"
                        className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100 transition-colors"
                      >
                        <Copy size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        title="Edit product"
                        aria-label="Edit product"
                        className="p-1.5 rounded-lg text-gray-500 hover:text-purple-700 hover:bg-purple-50 transition-colors"
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm(p.id)}
                        title="Delete product"
                        aria-label="Delete product"
                        className="p-1.5 rounded-lg text-rose-500 hover:text-rose-700 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )
          })}

          {/* Add product card */}
          <button
            onClick={openAdd}
            className="bg-white/80 rounded-2xl border-2 border-dashed border-gray-300 hover:border-purple-400 hover:bg-purple-50/40 transition-colors flex flex-col items-center justify-center gap-2.5 p-6 text-gray-500 hover:text-purple-700 min-h-[220px]"
          >
            <span className="w-11 h-11 rounded-full bg-purple-50 text-purple-600 flex items-center justify-center">
              <Plus size={22} />
            </span>
            <p className="font-semibold text-sm text-center">Add New Product</p>
          </button>
        </div>
      )}

      {/* ── Add/Edit Modal ─────────────────────────── */}
      {modal.open && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/80 backdrop-blur-sm">
          <div className="modal-glass rounded-2xl w-full max-w-lg max-h-[85dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden animate-slide-up">
            <div className="px-4 sm:px-6 pt-4 sm:pt-6 pb-3 shrink-0 border-b border-border/50">
              <h2 className="text-lg font-bold font-display">
                {modal.editing ? 'Edit Product' : 'Add Product'}
              </h2>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
              {/* Photo */}
              <div>
                <Label className="text-muted-foreground text-sm">Product Photo (optional)</Label>
                <div className="mt-1 flex items-center gap-3">
                  <div
                    className="w-20 h-20 shrink-0 rounded-xl bg-secondary flex items-center justify-center cursor-pointer hover:bg-secondary/80 overflow-hidden border-2 border-dashed border-border"
                    onClick={() => photoInputRef.current?.click()}
                  >
                    {fPhotoPreview ? (
                      <img src={fPhotoPreview} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <Camera size={24} className="text-muted-foreground" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <Button variant="outline" size="sm" onClick={() => photoInputRef.current?.click()}>
                      {fPhotoPreview ? 'Change Photo' : 'Upload Photo'}
                    </Button>
                    <p className="text-muted-foreground text-xs mt-1">JPG, PNG up to 5MB</p>
                  </div>
                  <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhotoChange} className="hidden" />
                </div>
              </div>

              <div>
                <Label className="text-muted-foreground text-sm">Product Name *</Label>
                <Input value={fName} onChange={e => setFName(e.target.value)}
                  placeholder="e.g. Choco Turffi" className="mt-1 bg-secondary/50" />
              </div>

              <div>
                <Label className="text-muted-foreground text-sm">Description (optional)</Label>
                <Input value={fDesc} onChange={e => setFDesc(e.target.value)}
                  placeholder="Short description" className="mt-1 bg-secondary/50" />
              </div>

              <div>
                <Label className="text-muted-foreground text-sm">Default Selling Price (₹) *</Label>
                <Input type="number" value={fPrice} onChange={e => setFPrice(e.target.value)}
                  placeholder="e.g. 200" className="mt-1 bg-secondary/50" />
              </div>

              {/* Ingredients */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-muted-foreground text-sm">Ingredients / Recipe</Label>
                  <button type="button" onClick={addIngredient} className="text-primary text-xs font-medium hover:underline">+ Add</button>
                </div>
                <div className="space-y-2.5">
                  {fIngredients.map((ing, idx) => (
                    <div
                      key={idx}
                      className="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 sm:p-0 rounded-xl sm:rounded-none bg-secondary/20 sm:bg-transparent border border-border/60 sm:border-0"
                    >
                      <div className="flex items-center gap-2 sm:flex-1 sm:min-w-0">
                        <select
                          value={ing.stock_item_id}
                          onChange={e => updateIngredient(idx, 'stock_item_id', e.target.value)}
                          className="flex-1 min-w-0 w-full bg-secondary/50 border border-border rounded-lg px-2.5 py-2 sm:py-1.5 text-sm text-foreground focus:outline-none focus:border-primary"
                        >
                          <option value="">Select item</option>
                          {stockItems.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeIngredient(idx)}
                          aria-label="Remove ingredient"
                          className="sm:hidden shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 text-xl leading-none"
                        >
                          ×
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          type="number"
                          placeholder="Qty"
                          value={ing.quantity_used || ''}
                          onChange={e => updateIngredient(idx, 'quantity_used', parseFloat(e.target.value) || 0)}
                          className="flex-1 sm:flex-none sm:w-20 min-w-0 bg-secondary/50 text-sm h-9 sm:h-8"
                        />
                        <select
                          value={ing.unit}
                          onChange={e => updateIngredient(idx, 'unit', e.target.value)}
                          className="flex-1 sm:flex-none sm:w-24 min-w-0 bg-secondary/50 border border-border rounded-lg px-2.5 py-2 sm:py-1.5 text-sm text-foreground focus:outline-none focus:border-primary"
                        >
                          {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeIngredient(idx)}
                          aria-label="Remove ingredient"
                          className="hidden sm:flex shrink-0 w-7 h-7 rounded-lg items-center justify-center text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 text-lg leading-none"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 px-4 sm:px-6 py-3 sm:py-4 shrink-0 border-t border-white/10" style={{ background: 'var(--card)' }}>
              <Button variant="outline" onClick={() => setModal({ open: false })} className="flex-1">Cancel</Button>
              <Button onClick={save} disabled={saving || !fName.trim()} className="flex-1 gradient-brand border-0 text-white">
                {saving ? 'Saving...' : 'Save Product'}
              </Button>
            </div>
          </div>
          </div>
        </Portal>
      )}

      {/* Delete confirm */}
      {deleteConfirm && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="modal-glass rounded-2xl w-full max-w-sm p-6 text-center animate-slide-up">
            <div className="text-4xl mb-3">🗑️</div>
            <h3 className="text-lg font-bold mb-2">Delete Product?</h3>
            <p className="text-muted-foreground text-sm mb-6">This product will be removed from your list.</p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setDeleteConfirm(null)} className="flex-1">Cancel</Button>
              <Button onClick={() => deleteP(deleteConfirm)} disabled={saving} className="flex-1 bg-destructive text-white border-0">
                {saving ? 'Deleting...' : 'Delete'}
              </Button>
            </div>
          </div>
          </div>
        </Portal>
      )}
    </div>
  )
}


