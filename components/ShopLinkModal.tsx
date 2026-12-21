import React, { useEffect, useState } from 'react';
import { getShopLink, resetShopLink } from '../lib/shopLink';
import SmsSendButton from './SmsSendButton';

// দোকানের নিজের হিসাবের লিংক: দেখা, কপি, WhatsApp, SMS; অ্যাডমিন চাইলে পুরোনো লিংক বন্ধ করে নতুন লিংক
const ShopLinkModal: React.FC<{ customer: { id: string; name: string; phone?: string }; isAdmin: boolean; onClose: () => void }> = ({ customer, isAdmin, onClose }) => {
  const [link, setLink] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showSms, setShowSms] = useState(false);

  useEffect(() => {
    let alive = true;
    getShopLink(customer.id, true).then(l => { if (!alive) return; if (l) setLink(l); else setErr('লিংক আনা যায়নি। ইন্টারনেট দেখে আবার চেষ্টা করুন।'); });
    return () => { alive = false; };
  }, [customer.id]);

  const smsText = link ? `প্রিয় কাস্টমার ${customer.name}, আপনার বাকি, মেমো আর জমার হিসাব এখন থেকে এই লিংকে দেখতে পারবেন, পাসওয়ার্ড লাগবে না: ${link.replace('https://', '')} ধন্যবাদ - ইফজা ইআরপি` : '';

  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { prompt('লিংকটা কপি করুন:', link); }
  };

  const reset = async () => {
    if (!confirm(`${customer.name}-এর পুরোনো লিংক আর কাজ করবে না, নতুন লিংক তৈরি হবে। আগের SMS-এর লিংক চাপলে আর হিসাব দেখাবে না। ঠিক আছে?`)) return;
    setBusy(true); setErr('');
    try { setLink(await resetShopLink(customer.id)); setShowSms(false); }
    catch (e: any) { setErr('নতুন লিংক বানানো যায়নি: ' + (e.message || '')); }
    finally { setBusy(false); }
  };

  const wa = () => {
    const p = (customer.phone || '').replace(/\D/g, '');
    const waPhone = p.length === 11 && p.startsWith('01') ? '88' + p : p;
    window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(smsText)}`, '_blank');
  };

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur z-[5000] flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="p-5 bg-teal-700 text-white flex justify-between items-center">
          <div>
            <p className="text-[11px] font-bold opacity-80">দোকানের হিসাবের লিংক (পাসওয়ার্ড লাগে না)</p>
            <h3 className="text-lg font-black">{customer.name}</h3>
          </div>
          <button onClick={onClose} className="text-2xl font-black text-white/60 hover:text-white">✕</button>
        </div>
        <div className="p-5 space-y-3">
          {!link && !err && <p className="text-center text-sm font-bold text-slate-400 py-4">লিংক তৈরি হচ্ছে…</p>}
          {err && <p className="text-center text-sm font-bold text-rose-600">{err}</p>}
          {link && (<>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-[13px] font-bold break-all text-slate-700 select-all">{link}</div>
            <p className="text-[11px] font-bold text-slate-500">এই লিংক যার কাছে থাকবে সে শুধু এই দোকানের বাকি, শেষ মেমো আর শেষ জমা দেখতে পারবে। অন্য দোকানের কিছু দেখা যায় না।</p>
            <div className="grid grid-cols-3 gap-2">
              <button onClick={copy} className="py-3 rounded-2xl bg-slate-900 text-white text-[12px] font-black">{copied ? '✅ কপি হলো' : '📋 কপি'}</button>
              <a href={link} target="_blank" rel="noopener noreferrer" className="py-3 rounded-2xl bg-blue-600 text-white text-[12px] font-black text-center">👁️ দেখুন</a>
              <button onClick={wa} disabled={!customer.phone} className="py-3 rounded-2xl bg-emerald-600 text-white text-[12px] font-black disabled:opacity-40">💬 WhatsApp</button>
            </div>
            {!showSms ? (
              <button onClick={() => setShowSms(true)} disabled={!customer.phone} className="w-full py-3 rounded-2xl border-2 border-blue-600 text-blue-700 text-[12px] font-black disabled:opacity-40">📨 এই দোকানে SMS-এ লিংক পাঠাতে চাই</button>
            ) : (
              <div className="p-3 bg-blue-50 rounded-2xl space-y-2">
                <p className="text-[11px] font-black text-blue-800">{customer.phone} নম্বরে যাবে:</p>
                <p className="text-[12px] font-bold text-slate-700">{smsText}</p>
                <SmsSendButton phone={customer.phone || ''} message={smsText} customerId={customer.id} />
              </div>
            )}
            {!customer.phone && <p className="text-center text-[11px] font-bold text-rose-600">এই দোকানের মোবাইল নম্বর নেই</p>}
            {isAdmin && (
              <button onClick={reset} disabled={busy} className="w-full py-2 rounded-2xl bg-rose-50 text-rose-600 text-[11px] font-black">{busy ? 'হচ্ছে…' : '🔁 পুরোনো লিংক বন্ধ করে নতুন লিংক'}</button>
            )}
          </>)}
        </div>
      </div>
    </div>
  );
};
export default ShopLinkModal;
