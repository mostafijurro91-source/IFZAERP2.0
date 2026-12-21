
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = "https://vtlsluworsdcluuruneo.supabase.co";
const SUPABASE_KEY = "sb_publishable_jW3_lTufbsuNDax_0OIgGQ__U09OUtb";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// দোকানের যে ঘরগুলো স্টাফ পড়তে পারে (পোর্টালের পাসওয়ার্ড বাদ; সেটা শুধু অ্যাডমিন ifza_customer_portal_secrets দিয়ে দেখেন)
export const CUSTOMER_COLS = 'id, name, phone, address, created_at, lat, lng, proprietor_phone, portal_username, portal_session_version';

/**
 * Normalizes company names.
 * In the new dynamic system, it mostly cleans up whitespace.
 */
export const mapToDbCompany = (company: string): string => {
  return company.trim();
};

export const checkSupabaseConnection = async (): Promise<boolean> => {
  try {
    // লগইনের আগেও কাজ করে: শুধু সার্ভার চালু আছে কি না দেখে, কোনো ডেটা পড়ে না
    const r = await fetch(`${SUPABASE_URL}/auth/v1/health`, { headers: { apikey: SUPABASE_KEY } });
    return r.ok;
  } catch { return false; }
};

export const db = {
  async getCustomers() {
    const { data, error } = await supabase.from('customers').select(CUSTOMER_COLS).order('name');
    if (error) throw error;
    return data || [];
  },
  async getProducts(company: string) {
    const dbCo = mapToDbCompany(company);
    const { data, error } = await supabase.from('products').select('*').eq('company', dbCo).order('name');
    if (error) throw error;
    return data || [];
  },
  async getMarketOrders(company: string) {
    const dbCo = mapToDbCompany(company);
    const { data, error } = await supabase.from('market_orders').select('*, customers(name, address, phone)').eq('company', dbCo).order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
  },
  async getCompanies() {
    const { data, error } = await supabase
      .from('companies')
      .select('*')
      .eq('is_active', true)
      .order('name');
    if (error) throw error;
    return data || [];
  },
  async getAllCompanies() {
    const { data, error } = await supabase.from('companies').select('*').order('name');
    if (error) throw error;
    return data || [];
  }
};

// 🇧🇩 বাংলাদেশের সময় ধরে দিনের হিসাব (UTC+6)। আগে দিন ধরা হতো বিশ্ব-সময় (UTC) ধরে,
// ফলে রাত ১২টা থেকে সকাল ৬টার এন্ট্রি আগের দিনে চলে যেত।
export const bdToday = (): string => {
  const d = new Date(Date.now() + 6 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
};
export const bdDayStart = (date: string): string => `${date}T00:00:00+06:00`;
export const bdDayEnd = (date: string): string => `${date}T23:59:59.999+06:00`;
