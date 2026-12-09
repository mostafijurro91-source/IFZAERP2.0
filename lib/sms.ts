
import { supabase } from './supabase';

/**
 * Ummah Host BD SMS Integration
 */

export const sendWhatsApp = (phone: string, message: string) => {
  // Clean phone number format for WhatsApp (needs international format without +)
  let cleanPhone = phone.replace(/\D/g, '');
  
  if (cleanPhone.length === 11 && cleanPhone.startsWith('01')) {
    cleanPhone = '88' + cleanPhone;
  } else if (cleanPhone.startsWith('1')) {
    cleanPhone = '880' + cleanPhone;
  }

  // Generate WhatsApp URL
  const encodedMsg = encodeURIComponent(message);
  const waUrl = `https://wa.me/${cleanPhone}?text=${encodedMsg}`;

  // Open in new tab/window
  window.open(waUrl, '_blank');
};

/**
 * Sends an SMS through the Supabase Edge Function "send-sms".
 * The SMS API key lives only on the server (Supabase secret SMS_API_KEY) — never in the browser.
 * Only numbers saved for an ERP customer (or a user login) can receive SMS.
 */
export const sendSMS = async (phone: string, message: string, customerId?: string): Promise<{ success: boolean; error?: string }> => {
  try {
    const { data, error } = await supabase.functions.invoke('send-sms', { body: { phone, message, customerId } });
    if (error) {
      let msg = error.message || 'SMS পাঠানো যায়নি';
      try { const b = await (error as any).context?.json?.(); if (b?.error) msg = b.error; } catch { /* ignore */ }
      return { success: false, error: msg };
    }
    return data?.success ? { success: true } : { success: false, error: data?.error || 'SMS পাঠানো যায়নি' };
  } catch (e) {
    return { success: false, error: 'ইন্টারনেট সংযোগ দেখুন' };
  }
};

export const getSMSBalance = async (): Promise<string> => {
  try {
    const { data } = await supabase.functions.invoke('send-sms', { body: { action: 'balance' } });
    return data?.balance || data?.error || '';
  } catch { return ''; }
};
