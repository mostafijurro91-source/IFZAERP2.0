import React, { useState } from 'react';
import { sendSMS } from '../lib/sms';

// One click: the message goes straight to the customer's number by SMS.
const SmsSendButton: React.FC<{ phone: string; message: string; customerId?: string; onSent?: () => void }> = ({ phone, message, customerId, onSent }) => {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [err, setErr] = useState('');
  const send = async () => {
    if (state === 'sending' || state === 'sent') return;
    setState('sending'); setErr('');
    const r = await sendSMS(phone, message, customerId);
    if (r.success) { setState('sent'); onSent?.(); }
    else { setState('error'); setErr(r.error || 'SMS পাঠানো যায়নি'); }
  };
  const cls = state === 'sent' ? 'bg-emerald-600' : state === 'error' ? 'bg-rose-600' : 'bg-blue-600';
  return (
    <div className="space-y-2">
      <button onClick={send} disabled={state === 'sending' || state === 'sent' || !phone}
        className={`w-full ${cls} text-white py-5 rounded-2xl font-black text-[13px] tracking-widest shadow-xl flex items-center justify-center gap-3 active:scale-95 transition-all disabled:opacity-80`}>
        <span className="text-xl">{state === 'sent' ? '✅' : '📨'}</span>
        {state === 'sending' ? 'পাঠানো হচ্ছে…' : state === 'sent' ? 'SMS চলে গেছে' : state === 'error' ? 'আবার চেষ্টা করুন' : 'SMS পাঠান'}
      </button>
      {!phone && <p className="text-center text-[11px] font-bold text-rose-600">এই কাস্টমারের মোবাইল নম্বর নেই</p>}
      {state === 'error' && <p className="text-center text-[11px] font-bold text-rose-600">{err}</p>}
    </div>
  );
};
export default SmsSendButton;
