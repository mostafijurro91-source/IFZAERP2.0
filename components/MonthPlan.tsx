import React, { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

// 🗓️ এ মাসের লক্ষ্য বনাম আসল (মালিকের কথা, ৩১ ডিসেম্বর: "লক্ষ্যমাত্রা সেট করো … কোম্পানি থেকে কত টাকার মাল নিব,
// কত টাকা বিক্রি করে তুলতে হবে এবং কত টাকা বাকি তুলতে হবে … প্রতি মাসে")। শুধু অ্যাডমিন।
const tk = (n: any) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const MN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const KEY: Record<string, string> = { 'SQ Light': 'light', Transtec: 'trans', 'SQ Cables': 'cables' };
const thisYm = () => { const d = new Date(Date.now() + 6 * 3600000); const ym = d.toISOString().slice(0, 7); return ym < '2027-01' ? '2027-01' : ym; };
const addYm = (ym: string, n: number) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };

const Row: React.FC<{ label: string; target: number; got: number; expect: number; tone?: string; extra?: React.ReactNode }> = ({ label, target, got, expect, tone = 'bg-emerald-500', extra }) => {
  const p = target > 0 ? Math.min(got / target, 1) * 100 : 0;
  const behind = target > 0 && got < target * expect - 1;
  return (
    <div className="py-1.5">
      <div className="flex justify-between gap-2 flex-wrap text-xs"><b>{label}</b>
        <span>লক্ষ্য <b>{tk(target)}</b> · হয়েছে <b className={behind ? 'text-rose-700' : 'text-emerald-700'}>{tk(got)}</b>{target > got ? <> · আর {tk(target - got)}</> : ' ✓'}</span></div>
      <div className="relative h-2 rounded-full bg-slate-200 overflow-hidden mt-1">
        <div className={`h-full ${tone}`} style={{ width: `${p}%` }} />
        {expect > 0 && expect < 1 && <div className="absolute top-0 h-full w-0.5 bg-slate-700" style={{ left: `${expect * 100}%` }} title="আজ পর্যন্ত যতটা হওয়ার কথা" />}
      </div>
      {extra}
    </div>);
};

export const MonthPlan: React.FC = () => {
  const [ym, setYm] = useState(thisYm());
  const [d, setD] = useState<any>(null);
  const [edit, setEdit] = useState<{ k: string; v: string } | null>(null);
  const load = () => supabase.rpc('ifza_month_plan', { p_ym: ym }).then(({ data }) => setD(data || null));
  useEffect(() => { load(); }, [ym]);
  if (!d) return null;
  const cos: any[] = d.companies || [];
  const expect = d.workdays > 0 ? Math.min((d.workdays_done || 0) / d.workdays, 1) : 0;
  const salesT = cos.reduce((a, c) => a + Number(c.sales_target || 0), 0);
  const collT = salesT + Number(d.old_due_target || 0) + Number(d.cables_due_target || 0);
  const collGot = cos.reduce((a, c) => a + Number(c.collected || 0), 0);
  const [y, m] = ym.split('-').map(Number);
  const save = async (k: string) => {
    const v = Number(String(edit?.v || '').replace(/[,\s৳]/g, ''));
    if (!Number.isFinite(v) || v < 0) return alert('শুধু টাকার অঙ্ক লিখুন');
    const { error } = await supabase.rpc('ifza_recovery_figure_save', { p_key: k, p_amount: v, p_date: null, p_note: null });
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setEdit(null); load();
  };
  return (
    <div className="rounded-2xl border-2 border-indigo-300 bg-white p-4 mb-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <b className="text-base">🗓️ {MN[m - 1]} {y}: মাসের লক্ষ্য বনাম আসল</b>
        <div className="flex gap-1 text-xs">
          <button onClick={() => setYm(addYm(ym, -1))} className="border rounded-lg px-2 py-1">‹ আগের মাস</button>
          <button onClick={() => setYm(addYm(ym, 1))} className="border rounded-lg px-2 py-1">পরের মাস ›</button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 mt-1">কাজের দিন {d.workdays}টা (শুক্রবার বাদ), পার হয়েছে {d.workdays_done}টা। দাগের কালো রেখা = আজ পর্যন্ত যতটা হওয়ার কথা।</p>

      <p className="text-xs font-black text-indigo-800 mt-3">১. বিক্রি</p>
      {cos.map(c => <Row key={'s' + c.company} label={`${c.company} (দিনে ${tk(c.per_day)})`} target={Number(c.sales_target)} got={Number(c.sold)} expect={expect} tone="bg-sky-500" />)}

      <p className="text-xs font-black text-indigo-800 mt-3">২. কোম্পানি থেকে মাল নেওয়া (কেনা দামে)</p>
      <p className="text-[10px] text-slate-500">এ মাসে শুধু কম পড়া মাল (স্টক পাতার "📦 অর্ডার দিতে হবে" তালিকা)। পরের মাসগুলোর অঙ্ক আন্দাজ: গুদামে প্রায় এক মাসের মাল রেখে বাকিটা আগে বিক্রি। Cables কোম্পানির ২% অফারের জন্য মাসের লক্ষ্যই।</p>
      {cos.map(c => { const k = `bought_${ym}_${KEY[c.company]}`; return (
        <Row key={'b' + c.company} label={`${c.company}${c.company !== 'SQ Cables' ? ` · গুদামে এখন ${tk(c.stock)}` : ''}`} target={Number(c.buy_target)} got={Number(c.bought || 0)} expect={expect} tone="bg-amber-500"
          extra={edit?.k === k
            ? <div className="flex gap-1 mt-1"><input autoFocus value={edit.v} onChange={e => setEdit({ k, v: e.target.value })} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-32 text-right text-xs font-black" /><button onClick={() => save(k)} className="bg-indigo-600 text-white px-3 py-1 rounded-lg text-xs font-black">সেভ</button><button onClick={() => setEdit(null)} className="border px-3 py-1 rounded-lg text-xs">না</button></div>
            : <div className="flex flex-wrap items-center gap-2">
                {Number(c.buy_target) === 0 && c.company !== 'SQ Cables' && <span className="text-[11px] font-bold text-emerald-700">এ মাসে কম পড়া মাল নেই, গুদামের মাল আগে বিক্রি করুন{c.company === 'Transtec' ? '; Transtec-এর বাকি তুলে তবেই নতুন মাল' : ''}</span>}
                <button onClick={() => setEdit({ k, v: String(c.bought || '') })} className="text-[11px] font-bold text-indigo-700 mt-0.5">✏️ এ মাসে কত মাল নিলেন লিখুন</button></div>} />); })}

      <p className="text-xs font-black text-indigo-800 mt-3">৩. টাকা তোলা</p>
      {d.collect_target ? (
        <Row label={`বুকিং বাদে নগদ আদায়: বিক্রির সমান + পুরোনো বাকি (দিনে ${tk(d.collect_target.per_day)})`} target={Number(d.collect_target.target)} got={Number(d.collect_target.collected)} expect={expect}
          extra={<p className="text-[10px] text-slate-500">এ মাসে বিক্রি {tk(d.collect_target.sold)}{Number(d.collect_target.sold) < Number(d.collect_target.prev_sales) ? ` (গত মাসের বিক্রি ${tk(d.collect_target.prev_sales)} এর চেয়ে কম, তাই গত মাসেরটা ধরা)` : ''} + পুরোনো বাকি থেকে {tk(d.collect_target.plus)}। বিক্রি বাড়লে লক্ষ্যও বাড়বে; SR-দের রুটের অঙ্ক এই লক্ষ্য অনুযায়ী।</p>} />
      ) : null}
      {d.collect_target && (d.collect_target.companies || []).map((g: any) => { const c = cos.find(x => x.company === g.company); return (
        <Row key={'ct' + g.company} label={`${g.sr || g.company} (${g.company}): বিক্রির সমান ${tk(Math.max(Number(g.sold), Number(g.prev_sales)))} + পুরোনো বাকির ভাগ ${tk(g.plus)}`} target={Number(g.target)} got={Number(c?.collected || 0)} expect={expect} tone="bg-amber-500" />); })}
      {!d.collect_target && (
      <Row label="বিক্রির টাকা + পুরোনো বাকি (তিন কোম্পানি)" target={collT} got={collGot} expect={expect}
        extra={<p className="text-[10px] text-slate-500">বিক্রির টাকা {tk(salesT)} + পুরোনো বাকি {tk(d.old_due_target)}{Number(d.cables_due_target) > 0 ? ` + Cables-এর পুরোনো বাকি ${tk(d.cables_due_target)}` : ''}</p>} />
      )}
      {Number(d.booking?.target) > 0 && <Row label="দোকানের কাছে শীতের বুকিংয়ের বাকি" target={Number(d.booking.target)} got={Number(d.booking.collected)} expect={expect} tone="bg-rose-500" />}

      {d.trans_debt && Number(d.trans_debt.target) > 0 && (() => { const k = `paid_${ym}_trans`; return (<>
        <p className="text-xs font-black text-indigo-800 mt-3">৪. Transtec কোম্পানির দেনা শোধ</p>
        <Row label={`মোট দেনা প্রায় ${tk(d.trans_debt.owed)}, জুনের মধ্যে সমান ভাগে`} target={Number(d.trans_debt.target)} got={Number(d.trans_debt.paid || 0)} expect={expect} tone="bg-purple-500"
          extra={edit?.k === k
            ? <div className="flex gap-1 mt-1"><input autoFocus value={edit.v} onChange={e => setEdit({ k, v: e.target.value })} inputMode="numeric" className="border-2 rounded-lg px-2 py-1 w-32 text-right text-xs font-black" /><button onClick={() => save(k)} className="bg-indigo-600 text-white px-3 py-1 rounded-lg text-xs font-black">সেভ</button><button onClick={() => setEdit(null)} className="border px-3 py-1 rounded-lg text-xs">না</button></div>
            : <div className="flex flex-wrap gap-2 items-center"><span className="text-[10px] text-slate-500">Transtec-এর দোকান-বাকি তুলে এই টাকা দিন।</span><button onClick={() => setEdit({ k, v: String(d.trans_debt.paid || '') })} className="text-[11px] font-bold text-indigo-700">✏️ এ মাসে কত দিলেন লিখুন</button></div>} />
      </>); })()}
    </div>);
};

export default MonthPlan;
