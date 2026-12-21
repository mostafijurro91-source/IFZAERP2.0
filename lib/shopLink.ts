import { supabase } from './supabase';

// দোকানের নিজের গোপন লিংক: পাসওয়ার্ড ছাড়া নিজের বাকি, শেষ মেমো আর জমা দেখার পাতা
// SMS-এ ছোট রাখতে https:// ছাড়া লেখা হয়; ফোন নিজেই লিংক চিনে নেয়
export const SHOP_LINK_BASE = 'ifzaerp.com/s/';

const cache: Record<string, string> = {};

export const shopLinkFromToken = (token: string, withScheme = false) => (withScheme ? 'https://' : '') + SHOP_LINK_BASE + token;

/** দোকানের লিংক (না থাকলে নতুন বানায়)। না পেলে খালি স্ট্রিং, যাতে SMS আটকে না যায়। */
export const getShopLink = async (customerId?: string | null, withScheme = false): Promise<string> => {
  if (!customerId) return '';
  try {
    if (!cache[customerId]) {
      const { data, error } = await supabase.rpc('ifza_shop_link_get', { p_customer: customerId });
      if (error || !data) return '';
      cache[customerId] = String(data);
    }
    return shopLinkFromToken(cache[customerId], withScheme);
  } catch { return ''; }
};

/** অ্যাডমিন: পুরোনো লিংক বন্ধ করে নতুন লিংক */
export const resetShopLink = async (customerId: string): Promise<string> => {
  const { data, error } = await supabase.rpc('ifza_shop_link_reset', { p_customer: customerId });
  if (error) throw error;
  cache[customerId] = String(data);
  return shopLinkFromToken(String(data), true);
};

/** SMS-এর শেষে লিংকের লাইন যোগ করে (লিংক না পেলে মেসেজ আগের মতোই থাকে) */
export const withShopLink = async (msg: string, customerId?: string | null): Promise<string> => {
  const link = await getShopLink(customerId);
  return link ? `${msg}\nহিসাব দেখুন: ${link}` : msg;
};
