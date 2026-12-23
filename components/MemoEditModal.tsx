import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from '../lib/supabase';
import { sendSMS } from '../lib/sms';
import { withShopLink } from '../lib/shopLink';

// ✏️ মেমো সংশোধন: মাল ফেরত, পিস বদল, দাম বদল
// আসল মেমো বদলায় না। সেভ করলে ডেটাবেস (ifza_memo_edit) একটা "সংশোধনী" লেনদেন বানায়, যাতে
// শুধু পার্থক্য থাকে — তাতেই স্টক, দোকানের বাকি আর লাভ-লস ঠিক হয়। হিসাব সংশোধনের দিনের মাসে পড়ে।

export const memoNoOf = (id: string, date?: string, meta?: any) => {
  const d = date ? new Date(date) : new Date();
  const yr = String(d.getFullYear()).slice(-2);
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const serial = meta?.daily_serial ? String(meta.daily_serial).padStart(4, '0') : String(id || '').slice(-4).toUpperCase();
  return `INV-${yr}${mo}${day}-${serial}`;
};

/** সংশোধনী লেনদেনের ওপর লেখা: কোন মেমোর সংশোধন */
export const editOfLabel = (tx: any) => {
  const m = tx?.meta || {};
  if (m.memo_edit !== true && m.memo_edit !== 'true') return '';
  const no = memoNoOf(String(m.edit_of || ''), m.edit_of_at, m.edit_of_serial ? { daily_serial: m.edit_of_serial } : undefined);
  return `${no}-এর সংশোধন${m.edit_no ? ` #${m.edit_no}` : ''}`;
};

export const isMemoEditTx = (tx: any) => tx?.meta?.memo_edit === true || tx?.meta?.memo_edit === 'true';

/** এই মেমো কি সংশোধন করা যায় (পণ্যের বিক্রির লাইন আছে, নিজে সংশোধনী নয়) */
export const canEditMemo = (tx: any) => {
  if (!tx || tx.payment_type !== 'DUE' || isMemoEditTx(tx) || !Array.isArray(tx.items)) return false;
  if (/(opening balance|manual adjustment|সমন্বয়)/i.test(String(tx.items?.[0]?.note || ''))) return false;
  return tx.items.some((it: any) => lineKind(it) === 'SALE' && isUuid(it?.id));
};

const isUuid = (s: any) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const lineKind = (it: any) => String(it?.action || it?.type || 'SALE').toUpperCase();
const priceOf = (it: any) => num(it?.price) || num(it?.sellingPrice);
const tpOf = (it: any) => num(it?.tp) || priceOf(it);
const r2 = (n: number) => Math.round(n * 100) / 100;
const tk = (n: number) => `৳${r2(n).toLocaleString('en-IN')}`;

/** ডেটাবেসের ifza_memo_total-এর মতোই হিসাব */
const memoTotal = (items: any[], g: number) => {
  let s = 0, tpSub = 0;
  items.forEach((it) => {
    const k = lineKind(it);
    const sg = k === 'RETURN' ? -1 : k === 'REPLACE' ? 0 : 1;
    s += sg * priceOf(it) * num(it.qty);
    tpSub += sg * tpOf(it) * num(it.qty);
  });
  return s - (tpSub > 0 ? (g / 100) * tpSub : 0);
};

type Draft = { qty: string; price: string; ret: string };

interface Props {
  memo: any;                 // transactions row (customers যুক্ত থাকলে ভালো)
  phone?: string;            // দোকানের মোবাইল
  shopName?: string;
  userName: string;
  onClose: () => void;
  onSaved?: (res: any) => void;
}

const MemoEditModal: React.FC<Props> = ({ memo, phone, shopName, userName, onClose, onSaved }) => {
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [state, setState] = useState<any>(null);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [globalPct, setGlobalPct] = useState('0');
  const [reason, setReason] = useState('');
  const [sendSms, setSendSms] = useState(true);
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState<{ res: any; due: number | null; sms: string } | null>(null);

  const memoNo = memoNoOf(memo.id, memo.created_at, memo.meta);
  const mobile = phone || memo?.customers?.phone || '';
  const name = shopName || memo?.customers?.name || '';

  const load = async () => {
    setLoading(true); setErr('');
    const { data, error } = await supabase.rpc('ifza_memo_state', { p_memo: memo.id });
    if (error || !data?.ok) { setErr(error?.message || data?.error || 'মেমো আনা যায়নি'); setLoading(false); return; }
    setState(data);
    const items: any[] = Array.isArray(data.state?.items) ? data.state.items : [];
    const d: Record<number, Draft> = {};
    items.forEach((it, k) => { d[k] = { qty: String(num(it.qty)), price: String(priceOf(it)), ret: '' }; });
    setDrafts(d);
    setGlobalPct(String(num(data.state?.global_pct)));
    setLoading(false);
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [memo.id]);

  const curItems: any[] = useMemo(() => (Array.isArray(state?.state?.items) ? state.state.items : []), [state]);
  const curG = num(state?.state?.global_pct);
  const curAmt = num(state?.state?.amount);
  const editable = (it: any) => lineKind(it) === 'SALE' && isUuid(it?.id);

  const newItems = useMemo(() => curItems.map((it, k) => {
    if (!editable(it) || !drafts[k]) return it;
    return { ...it, qty: num(drafts[k].qty), price: num(drafts[k].price), sellingPrice: undefined };
  }), [curItems, drafts]);
  const newG = num(globalPct);

  const delta = useMemo(() => (state ? r2(memoTotal(newItems, newG) - memoTotal(curItems, curG)) : 0), [state, newItems, newG, curItems, curG]);
  const newAmt = r2(curAmt + delta);

  const changes = useMemo(() => curItems.map((it, k) => {
    if (!editable(it)) return null;
    const qc = num(it.qty), qn = num(drafts[k]?.qty), pc = priceOf(it), pn = num(drafts[k]?.price);
    if (qc === qn && pc === pn) return null;
    return { k, name: it.name, qc, qn, pc, pn };
  }).filter(Boolean) as any[], [curItems, drafts]);

  const bad = useMemo(() => {
    const out: string[] = [];
    curItems.forEach((it, k) => {
      if (!editable(it) || !drafts[k]) return;
      const q = Number(drafts[k].qty), p = Number(drafts[k].price);
      if (!Number.isInteger(q) || q < 0) out.push(`${it.name}: পিস ০ বা তার বেশি পূর্ণ সংখ্যা দিন`);
      if (!Number.isFinite(p) || p < 0) out.push(`${it.name}: দর ঠিক নেই`);
    });
    if (!(newG >= 0 && newG <= 100)) out.push('অতিরিক্ত ছাড় ০ থেকে ১০০% দিন');
    return out;
  }, [curItems, drafts, newG]);

  const setD = (k: number, patch: Partial<Draft>) => setDrafts((d) => ({ ...d, [k]: { ...d[k], ...patch } }));
  const onRet = (k: number, v: string) => {
    const cur = num(curItems[k]?.qty);
    const r = Math.max(0, Math.min(cur, Math.floor(num(v))));
    setD(k, { ret: v, qty: String(v === '' ? cur : cur - r) });
  };

  const changedAny = changes.length > 0 || newG !== curG;

  const save = async () => {
    if (!changedAny) { alert('কিছুই বদলাননি'); return; }
    if (bad.length) { alert(bad.join('\n')); return; }
    const back = changes.filter((c) => c.qn < c.qc).map((c) => `• ${c.name}: ${c.qc - c.qn} পিস স্টকে ফিরবে`);
    const out = changes.filter((c) => c.qn > c.qc).map((c) => `• ${c.name}: আরও ${c.qn - c.qc} পিস স্টক থেকে যাবে`);
    const msg = `মেমো ${memoNo} সংশোধন করবেন?\n\nআগের বিল ${tk(curAmt)} → নতুন বিল ${tk(newAmt)}\n` +
      `দোকানের বাকি ${delta < 0 ? `${tk(-delta)} কমবে` : delta > 0 ? `${tk(delta)} বাড়বে` : 'একই থাকবে'}\n` +
      (back.length || out.length ? `\n${[...back, ...out].join('\n')}\n` : '') +
      (sendSms && mobile ? `\nদোকানে (${mobile}) SMS যাবে।` : '');
    if (!confirm(msg)) return;
    setSaving(true);
    try {
      const lines: { k: number; qty: number; price: number }[] = [];
      curItems.forEach((it, k) => {
        if (!editable(it) || !drafts[k]) return;
        const qty = num(drafts[k].qty), price = num(drafts[k].price);
        if (num(it.qty) !== qty || priceOf(it) !== price) lines.push({ k, qty, price });
      });
      const { data, error } = await supabase.rpc('ifza_memo_edit', {
        p_memo: memo.id, p_lines: lines, p_global: newG !== curG ? newG : null,
        p_reason: reason.trim() || null, p_by: userName,
      });
      if (error) throw error;
      // সংশোধনের পর দোকানের এই কোম্পানির বাকি
      let due: number | null = null;
      const { data: etx } = await supabase.from('transactions').select('meta').eq('id', data.edit_tx).maybeSingle();
      if (etx?.meta?.final_balance !== undefined && etx?.meta?.final_balance !== null) due = num(etx.meta.final_balance);
      let smsNote = '';
      if (sendSms) {
        if (!mobile) smsNote = 'দোকানের মোবাইল নম্বর নেই, তাই SMS যায়নি।';
        else {
          const change = data.delta < 0 ? `${tk(-data.delta)} কমেছে` : data.delta > 0 ? `${tk(data.delta)} বেড়েছে` : 'টাকা একই আছে';
          const text = await withShopLink(
            `প্রিয় কাস্টমার, আপনার ${memo.company} মেমো ${memoNo}-এর হিসাব পরিবর্তন করা হয়েছে (${change})।` +
            (due !== null ? ` এখন আপনার বর্তমান বাকি ${tk(due)}।` : '') + ' ধন্যবাদ - ইফজা ইআরপি',
            memo.customer_id);
          const r = await sendSMS(mobile, text, memo.customer_id);
          smsNote = r.success ? `দোকানে SMS চলে গেছে (${mobile})।` : `SMS যায়নি: ${r.error || ''}`;
        }
      }
      setDone({ res: data, due, sms: smsNote });
      onSaved?.(data);
    } catch (e: any) {
      alert('সংশোধন হয়নি: ' + (e?.message || e));
    } finally { setSaving(false); }
  };

  // পাতার অন্য অংশের ভেতরে না রেখে সরাসরি body-তে বসাই, যাতে কোনো ঘরের "overflow hidden" এটাকে আটকে না দেয়।
  // মাঝের অংশ নিজে স্ক্রল হয়; ওপরের নাম আর নিচের হিসাব + সেভ বোতাম সবসময় দেখা যায়।
  const ui = (
    <div className="fixed inset-0 bg-slate-950/90 z-[6000] flex justify-center items-stretch sm:items-center p-2 sm:p-4 text-black">
      <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[96vh] shadow-2xl flex flex-col overflow-hidden" style={{ maxHeight: 'calc(100dvh - 1rem)' }}>
        <div className="flex justify-between items-start gap-3 px-4 sm:px-6 pt-4 pb-3 border-b shrink-0">
          <div>
            <h3 className="text-xl font-black text-slate-900">✏️ মেমো সংশোধন</h3>
            <p className="text-[12px] font-bold text-slate-500 mt-1">{memoNo} · {name} · {memo.company}</p>
            <p className="text-[11px] text-slate-400">মেমোর তারিখ: {new Date(memo.created_at).toLocaleDateString('bn-BD')}</p>
          </div>
          <button onClick={onClose} className="text-3xl text-slate-300 hover:text-rose-500 font-black leading-none">✕</button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4" style={{ WebkitOverflowScrolling: 'touch' }}>

        {loading ? <p className="py-10 text-center font-black text-cyan-600 animate-pulse">লোড হচ্ছে…</p>
          : err ? <p className="py-6 text-center font-bold text-rose-600">{err}</p>
          : done ? (
            <div className="space-y-3">
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200">
                <p className="font-black text-emerald-700 text-lg">✅ সংশোধন সেভ হয়েছে</p>
                <p className="text-sm font-bold text-slate-700 mt-1">মেমোর বিল এখন {tk(num(done.res.after))} (আগে {tk(num(done.res.before))})</p>
                {done.due !== null && <p className="text-sm font-bold text-slate-700">দোকানের {memo.company} বাকি এখন {tk(done.due)}</p>}
                {done.sms && <p className="text-sm font-bold text-slate-600 mt-1">{done.sms}</p>}
                {Array.isArray(done.res.negative_stock) && done.res.negative_stock.length > 0 && (
                  <p className="text-sm font-bold text-amber-700 mt-1">⚠️ স্টক শূন্যের নিচে: {done.res.negative_stock.map((x: any) => `${x.name} (${x.stock})`).join(', ')}</p>
                )}
                <p className="text-[11px] text-slate-500 mt-2">আসল মেমো যেমন ছিল তেমনই আছে। সংশোধনীটা আজকের তারিখে আলাদা মেমো নম্বরে লেখা হয়েছে।</p>
              </div>
              <button onClick={onClose} className="w-full py-4 rounded-2xl bg-slate-900 text-white font-black">ঠিক আছে</button>
            </div>
          ) : (
            <>
              <div className="space-y-2">
                {curItems.map((it, k) => {
                  const ed = editable(it);
                  const d = drafts[k];
                  const qn = num(d?.qty), pn = num(d?.price), qc = num(it.qty), pc = priceOf(it);
                  const changed = ed && (qn !== qc || pn !== pc);
                  return (
                    <div key={k} className={`rounded-2xl border p-3 ${changed ? 'border-amber-400 bg-amber-50' : ed ? 'border-slate-200' : 'border-slate-100 bg-slate-50 opacity-70'}`}>
                      <div className="flex justify-between gap-2">
                        <p className="font-black text-[13px] text-slate-800">{k + 1}. {it.name}
                          {lineKind(it) === 'RETURN' && <span className="text-rose-600"> [ফেরত]</span>}
                          {lineKind(it) === 'REPLACE' && <span className="text-blue-600"> [রিপ্লেস]</span>}
                        </p>
                        <p className="text-[12px] font-bold text-slate-500 whitespace-nowrap">এখন: {qc} পিস × {tk(pc)}</p>
                      </div>
                      {ed && d ? (
                        <div className="grid grid-cols-3 gap-2 mt-2">
                          <label className="text-[10px] font-black text-rose-600">কত পিস ফেরত এল
                            <input type="number" min={0} inputMode="numeric" value={d.ret} placeholder="০" onChange={(e) => onRet(k, e.target.value)}
                              className="w-full mt-1 p-3 rounded-xl border border-rose-200 bg-white font-black text-sm outline-none focus:border-rose-500" />
                          </label>
                          <label className="text-[10px] font-black text-slate-600">মোট পিস (নতুন)
                            <input type="number" min={0} inputMode="numeric" value={d.qty} onChange={(e) => setD(k, { qty: e.target.value, ret: '' })}
                              className="w-full mt-1 p-3 rounded-xl border border-slate-300 bg-white font-black text-sm outline-none focus:border-cyan-600" />
                          </label>
                          <label className="text-[10px] font-black text-slate-600">দর (নতুন)
                            <input type="number" min={0} step="0.01" inputMode="decimal" value={d.price} onChange={(e) => setD(k, { price: e.target.value })}
                              className="w-full mt-1 p-3 rounded-xl border border-slate-300 bg-white font-black text-sm outline-none focus:border-cyan-600" />
                          </label>
                        </div>
                      ) : (
                        <p className="text-[10px] font-bold text-slate-400 mt-1">{lineKind(it) === 'REPLACE' ? 'রিপ্লেসের লাইন রিপ্লেস পাতায় বদলান' : 'এই লাইন বদলানো যায় না'}</p>
                      )}
                      {changed && (
                        <p className="text-[11px] font-bold text-amber-800 mt-2">
                          {qn !== qc && (qn < qc ? `${qc - qn} পিস স্টকে ফিরবে। ` : `আরও ${qn - qc} পিস স্টক থেকে যাবে। `)}
                          {pn !== pc && `দর ${tk(pc)} → ${tk(pn)}। `}
                          লাইনের টাকা {tk(qc * pc)} → {tk(qn * pn)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <label className="text-[11px] font-black text-slate-600">মেমোর অতিরিক্ত ছাড় % (TP-র ওপর)
                  <input type="number" min={0} max={100} step="0.01" value={globalPct} onChange={(e) => setGlobalPct(e.target.value)}
                    className="w-full mt-1 p-3 rounded-xl border border-slate-300 font-black text-sm outline-none focus:border-cyan-600" />
                </label>
                <label className="text-[11px] font-black text-slate-600">কারণ (যেমন: ২টা ফেরত দিল)
                  <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="না লিখলেও চলবে"
                    className="w-full mt-1 p-3 rounded-xl border border-slate-300 font-bold text-sm outline-none focus:border-cyan-600" />
                </label>
              </div>

              <label className="flex items-center gap-3 p-3 rounded-2xl bg-blue-50 border border-blue-100 font-bold text-[13px] text-blue-800">
                <input type="checkbox" checked={sendSms} onChange={(e) => setSendSms(e.target.checked)} className="w-5 h-5" />
                সেভের পর দোকানে SMS যাবে: "হিসাব পরিবর্তন করা হয়েছে, বর্তমান বাকি…" {mobile ? `(${mobile})` : '(মোবাইল নম্বর নেই)'}
              </label>

              {Array.isArray(state?.edits) && state.edits.length > 0 && (
                <div className="pt-2 border-t">
                  <p className="text-[11px] font-black text-slate-500 mb-1">আগের সংশোধন</p>
                  {state.edits.map((e: any) => (
                    <p key={e.no} className="text-[11px] font-bold text-slate-600">
                      #{e.no} · {new Date(e.at).toLocaleString('bn-BD', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {e.by || ''} ·
                      {' '}{tk(num(e.before))} → {tk(num(e.after))}{e.reason ? ` · ${e.reason}` : ''}
                    </p>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-slate-400">আসল মেমো বদলাবে না। সংশোধনটা আজকের তারিখে আলাদা "সংশোধনী" হয়ে লেখা হবে, তাই আগের মাসের হিসাব বদলাবে না।</p>
            </>
          )}
        </div>

        {!loading && !err && !done && (
          <div className="shrink-0 border-t bg-white px-4 sm:px-6 py-3 space-y-2">
              <div className="rounded-2xl bg-slate-900 text-white px-4 py-2 space-y-0.5">
                <p className="flex justify-between font-bold text-sm"><span>এখনকার বিল</span><span>{tk(curAmt)}</span></p>
                <p className="flex justify-between font-black text-base"><span>নতুন বিল</span><span>{tk(newAmt)}</span></p>
                <p className={`flex justify-between font-black text-sm ${delta < 0 ? 'text-emerald-300' : delta > 0 ? 'text-amber-300' : 'text-slate-400'}`}>
                  <span>দোকানের বাকি</span>
                  <span>{delta < 0 ? `${tk(-delta)} কমবে` : delta > 0 ? `${tk(delta)} বাড়বে` : 'একই থাকবে'}</span>
                </p>
              </div>

              {bad.length > 0 && <p className="text-[12px] font-bold text-rose-600">{bad.join(' · ')}</p>}

              <button onClick={save} disabled={saving || !changedAny || bad.length > 0}
                className="w-full py-4 rounded-2xl bg-emerald-600 disabled:bg-slate-300 text-white font-black text-[14px] shadow-xl active:scale-95">
                {saving ? 'সেভ হচ্ছে…' : 'সংশোধন সেভ করুন ✓'}
              </button>

          </div>
        )}
      </div>
    </div>
  );
  return createPortal(ui, document.body);
};

export default MemoEditModal;
