import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from '../types';
import { supabase, bdMonth } from '../lib/supabase';
import { shrinkImage, scanMemo } from '../lib/memoScan';
import { playChime, isSoundOn, setSoundOn } from '../lib/chime';
import { notifyPush, ensurePushSubscription, isPushSubscribed, pushSupported, pushPermission, isIOS, isStandalone } from '../lib/push';
import { parseOrderText, bestMatches, searchShops } from '../lib/orderMatch';
import { defaultOrderPrice, isCableCo, isTranstecCo, tk, RateMode } from '../lib/orderPrice';
import TeamChat, { teamUnreadCount } from './TeamChat';

// 💬 চ্যাট ও অর্ডার: অ্যাডমিন আর প্রতিটা SR/ডেলিভারি স্টাফের আলাদা কথোপকথন।
// সাধারণ মেসেজের পাশাপাশি "🧾 অর্ডার" পাঠানো যায়: দোকানের নাম + "ইকো 5 ওয়াট 20 পিস" এভাবে লিখলে
// পণ্য মিলে যায়, দাম বসে, গুণ করে মোট বিল দেখায়। পাঠালে অন্যজনের ফোনে নোটিফিকেশন যায়।
// অর্ডার পাঠালে স্টক বা বাকি বদলায় না — অ্যাডমিন "মেমো বানান" চেপে সেলস মেমো সেভ করলে তবেই বদলায়।
// SR শুধু নিজের কথোপকথন দেখে (ডাটাবেসের নিয়মেই আটকানো); অ্যাডমিন সবারটা দেখে।
// ডেলিভারি ম্যান সব অর্ডার আর অর্ডারের নিচের কথা দেখেন, মাল গোছানো/ডেলিভারি হয়েছে চাপেন (SR-অ্যাডমিনের সাধারণ কথা দেখেন না)।

// kind 'REPLACE' = দোকানের খারাপ মাল বদলে ভালো মাল দেওয়া (দাম ০, মোট বিলে ধরা হয় না; মেমোতে রিপ্লেস লাইন হয়)
interface OrderLine { product_id: string; name: string; qty: number; price: number; amount: number; raw?: string; kind?: 'REPLACE' }
interface OrderData { company: string; shop_id: string; shop_name: string; shop_address?: string; rate_mode?: RateMode; lines: OrderLine[]; total: number; note?: string }
interface Msg {
  id: number; created_at: string; staff_id: string; sender_id: string; sender_name: string; from_admin: boolean; body: string; read_at: string | null;
  kind: 'text' | 'order'; order_data: OrderData | null; order_status: 'PENDING' | 'SEEN' | 'DONE' | 'CANCELLED' | null;
  order_status_at: string | null; order_status_by: string | null; order_memo_tx: string | null;
  reply_to?: number | null; delivery_status?: 'PACKED' | 'DELIVERED' | null; delivery_status_at?: string | null; delivery_status_by?: string | null;
}
interface Staff { id: string; name: string; role: string; company: string }

const timeBn = (s: string) => new Date(s).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const statusBn: Record<string, string> = { PENDING: '⏳ অপেক্ষায়', SEEN: '👀 অ্যাডমিন দেখেছেন', DONE: '✅ মেমো হয়েছে', CANCELLED: '❌ বাতিল' };
const statusCls: Record<string, string> = { PENDING: 'bg-amber-100 text-amber-800', SEEN: 'bg-sky-100 text-sky-800', DONE: 'bg-emerald-100 text-emerald-800', CANCELLED: 'bg-slate-200 text-slate-600' };
const delivBn: Record<string, string> = { PACKED: '📦 মাল গোছানো হয়েছে', DELIVERED: '🚚 ডেলিভারি হয়েছে' };
const delivCls: Record<string, string> = { PACKED: 'bg-violet-100 text-violet-800', DELIVERED: 'bg-emerald-600 text-white' };

interface Props { user: User; onOpenMemo?: (company: string) => void }

// ───────────────── একটা অর্ডারের কার্ড (চ্যাটে আর ডেলিভারি ম্যানের তালিকায় একই) ─────────────────
interface CardProps {
  m: Msg; user: User; notes: Msg[]; busy: boolean; showNotes?: boolean;
  onStatus: (m: Msg, s: 'SEEN' | 'DONE' | 'CANCELLED') => void;
  onDelivery: (m: Msg, s: 'PACKED' | 'DELIVERED') => void;
  onNote: (m: Msg, body: string) => Promise<boolean>;
  onMemo?: (m: Msg) => void;
}
const OrderCard: React.FC<CardProps> = ({ m, user, notes, busy, showNotes, onStatus, onDelivery, onNote, onMemo }) => {
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [sendingNote, setSendingNote] = useState(false);
  const o = m.order_data!; const st = m.order_status || 'PENDING';
  const isAdmin = user.role === 'ADMIN'; const isDelivery = user.role === 'DELIVERY';
  const mine = m.sender_id === user.id;
  const open = st === 'PENDING' || st === 'SEEN';
  const cancelled = st === 'CANCELLED';
  const ds = m.delivery_status || null;
  const canNote = isAdmin || isDelivery || m.staff_id === user.id;
  const rpPcs = (o.lines || []).filter(l => l.kind === 'REPLACE').reduce((s, l) => s + (Number(l.qty) || 0), 0);
  const sendNote = async () => {
    const b = noteText.trim(); if (!b) return;
    setSendingNote(true);
    const ok = await onNote(m, b);
    setSendingNote(false);
    if (ok) { setNoteText(''); setNoteOpen(false); }
  };
  return (
    <div className="w-full rounded-2xl border-2 border-amber-300 bg-white overflow-hidden">
      <div className="px-3 py-2 bg-amber-50 border-b border-amber-200 flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <p className="text-[10px] font-black text-amber-700">🧾 অর্ডার · {m.sender_name} · {o.company}{isTranstecCo(o.company) ? ` (${o.rate_mode === 'TP' ? 'TP' : 'ETP'} দর)` : ''}</p>
          <p className="font-black text-[15px] text-slate-900">{o.shop_name}</p>
          {o.shop_address && <p className="text-[10px] font-bold text-slate-500">{o.shop_address}</p>}
        </div>
        <div className="flex flex-col items-end gap-1 shrink-0">
          <span className={`text-[10px] font-black px-2 py-1 rounded-full ${statusCls[st]}`}>{statusBn[st]}</span>
          {ds && <span className={`text-[10px] font-black px-2 py-1 rounded-full ${delivCls[ds]}`}>{delivBn[ds]}</span>}
        </div>
      </div>
      <table className="w-full text-[12px]">
        <tbody>
          {(o.lines || []).map((l, i) => l.kind === 'REPLACE' ? (
            <tr key={i} className="border-b border-cyan-100 bg-cyan-50">
              <td className="px-3 py-1.5 font-bold text-slate-800"><span className="text-[10px] font-black text-white bg-cyan-600 rounded px-1.5 py-0.5 mr-1">🔄 রিপ্লেস</span>{l.name}</td>
              <td className="px-1 py-1.5 text-right font-black text-cyan-800 whitespace-nowrap">{l.qty} পিস</td>
              <td className="px-3 py-1.5 text-right font-black text-cyan-800 whitespace-nowrap">বদলে দিন</td>
            </tr>
          ) : (
            <tr key={i} className="border-b border-slate-100">
              <td className="px-3 py-1.5 font-bold text-slate-800">{l.name}</td>
              <td className="px-1 py-1.5 text-right font-bold text-slate-500 whitespace-nowrap">{l.qty} × {tk(l.price)}</td>
              <td className="px-3 py-1.5 text-right font-black text-slate-900 whitespace-nowrap">{tk(l.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="px-3 py-2 flex items-center justify-between bg-slate-50">
        <span className="text-[12px] font-black text-slate-600">মোট বিল</span>
        <span className="text-[16px] font-black text-slate-900">{tk(o.total)}</span>
      </div>
      {rpPcs > 0 && <p className="px-3 py-1.5 text-[12px] font-black text-cyan-800 bg-cyan-50 border-t border-cyan-100">🔄 রিপ্লেস {rpPcs} পিস: ভালো মাল দিন, দোকানের খারাপ মাল ফেরত আনুন (বিলে ধরা হয়নি)</p>}
      {o.note && <p className="px-3 py-1 text-[12px] font-bold text-slate-600">📝 {o.note}</p>}
      {(st === 'DONE' || st === 'CANCELLED') && m.order_status_by && <p className="px-3 pb-1 text-[10px] font-bold text-slate-400">{statusBn[st]} — {m.order_status_by}{m.order_status_at ? `, ${timeBn(m.order_status_at)}` : ''}</p>}
      {ds && m.delivery_status_by && <p className="px-3 pb-1 text-[10px] font-bold text-slate-400">{delivBn[ds]} — {m.delivery_status_by}{m.delivery_status_at ? `, ${timeBn(m.delivery_status_at)}` : ''}</p>}
      <div className="px-3 py-2 flex flex-wrap gap-2 border-t border-slate-100">
        {isAdmin && st === 'PENDING' && <button disabled={busy} onClick={() => onStatus(m, 'SEEN')} className="px-3 py-1.5 rounded-lg bg-sky-600 text-white text-[12px] font-black disabled:opacity-50">👀 দেখেছি</button>}
        {isAdmin && open && onMemo && <button disabled={busy} onClick={() => onMemo(m)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-[12px] font-black disabled:opacity-50">📝 মেমো বানান</button>}
        {isAdmin && open && <button disabled={busy} onClick={() => onStatus(m, 'DONE')} className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-700 text-[12px] font-black disabled:opacity-50" title="মেমো আগেই অন্যভাবে হয়ে থাকলে">✓ মেমো হয়ে গেছে</button>}
        {(isAdmin || isDelivery) && !cancelled && !ds && <button disabled={busy} onClick={() => onDelivery(m, 'PACKED')} className="px-3 py-1.5 rounded-lg bg-violet-600 text-white text-[12px] font-black disabled:opacity-50">📦 মাল গোছানো হয়েছে</button>}
        {(isAdmin || isDelivery) && !cancelled && ds !== 'DELIVERED' && <button disabled={busy} onClick={() => onDelivery(m, 'DELIVERED')} className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-[12px] font-black disabled:opacity-50">🚚 ডেলিভারি হয়েছে</button>}
        {open && (isAdmin || (mine && st === 'PENDING' && user.role === 'STAFF')) && <button disabled={busy} onClick={() => onStatus(m, 'CANCELLED')} className="px-3 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-600 text-[12px] font-black disabled:opacity-50">❌ বাতিল</button>}
        {canNote && !noteOpen && <button onClick={() => setNoteOpen(true)} className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-[12px] font-black">💬 অর্ডারে লিখুন{notes.length ? ` (${notes.length})` : ''}</button>}
      </div>
      {showNotes && notes.length > 0 && (
        <div className="px-3 pb-2 space-y-1">
          {notes.map(n => (
            <div key={n.id} className={`rounded-xl px-3 py-1.5 ${n.sender_id === user.id ? 'bg-slate-900 text-white ml-6' : 'bg-slate-100 text-slate-800 mr-6'}`}>
              <p className="text-[10px] font-black opacity-60">{n.sender_name} · {timeBn(n.created_at)}</p>
              <p className="text-[13px] font-bold whitespace-pre-wrap break-words">{n.body}</p>
            </div>
          ))}
        </div>
      )}
      {noteOpen && (
        <div className="px-3 pb-2 flex gap-2">
          <input autoFocus value={noteText} onChange={e => setNoteText(e.target.value)} maxLength={1000} onKeyDown={e => { if (e.key === 'Enter') sendNote(); }}
            placeholder="যেমন: ২টা মাল স্টকে নেই" className="flex-1 min-w-0 border border-slate-200 rounded-xl p-2 text-[13px] font-bold" />
          <button onClick={sendNote} disabled={sendingNote || !noteText.trim()} className="bg-slate-900 text-white px-3 rounded-xl text-[12px] font-black disabled:opacity-50">{sendingNote ? '…' : 'পাঠান'}</button>
          <button onClick={() => { setNoteOpen(false); setNoteText(''); }} className="text-slate-400 font-black px-1">×</button>
        </div>
      )}
      <p className="px-3 pb-2 text-[9px] font-bold text-slate-400">{timeBn(m.created_at)}{mine ? (m.read_at ? ' · ✓✓ পড়েছে' : ' · ✓ গেছে') : ''}</p>
    </div>
  );
};

const ChatMain: React.FC<Props> = ({ user, onOpenMemo }) => {
  const isAdmin = user.role === 'ADMIN';
  const isDelivery = user.role === 'DELIVERY';
  const [staff, setStaff] = useState<Staff[]>([]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [active, setActive] = useState<string | null>(isAdmin ? null : user.id);
  const [dView, setDView] = useState<'orders' | 'chat'>('orders'); // ডেলিভারি ম্যানের পাতা: অর্ডার বা অ্যাডমিনের সাথে কথা
  const [showDelivered, setShowDelivered] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sound, setSound] = useState(isSoundOn());
  const [composer, setComposer] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  const load = async () => {
    const { data } = await supabase.from('ifza_messages').select('*').order('created_at', { ascending: true }).limit(3000);
    setMsgs((data as Msg[]) || []);
  };

  useEffect(() => {
    (async () => {
      setLoading(true);
      if (isAdmin) {
        const { data } = await supabase.from('users').select('id, name, role, company').in('role', ['STAFF', 'DELIVERY']).order('name');
        setStaff((data as Staff[]) || []);
      }
      await load();
      setLoading(false);
    })();
    const ch = supabase.channel(`chat-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_messages' }, (p: any) => {
        const m = p.new as Msg;
        setMsgs(prev => prev.some(x => x.id === m.id) ? prev : [...prev, m]);
        const mine = isAdmin ? !m.from_admin : m.from_admin;
        if (mine && activeRef.current === m.staff_id) supabase.rpc('ifza_chat_mark_read', { p_staff: m.staff_id });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ifza_messages' }, (p: any) => {
        const m = p.new as Msg;
        setMsgs(prev => prev.map(x => x.id === m.id ? m : x));
      })
      .subscribe();
    const t = setInterval(load, 15000); // রিয়েল টাইম কেটে গেলেও প্রতি ১৫ সেকেন্ডে নতুন মেসেজ আনে
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [user.id]);

  // কথোপকথন খুললে পড়া হয়েছে চিহ্ন
  useEffect(() => {
    if (!active || (isDelivery && dView !== 'chat')) return;
    const unread = msgs.some(m => m.staff_id === active && !m.read_at && (isAdmin ? !m.from_admin : m.from_admin));
    if (unread) supabase.rpc('ifza_chat_mark_read', { p_staff: active }).then(() => {
      setMsgs(prev => prev.map(m => m.staff_id === active && !m.read_at && (isAdmin ? !m.from_admin : m.from_admin) ? { ...m, read_at: new Date().toISOString() } : m));
    });
  }, [active, msgs.length, dView]);

  // অন্য পাতা থেকে "এই কথোপকথন খুলুন" (যেমন নোটিফিকেশন)
  useEffect(() => {
    const want = localStorage.getItem('ifza_chat_open');
    if (want && isAdmin) { setActive(want); localStorage.removeItem('ifza_chat_open'); }
  }, []);

  const thread = useMemo(() => msgs.filter(m => m.staff_id === active), [msgs, active]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [thread.length, active, dView]);

  const notesOf = (id: number) => msgs.filter(n => n.reply_to === id);
  const unreadFor = (sid: string) => msgs.filter(m => m.staff_id === sid && !m.from_admin && !m.read_at).length;
  const lastFor = (sid: string) => { const t = msgs.filter(m => m.staff_id === sid); return t[t.length - 1]; };
  const openOrders = useMemo(() => msgs.filter(m => m.kind === 'order' && (m.order_status === 'PENDING' || m.order_status === 'SEEN')).reverse(), [msgs]);
  // ডেলিভারি ম্যানের তালিকা: বাতিল নয় আর এখনো ডেলিভারি হয়নি এমন সব অর্ডার
  const deliveryOrders = useMemo(() => msgs.filter(m => m.kind === 'order' && m.order_data && m.order_status !== 'CANCELLED' && (showDelivered || m.delivery_status !== 'DELIVERED')).reverse(), [msgs, showDelivered]);

  const addMsg = (m: Msg) => setMsgs(prev => prev.some(x => x.id === m.id) ? prev : [...prev, m]);

  const send = async () => {
    const body = text.trim();
    if (!body || !active || sending) return;
    setSending(true);
    const { data, error } = await supabase.from('ifza_messages')
      .insert([{ staff_id: active, sender_id: user.id, from_admin: isAdmin, body }]).select().single();
    setSending(false);
    if (error) return alert('মেসেজ যায়নি: ' + error.message);
    setText('');
    if (data) { addMsg(data as Msg); notifyPush('chat', (data as Msg).id); }
  };

  const setStatus = async (m: Msg, status: 'SEEN' | 'DONE' | 'CANCELLED') => {
    if (status === 'CANCELLED' && !confirm(`${m.order_data?.shop_name || 'এই দোকানের'} অর্ডার বাতিল করবেন?`)) return;
    setBusyId(m.id);
    const { data, error } = await supabase.rpc('ifza_order_set_status', { p_id: m.id, p_status: status });
    setBusyId(null);
    if (error) return alert('হয়নি: ' + error.message);
    if (data) setMsgs(prev => prev.map(x => x.id === m.id ? (data as Msg) : x));
    notifyPush('order_status', m.id);
  };

  const setDelivery = async (m: Msg, status: 'PACKED' | 'DELIVERED') => {
    if (status === 'DELIVERED' && !confirm(`${m.order_data?.shop_name || 'এই দোকানের'} মাল ডেলিভারি হয়ে গেছে?`)) return;
    setBusyId(m.id);
    const { data, error } = await supabase.rpc('ifza_order_set_delivery', { p_id: m.id, p_status: status });
    setBusyId(null);
    if (error) return alert('হয়নি: ' + error.message);
    if (data) setMsgs(prev => prev.map(x => x.id === m.id ? (data as Msg) : x));
    notifyPush('order_delivery', m.id);
  };

  const addNote = async (m: Msg, body: string) => {
    const { data, error } = await supabase.rpc('ifza_order_note', { p_order: m.id, p_body: body });
    if (error) { alert('যায়নি: ' + error.message); return false; }
    if (data) { addMsg(data as Msg); notifyPush('chat', (data as Msg).id); }
    return true;
  };

  const makeMemo = (m: Msg) => {
    const o = m.order_data;
    if (!o || !onOpenMemo) return;
    localStorage.setItem('ifza_pending_chat_order', JSON.stringify({
      msgId: m.id, company: o.company, customerId: o.shop_id,
      items: (o.lines || []).map(l => ({ id: l.product_id, qty: Number(l.qty) || 0, price: l.kind === 'REPLACE' ? 0 : (Number(l.price) || 0), ...(l.kind === 'REPLACE' ? { action: 'REPLACE' } : {}) })),
    }));
    onOpenMemo(o.company);
  };

  const card = (m: Msg, showNotes: boolean) => (
    <OrderCard m={m} user={user} notes={notesOf(m.id)} busy={busyId === m.id} showNotes={showNotes}
      onStatus={setStatus} onDelivery={setDelivery} onNote={addNote} onMemo={isAdmin && onOpenMemo ? makeMemo : undefined} />
  );

  if (loading) return <div className="p-6 text-sm font-bold text-slate-400">চ্যাট লোড হচ্ছে…</div>;

  // ডেলিভারি ম্যান: উপরে দুইটা ভাগ — সব অর্ডার, আর অ্যাডমিনের সাথে কথা
  const deliveryTabs = isDelivery && (
    <div className="flex gap-2 mb-3">
      <button onClick={() => setDView('orders')} className={`flex-1 py-2 rounded-xl text-[13px] font-black border ${dView === 'orders' ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-slate-200'}`}>🧾 অর্ডার ({msgs.filter(m => m.kind === 'order' && m.order_status !== 'CANCELLED' && m.delivery_status !== 'DELIVERED').length})</button>
      <button onClick={() => setDView('chat')} className={`flex-1 py-2 rounded-xl text-[13px] font-black border ${dView === 'chat' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>💬 অ্যাডমিন</button>
    </div>
  );

  if (isDelivery && dView === 'orders') {
    return (
      <div>
        <PushBanner />
        {deliveryTabs}
        <div className="flex items-center justify-between mb-2">
          <p className="text-[12px] font-bold text-slate-500">SR-দের পাঠানো অর্ডার। মাল গুছিয়ে আর ডেলিভারি দিয়ে বোতাম চাপুন, SR আর অ্যাডমিন জানতে পারবেন।</p>
        </div>
        <label className="flex items-center gap-2 mb-3 text-[12px] font-bold text-slate-600">
          <input type="checkbox" checked={showDelivered} onChange={e => setShowDelivered(e.target.checked)} /> ডেলিভারি হয়ে যাওয়াগুলোও দেখান
        </label>
        {deliveryOrders.length === 0 && <p className="p-6 text-center text-sm font-bold text-slate-400 bg-white rounded-2xl border border-slate-200">এখন কোনো অর্ডার নেই।</p>}
        <div className="space-y-3">
          {deliveryOrders.map(m => <div key={m.id}>{card(m, true)}</div>)}
        </div>
      </div>
    );
  }

  // অ্যাডমিন: আগে অপেক্ষায় থাকা অর্ডার, তারপর স্টাফের তালিকা
  if (isAdmin && !active) {
    const sorted = [...staff].sort((a, b) => (lastFor(b.id)?.created_at || '').localeCompare(lastFor(a.id)?.created_at || ''));
    const nameOf = (id: string) => staff.find(s => s.id === id)?.name || 'স্টাফ';
    return (
      <div className="space-y-4">
        <PushBanner />
        {openOrders.length > 0 && (
          <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden">
            <div className="p-4 border-b border-amber-100 bg-amber-50">
              <h3 className="font-black text-amber-900">🧾 অপেক্ষায় থাকা অর্ডার ({openOrders.length})</h3>
              <p className="text-[11px] font-bold text-amber-700">চাপ দিলে সেই কথোপকথনে অর্ডারটা খুলবে।</p>
            </div>
            {openOrders.map(m => (
              <button key={m.id} onClick={() => setActive(m.staff_id)} className="w-full text-left p-3 border-b border-slate-100 flex items-center gap-3 active:bg-slate-50">
                <div className="flex-1 min-w-0">
                  <p className="font-black text-[14px] text-slate-900 truncate">{m.order_data?.shop_name}</p>
                  <p className="text-[11px] font-bold text-slate-500">{m.sender_name || nameOf(m.staff_id)} · {m.order_data?.company} · {(m.order_data?.lines || []).length}টা পণ্য · {timeBn(m.created_at)}</p>
                </div>
                <div className="text-right shrink-0">
                  <p className="font-black text-slate-900">{tk(m.order_data?.total || 0)}</p>
                  <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${statusCls[m.order_status || 'PENDING']}`}>{statusBn[m.order_status || 'PENDING']}</span>
                  {m.delivery_status && <span className={`block mt-1 text-[10px] font-black px-2 py-0.5 rounded-full ${delivCls[m.delivery_status]}`}>{delivBn[m.delivery_status]}</span>}
                </div>
              </button>
            ))}
          </div>
        )}
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden pb-2">
          <div className="p-4 border-b border-slate-100"><h3 className="font-black text-slate-900">💬 চ্যাট ও অর্ডার</h3>
            <p className="text-[11px] font-bold text-slate-400">যার সাথে কথা বলবেন, তার নামে চাপুন।</p></div>
          {sorted.length === 0 && <p className="p-4 text-sm font-bold text-slate-400">কোনো স্টাফ নেই।</p>}
          {sorted.map(s => {
            const last = lastFor(s.id); const un = unreadFor(s.id);
            const preview = last ? (last.kind === 'order' ? `🧾 অর্ডার: ${last.order_data?.shop_name || ''} ${tk(last.order_data?.total || 0)}` : last.body) : 'এখনো কোনো মেসেজ নেই';
            return (
              <button key={s.id} onClick={() => setActive(s.id)} className="w-full text-left p-4 border-b border-slate-100 flex items-center gap-3 active:bg-slate-50">
                <div className="w-10 h-10 rounded-full bg-slate-900 text-white flex items-center justify-center font-black shrink-0">{(s.name || '?').slice(0, 1).toUpperCase()}</div>
                <div className="flex-1 min-w-0">
                  <p className="font-black text-[14px] text-slate-900">{s.name} <span className="text-[10px] text-slate-400 font-bold">{s.company}</span></p>
                  <p className="text-[12px] font-bold text-slate-400 truncate">{last?.from_admin ? 'আপনি: ' : ''}{preview}</p>
                </div>
                {un > 0 && <span className="min-w-[1.5rem] h-6 px-2 rounded-full bg-rose-600 text-white text-[11px] font-black flex items-center justify-center">{un}</span>}
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  const otherStaff = isAdmin ? staff.find(s => s.id === active) : null;
  const otherName = isAdmin ? (otherStaff?.name || 'স্টাফ') : 'অ্যাডমিন';
  const defaultCompany = isAdmin ? (otherStaff?.company || '') : (user.company || '');
  const orderShop = (id: number | null | undefined) => (id ? msgs.find(x => x.id === id)?.order_data?.shop_name : '') || '';

  return (
    <div>
    {!isAdmin && <PushBanner />}
    {deliveryTabs}
    <div className="bg-white rounded-2xl border border-slate-200 flex flex-col" style={{ height: 'calc(100vh - 170px)', minHeight: 420 }}>
      <div className="p-4 border-b border-slate-100 flex items-center gap-3">
        {isAdmin && <button onClick={() => setActive(null)} className="text-xl font-black text-slate-500">←</button>}
        <h3 className="font-black text-slate-900 flex-1">💬 {otherName}</h3>
        <button onClick={() => { const v = !sound; setSound(v); setSoundOn(v); if (v) playChime(); }} className="text-xl" title="শব্দ চালু/বন্ধ">{sound ? '🔔' : '🔕'}</button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-slate-50">
        {thread.length === 0 && <p className="text-center text-[12px] font-bold text-slate-400 mt-10">এখনো কোনো মেসেজ নেই। নিচে লিখে পাঠান, বা 🧾 অর্ডার চাপুন।</p>}
        {thread.map(m => {
          const mineSide = m.sender_id === user.id;
          if (m.kind === 'order' && m.order_data) {
            return (
              <div key={m.id} className={`flex ${mineSide ? 'justify-end' : 'justify-start'}`}>
                <div className="w-full max-w-[92%] sm:max-w-[80%]">{card(m, false)}</div>
              </div>
            );
          }
          return (
            <div key={m.id} className={`flex ${mineSide ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 ${mineSide ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-800'}`}>
                {m.reply_to && <p className={`text-[10px] font-black mb-0.5 ${mineSide ? 'text-amber-300' : 'text-amber-700'}`}>↪ অর্ডার: {orderShop(m.reply_to)}</p>}
                {!mineSide && <p className="text-[10px] font-black opacity-60">{m.sender_name}</p>}
                <p className="text-[14px] font-bold whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`text-[9px] font-bold mt-1 ${mineSide ? 'text-slate-300' : 'text-slate-400'}`}>
                  {timeBn(m.created_at)}{mineSide && !m.reply_to ? (m.read_at ? ' · ✓✓ পড়েছে' : ' · ✓ গেছে') : ''}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div className="p-3 border-t border-slate-100 flex gap-2">
        <button onClick={() => setComposer(true)} className="bg-amber-500 text-white px-3 rounded-xl font-black text-[13px] shrink-0">🧾 অর্ডার</button>
        <textarea value={text} onChange={e => setText(e.target.value)} rows={1} maxLength={2000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="মেসেজ লিখুন…" className="flex-1 min-w-0 border border-slate-200 rounded-xl p-3 text-[14px] font-bold resize-none" />
        <button onClick={send} disabled={sending || !text.trim()} className="bg-slate-900 text-white px-4 rounded-xl font-black disabled:opacity-50 shrink-0">
          {sending ? '…' : 'পাঠান'}
        </button>
      </div>
      {composer && active && (
        <OrderComposer user={user} staffId={active} isAdmin={isAdmin} defaultCompany={defaultCompany}
          onClose={() => setComposer(false)}
          onSent={(m) => { addMsg(m); setComposer(false); notifyPush('chat', m.id); }} />
      )}
    </div>
    </div>
  );
};

// ───────────────── এই ফোনে নোটিফিকেশন চালু না থাকলে ছোট বার্তা ─────────────────
const PushBanner: React.FC = () => {
  const [state, setState] = useState<'checking' | 'on' | 'juston' | 'off' | 'denied' | 'unsupported'>('checking');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    (async () => {
      if (isIOS() && !isStandalone()) return setState('unsupported');
      if (!pushSupported()) return setState('unsupported');
      if (pushPermission() === 'denied') return setState('denied');
      if (pushPermission() === 'granted') {
        // অনুমতি আগেই দেওয়া: চুপচাপ সার্ভারের তালিকায় নাম লিখিয়ে রাখি (লগইন বদলালে ঠিক মানুষের নামে যায়)
        const r = await ensurePushSubscription(false);
        if (r.ok) return setState('on');
        setMsg('আগের চেষ্টায় চালু হয়নি: ' + (r.reason || ''));
      }
      setState('off');
    })();
  }, []);
  if (state === 'checking' || state === 'on') return null;
  const turnOn = async () => {
    setBusy(true); setMsg('');
    const r = await ensurePushSubscription(true);
    setBusy(false);
    if (r.ok) { setState('juston'); return; }
    if (r.reason === 'denied') setState('denied');
    else setMsg('চালু হয়নি: ' + (r.reason || ''));
  };
  const test = async () => {
    setBusy(true); setMsg('');
    const r: any = await notifyPush('test');
    setBusy(false);
    setMsg(r?.ok && r.sent > 0 ? 'পাঠানো হয়েছে ✅ এখন অ্যাপ বন্ধ করে দেখুন, কয়েক সেকেন্ডে ফোনের উপরে আসবে।' : 'পরীক্ষা যায়নি' + (r?.error ? `: ${r.error}` : ''));
  };
  if (state === 'juston') return (
    <div className="mb-3 p-3 rounded-2xl border border-emerald-200 bg-emerald-50">
      <p className="text-[13px] font-black text-emerald-800">✅ এই ফোনে নোটিফিকেশন চালু হয়েছে। অ্যাপ বন্ধ থাকলেও নতুন মেসেজ ফোনের উপরে আসবে।</p>
      <button onClick={test} disabled={busy} className="mt-2 px-4 py-2 rounded-xl bg-emerald-600 text-white text-[13px] font-black disabled:opacity-50">{busy ? '…' : '🔔 পরীক্ষা পাঠান'}</button>
      {msg && <p className="mt-1 text-[11px] font-bold text-emerald-700">{msg}</p>}
    </div>
  );
  return (
    <div className="mb-3 p-3 rounded-2xl border border-rose-200 bg-rose-50">
      {state === 'off' && (<>
        <p className="text-[13px] font-black text-rose-800">🔕 এই ফোনে নোটিফিকেশন বন্ধ। অ্যাপ বন্ধ থাকলে নতুন মেসেজ বা অর্ডার ফোনের উপরে আসবে না।</p>
        <button onClick={turnOn} disabled={busy} className="mt-2 px-4 py-2 rounded-xl bg-rose-600 text-white text-[13px] font-black disabled:opacity-50">{busy ? 'চালু হচ্ছে… (২০ সেকেন্ড পর্যন্ত লাগতে পারে)' : '🔔 নোটিফিকেশন চালু করুন'}</button>
        <p className="mt-1 text-[11px] font-bold text-rose-700">চাপার পর ফোন অনুমতি চাইলে "Allow" বা "অনুমতি দিন" চাপবেন।</p>
      </>)}
      {state === 'denied' && <p className="text-[12px] font-black text-rose-800">🔕 এই ফোনে নোটিফিকেশন আটকানো আছে। ফোনের Settings → Apps → Chrome (বা IFZA ERP) → Notifications খুলে চালু করুন, তারপর পাতাটা আবার খুলুন।</p>}
      {state === 'unsupported' && <p className="text-[12px] font-black text-rose-800">🔕 এই ব্রাউজারে ফোনের নোটিফিকেশন চলে না। IFZA ERP-র Android অ্যাপ বা Google Chrome দিয়ে খুলুন।</p>}
      {msg && <p className="mt-1 text-[11px] font-bold text-rose-700">{msg}</p>}
    </div>
  );
};

// ───────────────────────── অর্ডার লেখার ঘর ─────────────────────────

interface DraftLine { key: string; raw: string; query: string; productId: string; qty: number; price: number; priceEdited: boolean; note: string; options: { id: string; name: string }[]; replace?: boolean }
// লাইনে "রিপ্লেস" লিখলে সেটা রিপ্লেসের লাইন ধরা হয় (যেমন: ইকো 5 ওয়াট 3 পিস রিপ্লেস)
const RP_WORD = /(রি\s*প্লে[সছশ]|রিপ্লেইস|replace?ment|replace|\brp\b|বদলি|বদল)/gi;

const OrderComposer: React.FC<{ user: User; staffId: string; isAdmin: boolean; defaultCompany: string; onClose: () => void; onSent: (m: Msg) => void }> = ({ user, staffId, isAdmin, defaultCompany, onClose, onSent }) => {
  const [allProducts, setAllProducts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [company, setCompany] = useState(defaultCompany);
  const [offer, setOffer] = useState<any>(null);
  const [shopQ, setShopQ] = useState('');
  const [shop, setShop] = useState<any | null>(null);
  const [shopCablePct, setShopCablePct] = useState<number | null>(null);
  const [rateMode, setRateMode] = useState<RateMode>(() => { try { return localStorage.getItem('ifza_rate_mode') === 'TP' ? 'TP' : 'ETP'; } catch { return 'ETP'; } });
  const [orderText, setOrderText] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [searchFor, setSearchFor] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState('');
  // 📷 মেমো বা কাগজের ছবি থেকে অর্ডার লেখা (AI পড়ে, আপনি মিলিয়ে পাঠান)
  const [scan, setScan] = useState<{ busy: boolean; msg: string; err: boolean }>({ busy: false, msg: '', err: false });
  const fromPhoto = async (file: File | undefined) => {
    if (!file || !company) return;
    setScan({ busy: true, msg: 'ছবি পড়া হচ্ছে… (১৫–৩০ সেকেন্ড লাগতে পারে)', err: false });
    try {
      const image = await shrinkImage(file);
      const { memos } = await scanMemo(company, image);
      const m = memos[0];
      if (!m || !m.items?.length) throw new Error('ছবিতে কোনো মালের লাইন পাওয়া যায়নি। আরও সোজা ও পরিষ্কার করে তুলুন।');
      if (m.customer && !shop) setShop(customers.find(c => c.id === m.customer!.id) || m.customer);
      const sale = m.items.filter(it => it.action === 'SALE' && it.qty > 0);
      const txt = sale.map(it => `${(it.productId && byId.get(it.productId)?.name) || it.text} ${it.qty} পিস`).join('\n');
      setOrderText(prev => (prev.trim() ? prev.trim() + '\n' : '') + txt);
      const other = m.items.length - sale.length;
      const extra = [m.note, other > 0 ? `ফেরত/রিপ্লেসের ${other}টা লাইন অর্ডারে নেওয়া হয়নি` : ''].filter(Boolean).join(' · ');
      if (extra) setNote(n => (n ? n + ' · ' : '') + extra);
      setScan({ busy: false, msg: `ছবি থেকে ${sale.length}টা লাইন বসেছে${m.customer ? '' : ', দোকান মেলেনি (নিজে বাছুন)'}। নিচে মিলিয়ে দেখুন।`, err: false });
    } catch (e: any) {
      setScan({ busy: false, msg: e?.message || 'ছবি পড়া যায়নি', err: true });
    }
  };

  useEffect(() => {
    (async () => {
      const [p, c] = await Promise.all([
        supabase.from('products').select('id, name, company, mrp, tp, etp').order('name').limit(5000),
        supabase.from('customers').select('id, name, address').order('name').limit(5000),
      ]);
      setAllProducts(p.data || []);
      setCustomers(c.data || []);
      setReady(true);
    })();
  }, []);

  // SR শুধু নিজের কোম্পানির অর্ডার কাটতে পারেন; ডেলিভারি ম্যান আর অ্যাডমিন তিন কোম্পানিরই (সার্ভারেও একই নিয়ম)
  const companies = useMemo(() => {
    const all = [...new Set(allProducts.map(p => String(p.company)))].sort();
    if (user.role !== 'STAFF') return all;
    const own = (user.company || '').trim().toLowerCase();
    return all.filter(c => c.trim().toLowerCase() === own);
  }, [allProducts, user.role, user.company]);
  useEffect(() => { if (ready && !companies.includes(company) && companies.length) setCompany(companies[0]); }, [ready, companies]);
  const products = useMemo(() => (companies.includes(company) ? allProducts.filter(p => p.company === company) : []), [allProducts, company, companies]);
  const byId = useMemo(() => new Map(allProducts.map(p => [p.id, p])), [allProducts]);

  useEffect(() => {
    if (!company) return;
    const ym = bdMonth();
    supabase.from('ifza_offers').select('*').eq('company', company).lte('ym', ym).order('ym', { ascending: false }).limit(1)
      .then(({ data }) => setOffer(data && data[0] ? data[0] : null));
  }, [company]);

  useEffect(() => {
    setShopCablePct(null);
    if (!shop || !isCableCo(company)) return;
    supabase.from('transactions').select('items').eq('customer_id', shop.id).eq('company', company).eq('payment_type', 'DUE')
      .order('created_at', { ascending: false }).limit(5).then(({ data }) => {
        const it = (data || []).flatMap((t: any) => Array.isArray(t.items) ? t.items : []).find((i: any) => i.action === 'SALE' && Number(i.discount) > 0);
        if (it) setShopCablePct(Number(it.discount));
      });
  }, [shop, company]);

  const priceOf = (pid: string) => { const p = byId.get(pid); return p ? defaultOrderPrice(p, company, { offer, shopCablePct, rateMode }) : 0; };

  // দোকান, কোম্পানি, অফার বা দর বদলালে হাতে না-বদলানো দামগুলো নতুন করে বসে
  useEffect(() => { setLines(ls => ls.map(l => l.priceEdited || !l.productId ? l : { ...l, price: priceOf(l.productId) })); }, [offer, shopCablePct, rateMode, byId]);

  // লেখা থেকে লাইন বানানো
  const buildLines = (txt: string, keepOld: DraftLine[]) => {
    const parsed = parseOrderText(txt);
    const used = new Set<string>();
    const built = parsed.map((pl0, i): DraftLine => {
      const old = keepOld.find(o => o.raw === pl0.raw && !used.has(o.key));
      if (old) { used.add(old.key); return old; }
      // "রিপ্লেস" শব্দ থাকলে সেটা বাদ দিয়ে পণ্য মেলাই, আর লাইনটা রিপ্লেস ধরি
      const isRp = new RegExp(RP_WORD.source, 'i').test(pl0.raw);
      const cleaned = isRp ? pl0.raw.replace(RP_WORD, ' ').replace(/\s+/g, ' ').trim() : '';
      const reparsed = isRp && cleaned ? parseOrderText(cleaned)[0] : undefined;
      const pl = reparsed ? { ...reparsed, raw: pl0.raw } : pl0;
      const main = bestMatches(pl.query, products, 5);
      const alt = pl.altQuery ? bestMatches(pl.altQuery, products, 5) : [];
      const mainTop = main[0]?.score || 0;
      const tie = main.length > 1 && mainTop - main[1].score < 0.05;
      const useAlt = alt.length > 0 && (alt[0].score > mainTop + 0.3 || (tie && alt[0].score >= mainTop));
      const pick = useAlt ? alt : main;
      const qty = useAlt ? 1 : pl.qty;
      const top = pick[0] && pick[0].score >= 1.2 ? pick[0] : undefined;
      let note = '';
      if (!top) note = 'ঠিক মিল পাওয়া যায়নি — তালিকা থেকে পণ্য বেছে নিন';
      else if (pl.altQuery) note = useAlt ? `শেষের "${pl.altQuery.split(' ').pop()}" পণ্যের নামের অংশ ধরেছি, সংখ্যা ১ — ঠিক আছে কি না দেখুন` : 'শেষের সংখ্যাটা পিস ধরেছি — ঠিক আছে কি না দেখুন';
      else if (pick.length > 1 && top.score - pick[1].score < 0.05) note = 'কাছাকাছি একাধিক পণ্য — ঠিকটা বেছে নিন';
      else if (top.score < 1.6) note = 'মিল দুর্বল — ঠিক পণ্য কি না দেখুন';
      const opts = [...pick, ...(useAlt ? main : alt)].map(x => x.item).filter((x, j, a) => a.findIndex(y => y.id === x.id) === j).slice(0, 6);
      return { key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`, raw: pl.raw, query: useAlt && pl.altQuery ? pl.altQuery : pl.query, productId: top?.item.id || '', qty, price: top ? priceOf(top.item.id) : 0, priceEdited: false, note, options: opts.map(o => ({ id: o.id, name: o.name })), replace: isRp };
    });
    // হাতে যোগ করা লাইনগুলো লেখা বদলালেও থেকে যায়
    return [...built, ...keepOld.filter(o => o.raw.startsWith('__manual_'))];
  };

  useEffect(() => { setLines(ls => buildLines(orderText, ls)); }, [orderText, products]);
  useEffect(() => { setLines(buildLines(orderText, [])); }, [company]);

  const shopHits = useMemo(() => (shop ? [] : searchShops(shopQ, customers, 8)), [shopQ, customers, shop]);
  const updateLine = (key: string, patch: Partial<DraftLine>) => setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l));
  const pickProduct = (key: string, pid: string) => updateLine(key, { productId: pid, price: priceOf(pid), priceEdited: false, note: '' });
  const removeLine = (key: string) => setLines(ls => ls.filter(l => l.key !== key));
  const addEmpty = () => setLines(ls => [...ls, { key: `${Date.now()}-x`, raw: `__manual_${Date.now()}`, query: '', productId: '', qty: 1, price: 0, priceEdited: false, note: 'পণ্য বেছে নিন', options: [] }]);

  const amount = (l: DraftLine) => l.replace ? 0 : Math.round((Number(l.qty) || 0) * (Number(l.price) || 0) * 100) / 100;
  const rpCount = lines.filter(l => l.replace && l.productId && Number(l.qty) > 0).length;
  const okLines = lines.filter(l => l.productId && Number(l.qty) > 0);
  const total = Math.round(okLines.reduce((s, l) => s + amount(l), 0) * 100) / 100;
  const missing = lines.filter(l => !l.productId).length;

  const searchHits = useMemo(() => (searchFor ? bestMatches(searchQ || '', products, 8).map(x => x.item) : []), [searchFor, searchQ, products]);

  const submit = async () => {
    if (!shop) return alert('দোকান বেছে নিন');
    if (okLines.length === 0) return alert('অন্তত একটা পণ্য লিখুন');
    if (missing > 0 && !confirm(`${missing}টা লাইনের পণ্য মেলেনি, সেগুলো বাদ দিয়ে পাঠাবেন?`)) return;
    if (okLines.length > 60) return alert('এক অর্ডারে ৬০টার বেশি পণ্য দেওয়া যায় না, দুই ভাগে পাঠান');
    if (okLines.some(l => !l.replace && !(Number(l.price) >= 0))) return alert('দাম ঠিক করে দিন');
    if (!confirm(`${shop.name}-এর অর্ডার (${okLines.length}টা পণ্য${rpCount ? `, এর মধ্যে ${rpCount}টা রিপ্লেস` : ''}, মোট ${tk(total)}) পাঠাবেন?`)) return;
    const order: OrderData = {
      company, shop_id: shop.id, shop_name: shop.name, shop_address: shop.address || '', ...(isTranstecCo(company) ? { rate_mode: rateMode } : {}),
      lines: okLines.map(l => ({ product_id: l.productId, name: byId.get(l.productId)?.name || '', qty: Number(l.qty), price: l.replace ? 0 : Number(l.price), amount: amount(l), raw: l.raw.startsWith('__manual_') ? '' : l.raw.slice(0, 120), ...(l.replace ? { kind: 'REPLACE' as const } : {}) })),
      total, ...(note.trim() ? { note: note.trim().slice(0, 300) } : {}),
    };
    const body = [`🧾 অর্ডার: ${shop.name} (${company})`, ...order.lines.map(l => l.kind === 'REPLACE' ? `• 🔄 রিপ্লেস: ${l.name} × ${l.qty}` : `• ${l.name} × ${l.qty} = ${tk(l.amount)}`), `মোট: ${tk(total)}`, ...(order.note ? [`নোট: ${order.note}`] : [])].join('\n').slice(0, 2000);
    setSaving(true);
    const { data, error } = await supabase.from('ifza_messages')
      .insert([{ staff_id: staffId, sender_id: user.id, from_admin: isAdmin, body, kind: 'order', order_data: order }]).select().single();
    setSaving(false);
    if (error) return alert('অর্ডার যায়নি: ' + error.message);
    onSent(data as Msg);
  };

  return (
    <div data-keep-open="1" className="fixed inset-0 z-[60] bg-black/40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-2xl max-h-[94vh] rounded-t-3xl sm:rounded-3xl flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="p-4 border-b border-slate-100 flex items-center gap-2">
          <h3 className="font-black text-slate-900 flex-1">🧾 নতুন অর্ডার</h3>
          <button onClick={onClose} className="text-2xl font-black text-slate-400 px-2">×</button>
        </div>
        {!ready ? <p className="p-6 text-sm font-bold text-slate-400">পণ্য আর দোকানের তালিকা আসছে…</p> : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* ১. কোম্পানি */}
            <div>
              <p className="text-[11px] font-black text-slate-500 mb-1">১. কোম্পানি{user.role === 'STAFF' ? ' (আপনি শুধু নিজের কোম্পানির অর্ডার পাঠাতে পারবেন)' : ''}</p>
              {companies.length === 0 && <p className="text-[12px] font-black text-rose-600">আপনার নামে কোনো কোম্পানি ঠিক করা নেই। অ্যাডমিনকে জানান।</p>}
              <div className="flex flex-wrap gap-2">
                {companies.map(c => (
                  <button key={c} onClick={() => setCompany(c)} className={`px-3 py-1.5 rounded-xl text-[12px] font-black border ${c === company ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>{c}</button>
                ))}
              </div>
              {isTranstecCo(company) && (
                <div className="flex gap-2 mt-2 items-center">
                  <span className="text-[11px] font-bold text-slate-500">দর:</span>
                  {(['ETP', 'TP'] as RateMode[]).map(m => (
                    <button key={m} onClick={() => setRateMode(m)} className={`px-3 py-1 rounded-lg text-[11px] font-black border ${rateMode === m ? 'bg-amber-500 text-white border-amber-500' : 'bg-white text-slate-600 border-slate-200'}`}>{m}</button>
                  ))}
                </div>
              )}
            </div>

            {/* ২. দোকান */}
            <div>
              <p className="text-[11px] font-black text-slate-500 mb-1">২. দোকানের নাম</p>
              {shop ? (
                <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="flex-1 min-w-0"><p className="font-black text-slate-900">{shop.name}</p><p className="text-[11px] font-bold text-slate-500">{shop.address}</p></div>
                  <button onClick={() => { setShop(null); setShopQ(''); }} className="text-[12px] font-black text-rose-600">বদলান</button>
                </div>
              ) : (
                <div>
                  <input value={shopQ} onChange={e => setShopQ(e.target.value)} placeholder="দোকানের নাম লিখুন…" className="w-full border border-slate-200 rounded-xl p-3 text-[14px] font-bold" />
                  {shopHits.length > 0 && (
                    <div className="mt-1 border border-slate-200 rounded-xl overflow-hidden">
                      {shopHits.map(c => (
                        <button key={c.id} onClick={() => setShop(c)} className="w-full text-left px-3 py-2 border-b border-slate-100 active:bg-slate-50">
                          <p className="font-black text-[13px] text-slate-900">{c.name}</p>
                          {c.address && <p className="text-[10px] font-bold text-slate-400">{c.address}</p>}
                        </button>
                      ))}
                    </div>
                  )}
                  {shopQ.trim() && shopHits.length === 0 && <p className="text-[11px] font-bold text-rose-500 mt-1">এই নামে দোকান পাওয়া যায়নি। অন্য বানানে লিখে দেখুন।</p>}
                </div>
              )}
            </div>

            {/* ৩. মেসেজের মতো লেখা */}
            <div>
              <p className="text-[11px] font-black text-slate-500 mb-1">৩. মাল লিখুন — প্রতি লাইনে একটা (বা কমা দিয়ে)</p>
              <textarea value={orderText} onChange={e => setOrderText(e.target.value)} rows={4}
                placeholder={'যেমন:\nইকো 5 ওয়াট 20 পিস\nমিস্ত্রি ২ গ্যাং সুইচ ১০টা\nইকো 9 ওয়াট 3 পিস রিপ্লেস'}
                className="w-full border border-slate-200 rounded-xl p-3 text-[14px] font-bold" />
              <div className="flex flex-wrap gap-2 mt-2">
                <label className={`px-3 py-2 rounded-xl border font-black text-[12px] ${scan.busy ? 'opacity-50' : 'bg-emerald-50 border-emerald-300 text-emerald-800'}`}>
                  📷 ছবি তুলে লিখুন
                  <input type="file" accept="image/*" capture="environment" className="hidden" disabled={scan.busy} onChange={e => { fromPhoto(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                <label className={`px-3 py-2 rounded-xl border font-black text-[12px] ${scan.busy ? 'opacity-50' : 'bg-white border-slate-200 text-slate-700'}`}>
                  🖼️ গ্যালারি থেকে ছবি
                  <input type="file" accept="image/*" className="hidden" disabled={scan.busy} onChange={e => { fromPhoto(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              </div>
              {scan.msg && <p className={`mt-1 text-[11px] font-bold ${scan.err ? 'text-rose-600' : 'text-emerald-700'}`}>{scan.msg}</p>}
            </div>

            {/* ৪. মিলানো তালিকা */}
            {lines.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-black text-slate-500">৪. মিলিয়ে দেখুন — ভুল হলে পণ্য, সংখ্যা বা দাম বদলান</p>
                {lines.map(l => {
                  const p = byId.get(l.productId);
                  return (
                    <div key={l.key} className={`rounded-xl border p-2 ${!l.productId ? 'border-rose-300 bg-rose-50' : l.replace ? 'border-cyan-400 bg-cyan-50' : 'border-slate-200'}`}>
                      {!l.raw.startsWith('__manual_') && <p className="text-[10px] font-bold text-slate-400">লেখা: {l.raw}</p>}
                      <div className="flex items-center gap-2">
                        <select value={l.productId} onChange={e => e.target.value === '__search' ? (setSearchFor(l.key), setSearchQ(l.query)) : pickProduct(l.key, e.target.value)}
                          className="flex-1 min-w-0 border border-slate-200 rounded-lg p-2 text-[13px] font-black bg-white">
                          {!l.productId && <option value="">— পণ্য বেছে নিন —</option>}
                          {p && !l.options.some(o => o.id === p.id) && <option value={p.id}>{p.name}</option>}
                          {l.options.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                          <option value="__search">🔍 অন্য পণ্য খুঁজুন…</option>
                        </select>
                        <button onClick={() => updateLine(l.key, { replace: !l.replace })} title="দোকানের খারাপ মাল বদলে দেওয়া"
                          className={`shrink-0 px-2 py-1.5 rounded-lg text-[11px] font-black border ${l.replace ? 'bg-cyan-600 text-white border-cyan-600' : 'bg-white text-cyan-700 border-cyan-300'}`}>🔄 রিপ্লেস</button>
                        <button onClick={() => removeLine(l.key)} className="text-rose-500 font-black text-lg px-1" title="বাদ দিন">×</button>
                      </div>
                      {searchFor === l.key && (
                        <div className="mt-2 border border-slate-200 rounded-lg p-2 bg-slate-50">
                          <input autoFocus value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="পণ্যের নাম লিখুন…" className="w-full border border-slate-200 rounded-lg p-2 text-[13px] font-bold" />
                          {searchHits.map(h => (
                            <button key={h.id} onClick={() => { pickProduct(l.key, h.id); setLines(ls => ls.map(x => x.key === l.key ? { ...x, options: [{ id: h.id, name: h.name }, ...x.options.filter(o => o.id !== h.id)].slice(0, 6) } : x)); setSearchFor(null); }}
                              className="w-full text-left px-2 py-1.5 text-[12px] font-bold border-b border-slate-100">{h.name}</button>
                          ))}
                          <button onClick={() => setSearchFor(null)} className="mt-1 text-[11px] font-black text-slate-500">বন্ধ করুন</button>
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-2 text-[12px] font-bold">
                        <label className="flex items-center gap-1">সংখ্যা
                          <input type="number" inputMode="numeric" min={0} value={l.qty} onChange={e => updateLine(l.key, { qty: Math.max(0, Number(e.target.value) || 0) })}
                            className="w-16 border border-slate-200 rounded-lg p-1.5 text-center font-black" /></label>
                        {l.replace ? <span className="flex-1 text-right font-black text-cyan-800">🔄 রিপ্লেস · বিলে ধরা হবে না</span> : <>
                        <span>×</span>
                        <label className="flex items-center gap-1">দাম
                          <input type="number" inputMode="decimal" min={0} step="0.01" value={l.price} onChange={e => updateLine(l.key, { price: Math.max(0, Number(e.target.value) || 0), priceEdited: true })}
                            className={`w-24 border rounded-lg p-1.5 text-center font-black ${l.priceEdited ? 'border-amber-400 bg-amber-50' : 'border-slate-200'}`} /></label>
                        <span className="flex-1 text-right font-black text-slate-900">{tk(amount(l))}</span>
                        </>}
                      </div>
                      {p && <p className="text-[10px] font-bold text-slate-400 mt-1">MRP {tk(p.mrp)} · TP {tk(p.tp)}{Number(p.etp) > 0 ? ` · ETP ${tk(p.etp)}` : ''}{l.priceEdited ? ' · দাম হাতে বদলানো' : ''}</p>}
                      {l.note && <p className="text-[11px] font-black text-amber-700 mt-1">⚠️ {l.note}</p>}
                    </div>
                  );
                })}
              </div>
            )}
            <button onClick={addEmpty} className="text-[12px] font-black text-slate-600 border border-dashed border-slate-300 rounded-xl px-3 py-2 w-full">+ হাতে আরেকটা পণ্য যোগ করুন</button>
            <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder="নোট (ইচ্ছা হলে) — যেমন: কাল সকালে দিতে হবে" className="w-full border border-slate-200 rounded-xl p-3 text-[13px] font-bold" />
          </div>
        )}
        <div className="p-4 border-t border-slate-100 flex items-center gap-3">
          <div className="flex-1">
            <p className="text-[11px] font-bold text-slate-500">{okLines.length}টা পণ্য{rpCount ? ` · ${rpCount}টা রিপ্লেস` : ''}{missing ? ` · ${missing}টা মেলেনি` : ''}</p>
            <p className="text-[20px] font-black text-slate-900">মোট {tk(total)}</p>
          </div>
          <button onClick={submit} disabled={saving || !shop || okLines.length === 0} className="bg-amber-500 text-white px-6 py-3 rounded-xl font-black disabled:opacity-50">
            {saving ? 'যাচ্ছে…' : 'অর্ডার পাঠান'}
          </button>
        </div>
      </div>
    </div>
  );
};

// উপরে দুই ভাগ: নিজের চ্যাট ও অর্ডার, আর সবার দলের চ্যাট
const SrChat: React.FC<Props> = (props) => {
  const { user } = props;
  const [view, setView] = useState<'main' | 'team'>(() => {
    try { if (localStorage.getItem('ifza_chat_view') === 'team') { localStorage.removeItem('ifza_chat_view'); return 'team'; } } catch { /* ignore */ }
    return 'main';
  });
  const [teamUnread, setTeamUnread] = useState(0);
  useEffect(() => {
    const refresh = () => { teamUnreadCount(user.id).then(setTeamUnread).catch(() => {}); };
    const openTeam = () => { try { localStorage.removeItem('ifza_chat_view'); } catch { /* ignore */ } setView('team'); };
    refresh();
    const ch = supabase.channel(`team-count-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_team_chat' }, () => setTimeout(refresh, 400))
      .subscribe();
    const t = setInterval(refresh, 30000);
    window.addEventListener('ifza-team-read', refresh);
    window.addEventListener('ifza-open-team', openTeam);
    return () => { supabase.removeChannel(ch); clearInterval(t); window.removeEventListener('ifza-team-read', refresh); window.removeEventListener('ifza-open-team', openTeam); };
  }, [user.id]);
  return (
    <div>
      <div className="flex gap-2 mb-3">
        <button onClick={() => setView('main')} className={`flex-1 py-2 rounded-xl text-[13px] font-black border ${view === 'main' ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'}`}>💬 চ্যাট ও অর্ডার</button>
        <button onClick={() => setView('team')} className={`flex-1 py-2 rounded-xl text-[13px] font-black border ${view === 'team' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-600 border-slate-200'}`}>
          👥 দলের চ্যাট{view !== 'team' && teamUnread > 0 ? <span className="ml-1 px-1.5 rounded-full bg-rose-600 text-white text-[11px]">{teamUnread}</span> : null}
        </button>
      </div>
      {view === 'team' ? <TeamChat user={user} /> : <ChatMain {...props} />}
    </div>
  );
};

export default SrChat;
