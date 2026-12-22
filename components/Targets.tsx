import React, { useEffect, useMemo, useState } from 'react';
import { supabase, bdMonth, bdToday } from '../lib/supabase';
import { User } from '../types';

// 🎯 মাসিক আয়ের লক্ষ্য → কোম্পানির বিক্রি টার্গেট → SR টার্গেট, আর এই মাসের অগ্রগতি
// টার্গেটগুলো ifza_targets টেবিলে রাখা হয় (k: GOAL / CO:<কোম্পানি> / SR:<user id>)।
// টেবিল না থাকলে এই ব্রাউজারে (localStorage) রাখা হয়, আর নিচের ঠিক করা মান দেখায়।

const COS = ['SQ Light', 'SQ Cables', 'Transtec'];
const DEF_GOAL = 80000;
const DEF_CO: Record<string, { margin: number; amount: number }> = {
  'SQ Light': { margin: 7, amount: 600000 },
  'SQ Cables': { margin: 2, amount: 700000 },
  'Transtec': { margin: 8, amount: 300000 },
};
const LS_KEY = 'ifza_targets_local';
const MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

const tk = (n: number) => '৳' + Math.round(n || 0).toLocaleString('en-IN');
const num = (v: any) => { const n = Number(String(v ?? '').replace(/[,\s]/g, '')); return Number.isFinite(n) ? n : 0; };
const isAdjust = (items: any) => {
  const note = Array.isArray(items) && items[0] ? String(items[0].note || '') : '';
  return /(opening balance|manual adjustment|সমন্বয়)/i.test(note);
};
// শুক্রবার বাদে মাসের কাজের দিন
const workDays = (y: number, m: number, fromDay = 1) => {
  const last = new Date(y, m + 1, 0).getDate(); let c = 0;
  for (let d = fromDay; d <= last; d++) if (new Date(y, m, d).getDay() !== 5) c++;
  return c;
};

type Row = { ym: string; k: string; company?: string | null; user_id?: string | null; amount: number; margin?: number | null };

const Targets: React.FC<{ user: User; mine?: boolean }> = ({ user, mine }) => {
  // বাংলাদেশের তারিখ ধরে (ফোনের ঘড়ির সময় অঞ্চল যা-ই হোক)
  const now = new Date(bdToday() + 'T12:00:00');
  const ym = bdMonth();
  const isAdmin = String(user.role).toUpperCase().includes('ADMIN');
  const [rows, setRows] = useState<Row[]>([]);
  const [useLocal, setUseLocal] = useState(false);
  const [staff, setStaff] = useState<any[]>([]);
  const [sold, setSold] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // সম্পাদনার জন্য
  const [goal, setGoal] = useState(DEF_GOAL);
  const [co, setCo] = useState<Record<string, { margin: number; amount: number }>>(DEF_CO);
  const [sr, setSr] = useState<Record<string, number>>({});
  // খরচ: লক্ষ্য পূরণে খরচও তুলতে হয়। শুরুতে গত মাসের অনুমোদিত খরচ বসে, বদলানো যায়।
  const [cost, setCost] = useState(0);
  const [saved, setSaved] = useState(false);
  // এই মাসের আসল আয় এ পর্যন্ত (লাভ-ক্ষতির পাতার একই হিসাব: মালের লাভ + কমিশন − খরচ)
  const [real, setReal] = useState<{ net: number; costSoFar: number } | null>(null);

  const load = async () => {
    setLoading(true);
    const [tRes, uRes, txRes] = await Promise.all([
      supabase.from('ifza_targets').select('ym, k, company, user_id, amount, margin').lte('ym', ym),
      supabase.from('users').select('id, name, role, company').eq('role', 'STAFF').order('name'),
      supabase.from('transactions').select('company, amount, items').eq('payment_type', 'DUE').gte('created_at', `${ym}-01T00:00:00+06:00`),
    ]);
    if (!mine && isAdmin) {
      // গত মাস আর এই মাসের খরচ, আর এই মাসের আসল আয়
      const [y, m] = ym.split('-').map(Number);
      const prevYm = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
      const [plNow, plPrev] = await Promise.all([
        supabase.rpc('ifza_profit_loss', { p_year: y }),
        m === 1 ? supabase.rpc('ifza_profit_loss', { p_year: y - 1 }) : Promise.resolve({ data: null } as any),
      ]);
      const all = (plNow.data || []).concat(plPrev.data || []);
      const costOf = (d: any) => num(d.van) + num(d.gift) + num(d.other) + num(d.memo_gift);
      const cur = all.filter((d: any) => d.ym === ym);
      const prev = all.filter((d: any) => d.ym === prevYm);
      const costSoFar = cur.reduce((a: number, d: any) => a + costOf(d), 0);
      const net = cur.reduce((a: number, d: any) => a + num(d.trade_profit) + num(d.rebate) - costOf(d), 0);
      if (!plNow.error) setReal({ net, costSoFar });
      const prevCost = prev.reduce((a: number, d: any) => a + costOf(d), 0);
      const savedCost = (tRes.data || []).filter((x: any) => x.k === 'COST' && x.ym <= ym).sort((a: any, b: any) => b.ym.localeCompare(a.ym))[0];
      setCost(savedCost ? num(savedCost.amount) : Math.round(Math.max(prevCost, costSoFar) / 100) * 100);
    }
    let r: Row[] = [];
    if (tRes.error) { setUseLocal(true); try { r = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { r = []; } }
    else { setUseLocal(false); r = (tRes.data || []) as Row[]; }
    // প্রতিটা k-এর সবশেষ মাসের মান (এই মাসে না থাকলে আগের মাসেরটা চলবে)
    const latest: Record<string, Row> = {};
    r.filter(x => x.ym <= ym).forEach(x => { if (!latest[x.k] || latest[x.k].ym < x.ym) latest[x.k] = x; });
    const lr = Object.values(latest);
    setRows(lr);
    setSaved(lr.some(x => x.k === 'GOAL'));
    const s: Record<string, number> = {};
    (txRes.data || []).forEach((t: any) => { if (!isAdjust(t.items)) s[t.company] = (s[t.company] || 0) + num(t.amount); });
    setSold(s);
    setStaff(uRes.data || []);
    // সম্পাদনার ঘরে বসানো
    const g = lr.find(x => x.k === 'GOAL'); setGoal(g ? num(g.amount) : DEF_GOAL);
    const c: Record<string, { margin: number; amount: number }> = {};
    COS.forEach(n => { const x = lr.find(y => y.k === 'CO:' + n); c[n] = x ? { margin: num(x.margin), amount: num(x.amount) } : DEF_CO[n]; });
    setCo(c);
    const m: Record<string, number> = {};
    lr.filter(x => x.k.startsWith('SR:')).forEach(x => { m[String(x.user_id)] = num(x.amount); });
    setSr(m);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  // SR টার্গেট বসানো না থাকলে: কোম্পানির টার্গেট ÷ ওই কোম্পানির SR সংখ্যা
  const srTarget = (u: any) => {
    if (sr[u.id] !== undefined) return sr[u.id];
    const n = staff.filter(x => x.company === u.company).length || 1;
    return Math.round((co[u.company]?.amount || 0) / n);
  };

  const totalProfit = useMemo(() => COS.reduce((a, n) => a + (co[n].amount * co[n].margin) / 100, 0), [co]);
  const totalSales = COS.reduce((a, n) => a + co[n].amount, 0);
  const daysAll = workDays(now.getFullYear(), now.getMonth());
  const daysLeft = workDays(now.getFullYear(), now.getMonth(), now.getDate());

  // লক্ষ্য অনুযায়ী সব কোম্পানির টার্গেট একই অনুপাতে বাড়ানো/কমানো
  const need = goal + cost;   // লক্ষ্য + খরচ = মোট যত লাভ দরকার
  const fitToGoal = () => {
    if (!totalProfit) return;
    const f = need / totalProfit; const c = { ...co };
    COS.forEach(n => { c[n] = { ...c[n], amount: Math.round((c[n].amount * f) / 10000) * 10000 }; });
    setCo(c);
  };

  const save = async () => {
    setSaving(true);
    const out: Row[] = [{ ym, k: 'GOAL', amount: goal }, { ym, k: 'COST', amount: cost }];
    COS.forEach(n => out.push({ ym, k: 'CO:' + n, company: n, amount: co[n].amount, margin: co[n].margin }));
    staff.forEach(u => out.push({ ym, k: 'SR:' + u.id, company: u.company, user_id: u.id, amount: srTarget(u) }));
    if (useLocal) {
      let all: Row[] = []; try { all = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); } catch { }
      all = all.filter(x => x.ym !== ym).concat(out);
      localStorage.setItem(LS_KEY, JSON.stringify(all));
    } else {
      const { error } = await supabase.from('ifza_targets').upsert(out.map(x => ({ ...x, updated_at: new Date().toISOString() })), { onConflict: 'ym,k' });
      if (error) { alert('সেভ হয়নি: ' + error.message); setSaving(false); return; }
    }
    setSaving(false); alert('টার্গেট সেভ হয়েছে ✅'); load();
  };

  const Progress = ({ label, target, done, margin }: { label: string; target: number; done: number; margin?: number }) => {
    const pct = target > 0 ? Math.min(100, (done / target) * 100) : 0;
    const left = Math.max(0, target - done);
    const perDay = daysLeft > 0 ? left / daysLeft : left;
    return (
      <div className="rounded-2xl border p-4 bg-white">
        <div className="flex justify-between items-baseline gap-2">
          <div className="font-black text-slate-800">{label}</div>
          <div className="text-xs font-bold text-slate-500">টার্গেট {tk(target)}</div>
        </div>
        <div className="h-4 rounded-full bg-slate-100 mt-3 overflow-hidden">
          <div className={`h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : pct >= 60 ? 'bg-sky-500' : 'bg-amber-500'}`} style={{ width: pct + '%' }} />
        </div>
        <div className="grid grid-cols-3 gap-2 mt-3 text-xs">
          <div><div className="text-slate-500">বিক্রি হয়েছে</div><b>{tk(done)}</b> <span className="text-slate-500">({Math.round(pct)}%)</span></div>
          <div><div className="text-slate-500">বাকি</div><b className={left > 0 ? 'text-rose-600' : 'text-emerald-600'}>{left > 0 ? tk(left) : 'পূরণ ✅'}</b></div>
          <div><div className="text-slate-500">বাকি {daysLeft} দিনে দিনে</div><b>{left > 0 ? tk(perDay) : '-'}</b></div>
        </div>
        {margin !== undefined && <div className="text-[11px] text-slate-500 mt-2">এ পর্যন্ত আনুমানিক লাভ {tk((done * margin) / 100)} ({margin}%)</div>}
      </div>
    );
  };

  if (loading) return <div className="p-10 text-center font-bold text-slate-400">টার্গেট আনা হচ্ছে…</div>;

  // SR-এর নিজের ড্যাশবোর্ডে শুধু নিজের টার্গেট
  if (mine) {
    const me = staff.find(u => u.id === user.id) || { id: user.id, company: user.company };
    const t = srTarget(me);
    if (!t) return null;
    return (
      <div className="mb-6">
        <h3 className="text-lg font-black mb-2">🎯 আমার এই মাসের টার্গেট ({MONTHS[now.getMonth()]})</h3>
        <Progress label={me.company} target={t} done={sold[me.company] || 0} />
        <div className="text-[11px] text-slate-500 mt-1">মাসের টার্গেট ভাগ করলে দিনে প্রায় {tk(t / (daysAll || 1))} (শুক্রবার বাদে {daysAll} দিন)।</div>
      </div>
    );
  }

  return (
    <div className="bg-white p-4 md:p-10 rounded-[2.5rem] shadow-xl border text-slate-900 pb-32">
      <h2 className="text-2xl font-black">🎯 মাসিক টার্গেট — {MONTHS[now.getMonth()]} {now.getFullYear()}</h2>
      <p className="text-xs text-slate-500 mt-1 mb-5">লাভ = বিক্রি × লাভের %। ডেলিভারি, গিফট আর অন্যান্য খরচ এখানে বাদ দেওয়া হয়নি। এই মাসে শুক্রবার বাদে কাজের দিন {daysAll}টি, আজ থেকে বাকি {daysLeft}টি।</p>
      {!useLocal && !saved && isAdmin && <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-800">টার্গেট এখনো একবারও সেভ হয়নি, তাই SR-রা ঠিক করা মান (৬, ৭ ও ৩ লাখ) দেখছেন। নিচে মিলিয়ে "সেভ করুন" চাপলে সবার ফোনে নতুন টার্গেট যাবে।</div>}
      {useLocal && <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-800">পরীক্ষার সংস্করণ: টার্গেট এখন শুধু এই ব্রাউজারে সেভ হচ্ছে। SR-রা আপাতত ঠিক করা মান (৬, ৭ ও ৩ লাখ) দেখবেন।</div>}

      <h3 className="text-lg font-black mb-3">ধাপ ১: এই মাসের অগ্রগতি</h3>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-3">
        {COS.map(n => <Progress key={n} label={n} target={co[n].amount} done={sold[n] || 0} margin={co[n].margin} />)}
      </div>
      <div className="rounded-2xl border-2 border-slate-800 p-4 mb-8 grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
        <div><div className="text-xs text-slate-500">মোট বিক্রি (এ পর্যন্ত / টার্গেট)</div><b>{tk(COS.reduce((a, n) => a + (sold[n] || 0), 0))}</b> / {tk(totalSales)}</div>
        <div><div className="text-xs text-slate-500">আনুমানিক লাভ এ পর্যন্ত</div><b className="text-emerald-700">{tk(COS.reduce((a, n) => a + ((sold[n] || 0) * co[n].margin) / 100, 0))}</b></div>
        <div><div className="text-xs text-slate-500">মাসের আয়ের লক্ষ্য</div><b>{tk(goal)}</b></div>
      </div>
      {real && <div className={`rounded-2xl border p-4 -mt-5 mb-8 text-sm ${real.net >= goal ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'}`}>
        <b>আসল আয় এ পর্যন্ত (খরচ বাদে): {tk(real.net)}</b>
        <span className="text-slate-600"> · এ মাসে খরচ হয়েছে {tk(real.costSoFar)} · {real.net >= goal ? 'লক্ষ্য পূরণ ✅' : `লক্ষ্যে পৌঁছাতে আর ${tk(goal - real.net)}`}</span>
        <div className="text-[11px] text-slate-500 mt-1">"📊 মাসের লাভ-ক্ষতি" পাতার একই হিসাব (পাওনা কমিশনসহ)।</div>
      </div>}

      {isAdmin && <>
        <h3 className="text-lg font-black mb-3">ধাপ ২: আয়ের লক্ষ্য আর কোম্পানির টার্গেট</h3>
        <div className="flex flex-wrap items-end gap-3 mb-4">
          <label className="text-xs font-bold text-slate-600">মাসে কত টাকা আয় চান
            <input type="number" value={goal} onChange={e => setGoal(num(e.target.value))} className="block border rounded-xl p-3 font-bold w-48 mt-1" />
          </label>
          <label className="text-xs font-bold text-slate-600">মাসে আনুমানিক খরচ (ডেলিভারি, গিফট, অন্যান্য)
            <input type="number" value={cost} onChange={e => setCost(num(e.target.value))} className="block border rounded-xl p-3 font-bold w-48 mt-1" />
          </label>
          <button onClick={fitToGoal} className="border px-4 py-3 rounded-xl font-bold text-xs">⚖️ লক্ষ্য অনুযায়ী সব টার্গেট মেলাও</button>
          <div className="text-xs font-bold text-slate-600 pb-3">মোট লাভ দরকার = {tk(goal)} + {tk(cost)} = <b>{tk(need)}</b></div>
        </div>
        <div className="overflow-x-auto rounded-2xl border mb-2">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-slate-50 text-[11px] text-slate-500"><tr>
              <th className="p-3 text-left">কোম্পানি</th><th className="p-3 text-right">লাভের %</th><th className="p-3 text-right">মাসের বিক্রি টার্গেট</th>
              <th className="p-3 text-right">দিনে</th><th className="p-3 text-right">এতে লাভ</th></tr></thead>
            <tbody>
              {COS.map(n => (
                <tr key={n} className="border-t">
                  <td className="p-3 font-bold">{n}</td>
                  <td className="p-3 text-right"><input type="number" step="0.5" value={co[n].margin} onChange={e => setCo({ ...co, [n]: { ...co[n], margin: num(e.target.value) } })} className="border rounded-lg p-2 w-20 text-right" /></td>
                  <td className="p-3 text-right"><input type="number" step="10000" value={co[n].amount} onChange={e => setCo({ ...co, [n]: { ...co[n], amount: num(e.target.value) } })} className="border rounded-lg p-2 w-36 text-right" /></td>
                  <td className="p-3 text-right">{tk(co[n].amount / (daysAll || 1))}</td>
                  <td className="p-3 text-right font-bold">{tk((co[n].amount * co[n].margin) / 100)}</td>
                </tr>))}
              <tr className="border-t-2 border-slate-800 bg-slate-50 font-black">
                <td className="p-3">মোট</td><td></td><td className="p-3 text-right">{tk(totalSales)}</td><td className="p-3 text-right">{tk(totalSales / (daysAll || 1))}</td>
                <td className={`p-3 text-right ${totalProfit >= need ? 'text-emerald-700' : 'text-rose-600'}`}>{tk(totalProfit)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div className={`text-xs font-bold mb-8 ${totalProfit >= need ? 'text-emerald-700' : 'text-rose-600'}`}>
          {totalProfit >= need ? `✅ এই টার্গেট পূরণ হলে খরচ বাদে লক্ষ্যের চেয়ে ${tk(totalProfit - need)} বেশি আয় হবে।` : `⚠️ খরচ বাদে লক্ষ্য পূরণে আরও ${tk(need - totalProfit)} লাভ দরকার। টার্গেট বাড়ান বা "মেলাও" চাপুন।`}
        </div>

        <h3 className="text-lg font-black mb-3">ধাপ ৩: SR টার্গেট</h3>
        <div className="overflow-x-auto rounded-2xl border mb-2">
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-slate-50 text-[11px] text-slate-500"><tr>
              <th className="p-3 text-left">SR</th><th className="p-3 text-left">কোম্পানি</th><th className="p-3 text-right">মাসের টার্গেট</th>
              <th className="p-3 text-right">দিনে</th><th className="p-3 text-right">এ পর্যন্ত বিক্রি</th></tr></thead>
            <tbody>
              {staff.map(u => { const t = srTarget(u); const d = sold[u.company] || 0; return (
                <tr key={u.id} className="border-t">
                  <td className="p-3 font-bold">{u.name}</td><td className="p-3">{u.company}</td>
                  <td className="p-3 text-right"><input type="number" step="10000" value={t} onChange={e => setSr({ ...sr, [u.id]: num(e.target.value) })} className="border rounded-lg p-2 w-36 text-right" /></td>
                  <td className="p-3 text-right">{tk(t / (daysAll || 1))}</td>
                  <td className="p-3 text-right">{tk(d)} <span className="text-slate-500 text-xs">({t ? Math.round((d / t) * 100) : 0}%)</span></td>
                </tr>); })}
              {!staff.length && <tr><td colSpan={5} className="p-4 text-center text-slate-400">কোনো SR পাওয়া যায়নি</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="text-[11px] text-slate-500 mb-6">SR-এর বিক্রি = তাঁর কোম্পানির এই মাসের মোট মেমো বিক্রি (সব মেমো অ্যাডমিন থেকে হয় বলে)। SR-এর টার্গেট না বসালে কোম্পানির টার্গেট সেই কোম্পানির SR-দের মধ্যে সমান ভাগ হয়।</p>
        <button onClick={save} disabled={saving} className="bg-slate-900 text-white px-8 py-4 rounded-2xl font-black text-sm disabled:opacity-50">{saving ? 'সেভ হচ্ছে…' : '💾 এই মাসের টার্গেট সেভ করুন'}</button>
      </>}
    </div>
  );
};

export default Targets;
