import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';

// 🎯 বাকি তোলা আর বাড়তি লাভ (মালিকের কথা, ৩০ ডিসেম্বর ২০২৬; বাকির আকার ধরে নিয়ম একই দিনে):
// যে দোকানে যত বাকি, সামনের এক বছরে সেই দোকানে ETP-র উপরে বেচে তত টাকা বাড়তি লাভ তোলা (স্বাভাবিক ৮% লাভের বাইরে)।
// বাকি তোলা আলাদা চলবে। Cables বাদ। শুরুর দিনের বাকি ifza_due_extra_targets-এ একবার লেখা, পরে বদলায় না।
// বাড়তি লাভ = মেমোর দর − ETP, একই দোকানে ETP-র নিচে দেওয়া আর অনুমোদিত গিফট বাদ দিয়ে (🎁 বাড়তি লাভ ও গিফট পাতার একই নিয়মে)।

const tk = (n: any) => (Number(n) < 0 ? '−৳' : '৳') + Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-IN');
const bn = (n: number) => Math.round(n).toLocaleString('bn-BD');
const fdate = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }); };

const GROUPS = [
  { key: 'g1', label: '৫ হাজার পর্যন্ত', lo: 0, hi: 5000 },
  { key: 'g2', label: '৫–১০ হাজার', lo: 5000, hi: 10000 },
  { key: 'g3', label: '১০–২৫ হাজার', lo: 10000, hi: 25000 },
  { key: 'g4', label: '২৫–৫০ হাজার', lo: 25000, hi: 50000 },
  { key: 'g5', label: '৫০ হাজার–১ লাখ', lo: 50000, hi: 100000 },
  { key: 'g6', label: '১–২ লাখ', lo: 100000, hi: 200000 },
  { key: 'g7', label: '২ লাখের বেশি', lo: 200000, hi: Infinity },
];
const groupOf = (due: number) => GROUPS.find(g => due > g.lo && due <= g.hi) || GROUPS[0];

const level = (r: any) => {
  if (r.extraLeft <= 0) return { t: 'পূরণ হয়েছে', cls: 'bg-emerald-600 text-white' };
  if (!(Number(r.avg_month) > 0)) return { t: 'মাল কেনে না', cls: 'bg-slate-700 text-white' };
  const p = Number(r.needPct);
  if (p <= 5) return { t: 'সম্ভব', cls: 'bg-emerald-100 text-emerald-800' };
  if (p <= 12) return { t: 'কঠিন', cls: 'bg-amber-100 text-amber-800' };
  return { t: 'এভাবে সম্ভব না', cls: 'bg-rose-100 text-rose-800' };
};

const DueExtra: React.FC<{ onGo?: (tab: string) => void }> = ({ onGo }) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [onlyOld, setOnlyOld] = useState(false);
  const [co, setCo] = useState('ALL');
  const [grp, setGrp] = useState('ALL');
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [rule, setRule] = useState<{ small: string; pct: string; cap: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [yEdit, setYEdit] = useState<string | null>(null);

  const load = async () => {
    const { data, error } = await supabase.rpc('ifza_due_extra_targets_report');
    if (error) setErr(error.message); else { setErr(''); setD(data); }
  };
  useEffect(() => { load(); }, []);

  const c = useMemo(() => {
    if (!d) return null;
    const R = d.rules || {}; const small = Number(R.small_limit) || 10000, pct = Number(R.pct) || 30, cap = Number(R.cap) || 50000;
    const ml = Number(d.months_left) || 12;
    // ছোট দোকান: বাড়তি লাভের লক্ষ্য = পুরো বাকি; বড় দোকান: বাকির pct %, কমপক্ষে ছোটর সীমা, সর্বোচ্চ cap (মালিকের কথা, ৩০ ডিসেম্বর)
    const extraFor = (due: number) => due <= small ? due : Math.min(due, cap, Math.max(small, Math.round(due * pct / 100)));
    const all: any[] = (d.shops || []).map((r: any) => {
      const due = Number(r.target) || 0; const extraT = extraFor(due); const earned = Number(r.earned) || 0;
      const extraLeft = Math.max(extraT - earned, 0); const needMonth = extraLeft / ml;
      const avg = Number(r.avg_month) || 0; const dueNow = Math.max(Number(r.due_now) || 0, 0);
      return { ...r, due, extraT, extraLeft, needMonth, needPct: avg > 0 ? needMonth / avg * 100 : null, dueNow, collected: Math.max(due - dueNow, 0), collectMonth: dueNow / ml, group: groupOf(due).key };
    });
    const base = all.filter(r => (!onlyOld || r.old) && (co === 'ALL' || r.company === co));
    const groups = GROUPS.map(g => { const rs = base.filter(r => r.group === g.key);
      return { ...g, n: rs.length, due: rs.reduce((a, r) => a + r.due, 0), extra: rs.reduce((a, r) => a + r.extraT, 0), earned: rs.reduce((a, r) => a + Math.min(r.earned, r.extraT), 0) }; }).filter(g => g.n > 0);
    const rows = base.filter(r => (grp === 'ALL' || r.group === grp)
      && (!q.trim() || String(r.name || '').toLowerCase().includes(q.trim().toLowerCase()) || String(r.address || '').toLowerCase().includes(q.trim().toLowerCase())))
      .sort((a, b) => b.due - a.due);
    const sum = (k: string) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
    const market = d.market || {};
    const marketMonth = co === 'ALL' ? (Number(market['SQ Light']) || 0) + (Number(market['Transtec']) || 0) : Number(market[co]) || 0;
    const extraLeft = sum('extraLeft');
    const nobuy = rows.filter(r => r.extraLeft > 0 && !(Number(r.avg_month) > 0));
    const hard = rows.filter(r => r.extraLeft > 0 && Number(r.avg_month) > 0 && Number(r.needPct) > 12);
    const ok = rows.filter(r => r.extraLeft > 0 && Number(r.avg_month) > 0 && Number(r.needPct) <= 12);
    const tot = (xs: any[]) => xs.reduce((a, r) => a + r.extraLeft, 0);
    const yearTarget = Number(R.year_target) || 0;
    const shopAll = all.reduce((t, r) => t + r.extraT, 0);
    const marketAll = (Number(market['SQ Light']) || 0) + (Number(market['Transtec']) || 0);
    const earnedAll = Number(d.market_earned) || 0;
    const yearLeft = Math.max(yearTarget - earnedAll, 0);
    const year = { target: yearTarget, shopAll, gap: Math.max(yearTarget - shopAll, 0), earned: earnedAll, left: yearLeft, month: yearLeft / ml,
      pctAll: marketAll > 0 ? yearLeft / ml / marketAll * 100 : 0, gapPct: marketAll > 0 ? Math.max(yearTarget - shopAll, 0) / ml / marketAll * 100 : 0, marketAll };
    return { small, pct, cap, ml, rows, groups, due: sum('due'), dueNow: sum('dueNow'), collected: sum('collected'), extraT: sum('extraT'), earned: sum('earned'), extraLeft,
      marketMonth, marketPct: marketMonth > 0 ? extraLeft / ml / marketMonth * 100 : 0, year, nobuy, hard, ok, nobuySum: tot(nobuy), hardSum: tot(hard), okSum: tot(ok) };
  }, [d, onlyOld, co, grp, q]);

  const saveRule = async () => {
    if (!rule) return;
    const vals: [string, number][] = [['dx_small_limit', Number(rule.small)], ['dx_pct', Number(rule.pct)], ['dx_cap', Number(rule.cap)]];
    if (vals.some(([, v]) => !Number.isFinite(v) || v <= 0)) return alert('তিনটা ঘরেই শুধু সংখ্যা লিখুন');
    setBusy(true);
    for (const [k, v] of vals) {
      const { error } = await supabase.rpc('ifza_recovery_figure_save', { p_key: k, p_amount: v, p_date: null, p_note: null });
      if (error) { setBusy(false); return alert('সেভ হয়নি: ' + error.message); }
    }
    setBusy(false); setRule(null); load();
  };

  const saveYear = async () => {
    const v = Number(String(yEdit || '').replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(v) || v <= 0) return alert('শুধু টাকার অঙ্ক লিখুন');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_recovery_figure_save', { p_key: 'dx_year_target', p_amount: v, p_date: null, p_note: null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setYEdit(null); load();
  };

  if (err) return <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl font-bold text-rose-700">হিসাব আনা যায়নি: {err}</div>;
  if (!d || !c) return <div className="p-10 text-center font-bold text-slate-400">হিসাব বের করছি…</div>;
  const prog = c.extraT > 0 ? Math.min(Math.max(c.earned / c.extraT, 0), 1) : 0;
  const shown = showAll ? c.rows : c.rows.slice(0, 40);
  const btn = (on: boolean, dark = 'bg-slate-900') => `px-3 py-1.5 rounded-xl text-xs font-black ${on ? `${dark} text-white` : 'border'}`;

  return (
    <div className="bg-white rounded-[2rem] border shadow-sm p-4 md:p-8 print-report">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <h2 className="text-2xl font-black">🎯 বাকি তোলা আর বাড়তি লাভ</h2>
        {onGo && <button onClick={() => onGo('loss_recovery')} className="no-print underline text-xs font-bold">🩺 লস ও রিকভারি পাতায় যান</button>}
        <button onClick={() => window.print()} className="ml-auto border px-5 py-3 rounded-xl font-bold no-print">🖨 প্রিন্ট</button>
      </div>
      <p className="text-sm text-slate-600 mb-3">{fdate(d.start)} তারিখে প্রতিটা দোকানে যত বাকি ছিল (SQ Light, Transtec), {fdate(d.end)}-এর মধ্যে দুটো কাজ: <b>১)</b> পুরো বাকি তোলা, <b>২)</b> স্বাভাবিক লাভের বাইরে ETP-র উপরে বেচে বাড়তি লাভ তোলা। ছোট দোকানে বাড়তি লাভের লক্ষ্য পুরো বাকির সমান, বড় দোকানে কম (নিচের নিয়ম)। Cables এখানে নেই।</p>

      {c.year.target > 0 && (
        <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 mb-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-base">🏁 এই বছরের বাড়তি লাভের লক্ষ্য:</b>
            {yEdit === null ? <><b className="text-xl text-emerald-800">{tk(c.year.target)}</b><button onClick={() => setYEdit(String(c.year.target))} className="no-print border px-2 py-1 rounded-lg text-xs font-bold bg-white">✏️ বদলান</button></>
              : <span className="flex gap-1 no-print"><input value={yEdit} onChange={e => setYEdit(e.target.value)} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-32 text-right font-black" /><button disabled={busy} onClick={saveYear} className="bg-emerald-600 text-white px-3 py-1 rounded-lg font-black">সেভ</button><button onClick={() => setYEdit(null)} className="border px-3 py-1 rounded-lg">না</button></span>}
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">
            <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">দোকান ধরে লক্ষ্য (উপরের নিয়মে)</p><p className="font-black">{tk(c.year.shopAll)}</p></div>
            <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">বাকি অংশ, সব মেমোতে ভাগ করে</p><p className="font-black">{tk(c.year.gap)}</p></div>
            <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">এ পর্যন্ত উঠেছে (সব দোকান)</p><p className="font-black text-emerald-700">{tk(c.year.earned)}</p></div>
            <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">আর লাগবে, মাসে</p><p className="font-black text-rose-700">{tk(c.year.month)}</p></div>
          </div>
          <p className="mt-2">মাসে গড়ে {tk(c.year.marketAll)} বিক্রি হয়। তাই বছরে {tk(c.year.target)} তুলতে প্রতি মেমোতে ETP-র উপরে গড়ে <b>{c.year.pctAll.toFixed(1)}%</b> বেশি নিতে হবে। দোকান ধরে লক্ষ্যের বাইরের {tk(c.year.gap)} তুলতে সব দোকানের মেমোতে আলাদা করে প্রায় {c.year.gapPct.toFixed(1)}% বেশি লাগবে। বিক্রি বাড়লে এই % কমবে।</p>
        </div>)}

      <div className="rounded-2xl border-2 border-indigo-200 bg-indigo-50 p-3 mb-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <b>📏 নিয়ম:</b>
          {rule ? (
            <span className="flex flex-wrap items-center gap-1 no-print">
              <input value={rule.small} onChange={e => setRule({ ...rule, small: e.target.value })} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-24 text-right font-black" /> টাকা পর্যন্ত বাকি হলে পুরোটা; বেশি হলে বাকির
              <input value={rule.pct} onChange={e => setRule({ ...rule, pct: e.target.value })} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-14 text-right font-black" />%, সর্বোচ্চ
              <input value={rule.cap} onChange={e => setRule({ ...rule, cap: e.target.value })} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-24 text-right font-black" /> টাকা
              <button disabled={busy} onClick={saveRule} className="bg-emerald-600 text-white px-3 py-1 rounded-lg font-black">সেভ</button>
              <button onClick={() => setRule(null)} className="border px-3 py-1 rounded-lg">না</button>
            </span>
          ) : (<>
            <span>বাকি {tk(c.small)} বা কম হলে বাড়তি লাভের লক্ষ্য = পুরো বাকি। তার বেশি হলে বাকির {bn(c.pct)}%, কমপক্ষে {tk(c.small)}, সর্বোচ্চ {tk(c.cap)}। যেমন ১ লাখ বাকি হলে {tk(Math.min(100000, c.cap, Math.max(c.small, 100000 * c.pct / 100)))}, ২ লাখ হলে {tk(Math.min(200000, c.cap, Math.max(c.small, 200000 * c.pct / 100)))}।</span>
            <button onClick={() => setRule({ small: String(c.small), pct: String(c.pct), cap: String(c.cap) })} className="no-print border px-3 py-1 rounded-lg text-xs font-bold bg-white">✏️ বদলান</button>
          </>)}
        </div>
      </div>

      <div className="flex flex-wrap gap-1 mb-3 no-print">
        <button onClick={() => setOnlyOld(false)} className={btn(!onlyOld)}>সব বাকির দোকান</button>
        <button onClick={() => setOnlyOld(true)} className={btn(onlyOld, 'bg-rose-600')}>৩০ দিনের বেশি টাকা দেয়নি</button>
        <span className="mx-1" />
        {['ALL', 'SQ Light', 'Transtec'].map(k => (<button key={k} onClick={() => setCo(k)} className={btn(co === k)}>{k === 'ALL' ? 'দুই কোম্পানি' : k}</button>))}
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="দোকান খুঁজুন" className="border rounded-xl px-3 py-1.5 text-xs ml-auto" />
      </div>

      <h3 className="font-black mb-1">📊 বাকির আকার ধরে দোকান</h3>
      <div className="overflow-x-auto mb-4">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">বাকি</th><th>দোকান</th><th>মোট বাকি</th><th>বছরে বাড়তি লাভের লক্ষ্য</th><th>উঠেছে</th><th className="no-print"></th></tr></thead>
          <tbody>{c.groups.map(g => (
            <tr key={g.key} className={`border-b ${grp === g.key ? 'bg-amber-50' : ''}`}><td className="py-1 font-bold">{g.label}</td><td>{bn(g.n)}টা</td><td>{tk(g.due)}</td><td className="font-black">{tk(g.extra)}</td><td className="text-emerald-700">{tk(g.earned)}</td>
              <td className="no-print"><button onClick={() => setGrp(grp === g.key ? 'ALL' : g.key)} className="underline text-xs font-bold">{grp === g.key ? 'সব দেখান' : 'দোকানগুলো'}</button></td></tr>))}
            <tr className="font-black"><td className="py-1">মোট</td><td>{bn(c.groups.reduce((a, g) => a + g.n, 0))}টা</td><td>{tk(c.groups.reduce((a, g) => a + g.due, 0))}</td><td>{tk(c.groups.reduce((a, g) => a + g.extra, 0))}</td><td>{tk(c.groups.reduce((a, g) => a + g.earned, 0))}</td><td /></tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        <div className="p-3 rounded-2xl border bg-slate-50"><p className="text-[11px] font-bold text-slate-500">১) বাকি তুলতে হবে ({bn(c.rows.length)} দোকান)</p><p className="text-xl font-black">{tk(c.dueNow)}</p><p className="text-[11px] text-slate-500">শুরুতে ছিল {tk(c.due)} · কমেছে {tk(c.collected)} · মাসে {tk(c.dueNow / c.ml)}</p></div>
        <div className="p-3 rounded-2xl border bg-slate-50"><p className="text-[11px] font-bold text-slate-500">২) বাড়তি লাভের লক্ষ্য</p><p className="text-xl font-black">{tk(c.extraT)}</p></div>
        <div className="p-3 rounded-2xl border bg-emerald-50"><p className="text-[11px] font-bold text-slate-500">বাড়তি লাভ উঠেছে</p><p className="text-xl font-black text-emerald-700">{tk(c.earned)}</p></div>
        <div className="p-3 rounded-2xl border bg-rose-50"><p className="text-[11px] font-bold text-slate-500">বাড়তি লাভ আর লাগবে ({bn(c.ml)} মাস)</p><p className="text-xl font-black text-rose-700">{tk(c.extraLeft)}</p><p className="text-[11px] text-slate-500">মাসে {tk(c.extraLeft / c.ml)}</p></div>
      </div>
      <div className="h-2 bg-slate-200 rounded-full mb-4"><div className="h-2 bg-emerald-600 rounded-full" style={{ width: `${Math.round(prog * 100)}%` }} /></div>

      <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 mb-4 text-sm space-y-1">
        <div className="font-black">🧑‍💼 সহকারীর কথা</div>
        {c.ok.length > 0 && <div>• <b>{bn(c.ok.length)}টা দোকানে</b> প্রতি মেমোতে ETP-র উপরে ১২% বা কম নিলে বাড়তি লাভের লক্ষ্য পূরণ হতে পারে ({tk(c.okSum)})।</div>}
        {c.hard.length > 0 && <div>• <b>{bn(c.hard.length)}টা দোকানে</b> ১২%-এর বেশি লাগবে ({tk(c.hardSum)})। এত দাম নিলে দোকান অন্য জায়গা থেকে কিনতে পারে, তাই এদের থেকে যতটা পারা যায় বাড়তি নিয়ে বাকি তোলায় জোর দিন।</div>}
        {c.nobuy.length > 0 && <div>• <b>{bn(c.nobuy.length)}টা দোকান</b> গত ৬ মাসে কোনো মাল কেনেনি ({tk(c.nobuySum)})। এদের থেকে বাড়তি লাভ হবে না, শুধু বাকি তোলা।</div>}
        {c.marketMonth > 0 && <div>• সব দোকানের বিক্রিতে ভাগ করে নিলে: এখন মাসে গড়ে {tk(c.marketMonth)} বিক্রি হয়, প্রতি মেমোতে ETP-র উপরে গড়ে <b>{c.marketPct.toFixed(1)}%</b> বেশি নিলে বছরে {tk(c.extraLeft)} বাড়তি লাভ উঠবে।</div>}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">#</th><th>দোকান</th><th>বাকি (শুরু → এখন)</th><th>বাকি তোলা মাসে</th><th>বাড়তি লাভের লক্ষ্য</th><th>উঠেছে</th><th>মাসে কেনে</th><th>প্রতি মেমোতে ETP-র উপরে</th></tr></thead>
          <tbody>{shown.map((r: any, i: number) => { const lv = level(r); const p = r.extraT > 0 ? Math.min(Math.max(r.earned / r.extraT, 0), 1) : 0; return (
            <tr key={r.customer_id + r.company} className="border-b align-top">
              <td className="py-1">{bn(i + 1)}</td>
              <td><div className="font-bold">{r.name}</div><div className="text-[11px] text-slate-500">{r.company}{r.address ? ` · ${r.address}` : ''} · শেষ টাকা {r.days_since_pay != null ? `${bn(Number(r.days_since_pay))} দিন আগে` : '—'}</div></td>
              <td><span className="font-black">{tk(r.due)}</span><div className="text-[11px] text-slate-500">এখন {tk(r.dueNow)}</div></td>
              <td>{r.dueNow > 0 ? tk(r.collectMonth) : '✅'}</td>
              <td className="font-black">{tk(r.extraT)}</td>
              <td><div className="text-emerald-700 font-bold">{tk(r.earned)}</div><div className="h-1.5 bg-slate-200 rounded-full mt-1 w-16"><div className="h-1.5 bg-emerald-600 rounded-full" style={{ width: `${Math.round(p * 100)}%` }} /></div></td>
              <td>{Number(r.avg_month) > 0 ? tk(r.avg_month) : '—'}</td>
              <td><span className={`px-2 py-0.5 rounded-lg text-xs font-black ${lv.cls}`}>{r.needPct != null && r.extraLeft > 0 ? `${Number(r.needPct).toFixed(1)}% · ` : ''}{lv.t}</span>{r.extraLeft > 0 ? <div className="text-[11px] text-slate-500">মাসে {tk(r.needMonth)} বাড়তি</div> : null}</td>
            </tr>); })}</tbody>
        </table>
      </div>
      {c.rows.length > 40 && <button onClick={() => setShowAll(!showAll)} className="no-print underline font-bold text-sm mt-1">{showAll ? 'কম দেখান' : `সব দেখান (${bn(c.rows.length)})`}</button>}
      <div className="text-[11px] text-slate-500 mt-2">"মাসে কেনে" মানে গত ৬ মাসের গড় মেমো। "প্রতি মেমোতে ETP-র উপরে" মানে বাড়তি লাভের লক্ষ্য পূরণে এই দোকানের প্রতি মেমোতে ETP-র চেয়ে কত % বেশি দাম নিতে হবে: ৫% পর্যন্ত সবুজ, ১২% পর্যন্ত হলুদ, তার বেশি লাল। "বাকি এখন" থেকে নতুন বিক্রি যোগ হয়, তাই কমেছে মানে বিক্রির চেয়ে যত বেশি তোলা হয়েছে। শুরুর দিনের বাকি পরে বদলায় না।</div>
    </div>
  );
};

export default DueExtra;
