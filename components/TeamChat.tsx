import React, { useEffect, useRef, useState } from 'react';
import { User } from '../types';
import { supabase } from '../lib/supabase';
import { playChime, isSoundOn, setSoundOn } from '../lib/chime';
import { notifyPush } from '../lib/push';

// 👥 সবার দলের চ্যাট: অ্যাডমিন, সব SR আর ডেলিভারি ম্যান একঘরে কথা বলেন।
// সবাই সবার মেসেজ দেখেন; যে পাঠান তিনি ছাড়া বাকি সবার ফোনে নোটিফিকেশন যায়।
// মেসেজ বদলানো বা মোছা যায় না (ডাটাবেসের নিয়মে আটকানো)। দোকানের মানুষ (কাস্টমার) দেখতে পান না।

export interface TeamMsg { id: number; created_at: string; sender_id: string; sender_name: string; sender_role: string; body: string }

const readKey = (uid: string) => `ifza_team_read_${uid}`;
export const teamLastRead = (uid: string) => { try { return Number(localStorage.getItem(readKey(uid)) || 0) || 0; } catch { return 0; } };
export const setTeamLastRead = (uid: string, id: number) => {
  try {
    if (id > teamLastRead(uid)) { localStorage.setItem(readKey(uid), String(id)); window.dispatchEvent(new Event('ifza-team-read')); }
  } catch { /* ignore */ }
};
/** দলের চ্যাটে না-পড়া মেসেজের সংখ্যা (নিজের পাঠানো বাদে) */
export const teamUnreadCount = async (uid: string) => {
  const { count } = await supabase.from('ifza_team_chat').select('id', { count: 'exact', head: true })
    .gt('id', teamLastRead(uid)).neq('sender_id', uid);
  return count || 0;
};

const timeBn = (s: string) => new Date(s).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const roleBn: Record<string, string> = { ADMIN: 'অ্যাডমিন', STAFF: 'SR', DELIVERY: 'ডেলিভারি' };
const roleCls: Record<string, string> = { ADMIN: 'text-rose-600', STAFF: 'text-sky-700', DELIVERY: 'text-violet-700' };

const TeamChat: React.FC<{ user: User }> = ({ user }) => {
  const [msgs, setMsgs] = useState<TeamMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sound, setSound] = useState(isSoundOn());
  const endRef = useRef<HTMLDivElement>(null);

  const add = (list: TeamMsg[]) => setMsgs(prev => {
    const have = new Set(prev.map(m => m.id));
    const fresh = list.filter(m => !have.has(m.id));
    return fresh.length ? [...prev, ...fresh].sort((a, b) => a.id - b.id) : prev;
  });

  const load = async () => {
    const { data } = await supabase.from('ifza_team_chat').select('*').order('id', { ascending: false }).limit(300);
    if (data) add((data as TeamMsg[]).reverse());
  };

  useEffect(() => {
    (async () => { await load(); setLoading(false); })();
    const ch = supabase.channel(`team-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_team_chat' }, (p: any) => add([p.new as TeamMsg]))
      .subscribe();
    const t = setInterval(load, 15000); // রিয়েল টাইম কেটে গেলেও নতুন মেসেজ আসে
    return () => { supabase.removeChannel(ch); clearInterval(t); };
  }, [user.id]);

  // পাতা খোলা থাকলে সব পড়া হয়ে গেছে ধরি, আর নিচে নামি
  useEffect(() => {
    const last = msgs[msgs.length - 1];
    if (last) setTeamLastRead(user.id, last.id);
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [msgs.length]);

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const { data, error } = await supabase.from('ifza_team_chat').insert([{ sender_id: user.id, body }]).select().single();
    setSending(false);
    if (error) return alert('মেসেজ যায়নি: ' + error.message);
    setText('');
    if (data) { add([data as TeamMsg]); notifyPush('team', (data as TeamMsg).id); }
  };

  if (loading) return <div className="p-6 text-sm font-bold text-slate-400">দলের চ্যাট লোড হচ্ছে…</div>;

  return (
    <div className="bg-white rounded-2xl border border-slate-200 flex flex-col" style={{ height: 'calc(100vh - 190px)', minHeight: 420 }}>
      <div className="p-4 border-b border-slate-100 flex items-center gap-3">
        <div className="flex-1">
          <h3 className="font-black text-slate-900">👥 সবার দলের চ্যাট</h3>
          <p className="text-[11px] font-bold text-slate-400">অ্যাডমিন, সব SR আর ডেলিভারি ম্যান সবাই এখানের মেসেজ দেখেন।</p>
        </div>
        <button onClick={() => { const v = !sound; setSound(v); setSoundOn(v); if (v) playChime(); }} className="text-xl" title="শব্দ চালু/বন্ধ">{sound ? '🔔' : '🔕'}</button>
      </div>
      <div className="flex-1 overflow-y-auto p-4 space-y-2 bg-slate-50">
        {msgs.length === 0 && <p className="text-center text-[12px] font-bold text-slate-400 mt-10">এখনো কোনো মেসেজ নেই। নিচে লিখে সবাইকে পাঠান।</p>}
        {msgs.map(m => {
          const mine = m.sender_id === user.id;
          return (
            <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
              <div className={`max-w-[80%] rounded-2xl px-3 py-2 ${mine ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-800'}`}>
                {!mine && <p className="text-[11px] font-black">{m.sender_name || 'স্টাফ'} <span className={`text-[10px] ${roleCls[m.sender_role] || 'text-slate-400'}`}>· {roleBn[m.sender_role] || ''}</span></p>}
                <p className="text-[14px] font-bold whitespace-pre-wrap break-words">{m.body}</p>
                <p className={`text-[9px] font-bold mt-1 ${mine ? 'text-slate-300' : 'text-slate-400'}`}>{timeBn(m.created_at)}</p>
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <div className="p-3 border-t border-slate-100 flex gap-2">
        <textarea value={text} onChange={e => setText(e.target.value)} rows={1} maxLength={2000}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="সবাইকে মেসেজ লিখুন…" className="flex-1 min-w-0 border border-slate-200 rounded-xl p-3 text-[14px] font-bold resize-none" />
        <button onClick={send} disabled={sending || !text.trim()} className="bg-slate-900 text-white px-4 rounded-xl font-black disabled:opacity-50 shrink-0">
          {sending ? '…' : 'পাঠান'}
        </button>
      </div>
    </div>
  );
};

export default TeamChat;
