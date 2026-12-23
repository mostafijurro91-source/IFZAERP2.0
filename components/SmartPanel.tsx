import React, { useEffect, useMemo, useState } from 'react';
import { isNonCashTx as isWaiverTx, recordWaiver } from '../lib/waiver';
import { Company, User } from '../types';
import { supabase, mapToDbCompany, bdMonth } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { sendSMS } from '../lib/sms';
import { withShopLink } from '../lib/shopLink';

// 🧠 স্মার্ট সহকারী: আজ কোন দোকানে টাকা তুলতে যাবেন, কোন রিপ্লেস পড়ে আছে, কোন মাল ফুরিয়ে আসছে।
// শুধু পড়ে হিসাব করে, ডেটাবেসে কিছু লেখে না (এসএমএস বোতাম চাপলে শুধু সেই এসএমএস যায়)।

interface Props {
  company: Company;
  user: User;
  onGo: (tab: string) => void;
}

type Grade = 'A' | 'B' | 'C';
interface DueRow {
  id: string; name: string; address: string; phone: string;
  due: number; lastPay: number | null; lastAny: number; days: number; grade: Grade;
}

const DAY = 86400000;
const tk = (n: number) => '৳' + Math.round(n).toLocaleString('en-IN');
const gradeOf = (daysSincePay: number): Grade => (daysSincePay <= 30 ? 'A' : daysSincePay <= 60 ? 'B' : 'C');
const gradeCls: Record<Grade, string> = {
  A: 'bg-emerald-100 text-emerald-700',
  B: 'bg-amber-100 text-amber-700',
  C: 'bg-rose-100 text-rose-700',
};

const SmartPanel: React.FC<Props> = ({ company, user, onGo }) => {
  const isAdmin = user.role === 'ADMIN';
  const dbCo = mapToDbCompany(company);
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<DueRow[]>([]);
  const [rp, setRp] = useState({ inHand: 0, old30: 0, shopSaid: 0 });
  const [stock, setStock] = useState<{ negative: any[]; low: any[]; slowCount: number; slowValue: number }>({ negative: [], low: [], slowCount: 0, slowValue: 0 });
  const [pendingColl, setPendingColl] = useState({ n: 0, amt: 0 });
  const [showAll, setShowAll] = useState(false);
  const [smsState, setSmsState] = useState<Record<string, 'sending' | 'sent' | 'error'>>({});
  // ৫০ টাকা পর্যন্ত ছোট বাকি — অ্যাডমিন চাইলে নিজে এক এক করে মকুব লিখতে পারেন (নিজে থেকে কিছু হয় না)
  const [small, setSmall] = useState<{ id: string; name: string; address: string; due: number }[]>([]);
  const [showSmall, setShowSmall] = useState(false);
  const [waiving, setWaiving] = useState<string | null>(null);
  // 📅 এ মাসের অফার % কোন কোম্পানিতে বসানো হয়নি (ট্রান্সটেকে না বসালেও ETP চলে, তাই বাদ)
  const [offerMissing, setOfferMissing] = useState<string[]>([]);
  useEffect(() => {
    if (!isAdmin) return;
    supabase.from('ifza_offers').select('company').eq('ym', bdMonth()).then(({ data, error }) => {
      if (error) return;
      const have = new Set((data || []).map((r: any) => r.company));
      setOfferMissing(['SQ Light', 'SQ Cables'].filter(c => !have.has(c)));
    });
  }, [isAdmin]);

  const load = async () => {
    setLoading(true);
    try {
      // সব লেনদেন (হালকা কলাম), ১০০০ করে
      let tx: any[] = [];
      for (let page = 0; ; page++) {
        const { data } = await supabase.from('transactions')
          .select('customer_id, amount, payment_type, created_at, meta')
          .eq('company', dbCo).range(page * 1000, page * 1000 + 999);
        tx = tx.concat(data || []);
        if (!data || data.length < 1000) break;
      }
      const since90 = new Date(Date.now() - 90 * DAY).toISOString();
      const [custRes, rpRes, prodRes, saleRes, collRes] = await Promise.all([
        supabase.from('customers').select('id, name, address, phone'),
        supabase.from('replacements').select('qty, status, created_at').eq('company', dbCo).in('status', ['PENDING', 'RECEIVED']),
        supabase.from('products').select('id, name, stock, tp, mrp').eq('company', dbCo),
        supabase.from('transactions').select('items, created_at').eq('company', dbCo).eq('payment_type', 'DUE').gte('created_at', since90),
        supabase.from('collection_requests').select('amount').eq('company', dbCo).eq('status', 'PENDING'),
      ]);

      // ১. বাকি আর শেষ কবে টাকা দিয়েছে
      const now = Date.now();
      const acc: Record<string, { due: number; lastPay: number | null; lastAny: number }> = {};
      tx.forEach(t => {
        const id = t.customer_id; if (!id) return;
        const a = acc[id] || (acc[id] = { due: 0, lastPay: null, lastAny: 0 });
        const amt = parseAmount(t.amount);
        const at = new Date(t.created_at).getTime();
        if (t.payment_type === 'COLLECTION') { a.due -= amt; if (!isWaiverTx(t) && (!a.lastPay || at > a.lastPay)) a.lastPay = at; }
        else a.due += amt;
        if (at > a.lastAny) a.lastAny = at;
      });
      const custMap: Record<string, any> = {};
      (custRes.data || []).forEach(c => { custMap[c.id] = c; });
      const list: DueRow[] = Object.entries(acc)
        .filter(([id, a]) => a.due >= 500 && custMap[id])
        .map(([id, a]) => {
          const ref = a.lastPay ?? a.lastAny;
          const days = Math.floor((now - ref) / DAY);
          const c = custMap[id];
          return { id, name: c.name, address: c.address || '', phone: c.phone || '', due: a.due, lastPay: a.lastPay, lastAny: a.lastAny, days, grade: gradeOf(days) };
        })
        // পুরোনো বাকি আগে; একই রকম পুরোনো হলে বড় বাকি আগে
        .sort((x, y) => (y.days >= 30 ? 1 : 0) - (x.days >= 30 ? 1 : 0) || y.days - x.days || y.due - x.due);
      setRows(list);
      setSmall(Object.entries(acc)
        .filter(([id, a]) => a.due >= 1 && a.due <= 50 && custMap[id])
        .map(([id, a]) => ({ id, name: custMap[id].name, address: custMap[id].address || '', due: Math.round(a.due * 100) / 100 }))
        .sort((x, y) => x.due - y.due));

      // ২. রিপ্লেস
      let inHand = 0, old30 = 0, shopSaid = 0;
      (rpRes.data || []).forEach(r => {
        const q = Number(r.qty) || 0;
        if (r.status === 'RECEIVED') {
          inHand += q;
          if (now - new Date(r.created_at).getTime() > 30 * DAY) old30 += q;
        } else shopSaid += q;
      });
      setRp({ inHand, old30, shopSaid });

      // ৩. স্টক: মাইনাস, ফুরিয়ে আসছে, ৯০ দিনে বিক্রি নেই
      const sold30: Record<string, number> = {};
      const sold90: Record<string, number> = {};
      const since30 = now - 30 * DAY;
      (saleRes.data || []).forEach(t => {
        const at = new Date(t.created_at).getTime();
        (t.items || []).forEach((it: any) => {
          if (!it?.id || (it.action && it.action !== 'SALE')) return;
          const q = Number(it.qty) || 0;
          sold90[it.id] = (sold90[it.id] || 0) + q;
          if (at >= since30) sold30[it.id] = (sold30[it.id] || 0) + q;
        });
      });
      const prods = prodRes.data || [];
      const negative = prods.filter(p => Number(p.stock) < 0).sort((a, b) => a.stock - b.stock);
      const low = prods
        .filter(p => Number(p.stock) >= 0 && (sold30[p.id] || 0) > 0)
        .map(p => ({ ...p, daysLeft: Math.floor(Number(p.stock) / ((sold30[p.id] || 0) / 30)) }))
        .filter(p => p.daysLeft < 10)
        .sort((a, b) => a.daysLeft - b.daysLeft);
      const slow = prods.filter(p => Number(p.stock) > 0 && !sold90[p.id]);
      const slowValue = slow.reduce((s, p) => s + Number(p.stock) * (Number(p.tp) || Number(p.mrp) || 0), 0);
      setStock({ negative, low, slowCount: slow.length, slowValue });

      const pc = collRes.data || [];
      setPendingColl({ n: pc.length, amt: pc.reduce((s, r) => s + parseAmount(r.amount), 0) });
    } catch (e) {
      console.error('SmartPanel', e);
    } finally { setLoading(false); }
  };

  useEffect(() => { load(); }, [dbCo]);

  // নতুন মেমো বা কালেকশন এলে নিজে থেকে আবার হিসাব
  useEffect(() => {
    const ch = supabase.channel(`smart-${dbCo}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'transactions' }, () => load())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_requests' }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [dbCo]);

  const totals = useMemo(() => {
    const old = rows.filter(r => r.days >= 60);
    return { oldCount: old.length, oldAmt: old.reduce((s, r) => s + r.due, 0) };
  }, [rows]);

  const reminderText = (r: DueRow) => `সম্মানিত গ্রাহক ${r.name}, ${company}-এর হিসাবে আপনার বাকি ${tk(r.due)}। সুবিধামতো সময়ে পরিশোধ করার অনুরোধ রইল। ধন্যবাদ, IFZA।`;

  // ৩০ দিনের বেশি টাকা না দেওয়া সব দোকানে একসাথে মনে করানো (একবার নিশ্চিত করলে একে একে যায়)
  const [bulk, setBulk] = useState<{ done: number; total: number; failed: number } | null>(null);
  const remindAllOld = async () => {
    const targets = rows.filter(r => r.days >= 30 && r.phone && smsState[r.id] !== 'sent');
    if (targets.length === 0) return alert('৩০ দিনের বেশি পুরোনো বাকির কোনো দোকানে নম্বর নেই, বা সবাইকে আগেই পাঠানো হয়েছে।');
    const sample = await withShopLink(reminderText(targets[0]), targets[0].id);
    if (!confirm(`${targets.length}টা দোকানে বাকির এসএমএস যাবে (প্রতিটায় নিজের বাকির অঙ্ক আর নিজের হিসাবের লিংক)। নমুনা:\n\n${sample}\n\nপাঠাবেন?`)) return;
    let done = 0, failed = 0;
    setBulk({ done, total: targets.length, failed });
    for (const r of targets) {
      setSmsState(st => ({ ...st, [r.id]: 'sending' }));
      const res = await sendSMS(r.phone, await withShopLink(reminderText(r), r.id), r.id);
      setSmsState(st => ({ ...st, [r.id]: res.success ? 'sent' : 'error' }));
      done++; if (!res.success) failed++;
      setBulk({ done, total: targets.length, failed });
    }
    alert(`${done - failed}টা এসএমএস গেছে${failed ? `, ${failed}টা যায়নি` : ''}।`);
    setBulk(null);
  };

  const waiveSmall = async (r: { id: string; name: string; due: number }) => {
    const v = prompt(`${r.name}-এর বাকি ${tk(r.due)}।\nকত টাকা মকুব লিখবেন? (আলাদা রেকর্ড থাকবে, কিছু মোছা হবে না)`, String(r.due));
    if (v === null) return;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0 || n > r.due) { alert('সঠিক অঙ্ক দিন (বাকির চেয়ে বেশি নয়)।'); return; }
    if (!confirm(`${r.name}: ৳${n} মকুব হিসেবে লেখা হবে। বাকি থেকে কমবে, লাভ-ক্ষতিতে "মকুব" খরচ হিসেবে দেখাবে। ঠিক আছে?`)) return;
    setWaiving(r.id);
    try {
      await recordWaiver({ customerId: r.id, company: dbCo, amount: n, note: 'পুরোনো ছোট বাকি', requestedBy: user.name });
      await load();
    } catch (e: any) { alert('মকুব লেখা যায়নি: ' + e.message); }
    finally { setWaiving(null); }
  };

  const remind = async (r: DueRow) => {
    if (!r.phone) return;
    const msg = await withShopLink(reminderText(r), r.id);   // শেষে দোকানের নিজের হিসাবের লিংক
    if (!confirm(`${r.name}-কে (${r.phone}) এই এসএমএস যাবে:\n\n${msg}\n\nপাঠাবেন?`)) return;
    setSmsState(s => ({ ...s, [r.id]: 'sending' }));
    const res = await sendSMS(r.phone, msg, r.id);
    setSmsState(s => ({ ...s, [r.id]: res.success ? 'sent' : 'error' }));
    if (!res.success) alert('এসএমএস যায়নি: ' + (res.error || ''));
  };

  if (loading && rows.length === 0) {
    return <div className="bg-white rounded-2xl border border-slate-200 p-5 mb-6 text-sm font-bold text-slate-400">🧠 স্মার্ট হিসাব তৈরি হচ্ছে…</div>;
  }

  const shown = showAll ? rows : rows.slice(0, 12);

  return (
    <div className="space-y-4 mb-6">
      {isAdmin && offerMissing.length > 0 && (
        <button onClick={() => onGo('monthly_offers')} className="w-full text-left bg-amber-50 border border-amber-300 rounded-2xl p-4 active:scale-95">
          <p className="text-sm font-black text-amber-800">📅 এ মাসের অফার % বসানো হয়নি: {offerMissing.join(', ')}</p>
          <p className="text-[11px] font-bold text-amber-700 mt-1">না বসালে আগের মাসের % (বা ETP) দিয়েই মেমোর দর বসবে। এখানে চাপুন, অথবা মেমোর পাতার ওপরের "এ মাসের % বসান" বোতাম চাপুন।</p>
        </button>
      )}
      {/* ছোট সতর্কবার্তার কার্ড */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-black text-slate-500">৬০ দিনের বেশি পুরোনো বাকি</p>
          <p className="text-xl font-black text-rose-600 mt-1">{tk(totals.oldAmt)}</p>
          <p className="text-[11px] font-bold text-slate-400">{totals.oldCount}টা দোকান</p>
        </div>
        {isAdmin && (
          <button onClick={() => onGo('replacements')} className="text-left bg-white rounded-2xl border border-slate-200 p-4 active:scale-95">
            <p className="text-[11px] font-black text-slate-500">রিপ্লেস হাতে আছে, কোম্পানিতে যায়নি</p>
            <p className="text-xl font-black text-amber-600 mt-1">{rp.inHand.toLocaleString()} পিস</p>
            <p className="text-[11px] font-bold text-slate-400">৩০ দিনের বেশি: {rp.old30.toLocaleString()} · দোকান বলেছে: {rp.shopSaid.toLocaleString()}</p>
          </button>
        )}
        {isAdmin && (
          <button onClick={() => onGo('stock_audit')} className="text-left bg-white rounded-2xl border border-slate-200 p-4 active:scale-95">
            <p className="text-[11px] font-black text-slate-500">স্টক মাইনাসে / শেষ হওয়ার পথে</p>
            <p className="text-xl font-black text-indigo-600 mt-1">{stock.negative.length} / {stock.low.length}টা পণ্য</p>
            <p className="text-[11px] font-bold text-slate-400">৯০ দিনে বিক্রি নেই: {stock.slowCount}টা ({tk(stock.slowValue)})</p>
          </button>
        )}
        <button onClick={() => onGo('collections')} className="text-left bg-white rounded-2xl border border-slate-200 p-4 active:scale-95">
          <p className="text-[11px] font-black text-slate-500">অনুমোদনের অপেক্ষায় কালেকশন</p>
          <p className="text-xl font-black text-emerald-600 mt-1">{tk(pendingColl.amt)}</p>
          <p className="text-[11px] font-bold text-slate-400">{pendingColl.n}টা জমা</p>
        </button>
      </div>

      {isAdmin && small.length > 0 && (
        <div className="bg-amber-50 rounded-2xl border border-amber-200 overflow-hidden">
          <button onClick={() => setShowSmall(v => !v)} className="w-full p-4 text-left flex items-center justify-between gap-2">
            <div>
              <p className="font-black text-amber-800 text-sm">🤝 ছোট বাকি (৫০ টাকা পর্যন্ত): {small.length}টা দোকান, মোট {tk(small.reduce((s, r) => s + r.due, 0))}</p>
              <p className="text-[11px] font-bold text-amber-600">অনেক সময় দোকান অল্প কম দিয়ে ধরে নেয় মকুব। চাইলে এক এক করে মকুব লিখুন, প্রতিটা আলাদা রেকর্ড থাকবে।</p>
            </div>
            <span className="text-amber-700 font-black shrink-0">{showSmall ? '▲' : '▼'}</span>
          </button>
          {showSmall && (
            <div className="divide-y divide-amber-100 bg-white">
              {small.map(r => (
                <div key={r.id} className="p-3 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="font-black text-[13px] text-slate-900 truncate">{r.name}</p>
                    {r.address && <p className="text-[11px] font-bold text-slate-400 truncate">{r.address}</p>}
                  </div>
                  <p className="font-black text-[13px] text-rose-600 shrink-0">{tk(r.due)}</p>
                  <button onClick={() => waiveSmall(r)} disabled={!!waiving} className="text-[11px] font-black px-2 py-1 rounded-lg bg-amber-100 text-amber-800 shrink-0 disabled:opacity-60">
                    {waiving === r.id ? '…' : '🤝 মকুব'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* আজকের আদায় তালিকা */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="p-4 border-b border-slate-100 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-black text-slate-900 text-sm">💰 আজ যেসব দোকানে টাকা তুলতে যাবেন — {company}</h3>
            <p className="text-[11px] font-bold text-slate-400">পুরোনো বাকি আগে। A = ৩০ দিনের মধ্যে টাকা দিয়েছে, B = ৩১-৬০ দিন, C = ৬০ দিনের বেশি।</p>
          </div>
          <div className="flex flex-col items-end gap-1 shrink-0">
            <button onClick={load} className="text-[11px] font-black text-cyan-700">↻ আবার হিসাব</button>
            {isAdmin && (
              <button onClick={remindAllOld} disabled={!!bulk} className="text-[11px] font-black px-2 py-1 rounded-lg bg-blue-600 text-white disabled:opacity-60">
                {bulk ? `পাঠানো হচ্ছে ${bulk.done}/${bulk.total}` : '📨 ৩০ দিনের পুরোনো সবাইকে মনে করান'}
              </button>
            )}
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="p-4 text-sm font-bold text-slate-400">এই কোম্পানিতে ৫০০ টাকার বেশি বাকি কারো নেই।</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {shown.map(r => (
              <div key={r.id} className="p-3 flex items-center gap-3">
                <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[12px] font-black shrink-0 ${gradeCls[r.grade]}`}>{r.grade}</span>
                <div className="flex-1 min-w-0">
                  <p className="font-black text-[13px] text-slate-900 truncate">{r.name}</p>
                  <p className="text-[11px] font-bold text-slate-400 truncate">
                    {r.address ? r.address + ' · ' : ''}{r.lastPay ? `শেষ টাকা ${r.days} দিন আগে` : `কোনো জমা নেই, শেষ মেমো ${r.days} দিন আগে`}
                  </p>
                </div>
                <p className="font-black text-[13px] text-rose-600 shrink-0">{tk(r.due)}</p>
                {r.phone && <a href={`tel:${r.phone}`} className="text-lg shrink-0" title="ফোন করুন">📞</a>}
                {isAdmin && r.phone && (
                  <button onClick={() => remind(r)} disabled={!!smsState[r.id] && smsState[r.id] !== 'error'}
                    className="text-[11px] font-black px-2 py-1 rounded-lg bg-blue-50 text-blue-700 shrink-0 disabled:opacity-60">
                    {smsState[r.id] === 'sending' ? '…' : smsState[r.id] === 'sent' ? '✅ গেছে' : '📨 মনে করান'}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        {rows.length > 12 && (
          <button onClick={() => setShowAll(v => !v)} className="w-full p-3 text-[12px] font-black text-cyan-700 border-t border-slate-100">
            {showAll ? 'কম দেখান' : `আরও ${rows.length - 12}টা দোকান দেখুন`}
          </button>
        )}
      </div>

      {/* স্টকের বিস্তারিত (শুধু অ্যাডমিন) */}
      {isAdmin && (stock.low.length > 0 || stock.negative.length > 0) && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 grid md:grid-cols-2 gap-4">
          <div>
            <h4 className="font-black text-[13px] text-slate-900 mb-2">⏳ শীঘ্র শেষ হবে (গত ৩০ দিনের বিক্রি ধরে)</h4>
            {stock.low.length === 0 ? <p className="text-[12px] font-bold text-slate-400">এমন কিছু নেই।</p> :
              stock.low.slice(0, 8).map(p => (
                <p key={p.id} className="text-[12px] font-bold text-slate-600 flex justify-between gap-2">
                  <span className="truncate">{p.name}</span><span className="shrink-0">স্টক {p.stock} · ~{p.daysLeft} দিন</span>
                </p>
              ))}
          </div>
          <div>
            <h4 className="font-black text-[13px] text-slate-900 mb-2">⚠️ স্টক মাইনাসে (গুদামে গুনে ঠিক করুন)</h4>
            {stock.negative.length === 0 ? <p className="text-[12px] font-bold text-slate-400">এমন কিছু নেই।</p> :
              stock.negative.slice(0, 8).map(p => (
                <p key={p.id} className="text-[12px] font-bold text-slate-600 flex justify-between gap-2">
                  <span className="truncate">{p.name}</span><span className="shrink-0 text-rose-600">{p.stock}</span>
                </p>
              ))}
            {stock.negative.length > 8 && <p className="text-[11px] font-bold text-slate-400 mt-1">…আরও {stock.negative.length - 8}টা, "স্টক মিলানো" পাতায় দেখুন</p>}
          </div>
        </div>
      )}
    </div>
  );
};

export default SmartPanel;
