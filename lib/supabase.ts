
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = "https://vtlsluworsdcluuruneo.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ0bHNsdXdvcnNkY2x1dXJ1bmVvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjgyODg0MTIsImV4cCI6MjA4Mzg2NDQxMn0._GSQ5DSFaUkTVIMzdqWgGzMwBfoFyaTOxhSQdjFgHjM";

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

/**
 * Normalizes company names.
 * In the new dynamic system, it mostly cleans up whitespace.
 */
export const mapToDbCompany = (company: string): string => {
  return company.trim();
};

export const checkSupabaseConnection = async (): Promise<boolean> => {
  try {
    const { error } = await supabase.from('users').select('id', { count: 'exact', head: true }).limit(1);
    return !error;
  } catch { return false; }
};

export const db = {
  async getCustomers() {
    const { data, error } = await supabase.from('customers').select('*').order('name');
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
