import React, { useEffect, useMemo, useState } from 'react';
import { supabase, bdToday } from '../lib/supabase';

// 🩺 লস ও রিকভারি সহকারী: মোট লস কত, কোথা থেকে আসছে, আর ফেরত আনতে কী করতে হবে।
// সব অঙ্ক ডাটাবেসের ifza_loss_recovery() থেকে আসে (পুঁজির পাতা, লাভ-লোকসান পাতা আর Cables রিপোর্টের একই নিয়মে)।
// এই পাতা কিছু মোছে না; বুকিংয়ের অঙ্ক আর মাসের খরচ বদলালে ইতিহাস থাকে।

const tk = (n: any) => { const v = Number(n) || 0; return (v < 0 ? '−৳' : '৳') + Math.abs(Math.round(v)).toLocaleString('en-IN'); };
const lakh = (n: any) => { const a = Math.abs(Number(n) || 0); return a >= 100000 ? (a / 100000).toFixed(2).replace(/\.?0+$/, '') + ' লাখ' : Math.round(a).toLocaleString('en-IN'); };
const bn = (n: number) => Math.round(n).toLocaleString('bn-BD');
const MONTHS_BN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const ymName = (ym: string) => `${MONTHS_BN[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const fdate = (s?: string | null) => { if (!s) return ''; const d = new Date(s); return isNaN(+d) ? '' : d.toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', year: 'numeric' }); };
const addMonths = (ym: string, k: number) => { let y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) + k; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return `${y}-${String(m).padStart(2, '0')}`; };

const FIG_NAME: Record<string, string> = {
  booking_company_paid: 'বুকিংয়ের টাকা থেকে কোম্পানিকে দিয়েছি',
  booking_cash: 'বুকিংয়ের টাকা হাতে আছে',
  booking_bank: 'বুকিংয়ের টাকা ব্যাংকে আছে',
  monthly_fixed_cost: 'মাসে বাঁধা খরচ (বেতন, ভাড়া, বিদ্যুৎ, বাসার খরচ)',
  gap_deadline: 'বুকিংয়ের ঘাটতি পূরণের শেষ দিন',
  dues_start: 'লক্ষ্য শুরুর দিনের মোট দোকান-বাকি',
};

type Row = { key: string; title: string; amount: number; note: string; tone: 'red' | 'amber' | 'green' | 'gray' };

const LossRecovery: React.FC<{ onGo?: (tab: string) => void }> = ({ onGo }) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<{ key: string; amount: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [co, setCo] = useState('ALL');
  const [showAll, setShowAll] = useState(false);

  const load = async () => {
    const { data, error } = await supabase.rpc('ifza_loss_recovery');
    if (error) { setErr(error.message); return; }
    setErr(''); setD(data);
  };
  useEffect(() => { load(); }, []);

  const calc = useMemo(() => {
    if (!d) return null;
    const s = d.summary || {}; const f = d.figures || {}; const b = d.booking || {};
    const loss = Number(s.loss) || 0;
    const gap = Number(b.gap) || 0;
    const fixed = Number(f.monthly_fixed_cost?.amount) || 0;
    const today: string = d.today || bdToday(); const thisYm = today.slice(0, 7);
    const months: any[] = d.months || [];
    const full = months.filter(m => m.ym < thisYm);
    const last6 = full.slice(-6);
    const avg6 = last6.length ? last6.reduce((a, m) => a + Number(m.total), 0) / last6.length : 0;
    const sum12 = months.filter(m => m.ym >= addMonths(thisYm, -11)).reduce((a, m) => a + Number(m.total), 0);
    const netMonthly = avg6 - fixed;
    // বুকিংয়ের ঘাটতি: শুরুর দিনের বাকি থেকে কতটা কমেছে
    const duesStart = Number(f.dues_start?.amount) || 0; const duesNow = Number(s.dues) || 0;
    const deadline: string = f.gap_deadline?.on_date || '';
    const reduced = duesStart - duesNow;
    const left = Math.max(gap - Math.max(reduced, 0), 0);
    const daysLeft = deadline ? Math.max(Math.ceil((new Date(deadline + 'T23:59:59+06:00').getTime() - Date.now()) / 86400000), 0) : 0;
    const weeksLeft = Math.max(Math.ceil(daysLeft / 7), 1);
    // Cables: কোম্পানির দাম কত % ছাড়ে পড়ে (১০% → ৪% → সব দোকানের অফার), বড় অর্ডারে আরও
    const steps: number[] = d.cables?.cost_steps || [10, 4];
    const offers: any[] = d.cables?.offers || [];
    const always = offers.filter(o => o.shop === 'always').reduce((x, o) => x * (1 - Number(o.pct) / 100), 1);
    const big = offers.filter(o => o.shop === 'big').reduce((x, o) => x * (1 - Number(o.pct) / 100), 1);
    const baseF = steps.reduce((x, p) => x * (1 - p / 100), 1);
    const cablePct = (1 - baseF * always) * 100; const cableBigPct = (1 - baseF * always * big) * 100;
    const recentDisc = months.filter(m => m.cable_disc != null).slice(-3);
    const discAvg = recentDisc.length ? recentDisc.reduce((a, m) => a + Number(m.cable_disc), 0) / recentDisc.length : 0;

    const rp = d.replace || {}; const sc = d.stock_count || {}; const ex = d.expenses || {}; const bc = d.below_cost || {}; const cm = d.commission || {};
    const rpMissing = Math.max((Number(rp.reset_value) || 0) - (Number(rp.now_value) || 0), 0);
    const cableLoss = Math.max(-(Number(d.cables?.net_12m) || 0), 0);
    const found: Row[] = ([
      { key: 'cable', title: 'Cables কেনা দামের চেয়ে বেশি ছাড়ে বিক্রি', amount: cableLoss, tone: 'red',
        note: `কোম্পানির অফারসহ কেনা দাম পড়ে ${cablePct.toFixed(2)}% ছাড়ে, কিন্তু শেষ ৩ মাসে গড়ে ${discAvg.toFixed(1)}% ছাড়ে বিক্রি হয়েছে। গত ১২ মাসের হিসাব (Cables লাভ-লস রিপোর্ট)।` },
      { key: 'rp', title: 'রিপ্লেসের খারাপ মাল গুনে কম পাওয়া গেছে', amount: rpMissing, tone: 'red',
        note: `গোনার আগে খাতায় ছিল ${bn(Number(rp.reset_pcs) || 0)} পিস (${tk(rp.reset_value)}), এখন গুনে আছে ${bn(Number(rp.now_pcs) || 0)} পিস (${tk(rp.now_value)})। কোম্পানিতে পাঠানো হয়েছিল কিনা চালানের সাথে মিলিয়ে দেখুন।` },
      { key: 'notfound', title: 'গোনার সময় SQ Light-এর মাল পাওয়া যায়নি', amount: Number(sc.notfound_value) || 0, tone: 'red',
        note: `${bn(Number(sc.notfound_items) || 0)}টা মাল, ${bn(Number(sc.notfound_pcs) || 0)} পিস। আপনার কথায় ২৭ ডিসেম্বর শূন্য করা হয়েছে।` },
      { key: 'below', title: 'SQ Light আর Transtec কমিশন ধরেও কেনা দামের নিচে বিক্রি', amount: Number(bc.total) || 0, tone: 'red',
        note: `গত ১২ মাসে ${bn(Number(bc.lines) || 0)}টা লাইনে। সবচেয়ে বেশি: ${(bc.items || []).slice(0, 2).map((i: any) => `${i.name} ${tk(i.loss)}`).join(', ') || 'নেই'}।` },
      { key: 'exp', title: 'ERP-তে লেখা খরচ (ভ্যান, গিফট, অন্যান্য, মকুব)', amount: Number(ex.total) || 0, tone: 'amber',
        note: Number(ex.months_with_entries) <= 1 ? 'খরচ লেখা শুরু হয়েছে শুধু ডিসেম্বরে, তাই আগের মাসগুলোর খরচ এখানে নেই।' : 'গত ১২ মাসে ERP-তে লেখা খরচ।' },
    ] as Row[]).filter(r => r.amount > 0);
    const foundTotal = found.reduce((a, r) => a + r.amount, 0);
    const unexplained = Math.max(loss - foundTotal, 0);
    const old90 = (d.aging || []).find((a: any) => a.company === 'মোট') || {};
    const oldDue = (Number(old90.d90) || 0) + (Number(old90.d180) || 0);
    const risks: Row[] = ([
      { key: 'gap', title: 'বুকিংয়ের টাকায় ঘাটতি', amount: gap, tone: 'amber',
        note: 'দোকানের দেওয়া বুকিংয়ের টাকার এই অংশ কোম্পানিকেও দেওয়া হয়নি, হাতে বা ব্যাংকেও নেই। ফ্যান দেওয়ার আগে কোম্পানিকে এই টাকা দিতে হবে। এর কোনো অংশ "মানুষের ধার" তালিকায় লেখা থাকলে সেটা উপরের লসে আগেই ধরা আছে।' },
      { key: 'old', title: '৯০ দিনের বেশি টাকা দেয়নি এমন দোকানের বাকি', amount: oldDue, tone: 'amber',
        note: `এর মধ্যে ${tk(old90.d180)} এমন দোকানের যারা ৬ মাসের বেশি কিছু দেয়নি। না উঠলে এটাও লস হবে।` },
      { key: 'claim', title: 'দোকানের রিপ্লেস দাবি, এখনো তোলা হয়নি', amount: Number(rp.pending_value) || 0, tone: 'amber',
        note: `${bn(Number(rp.pending_shops) || 0)}টা দোকানে ${bn(Number(rp.pending_pcs) || 0)} পিস। কোম্পানি ভালো মাল ফেরত না দিলে এই টাকা আপনার পকেট থেকে যাবে।` },
    ] as Row[]).filter(r => r.amount > 0);
    const commGap = Math.max((Number(cm.erp_12m) || 0) - (Number(cm.company_book) || 0) - (Number(cm.marked_received) || 0) - (Number(cm.asset_entry) || 0), 0);
    const reduce: Row[] = ([
      { key: 'recount', title: 'Transtec-এর মাল শূন্য করা হয়েছে, এখনো আবার গোনা হয়নি', amount: Number(sc.pending_value) || 0, tone: 'green',
        note: `${bn(Number(sc.pending_items) || 0)}টা মাল, শূন্য করার আগে ছিল ${bn(Number(sc.pending_pcs) || 0)} পিস (যেমন ${(sc.pending_names || []).slice(0, 3).join(', ')})। গুনে পেলে স্টক বাড়বে, লস কমবে।` },
      { key: 'comm', title: 'কোম্পানির কমিশন: সব পেয়েছেন কিনা মিলিয়ে দেখুন', amount: commGap, tone: 'green',
        note: `লাভ-লোকসান পাতা গত ১২ মাসে কমিশন ধরেছে ${tk(cm.erp_12m)}, কোম্পানির খাতায় "কমিশন কেটে দিল" লেখা আছে ${tk(cm.company_book)}। কোম্পানি নগদে দিয়ে থাকলে এটা লস কমাবে না; কোম্পানির কাছে এখনো বাকি থাকলে পুঁজির পাতায় "কোম্পানির কাছে পাওনা কমিশন" ঘরে লিখুন, লস কমবে।` },
    ] as Row[]).filter(r => r.amount > 0);

    // জুলাই পর্যন্ত মাসে মাসে লক্ষ্য
    const plan: { ym: string; collect: number; collectNote: string; need: number; expect: number; actual: number | null }[] = [];
    const endYm = `${Number(thisYm.slice(0, 4)) + (Number(thisYm.slice(5, 7)) > 7 ? 1 : 0)}-07`;
    const planMonths: string[] = []; for (let k = 1; k <= 12; k++) { const m = addMonths(thisYm, k); planMonths.push(m); if (m >= endYm) break; }
    const need = planMonths.length ? loss / planMonths.length : 0;
    planMonths.forEach((ym, i) => {
      let collect = 0, collectNote = '';
      if (i === 0) { collect = left; collectNote = 'বুকিংয়ের ঘাটতি পূরণ (বাকি থেকে তুলে)'; }
      else if (i === 1 || i === 2) { collect = oldDue / 2; collectNote = '৯০ দিনের পুরনো বাকির অর্ধেক'; }
      const act = months.find(m => m.ym === ym);
      plan.push({ ym, collect, collectNote, need, expect: netMonthly, actual: act ? Number(act.total) - fixed : null });
    });
    const monthsToRecover = netMonthly > 0 ? Math.ceil(loss / netMonthly) : 0;
    return { s, f, b, loss, gap, fixed, avg6, last6, sum12, netMonthly, duesStart, duesNow, deadline, reduced, left, daysLeft, weeksLeft,
      cablePct, cableBigPct, discAvg, found, foundTotal, unexplained, risks, reduce, plan, need, monthsToRecover, oldDue, endYm };
  }, [d]);

  const startEdit = (key: string) => {
    const f = d?.figures?.[key] || {};
    setEdit({ key, amount: key === 'gap_deadline' ? '' : String(Math.round(Number(f.amount) || 0)), date: f.on_date || bdToday() });
  };
  const saveEdit = async () => {
    if (!edit) return;
    const a = edit.key === 'gap_deadline' ? 0 : Number(String(edit.amount).replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(a) || a < 0) return alert('ঠিক টাকার অঙ্ক লিখুন (শুধু সংখ্যা)');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_recovery_figure_save', { p_key: edit.key, p_amount: a, p_date: edit.date || null, p_note: null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setEdit(null); load();
  };

  if (err) return <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl font-bold text-rose-700">হিসাব আনা যায়নি: {err}</div>;
  if (!d || !calc) return <div className="p-10 text-center font-bold text-slate-400">লসের হিসাব বের করছি…</div>;
  const c = calc;
  const shops: any[] = (d.shops || []).filter((x: any) => co === 'ALL' || x.company === co);
  const shownShops = showAll ? shops : shops.slice(0, 20);
  const aging: any[] = d.aging || [];
  const toneCls = (t: string) => t === 'red' ? 'border-rose-200 bg-rose-50' : t === 'amber' ? 'border-amber-200 bg-amber-50' : t === 'green' ? 'border-emerald-200 bg-emerald-50' : 'border-slate-200 bg-slate-50';
  const amtCls = (t: string) => t === 'red' ? 'text-rose-700' : t === 'amber' ? 'text-amber-700' : t === 'green' ? 'text-emerald-700' : 'text-slate-700';
  const prog = c.gap > 0 ? Math.min(Math.max(c.reduced, 0) / c.gap, 1) : 1;

  const figBox = (key: string) => {
    const f = d.figures?.[key] || {};
    const isDate = key === 'gap_deadline';
    return (
      <div key={key} className="flex flex-wrap items-center gap-2 border-b last:border-0 py-2">
        <div className="flex-1 min-w-[180px]">
          <div className="text-sm font-bold">{FIG_NAME[key]}</div>
          {f.updated_at && <div className="text-[11px] text-slate-500">{fdate(f.updated_at)} · {f.updated_by}</div>}
        </div>
        {edit?.key === key ? (
          <div className="flex flex-wrap gap-2 items-center no-print">
            {!isDate && <input autoFocus inputMode="numeric" value={edit.amount} onChange={x => setEdit({ ...edit, amount: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 w-32 font-black text-right" placeholder="টাকা" />}
            {isDate && <input type="date" value={edit.date} onChange={x => setEdit({ ...edit, date: x.target.value })} className="border-2 border-slate-800 rounded-xl p-2 text-sm" />}
            <button disabled={busy} onClick={saveEdit} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">সেভ</button>
            <button onClick={() => setEdit(null)} className="border px-3 py-2 rounded-xl text-sm">না</button>
          </div>
        ) : (
          <>
            <b className="text-lg">{isDate ? fdate(f.on_date) : tk(f.amount)}</b>
            <button onClick={() => startEdit(key)} className="no-print border px-3 py-1.5 rounded-xl text-xs font-bold">✏️ বদলান</button>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="bg-white rounded-[2rem] border shadow-sm p-4 md:p-8 print-report">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h2 className="text-2xl font-black">🩺 লস ও রিকভারি</h2>
        <span className="text-xs text-slate-500">{fdate(d.today)} পর্যন্ত, প্রতিবার খুললে নতুন করে হিসাব হয়</span>
        <button onClick={() => window.print()} className="ml-auto border px-5 py-3 rounded-xl font-bold no-print">🖨 প্রিন্ট</button>
      </div>

      {/* ১. মূল অঙ্ক */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        <div className="rounded-[2rem] border-2 border-rose-300 bg-rose-50 p-5">
          <div className="text-xs font-black text-slate-500">📌 পুঁজির হিসাবে মোট লস</div>
          <div className="text-4xl font-black text-rose-700">{tk(c.loss)}</div>
          <div className="text-xs text-slate-600 mt-1">নিজের পুঁজি {tk(c.s.capital)} − ব্যবসায় এখন আছে {tk(c.s.net_worth)}</div>
          {onGo && <button onClick={() => onGo('money')} className="no-print underline text-xs font-bold mt-1">পুঁজির পাতা খুলুন ➔</button>}
        </div>
        <div className="rounded-[2rem] border-2 border-amber-300 bg-amber-50 p-5">
          <div className="text-xs font-black text-slate-500">📅 বুকিংয়ের টাকায় ঘাটতি (আলাদা হিসাব)</div>
          <div className="text-4xl font-black text-amber-700">{tk(c.gap)}</div>
          <div className="text-xs text-slate-600 mt-1">দোকান দিয়েছে {tk(c.b.paid)} − কোম্পানিকে দিয়েছি {tk(c.b.company_paid)} − হাতে {tk(c.b.cash)} − ব্যাংকে {tk(c.b.bank)}</div>
          {c.deadline && <div className="text-xs font-bold text-slate-700 mt-1">{fdate(c.deadline)}-এর মধ্যে দোকানের বাকি তুলে পূরণ করতে হবে ({bn(c.daysLeft)} দিন বাকি)</div>}
        </div>
      </div>

      {/* ২. লস কোথা থেকে */}
      <h3 className="text-lg font-black mt-6 mb-2">🔎 লস কোথা থেকে এসেছে</h3>
      <p className="text-xs text-slate-500 mb-2">ERP-র তথ্য থেকে যা ধরা পড়েছে। এগুলো উপরের মোট লসের ভেতরেই আছে।</p>
      <div className="space-y-2">
        {c.found.map(r => (
          <div key={r.key} className={`rounded-2xl border-2 p-3 ${toneCls(r.tone)}`}>
            <div className="flex flex-wrap items-center gap-2"><b className="flex-1 min-w-[200px]">{r.title}</b><b className={`text-lg ${amtCls(r.tone)}`}>{tk(r.amount)}</b></div>
            <div className="text-xs text-slate-600 mt-1">{r.note}</div>
          </div>
        ))}
        <div className="rounded-2xl border-2 border-dashed border-slate-400 p-3">
          <div className="flex flex-wrap items-center gap-2"><b className="flex-1 min-w-[200px]">ERP-তে এর কারণ লেখা নেই</b><b className="text-lg">{tk(c.unexplained)}</b></div>
          <div className="text-xs text-slate-600 mt-1">
            ERP গত ১২ মাসে কেনা-বেচা আর কমিশন মিলিয়ে মোট আয় দেখাচ্ছে <b>{tk(c.sum12)}</b>, তবু লস {lakh(c.loss)}। তাই লসের বড় অংশ এসেছে এমন জায়গা থেকে যা ERP-তে লেখা হয় না:
            বেতন, দোকান/গুদাম ভাড়া, বাসার খরচ, নিজের জন্য নেওয়া টাকা, ২০২৬-এর আগের লস, আর ৩৪ লাখ পুঁজির অঙ্কটা ঠিক কিনা। নিচের "মাসে বাঁধা খরচ" ঘরটা লিখলে আসল মাসিক লাভ বোঝা যাবে।
          </div>
        </div>
      </div>

      {c.risks.length > 0 && <>
        <h3 className="text-lg font-black mt-6 mb-2">⚠️ সাবধান না হলে আরও লস হতে পারে</h3>
        <div className="space-y-2">{c.risks.map(r => (
          <div key={r.key} className={`rounded-2xl border-2 p-3 ${toneCls(r.tone)}`}>
            <div className="flex flex-wrap items-center gap-2"><b className="flex-1 min-w-[200px]">{r.title}</b><b className={`text-lg ${amtCls(r.tone)}`}>{tk(r.amount)}</b></div>
            <div className="text-xs text-slate-600 mt-1">{r.note}</div>
          </div>))}</div>
      </>}

      {c.reduce.length > 0 && <>
        <h3 className="text-lg font-black mt-6 mb-2">✅ যেখান থেকে লস কমতে পারে</h3>
        <div className="space-y-2">{c.reduce.map(r => (
          <div key={r.key} className={`rounded-2xl border-2 p-3 ${toneCls(r.tone)}`}>
            <div className="flex flex-wrap items-center gap-2"><b className="flex-1 min-w-[200px]">{r.title}</b><b className={`text-lg ${amtCls(r.tone)}`}>{r.key === 'comm' ? 'সর্বোচ্চ ' : 'প্রায় '}{tk(r.amount)}</b></div>
            <div className="text-xs text-slate-600 mt-1">{r.note}</div>
          </div>))}</div>
      </>}

      {/* ৩. করণীয় */}
      <h3 className="text-lg font-black mt-6 mb-2">🛠 ফেরত আনতে যা করতে হবে</h3>
      <ol className="space-y-3">
        <li className="rounded-2xl border-2 border-slate-800 p-3">
          <b>১. বুকিংয়ের ঘাটতি {tk(c.gap)} দোকানের বাকি তুলে পূরণ করুন</b>
          <div className="text-sm mt-1">{fdate(c.f.dues_start?.on_date)} দোকানের মোট বাকি ছিল {tk(c.duesStart)}। {c.deadline ? `${fdate(c.deadline)}-এর মধ্যে` : 'শেষ দিনের মধ্যে'} এটা <b>{tk(c.duesStart - c.gap)}</b>-এ নামাতে হবে।</div>
          <div className="mt-2 h-4 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-emerald-500" style={{ width: `${Math.round(prog * 100)}%` }} /></div>
          <div className="text-xs mt-1">এখন বাকি {tk(c.duesNow)} · কমেছে {tk(Math.max(c.reduced, 0))} · আর কমাতে হবে <b>{tk(c.left)}</b>{c.left > 0 && <> · প্রতি সপ্তাহে প্রায় <b>{tk(c.left / c.weeksLeft)}</b></>}</div>
          <div className="text-[11px] text-slate-500 mt-1">নতুন বাকিতে মাল দিলে বাকি আবার বাড়ে, তাই এই সময়ে বাকিতে বিক্রি যতটা সম্ভব কম রাখুন। টাকা তোলা SR-দের কাজ; নিচের তালিকা ওদের দিতে পারেন।</div>
        </li>
        <li className="rounded-2xl border-2 p-3">
          <b>২. পুরনো বাকি আগে তুলুন</b>
          <div className="text-sm mt-1">৯০ দিনের বেশি টাকা দেয়নি এমন দোকানে বাকি {tk(c.oldDue)}। এদের কাছে আগে যেতে হবে, আর পুরনো বাকি শোধ না হলে নতুন মাল বাকিতে না দেওয়াই ভালো।</div>
        </li>
        <li className="rounded-2xl border-2 p-3">
          <b>৩. Cables-এ {c.cablePct.toFixed(2)}%-এর বেশি ছাড় দেবেন না</b>
          <div className="text-sm mt-1">২ লাখ টাকার বেশি বড় অর্ডারে সর্বোচ্চ {c.cableBigPct.toFixed(2)}%। শেষ ৩ মাসে গড় ছাড় ছিল {c.discAvg.toFixed(1)}%, তাই প্রতি মাসে লস হচ্ছে।</div>
        </li>
        {Number(d.below_cost?.total) > 0 && <li className="rounded-2xl border-2 p-3">
          <b>৪. কেনা দামের নিচে বিক্রি বন্ধ করুন</b>
          <div className="text-sm mt-1">সবচেয়ে বেশি লস যে মালে: {(d.below_cost.items || []).map((i: any) => `${i.name} (${i.company}) ${tk(i.loss)}`).join(' · ')}</div>
        </li>}
        <li className="rounded-2xl border-2 p-3">
          <b>৫. রিপ্লেসের হিসাব শক্ত করুন</b>
          <div className="text-sm mt-1">গুদামে {bn(Number(d.replace?.now_pcs) || 0)} পিস খারাপ মাল কোম্পানিতে পাঠিয়ে ভালো মাল নিন। দোকানের {bn(Number(d.replace?.pending_pcs) || 0)} পিস দাবির ভালো মাল কোম্পানি ফেরত দিলে তবেই দোকানে দিন।</div>
        </li>
        {Number(d.stock_count?.pending_items) > 0 && <li className="rounded-2xl border-2 p-3">
          <b>৬. Transtec-এর {bn(Number(d.stock_count.pending_items))}টা মাল গুনে ফেলুন</b>
          <div className="text-sm mt-1">স্টক মিলানো পাতায় গোনা অঙ্ক বসালে লস প্রায় {tk(d.stock_count.pending_value)} পর্যন্ত কমতে পারে।</div>
          {onGo && <button onClick={() => onGo('stock_audit')} className="no-print underline text-xs font-bold">স্টক মিলানো খুলুন ➔</button>}
        </li>}
        <li className="rounded-2xl border-2 p-3">
          <b>৭. মাসের বাঁধা খরচ লিখে দিন</b>
          <div className="text-sm mt-1">{c.fixed > 0 ? `মাসে বাঁধা খরচ ধরা আছে ${tk(c.fixed)}।` : 'বেতন, ভাড়া, বাসার খরচ এখনো লেখা হয়নি, তাই নিচের মাসিক লাভ খরচ বাদ না দিয়ে দেখাচ্ছে।'} নিচের "অঙ্কগুলো" অংশে বদলাতে পারবেন।</div>
        </li>
      </ol>

      {/* ৪. মাসিক আয় আর লক্ষ্য */}
      <h3 className="text-lg font-black mt-6 mb-2">📈 ব্যবসা মাসে কত আয় করছে</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">মাস</th><th>SQ Light</th><th>Transtec</th><th>Cables</th><th>খরচ</th><th>মোট</th></tr></thead>
          <tbody>{c.last6.map((m: any) => (
            <tr key={m.ym} className="border-b"><td className="py-1 font-bold">{ymName(m.ym)}</td><td>{tk(m.light)}</td><td>{tk(m.trans)}</td><td className={Number(m.cables) < 0 ? 'text-rose-600' : ''}>{tk(m.cables)}</td><td>{tk(m.exp)}</td><td className="font-black">{tk(m.total)}</td></tr>))}</tbody>
        </table>
      </div>
      <div className="text-sm mt-2">শেষ ৬ মাসে গড়ে মাসে <b>{tk(c.avg6)}</b>{c.fixed > 0 && <> − বাঁধা খরচ {tk(c.fixed)} = আসল আয় <b>{tk(c.netMonthly)}</b></>}।
        {c.netMonthly > 0 ? <> এই হারে লস পূরণে প্রায় <b>{bn(c.monthsToRecover)} মাস</b> লাগবে{c.fixed > 0 ? '' : ' (বাঁধা খরচ বাদ দিলে আরও বেশি)'}।</> : <> এই হারে লস কমছে না।</>}
      </div>
      <div className="text-[11px] text-slate-500">SQ Light আর Transtec-এ কমিশনসহ লাভ (লাভ-লোকসান পাতার নিয়ম), Cables-এ অফারসহ আসল লাভ-লস (Cables রিপোর্টের নিয়ম)।</div>

      <h3 className="text-lg font-black mt-6 mb-2">🎯 {ymName(c.endYm)} পর্যন্ত মাসে মাসে লক্ষ্য</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">মাস</th><th>বাকি থেকে তুলতে হবে</th><th>লস পূরণে লাভ দরকার</th><th>এই হারে আসবে</th><th>আসলে হলো</th></tr></thead>
          <tbody>{c.plan.map(p => (
            <tr key={p.ym} className="border-b align-top"><td className="py-1 font-bold">{ymName(p.ym)}</td>
              <td>{p.collect > 0 ? <>{tk(p.collect)}<div className="text-[10px] text-slate-500">{p.collectNote}</div></> : '—'}</td>
              <td>{tk(p.need)}</td><td>{tk(p.expect)}</td>
              <td>{p.actual === null ? '—' : <b className={p.actual >= p.need ? 'text-emerald-700' : 'text-rose-600'}>{tk(p.actual)}</b>}</td></tr>))}</tbody>
        </table>
      </div>
      <div className="text-xs text-slate-600 mt-1">{ymName(c.endYm)}-এর মধ্যে পুরো লস পূরণ করতে মাসে {tk(c.need)} লাভ দরকার। এখনকার হারে মাসে আসছে {tk(c.netMonthly)}, তাই {c.netMonthly < c.need ? `বাকি ${tk(Math.max(c.loss - c.netMonthly * c.plan.length, 0))} জুলাইয়ের পরেও থেকে যাবে, যদি না খরচ কমে বা লাভ বাড়ে।` : 'লক্ষ্য পূরণ সম্ভব।'}</div>

      {/* ৫. কার কাছে আগে বাকি তুলতে হবে */}
      <h3 className="text-lg font-black mt-6 mb-2">📋 কার কাছে আগে বাকি তুলতে হবে</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2 text-xs">
        {aging.map(a => (
          <div key={a.company} className="rounded-xl border p-2"><b>{a.company}</b>: {tk(a.due)}
            <div className="text-slate-500">৩০ দিনের ভেতর {lakh(a.d0)} · ৩০–৯০ দিন {lakh(a.d30)} · ৯০–১৮০ দিন {lakh(a.d90)} · ১৮০+ দিন {lakh(a.d180)}</div></div>))}
      </div>
      <div className="flex flex-wrap gap-1 mb-2 no-print">
        {['ALL', 'SQ Light', 'Transtec', 'SQ Cables'].map(k => (
          <button key={k} onClick={() => setCo(k)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${co === k ? 'bg-slate-900 text-white' : 'border'}`}>{k === 'ALL' ? 'সব কোম্পানি' : k}</button>))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">#</th><th>দোকান</th><th>কোম্পানি</th><th>বাকি</th><th>শেষ টাকা দিয়েছে</th><th>শেষ কে তুলেছে</th></tr></thead>
          <tbody>{shownShops.map((x: any, i: number) => (
            <tr key={x.customer_id + x.company} className="border-b"><td className="py-1">{bn(i + 1)}</td>
              <td className="font-bold">{x.name}{x.address ? <span className="text-[11px] text-slate-500 font-normal"> · {x.address}</span> : null}</td>
              <td className="text-xs">{x.company}</td><td className="font-black">{tk(x.due)}</td>
              <td className={Number(x.days) > 90 ? 'text-rose-600 font-bold' : ''}>{x.last_pay ? `${bn(Number(x.days))} দিন আগে` : 'কখনো দেয়নি'}</td>
              <td className="text-xs">{x.collector || '—'}</td></tr>))}</tbody>
        </table>
      </div>
      {shops.length > 20 && <button onClick={() => setShowAll(!showAll)} className="no-print underline font-bold text-sm mt-1">{showAll ? 'কম দেখান' : `সব দেখান (${bn(shops.length)})`}</button>}
      <div className="text-[11px] text-slate-500 mt-1">বেশি বাকি আর অনেক দিন টাকা না দেওয়া, দুটো মিলিয়ে সাজানো। ৫০০ টাকার কম বাকি তালিকায় নেই।</div>

      {/* ৬. অঙ্কগুলো */}
      <h3 className="text-lg font-black mt-6 mb-2">✏️ অঙ্কগুলো (দরকার হলে বদলান)</h3>
      <div className="rounded-2xl border-2 p-3">
        {['booking_company_paid', 'booking_cash', 'booking_bank', 'monthly_fixed_cost', 'gap_deadline'].map(figBox)}
        <div className="text-[11px] text-slate-500 mt-2">বুকিংয়ের তিনটা অঙ্ক আপনার ২৯ ডিসেম্বরের কথা থেকে বসানো। কোম্পানিকে আরও টাকা দিলে "কোম্পানিকে দিয়েছি" বাড়ান আর হাতের/ব্যাংকের অঙ্ক কমান। বদলালে আগের অঙ্ক ইতিহাসে থেকে যায়।</div>
      </div>
    </div>
  );
};

export default LossRecovery;
