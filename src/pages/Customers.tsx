import { useState, useEffect, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, EmptyState, LoadingSpinner } from '@/components/shared/Layout'
import { Portal } from '@/components/shared/Portal'
import { Currency } from '@/components/shared/Badges'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { fetchCustomers, createCustomer, updateCustomer, deleteCustomer } from '@/services/customerService'
import { fetchOrders } from '@/services/orderService'
import type { CustomerWithStats, OrderWithDetails } from '@/lib/database.types'
import { Users, Plus, Pencil, Trash2, Phone, MapPin, ShoppingBag, TrendingUp, ChevronRight, Search } from 'lucide-react'
import { format } from 'date-fns'
import { StatusBadge } from '@/components/shared/Badges'

export default function CustomersPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [customers, setCustomers] = useState<CustomerWithStats[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerWithStats | null>(null)
  const [customerOrders, setCustomerOrders] = useState<OrderWithDetails[]>([])
  const [loadingOrders, setLoadingOrders] = useState(false)
  const [modal, setModal] = useState<{ open: boolean; editing?: CustomerWithStats }>({ open: false })
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Form
  const [fName, setFName] = useState('')
  const [fPhone, setFPhone] = useState('')
  const [fAddress, setFAddress] = useState('')
  const [fNotes, setFNotes] = useState('')

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try { setCustomers(await fetchCustomers(user.id)) }
    finally { setLoading(false) }
  }, [user])

  useEffect(() => { void load() }, [load])

  const viewCustomer = async (c: CustomerWithStats) => {
    setSelectedCustomer(c)
    setLoadingOrders(true)
    try { setCustomerOrders(await fetchOrders(user!.id, { customer_id: c.id })) }
    finally { setLoadingOrders(false) }
  }

  const openAdd = () => {
    setFName(''); setFPhone(''); setFAddress(''); setFNotes('')
    setModal({ open: true })
  }

  const openEdit = (c: CustomerWithStats) => {
    setFName(c.name); setFPhone(c.phone ?? ''); setFAddress(c.address ?? ''); setFNotes(c.notes ?? '')
    setModal({ open: true, editing: c })
  }

  const save = async () => {
    if (!user || !fName.trim()) return
    setSaving(true)
    try {
      const payload = { name: fName.trim(), phone: fPhone || undefined, address: fAddress || undefined, notes: fNotes || undefined }
      if (modal.editing) await updateCustomer(modal.editing.id, payload)
      else await createCustomer(user.id, payload)
      setModal({ open: false })
      await load()
    } finally { setSaving(false) }
  }

  const handleDelete = async (id: string) => {
    setSaving(true)
    try { await deleteCustomer(id); setDeleteConfirm(null); setSelectedCustomer(null); await load() }
    finally { setSaving(false) }
  }

  const filtered = customers.filter(c =>
    c.name.toLowerCase().includes(search.toLowerCase()) ||
    c.phone?.includes(search)
  ).sort((a, b) => b.total_spent - a.total_spent)

  // ── Customer Detail Panel ──────────────────────────
  if (selectedCustomer) {
    return (
      <div className="animate-fade-in space-y-5">
        <PageHeader
          title={selectedCustomer.name}
          subtitle="Customer details & order history"
          back={() => setSelectedCustomer(null)}
          action={
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => openEdit(selectedCustomer)}>
                <Pencil size={14} />
              </Button>
              <Button size="sm" onClick={() => navigate(`/orders/new?customer=${selectedCustomer.id}`)}
                className="gradient-brand border-0 text-white gap-2">
                <Plus size={14} /> New Order
              </Button>
            </div>
          }
        />

        {/* Customer info */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm space-y-2.5">
          {selectedCustomer.phone && (
            <div className="flex items-center gap-2.5 text-sm text-gray-700">
              <Phone size={15} className="text-purple-500 shrink-0" />
              <span className="font-medium">{selectedCustomer.phone}</span>
            </div>
          )}
          {selectedCustomer.address && (
            <div className="flex items-start gap-2.5 text-sm text-gray-700">
              <MapPin size={15} className="text-purple-500 shrink-0 mt-0.5" />
              <span>{selectedCustomer.address}</span>
            </div>
          )}
        </div>

        {/* Stats */}
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-sm text-center">
            <p className="text-xl font-bold font-display text-gray-900">{selectedCustomer.total_orders}</p>
            <p className="text-gray-500 text-xs mt-0.5">Orders</p>
          </div>
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-sm text-center">
            <p className="text-xl font-bold font-display text-emerald-600"><Currency amount={selectedCustomer.total_spent} /></p>
            <p className="text-gray-500 text-xs mt-0.5">Total Spent</p>
          </div>
          <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-gray-200 shadow-sm text-center">
            <p className="text-xl font-bold font-display text-gray-900">
              {selectedCustomer.last_order_date
                ? format(new Date(selectedCustomer.last_order_date), 'dd MMM')
                : '—'}
            </p>
            <p className="text-gray-500 text-xs mt-0.5">Last Order</p>
          </div>
        </div>

        {/* Orders */}
        <div>
          <h3 className="font-semibold text-foreground mb-3">Order History</h3>
          {loadingOrders ? (
            <div className="flex justify-center py-8"><LoadingSpinner /></div>
          ) : customerOrders.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground text-sm">No orders yet</div>
          ) : (
            <div className="space-y-2">
              {customerOrders.map(o => (
                <button
                  key={o.id}
                  onClick={() => navigate(`/orders/${o.id}`)}
                  className="w-full glass rounded-xl p-4 border border-border flex items-center gap-3 card-hover text-left"
                >
                  <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center text-white text-xs font-bold shrink-0">
                    #{o.order_number}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-foreground text-sm font-medium">{format(new Date(o.ordered_at), 'dd MMM yyyy')}</p>
                    <p className="text-muted-foreground text-xs">{o.items.length} items</p>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-foreground font-bold text-sm"><Currency amount={o.total_selling} /></p>
                    <StatusBadge status={o.status} className="mt-0.5" />
                  </div>
                  <ChevronRight size={14} className="text-muted-foreground" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── Customer List ──────────────────────────────────
  return (
    <div className="animate-fade-in space-y-5">
      <PageHeader
        title="Customers"
        subtitle={`${customers.length} customer${customers.length !== 1 ? 's' : ''} total`}
        action={
          <Button onClick={openAdd} className="gradient-brand border-0 text-white gap-2">
            <Plus size={16} /> Add Customer
          </Button>
        }
      />

      {/* Top stats */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 text-center">
          <p className="text-2xl font-bold font-display text-gray-900">{customers.length}</p>
          <p className="text-gray-500 text-xs mt-0.5">Total Customers</p>
        </div>
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 text-center">
          <p className="text-2xl font-bold font-display text-emerald-600">
            <Currency amount={customers.reduce((s, c) => s + c.total_spent, 0)} />
          </p>
          <p className="text-gray-500 text-xs mt-0.5">Total Revenue</p>
        </div>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
        <Input
          placeholder="Search by name or phone..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-10 h-11 rounded-xl border-gray-200 bg-white shadow-sm"
        />
      </div>

      {loading ? (
        <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Users />}
          title="No customers yet"
          description="Add your regular customers to track orders and spending."
          action={<Button onClick={openAdd} className="gradient-brand border-0 text-white gap-2"><Plus size={16} /> Add Customer</Button>}
        />
      ) : (
        <div className="space-y-3">
          {filtered.map(c => (
            <div
              key={c.id}
              className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 transition-all hover:shadow-md"
            >
              {/* Top row: Avatar, Name/Contact, Actions */}
              <div className="flex items-start gap-3">
                <button
                  onClick={() => viewCustomer(c)}
                  className="flex items-start gap-3 flex-1 min-w-0 text-left"
                >
                  <div className="w-11 h-11 rounded-xl gradient-brand flex items-center justify-center text-white font-bold text-base shrink-0 shadow-sm">
                    {c.name.charAt(0).toUpperCase()}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <p className="text-gray-900 font-semibold text-base leading-tight truncate">
                      {c.name}
                    </p>
                    {c.phone && (
                      <p className="text-gray-600 text-xs flex items-center gap-1.5 whitespace-nowrap">
                        <Phone size={12} className="text-gray-400 shrink-0" />
                        <span>{c.phone}</span>
                      </p>
                    )}
                    {c.address && (
                      <p className="text-gray-500 text-xs flex items-start gap-1.5">
                        <MapPin size={12} className="text-gray-400 shrink-0 mt-0.5" />
                        <span className="truncate">{c.address}</span>
                      </p>
                    )}
                  </div>
                </button>

                {/* Actions */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => openEdit(c)}
                    aria-label="Edit customer"
                    className="w-8 h-8 rounded-lg bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-600 hover:bg-gray-100 hover:text-gray-900 transition-colors"
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    onClick={() => setDeleteConfirm(c.id)}
                    aria-label="Delete customer"
                    className="w-8 h-8 rounded-lg bg-rose-50/70 border border-rose-200/70 flex items-center justify-center text-rose-500 hover:bg-rose-100 transition-colors"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>

              {/* Bottom row: Orders & Revenue */}
              <button
                onClick={() => viewCustomer(c)}
                className="w-full mt-3 pt-3 border-t border-gray-100 flex items-center justify-between text-left"
              >
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-purple-50 text-purple-700 text-xs font-medium">
                  <ShoppingBag size={12} />
                  {c.total_orders} {c.total_orders === 1 ? 'Order' : 'Orders'}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-emerald-600 font-bold text-base">
                    <Currency amount={c.total_spent} />
                  </span>
                  <ChevronRight size={15} className="text-gray-400" />
                </div>
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Add/Edit Modal */}
      {modal.open && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-end md:items-center justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))] bg-black/80 backdrop-blur-sm">
          <div className="modal-glass rounded-2xl w-full max-w-md p-6 animate-slide-up">
            <h2 className="text-lg font-bold font-display mb-5">{modal.editing ? 'Edit Customer' : 'Add Customer'}</h2>
            <div className="space-y-4">
              <div><Label className="text-muted-foreground text-sm">Name *</Label><Input value={fName} onChange={e => setFName(e.target.value)} placeholder="Customer name" className="mt-1 bg-secondary/50" /></div>
              <div><Label className="text-muted-foreground text-sm">Phone</Label><Input value={fPhone} onChange={e => setFPhone(e.target.value)} placeholder="Phone number" className="mt-1 bg-secondary/50" /></div>
              <div><Label className="text-muted-foreground text-sm">Address</Label><Input value={fAddress} onChange={e => setFAddress(e.target.value)} placeholder="Delivery address" className="mt-1 bg-secondary/50" /></div>
              <div><Label className="text-muted-foreground text-sm">Notes</Label><Input value={fNotes} onChange={e => setFNotes(e.target.value)} placeholder="Any notes..." className="mt-1 bg-secondary/50" /></div>
            </div>
            <div className="flex gap-3 mt-6">
              <Button variant="outline" onClick={() => setModal({ open: false })} className="flex-1">Cancel</Button>
              <Button onClick={save} disabled={saving || !fName.trim()} className="flex-1 gradient-brand border-0 text-white">{saving ? 'Saving...' : 'Save'}</Button>
            </div>
          </div>
          </div>
        </Portal>
      )}

      {/* Delete confirm */}
      {deleteConfirm && (
        <Portal>
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="modal-glass rounded-2xl w-full max-w-sm p-6 text-center animate-slide-up">
            <div className="text-4xl mb-3">🗑️</div>
            <h3 className="text-lg font-bold mb-2">Delete Customer?</h3>
            <p className="text-muted-foreground text-sm mb-6">Their orders will remain but won't be linked to a customer.</p>
            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setDeleteConfirm(null)} className="flex-1">Cancel</Button>
              <Button onClick={() => handleDelete(deleteConfirm)} disabled={saving} className="flex-1 bg-destructive text-white border-0">{saving ? 'Deleting...' : 'Delete'}</Button>
            </div>
          </div>
          </div>
        </Portal>
      )}
    </div>
  )
}


