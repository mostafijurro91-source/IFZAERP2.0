import React, { useEffect, useState } from 'react';
import { CompanyRecord } from '../types';
import { supabase, bdMonth } from '../lib/supabase';

// 📅 মাসের অফার: মাস বেছে % বসালেই মেমোতে সব পণ্যের দর নিজে থেকে বসে যায়
const MonthlyOffers: React.FC<{ companies: CompanyRecord[] }> = ({ companies }) => {
  const thisMonth = bdMonth();
  const names = companies.map((c: any) => c.name).filter(Boolean);
  const [list, setList] = useState<any[]>([]);
  const [form, setForm] = useState({ company: names[0] || 'SQ Light', ym: thisMonth, pct: '', reimbursed: true, note: '' });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const { data, error } = await supabase.from('ifza_offers').select('*').order('ym', { ascending: false }).order('company');
    if (error) alert('অফারের টেবিল পাওয়া যায়নি। ডেটাবেস আপডেট (SQL) চালানো হয়েছে তো? ' + error.message);
    setList(data || []);
  };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!form.company && names[0]) setForm(f => ({ ...f, company: names[0] })); }, [companies]);

  const save = async () => {
    if (form.pct === '' || isNaN(Number(form.pct))) return alert('% লিখুন');
    setSaving(true);
    const { error } = await supabase.from('ifza_offers').upsert([{ company: form.company, ym: form.ym, pct: Number(form.pct), reimbursed: form.reimbursed, note: form.note, updated_at: new Date().toISOString() }], { onConflict: 'company,ym' });
    setSaving(false);
    if (error) return alert(error.message);
    alert('সংরক্ষণ হয়েছে ✅'); load();
  };
  const del = async (id: number) => { if (!confirm('এই অফার মুছবেন?')) return; await supabase.from('ifza_offers').delete().eq('id', id); load(); };
  const current = (co: string) => list.filter(o => o.company === co && o.ym <= thisMonth).sort((a, b) => b.ym.localeCompare(a.ym))[0];

  return (
    <div className="space-y-5 pb-40 text-slate-900 mt-2">
      <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
        <h2 className="text-2xl font-black">📅 মাসের অফার %</h2>
        <p className="text-sm text-slate-500 mt-1">প্রতি মাসের শুরুতে % বসান। সেই মাসের সব মেমোতে দর নিজে থেকে বসবে। কোনো মাসে না বসালে আগের মাসেরটাই চলবে। আগের মেমোর দর বদলায় না।</p>
        <ul className="text-sm text-slate-600 mt-3 list-disc pl-5 space-y-1">
          <li><b>SQ লাইট:</b> % কাটা হয় <b>TP থেকে</b>। "কোম্পানি পরে ফেরত দেয়" টিক দিলে এই ছাড় কোম্পানির কাছে ক্লেইম হিসেবে লাভে যোগ হবে।</li>
          <li><b>SQ ক্যাবল:</b> % কাটা হয় <b>MRP থেকে</b>। এখানের % শুধু নতুন দোকানের জন্য; পুরনো দোকানে আগের মেমোর % (১৮%, ১৯%…) নিজে থেকে বসে।</li>
          <li><b>ট্রান্সটেক:</b> এখানে % না বসালে প্রতিটা পণ্যের নিজের ETP থেকে দর বসে।</li>
        </ul>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3 mt-5">
          <select className="p-3 rounded-xl border" value={form.company} onChange={e => setForm({ ...form, company: e.target.value })}>{names.map(n => <option key={n}>{n}</option>)}</select>
          <input type="month" className="p-3 rounded-xl border" value={form.ym} onChange={e => setForm({ ...form, ym: e.target.value })} />
          <input type="number" step="any" className="p-3 rounded-xl border" placeholder="% (যেমন 10)" value={form.pct} onChange={e => setForm({ ...form, pct: e.target.value })} />
          <label className="flex items-center gap-2 text-sm font-bold"><input type="checkbox" checked={form.reimbursed} onChange={e => setForm({ ...form, reimbursed: e.target.checked })} /> কোম্পানি পরে ফেরত দেয়</label>
          <button disabled={saving} onClick={save} className="p-3 rounded-xl bg-blue-600 text-white font-black disabled:opacity-50">সংরক্ষণ</button>
        </div>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {names.map(co => { const o = current(co); return (
          <div key={co} className="bg-white p-5 rounded-3xl border border-slate-100 shadow-sm">
            <p className="text-xs text-slate-400 font-bold">এখন চলছে</p><p className="text-lg font-black">{co}</p>
            <p className="text-3xl font-black text-blue-700">{o ? `${Number(o.pct).toLocaleString('bn-BD')}%` : '—'}</p>
            <p className="text-xs text-slate-500">{o ? `${o.ym} থেকে${o.reimbursed ? ' · কোম্পানি ফেরত দেয়' : ''}` : 'কোনো অফার বসানো নেই'}</p>
            {!/trans/i.test(co) && (!o || o.ym !== thisMonth) && <button onClick={() => setForm(f => ({ ...f, company: co, ym: thisMonth, pct: o ? String(o.pct) : '' }))} className="mt-2 text-xs font-black text-amber-700 underline">⚠️ এ মাসের % এখনো বসানো হয়নি — বসান</button>}
          </div>); })}
      </div>
      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm overflow-x-auto">
        <table className="w-full text-sm"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="p-3 text-left">মাস</th><th className="p-3 text-left">কোম্পানি</th><th className="p-3 text-right">%</th><th className="p-3 text-left">ফেরত দেয়</th><th className="p-3"></th></tr></thead>
          <tbody>{list.map(o => (<tr key={o.id} className="border-t"><td className="p-3">{o.ym}</td><td className="p-3 font-bold">{o.company}</td><td className="p-3 text-right font-black">{Number(o.pct).toLocaleString('bn-BD')}%</td><td className="p-3">{o.reimbursed ? 'হ্যাঁ' : 'না'}</td>
            <td className="p-3 text-right"><button onClick={() => del(o.id)} className="px-3 py-1 rounded-lg border text-rose-600 text-xs font-bold">মুছুন</button></td></tr>))}</tbody></table>
      </div>
    </div>
  );
};
export default MonthlyOffers;
