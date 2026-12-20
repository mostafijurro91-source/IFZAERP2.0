import React, { useEffect, useMemo, useState } from 'react';
import { Company, User } from '../types';
import { supabase, mapToDbCompany } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { notifyPush } from '../lib/push';

// 🧾 SR অর্ডার: SR মাঠ থেকে দোকানের অর্ডার কাটে → অ্যাডমিন দেখে "মেমো বানান" চাপলে
// সেলস মেমো পাতায় দোকান আর পণ্য বসে যায়; মেমো সেভ হলে অর্ডার "সম্পন্ন" হয়।
// অর্ডার কাটলে স্টক বা বাকি বদলায় না — শুধু মেমো সেভ হলেই বদলায়।

interface Props {
  company: Company;
  user: User;
  onOpenMemo: (company: string) => void;
}

interface Line { id: string; name: string; qty: number; price: number }

const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');
const statusBn: Record<string, string> = { PENDING: 'অপেক্ষায়', COMPLETED: 'মেমো হয়েছে', CANCELLED: 'বাতিল', APPROVED: 'অনুমোদিত' };
const statusCls: Record<string, string> = { PENDING: 'bg-amber-100 text-amber-700', COMPLETED: 'bg-emerald-100 text-emerald-700', CANCELLED: 'bg-slate-100 text-slate-500', APPROVED: 'bg-cyan-100 text-cyan-700' };

const SrOrders: React.FC<Props> = ({ company, user, onOpenMemo }) => {
  const isAdmin = user.role === 'ADMIN';
  const dbCo = mapToDbCompany(company);
  const [orders, setOrders] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'PENDING' | 'ALL'>('PENDING');

  // নতুন অর্ডারের ফর্ম
  const [shopQ, setShopQ] = useState('');
  const [shop, setShop] = useState<any | null>(null);
  const [prodQ, setProdQ] = useState('');
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const loadOrders = async () => {
    let q = supabase.from('market_orders').select('*, customers(name, address, phone)').order('created_at', { ascending: false }).limit(100);
    if (isAdmin) q = q.eq('company', dbCo);
    else q = q.eq('staff_id', user.id);
    const { data } = await q;
    setOrders(data || []);
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      const [c, p] = await Promise.all([
        supabase.from('customers').select('id, name, address').order('name'),
        supabase.from('products').select('id, name, tp, stock').eq('company', dbCo).order('name'),
      ]);
      setCustomers(c.data || []);
      setProducts(p.data || []);
      await loadOrders();
      setLoading(false);
    })();
    const ch = supabase.channel(`sr-orders-${dbCo}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'market_orders' }, () => loadOrders())
      .subscribe();
    const t = setInterval(loadOrders, 60000); // রিয়েল টাইম চালু না থাকলেও প্রতি মিনিটে নতুন অর্ডার দেখায়
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [dbCo]);

  const shopHits = useMemo(() => {
    const q = shopQ.trim().toLowerCase();
    if (!q || shop) return [];
    return customers.filter(c => (c.name || '').toLowerCase().includes(q) || (c.address || '').toLowerCase().includes(q)).slice(0, 8);
  }, [shopQ, customers, shop]);

  const prodHits = useMemo(() => {
    const q = prodQ.trim().toLowerCase();
    if (!q) return [];
    return products.filter(p => (p.name || '').toLowerCase().includes(q)).slice(0, 10);
  }, [prodQ, products]);

  const addLine = (p: any) => {
    setLines(ls => ls.some(l => l.id === p.id) ? ls.map(l => l.id === p.id ? { ...l, qty: l.qty + 1 } : l)
      : [...ls, { id: p.id, name: p.name, qty: 1, price: parseAmount(p.tp) }]);
    setProdQ('');
  };
  const total = lines.reduce((s, l) => s + l.qty * l.price, 0);

  const submit = async () => {
    if (!shop) return alert('দোকান বেছে নিন');
    if (lines.length === 0 || lines.some(l => !(l.qty > 0))) return alert('অন্তত একটা পণ্য আর সঠিক সংখ্যা দিন');
    if (!confirm(`${shop.name}-এর অর্ডার (${lines.length}টা পণ্য, আনুমানিক ${tk(total)}) পাঠাবেন?`)) return;
    setSaving(true);
    const { data: newOrder, error } = await supabase.from('market_orders').insert([{
      customer_id: shop.id, company: dbCo, status: 'PENDING',
      items: lines.map(l => ({ id: l.id, name: l.name, qty: l.qty, price: l.price, action: 'SALE' })),
      total_amount: Math.round(total), staff_id: user.id, created_by: user.name,
      delivery_note: note.trim() || null,
    }]).select('id').single();
    setSaving(false);
    if (error) return alert('অর্ডার যায়নি: ' + error.message);
    if (newOrder?.id) notifyPush('order_new', newOrder.id);
    setShop(null); setShopQ(''); setLines([]); setNote('');
    alert('অর্ডার পাঠানো হয়েছে ✅ অ্যাডমিন মেমো বানালে এখানে "মেমো হয়েছে" দেখাবে।');
    loadOrders();
  };

  const makeMemo = (o: any) => {
    localStorage.setItem('ifza_pending_market_order', JSON.stringify({
      orderId: o.id, customerId: o.customer_id,
      items: (o.items || []).map((it: any) => ({ id: it.id, qty: Number(it.qty) || 0, action: it.action || 'SALE' })),
    }));
    onOpenMemo(o.company);
  };

  const cancel = async (o: any) => {
    if (!confirm(`${o.customers?.name || 'এই দোকানের'} অর্ডার বাতিল করবেন?`)) return;
    const { error } = await supabase.from('market_orders').update({ status: 'CANCELLED' }).eq('id', o.id).eq('status', 'PENDING');
    if (error) alert('বাতিল হয়নি: ' + error.message);
    else notifyPush('order_done', o.id);
    loadOrders();
  };

  const visible = filter === 'PENDING' ? orders.filter(o => o.status === 'PENDING') : orders;

  return (
    <div className="space-y-5 pb-24">
      {!isAdmin && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <h3 className="font-black text-slate-900">🧾 নতুন অর্ডার — {company}</h3>

          {shop ? (
            <div className="flex items-center justify-between bg-cyan-50 rounded-xl p-3">
              <div><p className="font-black text-sm">{shop.name}</p><p className="text-[11px] font-bold text-slate-500">{shop.address}</p></div>
              <button onClick={() => { setShop(null); setShopQ(''); }} className="text-[12px] font-black text-rose-600">বদলান</button>
            </div>
          ) : (
            <div>
              <input value={shopQ} onChange={e => setShopQ(e.target.value)} placeholder="দোকানের নাম বা ঠিকানা লিখুন…" className="w-full border border-slate-200 rounded-xl p-3 text-sm font-bold" />
              {shopHits.map(c => (
                <button key={c.id} onClick={() => { setShop(c); setShopQ(c.name); }} className="w-full text-left p-2 border-b border-slate-100 text-sm">
                  <span className="font-black">{c.name}</span> <span className="text-slate-400 text-[11px]">{c.address}</span>
                </button>
              ))}
            </div>
          )}

          <div>
            <input value={prodQ} onChange={e => setProdQ(e.target.value)} placeholder="পণ্যের নাম লিখুন…" className="w-full border border-slate-200 rounded-xl p-3 text-sm font-bold" />
            {prodHits.map(p => (
              <button key={p.id} onClick={() => addLine(p)} className="w-full text-left p-2 border-b border-slate-100 text-sm flex justify-between">
                <span className="font-bold">{p.name}</span><span className="text-[11px] text-slate-400">স্টক {p.stock}</span>
              </button>
            ))}
          </div>

          {lines.length > 0 && (
            <div className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
              {lines.map(l => (
                <div key={l.id} className="p-2 flex items-center gap-2">
                  <span className="flex-1 text-[13px] font-bold truncate">{l.name}</span>
                  <input type="number" inputMode="numeric" min={1} value={l.qty}
                    onChange={e => setLines(ls => ls.map(x => x.id === l.id ? { ...x, qty: Math.max(0, parseInt(e.target.value) || 0) } : x))}
                    className="w-16 border border-slate-200 rounded-lg p-1 text-center font-black" />
                  <button onClick={() => setLines(ls => ls.filter(x => x.id !== l.id))} className="text-rose-500 font-black px-2">✕</button>
                </div>
              ))}
              <p className="p-2 text-right text-[12px] font-black text-slate-600">আনুমানিক (TP দরে): {tk(total)}</p>
            </div>
          )}

          <input value={note} onChange={e => setNote(e.target.value)} placeholder="নোট (যেমন: কাল সকালে লাগবে)" className="w-full border border-slate-200 rounded-xl p-3 text-sm" />
          <button onClick={submit} disabled={saving} className="w-full bg-slate-900 text-white py-4 rounded-xl font-black disabled:opacity-60">
            {saving ? 'পাঠানো হচ্ছে…' : 'অর্ডার পাঠান'}
          </button>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <h3 className="font-black text-slate-900 text-sm">{isAdmin ? `SR-দের অর্ডার — ${company}` : 'আমার অর্ডার'}</h3>
          <div className="flex gap-1">
            {(['PENDING', 'ALL'] as const).map(f => (
              <button key={f} onClick={() => setFilter(f)} className={`text-[11px] font-black px-3 py-1 rounded-lg ${filter === f ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'}`}>
                {f === 'PENDING' ? 'অপেক্ষায়' : 'সব'}
              </button>
            ))}
          </div>
        </div>
        {loading ? <p className="p-4 text-sm font-bold text-slate-400">লোড হচ্ছে…</p> :
          visible.length === 0 ? <p className="p-4 text-sm font-bold text-slate-400">কোনো অর্ডার নেই।</p> : (
            <div className="divide-y divide-slate-100">
              {visible.map(o => (
                <div key={o.id} className="p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-black text-[13px] truncate">{o.customers?.name || 'দোকান'}</p>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full shrink-0 ${statusCls[o.status] || 'bg-slate-100'}`}>{statusBn[o.status] || o.status}</span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-400">
                    {o.created_by ? `${o.created_by} · ` : ''}{new Date(o.created_at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · আনুমানিক {tk(parseAmount(o.total_amount))}
                  </p>
                  <p className="text-[12px] font-bold text-slate-600">{(o.items || []).map((it: any) => `${it.name} × ${it.qty}`).join(', ')}</p>
                  {o.delivery_note && <p className="text-[11px] font-bold text-amber-700">নোট: {o.delivery_note}</p>}
                  {isAdmin && o.status === 'PENDING' && (
                    <div className="flex gap-2 pt-1">
                      <button onClick={() => makeMemo(o)} className="flex-1 bg-emerald-600 text-white py-2 rounded-lg text-[12px] font-black">📝 মেমো বানান</button>
                      <button onClick={() => cancel(o)} className="px-4 bg-slate-100 text-slate-600 py-2 rounded-lg text-[12px] font-black">বাতিল</button>
                    </div>
                  )}
                  {!isAdmin && o.status === 'PENDING' && (
                    <button onClick={() => cancel(o)} className="text-[11px] font-black text-rose-600">অর্ডার বাতিল</button>
                  )}
                </div>
              ))}
            </div>
          )}
      </div>
    </div>
  );
};

export default SrOrders;
