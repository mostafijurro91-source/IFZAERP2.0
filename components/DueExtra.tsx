import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

// 🎯 বাকির সমান বাড়তি লাভ (মালিকের কথা, ৩০ ডিসেম্বর ২০২৬):
// যে দোকানে যত বাকি, সামনের এক বছরে সেই দোকানে ETP-র উপরে বেচে তত টাকা বাড়তি লাভ তোলা (স্বাভাবিক ৮% লাভের বাইরে)।
// বাকি তোলা আলাদা চলবে। Cables বাদ। শুরুর দিনের বাকি ifza_due_extra_targets-এ একবার লেখা, পরে বদলায় না।
// বাড়তি লাভ = মেমোর দর − ETP, একই দোকানে ETP-র নিচে দেওয়া আর অনুমোদিত গিফট বাদ দিয়ে (🎁 বাড়তি লাভ ও গিফট পাতার একই নিয়মে)।

const tk = (n: any) => (Number(n) < 0 ? '−৳' : '৳') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-IN');
const bn = (n: number) => Math.round(n).toLocaleString('bn-BD');
const fdate = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }); };

const level = (r: any) => {
  if (Number(r.remaining) <= 0) return { t: 'পূরণ হয়েছে', cls: 'bg-emerald-600 text-white' };
  if (!(Number(r.avg_month) > 0)) return { t: 'মাল কেনে না', cls: 'bg-slate-700 text-white' };
  const p = Number(r.need_pct);
  if (p <= 5) return { t: 'সম্ভব', cls: 'bg-emerald-100 text-emerald-800' };
  if (p <= 12) return { t: 'কঠিন', cls: 'bg-amber-100 text-amber-800' };
  return { t: 'এভাবে সম্ভব না', cls: 'bg-rose-100 text-rose-800' };
};

const DueExtra: React.FC<{ onGo?: (tab: string) => void }> = ({ onGo }) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [onlyOld, setOnlyOld] = useState(true);
  const [co, setCo] = useState('ALL');
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);

  useEffect(() => { (async () => {
    const { data, error } = await supabase.rpc('ifza_due_extra_targets_report');
    if (error) setErr(error.message); else setD(data);
  })(); }, []);

  const c = useMemo(() => {
    if (!d) return null;
    const all: any[] = d.shops || [];
    const rows = all.filter(r => (!onlyOld || r.old) && (co === 'ALL' || r.company === co)
      && (!q.trim() || String(r.name || '').toLowerCase().includes(q.trim().toLowerCase()) || String(r.address || '').toLowerCase().includes(q.trim().toLowerCase())));
    const sum = (k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const target = sum('target'), earned = sum('earned'), remaining = sum('remaining');
    const ml = Number(d.months_left) || 12;
    const market = d.market || {};
    const marketMonth = co === 'ALL' ? (Number(market['SQ Light']) || 0) + (Number(market['Transtec']) || 0) : Number(market[co]) || 0;
    const marketPct = marketMonth > 0 ? remaining / ml / marketMonth * 100 : 0;
    const nobuy = rows.filter(r => Number(r.remaining) > 0 && !(Number(r.avg_month) > 0));
    const hard = rows.filter(r => Number(r.remaining) > 0 && Number(r.avg_month) > 0 && Number(r.need_pct) > 12);
    const ok = rows.filter(r => Number(r.remaining) > 0 && Number(r.avg_month) > 0 && Number(r.need_pct) <= 12);
    const possible = ok.reduce((a, r) => a + Number(r.remaining), 0);
    return { rows, target, earned, remaining, ml, marketMonth, marketPct, nobuy, hard, ok, possible,
      nobuySum: nobuy.reduce((a, r) => a + Number(r.remaining), 0), hardSum: hard.reduce((a, r) => a + Number(r.remaining), 0) };
  }, [d, onlyOld, co, q]);

  if (err) return <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl font-bold text-rose-700">হিসাব আনা যায়নি: {err}</div>;
  if (!d || !c) return <div className="p-10 text-center font-bold text-slate-400">হিসাব বের করছি…</div>;
  const prog = c.target > 0 ? Math.min(Math.max(c.earned / c.target, 0), 1) : 0;
  const shown = showAll ? c.rows : c.rows.slice(0, 40);

  return (
    <div className="bg-white rounded-[2rem] border shadow-sm p-4 md:p-8 print-report">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <h2 className="text-2xl font-black">🎯 বাকির সমান বাড়তি লাভ</h2>
        {onGo && <button onClick={() => onGo('loss_recovery')} className="no-print underline text-xs font-bold">🩺 লস ও রিকভারি পাতায় যান</button>}
        <button onClick={() => window.print()} className="ml-auto border px-5 py-3 rounded-xl font-bold no-print">🖨 প্রিন্ট</button>
      </div>
      <p className="text-sm text-slate-600 mb-4">{fdate(d.start)} তারিখে যে দোকানে যত বাকি ছিল (SQ Light, Transtec), {fdate(d.end)}-এর মধ্যে সেই দোকানে ETP-র উপরে বেচে তত টাকা বাড়তি লাভ তুলতে হবে, স্বাভাবিক লাভের বাইরে। বাকি তোলা আলাদা চলবে। বাড়তি লাভ = মেমোর দর − ETP; একই দোকানে ETP-র নিচে দেওয়া আর গিফট বাদ যায়। Cables এখানে নেই।</p>

      <div className="flex flex-wrap gap-1 mb-3 no-print">
        <button onClick={() => setOnlyOld(true)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${onlyOld ? 'bg-rose-600 text-white' : 'border'}`}>৩০ দিনের বেশি টাকা দেয়নি এমন দোকান</button>
        <button onClick={() => setOnlyOld(false)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${!onlyOld ? 'bg-slate-900 text-white' : 'border'}`}>সব বাকির দোকান</button>
        <span className="mx-1" />
        {['ALL', 'SQ Light', 'Transtec'].map(k => (
          <button key={k} onClick={() => setCo(k)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${co === k ? 'bg-slate-900 text-white' : 'border'}`}>{k === 'ALL' ? 'দুই কোম্পানি' : k}</button>))}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="দোকান খুঁজুন" className="border rounded-xl px-3 py-1.5 text-xs ml-auto" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        <div className="p-3 rounded-2xl border bg-slate-50"><p className="text-[11px] font-bold text-slate-500">বাড়তি লাভের লক্ষ্য ({bn(c.rows.length)} দোকান)</p><p className="text-xl font-black">{tk(c.target)}</p></div>
        <div className="p-3 rounded-2xl border bg-emerald-50"><p className="text-[11px] font-bold text-slate-500">এ পর্যন্ত উঠেছে</p><p className="text-xl font-black text-emerald-700">{tk(c.earned)}</p></div>
        <div className="p-3 rounded-2xl border bg-rose-50"><p className="text-[11px] font-bold text-slate-500">আর তুলতে হবে</p><p className="text-xl font-black text-rose-700">{tk(c.remaining)}</p></div>
        <div className="p-3 rounded-2xl border bg-slate-50"><p className="text-[11px] font-bold text-slate-500">হাতে সময়</p><p className="text-xl font-black">{bn(c.ml)} মাস</p><p className="text-[11px] text-slate-500">মাসে {tk(c.remaining / c.ml)}</p></div>
      </div>
      <div className="h-2 bg-slate-200 rounded-full mb-4"><div className="h-2 bg-emerald-600 rounded-full" style={{ width: `${Math.round(prog * 100)}%` }} /></div>

      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 mb-4 text-sm space-y-1">
        <div className="font-black">🧑‍💼 সহকারীর কথা</div>
        {c.nobuy.length > 0 && <div>• <b>{bn(c.nobuy.length)}টা দোকান</b> গত ৬ মাসে কোনো মাল কেনেনি, তাদের বাকি {tk(c.nobuySum)}। মাল না কিনলে এদের থেকে বাড়তি লাভ তোলা যাবে না, এখানে শুধু বাকি তোলাই পথ।</div>}
        {c.hard.length > 0 && <div>• <b>{bn(c.hard.length)}টা দোকানে</b> লক্ষ্য পূরণ করতে প্রতি মেমোতে ETP-র চেয়ে ১২%-এর বেশি দাম নিতে হবে ({tk(c.hardSum)})। এত বেশি দাম নিলে দোকান অন্য জায়গা থেকে কিনতে পারে।</div>}
        {c.ok.length > 0 && <div>• <b>{bn(c.ok.length)}টা দোকানে</b> ১২% বা তার কম বাড়তি দামে লক্ষ্য পূরণ হতে পারে, মোট {tk(c.possible)}।</div>}
        {c.marketMonth > 0 && <div>• দোকান ধরে না করে সব দোকানের বিক্রিতে ভাগ করে নিলে: এখন মাসে গড়ে {tk(c.marketMonth)} বিক্রি হয়, তাই প্রতি মেমোতে ETP-র উপরে গড়ে <b>{c.marketPct.toFixed(1)}%</b> বেশি নিলে বছরে {tk(c.remaining)} উঠবে। বিক্রি বাড়লে এই % কমবে।</div>}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">#</th><th>দোকান</th><th>লক্ষ্য</th><th>উঠেছে</th><th>বাকি লক্ষ্য</th><th>মাসে কেনে</th><th>মাসে বাড়তি দরকার</th><th>প্রতি মেমোতে ETP-র উপরে</th></tr></thead>
          <tbody>{shown.map((r: any, i: number) => { const lv = level(r); const p = Number(r.target) > 0 ? Math.min(Math.max(Number(r.earned) / Number(r.target), 0), 1) : 0; return (
            <tr key={r.customer_id + r.company} className="border-b align-top">
              <td className="py-1">{bn(i + 1)}</td>
              <td><div className="font-bold">{r.name}</div><div className="text-[11px] text-slate-500">{r.company}{r.address ? ` · ${r.address}` : ''} · শেষ টাকা {r.days_since_pay != null ? `${bn(Number(r.days_since_pay))} দিন আগে` : '—'}</div></td>
              <td className="font-black">{tk(r.target)}</td>
              <td><div className="text-emerald-700 font-bold">{tk(r.earned)}</div><div className="h-1.5 bg-slate-200 rounded-full mt-1 w-16"><div className="h-1.5 bg-emerald-600 rounded-full" style={{ width: `${Math.round(p * 100)}%` }} /></div></td>
              <td className="font-black text-rose-700">{tk(r.remaining)}</td>
              <td>{Number(r.avg_month) > 0 ? tk(r.avg_month) : '—'}</td>
              <td>{Number(r.remaining) > 0 ? tk(r.need_month) : '—'}</td>
              <td><span className={`px-2 py-0.5 rounded-lg text-xs font-black ${lv.cls}`}>{r.need_pct != null && Number(r.remaining) > 0 ? `${Number(r.need_pct).toFixed(1)}% · ` : ''}{lv.t}</span></td>
            </tr>); })}</tbody>
        </table>
      </div>
      {c.rows.length > 40 && <button onClick={() => setShowAll(!showAll)} className="no-print underline font-bold text-sm mt-1">{showAll ? 'কম দেখান' : `সব দেখান (${bn(c.rows.length)})`}</button>}
      <div className="text-[11px] text-slate-500 mt-2">"মাসে কেনে" মানে গত ৬ মাসের গড় মেমো। "প্রতি মেমোতে ETP-র উপরে" মানে বাকি লক্ষ্য পূরণে এই দোকানের প্রতি মেমোতে ETP-র চেয়ে কত % বেশি দাম নিতে হবে। ৫% পর্যন্ত সবুজ, ১২% পর্যন্ত হলুদ, তার বেশি লাল। শুরুর দিনের বাকি পরে বদলায় না, বাকি তুললেও লক্ষ্য একই থাকে।</div>
    </div>
  );
};

export default DueExtra;
