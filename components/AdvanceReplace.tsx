import React, { useEffect, useMemo, useState } from 'react';
import { CompanyRecord, User } from '../types';
import { supabase, db } from '../lib/supabase';

// ⏳ অগ্রিম রিপ্লেস: দোকান আগে খারাপ মাল দিয়েছে, পরের মেমোতে ভালো মাল দিতে হবে।
// ওই দোকানের মেমোতে একই মাল "রিপ্লেস" লাইন হলে ডেটাবেস নিজেই লাইনটা মিটিয়ে দেয়।
interface Props { company: string; user: User; companies: CompanyRecord[]; }

const fmtDate = (s: string) => {
  try { return new Date(s).toLocaleDateString('bn-BD', { day: 'numeric', month: 'short' }); } catch { return ''; }
};
const daysAgo = (s: string) => Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 86400000));

const AdvanceReplace: React.FC<Props> = ({ company, user, companies }) => {
  const isAdmin = user.role === 'ADMIN';
  const [rows, setRows] = useState<any[]>([]);
  const [logs, setLogs] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [co, setCo] = useState<string>(company || '');
  const [custSearch, setCustSearch] = useState('');
  const [cust, setCust] = useState<any>(null);
  const [prodSearch, setProdSearch] = useState('');
  const [prod, setProd] = useState<any>(null);
  const [qty, setQty] = useState<string>('1');
  const [note, setNote] = useState('');
  const [showDone, setShowDone] = useState(false);

  const coList = useMemo(() => {
    const names = companies.filter(c => c.is_active !== false).map(c => c.name);
    return names.length ? names : ['SQ Light', 'Transtec', 'SQ Cables'];
  }, [companies]);

  const load = async () => {
    setLoading(true);
    try {
      const [a, l, c] = await Promise.all([
        supabase.from('ifza_advance_rp').select('*, customers(name, address)').order('created_at', { ascending: false }).limit(400),
        supabase.from('ifza_advance_rp_log').select('*').order('at', { ascending: false }).limit(600),
        db.getCustomers()
      ]);
      setRows(a.data || []);
      setLogs(l.data || []);
      setCustomers(c || []);
    } finally { setLoading(false); }
  };

  useEffect(() => {
    load();
    const ch = supabase.channel('advance-rp')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'ifza_advance_rp' }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);

  useEffect(() => {
    setProd(null);
    if (!co) { setProducts([]); return; }
    supabase.from('products').select('id, name, company, stock').eq('company', co).order('name').then(r => setProducts(r.data || []));
  }, [co]);

  const custHits = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    if (!q) return [];
    return customers.filter(c => `${c.name} ${c.address || ''} ${c.phone || ''}`.toLowerCase().includes(q)).slice(0, 8);
  }, [custSearch, customers]);

  const prodHits = useMemo(() => {
    const q = prodSearch.trim().toLowerCase();
    if (!q) return [];
    return products.filter(p => String(p.name || '').toLowerCase().includes(q)).slice(0, 10);
  }, [prodSearch, products]);

  const open = rows.filter(r => r.status === 'OPEN');
  const closed = rows.filter(r => r.status !== 'OPEN').slice(0, 60);

  // খোলা অগ্রিম দোকান ধরে ভাগ
  const byShop = useMemo(() => {
    const m: Record<string, { name: string; address: string; items: any[] }> = {};
    open.forEach(r => {
      const k = r.customer_id;
      if (!m[k]) m[k] = { name: r.customers?.name || 'দোকান', address: r.customers?.address || '', items: [] };
      m[k].items.push(r);
    });
    return Object.values(m).sort((a, b) => a.name.localeCompare(b.name));
  }, [rows]);

  const save = async () => {
    if (saving) return;
    const n = Math.floor(Number(qty));
    if (!cust) return alert('দোকান বাছাই করুন');
    if (!prod) return alert('মাল বাছাই করুন');
    if (!(n > 0)) return alert('কয়টা, লিখুন');
    setSaving(true);
    const { error } = await supabase.rpc('ifza_adv_new', { p_customer: cust.id, p_company: co, p_product: prod.id, p_qty: n, p_note: note || null, p_by: user.name });
    setSaving(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    alert(`লেখা হলো: ${cust.name} কে ${prod.name} × ${n} ভালো মাল দিতে হবে।\nওই দোকানের মেমোতে এই মাল "রিপ্লেস" করলে নিজে থেকে মিটে যাবে।`);
    setProd(null); setProdSearch(''); setQty('1'); setNote('');
    load();
  };

  const giveByHand = async (r: any) => {
    const left = r.qty - r.given_qty;
    const v = window.prompt(`${r.customers?.name || ''}: ${r.product_name}\nমেমো ছাড়া হাতে কয়টা ভালো মাল দিয়েছেন? (স্টক থেকে কমবে)`, String(left));
    if (v === null) return;
    const n = Math.floor(Number(v));
    if (!(n > 0) || n > left) return alert(`১ থেকে ${left}-এর মধ্যে লিখুন`);
    const { error } = await supabase.rpc('ifza_adv_give', { p_id: r.id, p_qty: n, p_note: 'হাতে দেওয়া', p_by: user.name });
    if (error) return alert('হয়নি: ' + error.message);
    load();
  };

  const cancel = async (r: any) => {
    const why = window.prompt(`${r.customers?.name || ''}: ${r.product_name} × ${r.qty}\nভুল এন্ট্রি বাতিল করবেন? কেন, লিখুন (রেকর্ড থেকে যাবে):`, 'ভুল এন্ট্রি');
    if (why === null) return;
    const { error } = await supabase.rpc('ifza_adv_cancel', { p_id: r.id, p_note: why, p_by: user.name });
    if (error) return alert('হয়নি: ' + error.message);
    load();
  };

  const howDone = (r: any) => {
    if (r.status === 'CANCELLED') return `বাতিল${r.cancel_note ? ': ' + r.cancel_note : ''}`;
    const ls = logs.filter(l => l.adv_id === r.id && !l.reversed && (l.kind === 'MEMO' || l.kind === 'MANUAL'));
    if (!ls.length) return 'দেওয়া হয়েছে';
    return ls.map(l => l.kind === 'MEMO' ? `মেমোতে ${l.qty}টা` : `হাতে ${l.qty}টা`).join(', ');
  };

  return (
    <div className="space-y-5 pb-24 max-w-3xl">
      <div className="bg-gradient-to-r from-amber-500 to-orange-500 text-white p-5 rounded-[2rem] shadow">
        <h3 className="text-base font-black">⏳ অগ্রিম রিপ্লেস</h3>
        <p className="text-[11px] font-bold opacity-90 mt-1">দোকান আগে খারাপ মাল দিয়েছে, পরে ভালো মাল দিতে হবে। ওই দোকানের মেমোতে একই মাল "রিপ্লেস" করলে লাইনটা নিজে থেকেই এখান থেকে মিটে যায়।</p>
      </div>

      {/* নতুন এন্ট্রি */}
      <div className="bg-white p-5 rounded-[2rem] border shadow-sm space-y-3">
        <h4 className="text-sm font-black text-slate-800">নতুন অগ্রিম লিখুন</h4>
        <div className="flex gap-2 flex-wrap">
          {coList.map(n => (
            <button key={n} onClick={() => setCo(n)} className={`px-3 py-2 rounded-xl text-xs font-black border ${co === n ? 'bg-amber-500 text-white border-amber-500' : 'bg-slate-50 text-slate-600'}`}>{n}</button>
          ))}
        </div>

        {cust ? (
          <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-2xl p-3">
            <span className="text-xs font-black text-amber-800">🏪 {cust.name}{cust.address ? ` — ${cust.address}` : ''}</span>
            <button onClick={() => { setCust(null); setCustSearch(''); }} className="text-xs font-black text-slate-400">বদলান</button>
          </div>
        ) : (
          <div>
            <input value={custSearch} onChange={e => setCustSearch(e.target.value)} placeholder="দোকানের নাম লিখে খুঁজুন..." className="w-full p-3 bg-slate-50 border rounded-2xl text-xs font-bold" />
            {custHits.length > 0 && (
              <div className="border rounded-2xl mt-1 overflow-hidden">
                {custHits.map(c => <div key={c.id} onClick={() => { setCust(c); setCustSearch(''); }} className="p-3 border-b last:border-0 text-xs font-bold hover:bg-amber-50 cursor-pointer">{c.name} <span className="text-slate-400">{c.address || ''}</span></div>)}
              </div>
            )}
          </div>
        )}

        {prod ? (
          <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-2xl p-3">
            <span className="text-xs font-black text-amber-800">📦 {prod.name}</span>
            <button onClick={() => { setProd(null); setProdSearch(''); }} className="text-xs font-black text-slate-400">বদলান</button>
          </div>
        ) : (
          <div>
            <input value={prodSearch} onChange={e => setProdSearch(e.target.value)} placeholder={co ? 'মালের নাম লিখে খুঁজুন (যেমন 10W)...' : 'আগে কোম্পানি বাছাই করুন'} disabled={!co} className="w-full p-3 bg-slate-50 border rounded-2xl text-xs font-bold" />
            {prodHits.length > 0 && (
              <div className="border rounded-2xl mt-1 overflow-hidden">
                {prodHits.map(p => <div key={p.id} onClick={() => { setProd(p); setProdSearch(''); }} className="p-3 border-b last:border-0 text-xs font-bold hover:bg-amber-50 cursor-pointer">{p.name}</div>)}
              </div>
            )}
          </div>
        )}

        <div className="flex gap-2">
          <div className="w-24">
            <label className="text-[10px] font-black text-slate-400">কয়টা</label>
            <input type="number" min={1} value={qty} onChange={e => setQty(e.target.value)} className="w-full p-3 bg-slate-50 border rounded-2xl text-sm font-black text-center" />
          </div>
          <div className="flex-1">
            <label className="text-[10px] font-black text-slate-400">নোট (ইচ্ছা হলে)</label>
            <input value={note} onChange={e => setNote(e.target.value)} placeholder="যেমন: কে আনলো" className="w-full p-3 bg-slate-50 border rounded-2xl text-xs font-bold" />
          </div>
        </div>
        <button onClick={save} disabled={saving} className="w-full py-3 rounded-2xl bg-amber-500 text-white font-black text-sm disabled:opacity-50">{saving ? 'সেভ হচ্ছে...' : 'সেভ করুন'}</button>
        <p className="text-[10px] font-bold text-slate-400">খারাপ মালটা রিপ্লেসের "হাতে পেয়েছি" তালিকায়ও উঠে যায়, তাই আলাদা করে রিপ্লেস লিখতে হবে না।</p>
      </div>

      {/* খোলা তালিকা */}
      <div className="bg-white p-5 rounded-[2rem] border shadow-sm">
        <h4 className="text-sm font-black text-slate-800 mb-3">ভালো মাল দেওয়া বাকি ({open.reduce((s, r) => s + (r.qty - r.given_qty), 0)} পিস, {byShop.length}টা দোকান)</h4>
        {loading && <p className="text-xs text-slate-400">লোড হচ্ছে...</p>}
        {!loading && byShop.length === 0 && <p className="text-xs font-bold text-slate-400">কোনো দোকানের অগ্রিম বাকি নেই।</p>}
        <div className="space-y-3">
          {byShop.map(s => (
            <div key={s.name + s.address} className="border border-amber-200 rounded-2xl p-3 bg-amber-50/40">
              <p className="text-xs font-black text-slate-800">🏪 {s.name} <span className="text-slate-400 font-bold">{s.address}</span></p>
              <div className="mt-2 space-y-2">
                {s.items.map(r => {
                  const d = daysAgo(r.created_at);
                  return (
                    <div key={r.id} className="flex items-center justify-between gap-2 bg-white rounded-xl p-2 border">
                      <div className="min-w-0">
                        <p className="text-[11px] font-black text-slate-800 truncate">{r.product_name} × {r.qty - r.given_qty}{r.given_qty > 0 ? ` (মোট ${r.qty}, ${r.given_qty} দেওয়া)` : ''}</p>
                        <p className={`text-[10px] font-bold ${d >= 7 ? 'text-red-500' : 'text-slate-400'}`}>{r.company} · {fmtDate(r.created_at)} · {d === 0 ? 'আজ' : `${d} দিন আগে`}{r.note ? ` · ${r.note}` : ''}</p>
                      </div>
                      {isAdmin && (
                        <div className="flex gap-1 shrink-0">
                          <button onClick={() => giveByHand(r)} className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[10px] font-black">হাতে দিয়েছি</button>
                          <button onClick={() => cancel(r)} className="px-2 py-1 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-black">বাতিল</button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* মিটে যাওয়া */}
      <div className="bg-white p-5 rounded-[2rem] border shadow-sm">
        <button onClick={() => setShowDone(!showDone)} className="text-xs font-black text-slate-500">{showDone ? '▲' : '▼'} মিটে যাওয়া অগ্রিম ({closed.length})</button>
        {showDone && (
          <div className="mt-3 space-y-1">
            {closed.map(r => (
              <div key={r.id} className="text-[11px] border-b py-1.5">
                <b>{r.customers?.name || ''}</b>: {r.product_name} × {r.qty}
                <span className="text-slate-400"> · লেখা {fmtDate(r.created_at)}{r.done_at ? `, মিটেছে ${fmtDate(r.done_at)}` : ''} · {howDone(r)}</span>
              </div>
            ))}
            {closed.length === 0 && <p className="text-xs text-slate-400">এখনো কিছু নেই।</p>}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdvanceReplace;
