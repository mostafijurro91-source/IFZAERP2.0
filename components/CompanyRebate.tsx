import React, { useEffect, useState } from 'react';
import { supabase, mapToDbCompany } from '../lib/supabase';

// 💰 কোম্পানির কমিশন: বিক্রির মাসেই আনুমানিক কমিশন লাভে ধরা হয়;
// কোম্পানি পরে টাকা দিলে সেই মাসের ঘরে "পেয়েছি" লিখলে আসল টাকা বসে যায়।
const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const tk = (n: number) => '৳' + Math.round(n || 0).toLocaleString('en-IN');

const CompanyRebate: React.FC<{ company: string }> = ({ company }) => {
  const dbCo = mapToDbCompany(company);
  const etpModel = /sq light|trans/i.test(dbCo);
  const [year, setYear] = useState(new Date().getFullYear());
  const [sales, setSales] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<Record<string, any>>({});
  const [defPct, setDefPct] = useState('');
  const [edit, setEdit] = useState<Record<string, { app: string; pct: string; received: string; on: string; note: string }>>({});
  const [busy, setBusy] = useState('');

  const load = async () => {
    const [{ data: s }, { data: r, error }] = await Promise.all([
      supabase.rpc('ifza_month_sales', { p_company: dbCo, p_year: year }),
      supabase.from('ifza_rebate').select('*').eq('company', dbCo)
    ]);
    if (error) alert('কমিশনের টেবিল পাওয়া যায়নি: ' + error.message);
    const sm: Record<string, number> = {}; (s || []).forEach((x: any) => { sm[x.ym] = Number(etpModel ? x.etp_sales : x.sales) || 0; });
    const rm: Record<string, any> = {}; (r || []).forEach((x: any) => { rm[x.ym] = x; });
    setSales(sm); setRows(rm); setDefPct(rm.DEFAULT?.pct != null ? String(rm.DEFAULT.pct) : '');
    const e: any = {};
    for (let i = 1; i <= 12; i++) {
      const ym = `${year}-${String(i).padStart(2, '0')}`; const x = rm[ym] || {};
      e[ym] = { app: x.app_sales ? String(x.app_sales) : '', pct: x.pct != null ? String(x.pct) : '', received: x.received ? String(x.received) : '', on: x.received_on || '', note: x.note || '' };
    }
    setEdit(e);
  };
  useEffect(() => { load(); }, [company, year]);

  const saveDefault = async () => {
    if (defPct === '' || isNaN(Number(defPct))) return alert('% লিখুন');
    setBusy('DEFAULT');
    const { error } = await supabase.from('ifza_rebate').upsert([{ company: dbCo, ym: 'DEFAULT', pct: Number(defPct), updated_at: new Date().toISOString() }], { onConflict: 'company,ym' });
    setBusy(''); if (error) return alert(error.message); load();
  };
  const saveMonth = async (ym: string) => {
    const v = edit[ym];
    if (v.pct !== '' && isNaN(Number(v.pct))) return alert('% ঠিক করে লিখুন');
    if (v.received !== '' && isNaN(Number(v.received))) return alert('টাকা ঠিক করে লিখুন');
    if (v.app !== '' && isNaN(Number(v.app))) return alert('অ্যাপের বিক্রি ঠিক করে লিখুন');
    setBusy(ym);
    const { error } = await supabase.from('ifza_rebate').upsert([{
      company: dbCo, ym, app_sales: v.app === '' ? null : Number(v.app), pct: v.pct === '' ? null : Number(v.pct), received: Number(v.received) || 0,
      received_on: v.on || null, note: v.note || null, updated_at: new Date().toISOString()
    }], { onConflict: 'company,ym' });
    setBusy(''); if (error) return alert(error.message); load();
  };

  const def = Number(rows.DEFAULT?.pct) || 0;
  let tExp = 0, tRec = 0, tDue = 0;
  const list = MONTHS.map((m, i) => {
    const ym = `${year}-${String(i + 1).padStart(2, '0')}`;
    const r = rows[ym]; const pct = r?.pct != null ? Number(r.pct) : def;
    const app = Number(r?.app_sales) || 0;
    const exp = (app > 0 ? app : (sales[ym] || 0)) * pct / 100; const rec = Number(r?.received) || 0;
    tExp += exp; tRec += rec; if (!rec) tDue += exp;
    return { ym, m, pct, exp, rec, s: sales[ym] || 0, app };
  });

  return (
    <div className="space-y-5 pb-40 text-slate-900 mt-2">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="text-2xl font-black">💰 কোম্পানির কমিশন — {dbCo}</h2>
        <p className="text-sm text-slate-600 mt-2">কোম্পানি কমিশন দেয় তাদের অ্যাপে দেখানো বিক্রির উপর, মাস ভেদে আলাদা %-এ, আর টাকা দেয় পরে। প্রতি মাসে:</p>
        <ol className="text-sm text-slate-600 mt-1 list-decimal pl-5 space-y-1">
          <li>মাস শেষে কোম্পানির অ্যাপ দেখে সেই মাসের <b>"অ্যাপের বিক্রি"</b> আর <b>কমিশন %</b> লিখে সেভ করুন। কমিশন সেই মাসের লাভে যোগ হবে (পাওনা হিসেবে)।</li>
          <li>কোম্পানি টাকা দিলে (১–২ মাস পরে হলেও) <b>সেই মাসের সারিতেই</b> "পেয়েছি" লিখুন। তখন আসল টাকা বসবে।</li>
          <li>অ্যাপের বিক্রি না লিখলে আমাদের খাতার বিক্রি দিয়ে আনুমানিক হিসাব হয়।</li>
        </ol>
        {etpModel && <p className="text-xs text-amber-800 bg-amber-50 rounded-xl p-2 mt-3">{dbCo}: লাভ = কোম্পানির কমিশন % + (মেমোর দর − ETP)। ETP দরে বেচলে পুরো % আপনার; ETP-র নিচে দিলে সেই টাকা % থেকে কমে যায়, আর উপরে বেচলে বাড়ে।</p>}
        <div className="flex flex-wrap items-end gap-3 mt-4">
          <div><label className="text-xs font-bold text-slate-500">সাধারণ কমিশন (বিক্রির %)</label>
            <input type="number" step="0.01" value={defPct} onChange={e => setDefPct(e.target.value)} className="block w-40 border rounded-xl p-3 font-black" placeholder="যেমন 6" /></div>
          <button onClick={saveDefault} disabled={busy === 'DEFAULT'} className="px-5 py-3 rounded-xl bg-slate-900 text-white font-black">{busy === 'DEFAULT' ? '...' : 'সংরক্ষণ'}</button>
          <div className="ml-auto"><label className="text-xs font-bold text-slate-500">বছর</label>
            <select value={year} onChange={e => setYear(Number(e.target.value))} className="block border rounded-xl p-3 font-bold">
              {[0, 1, 2].map(k => { const y = new Date().getFullYear() - k; return <option key={y} value={y}>{y}</option>; })}
            </select></div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl p-4 border"><div className="text-xs text-slate-500">মোট কমিশন (আনুমানিক + পাওয়া)</div><div className="text-xl font-black">{tk(list.reduce((s, x) => s + (x.rec || x.exp), 0))}</div></div>
        <div className="bg-white rounded-2xl p-4 border"><div className="text-xs text-slate-500">কোম্পানি দিয়েছে</div><div className="text-xl font-black text-emerald-700">{tk(tRec)}</div></div>
        <div className="bg-white rounded-2xl p-4 border"><div className="text-xs text-slate-500">কোম্পানির কাছে পাওনা</div><div className="text-xl font-black text-rose-600">{tk(tDue)}</div></div>
      </div>

      <div className="bg-white rounded-3xl border overflow-x-auto">
        <table className="w-full text-sm min-w-[900px]">
          <thead className="bg-slate-50 text-xs text-slate-500"><tr>
            <th className="p-3 text-left">মাস</th><th className="p-3 text-right">{etpModel ? 'খাতার বিক্রি (ETP দরে)' : 'খাতার বিক্রি'}</th><th className="p-3 text-center">অ্যাপের বিক্রি</th><th className="p-3 text-center">কমিশন %</th>
            <th className="p-3 text-right">কমিশন হবে</th><th className="p-3 text-center">পেয়েছি (টাকা)</th><th className="p-3 text-center">কবে পেলেন</th><th className="p-3"></th></tr></thead>
          <tbody>
            {list.map(x => (
              <tr key={x.ym} className="border-t">
                <td className="p-3 font-bold">{x.m}</td>
                <td className="p-3 text-right text-slate-500">{x.s ? tk(x.s) : '-'}</td>
                <td className="p-2 text-center"><input type="number" value={edit[x.ym]?.app ?? ''} onChange={e => setEdit({ ...edit, [x.ym]: { ...edit[x.ym], app: e.target.value } })} className="w-32 border rounded-lg p-2 text-center" placeholder="অ্যাপ দেখে" /></td>
                <td className="p-2 text-center"><input type="number" step="0.01" placeholder={String(def || '')} value={edit[x.ym]?.pct ?? ''} onChange={e => setEdit({ ...edit, [x.ym]: { ...edit[x.ym], pct: e.target.value } })} className="w-20 border rounded-lg p-2 text-center" /></td>
                <td className="p-3 text-right">{x.exp ? tk(x.exp) : '-'}</td>
                <td className="p-2 text-center"><input type="number" value={edit[x.ym]?.received ?? ''} onChange={e => setEdit({ ...edit, [x.ym]: { ...edit[x.ym], received: e.target.value } })} className="w-28 border rounded-lg p-2 text-center" placeholder="০" /></td>
                <td className="p-2 text-center"><input type="date" value={edit[x.ym]?.on ?? ''} onChange={e => setEdit({ ...edit, [x.ym]: { ...edit[x.ym], on: e.target.value } })} className="border rounded-lg p-2" /></td>
                <td className="p-2"><button onClick={() => saveMonth(x.ym)} disabled={busy === x.ym} className="px-3 py-2 rounded-lg bg-emerald-600 text-white font-bold text-xs">{busy === x.ym ? '...' : 'সেভ'}</button></td>
              </tr>))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 px-2">কমিশন % ঘর খালি থাকলে উপরের সাধারণ % ধরা হয়। কোনো মাসে কোম্পানি কম/বেশি দিলে "পেয়েছি"-তে আসল টাকা লিখুন, লাভ সেই অনুযায়ী ঠিক হবে।</p>
    </div>
  );
};

export default CompanyRebate;
