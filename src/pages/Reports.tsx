import { useState, useEffect, useCallback, useMemo } from 'react'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader, LoadingSpinner } from '@/components/shared/Layout'
import { Currency } from '@/components/shared/Badges'
import { fetchMonthlyReport, fetchOrders } from '@/services/orderService'
import type { OrderWithDetails } from '@/lib/database.types'
import {
  format, startOfMonth, endOfMonth, subMonths, startOfDay, endOfDay, parseISO, isValid
} from 'date-fns'
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, LineChart, Line, Legend, PieChart, Pie, Cell
} from 'recharts'
import { TrendingUp, TrendingDown, ShoppingBag, DollarSign, Calendar, Wallet } from 'lucide-react'

const COLORS = ['#8b5cf6','#ec4899','#06b6d4','#10b981','#f59e0b','#ef4444']

type FilterMode = 'this_month' | 'last_month' | 'month' | 'custom' | 'all'

const CustomTooltip = ({ active, payload, label }: {
  active?: boolean
  payload?: Array<{ name: string; value: number; color: string }>
  label?: string
}) => {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white rounded-xl p-3 border border-gray-200 text-sm shadow-lg">
      <p className="text-gray-500 font-medium mb-1.5">{label}</p>
      {payload.map(p => (
        <div key={p.name} className="flex items-center justify-between gap-4">
          <span style={{ color: p.color }} className="font-medium">{p.name}</span>
          <span className="text-gray-900 font-semibold">₹{p.value.toFixed(0)}</span>
        </div>
      ))}
    </div>
  )
}

export default function ReportsPage() {
  const { user } = useAuth()
  const now = new Date()
  const [filterMode, setFilterMode] = useState<FilterMode>('this_month')
  const [selectedMonth, setSelectedMonth] = useState(format(now, 'yyyy-MM'))
  const [customFrom, setCustomFrom] = useState(format(startOfMonth(now), 'yyyy-MM-dd'))
  const [customTo, setCustomTo] = useState(format(now, 'yyyy-MM-dd'))
  const [period, setPeriod] = useState<'monthly' | 'quarterly'>('monthly')

  const chartYear = useMemo(() => {
    if (filterMode === 'last_month') return subMonths(now, 1).getFullYear()
    if (filterMode === 'month' && selectedMonth) {
      const y = parseInt(selectedMonth.split('-')[0], 10)
      if (!Number.isNaN(y)) return y
    }
    if (filterMode === 'custom' && customFrom) {
      const y = parseInt(customFrom.split('-')[0], 10)
      if (!Number.isNaN(y)) return y
    }
    return now.getFullYear()
  }, [filterMode, selectedMonth, customFrom])

  const [monthlyData, setMonthlyData] = useState<{
    month: number; name: string; revenue: number; cost: number; profit: number; count: number
  }[]>([])
  const [orders, setOrders] = useState<OrderWithDetails[]>([])
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!user) return
    setLoading(true)
    try {
      const [monthly, allOrders] = await Promise.all([
        fetchMonthlyReport(user.id, chartYear),
        fetchOrders(user.id),
      ])
      setMonthlyData(monthly)
      setOrders(allOrders)
    } finally { setLoading(false) }
  }, [user, chartYear])

  useEffect(() => { void load() }, [load])

  // Compute active date range
  const dateRange = useMemo((): { start: Date | null; end: Date | null; label: string } => {
    if (filterMode === 'all') {
      return { start: null, end: null, label: 'All Time' }
    }
    if (filterMode === 'this_month') {
      const s = startOfMonth(now)
      const e = endOfMonth(now)
      return { start: s, end: e, label: format(s, 'MMMM yyyy') }
    }
    if (filterMode === 'last_month') {
      const lm = subMonths(now, 1)
      const s = startOfMonth(lm)
      const e = endOfMonth(lm)
      return { start: s, end: e, label: format(s, 'MMMM yyyy') }
    }
    if (filterMode === 'month') {
      const parsed = parseISO(`${selectedMonth}-01`)
      if (isValid(parsed)) {
        return { start: startOfMonth(parsed), end: endOfMonth(parsed), label: format(parsed, 'MMMM yyyy') }
      }
      return { start: null, end: null, label: 'Selected Month' }
    }
    // custom
    const f = customFrom ? parseISO(customFrom) : null
    const t = customTo ? parseISO(customTo) : null
    const s = f && isValid(f) ? startOfDay(f) : null
    const e = t && isValid(t) ? endOfDay(t) : null
    const label = s && e
      ? `${format(s, 'dd MMM yyyy')} – ${format(e, 'dd MMM yyyy')}`
      : s
        ? `From ${format(s, 'dd MMM yyyy')}`
        : e
          ? `Until ${format(e, 'dd MMM yyyy')}`
          : 'Custom Range'
    return { start: s, end: e, label }
  }, [filterMode, selectedMonth, customFrom, customTo])

  // Filter orders by selected date range
  const filteredOrders = useMemo(() => {
    return orders.filter(o => {
      const d = new Date(o.ordered_at)
      if (dateRange.start && d < dateRange.start) return false
      if (dateRange.end && d > dateRange.end) return false
      return true
    })
  }, [orders, dateRange])

  // Quarterly aggregation
  const quarterlyData = [1, 2, 3, 4].map(q => {
    const months = monthlyData.filter(m => Math.ceil(m.month / 3) === q)
    return {
      name: `Q${q}`,
      revenue: months.reduce((s, m) => s + m.revenue, 0),
      cost: months.reduce((s, m) => s + m.cost, 0),
      profit: months.reduce((s, m) => s + m.profit, 0),
      count: months.reduce((s, m) => s + m.count, 0),
    }
  })

  const chartData = period === 'monthly' ? monthlyData.map(m => ({ ...m, name: m.name })) : quarterlyData

  // Top products (for selected range)
  const productTotals: Record<string, { name: string; revenue: number; count: number }> = {}
  for (const order of filteredOrders) {
    for (const item of order.items) {
      if (!productTotals[item.product_name]) {
        productTotals[item.product_name] = { name: item.product_name, revenue: 0, count: 0 }
      }
      productTotals[item.product_name].revenue += item.selling_price * item.quantity
      productTotals[item.product_name].count += item.quantity
    }
  }
  const topProducts = Object.values(productTotals).sort((a, b) => b.revenue - a.revenue).slice(0, 6)

  // Status breakdown (for selected range)
  const paidOrders      = filteredOrders.filter(o => o.status === 'paid')
  const pendingOrders   = filteredOrders.filter(o => o.status === 'pending')
  const deliveredOrders = filteredOrders.filter(o => o.status === 'delivered')

  // Payment method breakdown (for selected range)
  const cashOrders   = paidOrders.filter(o => o.payment_method === 'cash')
  const onlineOrders = paidOrders.filter(o => o.payment_method === 'online')
  const paymentPie = [
    { name: 'Cash', value: cashOrders.reduce((s, o) => s + o.total_selling, 0) },
    { name: 'Online', value: onlineOrders.reduce((s, o) => s + o.total_selling, 0) },
  ].filter(d => d.value > 0)

  // Totals for selected range
  const totalRevenue = filteredOrders.reduce((s, o) => s + o.total_selling, 0)
  const totalCost    = filteredOrders.reduce((s, o) => s + o.total_cost, 0)
  const totalProfit  = filteredOrders.reduce((s, o) => s + o.total_profit, 0)
  const profitMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0
  const isLoss       = totalProfit < 0

  if (loading) return (
    <div className="flex justify-center py-16"><LoadingSpinner size="lg" /></div>
  )

  return (
    <div className="animate-fade-in space-y-5">
      <PageHeader title="Profit & Loss" subtitle={`Showing: ${dateRange.label}`} />

      {/* Date Filter Card */}
      <div className="bg-white rounded-2xl p-4 border border-gray-200 shadow-sm space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-gray-500 uppercase tracking-wider">
          <Calendar size={14} className="text-purple-600" />
          Filter Period
        </div>

        <div className="flex flex-wrap gap-2">
          {([
            { id: 'this_month', label: 'This Month' },
            { id: 'last_month', label: 'Last Month' },
            { id: 'month', label: 'Pick Month' },
            { id: 'custom', label: 'Custom Dates' },
            { id: 'all', label: 'All Time' },
          ] as { id: FilterMode; label: string }[]).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setFilterMode(opt.id)}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-medium whitespace-nowrap transition-all ${
                filterMode === opt.id
                  ? 'gradient-brand text-white shadow-sm'
                  : 'bg-gray-50 border border-gray-200 text-gray-700 hover:bg-gray-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {filterMode === 'month' && (
          <div className="pt-1">
            <label className="block text-xs text-gray-500 mb-1">Select Month & Year</label>
            <input
              type="month"
              value={selectedMonth}
              onChange={e => setSelectedMonth(e.target.value)}
              className="w-full sm:w-auto h-10 px-3 rounded-xl border border-gray-200 bg-gray-50 text-sm text-gray-900 focus:outline-none focus:border-purple-500"
            />
          </div>
        )}

        {filterMode === 'custom' && (
          <div className="grid grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs text-gray-500 mb-1">From Date</label>
              <input
                type="date"
                value={customFrom}
                max={customTo || undefined}
                onChange={e => setCustomFrom(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-gray-200 bg-gray-50 text-xs sm:text-sm text-gray-900 focus:outline-none focus:border-purple-500"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-500 mb-1">To Date</label>
              <input
                type="date"
                value={customTo}
                min={customFrom || undefined}
                onChange={e => setCustomTo(e.target.value)}
                className="w-full h-10 px-2.5 rounded-xl border border-gray-200 bg-gray-50 text-xs sm:text-sm text-gray-900 focus:outline-none focus:border-purple-500"
              />
            </div>
          </div>
        )}
      </div>

      {/* Profit & Loss KPIs for selected period */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
          <div className="flex items-center gap-1.5 mb-1">
            <DollarSign size={14} className="text-purple-600" />
            <p className="text-gray-500 text-xs">Revenue</p>
          </div>
          <p className="text-xl font-bold font-display text-gray-900"><Currency amount={totalRevenue} /></p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
          <div className="flex items-center gap-1.5 mb-1">
            <Wallet size={14} className="text-amber-500" />
            <p className="text-gray-500 text-xs">Total Cost</p>
          </div>
          <p className="text-xl font-bold font-display text-gray-900"><Currency amount={totalCost} /></p>
        </div>

        <div className={`bg-white rounded-2xl border shadow-sm p-4 ${isLoss ? 'border-rose-200' : 'border-emerald-200'}`}>
          <div className="flex items-center gap-1.5 mb-1">
            {isLoss
              ? <TrendingDown size={14} className="text-rose-500" />
              : <TrendingUp size={14} className="text-emerald-600" />
            }
            <p className="text-gray-500 text-xs">{isLoss ? 'Net Loss' : 'Net Profit'}</p>
          </div>
          <p className={`text-xl font-bold font-display ${isLoss ? 'text-rose-600' : 'text-emerald-600'}`}>
            {totalProfit > 0 ? '+' : ''}<Currency amount={totalProfit} />
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4">
          <div className="flex items-center gap-1.5 mb-1">
            <ShoppingBag size={14} className="text-sky-500" />
            <p className="text-gray-500 text-xs">Orders</p>
          </div>
          <p className="text-xl font-bold font-display text-gray-900">{filteredOrders.length}</p>
          <p className={`text-[11px] font-medium mt-0.5 ${profitMargin >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
            {profitMargin.toFixed(1)}% margin
          </p>
        </div>
      </div>

      {/* Period toggle for year charts */}
      <div className="flex items-center justify-between flex-wrap gap-2">
        <p className="text-sm font-semibold text-gray-700">{chartYear} Breakdown</p>
        <div className="flex gap-2">
          {(['monthly', 'quarterly'] as const).map(p => (
            <button
              key={p}
              onClick={() => setPeriod(p)}
              className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-medium capitalize transition-all ${
                period === p
                  ? 'gradient-brand text-white shadow-sm'
                  : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-50'
              }`}
            >
              {p === 'monthly' ? '📅 Monthly' : '📊 Quarterly'}
            </button>
          ))}
        </div>
      </div>

      {/* Revenue & Profit Chart */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm">
        <h3 className="font-semibold text-gray-900 mb-4">Revenue vs Profit ({chartYear})</h3>
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={chartData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
            <XAxis dataKey="name" tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip content={<CustomTooltip />} />
            <Legend wrapperStyle={{ fontSize: '12px', color: '#6b7280' }} />
            <Bar dataKey="revenue" name="Revenue" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
            <Bar dataKey="profit"  name="Profit"  fill="#10b981" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Orders trend */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm">
        <h3 className="font-semibold text-gray-900 mb-4">Order Count Trend ({chartYear})</h3>
        <ResponsiveContainer width="100%" height={160}>
          <LineChart data={chartData} margin={{ top: 0, right: 0, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,0.06)" />
            <XAxis dataKey="name" tick={{ fill: '#6b7280', fontSize: 11 }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fill: '#6b7280', fontSize: 10 }} axisLine={false} tickLine={false} />
            <Tooltip contentStyle={{ background: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 12, fontSize: 12 }} />
            <Line type="monotone" dataKey="count" name="Orders" stroke="#ec4899" strokeWidth={2} dot={{ fill: '#ec4899', r: 3 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Top Products + Payment Split */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Top Products */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm">
          <h3 className="font-semibold text-gray-900 mb-4">Top Products</h3>
          {topProducts.length === 0 ? (
            <p className="text-gray-400 text-sm text-center py-4">No orders in this period</p>
          ) : (
            <div className="space-y-3">
              {topProducts.map((p, i) => (
                <div key={p.name} className="flex items-center gap-3">
                  <div
                    className="w-6 h-6 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0"
                    style={{ background: COLORS[i % COLORS.length] }}
                  >
                    {i + 1}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-gray-900 text-sm truncate">{p.name}</p>
                      <span className="text-emerald-600 text-sm font-semibold shrink-0"><Currency amount={p.revenue} /></span>
                    </div>
                    <div className="mt-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${(p.revenue / (topProducts[0]?.revenue || 1)) * 100}%`,
                          background: COLORS[i % COLORS.length],
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Payment Split */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-200 shadow-sm">
          <h3 className="font-semibold text-gray-900 mb-4">Payment Method Split</h3>
          {paymentPie.length === 0 ? (
            <p className="text-gray-400 text-sm text-center py-4">No paid orders in this period</p>
          ) : (
            <div className="flex items-center gap-4">
              <ResponsiveContainer width="50%" height={140}>
                <PieChart>
                  <Pie data={paymentPie} cx="50%" cy="50%" innerRadius={35} outerRadius={60} dataKey="value" paddingAngle={3}>
                    {paymentPie.map((_, i) => (
                      <Cell key={i} fill={i === 0 ? '#8b5cf6' : '#ec4899'} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="space-y-3">
                {paymentPie.map((p, i) => (
                  <div key={p.name}>
                    <div className="flex items-center gap-2 text-sm">
                      <div className="w-3 h-3 rounded-full" style={{ background: i === 0 ? '#8b5cf6' : '#ec4899' }} />
                      <span className="text-gray-500">{p.name}</span>
                    </div>
                    <p className="text-gray-900 font-semibold ml-5"><Currency amount={p.value} /></p>
                    <p className="text-gray-400 text-xs ml-5">
                      {totalRevenue > 0 ? ((p.value / totalRevenue) * 100).toFixed(0) : 0}% of revenue
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Order status breakdown */}
          <div className="mt-4 grid grid-cols-3 gap-2 pt-4 border-t border-gray-100">
            {[
              { label: 'Pending', count: pendingOrders.length, color: 'text-amber-500' },
              { label: 'Delivered', count: deliveredOrders.length, color: 'text-sky-500' },
              { label: 'Paid', count: paidOrders.length, color: 'text-emerald-600' },
            ].map(s => (
              <div key={s.label} className="text-center">
                <p className={`text-lg font-bold font-display ${s.color}`}>{s.count}</p>
                <p className="text-gray-500 text-xs">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}


