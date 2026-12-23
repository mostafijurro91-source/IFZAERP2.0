import React, { useEffect, useMemo, useState } from 'react';
import { getWaiverMax, setWaiverMax as saveWaiverMax } from '../lib/waiver';
import { Company, User } from '../types';
import { supabase, mapToDbCompany, bdToday } from '../lib/supabase';

// 🚚🎁 খরচ: ভ্যান/ডেলিভারি ভাড়া, গিফট (দোকানভিত্তিক), অন্যান্য।
// স্টাফ আদায়ের টাকা থেকে খরচ করে বাকিটা জমা দেয় — তাই অফিসে কত নগদ আসার কথা = আদায় − খরচ।
const KIND: Record<string, string> = { VAN: 'ভ্যান / ডেলিভারি ভাড়া', GIFT: 'গিফট', OTHER: 'অন্যান্য খরচ', WAIVER: 'মকুব / ছাড়' };
const tk = (n: number) => '৳' + Math.round(Number(n) || 0).toLocaleString('bn-BD');
const cleanName = (s: string) => String(s || '').replace(/\[DH-MEMO-[^\]]+\]/g, '').replace('[BOOKING]', '').trim();

const ExpensePanel: React.FC<{ user: User; company: Company }> = ({ user, company }) => {
  const isAdmin = user.role === 'ADMIN';
  const [kind, setKind] = useState<'VAN' | 'GIFT' | 'OTHER'>('VAN');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [custQ, setCustQ] = useState('');
  const [cust, setCust] = useState<any>(null);
  const [customers, setCustomers] = useState<any[]>([]);
  const [rows, setRows] = useState<any[]>([]);
  const [pendingColl, setPendingColl] = useState<any[]>([]);
  const [saving, setSaving] = useState(false);
  const [wMax, setWMax] = useState<number>(20);
  const [wMaxInput, setWMaxInput] = useState<string>('');
  useEffect(() => { getWaiverMax(true).then(n => { setWMax(n); setWMaxInput(String(n)); }); }, []);
  const saveMax = async () => {
    const n = Number(wMaxInput);
    if (!Number.isFinite(n) || n < 0 || n > 1000) return alert('০ থেকে ১০০০-এর মধ্যে একটা অঙ্ক দিন');
    try { await saveWaiverMax(n); setWMax(n); alert(`এখন থেকে SR/ডেলিভারি এক বারে সর্বোচ্চ ৳${n} কম লিখতে পারবেন ✅`); }
    catch (e: any) { alert('সেভ হয়নি: ' + e.message); }
  };
  const monthStart = bdToday().slice(0, 8) + '01';

  const load = async () => {
    const [{ data: ex, error }, { data: pc }] = await Promise.all([
      supabase.from('ifza_expenses').select('*, customers(name, address)').or(`status.eq.PENDING,exp_date.gte.${monthStart}`).order('created_at', { ascending: false }).limit(500),
      supabase.from('collection_requests').select('amount, submitted_by, company, created_at').eq('status', 'PENDING')
    ]);
    if (error) console.error(error);
    let list = ex || [];
    if (!isAdmin) list = list.filter((r: any) => r.submitted_by === user.name);
    setRows(list); setPendingColl(pc || []);
  };
  useEffect(() => { load(); supabase.from('customers').select('id, name, address').order('name').then(({ data }) => setCustomers(data || [])); }, [company]);

  const submit = async () => {
    const amt = Number(amount);
    if (!(amt > 0)) return alert('টাকার পরিমাণ লিখুন');
    if (kind === 'GIFT' && !cust) return alert('কোন দোকানকে গিফট দেওয়া হলো, বেছে নিন');
    setSaving(true);
    const { error } = await supabase.from('ifza_expenses').insert([{
      kind, amount: amt, note: note.trim() || null, customer_id: kind === 'GIFT' ? cust.id : null,
      company: mapToDbCompany(company), submitted_by: user.name,
      status: isAdmin ? 'APPROVED' : 'PENDING', approved_by: isAdmin ? user.name : null, approved_at: isAdmin ? new Date().toISOString() : null
    }]);
    setSaving(false);
    if (error) return alert('ত্রুটি: ' + error.message);
    setAmount(''); setNote(''); setCust(null); setCustQ('');
    alert(isAdmin ? 'খরচ যোগ হয়েছে ✅' : 'খরচ জমা হয়েছে — অ্যাডমিন অনুমোদন করবেন ✅');
    load();
  };
  const decide = async (r: any, status: 'APPROVED' | 'REJECTED') => {
    const { error } = await supabase.from('ifza_expenses').update({ status, approved_by: user.name, approved_at: new Date().toISOString() }).eq('id', r.id);
    if (error) return alert(error.message);
    load();
  };

  const pending = rows.filter(r => r.status === 'PENDING');
  const month = rows.filter(r => r.status === 'APPROVED' && r.exp_date >= monthStart);
  const today = month.filter(r => r.exp_date === bdToday());
  const byKind = (list: any[]) => ['VAN', 'GIFT', 'OTHER'].map(k => [k, list.filter(r => r.kind === k).reduce((s, r) => s + Number(r.amount), 0)] as [string, number]);
  const giftByShop = useMemo(() => {
    const m: Record<string, number> = {};
    month.filter(r => r.kind === 'GIFT').forEach(r => { const n = r.customers?.name || '—'; m[n] = (m[n] || 0) + Number(r.amount); });
    return Object.entries(m).sort((a, b) => b[1] - a[1]);
  }, [rows]);
  // স্টাফভিত্তিক: অনুমোদনের অপেক্ষায় থাকা আদায় − খরচ = অফিসে নগদ আসার কথা
  const staffNet = useMemo(() => {
    const m: Record<string, { coll: number; exp: number; from?: string }> = {};
    const bdDate = (iso: string) => new Date(new Date(iso).getTime() + 6 * 3600 * 1000).toISOString().slice(0, 10);
    pendingColl.forEach((c: any) => {
      const n = cleanName(c.submitted_by); const r = (m[n] = m[n] || { coll: 0, exp: 0 });
      r.coll += Number(c.amount || 0);
      const d = c.created_at ? bdDate(c.created_at) : bdToday();
      if (!r.from || d < r.from) r.from = d;
    });
    // শুধু দেখানোর জন্য: আদায় জমা থাকা সময়ের মধ্যে স্টাফের খরচ (অপেক্ষায় বা অনুমোদিত) বাদ দিয়ে কত নগদ আসার কথা
    rows.filter(e => e.status !== 'REJECTED' && e.kind !== 'WAIVER').forEach(e => {   // মকুব নগদ খরচ নয়
      const n = e.submitted_by || '—'; const r = m[n];
      if (e.status === 'PENDING') { (m[n] = m[n] || { coll: 0, exp: 0 }).exp += Number(e.amount || 0); return; }
      if (r && r.from && e.exp_date >= r.from) r.exp += Number(e.amount || 0);
    });
    return Object.entries(m).filter(([n]) => isAdmin || n === user.name);
  }, [pendingColl, rows]);
  // মকুব: এই মাসে কোন দোকানে কত, কার অনুরোধে কত (প্রতিটা আলাদা রেকর্ড)
  const waivers = useMemo(() => month.filter(r => r.kind === 'WAIVER'), [rows]);
  const waiverByShop = useMemo(() => {
    const m: Record<string, { amt: number; n: number }> = {};
    waivers.forEach(r => { const k = r.customers?.name || '—'; const v = (m[k] = m[k] || { amt: 0, n: 0 }); v.amt += Number(r.amount); v.n += 1; });
    return Object.entries(m).sort((a, b) => b[1].amt - a[1].amt);
  }, [waivers]);
  const waiverByStaff = useMemo(() => {
    const m: Record<string, { amt: number; n: number }> = {};
    waivers.forEach(r => { const k = r.submitted_by || '—'; const v = (m[k] = m[k] || { amt: 0, n: 0 }); v.amt += Number(r.amount); v.n += 1; });
    return Object.entries(m).sort((a, b) => b[1].amt - a[1].amt);
  }, [waivers]);
  const custList = customers.filter(c => !custQ || (c.name + ' ' + (c.address || '')).toLowerCase().includes(custQ.toLowerCase())).slice(0, 8);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
      <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-sm space-y-4">
        <h3 className="text-lg font-black">🚚 খরচ জমা দিন</h3>
        <p className="text-xs text-slate-500">আদায়ের টাকা থেকে যা খরচ করেছেন লিখুন। অফিসে নগদ দেবেন আদায় থেকে এই খরচ বাদ দিয়ে।</p>
        <div className="grid grid-cols-3 gap-2">
          {(['VAN', 'GIFT', 'OTHER'] as const).map(k => (
            <button key={k} onClick={() => setKind(k)} className={`py-3 rounded-xl text-xs font-black border ${kind === k ? 'bg-slate-900 text-white border-slate-900' : 'bg-white'}`}>{KIND[k]}</button>))}
        </div>
        {kind === 'GIFT' && (
          <div className="relative">
            {cust ? (
              <div className="flex justify-between items-center p-3 rounded-xl bg-amber-50 border border-amber-200 text-sm font-bold">{cust.name}<button onClick={() => setCust(null)} className="text-xs text-rose-600">বদলান</button></div>
            ) : (<>
              <input className="w-full p-3 rounded-xl border text-sm" placeholder="কোন দোকানকে গিফট? নাম লিখে খুঁজুন" value={custQ} onChange={e => setCustQ(e.target.value)} />
              {custQ && <div className="absolute z-20 left-0 right-0 bg-white border rounded-xl shadow-lg mt-1">{custList.map(c => (
                <button key={c.id} onClick={() => { setCust(c); setCustQ(''); }} className="block w-full text-left px-3 py-2 text-sm hover:bg-slate-50">{c.name} <span className="text-slate-400 text-xs">{c.address}</span></button>))}</div>}
            </>)}
          </div>
        )}
        <input type="number" className="w-full p-3 rounded-xl border text-lg font-black" placeholder="টাকা" value={amount} onChange={e => setAmount(e.target.value)} />
        <input className="w-full p-3 rounded-xl border text-sm" placeholder={kind === 'VAN' ? 'নোট (যেমন: কোন এলাকায় ডেলিভারি)' : 'নোট (ঐচ্ছিক)'} value={note} onChange={e => setNote(e.target.value)} />
        <button disabled={saving} onClick={submit} className="w-full py-3 rounded-xl bg-emerald-600 text-white font-black disabled:opacity-50">{saving ? 'সংরক্ষণ হচ্ছে…' : 'খরচ জমা দিন'}</button>
      </div>

      <div className="bg-white p-6 rounded-[2rem] border border-slate-100 shadow-sm space-y-4">
        <h3 className="text-lg font-black">📊 খরচের হিসাব</h3>
        <div className="grid grid-cols-3 gap-2 text-center">
          {byKind(today).map(([k, v]) => <div key={k} className="p-3 rounded-xl bg-slate-50"><p className="text-[10px] font-bold text-slate-400">আজ · {KIND[k]}</p><p className="font-black">{tk(v)}</p></div>)}
          {byKind(month).map(([k, v]) => <div key={'m' + k} className="p-3 rounded-xl bg-indigo-50"><p className="text-[10px] font-bold text-indigo-400">এই মাস · {KIND[k]}</p><p className="font-black text-indigo-700">{tk(v)}</p></div>)}
        </div>
        {/* ৩টা খরচের যোগফল */}
        <div className="grid grid-cols-2 gap-2 text-center">
          <div className="p-3 rounded-xl bg-slate-900 text-white"><p className="text-[11px] font-bold text-slate-300">আজ মোট খরচ (ভ্যান + গিফট + অন্যান্য)</p><p className="text-xl font-black">{tk(byKind(today).reduce((s, [, v]) => s + v, 0))}</p></div>
          <div className="p-3 rounded-xl bg-indigo-600 text-white"><p className="text-[11px] font-bold text-indigo-100">এই মাসে মোট খরচ (ভ্যান + গিফট + অন্যান্য)</p><p className="text-xl font-black">{tk(byKind(month).reduce((s, [, v]) => s + v, 0))}</p></div>
        </div>
        {staffNet.length > 0 && (
          <div>
            <p className="text-xs font-black text-slate-500 mb-2">অনুমোদনের অপেক্ষায় — কার কাছ থেকে কত নগদ আসার কথা</p>
            <div className="ifza-scrollbox" style={{ maxHeight: 260 }}>
            <table className="w-full text-sm"><thead className="text-[11px] text-slate-400 sticky top-0 bg-white"><tr><th className="text-left p-1">স্টাফ</th><th className="text-right p-1">আদায়</th><th className="text-right p-1">খরচ</th><th className="text-right p-1">নগদ দেবে</th></tr></thead>
              <tbody>{staffNet.map(([n, v]) => <tr key={n} className="border-t"><td className="p-1 font-bold">{n}</td><td className="p-1 text-right">{tk(v.coll)}</td><td className="p-1 text-right text-rose-600">− {tk(v.exp)}</td><td className="p-1 text-right font-black">{tk(v.coll - v.exp)}</td></tr>)}</tbody></table>
            </div>
          </div>
        )}
        {pending.length > 0 && (
          <div>
            <p className="text-xs font-black text-slate-500 mb-2">অনুমোদনের অপেক্ষায় খরচ ({pending.length})</p>
            <div className="ifza-scrollbox" style={{ maxHeight: 320 }}>
            {pending.map(r => (
              <div key={r.id} className="flex items-center justify-between gap-2 p-2 border-t text-sm">
                <div><b>{KIND[r.kind]}</b> {tk(r.amount)}<div className="text-[11px] text-slate-500">{r.submitted_by}{r.customers?.name ? ` · ${r.customers.name}` : ''}{r.note ? ` · ${r.note}` : ''} · {new Date(r.created_at).toLocaleDateString('bn-BD')}</div></div>
                {isAdmin ? <div className="flex gap-1 shrink-0"><button onClick={() => decide(r, 'APPROVED')} className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-xs font-black">অনুমোদন</button><button onClick={() => decide(r, 'REJECTED')} className="px-3 py-1 rounded-lg border text-rose-600 text-xs font-black">বাতিল</button></div>
                  : <span className="text-[11px] text-amber-600 font-bold">অপেক্ষায়</span>}
              </div>))}
            </div>
          </div>
        )}
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-black text-amber-800">🤝 এই মাসের মকুব (দোকান কম দিয়েছে)</p>
            <p className="text-lg font-black text-amber-700">{tk(waivers.reduce((s, r) => s + Number(r.amount), 0))}</p>
          </div>
          <p className="text-[11px] font-bold text-amber-700">এটা নগদ আদায়ে ধরা হয় না, দোকানের বাকিতেও জমে না। লাভ-ক্ষতিতে "অন্যান্য খরচ"-এর সাথে বাদ যায়।{!isAdmin && ` এক বারে সর্বোচ্চ ৳${wMax} লেখা যায়।`}</p>
          {waivers.length === 0 ? <p className="text-xs text-amber-600">এই মাসে কোনো মকুব নেই।</p> : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <p className="text-[11px] font-black text-amber-700 mb-1">দোকান অনুযায়ী ({waiverByShop.length}টা দোকান)</p>
                  <div className="ifza-scrollbox ifza-scrollbox--amber" style={{ maxHeight: 200 }}>
                  {waiverByShop.map(([n, v]) => <div key={n} className="flex justify-between text-xs border-t border-amber-100 py-1"><span className="truncate pr-2">{n} <span className="text-amber-500">({v.n} বার)</span></span><b>{tk(v.amt)}</b></div>)}
                  </div>
                </div>
                <div>
                  <p className="text-[11px] font-black text-amber-700 mb-1">কার জমায় (SR / ডেলিভারি)</p>
                  <div className="ifza-scrollbox ifza-scrollbox--amber" style={{ maxHeight: 200 }}>
                  {waiverByStaff.map(([n, v]) => <div key={n} className="flex justify-between text-xs border-t border-amber-100 py-1"><span className="truncate pr-2">{n} <span className="text-amber-500">({v.n} বার)</span></span><b>{tk(v.amt)}</b></div>)}
                  </div>
                </div>
              </div>
              <div>
                <p className="text-[11px] font-black text-amber-700 mb-1">প্রতিটা মকুব আলাদা ({waivers.length}টা)</p>
                <div className="ifza-scrollbox ifza-scrollbox--amber" style={{ maxHeight: 260 }}>
                {waivers.map(r => (
                  <div key={r.id} className={`text-xs border-t border-amber-100 py-1 ${r.status === 'REJECTED' ? 'line-through opacity-50' : ''}`}>
                    <b>{tk(r.amount)}</b> · {r.customers?.name || '—'} · {r.exp_date} · জমা দিয়েছেন {r.submitted_by || '—'}{r.approved_by ? ` · অনুমোদন ${r.approved_by}` : ''}{r.note ? ` · ${r.note}` : ''}
                  </div>
                ))}
                </div>
                {waivers.length > 6 && <p className="text-[10px] font-bold text-amber-500 mt-1">↕ ঘরের ভেতরে স্ক্রল করে সব দেখুন</p>}
              </div>
            </>
          )}
          {isAdmin && (
            <div className="flex items-center gap-2 pt-2 border-t border-amber-200">
              <span className="text-[11px] font-black text-amber-800 shrink-0">SR এক বারে সর্বোচ্চ কত কম লিখতে পারবে: ৳</span>
              <input type="number" min="0" className="w-20 p-2 rounded-lg border border-amber-300 text-sm font-black" value={wMaxInput} onChange={e => setWMaxInput(e.target.value)} />
              <button onClick={saveMax} className="px-3 py-2 rounded-lg bg-amber-600 text-white text-xs font-black">সেভ</button>
            </div>
          )}
        </div>
        {giftByShop.length > 0 && (
          <div>
            <p className="text-xs font-black text-slate-500 mb-2">এই মাসে কোন দোকানে কত টাকার গিফট ({giftByShop.length}টা দোকান)</p>
            <div className="ifza-scrollbox" style={{ maxHeight: 240 }}>
            {giftByShop.map(([n, v]) => <div key={n} className="flex justify-between text-sm border-t py-1"><span>{n}</span><b>{tk(v)}</b></div>)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
export default ExpensePanel;
