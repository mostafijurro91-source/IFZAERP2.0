// 🗂️ মেনুর এক জায়গার তালিকা: পাশের মেনু, ফোনের নিচের বার, "সব" পাতা আর খোঁজার বাক্স সবাই এখান থেকে নেয়।
// নতুন পাতা যোগ করলে শুধু এখানে একটা লাইন যোগ করুন (ঠিক ভাগে, ঠিক role দিয়ে)।
// কোনো পাতা বাদ দেওয়া হয়নি; শুধু ভাগ করে সাজানো (৩০ ডিসেম্বর ২০২৬)।

export type Role = 'ADMIN' | 'STAFF' | 'DELIVERY' | 'CUSTOMER';

export interface MenuGroup {
  id: string;
  title: string;
  icon: string;
  tint: string; // আইকনের পেছনের হালকা রং
}

export interface MenuItem {
  id: string;          // App.tsx এর activeTab
  label: string;       // সাদা বাংলা নাম
  icon: string;
  group: string;
  roles: Role[];
  short?: string;      // নিচের বারে ছোট নাম
  badge?: 'due' | 'unread_chat' | 'pending_collections';
  keys?: string;       // খোঁজার জন্য বাড়তি শব্দ (পুরোনো নাম, ইংরেজি)
  sub?: string;        // পাতার ভেতরের অংশ (যেমন রিপোর্টের একটা কাগজ)
  searchOnly?: boolean; // শুধু খুঁজলে দেখায় (মেনুতে আলাদা লাইন নয়)
}

export const MENU_GROUPS: MenuGroup[] = [
  { id: 'home', title: 'শুরু', icon: '🏠', tint: '#e0f2fe' },
  { id: 'sell', title: 'বিক্রি ও অর্ডার', icon: '🧾', tint: '#dbeafe' },
  { id: 'money', title: 'টাকা ও বাকি', icon: '💵', tint: '#dcfce7' },
  { id: 'stock', title: 'স্টক ও রিপ্লেস', icon: '📦', tint: '#fef3c7' },
  { id: 'price', title: 'দাম ও অফার', icon: '🏷️', tint: '#fce7f3' },
  { id: 'report', title: 'লাভ-লস ও রিপোর্ট', icon: '📊', tint: '#ede9fe' },
  { id: 'settings', title: 'দল ও সেটিংস', icon: '⚙️', tint: '#f1f5f9' },
];

const A: Role[] = ['ADMIN'];
const ASD: Role[] = ['ADMIN', 'STAFF', 'DELIVERY'];

export const MENU_ITEMS: MenuItem[] = [
  // 🏠 শুরু
  { id: 'dashboard', label: 'হোম (ড্যাশবোর্ড)', short: 'হোম', icon: '🏠', group: 'home', roles: ASD, keys: 'dashboard ড্যাশবোর্ড' },
  { id: 'portal_dashboard', label: 'হোম', short: 'হোম', icon: '🏠', group: 'home', roles: ['CUSTOMER'], keys: 'কাস্টমার হোম' },
  { id: 'portal_ledger', label: 'আমার হিসাব (লেজার)', short: 'হিসাব', icon: '📒', group: 'home', roles: ['CUSTOMER'], badge: 'due', keys: 'ledger লেজার বাকি' },
  { id: 'portal_catalog', label: 'অফার ও রেট', short: 'অফার', icon: '📢', group: 'home', roles: ['CUSTOMER'], keys: 'রেট দাম' },

  // 🧾 বিক্রি ও অর্ডার
  { id: 'sales', label: 'মেমো বানান (সেলস)', short: 'মেমো', icon: '🧾', group: 'sell', roles: A, keys: 'pos sales memo সেলস মেমো বিক্রি' },
  { id: 'chat', label: 'চ্যাট ও অর্ডার', short: 'চ্যাট', icon: '💬', group: 'sell', roles: ASD, badge: 'unread_chat', keys: 'chat order অর্ডার মেসেজ' },
  { id: 'chat', sub: 'team', label: 'দলের চ্যাট', icon: '👥', group: 'sell', roles: ASD, keys: 'team chat দল', searchOnly: true },
  { id: 'delivery_hub', label: 'ডেলিভারি', short: 'ডেলিভারি', icon: '🚚', group: 'sell', roles: ['ADMIN', 'DELIVERY', 'STAFF'], keys: 'delivery hub ডেলিভারি হাব' },

  // 💵 টাকা ও বাকি
  { id: 'route_today', label: 'আজকের রুট ও আদায়', short: 'রুট', icon: '🗺️', group: 'money', roles: ASD, keys: 'route রুট এলাকা আদায় বাকি তোলা মনে করানো' },
  { id: 'collections', label: 'টাকা কালেকশন', short: 'কালেকশন', icon: '💵', group: 'money', roles: ASD, badge: 'pending_collections', keys: 'collection জমা আদায় মকুব' },
  { id: 'customers', label: 'দোকান ও বাকি', short: 'দোকান', icon: '🏪', group: 'money', roles: ASD, keys: 'customer কাস্টমার ডাটা দোকানদার বাকি লিংক' },
  { id: 'booking_khata', label: 'বুকিং খাতা (আলাদা হিসাব)', short: 'বুকিং', icon: '📅', group: 'money', roles: ['ADMIN', 'STAFF'], keys: 'booking ফ্যান শীতকালীন' },
  { id: 'salary', label: 'বেতন', icon: '💵', group: 'money', roles: A, keys: 'salary বেতন অগ্রিম advance delivery ডেলিভারি' },
  { id: 'due_extra', label: 'বাকি তোলা ও বাড়তি লাভ', icon: '🎯', group: 'money', roles: A, keys: 'due extra বাকির সমান' },
  { id: 'ledger', label: 'কোম্পানি লেজার (দেনা)', icon: '📒', group: 'money', roles: A, keys: 'company ledger কোম্পানিকে টাকা পেমেন্ট' },

  // 📦 স্টক ও রিপ্লেস
  { id: 'inventory', label: 'স্টক (মাল)', short: 'স্টক', icon: '📦', group: 'stock', roles: A, keys: 'inventory stock ইনভেন্টরি পণ্য' },
  { id: 'stock_audit', label: 'স্টক মিলানো', icon: '🧮', group: 'stock', roles: A, keys: 'audit count গণনা' },
  { id: 'replacements', label: 'রিপ্লেস (কোম্পানিতে ক্লেইম)', icon: '🔄', group: 'stock', roles: A, keys: 'replacement claim রিপ্লেসমেন্ট নষ্ট' },
  { id: 'advance_replace', label: 'অগ্রিম রিপ্লেস', icon: '⏳', group: 'stock', roles: ['ADMIN', 'DELIVERY'], keys: 'advance replace' },

  // 🏷️ দাম ও অফার
  { id: 'monthly_offers', label: 'মাসের অফার % (SQ)', icon: '🏷️', group: 'price', roles: A, keys: 'monthly offer ছাড়' },
  { id: 'light_offers', label: 'লাইট অফার ও আসল দাম', icon: '💡', group: 'price', roles: A, keys: 'light offer transtec ফ্রি লাইটের অফার ক্যালকুলেটর' },
  { id: 'company_rebate', label: 'কোম্পানির কমিশন', icon: '🏭', group: 'price', roles: A, keys: 'rebate commission রিবেট' },

  // 📊 লাভ-লস ও রিপোর্ট
  { id: 'money', label: 'আমার পুঁজি ও লাভ-লস', icon: '💰', group: 'report', roles: A, keys: 'capital পুঁজি ধার লোন' },
  { id: 'profit_loss', label: 'মাসের লাভ-ক্ষতি', icon: '📈', group: 'report', roles: A, keys: 'profit loss খরচ' },
  { id: 'loss_recovery', label: 'লস ও রিকভারি', icon: '🩺', group: 'report', roles: A, keys: 'loss recovery আদায়ের টার্গেট' },
  { id: 'targets', label: 'মাসিক টার্গেট', icon: '🏁', group: 'report', roles: A, keys: 'target টার্গেট' },
  { id: 'extra_gift', label: 'বাড়তি লাভ ও গিফট', icon: '🎁', group: 'report', roles: A, keys: 'gift extra উপহার' },
  { id: 'reports', label: 'সব রিপোর্ট', short: 'রিপোর্ট', icon: '📁', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'report pdf রিপোর্টস' },
  // রিপোর্টের ভেতরের কাগজ: খুঁজলে সরাসরি খোলে
  { id: 'reports', sub: 'CABLE_PL', label: 'Cables লাভ-লস (অফার ও সীমা)', icon: '📉', group: 'report', roles: A, keys: 'cable ক্যাবল কেবল অফার ও সীমা বাইরে থেকে কেনা', searchOnly: true },
  { id: 'reports', sub: 'YEAR_END_FORM', label: 'হালনাগাদ ফর্ম', icon: '📝', group: 'report', roles: A, keys: 'year end বছর শেষ', searchOnly: true },
  { id: 'reports', sub: 'PROFIT_LOSS', label: 'লাভ-লোকসান রিপোর্ট', icon: '📊', group: 'report', roles: A, keys: 'profit', searchOnly: true },
  { id: 'reports', sub: 'CUSTOMER_DUES', label: 'বাকির রিপোর্ট', icon: '💸', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'due report বকেয়া', searchOnly: true },
  { id: 'reports', sub: 'CUSTOMER_LEDGER', label: 'দোকানের লেজার রিপোর্ট', icon: '📜', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'shop ledger', searchOnly: true },
  { id: 'reports', sub: 'COLLECTION_REPORT', label: 'আজকের কালেকশন রিপোর্ট', icon: '💰', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'collection log', searchOnly: true },
  { id: 'reports', sub: 'DELIVERY_LOG_A4', label: 'ডেলিভারি শিট', icon: '🚚', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'delivery sheet', searchOnly: true },
  { id: 'reports', sub: 'STOCK_REPORT', label: 'স্টকের তালিকা রিপোর্ট', icon: '📦', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'stock list', searchOnly: true },
  { id: 'reports', sub: 'PURCHASE_HISTORY', label: 'কোম্পানি থেকে কেনার হিসাব', icon: '📒', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'purchase ক্রয়', searchOnly: true },
  { id: 'reports', sub: 'COMPANY_SALES', label: 'কোম্পানির বিক্রি রিপোর্ট', icon: '📊', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'company sales', searchOnly: true },
  { id: 'reports', sub: 'PRODUCT_SALES_REPORT', label: 'পণ্যের বিক্রি রিপোর্ট', icon: '📈', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'item sales', searchOnly: true },
  { id: 'reports', sub: 'TOP_CUSTOMERS', label: 'সেরা ১০ দোকান', icon: '🏆', group: 'report', roles: ['ADMIN', 'STAFF'], keys: 'top ranking র‍্যাংকিং', searchOnly: true },

  // ⚙️ দল ও সেটিংস
  { id: 'team', label: 'দল ও পাসওয়ার্ড', icon: '🛡️', group: 'settings', roles: A, keys: 'team password স্টাফ এসআর টিম' },
  { id: 'company_settings', label: 'কোম্পানি সেটিংস', icon: '⚙️', group: 'settings', roles: A, keys: 'company settings' },
  { id: 'db_explorer', label: 'ডেটাবেজ দেখা', icon: '🗄️', group: 'settings', roles: A, keys: 'database explorer ডেটাবেজ এক্সপ্লোরার' },
];

// ফোনের নিচের বার: প্রত্যেক role-এর সবচেয়ে বেশি লাগা ৪টা (শেষে "সব")
export const BOTTOM_BAR: Record<Role, string[]> = {
  ADMIN: ['dashboard', 'sales', 'collections', 'chat'],
  STAFF: ['dashboard', 'collections', 'chat', 'customers'],
  DELIVERY: ['dashboard', 'delivery_hub', 'collections', 'chat'],
  CUSTOMER: ['portal_dashboard', 'portal_ledger', 'portal_catalog'],
};

// পুরোনো কিন্তু এখনও খোলা যায় এমন পাতা (মেনুতে লাইন নেই, অন্য পাতার বোতাম দিয়ে খোলে)
const EXTRA_TITLES: Record<string, string> = {};

export const itemsForRole = (role: string) => MENU_ITEMS.filter(m => m.roles.includes(role as Role));

export const tabTitle = (tab: string, role: string): string => {
  const it = MENU_ITEMS.find(m => m.id === tab && !m.sub && m.roles.includes(role as Role)) || MENU_ITEMS.find(m => m.id === tab && !m.sub);
  return it ? `${it.icon} ${it.label}` : (EXTRA_TITLES[tab] || tab.replace(/_/g, ' '));
};

// বাংলা/ইংরেজি দুই রকম খোঁজা; ছোট-বড় হাতের অক্ষর আর ফাঁকা জায়গা বাদ দিয়ে মেলায়
const norm = (s: string) => s.toLowerCase().replace(/[\s()%\-_.]/g, '');
export const searchMenu = (role: string, q: string): MenuItem[] => {
  const words = q.trim().toLowerCase().split(/\s+/).map(norm).filter(Boolean);
  if (!words.length) return [];
  return itemsForRole(role).filter(m => {
    const hay = norm(`${m.label} ${m.keys || ''} ${MENU_GROUPS.find(g => g.id === m.group)?.title || ''}`);
    return words.every(w => hay.includes(w));
  });
};

// একটা মেনু লাইন খোলা: পাতার ভেতরের অংশ থাকলে সেটাও খুলে দেয়
export const openMenuItem = (m: MenuItem, setActiveTab: (t: string) => void) => {
  if (m.id === 'reports' && m.sub) {
    try { sessionStorage.setItem('ifza_open_report', m.sub); } catch { /* ignore */ }
    window.dispatchEvent(new Event('ifza-open-report'));
  }
  if (m.id === 'chat' && m.sub === 'team') {
    try { localStorage.setItem('ifza_chat_view', 'team'); } catch { /* ignore */ }
    window.dispatchEvent(new Event('ifza-open-team'));
  }
  setActiveTab(m.id);
};
