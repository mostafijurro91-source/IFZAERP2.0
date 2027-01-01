import React, { useEffect, useState } from 'react';
import { supabase, bdToday } from '../lib/supabase';

// 💵 বেতন (মালিকের কথা, ১ জানুয়ারি ২০২৭): "ডেলিভারি বেতনটা দেওয়ার সিস্টেম" → হ্যাঁ, বানিয়ে দাও
// কার মাসে কত বেতন, কবে কত বেতন দিলেন, কবে কত অগ্রিম নিল, মাসে কত বাকি।
// প্রতিটা দেওয়া খরচের খাতায় (বেতন) যায়: লাভ-লোকসানে খরচ, নগদের হিসাবে বের হওয়া টাকা। শুধু অ্যাডমিন দেখেন।
const MN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const tk = (v: any) => '৳' + Math.round(Number(v) || 0).toLocaleString('en-IN');
const addYm = (ym: string, k: number) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + k, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const num = (s: string) => Number(String(s || '').replace(/[,\s৳]/g, ''));

const SalaryPanel: React.FC = () => {
  const [ym, setYm] = useState(bdToday().slice(0, 7));
  const [d, setD] = useState<any>(null);
  const [pay, setPay] = useState<{ name: string; type: 'SALARY' | 'ADVANCE'; amount: string; date: string; note: string } | null>(null);
  const [person, setPerson] = useState<{ name: string; monthly: string; free: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => supabase.rpc('ifza_salary_overview', { p_ym: ym }).then(({ data, error }) => { if (error) alert('খোলা যায়নি: ' + error.message); setD(data || null); });
  useEffect(() => { load(); }, [ym]);
  const [y, m] = ym.split('-').map(Number);
  const people: any[] = d?.people || [];
  const others: string[] = (d?.staff_users || []).filter((n: string) => !people.some(p => p.name === n));

  const savePay = async () => {
    if (!pay) return;
    const amt = num(pay.amount);
    if (!(amt > 0)) return alert('টাকার অঙ্ক লিখুন');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_salary_pay', { p_name: pay.name, p_type: pay.type, p_amount: amt, p_date: pay.date, p_month: ym, p_note: pay.note || null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setPay(null); load();
  };
  const savePerson = async () => {
    if (!person) return;
    const v = num(person.monthly);
    if (!person.name.trim()) return alert('নাম লিখুন');
    if (!Number.isFinite(v) || v < 0) return alert('মাসের বেতনের অঙ্ক লিখুন');
    setBusy(true);
    const { error } = await supabase.rpc('ifza_salary_set_person', { p_name: person.name.trim(), p_monthly: v, p_active: true, p_note: null });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setPerson(null); load();
  };
  const stopPerson = async (p: any) => {
    if (!confirm(`${p.name}-কে বেতনের তালিকা থেকে সরাবেন? আগের দেওয়া টাকার হিসাব থেকে যাবে।`)) return;
    const { error } = await supabase.rpc('ifza_salary_set_person', { p_name: p.name, p_monthly: p.monthly, p_active: false, p_note: p.note || null });
    if (error) return alert(error.message); load();
  };
  const cancel = async (x: any) => {
    if (!confirm(`${x.name}-এর ${tk(x.amount)} (${x.type === 'ADVANCE' ? 'অগ্রিম' : 'বেতন'}) বাতিল করবেন? লাইনটা মোছা হবে না, বাতিল চিহ্ন পড়বে।`)) return;
    const { error } = await supabase.rpc('ifza_salary_cancel', { p_id: x.id });
    if (error) return alert(error.message); load();
  };

  const tot = people.reduce((a, p) => ({ monthly: a.monthly + Number(p.monthly || 0), paid: a.paid + Number(p.paid || 0), adv: a.adv + Number(p.advance || 0), left: a.left + Math.max(Number(p.left || 0), 0) }), { monthly: 0, paid: 0, adv: 0, left: 0 });

  return (
    <div className="bg-white p-4 md:p-6 rounded-3xl shadow-xl border text-black max-w-3xl">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <b className="text-lg">💵 বেতন: {MN[m - 1]} {y}</b>
        <div className="flex gap-1 text-xs">
          <button onClick={() => setYm(addYm(ym, -1))} className="border rounded-lg px-3 py-2">‹ আগের মাস</button>
          <button onClick={() => setYm(addYm(ym, 1))} className="border rounded-lg px-3 py-2">পরের মাস ›</button>
        </div>
      </div>
      <p className="text-[11px] text-slate-500 mt-1">এখানে দেওয়া প্রতিটা টাকা খরচের খাতায় "বেতন" হয়ে যায়: লাভ-লোকসানে খরচ হিসেবে, আর নগদের হিসাবে বের হওয়া টাকা হিসেবে। SR বা ডেলিভারি ম্যান এই পাতা বা বেতনের লাইন দেখতে পান না।</p>
      {d?.fixed_note && <p className="text-[11px] text-slate-500">লস ও রিকভারি পাতার মাসের খরচে ধরা আছে: {d.fixed_note}</p>}

      {!d ? <p className="mt-4 text-sm">লোড হচ্ছে...</p> : (<>
        {people.length === 0 && <p className="mt-4 text-sm">এখনো কারো মাসের বেতন লেখা হয়নি। নিচে নাম বেছে মাসের বেতন লিখুন।</p>}
        <div className="mt-3 space-y-2">
          {people.map(p => (
            <div key={p.name} className="rounded-2xl border-2 border-slate-200 p-3">
              <div className="flex justify-between gap-2 flex-wrap items-baseline">
                <b>{p.name}</b>
                <span className="text-xs">মাসের বেতন <b>{tk(p.monthly)}</b> <button onClick={() => setPerson({ name: p.name, monthly: String(p.monthly || ''), free: false })} className="text-indigo-700 font-bold ml-1">✏️</button></span>
              </div>
              <div className="grid grid-cols-3 gap-2 mt-2 text-center">
                <div className="rounded-xl bg-emerald-50 p-2"><p className="text-[10px] text-slate-500">বেতন দিলেন</p><p className="font-black">{tk(p.paid)}</p></div>
                <div className="rounded-xl bg-amber-50 p-2"><p className="text-[10px] text-slate-500">অগ্রিম নিল</p><p className="font-black">{tk(p.advance)}</p></div>
                <div className={`rounded-xl p-2 ${Number(p.left) > 0 ? 'bg-rose-50' : 'bg-slate-50'}`}><p className="text-[10px] text-slate-500">{Number(p.left) >= 0 ? 'এ মাসের বাকি' : 'বেশি দেওয়া'}</p><p className="font-black">{tk(Math.abs(Number(p.left)))}</p></div>
              </div>
              <div className="flex gap-2 mt-2 flex-wrap">
                <button onClick={() => setPay({ name: p.name, type: 'SALARY', amount: String(Math.max(Number(p.left) || 0, 0) || ''), date: bdToday(), note: '' })} className="bg-emerald-600 text-white px-4 py-2 rounded-xl text-xs font-black">💵 বেতন দিন</button>
                <button onClick={() => setPay({ name: p.name, type: 'ADVANCE', amount: '', date: bdToday(), note: '' })} className="bg-amber-500 text-white px-4 py-2 rounded-xl text-xs font-black">অগ্রিম দিন</button>
                {p.active && <button onClick={() => stopPerson(p)} className="ml-auto text-[11px] text-slate-500 underline">তালিকা থেকে সরান</button>}
              </div>
            </div>))}
        </div>

        {people.length > 0 && <p className="text-xs mt-3">এ মাসে মোট: বেতন {tk(tot.monthly)} · দিয়েছেন {tk(tot.paid)} · অগ্রিম {tk(tot.adv)} · বাকি <b className="text-rose-700">{tk(tot.left)}</b></p>}

        <div className="mt-4 rounded-2xl bg-slate-50 p-3">
          <p className="text-xs font-black">➕ নতুন জনের বেতন লিখুন</p>
          <div className="flex gap-1 flex-wrap mt-2">
            {others.map(n => <button key={n} onClick={() => setPerson({ name: n, monthly: '', free: false })} className="border bg-white px-3 py-1.5 rounded-lg text-xs font-bold">{n}</button>)}
            <button onClick={() => setPerson({ name: '', monthly: '', free: true })} className="border bg-white px-3 py-1.5 rounded-lg text-xs font-bold">অন্য কেউ…</button>
          </div>
        </div>

        {(d.payments || []).length > 0 && (<>
          <p className="text-sm font-black mt-4">এ মাসের দেওয়া টাকা</p>
          <div className="divide-y text-xs">
            {d.payments.map((x: any) => (
              <div key={x.id} className="py-1.5 flex justify-between gap-2 items-center">
                <span>{new Date(x.date + 'T12:00:00+06:00').toLocaleDateString('bn-BD')} · <b>{x.name}</b> · {x.type === 'ADVANCE' ? 'অগ্রিম' : 'বেতন'} <b>{tk(x.amount)}</b>{x.note ? ` · ${x.note}` : ''}</span>
                <button onClick={() => cancel(x)} className="text-rose-600 text-[11px] underline">বাতিল</button>
              </div>))}
          </div>
        </>)}
      </>)}

      {pay && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setPay(null)}>
          <div className="bg-white rounded-2xl p-4 w-full max-w-sm space-y-2" onClick={e => e.stopPropagation()}>
            <b>{pay.name}: {pay.type === 'ADVANCE' ? 'অগ্রিম' : 'বেতন'} ({MN[m - 1]} মাসের)</b>
            <div className="flex gap-1">
              {(['SALARY', 'ADVANCE'] as const).map(t => <button key={t} onClick={() => setPay({ ...pay, type: t })} className={`flex-1 py-2 rounded-lg text-xs font-black border ${pay.type === t ? 'bg-slate-900 text-white' : ''}`}>{t === 'SALARY' ? 'বেতন' : 'অগ্রিম'}</button>)}
            </div>
            <input autoFocus inputMode="numeric" placeholder="টাকা" value={pay.amount} onChange={e => setPay({ ...pay, amount: e.target.value })} className="w-full border-2 rounded-xl p-3 text-lg font-black text-right" />
            <label className="text-[11px] text-slate-500 block">তারিখ<input type="date" value={pay.date} onChange={e => setPay({ ...pay, date: e.target.value })} className="w-full border rounded-xl p-2 text-sm" /></label>
            <input placeholder="নোট (ঐচ্ছিক)" value={pay.note} onChange={e => setPay({ ...pay, note: e.target.value })} className="w-full border rounded-xl p-2 text-sm" />
            <div className="flex gap-2"><button disabled={busy} onClick={savePay} className="flex-1 bg-emerald-600 text-white py-3 rounded-xl font-black">{busy ? '...' : 'সেভ করুন'}</button><button onClick={() => setPay(null)} className="px-4 border rounded-xl">না</button></div>
          </div>
        </div>)}
      {person && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setPerson(null)}>
          <div className="bg-white rounded-2xl p-4 w-full max-w-sm space-y-2" onClick={e => e.stopPropagation()}>
            <b>মাসের বেতন</b>
            {person.free
              ? <input autoFocus placeholder="নাম" value={person.name} onChange={e => setPerson({ ...person, name: e.target.value })} className="w-full border rounded-xl p-2 text-sm" />
              : <p className="text-sm font-bold">{person.name}</p>}
            <input inputMode="numeric" placeholder="মাসে কত টাকা বেতন" value={person.monthly} onChange={e => setPerson({ ...person, monthly: e.target.value })} className="w-full border-2 rounded-xl p-3 text-lg font-black text-right" />
            <p className="text-[10px] text-slate-500">বেতন বদলালে আগের মাসের দেওয়া টাকা বদলায় না।</p>
            <div className="flex gap-2"><button disabled={busy} onClick={savePerson} className="flex-1 bg-indigo-600 text-white py-3 rounded-xl font-black">{busy ? '...' : 'সেভ করুন'}</button><button onClick={() => setPerson(null)} className="px-4 border rounded-xl">না</button></div>
          </div>
        </div>)}
    </div>
  );
};

export default SalaryPanel;
