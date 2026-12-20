import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from '../types';
import { supabase } from '../lib/supabase';
import { playChime, isSoundOn, setSoundOn } from '../lib/chime';
import { notifyPush } from '../lib/push';

// 💬 SR চ্যাট: অ্যাডমিন আর প্রতিটা SR/ডেলিভারি স্টাফের আলাদা কথোপকথন।
// SR শুধু নিজের কথোপকথন দেখে (ডাটাবেসের নিয়মেই আটকানো); অ্যাডমিন সবারটা দেখে।

interface Msg { id: number; created_at: string; staff_id: string; sender_id: string; sender_name: string; from_admin: boolean; body: string; read_at: string | null }
interface Staff { id: string; name: string; role: string; company: string }

const timeBn = (s: string) => new Date(s).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const SrChat: React.FC<{ user: User }> = ({ user }) => {
  const isAdmin = user.role === 'ADMIN';
  const [staff, setStaff] = useState<Staff[]>([]);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [active, setActive] = useState<string | null>(isAdmin ? null : user.id);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sound, setSound] = useState(isSoundOn());
  const endRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  const load = async () => {
    const { data } = await supabase.from('ifza_messages').select('*').order('created_at', { ascending: true }).limit(2000);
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
        // খোলা কথোপকথনে নতুন মেসেজ এলে সাথে সাথে "পড়া হয়েছে"
        const mine = isAdmin ? !m.from_admin : m.from_admin;
        if (m.sender_id !== user.id) playChime(); // অন্যজনের মেসেজ এলে টুং
        if (mine && activeRef.current === m.staff_id) supabase.rpc('ifza_chat_mark_read', { p_staff: m.staff_id });
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ifza_messages' }, (p: any) => {
        const m = p.new as Msg;
        setMsgs(prev => prev.map(x => x.id === m.id ? m : x));
      })
      .subscribe();
    const t = setInterval(load, 60000); // রিয়েল টাইম কেটে গেলেও প্রতি মিনিটে নতুন মেসেজ আনে
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [user.id]);

  // কথোপকথন খুললে পড়া হয়েছে চিহ্ন
  useEffect(() => {
    if (!active) return;
    const unread = msgs.some(m => m.staff_id === active && !m.read_at && (isAdmin ? !m.from_admin : m.from_admin));
    if (unread) supabase.rpc('ifza_chat_mark_read', { p_staff: active }).then(() => {
      setMsgs(prev => prev.map(m => m.staff_id === active && !m.read_at && (isAdmin ? !m.from_admin : m.from_admin) ? { ...m, read_at: new Date().toISOString() } : m));
    });
  }, [active, msgs.length]);

  const thread = useMemo(() => msgs.filter(m => m.staff_id === active), [msgs, active]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [thread.length, active]);

  const unreadFor = (sid: string) => msgs.filter(m => m.staff_id === sid && !m.from_admin && !m.read_at).length;
  const lastFor = (sid: string) => { const t = msgs.filter(m => m.staff_id === sid); return t[t.length - 1]; };

  const send = async () => {
    const body = text.trim();
    if (!body || !active || sending) return;
    setSending(true);
    const { data, error } = await supabase.from('ifza_messages')
      .insert([{ staff_id: active, sender_id: user.id, from_admin: isAdmin, body }]).select().single();
    setSending(false);
    if (error) return alert('মেসেজ যায়নি: ' + error.message);
    setText('');
    if (data) { setMsgs(prev => prev.some(x => x.id === (data as Msg).id) ? prev : [...prev, data as Msg]); notifyPush('chat', (data as Msg).id); }
  };

  if (loading) return <div className="p-6 text-sm font-bold text-slate-400">চ্যাট লোড হচ্ছে…</div>;

  // অ্যাডমিন: আগে স্টাফের তালিকা
  if (isAdmin && !active) {
    const sorted = [...staff].sort((a, b) => (lastFor(b.id)?.created_at || '').localeCompare(lastFor(a.id)?.created_at || ''));
    return (
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden pb-2">
        <div className="p-4 border-b border-slate-100"><h3 className="font-black text-slate-900">💬 SR চ্যাট</h3>
          <p className="text-[11px] font-bold text-slate-400">যার সাথে কথা বলবেন, তার নামে চাপুন।</p></div>
        {sorted.length === 0 && <p className="p-4 text-sm font-bold text-slate-400">কোনো স্টাফ নেই।</p>}
        {sorted.map(s => {
          const last = lastFor(s.id); const un = unreadFor(s.id);
          return (
            <button key={s.id} onClick={() => setActive(s.id)} className="w-full text-left p-4 border-b border-slate-100 flex items-center gap-3 active:bg-slate-50">
              <div className="w-10 h-10 rounded-full bg-slate-900 text-white flex items-center justify-center font-black shrink-0">{(s.name || '?').slice(0, 1).toUpperCase()}</div>
              <div className="flex-1 min-w-0">
                <p className="font-black text-[14px] text-slate-900">{s.name} <span className="text-[10px] text-slate-400 font-bold">{s.company}</span></p>
                <p className="text-[12px] font-bold text-slate-400 truncate">{last ? `${last.from_admin ? 'আপনি: ' : ''}${last.body}` : 'এখনো কোনো মেসেজ নেই'}</p>
              </div>
              {un > 0 && <span className="min-w-[1.5rem] h-6 px-2 rounded-full bg-rose-600 text-white text-[11px] font-black flex items-center justify-center">{un}</span>}
            </button>
          );
        })}
      </div>
    );
  }

  const otherName = isAdmin ? (staff.find(s => s.id === active)?.name || 'স্টাফ') : 'অ্যাডমিন';

  return (
    <div className="bg-white rounded-2xl border border-slate-200 flex flex-col" style={{ height: 'calc(100vh - 170px)', minHeight: 420 }}>
      <div className="p-4 border-b border-slate-100 flex items-center gap-3">
        {isAdmin && <button onClick={() => setActive(null)} className="text-xl font-black text-slate-500">←</button>}
        <h3 className="font-black text-slate-900 flex-1">💬 {otherName}</h3>
        <button onClick={() => { const v = !sound; setSound(v); setSoundOn(v); if (v) playChime(); }} className="text-xl" title="শব্দ চালু/বন্ধ">{sound ? '🔔' : '🔕'}</button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-slate-50">
        {thread.length === 0 && <p className="text-center text-[12px] font-bold text-slate-400 mt-10">এখনো কোনো মেসেজ নেই। নিচে লিখে পাঠান।</p>}
        {thread.map(m => {
          const mineSide = m.sender_id === user.id;
          return (
            <div key={m.id} className={`flex ${mineSide ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 ${mineSide ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-800'}`}>
                {!mineSide && <p className="text-[10px] font-black opacity-60">{m.sender_name}</p>}
                <p className="text-[14px] font-bold whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`text-[9px] font-bold mt-1 ${mineSide ? 'text-slate-300' : 'text-slate-400'}`}>
                  {timeBn(m.created_at)}{mineSide ? (m.read_at ? ' · ✓✓ পড়েছে' : ' · ✓ গেছে') : ''}
                </p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div className="p-3 border-t border-slate-100 flex gap-2">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={1} maxLength={2000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="মেসেজ লিখুন…" className="flex-1 border border-slate-200 rounded-xl p-3 text-[14px] font-bold resize-none" />
        <button onClick={send} disabled={sending || !text.trim()} className="bg-slate-900 text-white px-5 rounded-xl font-black disabled:opacity-50">
          {sending ? '…' : 'পাঠান'}
        </button>
      </div>
    </div>
  );
};

export default SrChat;
