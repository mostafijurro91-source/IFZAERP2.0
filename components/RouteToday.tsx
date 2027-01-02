import React, { useEffect, useMemo, useState } from 'react';
import { supabase, bdToday } from '../lib/supabase';
import { orderAreas, useRouteGroups } from '../lib/routeAreas';

// 🗺️ আজকের রুট ও আদায় (মালিকের কথা, ৩০ ডিসেম্বর ২০২৬):
// SR যেদিন যে রুটে (এলাকায়) যান, ডেলিভারি ম্যান তার পরের দিন সেই রুটে যান। রুটগুলো গত ৬ মাসে কোন দিন কোন এলাকার মেমো হয়েছে তা দেখে বসানো,
// অ্যাডমিন বদলাতে পারেন। প্রতিটা দোকানে কত বাকি আর পুরনো বাকি থেকে আজ কমপক্ষে কত চাইতে হবে।
// SR শুধু নিজের কোম্পানির দোকান দেখেন (ডাটাবেস নিজেই আটকায়)। সকালের ফোন-নোটিফিকেশন অ্যাডমিন চালু না করলে যায় না।

const tk = (n: any) => '৳' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const bn = (n: number) => Math.round(n).toLocaleString('bn-BD');
const DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
const addDays = (d: string, k: number) => { const t = new Date(d + 'T12:00:00+06:00'); t.setUTCDate(t.getUTCDate() + k); return t.toISOString().slice(0, 10); };
const fdate = (s: string) => new Date(s + 'T12:00:00+06:00').toLocaleDateString('bn-BD', { day: 'numeric', month: 'long' });

const RouteToday: React.FC<{ user: any }> = ({ user }) => {
  const role = String(user?.role || '').toUpperCase();
  const isAdmin = role === 'ADMIN';
  const [date, setDate] = useState(bdToday());
  const [d, setD] = useState<any>(null);
  const routeGroups = useRouteGroups();
  const [err, setErr] = useState('');
  const [view, setView] = useState<'SR' | 'DELIVERY'>(role === 'DELIVERY' ? 'DELIVERY' : 'SR');
  const [edit, setEdit] = useState<{ uid: string; name: string; w: number; areas: string[] } | null>(null);
  const [rem, setRem] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [off, setOff] = useState<any>(null);
  const [showOff, setShowOff] = useState(false);
  const [orders, setOrders] = useState<any[]>([]);

  const load = async () => {
    setErr('');
    const { data, error } = await supabase.rpc('ifza_route_day', { p_date: date });
    if (error) { setErr(error.message); setD(null); return; }
    setD(data);
    if (isAdmin) { const r = await supabase.rpc('ifza_reminder_get'); if (!r.error) setRem(r.data); }
    supabase.rpc('ifza_route_offroute_shops').then(({ data, error }) => { if (!error) setOff(data); });
    // মালিকের কথা (২ জানুয়ারি): কোন দোকান কত টাকার অর্ডার কাটবে
    supabase.rpc('ifza_route_orders', { p_date: date }).then(({ data, error }) => setOrders(!error && Array.isArray(data) ? data : []));
  };
  useEffect(() => { load(); }, [date]);

  const c = useMemo(() => {
    if (!d) return null;
    const kind = role === 'DELIVERY' ? 'DELIVERY' : role === 'STAFF' ? 'SR' : view;
    const routes = (d.routes || []).filter((r: any) => r.kind === kind);
    const shops = (d.shops || []).filter((s: any) => s.kind === kind);
    const areas: string[] = [...new Set(routes.map((r: any) => String(r.area)))] as string[];
    const byArea = areas.map(a => ({ area: a, shops: shops.filter((s: any) => s.area === a) })).filter(x => x.shops.length > 0);
    const people = [...new Set(routes.map((r: any) => `${r.name} (${r.company})`))];
    return { kind, routes, shops, areas, byArea, people,
      due: shops.reduce((t: number, s: any) => t + Number(s.due), 0), ask: shops.reduce((t: number, s: any) => t + Number(s.ask), 0),
      old: shops.filter((s: any) => s.old).length, booking: (d.booking || []).filter((b: any) => areas.includes(String(b.area))) };
  }, [d, view, role]);

  const saveRoute = async () => {
    if (!edit) return;
    setBusy(true);
    const { error } = await supabase.rpc('ifza_route_set', { p_user: edit.uid, p_weekday: edit.w, p_areas: edit.areas });
    setBusy(false);
    if (error) return alert('সেভ হয়নি: ' + error.message);
    setEdit(null); load();
  };
  const preview = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke('ifza-reminders', { body: { mode: 'preview', date } });
    setBusy(false);
    if (error || !data?.ok) return alert('পাঠানো যায়নি: ' + (error?.message || data?.error || ''));
    alert(`${bn(data.messages)}টা নমুনা আপনার ফোনে পাঠানো হয়েছে (${bn(data.sent)}টা গেছে)।${data.no_phone?.length ? `\nআপনার ফোনে নোটিফিকেশন চালু নেই।` : ''}\nআপনার লোকদের কাছে কিছু যায়নি।`);
  };
  const toggle = async (on: boolean) => {
    if (on && !confirm('চালু করলে কাল থেকে রোজ সকাল ৮টায় প্রত্যেক SR আর ডেলিভারি ম্যানের ফোনে তাদের আজকের রুটের দোকান আর কত তুলতে হবে যাবে। চালু করবেন?')) return;
    setBusy(true);
    const { error } = await supabase.rpc('ifza_reminder_set', { p_enabled: on });
    setBusy(false);
    if (error) return alert('হয়নি: ' + error.message);
    load();
  };

  if (err) return <div className="p-6 bg-rose-50 border border-rose-200 rounded-2xl font-bold text-rose-700">হিসাব আনা যায়নি: {err}</div>;
  if (!d || !c) return <div className="p-10 text-center font-bold text-slate-400">আজকের রুট বের করছি…</div>;
  const wd = Number(d.weekday);
  const allAreas: string[] = d.areas || [];

  return (
    <div className="bg-white rounded-[2rem] border shadow-sm p-4 md:p-8 print-report">
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <h2 className="text-2xl font-black">🗺️ {c.kind === 'DELIVERY' ? 'ডেলিভারির রুট ও আদায়' : 'আজকের রুট ও আদায়'}</h2>
        <div className="flex items-center gap-1 ml-auto no-print">
          <button onClick={() => setDate(addDays(date, -1))} className="border px-3 py-2 rounded-xl font-black">◀</button>
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="border rounded-xl px-2 py-2 text-sm font-bold" />
          <button onClick={() => setDate(addDays(date, 1))} className="border px-3 py-2 rounded-xl font-black">▶</button>
          <button onClick={() => window.print()} className="border px-4 py-2 rounded-xl font-bold">🖨</button>
        </div>
      </div>
      <p className="text-sm text-slate-600 mb-3">{fdate(d.date)}, {DAYS[wd]}। {c.kind === 'DELIVERY' ? `ডেলিভারি ম্যান গতকালের (${DAYS[(wd + 6) % 7]}) SR রুটে যান।` : 'SR এই দিনের রুটে যান।'}</p>

      {isAdmin && <div className="flex gap-1 mb-3 no-print">
        <button onClick={() => setView('SR')} className={`px-3 py-1.5 rounded-xl text-xs font-black ${view === 'SR' ? 'bg-slate-900 text-white' : 'border'}`}>SR-দের রুট</button>
        <button onClick={() => setView('DELIVERY')} className={`px-3 py-1.5 rounded-xl text-xs font-black ${view === 'DELIVERY' ? 'bg-slate-900 text-white' : 'border'}`}>ডেলিভারি ম্যানের রুট</button>
      </div>}

      {c.areas.length === 0 ? (
        <div className="p-5 rounded-2xl bg-slate-50 border text-center font-bold text-slate-500">এই দিনে কোনো রুট নেই।</div>
      ) : (<>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          <div className="p-3 rounded-2xl border bg-slate-50 col-span-2"><p className="text-[11px] font-bold text-slate-500">এলাকা</p><p className="font-black">{c.areas.join(', ')}</p></div>
          <div className="p-3 rounded-2xl border bg-slate-50"><p className="text-[11px] font-bold text-slate-500">বাকির দোকান</p><p className="text-xl font-black">{bn(c.shops.length)}টা · {tk(c.due)}</p></div>
          <div className="p-3 rounded-2xl border-2 border-rose-300 bg-rose-50"><p className="text-[11px] font-bold text-slate-500">আজ কমপক্ষে তুলবেন</p><p className="text-xl font-black text-rose-700">{tk(c.ask)}</p></div>
        </div>
        {c.byArea.map(g => (
          <div key={g.area} className="mb-4">
            <h3 className="font-black mb-1">📍 {g.area} <span className="text-xs font-bold text-slate-500">({bn(g.shops.length)}টা দোকান, {tk(g.shops.reduce((t: number, s: any) => t + Number(s.due), 0))})</span></h3>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">দোকান</th><th>কোম্পানি</th><th>বাকি</th><th>শেষ টাকা দিয়েছে</th><th>চাইবেন</th><th>কমপক্ষে</th></tr></thead>
                <tbody>{g.shops.map((s: any) => (
                  <tr key={s.customer_id + s.company} className="border-b">
                    <td className="py-1 font-bold">{s.name}{s.phone ? <a href={`tel:${s.phone}`} className="no-print ml-2 text-xs text-sky-700">📞</a> : null}</td>
                    <td className="text-xs">{s.company}</td>
                    <td className="font-black">{tk(s.due)}</td>
                    <td className={s.old ? 'text-rose-600 font-bold' : ''}>{bn(Number(s.days))} দিন আগে</td>
                    <td>{Number(s.want ?? s.ask) > 0 ? <b className="text-slate-800">{tk(s.want ?? s.ask)}</b> : <span className="text-xs text-slate-400">চলতি বাকি</span>}</td>
                    <td>{Number(s.ask) > 0 ? <b className="text-rose-700">{tk(s.ask)}</b> : <span className="text-xs text-slate-400">–</span>}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          </div>))}
        {c.kind === 'SR' && orders.length > 0 && (() => {
          const bySr: Record<string, any[]> = {};
          orders.forEach((o: any) => { (bySr[o.sr] = bySr[o.sr] || []).push(o); });
          return <div className="mb-4 rounded-2xl border-2 border-sky-300 bg-sky-50 p-3">
            <h3 className="font-black">🛒 আজ কোন দোকান থেকে কত টাকার অর্ডার নেবেন</h3>
            <p className="text-[11px] text-slate-500">গত ৩ মাসে যে দোকান যত কিনেছে, আজকের বিক্রির লক্ষ্য সেই অনুপাতে ভাগ করা (কমপক্ষে ৳৫০০)।</p>
            {Object.entries(bySr).map(([sr, list]) => (
              <div key={sr} className="mt-2 overflow-x-auto">
                {isAdmin && <p className="text-xs font-black">{sr} ({list[0].company}) · মোট {tk(list.reduce((t: number, o: any) => t + Number(o.target), 0))}</p>}
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">দোকান</th><th>এলাকা</th><th>সাধারণত এক বারে</th><th>আজ অর্ডার লক্ষ্য</th><th>আজ হয়েছে</th></tr></thead>
                  <tbody>{list.map((o: any) => (
                    <tr key={o.customer_id} className="border-b">
                      <td className="py-1 font-bold">{o.name}{o.phone ? <a href={`tel:${o.phone}`} className="no-print ml-2 text-xs text-sky-700">📞</a> : null}</td>
                      <td className="text-xs">{o.area}</td>
                      <td className="text-xs">{tk(o.usual)}</td>
                      <td className="font-black text-sky-800">{tk(o.target)}</td>
                      <td className={Number(o.today) >= Number(o.target) ? 'text-emerald-700 font-black' : ''}>{Number(o.today) > 0 ? tk(o.today) : '–'}</td>
                    </tr>))}</tbody>
                </table>
              </div>))}
          </div>;
        })()}
        {c.booking.length > 0 && <div className="mb-4">
          <h3 className="font-black mb-1">📅 এই রুটে শীতের বুকিংয়ের টাকা বাকি</h3>
          <table className="w-full text-sm"><thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">দোকান</th><th>এলাকা</th><th>বুকিং</th><th>দিয়েছে</th><th>বাকি</th></tr></thead>
            <tbody>{c.booking.map((b: any, i: number) => (<tr key={i} className="border-b"><td className="py-1 font-bold">{b.shop}</td><td className="text-xs">{b.area}</td><td>{tk(b.total)}</td><td>{tk(b.paid)}</td><td className="font-black text-rose-700">{tk(b.left)}</td></tr>))}</tbody></table>
        </div>}
        <div className="text-[11px] text-slate-500">"চাইবেন": দোকানে পুরো এই অঙ্কটা চাইবেন। "কমপক্ষে": ৩০ দিনের বেশি টাকা দেয়নি এমন দোকানের বাকি {d.deadline ? fdate(d.deadline) : 'মাসের শেষ'} পর্যন্ত যতবার এই রুটে যাওয়া হবে ততভাগে ভাগ করা; ৮ থেকে ৩০ দিনের বাকি থেকে এই যাত্রায় এক-চতুর্থাংশ। কমপক্ষে ৫০০ টাকা। ৭ দিনের কম পুরনো মেমোর টাকা যেমন দেয় তেমন দেবে।</div>
      </>)}

      {off && (off.shops || []).length > 0 && (
        <div className="mt-6 rounded-2xl border-2 border-slate-200 bg-slate-50 p-4">
          <button onClick={() => setShowOff(!showOff)} className="w-full text-left font-black">🧭 রুটের বাইরে, মাঝে মাঝে মাল যায় ({(off.areas || []).join(', ')}): {bn(off.shops.length)}টা দোকানে {tk(off.shops.reduce((t: number, s: any) => t + Number(s.due), 0))} বাকি {showOff ? '▲' : '▼'}</button>
          {showOff && <table className="w-full text-sm mt-2"><thead><tr className="text-left text-xs text-slate-500 border-b"><th className="py-1">দোকান</th><th>এলাকা</th><th>কোম্পানি</th><th>বাকি</th><th>শেষ টাকা</th></tr></thead>
            <tbody>{off.shops.map((s: any) => (<tr key={s.customer_id + s.company} className="border-b"><td className="py-1 font-bold">{s.name}{s.phone ? <a href={`tel:${s.phone}`} className="no-print ml-2 text-xs text-sky-700">📞</a> : null}</td><td className="text-xs">{s.area}</td><td className="text-xs">{s.company}</td><td className="font-black">{tk(s.due)}</td><td className={Number(s.days) > 30 ? 'text-rose-600 font-bold' : ''}>{bn(Number(s.days))} দিন আগে</td></tr>))}</tbody></table>}
          <p className="text-[11px] text-slate-500 mt-1">এই এলাকাগুলো কোনো দিনের রুটে নেই, তাই সকালের তালিকায় আসে না।</p>
        </div>)}

      {isAdmin && <>
        <h3 className="text-lg font-black mt-6 mb-2 no-print">✏️ SR-দের সাপ্তাহিক রুট</h3>
        <p className="text-xs text-slate-500 mb-2 no-print">আপনার ঠিক করা রুট (৩০ ডিসেম্বর), যাওয়ার ক্রমে। SR-দের শুক্রবার ছুটি, ডেলিভারি ম্যান পরের দিন একই রুটে যান, তাঁর শনিবার ছুটি। বদলাতে দিনের ঘরে চাপুন; যে ক্রমে টিক দেবেন সেই ক্রমেই বসবে।</p>
        <div className="overflow-x-auto no-print">
          <table className="w-full text-xs">
            <thead><tr className="text-left text-slate-500 border-b"><th className="py-1">SR</th>{[6, 0, 1, 2, 3, 4, 5].map(i => <th key={i} className={i === wd ? 'text-emerald-700' : ''}>{DAYS[i]}</th>)}</tr></thead>
            <tbody>{(d.people || []).map((p: any) => (
              <tr key={p.id} className="border-b align-top"><td className="py-1 font-black">{p.name}<div className="font-normal text-slate-500">{p.company}</div></td>
                {[6, 0, 1, 2, 3, 4, 5].map(i => { const a: string[] = (p.days || {})[i] || []; return (
                  <td key={i} className="p-1"><button onClick={() => setEdit({ uid: p.id, name: p.name, w: i, areas: a })} className={`w-full min-h-[40px] text-left rounded-lg border p-1 ${a.length ? 'bg-emerald-50 border-emerald-200' : 'bg-slate-50'}`}>{a.length ? a.join(' → ') : <span className="text-slate-400">{i === 5 ? 'ছুটি' : 'নেই'}</span>}</button></td>); })}
              </tr>))}</tbody>
          </table>
        </div>
        {edit && (
          <div className="fixed inset-0 z-[600] bg-black/40 flex items-end md:items-center justify-center p-3 no-print" onClick={() => setEdit(null)}>
            <div className="bg-white rounded-2xl p-4 w-full max-w-lg max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <h4 className="font-black mb-2">{edit.name}: {DAYS[edit.w]}-এর এলাকা</h4>
              <div className="grid grid-cols-2 gap-1">
                {/* মালিকের কথা (৩১ ডিসেম্বর): সব জায়গায় এরিয়া রুটের ক্রমে */}
                {orderAreas(allAreas, routeGroups).map(({ area: a, head, n }) => (
                  <React.Fragment key={a}>
                  {head && <div className="col-span-2 text-[10px] font-black text-cyan-700 mt-2">{head}</div>}
                  <label className={`flex items-center gap-2 p-2 rounded-lg border text-sm ${edit.areas.includes(a) ? 'bg-emerald-50 border-emerald-300' : ''}`}>
                    <input type="checkbox" checked={edit.areas.includes(a)} onChange={e => setEdit({ ...edit, areas: e.target.checked ? [...edit.areas, a] : edit.areas.filter(x => x !== a) })} /><span className="text-slate-400 text-xs">{n}.</span>{a}
                  </label>
                  </React.Fragment>))}
              </div>
              <div className="flex gap-2 mt-3 sticky bottom-0 bg-white pt-2">
                <button disabled={busy} onClick={saveRoute} className="flex-1 bg-emerald-600 text-white py-3 rounded-xl font-black">সেভ</button>
                <button onClick={() => setEdit(null)} className="border px-4 py-3 rounded-xl">না</button>
              </div>
            </div>
          </div>)}

        <div className="mt-6 rounded-2xl border-2 border-indigo-200 bg-indigo-50 p-4 no-print">
          <h3 className="font-black">🔔 রোজ সকালে ফোনে মনে করানো</h3>
          <p className="text-sm mt-1">রোজ সকাল ৮টায় প্রত্যেক SR তার আজকের রুটের দোকান, কত বাকি আর আজ কমপক্ষে কত তুলতে হবে, ফোনে পাবেন। ডেলিভারি ম্যান পাবেন গতকালের SR রুটের তালিকা আর বুকিংয়ের বাকি।</p>
          <p className="text-sm mt-1 font-bold">এখন: {rem?.enabled ? <span className="text-emerald-700">চালু ✅</span> : <span className="text-rose-700">বন্ধ</span>}{rem?.updated_by ? <span className="font-normal text-slate-500"> · শেষ বদলেছেন {rem.updated_by}</span> : null}</p>
          {rem?.last_result?.sent != null && <p className="text-xs text-slate-600">শেষবার {bn(rem.last_result.sent)}টা ফোনে গেছে{rem.last_result.no_phone?.length ? `; নোটিফিকেশন চালু নেই: ${rem.last_result.no_phone.join(', ')}` : ''}।</p>}
          <div className="flex flex-wrap gap-2 mt-2">
            <button disabled={busy} onClick={preview} className="bg-white border-2 border-indigo-300 px-4 py-2 rounded-xl font-black text-sm">📲 এই দিনের নমুনা শুধু আমার ফোনে পাঠান</button>
            {rem?.enabled
              ? <button disabled={busy} onClick={() => toggle(false)} className="bg-rose-600 text-white px-4 py-2 rounded-xl font-black text-sm">বন্ধ করুন</button>
              : <button disabled={busy} onClick={() => toggle(true)} className="bg-emerald-600 text-white px-4 py-2 rounded-xl font-black text-sm">চালু করুন</button>}
          </div>
        </div>
      </>}
    </div>
  );
};


/** 🏠 হোম পাতার ছোট বাক্স (মালিকের কথা, ৩০ ডিসেম্বর: "ড্যাশবোর্ডে দিয়ে দিবে"): আজকের রুট, কত দোকানে কত বাকি, আজ কমপক্ষে কত, প্রথম কয়েকটা দোকান */
export const RouteTodayCard: React.FC<{ user: any; onOpen?: () => void }> = ({ user, onOpen }) => {
  const role = String(user?.role || '').toUpperCase();
  const [d, setD] = useState<any>(null);
  useEffect(() => { supabase.rpc('ifza_route_day', { p_date: bdToday() }).then(({ data, error }) => { if (!error) setD(data); }); }, []);
  if (!d) return null;
  const kinds: ('SR' | 'DELIVERY')[] = role === 'DELIVERY' ? ['DELIVERY'] : role === 'STAFF' ? ['SR'] : ['SR', 'DELIVERY'];
  const wd = Number(d.weekday);
  const blocks = kinds.map(k => {
    const routes = (d.routes || []).filter((r: any) => r.kind === k);
    const areas: string[] = [...new Set(routes.map((r: any) => String(r.area)))] as string[];
    const shops = (d.shops || []).filter((s: any) => s.kind === k);
    const top = shops.filter((s: any) => Number(s.ask) > 0).sort((a: any, b: any) => Number(b.ask) - Number(a.ask)).slice(0, 5);
    const book = (d.booking || []).filter((b: any) => areas.includes(String(b.area)));
    return { k, areas, shops, top, book, due: shops.reduce((t: number, s: any) => t + Number(s.due), 0), ask: shops.reduce((t: number, s: any) => t + Number(s.ask), 0) };
  });
  return (
    <div className="mb-6 rounded-[2rem] border-2 border-emerald-300 bg-emerald-50 p-4 md:p-5">
      <div className="flex items-center gap-2 mb-2">
        <p className="font-black text-emerald-900">🗺️ আজ {DAYS[wd]}: রুট ও আদায়</p>
        {onOpen && <button onClick={onOpen} className="ml-auto text-xs font-black underline text-emerald-800">সব দোকান দেখুন ➔</button>}
      </div>
      {blocks.map(b => (
        <div key={b.k} className="mb-2 last:mb-0">
          {kinds.length > 1 && <p className="text-[11px] font-black text-slate-500">{b.k === 'SR' ? 'SR-দের রুট' : 'ডেলিভারি ম্যানের রুট'}</p>}
          {b.areas.length === 0 ? <p className="text-sm font-bold text-slate-500">{b.k === 'SR' && wd === 5 ? 'আজ SR-দের ছুটি।' : b.k === 'DELIVERY' && wd === 6 ? 'আজ ডেলিভারি ম্যানের ছুটি।' : 'আজ কোনো রুট নেই।'}</p> : (<>
            <p className="text-sm font-bold">{b.areas.join(' → ')}</p>
            <p className="text-sm mt-1">{bn(b.shops.length)}টা দোকানে বাকি <b>{tk(b.due)}</b>{b.ask > 0 ? <> · আজ কমপক্ষে <b className="text-rose-700">{tk(b.ask)}</b></> : null}</p>
            {b.top.length > 0 && <div className="mt-1 flex flex-wrap gap-1">{b.top.map((s: any) => <span key={s.customer_id + s.company} className="px-2 py-1 rounded-lg bg-white border text-[11px] font-bold">{s.name}{kinds.length > 1 || role === 'DELIVERY' ? ` (${s.company})` : ''}: {tk(s.want ?? s.ask)}</span>)}</div>}
            {b.book.length > 0 && <p className="text-[11px] font-bold text-amber-800 mt-1">📅 বুকিংয়ের টাকা বাকি {bn(b.book.length)}টা দোকানে {tk(b.book.reduce((t: number, x: any) => t + Number(x.left), 0))}</p>}
          </>)}
        </div>))}
    </div>
  );
};

export default RouteToday;
