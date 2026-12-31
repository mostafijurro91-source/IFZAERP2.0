import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// 📅 ২০২৭ সালের পুরো বছরের পরিকল্পনা (মালিকের কথা, ৩১ ডিসেম্বর):
// "পুরা বছরের হিসাবই করতে হবে অগ্রিম, এগুলো দিয়ে 10 লাখ টাকা লাভ বের করতে হবে।"
// "জুন জুলাই পর্যন্ত কেবল আছে … 10,55,000 টাকার করে মাল নিব প্রতি মাসে।"
// ধরে নেওয়া: SQ Light ও Transtec-এর মাসের টার্গেট = বিক্রি; স্বাভাবিক লাভ গত ছয় মাসের গড় (Light ~৭.৫%, Transtec ~১০%);
// Cables জানুয়ারি–জুন, বিক্রিতে লাভ প্রায় শূন্য (গত ছয় মাসে গড়ে সামান্য লস), কোম্পানির অফার: বছরে ৪% (টার্নওভার ৪৮ লাখ পার হলে),
// মাসে ২% শুধু ১০.৬৫ লাখ টার্গেট পূরণ হলে। ঈদের ছুটি সরকারি তালিকা থেকে (চাঁদ দেখে বদলাতে পারে)।
const tk = (n: any) => { const v = Number(n) || 0; return (v < 0 ? '−৳' : '৳') + Math.abs(Math.round(v)).toLocaleString('en-IN'); };
const lakh = (n: number) => (n / 100000).toFixed(n >= 1000000 ? 1 : 2) + ' লাখ';
const MN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
// সরকারি ছুটির তালিকা ২০২৭ (চাঁদ দেখে বদলাতে পারে): ঈদুল ফিতর ৮–১২ মার্চ, ঈদুল আজহা ১৫–২০ মে
const HOLI: Record<number, { days: string[]; name: string }> = {
  2: { days: ['2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12'], name: 'ঈদুল ফিতর' },
  4: { days: ['2027-05-15', '2027-05-16', '2027-05-17', '2027-05-18', '2027-05-19', '2027-05-20'], name: 'ঈদুল আজহা' },
};

const workdays = (y: number, m: number) => {
  const hol = new Set(HOLI[m]?.days || []); let n = 0;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  for (let d = 1; d <= last; d++) {
    const dt = new Date(Date.UTC(y, m, d)); const iso = dt.toISOString().slice(0, 10);
    if (dt.getUTCDay() !== 5 && !hol.has(iso)) n++;
  }
  return n;
};

export const YearPlan: React.FC<{ d: any }> = ({ d }) => {
  const [open, setOpen] = useState(true);
  // কোম্পানি থেকে মাল: মাস ধরে লক্ষ্য-বনাম-আসল বাক্সের একই নিয়ম (গুদামের মাল আর বিক্রির গতি ধরে)
  const [buyPlan, setBuyPlan] = useState<Record<number, number>>({});
  useEffect(() => {
    Promise.all(Array.from({ length: 12 }, (_, i) => supabase.rpc('ifza_month_plan', { p_ym: `2027-${String(i + 1).padStart(2, '0')}` })))
      .then(rs => { const o: Record<number, number> = {}; rs.forEach((r: any, i) => { if (r?.data?.companies) o[i] = r.data.companies.reduce((a: number, c: any) => a + (Number(c.buy_target) || 0), 0); }); setBuyPlan(o); })
      .catch(() => {});
  }, []);
  const f = d.figures || {};
  const num = (k: string, def = 0) => (f[k]?.amount != null ? Number(f[k].amount) : def);
  const Y = 2027;
  const tL = num('target_light', 550000), tT = num('target_trans', 300000), fixed = num('monthly_fixed_cost', 69000);
  const goal = num('dx_year_target', 1000000);
  const rL = 0.075, rT = 0.10;
  // Cables: মালিকের কথায় মাসে ১০,৬৫,০০০ (২% মাসিক অফারের টার্গেট), জুন পর্যন্ত; "অঙ্কগুলো" ঘরে বদলানো যায়
  const cBuy = num('target_cables', 1065000), cTarget = 1065000, cYearPct = 0.04, cMonthPct = 0.02;
  const cEnd = f.target_cables?.on_date ? new Date(f.target_cables.on_date).getMonth() + 1 : 6;
  const cMonths = Math.max(Math.min(cEnd, 12), 0);
  const ag = (co: string) => (d.aging || []).find((a: any) => a.company === co) || {};
  const oldDue = (Number(ag('SQ Light').due) || 0) + (Number(ag('Transtec').due) || 0);
  const cablesDue = Number(ag('SQ Cables').due) || 0;
  const bk = d.booking || {}; const bookLeft = Math.max((Number(bk.total) || 0) - (Number(bk.paid) || 0), 0);
  const janOld = num('collect_need', 480000);
  const restOld = Math.max(oldDue - janOld, 0);

  const rows = MN.map((name, m) => {
    const wd = workdays(Y, m);
    const sales = tL + tT;
    const cab = m < cMonths;
    const cSales = cab ? cBuy : 0; // বিক্রিতে লাভ প্রায় শূন্য, তাই বিক্রি ≈ কেনা দাম
    const normal = tL * rL + tT * rT;
    const cOffer = cab ? cBuy * cYearPct + (cBuy >= cTarget ? cBuy * cMonthPct : 0) : 0;
    const buy = buyPlan[m] != null ? buyPlan[m] : tL * (1 - rL) + tT * (1 - rT) + (cab ? cBuy : 0);
    let collect = sales + cSales;
    if (m === 0) collect += janOld + bookLeft;
    else if (m >= 1 && m <= 5) collect += restOld / 5;
    if (m < 5) collect += cablesDue / 5; // Cables-এর পুরোনো বাকি মের মধ্যে
    return { name, m, wd, hol: HOLI[m]?.name, tL, tT, sales, cSales, normal, cOffer, buy, collect, fixed };
  });
  const sum = (k: string) => rows.reduce((a, r: any) => a + (Number(r[k]) || 0), 0);
  const baseProfit = sum('normal') + sum('cOffer') - sum('fixed');
  const extraNeed = Math.max(goal - baseProfit, 0);
  const salesLT = sum('sales');
  const extraPct = salesLT > 0 ? extraNeed / salesLT * 100 : 0;
  const with2 = cBuy < cTarget ? (cTarget * (cYearPct + cMonthPct) - cBuy * cYearPct) * cMonths : 0;

  return (
    <div className="mt-6 rounded-2xl border-2 border-indigo-200 bg-indigo-50/50 p-4">
      <button onClick={() => setOpen(!open)} className="w-full flex justify-between items-center text-left">
        <b className="text-base">📅 ২০২৭ সালের পুরো বছরের পরিকল্পনা: {lakh(goal)} লাভ</b><span className="text-xs">{open ? '▲' : '▼'}</span>
      </button>
      {open && (<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-3 text-sm">
          <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">বছরে বিক্রি (Light + Transtec)</p><p className="font-black">{lakh(salesLT)}</p></div>
          <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">Cables কেনা (জানু–{MN[cMonths - 1] || 'জুন'})</p><p className="font-black">{lakh(cBuy * cMonths)}</p></div>
          <div className="p-2 rounded-xl bg-white border"><p className="text-[11px] text-slate-500">স্বাভাবিক লাভ + Cables অফার − খরচ</p><p className="font-black">{tk(baseProfit)}</p></div>
          <div className="p-2 rounded-xl bg-white border-2 border-rose-300"><p className="text-[11px] text-slate-500">বাড়তি লাভ লাগবে</p><p className="font-black text-rose-700">{tk(extraNeed)}</p><p className="text-[11px]">মেমোতে ETP-র উপরে গড়ে {extraPct.toFixed(1)}%</p></div>
        </div>
        {with2 > 0 && <p className="text-xs mt-2 font-bold text-amber-800">Cables মাসে {tk(cBuy)} নিলে ২% মাসিক অফার পাবেন না (টার্গেট {tk(cTarget)})। {tk(cTarget)} করে নিলে ছয় মাসে প্রায় {tk(with2)} বেশি অফার আসবে, বাড়তি লাভের চাপ সেই পরিমাণ কমবে।</p>}
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-xs bg-white rounded-xl">
            <thead><tr className="text-left text-slate-500 border-b">
              <th className="p-2">মাস</th><th className="p-2">কাজের দিন</th><th className="p-2">বিক্রি (Light + Transtec)</th><th className="p-2">দিনে বিক্রি</th>
              <th className="p-2">Cables কেনা</th><th className="p-2">তুলতে হবে</th><th className="p-2">কোম্পানি থেকে মাল (কেনা দামে)</th><th className="p-2">স্বাভাবিক লাভ + অফার</th><th className="p-2">বাড়তি লাভ লাগবে</th>
            </tr></thead>
            <tbody>{rows.map(r => (
              <tr key={r.m} className="border-b">
                <td className="p-2 font-bold">{r.name}{r.hol ? <div className="text-[10px] font-normal text-amber-700">{r.hol}-এর ছুটি বাদ</div> : null}</td>
                <td className="p-2">{r.wd}</td>
                <td className="p-2">{tk(r.sales)}<div className="text-[10px] text-slate-500">Light {tk(r.tL)} · Transtec {tk(r.tT)}</div></td>
                <td className="p-2">{tk(r.sales / Math.max(r.wd, 1))}</td>
                <td className="p-2">{r.cSales ? tk(r.cSales) : '—'}</td>
                <td className="p-2 font-bold">{tk(r.collect)}<div className="text-[10px] font-normal text-slate-500">দিনে {tk(r.collect / Math.max(r.wd, 1))}</div></td>
                <td className="p-2">{tk(r.buy)}</td>
                <td className="p-2">{tk(r.normal + r.cOffer)}</td>
                <td className="p-2 text-rose-700 font-bold">{tk(extraNeed / 12)}</td>
              </tr>))}
              <tr className="font-black bg-slate-50"><td className="p-2">মোট</td><td className="p-2">{sum('wd')}</td><td className="p-2">{tk(salesLT)}</td><td className="p-2"></td><td className="p-2">{tk(sum('cSales'))}</td><td className="p-2">{tk(sum('collect'))}</td><td className="p-2">{tk(sum('buy'))}</td><td className="p-2">{tk(sum('normal') + sum('cOffer'))}</td><td className="p-2">{tk(extraNeed)}</td></tr>
            </tbody>
          </table>
        </div>
        <ul className="text-[11px] text-slate-600 mt-3 space-y-1 list-disc ml-4">
          <li>কোম্পানি থেকে মাল: গুদামে প্রায় এক মাসের বিক্রির মাল রেখে বাকিটা আগে বিক্রি, কম পড়লে তবেই কেনা (বিক্রির আসল গতি ধরে, বিক্রি বাড়লে কেনা বাড়বে)। Transtec-এর গুদামে অনেক মাল, তাই এখন কেনা নেই।</li>
          <li>বিক্রি = কোম্পানির মাসের টার্গেট (উপরের "অঙ্কগুলো" ঘরে বদলালে এখানেও বদলাবে)। স্বাভাবিক লাভ গত ছয় মাসের গড়: Light প্রায় ৭.৫%, Transtec প্রায় ১০%।</li>
          <li>Cables জানুয়ারি–জুন মাসে {tk(cBuy)} করে কেনা। বিক্রির দামে লাভ প্রায় শূন্য (গত ছয় মাসে গড়ে সামান্য লস), তাই লাভ শুধু কোম্পানির অফার: বছরে ৪%, আর মাসে ২% শুধু টার্গেট পূরণ হলে। জুলাই থেকে Cables নিজের মতো বিক্রি, এই হিসাবের বাইরে।</li>
          <li>তুলতে হবে = সে মাসের বিক্রির টাকা + জানুয়ারিতে পুরোনো বাকি {tk(janOld)} আর দোকানের বুকিং বাকি {tk(bookLeft)} + ফেব্রুয়ারি–জুন বাকি পুরোনো বাকি সমান ভাগে + Cables-এর পুরোনো বাকি মের মধ্যে।</li>
          <li>লক্ষ্য {tk(goal)} = সব খরচ বাদে হাতে থাকা লাভ। মাসের খরচ {tk(fixed)} ধরা। কাজের দিন শুক্রবার আর দুই ঈদের ছুটি বাদে; দুর্গাপূজা শনি-রবি (৯–১০ অক্টোবর), ধরা হয়নি।</li>
        </ul>
      </>)}
    </div>
  );
};

export default YearPlan;
