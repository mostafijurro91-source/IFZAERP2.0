import YearPlan from './YearPlan';
import MonthPlan from './MonthPlan';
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

// শুক্রবার ছুটি ধরে কাজের দিন গোনা (দুই তারিখসহ)
const workdays = (from: string, to: string) => { let n = 0; let t = new Date(from + 'T12:00:00+06:00').getTime(); const e = new Date(to + 'T12:00:00+06:00').getTime(); while (t <= e) { if (new Date(t).getUTCDay() !== 5) n++; t += 86400000; } return n; };
const monthEnd = (ym: string) => `${ym}-${String(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate()).padStart(2, '0')}`;

const FIG_NAME: Record<string, string> = {
  booking_company_paid: 'বুকিংয়ের টাকা থেকে কোম্পানিকে দিয়েছি',
  booking_cash: 'বুকিংয়ের টাকা হাতে আছে',
  booking_bank: 'বুকিংয়ের টাকা ব্যাংকে আছে',
  monthly_fixed_cost: 'মাসে বাঁধা খরচ (বেতন, ভাড়া, বিদ্যুৎ, বাসার খরচ)',
  gap_deadline: 'বুকিংয়ের ঘাটতি পূরণের শেষ দিন',
  target_light: 'SQ Light কোম্পানির মাসের টার্গেট',
  target_trans: 'Transtec কোম্পানির মাসের টার্গেট',
  dues_start: 'লক্ষ্য শুরুর দিনের মোট দোকান-বাকি',
  booking_company_total: 'শীতের বুকিংয়ের জন্য কোম্পানির মোট পাওনা (বিল)',
  collect_need: 'পুরোনো বাকি থেকে শেষ দিনের মধ্যে তুলতে হবে (খরচ বাদে)',
  target_cables: 'SQ Cables মাসে কত মাল নেবেন (তারিখ = শেষ মাস)',
  trans_company_owed: 'Transtec কোম্পানি আমার কাছে পাবে (দেনা)',
};

type Row = { key: string; title: string; amount: number; note: string; tone: 'red' | 'amber' | 'green' | 'gray' };

const LossRecovery: React.FC<{ onGo?: (tab: string) => void }> = ({ onGo }) => {
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<{ key: string; amount: string; date: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [co, setCo] = useState('ALL');
  const [showAll, setShowAll] = useState(false);
  const [hz, setHz] = useState('step');
  const [oldFirst, setOldFirst] = useState(true);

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
    // Cables জুন-জুলাই থেকে কোম্পানির হিসাবের বাইরে যাবে (মালিকের কথা, ২৯ ডিসেম্বর), তাই ফেরত আনার হিসাব শুধু SQ Light আর Transtec দিয়ে
    // বেতন পাতার টাকা (m.salary) মাসের খরচে (exp) আছে, আবার নিচের বাঁধা খরচেও (বেতন ৯,০০০) ধরা → দুবার না কাটতে এখানে ফেরত যোগ
    const lt = (m: any) => Number(m.light) + Number(m.trans) - Number(m.exp) + (Number(m.salary) || 0);
    const full = months.filter(m => m.ym < thisYm);
    const last6 = full.slice(-6);
    const avg6 = last6.length ? last6.reduce((a, m) => a + lt(m), 0) / last6.length : 0;
    const sum12 = months.filter(m => m.ym >= addMonths(thisYm, -11)).reduce((a, m) => a + Number(m.total), 0);
    const netMonthly = avg6 - fixed;
    const y12 = months.filter(m => m.ym >= addMonths(thisYm, -11));
    const sL = y12.reduce((a, m) => a + (Number(m.light_sales) || 0), 0), pL = y12.reduce((a, m) => a + Number(m.light), 0);
    const sT = y12.reduce((a, m) => a + (Number(m.trans_sales) || 0), 0), pT = y12.reduce((a, m) => a + Number(m.trans), 0);
    const mL = sL > 0 ? pL / sL : 0.075, mT = sT > 0 ? pT / sT : 0.08; // ১ টাকা বিক্রিতে কত লাভ (কমিশনসহ)
    const avgSalesL = last6.length ? last6.reduce((a, m) => a + (Number(m.light_sales) || 0), 0) / last6.length : 0;
    const avgSalesT = last6.length ? last6.reduce((a, m) => a + (Number(m.trans_sales) || 0), 0) / last6.length : 0;
    const shareL = avgSalesL + avgSalesT > 0 ? avgSalesL / (avgSalesL + avgSalesT) : 0.8;
    const blended = shareL * mL + (1 - shareL) * mT;
    const salesFor = (profit: number) => { const tot = blended > 0 ? profit / blended : 0; return { light: tot * shareL, trans: tot * (1 - shareL), onlyL: mL > 0 ? profit / mL : 0, onlyT: mT > 0 ? profit / mT : 0 }; };
    const startYm = Number(today.slice(8, 10)) > 25 ? addMonths(thisYm, 1) : thisYm;
    const toJuly = (() => { let n = 0, m = startYm; while (n < 24) { n++; if (m.endsWith('-07')) break; m = addMonths(m, 1); } return n; })();
    const horizons = [{ key: 'july', n: toJuly, label: `জুলাই ${addMonths(startYm, toJuly - 1).slice(0, 4)} পর্যন্ত (${bn(toJuly)} মাস)` }, { key: '12', n: 12, label: '১ বছরে' }, { key: '24', n: 24, label: '২ বছরে' }, { key: '36', n: 36, label: '৩ বছরে' }]
      .map(h => { const profit = loss / h.n + fixed; return { ...h, profit, ...salesFor(profit) }; });
    // শুধু মাসের খরচ তুলতে (লস আর বাড়বে না)
    if (fixed > 0) horizons.unshift({ key: 'even', n: 0, label: 'শুধু মাসের খরচ তুলতে (লস আর বাড়বে না)', profit: fixed, ...salesFor(fixed) });
    // কোম্পানির মাসের টার্গেট (মালিকের কথা, ২৯ ডিসেম্বর): দুই কোম্পানিতেই সমান চাপ
    const tL = Number(f.target_light?.amount) || 0, tT = Number(f.target_trans?.amount) || 0;
    const tProfit = tL * mL + tT * mT;
    const tNet = tProfit - fixed;
    const creditL = tL * (1 - mL), creditT = tT * (1 - mT); // টার্গেটের মাল কেনা দামে (কোম্পানির ক্রেডিট)
    const sideFor = (n: number) => Math.max(loss / n - tNet, 0); // পাশের ব্যবসা থেকে মাসে যত লাভ দরকার
    if (tL + tT > 0) horizons.unshift({ key: 'target', n: 0, label: 'কোম্পানির টার্গেট পূরণ করলে', profit: tProfit, light: tL, trans: tT, onlyL: 0, onlyT: 0 });
    // ধাপে ধাপে (মালিকের কথা, ২৯ ডিসেম্বর: এত বড় ঘাটতি দ্রুত পূরণ সম্ভব না, আস্তে আস্তে):
    // ১–৩ মাস: এখনকার বিক্রি থেকে কোম্পানির টার্গেটে ওঠা; ৪–৬ মাস: টার্গেটের ২০% বেশি; তারপর ধরে রাখা
    const L0 = avgSalesL, T0 = avgSalesT;
    const L1 = Math.max(tL || L0 * 1.1, L0), T1 = Math.max(tT || T0 * 1.3, T0);
    const L2 = L1 * 1.2, T2 = T1 * 1.2;
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    let cum = 0;
    const step = Array.from({ length: 12 }, (_, k) => {
      const m = k + 1;
      const light = m <= 3 ? lerp(L0, L1, m / 3) : m <= 6 ? lerp(L1, L2, (m - 3) / 3) : L2;
      const trans = m <= 3 ? lerp(T0, T1, m / 3) : m <= 6 ? lerp(T1, T2, (m - 3) / 3) : T2;
      const profit = light * mL + trans * mT; const net = profit - fixed; cum += net;
      return { ym: addMonths(startYm, k), light, trans, profit, net, cum };
    });
    const stepEnd = step[step.length - 1];
    horizons.unshift({ key: 'step', n: 0, label: 'ধাপে ধাপে (আমার পরামর্শ)', profit: stepEnd.profit, light: stepEnd.light, trans: stepEnd.trans, onlyL: 0, onlyT: 0 });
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
        note: `কোম্পানির অফারসহ কেনা দাম পড়ে ${cablePct.toFixed(2)}% ছাড়ে, কিন্তু শেষ ৩ মাসে গড়ে ${discAvg.toFixed(1)}% ছাড়ে বিক্রি হয়েছে। গত ১২ মাসের হিসাব (Cables লাভ-লস রিপোর্ট)। জুন-জুলাই থেকে Cables কোম্পানির হিসাবের বাইরে যাবে, তাই ফেরত আনার পরিকল্পনায় Cables ধরা হয়নি।` },
      { key: 'rp', title: 'রিপ্লেসের খারাপ মাল গুনে কম পাওয়া গেছে', amount: rpMissing, tone: 'red',
        note: `গোনার আগে খাতায় ছিল ${bn(Number(rp.reset_pcs) || 0)} পিস (${tk(rp.reset_value)}), এখন গুনে আছে ${bn(Number(rp.now_pcs) || 0)} পিস (${tk(rp.now_value)})। কোম্পানিতে পাঠানো হয়েছিল কিনা চালানের সাথে মিলিয়ে দেখুন।` },
      { key: 'notfound', title: 'গোনার সময় SQ Light-এর মাল পাওয়া যায়নি', amount: Number(sc.notfound_value) || 0, tone: 'red',
        note: `${bn(Number(sc.notfound_items) || 0)}টা মাল, ${bn(Number(sc.notfound_pcs) || 0)} পিস। আপনার কথায় ২৭ ডিসেম্বর শূন্য করা হয়েছে।` },
      { key: 'below', title: 'SQ Light আর Transtec কমিশন ধরেও কেনা দামের নিচে বিক্রি', amount: Number(bc.total) || 0, tone: 'red',
        note: `গত ১২ মাসে ${bn(Number(bc.lines) || 0)}টা লাইনে। সবচেয়ে বেশি: ${(bc.items || []).slice(0, 2).map((i: any) => `${i.name} ${tk(i.loss)}`).join(', ') || 'নেই'}।` },
      { key: 'gap', title: 'ফ্যান বুকিংয়ের টাকা ব্যবসার কাজে লেগেছে (ধার)', amount: gap, tone: 'red',
        note: 'দোকানের দেওয়া বুকিংয়ের টাকার এই অংশ কোম্পানিকে দেওয়া হয়নি, হাতে বা ব্যাংকেও নেই। আপনার কথায় (২৯ ডিসেম্বর) এটা ধার হিসেবে লসে যোগ করা হয়েছে। বুকিংয়ের টাকা কোম্পানিকে জমা দিলে পুঁজির পাতায় লিখলে কমবে।' },
      { key: 'exp', title: 'ERP-তে লেখা খরচ (ভ্যান, গিফট, অন্যান্য, মকুব)', amount: Number(ex.total) || 0, tone: 'amber',
        note: Number(ex.months_with_entries) <= 1 ? 'খরচ লেখা শুরু হয়েছে শুধু ডিসেম্বরে, তাই আগের মাসগুলোর খরচ এখানে নেই।' : 'গত ১২ মাসে ERP-তে লেখা খরচ।' },
    ] as Row[]).filter(r => r.amount > 0);
    const foundTotal = found.reduce((a, r) => a + r.amount, 0);
    const unexplained = Math.max(loss - foundTotal, 0);
    const old90 = (d.aging || []).find((a: any) => a.company === 'মোট') || {};
    const oldDue = (Number(old90.d90) || 0) + (Number(old90.d180) || 0);
    const risks: Row[] = ([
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

    // 💰 আদায় আর জমার টার্গেট (মালিকের কথা, ৩০ ডিসেম্বর): আগে পুরোনো ও ঝামেলার বাকি তোলা, নতুন বিক্রিতে জোর পরে।
    // বাকি তোলা এসআরদের কাজ, মালিক শুধু হিসাব দেখেন। Cables আলাদা: জুন-জুলাইয়ের আগে দোকানের বাকি তুলে Cables কোম্পানিকে দেওয়া।
    const ag = (co: string) => (d.aging || []).find((a: any) => a.company === co) || {};
    const old30 = (a: any) => (Number(a.d30) || 0) + (Number(a.d90) || 0) + (Number(a.d180) || 0);
    const pStart: string = f.collect_start?.on_date || today;
    const pEnd: string = deadline || monthEnd(addMonths(pStart.slice(0, 7), 1));
    // বুকিংয়ের ঘাটতি (বা মালিক যে অঙ্ক তুলতে বলেছেন, ৩১ ডিসেম্বর: ৪,৮০,০০০) + এক মাসের খরচ, পুরোনো বাকি থেকে
    const pNeed = (f.collect_need?.amount != null ? Number(f.collect_need.amount) : gap) + fixed;
    const coll = d.collected || {}; const collBy = coll.by_company || {}; const collToday = coll.today || {};
    const wdTotal = Math.max(workdays(pStart, pEnd), 1);
    const wdLeft = today > pEnd ? 0 : Math.max(workdays(today > pStart ? today : pStart, pEnd), 1);
    const aL = ag('SQ Light'), aT = ag('Transtec'), aC = ag('SQ Cables');
    const oL = old30(aL), oT = old30(aT); const shL = oL + oT > 0 ? oL / (oL + oT) : 0.5;
    const pco = [
      { co: 'SQ Light', a: aL, need: pNeed * shL, start: Number(f.dues_start_light?.amount) || Number(aL.due) || 0 },
      { co: 'Transtec', a: aT, need: pNeed * (1 - shL), start: Number(f.dues_start_trans?.amount) || Number(aT.due) || 0 },
    ].map(x => { const done = Math.max(x.start - (Number(x.a.due) || 0), 0); const left = Math.max(x.need - done, 0);
      return { ...x, done, left, perDay: x.need / wdTotal, leftPerDay: wdLeft ? left / wdLeft : left, collected: Number(collBy[x.co]) || 0, todayColl: Number(collToday[x.co]) || 0 }; });
    const pDone = pco.reduce((a, x) => a + Math.min(x.done, x.need), 0);
    // Cables: মে মাসের শেষে সব দোকান-বাকি তোলা
    const cEnd = `${pEnd.slice(0, 4)}-05-31`;
    const cStart = Number(f.dues_start_cables?.amount) || Number(aC.due) || 0;
    const cDone = Math.max(cStart - (Number(aC.due) || 0), 0);
    const cPerDay = cStart / Math.max(workdays(pStart, cEnd), 1);
    const cMonthly = cStart / Math.max(Number(cEnd.slice(5, 7)) + 12 * (Number(cEnd.slice(0, 4)) - Number(pStart.slice(0, 4))) - Number(pStart.slice(5, 7)) + (Number(pStart.slice(8, 10)) > 25 ? 0 : 1), 1);
    // শেষ দিনের পরের মাসগুলো: বিক্রি ধাপে ধাপে পরিকল্পনা থেকে, আদায় = সেই মাসের বিক্রি + পুরোনো বাকি এক মাসের বিক্রির সমান না হওয়া পর্যন্ত বাড়তি
    let projDues = Math.max(pco.reduce((a, x) => a + x.start, 0) - pNeed, 0);
    const after = Array.from({ length: 5 }, (_, k) => {
      const ym = addMonths(pEnd.slice(0, 7), k + 1);
      const st = step.find((r: any) => r.ym === ym) || stepEnd;
      const sales = st.light + st.trans;
      const extra = Math.min(100000, Math.max(projDues - sales, 0)); projDues -= extra;
      const collect = sales + extra;
      const deposit = st.light * (1 - mL) + st.trans * (1 - mT);
      const wd = Math.max(workdays(`${ym}-01`, monthEnd(ym)), 1);
      return { ym, light: st.light, trans: st.trans, sales, extra, collect, deposit, keep: sales - deposit, wd, perDay: collect / wd };
    });
    const plan = { pStart, pEnd, pNeed, pco, pDone, wdTotal, wdLeft, cEnd, cStart, cDone, cPerDay, cMonthly, after, sinceToday: today };
    const monthsToRecover = netMonthly > 0 ? Math.ceil(loss / netMonthly) : 0;
    return { s, f, b, loss, gap, fixed, avg6, last6, sum12, netMonthly, duesStart, duesNow, deadline, reduced, left, daysLeft, weeksLeft,
      cablePct, cableBigPct, discAvg, found, foundTotal, unexplained, risks, reduce, monthsToRecover, oldDue, mL, mT, avgSalesL, avgSalesT, shareL, horizons, startYm, months, salesFor, today, thisYm, step, stepEnd, L0, T0, tL, tT, tProfit, tNet, creditL, creditT, sideFor, plan };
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
  const shops: any[] = (d.shops || []).filter((x: any) => co === 'ALL' || x.company === co)
    .slice().sort((a: any, b: any) => oldFirst ? ((b.last_pay ? Number(b.days) : 99999) - (a.last_pay ? Number(a.days) : 99999)) || (Number(b.due) - Number(a.due)) : 0);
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
        {onGo && <button onClick={() => onGo('due_extra')} className="ml-auto border-2 border-rose-300 px-4 py-3 rounded-xl font-bold no-print text-sm">🎯 বাকি তোলা ও বাড়তি লাভ</button>}
        <button onClick={() => window.print()} className={`${onGo ? '' : 'ml-auto '}border px-5 py-3 rounded-xl font-bold no-print`}>🖨 প্রিন্ট</button>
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
          <div className="text-xs font-black text-slate-500">📅 ফ্যান বুকিং থেকে নেওয়া (লসে ধরা আছে)</div>
          <div className="text-4xl font-black text-amber-700">{tk(c.gap)}</div>
          <div className="text-xs text-slate-600 mt-1">দোকান দিয়েছে {tk(c.b.paid)} − কোম্পানিকে দিয়েছি {tk(c.b.company_paid)} − হাতে {tk(c.b.cash)} − ব্যাংকে {tk(c.b.bank)}</div>
          {c.deadline && <div className="text-xs font-bold text-slate-700 mt-1">{fdate(c.deadline)}-এর মধ্যে দোকানের বাকি তুলে পূরণ করতে হবে ({bn(c.daysLeft)} দিন বাকি)</div>}
          {(() => {
            // শীতের বুকিং (মালিকের কথা, ৩০ ডিসেম্বর): এই মাসেই কোম্পানিকে টাকা দিতে হবে
            const shopsLeft = Math.max((Number(c.b.total) || 0) - (Number(c.b.paid) || 0), 0);
            const coTotal = Number(d.figures?.booking_company_total?.amount) || 0;
            const coLeft = coTotal > 0 ? Math.max(coTotal - (Number(c.b.company_paid) || 0), 0) : 0;
            const end = c.deadline || '';
            const wd = end ? Math.max(workdays(d.today, end), 1) : 1;
            return (
              <div className="mt-2 pt-2 border-t border-amber-200 text-xs space-y-0.5">
                <div>📅 দোকানের কাছে বুকিংয়ের টাকা এখনো বাকি <b>{tk(shopsLeft)}</b> (মোট বুকিং {tk(c.b.total)}, দিয়েছে {tk(c.b.paid)}){end ? <>; {fdate(end)}-এর মধ্যে তুলতে দিনে প্রায় <b>{tk(shopsLeft / wd)}</b></> : null}</div>
                {coTotal > 0
                  ? <div>🏭 কোম্পানির বুকিং বিল {tk(coTotal)}, দেওয়া হয়েছে {tk(c.b.company_paid)}, <b className="text-rose-700">এখনো দিতে হবে {tk(coLeft)}</b>{end ? <>, দিনে প্রায় {tk(coLeft / wd)}</> : null}</div>
                  : <div>🏭 কোম্পানিকে এ পর্যন্ত দেওয়া {tk(c.b.company_paid)}। কোম্পানির মোট বুকিং বিল নিচের "অঙ্কগুলো" ঘরে লিখলে কত বাকি তা দেখাবে।</div>}
              </div>);
          })()}
        </div>
      </div>

      {/* 💰 আজ থেকে আদায় আর জমার টার্গেট */}
      {(() => { const p = c.plan; const late = c.today > p.pEnd; return (
        <div className="rounded-[2rem] border-2 border-emerald-300 bg-emerald-50 p-4 md:p-5 mb-4">
          <h3 className="text-lg font-black">💰 আদায় আর জমার টার্গেট ({fdate(p.pStart)} থেকে)</h3>
          <p className="text-sm mt-1">{late ? <>{fdate(p.pEnd)} পার হয়ে গেছে। নিচের মাসের টার্গেট ধরে চলুন।</> : <><b>{fdate(p.pEnd)}</b>-এর মধ্যে পুরোনো বাকি থেকে কমপক্ষে <b>{tk(p.pNeed)}</b> তুলতে হবে: বুকিংয়ের ঘাটতি {tk(c.gap)} আর এক মাসের খরচ {tk(c.fixed)}। দিনে গড়ে <b>{tk(p.pNeed / p.wdTotal)}</b> ({bn(p.wdTotal)} কাজের দিন, শুক্রবার ছুটি ধরে)। এই সময়ে নতুন মাল যা বিক্রি হবে, তার টাকা এর বাইরে আলাদা তুলতে হবে।</>}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
            {p.pco.map((x: any) => { const pr = x.need > 0 ? Math.min(x.done / x.need, 1) : 1; return (
              <div key={x.co} className="rounded-2xl bg-white border p-3">
                <div className="font-black">{x.co} এসআর</div>
                <div className="text-sm">পুরোনো বাকি থেকে তুলতে হবে <b>{tk(x.need)}</b>, দিনে <b>{tk(x.perDay)}</b></div>
                <div className="h-2 bg-slate-200 rounded-full mt-2"><div className="h-2 bg-emerald-600 rounded-full" style={{ width: `${Math.round(pr * 100)}%` }} /></div>
                <div className="text-xs mt-1">দোকান-বাকি কমেছে {tk(x.done)} · আর লাগবে <b>{tk(x.left)}</b>{!late && x.left > 0 ? <>, এখন থেকে দিনে {tk(x.leftPerDay)}</> : null}</div>
                <div className="text-xs text-slate-600">আজ উঠেছে {tk(x.todayColl)} · শুরু থেকে মোট উঠেছে {tk(x.collected)}</div>
                <div className="text-xs text-slate-600 mt-1">আগে ১৮০ দিনের বেশি পুরোনো {tk(x.a.d180)}, তারপর ৯০–১৮০ দিন {tk(x.a.d90)}, তারপর ৩০–৯০ দিন {tk(x.a.d30)}।</div>
              </div>); })}
          </div>
          <div className="text-sm mt-3 space-y-1">
            <div>🏦 <b>জমা:</b> এই টাকা থেকে {tk(c.gap)} কোম্পানিকে বুকিংয়ের টাকা হিসেবে দিতে হবে। দিলে পুঁজির পাতায় "বুকিংয়ের টাকা কোম্পানিকে জমা দিলাম" বোতামে লিখবেন, ধার কমবে। দোকান থেকে বুকিংয়ের যে টাকা আসবে, সেটা যেমন আসে তেমন কোম্পানিকে যাবে। বাকি {tk(c.fixed)} মাসের খরচ।</div>
            <div>🔌 <b>SQ Cables আলাদা:</b> দোকানের Cables বাকি {tk(p.cStart)} {fdate(p.cEnd)}-এর মধ্যে তুলতে হবে, মাসে প্রায় {tk(p.cMonthly)} (দিনে {tk(p.cPerDay)})। এর টাকা Cables কোম্পানির বাকি শোধে যাবে। এ পর্যন্ত কমেছে {tk(p.cDone)}।</div>
            <div>📒 <b>আপনার কাজ:</b> রোজ সন্ধ্যায় এই বাক্সে "আজ উঠেছে" দেখুন। কোনো এসআর দিনের টার্গেটের নিচে থাকলে নিচের "পুরোনো আগে" তালিকা থেকে দোকান ধরিয়ে দিন।</div>
          </div>
          <h4 className="font-black mt-4 mb-1">📅 তার পরের মাসগুলো</h4>
          <div className="overflow-x-auto">
            <table className="w-full text-sm bg-white rounded-xl">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="p-1">মাস</th><th>বিক্রির টার্গেট</th><th>আদায়ের টার্গেট</th><th>দিনে আদায়</th><th>কোম্পানিকে জমা</th><th>হাতে থাকে</th></tr></thead>
              <tbody>{p.after.map((r: any) => (
                <tr key={r.ym} className="border-b"><td className="p-1 font-bold">{ymName(r.ym)}</td>
                  <td>SQ Light {lakh(r.light)}<br />Transtec {lakh(r.trans)}</td>
                  <td className="font-black">{tk(r.collect)}{r.extra > 0 ? <div className="text-[11px] font-normal text-slate-500">বিক্রি + পুরোনো বাকি {tk(r.extra)}</div> : null}</td>
                  <td>{tk(r.perDay)}</td><td>{tk(r.deposit)}</td><td className={r.keep >= c.fixed ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}>{tk(r.keep)}</td></tr>))}</tbody>
            </table>
          </div>
          <div className="text-[11px] text-slate-600 mt-1">বিক্রির টার্গেট নিচের ধাপে ধাপে পরিকল্পনা থেকে। যে মাসে যত বিক্রি, অন্তত তত টাকা সেই মাসেই তুলতে হবে, তাহলে দোকান-বাকি আর বাড়বে না। কোম্পানিকে জমা মানে সেই মাসের মালের কেনা দাম (ক্রেডিট শোধ)। হাতে থাকে মানে লাভ, এখান থেকে মাসের খরচ {tk(c.fixed)} যায়; লাল হলে খরচ পুরো ওঠে না। পুরোনো বাকি থেকে বাড়তি যা ওঠে, তা দিয়ে কোম্পানির পুরোনো বাকি বা ধার শোধ করবেন।</div>
        </div>); })()}

      {/* সহকারীর পরামর্শ: এই মাসে যা করবেন */}
      {(() => {
        const h = c.horizons.find(x => x.key === hz) || c.horizons.find(x => x.key === '12') || c.horizons[0];
        const ym = c.startYm; const act = c.months.find((m: any) => m.ym === ym);
        const top3 = (d.shops || []).slice(0, 3).map((x: any) => `${x.name} (${tk(x.due)})`).join(', ');
        const tips: React.ReactNode[] = [
          <>{ymName(ym)}-এ <b>SQ Light {tk(h.key === 'step' ? c.step[0].light : h.light)}</b> আর <b>Transtec {tk(h.key === 'step' ? c.step[0].trans : h.trans)}</b> বিক্রি করতে হবে ({h.key === 'target' ? 'কোম্পানির টার্গেট' : h.key === 'step' ? 'ধাপে ধাপে পরিকল্পনার প্রথম মাস' : `${h.label} লস পূরণের হিসাবে`})।{act ? ` এ পর্যন্ত হয়েছে SQ Light ${tk(act.light_sales)}, Transtec ${tk(act.trans_sales)}।` : ` এখন গড়ে হচ্ছে SQ Light ${tk(c.avgSalesL)}, Transtec ${tk(c.avgSalesT)}।`}</>,
          c.left > 0 ? <>প্রতি সপ্তাহে দোকানের বাকি থেকে প্রায় <b>{tk(c.left / c.weeksLeft)}</b> তুলতে হবে, যাতে {fdate(c.deadline)}-এর মধ্যে বুকিংয়ের ঘাটতি {tk(c.left)} পূরণ হয়। আগে যাদের কাছে: {top3}।</> : <>বুকিংয়ের ঘাটতি পূরণ হয়ে গেছে ✅</>,
          <>কোনো মাল কেনা দামের নিচে বেচবেন না। কমিশনসহ ১০০ টাকায় SQ Light-এ গড় লাভ {(c.mL * 100).toFixed(1)} টাকা, Transtec-এ {(c.mT * 100).toFixed(1)} টাকা; ছাড় দিলে এই লাভ থেকেই যায়।</>,
          <>যে দোকান ৯০ দিনের বেশি টাকা দেয়নি, পুরনো বাকি না দিলে তাকে নতুন মাল বাকিতে দেবেন না (এমন বাকি মোট {tk(c.oldDue)})।</>,
        ];
        if (Number(d.stock_count?.pending_items) > 0) tips.push(<>Transtec-এর {bn(Number(d.stock_count.pending_items))}টা মাল গুনে স্টক মিলানো পাতায় বসান, লস প্রায় {tk(d.stock_count.pending_value)} পর্যন্ত কমতে পারে।</>);
        if (c.fixed > 0 && c.netMonthly < 0) { const first = c.step.find((r: any) => r.net >= 0); tips.splice(1, 0, <>এখন মাসে লাভ গড়ে {tk(c.avg6)}, কিন্তু খরচ {tk(c.fixed)}, তাই লস মাসে প্রায় {tk(-c.netMonthly)} করে বাড়ছে।{first ? ` নিচের ধাপে ধাপে পরিকল্পনা মানলে ${ymName(first.ym)} থেকে লস আর বাড়বে না।` : ''}</>); }
        if (!(c.fixed > 0)) tips.push(<>নিচে "মাসে বাঁধা খরচ" ঘরে বেতন, ভাড়া, বাসার খরচ লিখুন, তাহলে বিক্রির লক্ষ্য আসল খরচ ধরে হবে।</>);
        return (
          <div className="rounded-[2rem] border-2 border-emerald-400 bg-emerald-50 p-5 mb-4">
            <div className="font-black text-emerald-800 mb-2">🧑‍💼 সহকারীর পরামর্শ: এই মাসে যা করবেন</div>
            <ol className="list-decimal pl-5 space-y-1.5 text-sm">{tips.map((t, i) => <li key={i}>{t}</li>)}</ol>
          </div>);
      })()}

      {/* ২. লস কোথা থেকে */}
      <div className="mt-6"><MonthPlan /></div>
      <YearPlan d={d} />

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
        {Number(d.below_cost?.total) > 0 && <li className="rounded-2xl border-2 p-3">
          <b>৩. কেনা দামের নিচে বিক্রি বন্ধ করুন</b>
          <div className="text-sm mt-1">সবচেয়ে বেশি লস যে মালে: {(d.below_cost.items || []).map((i: any) => `${i.name} (${i.company}) ${tk(i.loss)}`).join(' · ')}</div>
        </li>}
        <li className="rounded-2xl border-2 p-3">
          <b>৪. রিপ্লেসের হিসাব শক্ত করুন</b>
          <div className="text-sm mt-1">গুদামে {bn(Number(d.replace?.now_pcs) || 0)} পিস খারাপ মাল কোম্পানিতে পাঠিয়ে ভালো মাল নিন। দোকানের {bn(Number(d.replace?.pending_pcs) || 0)} পিস দাবির ভালো মাল কোম্পানি ফেরত দিলে তবেই দোকানে দিন।</div>
        </li>
        {Number(d.stock_count?.pending_items) > 0 && <li className="rounded-2xl border-2 p-3">
          <b>৫. Transtec-এর {bn(Number(d.stock_count.pending_items))}টা মাল গুনে ফেলুন</b>
          <div className="text-sm mt-1">স্টক মিলানো পাতায় গোনা অঙ্ক বসালে লস প্রায় {tk(d.stock_count.pending_value)} পর্যন্ত কমতে পারে।</div>
          {onGo && <button onClick={() => onGo('stock_audit')} className="no-print underline text-xs font-bold">স্টক মিলানো খুলুন ➔</button>}
        </li>}
        <li className="rounded-2xl border-2 p-3">
          <b>৬. মাসের বাঁধা খরচ লিখে দিন</b>
          <div className="text-sm mt-1">{c.fixed > 0 ? `মাসে বাঁধা খরচ ধরা আছে ${tk(c.fixed)}।` : 'বেতন, ভাড়া, বাসার খরচ এখনো লেখা হয়নি, তাই নিচের মাসিক লাভ খরচ বাদ না দিয়ে দেখাচ্ছে।'} নিচের "অঙ্কগুলো" অংশে বদলাতে পারবেন।</div>
        </li>
      </ol>

      {/* ৪. মাসিক আয় আর লক্ষ্য */}
      <h3 className="text-lg font-black mt-6 mb-2">📈 SQ Light আর Transtec থেকে মাসে কত আয় হচ্ছে</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">মাস</th><th>SQ Light বিক্রি</th><th>লাভ</th><th>Transtec বিক্রি</th><th>লাভ</th><th>খরচ</th><th>মোট লাভ</th></tr></thead>
          <tbody>{c.last6.map((m: any) => (
            <tr key={m.ym} className="border-b"><td className="py-1 font-bold">{ymName(m.ym)}</td><td>{tk(m.light_sales)}</td><td>{tk(m.light)}</td><td>{tk(m.trans_sales)}</td><td>{tk(m.trans)}</td><td>{tk(m.exp)}</td><td className="font-black">{tk(Number(m.light) + Number(m.trans) - Number(m.exp))}</td></tr>))}</tbody>
        </table>
      </div>
      <div className="text-sm mt-2">শেষ ৬ মাসে গড়ে মাসে লাভ <b>{tk(c.avg6)}</b>{c.fixed > 0 && <> − বাঁধা খরচ {tk(c.fixed)} = আসল আয় <b>{tk(c.netMonthly)}</b></>}।
        {c.netMonthly > 0 ? <> এই হারে লস পূরণে প্রায় <b>{bn(c.monthsToRecover)} মাস</b> লাগবে{c.fixed > 0 ? '' : ' (বাঁধা খরচ বাদ দিলে আরও বেশি)'}।</> : <> এখনকার বিক্রিতে মাসের খরচ পুরো ওঠে না, তাই লস মাসে প্রায় <b className="text-rose-600">{tk(-c.netMonthly)}</b> করে বাড়ছে।</>}
        {c.fixed > 0 && c.f.monthly_fixed_cost?.note && <div className="text-[11px] text-slate-500">মাসের খরচ: {c.f.monthly_fixed_cost.note}</div>}
      </div>
      <div className="text-[11px] text-slate-500">লাভ মানে কমিশনসহ লাভ (লাভ-লোকসান পাতার নিয়ম)। গত ১২ মাসে ১০০ টাকা বিক্রিতে SQ Light-এ লাভ {(c.mL * 100).toFixed(1)} টাকা, Transtec-এ {(c.mT * 100).toFixed(1)} টাকা। Cables এই হিসাবে নেই।</div>

      {/* ধাপে ধাপে পরিকল্পনা */}
      <div className="rounded-[2rem] border-2 border-emerald-300 p-5 mt-6">
        <h3 className="text-lg font-black text-emerald-800 mb-1">🪜 ধাপে ধাপে পরিকল্পনা (আস্তে আস্তে লস কমানো)</h3>
        <p className="text-xs text-slate-600 mb-2">এখন ব্যবসায় আছে {tk(c.s.net_worth)}। এই টাকা আর কোম্পানির মাসের ক্রেডিট দিয়ে বিক্রি ধাপে ধাপে বাড়ানো: প্রথম ৩ মাসে কোম্পানির টার্গেটে ওঠা, পরের ৩ মাসে টার্গেটের চেয়ে ২০% বেশি, তারপর সেটা ধরে রাখা।</p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">মাস</th><th>SQ Light বিক্রি</th><th>Transtec বিক্রি</th><th>লাভ</th><th>খরচ বাদে</th><th>শুরু থেকে মোট</th></tr></thead>
            <tbody>{c.step.map((r: any) => (
              <tr key={r.ym} className="border-b"><td className="py-1 font-bold">{ymName(r.ym)}</td><td>{tk(r.light)}</td><td>{tk(r.trans)}</td><td>{tk(r.profit)}</td>
                <td className={r.net >= 0 ? 'text-emerald-700 font-bold' : 'text-rose-600'}>{tk(r.net)}</td>
                <td className={r.cum >= 0 ? 'text-emerald-700 font-black' : 'text-rose-600 font-black'}>{r.cum >= 0 ? `লস ${tk(r.cum)} কমেছে` : `লস ${tk(-r.cum)} বেড়েছে`}</td></tr>))}</tbody>
          </table>
        </div>
        <div className="text-sm mt-2">
          {(() => { const first = c.step.find((r: any) => r.net >= 0); return first ? <>এভাবে চললে <b>{ymName(first.ym)}</b> থেকে লস আর বাড়বে না। </> : <>এই ধাপেও মাসের খরচ পুরো ওঠে না, খরচ কমাতে বা বিক্রি আরও বাড়াতে হবে। </>; })()}
          ১২ মাস পরে লস প্রায় <b>{c.stepEnd.cum >= 0 ? `${tk(c.stepEnd.cum)} কমবে` : `${tk(-c.stepEnd.cum)} বাড়বে`}</b>। তারপর থেকে বিক্রি এভাবে থাকলে মাসে প্রায় {tk(c.stepEnd.net)} করে কমবে।
        </div>
        <div className="text-[11px] text-slate-500 mt-1">লস এর চেয়ে দ্রুত কমাতে হলে পাশের ব্যবসা বা নতুন আয় লাগবে। নিচে দ্রুত পূরণের হিসাবও আছে, শুধু তুলনার জন্য।</div>
      </div>

      {c.tL + c.tT > 0 && (() => {
        const ym = c.startYm; const act = c.months.find((m: any) => m.ym === ym);
        const pay = c.creditL + c.creditT;
        const collectMonth = pay + c.fixed + (ym === (c.deadline || '').slice(0, 7) || ym === c.thisYm ? c.left : 0);
        return (
          <div className="rounded-[2rem] border-2 border-indigo-300 bg-indigo-50 p-5 mt-6">
            <h3 className="text-lg font-black text-indigo-800 mb-2">🏭 কোম্পানির টার্গেট ধরে প্রতি মাসের সিস্টেম</h3>
            <ol className="list-decimal pl-5 space-y-1.5 text-sm">
              <li><b>বিক্রি:</b> SQ Light {tk(c.tL)} আর Transtec {tk(c.tT)}, দুটোই পুরো করতে হবে।{act ? ` ${ymName(ym)}-এ এ পর্যন্ত SQ Light ${tk(act.light_sales)} (${Math.round(Number(act.light_sales) / c.tL * 100)}%), Transtec ${tk(act.trans_sales)} (${Math.round(Number(act.trans_sales) / c.tT * 100)}%)।` : ` এখন গড়ে হচ্ছে SQ Light ${tk(c.avgSalesL)}, Transtec ${tk(c.avgSalesT)}।`}</li>
              <li><b>কোম্পানি থেকে ক্রেডিটে মাল:</b> টার্গেটের মাল কেনা দামে প্রায় SQ Light {tk(c.creditL)} আর Transtec {tk(c.creditT)}, মোট {tk(pay)}। নিলে কোম্পানির খাতায় "ক্রেডিট নিলাম" লিখবেন।</li>
              <li><b>দোকান থেকে তুলতে হবে:</b> মাসে অন্তত {tk(collectMonth)} (কোম্পানির টাকা {tk(pay)} + মাসের খরচ {tk(c.fixed)}{collectMonth > pay + c.fixed ? ` + বুকিংয়ের ঘাটতি ${tk(c.left)}` : ''}), মানে সপ্তাহে প্রায় {tk(collectMonth / 4.3)}। না উঠলে কোম্পানির দেনা বাড়বে।</li>
              <li><b>লাভ:</b> টার্গেট পূরণ হলে কমিশনসহ লাভ আসবে প্রায় {tk(c.tProfit)}, খরচ {tk(c.fixed)}। {c.tNet >= 0 ? <>হাতে থাকবে {tk(c.tNet)}, এতে লস পূরণে লাগবে প্রায় {bn(c.tNet > 0 ? Math.ceil(c.loss / c.tNet) : 0)} মাস।</> : <>তবুও মাসে {tk(-c.tNet)} ঘাটতি থাকবে, তাই শুধু টার্গেট দিয়ে লস কমবে না।</>}</li>
              <li><b>পাশের ব্যবসা থেকে দরকার:</b> লস ২ বছরে পূরণ করতে মাসে প্রায় {tk(c.sideFor(24))}, ৩ বছরে {tk(c.sideFor(36))} লাভ পাশের ব্যবসা থেকে আসতে হবে।</li>
            </ol>
          </div>);
      })()}

      <h3 className="text-lg font-black mt-6 mb-2">🧭 দ্রুত পূরণ করতে চাইলে মাসে কত বিক্রি লাগবে (তুলনার জন্য)</h3>
      <p className="text-xs text-slate-500 mb-2">কত দিনে লস পূরণ করতে চান তা বেছে নিন। বিক্রি কেনা দামের নিচে না হলে আর কোম্পানি কমিশন ঠিকমতো দিলে এই হিসাব খাটবে।{c.fixed > 0 ? ` মাসের বাঁধা খরচ ${tk(c.fixed)}-ও এর মধ্যে ধরা।` : ' মাসের বাঁধা খরচ এখনো লেখা হয়নি, লিখলে লক্ষ্য বাড়বে।'}</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">কত দিনে</th><th>মাসে লাভ (দরকার / আসবে)</th><th>SQ Light বিক্রি</th><th>Transtec বিক্রি</th><th className="no-print"></th></tr></thead>
          <tbody>{c.horizons.map(h => (
            <tr key={h.key} className={`border-b ${hz === h.key ? 'bg-emerald-50 font-bold' : ''}`}><td className="py-1">{h.label}{h.key === 'target' && <div className="text-[10px] text-slate-500">খরচ বাদে {c.tNet >= 0 ? `হাতে থাকবে ${tk(c.tNet)}` : `ঘাটতি ${tk(-c.tNet)}`}</div>}</td><td>{tk(h.profit)}</td><td>{tk(h.light)}</td><td>{tk(h.trans)}</td>
              <td className="no-print">{hz !== h.key && <button onClick={() => setHz(h.key)} className="border px-2 py-1 rounded-lg text-xs">এটা ধরুন</button>}</td></tr>))}
            <tr className="text-xs text-slate-500"><td className="py-1">এখন গড়ে হচ্ছে</td><td>{tk(c.avg6)}</td><td>{tk(c.avgSalesL)}</td><td>{tk(c.avgSalesT)}</td><td></td></tr>
          </tbody>
        </table>
      </div>
      {(() => { const h = c.horizons.find(x => x.key === hz) || c.horizons.find(x => x.key === '12') || c.horizons[0]; return (
        h.key === 'target' ? null : <div className="text-xs text-slate-600 mt-1">দুটো কোম্পানি এখনকার ভাগে (SQ Light {Math.round(c.shareL * 100)}%, Transtec {Math.round((1 - c.shareL) * 100)}%) ধরে হিসাব। শুধু SQ Light দিয়ে করতে চাইলে মাসে {tk(h.onlyL)} বিক্রি, শুধু Transtec দিয়ে করলে {tk(h.onlyT)}।</div>); })()}

      {(() => {
        const h = c.horizons.find(x => x.key === hz) || c.horizons.find(x => x.key === '12') || c.horizons[0];
        const rows: string[] = []; for (let k = 0; k < Math.min(h.n || 12, 12); k++) rows.push(addMonths(c.startYm, k));
        return <>
          <h3 className="text-lg font-black mt-6 mb-2">🎯 মাসে মাসে লক্ষ্য ({h.key === 'step' ? 'ধাপে ধাপে' : h.label})</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">মাস</th><th>বাকি থেকে তুলতে হবে</th><th>SQ Light বিক্রি লক্ষ্য</th><th>Transtec বিক্রি লক্ষ্য</th><th>আসলে হলো</th></tr></thead>
              <tbody>{rows.map((ym, i) => {
                const act = c.months.find((m: any) => m.ym === ym);
                const collect = i === 0 ? c.left : (i === 1 || i === 2) ? c.oldDue / 2 : 0;
                const note = i === 0 ? 'বুকিংয়ের ঘাটতি পূরণ' : (i === 1 || i === 2) ? '৯০ দিনের পুরনো বাকির অর্ধেক' : '';
                return (
                  <tr key={ym} className="border-b align-top"><td className="py-1 font-bold">{ymName(ym)}{ym === c.thisYm && <div className="text-[10px] text-emerald-700">চলতি মাস</div>}</td>
                    <td>{collect > 0 ? <>{tk(collect)}<div className="text-[10px] text-slate-500">{note}</div></> : '—'}</td>
                    <td>{tk(h.key === 'step' ? c.step[i].light : h.light)}</td><td>{tk(h.key === 'step' ? c.step[i].trans : h.trans)}</td>
                    <td>{act ? <><div className={Number(act.light_sales) >= (h.key === 'step' ? c.step[i].light : h.light) ? 'text-emerald-700' : 'text-rose-600'}>SQ Light {tk(act.light_sales)}</div><div className={Number(act.trans_sales) >= (h.key === 'step' ? c.step[i].trans : h.trans) ? 'text-emerald-700' : 'text-rose-600'}>Transtec {tk(act.trans_sales)}</div></> : '—'}</td></tr>);
              })}</tbody>
            </table>
          </div>
        </>;
      })()}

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
        <span className="mx-1" />
        <button onClick={() => setOldFirst(true)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${oldFirst ? 'bg-rose-600 text-white' : 'border'}`}>⏳ পুরোনো আগে</button>
        <button onClick={() => setOldFirst(false)} className={`px-3 py-1.5 rounded-xl text-xs font-black ${!oldFirst ? 'bg-slate-900 text-white' : 'border'}`}>বড় বাকি আগে</button>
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
      <div className="text-[11px] text-slate-500 mt-1">{oldFirst ? 'যে দোকান সবচেয়ে বেশি দিন টাকা দেয়নি সে আগে।' : 'বেশি বাকি আর অনেক দিন টাকা না দেওয়া, দুটো মিলিয়ে সাজানো।'} তালিকায় বাকির হিসাবে বড় দোকানগুলো আছে, ৫০০ টাকার কম বাকি নেই।</div>

      {/* ৬. অঙ্কগুলো */}
      <h3 className="text-lg font-black mt-6 mb-2">✏️ অঙ্কগুলো (দরকার হলে বদলান)</h3>
      <div className="rounded-2xl border-2 p-3">
        {['target_light', 'target_trans', 'monthly_fixed_cost', 'target_cables', 'trans_company_owed', 'booking_company_total', 'collect_need', 'booking_company_paid', 'booking_cash', 'booking_bank', 'gap_deadline'].map(figBox)}
        <div className="text-[11px] text-slate-500 mt-2">বুকিংয়ের তিনটা অঙ্ক আপনার ২৯ ডিসেম্বরের কথা থেকে বসানো। কোম্পানিকে আরও টাকা দিলে "কোম্পানিকে দিয়েছি" বাড়ান আর হাতের/ব্যাংকের অঙ্ক কমান। বদলালে আগের অঙ্ক ইতিহাসে থেকে যায়।</div>
      </div>
    </div>
  );
};

export default LossRecovery;
