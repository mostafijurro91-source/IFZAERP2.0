
import React, { useState, useEffect } from 'react';
import { User, Company, CompanyRecord } from '../types';
import { supabase, mapToDbCompany, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { APK_URL, canOfferAndroidApp } from '../lib/offline';
import { teamUnreadCount } from './TeamChat';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  onLogout: () => void;
  user: User;
  companies: CompanyRecord[];
  selectedCompany: Company;
  onCompanyChange: (company: Company) => void;
  isOpen: boolean;
  onClose: () => void;
}

const Sidebar: React.FC<SidebarProps> = ({ 
  activeTab, 
  setActiveTab, 
  onLogout, 
  user, 
  companies = [],
  selectedCompany, 
  onCompanyChange,
  isOpen,
  onClose
}) => {
  const [pendingCollections, setPendingCollections] = useState(0);
  const [unreadChat, setUnreadChat] = useState(0);
  const [hasCustomerDue, setHasCustomerDue] = useState(false);
  
  const isCustomer = user.role === 'CUSTOMER';
  const isAdmin = user.role === 'ADMIN';
  const isStaff = user.role === 'STAFF';
  
  const canSwitch = isAdmin || user.role === 'DELIVERY';

  useEffect(() => {
    if (!isCustomer) {
      fetchCounts();
      
      const collectionChannel = supabase
        .channel('schema-db-changes-collections')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'collection_requests' }, () => fetchCounts())
        .subscribe();

      const chatChannel = supabase
        .channel('schema-db-changes-chat')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'ifza_messages' }, () => fetchCounts())
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_team_chat' }, () => fetchCounts())
        .subscribe();

      window.addEventListener('ifza-team-read', fetchCounts);
      const countTimer = setInterval(fetchCounts, 30000); // রিয়েল টাইম কেটে গেলেও সংখ্যা ঠিক থাকে

      return () => {
        clearInterval(countTimer);
        window.removeEventListener('ifza-team-read', fetchCounts);
        supabase.removeChannel(collectionChannel);
        supabase.removeChannel(chatChannel);
      };
    } else {
      checkCustomerDue();
    }
  }, [isCustomer, user.customer_id, selectedCompany]);

  const fetchCounts = async () => {
    try {
      const dbCo = mapToDbCompany(selectedCompany);
      const startOfDay = bdDayStart(bdToday());

      // 1. Fetch Pending Collections
      let collQuery = supabase.from('collection_requests').select('*', { count: 'exact', head: true }).eq('status', 'PENDING');
      if (isStaff) collQuery = collQuery.eq('company', mapToDbCompany(user.company));
      const { count: cCount } = await collQuery;
      setPendingCollections(cCount || 0);

      // 2. না-পড়া চ্যাট মেসেজ ও অর্ডার (অ্যাডমিন: স্টাফদের পাঠানো; স্টাফ: অ্যাডমিনের পাঠানো)
      const { count: mCount } = await supabase.from('ifza_messages').select('id', { count: 'exact', head: true })
        .is('read_at', null).eq('from_admin', !isAdmin);
      const tCount = await teamUnreadCount(user.id).catch(() => 0);
      setUnreadChat((mCount || 0) + (tCount || 0));
    } catch (e) {}
  };

  const checkCustomerDue = async () => {
    if (!user.customer_id) return;
    try {
      const { data } = await supabase
        .from('transactions')
        .select('amount, payment_type')
        .eq('customer_id', user.customer_id);
      
      let balance = 0;
      data?.forEach(tx => {
        const amt = parseAmount(tx.amount);
        balance += (tx.payment_type === 'COLLECTION' ? -amt : amt);
      });
      setHasCustomerDue(balance > 1);
    } catch (e) {}
  };

  const menu = [
    { id: 'dashboard', label: '📊 ড্যাশবোর্ড', roles: ['ADMIN', 'STAFF', 'DELIVERY'] },
    { id: 'portal_dashboard', label: '🏠 কাস্টমার হোম', roles: ['CUSTOMER'] },
    { id: 'portal_ledger', label: '📒 আমার লেজার', roles: ['CUSTOMER'], badge: 'due' },
    { id: 'portal_catalog', label: '📢 অফার ও রেট', roles: ['CUSTOMER'] },
    { id: 'sales', label: '📝 সেলস মেমো (POS)', roles: ['ADMIN'] },
    { id: 'chat', label: '💬 চ্যাট ও অর্ডার', roles: ['ADMIN', 'STAFF', 'DELIVERY'], badge: 'unread_chat' },
    { id: 'collections', label: '💰 টাকা কালেকশন', roles: ['ADMIN', 'STAFF', 'DELIVERY'], badge: 'pending_collections' },
    { id: 'booking_khata', label: '📅 বুকিং খাতা (আলাদা হিসাব)', roles: ['ADMIN', 'STAFF'] },
    { id: 'replacements', label: '🔄 রিপ্লেসমেন্ট (Claim)', roles: ['ADMIN'] },
    { id: 'delivery_hub', label: '🚚 ডেলিভারি হাব', roles: ['ADMIN', 'DELIVERY', 'STAFF'] },
    { id: 'inventory', label: '📦 স্টক ইনভেন্টরি', roles: ['ADMIN'] },
    { id: 'stock_audit', label: '🧮 স্টক মিলানো', roles: ['ADMIN'] },
    { id: 'stock_count', label: '📋 গুদাম গণনা', roles: ['ADMIN', 'DELIVERY'] },
    { id: 'monthly_offers', label: '📅 মাসের অফার %', roles: ['ADMIN'] },
    { id: 'company_rebate', label: '💰 কোম্পানির কমিশন', roles: ['ADMIN'] },
    { id: 'targets', label: '🎯 মাসিক টার্গেট', roles: ['ADMIN'] },
    { id: 'profit_loss', label: '📊 মাসের লাভ-ক্ষতি', roles: ['ADMIN'] },
    { id: 'customers', label: '👥 কাস্টমার ডাটা', roles: ['ADMIN', 'STAFF', 'DELIVERY'] },
    { id: 'ledger', label: '📒 কোম্পানি লেজার', roles: ['ADMIN'] },
    { id: 'db_explorer', label: '🗄️ ডেটাবেজ এক্সপ্লোরার', roles: ['ADMIN'] },
    { id: 'company_settings', label: '⚙️ কোম্পানি সেটিংস', roles: ['ADMIN'] },
    { id: 'reports', label: '📁 অল রিপোর্টস', roles: ['ADMIN', 'STAFF'] },
    { id: 'team', label: '🛡️ টিম ও পাসওয়ার্ড', roles: ['ADMIN'] }
  ].filter(m => m.roles.includes(user.role));

  return (
    <>
      {isOpen && (
        <div className="fixed inset-0 bg-slate-950/20 backdrop-blur-sm z-[240] md:hidden transition-opacity duration-500" onClick={onClose} />
      )}

      <aside className={`fixed inset-y-0 left-0 w-[280px] md:w-[320px] bg-white/95 backdrop-blur-xl flex flex-col no-print z-[250] border-r border-slate-200/50 shadow-2xl transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
      }`}>
        <div className="p-4 md:p-6 space-y-4">
          <div className="flex justify-between items-center mb-1">
            <p className="text-[8px] font-semibold text-slate-400 uppercase tracking-widest italic leading-none animate-pulse">
              {isCustomer ? 'Retailer Portal' : 'Enterprise Control'}
            </p>
            <button onClick={onClose} className="md:hidden text-slate-400 p-2 text-xl hover:text-red-500 transition-colors">✕</button>
          </div>
 
          <div className="flex flex-col items-center mb-8 mt-4 group cursor-pointer h-24">
            <div className="text-center relative">
              <h1 className="text-3xl font-black italic tracking-tighter text-slate-800 flex items-end justify-center gap-2">
                <span className="logo-premium pb-0.5">ইফজা</span>
                <div className="pb-1.5">
                  <span className="w-2.5 h-2.5 bg-blue-500 rounded-full animate-dot-bounce block shadow-[0_4px_10px_rgba(37,99,235,0.3)]"></span>
                </div>
              </h1>
              <div className="flex flex-col items-center mt-3">
                <div className="h-[1px] w-16 bg-gradient-to-r from-transparent via-blue-400/20 to-transparent mb-2"></div>
                <p className="text-[7px] text-slate-400 font-extrabold uppercase tracking-[0.6em] leading-none opacity-40">Enterprise V4</p>
              </div>
            </div>
          </div>
          
          {!isCustomer && (
            <div className="space-y-1.5 pt-2">
              {canSwitch ? (
                companies.map((co, idx) => (
                  <button 
                    key={co.id} 
                    onClick={() => { onCompanyChange(co.name); if(window.innerWidth < 768) onClose(); }}
                    className={`w-full flex items-center gap-3 p-3 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all hover:translate-x-1 animate-reveal`}
                    style={{ animationDelay: `${idx * 0.1}s`, backgroundColor: selectedCompany === co.name ? '#0f172a' : '#f8fafc', color: selectedCompany === co.name ? 'white' : '#64748b' }}
                  >
                    <div className={`w-1.5 h-1.5 rounded-full ${selectedCompany === co.name ? 'bg-blue-400 active-pulse' : 'bg-slate-300'}`}></div>
                    {co.name}
                  </button>
                ))
              ) : (
                <div className="w-full flex items-center gap-3 p-3 rounded-xl bg-blue-50 border border-blue-100 animate-reveal">
                  <div className="w-1.5 h-1.5 bg-blue-500 rounded-full active-pulse"></div>
                  <span className="text-[9px] font-black text-blue-700 uppercase tracking-widest">{user.company} Division</span>
                </div>
              )}
            </div>
          )}
        </div>

        <nav className="flex-1 px-4 space-y-1.5 overflow-y-auto custom-scroll pb-10 mt-4">
          {menu.map((item, idx) => {
            let badgeCount = 0;
            let badgeColor = "bg-red-600";
            
            if (item.badge === 'pending_collections') badgeCount = pendingCollections;
            if (item.badge === 'unread_chat') badgeCount = unreadChat;
            if (item.badge === 'due' && hasCustomerDue) badgeCount = 1;

            return (
              <button 
                key={item.id} 
                onClick={() => { setActiveTab(item.id); if(window.innerWidth < 768) onClose(); }}
                className={`w-full flex items-center gap-4 px-6 py-4 rounded-2xl text-[11px] font-black uppercase transition-all relative group animate-reveal stagger-${(idx % 4) + 1} ${
                  activeTab === item.id 
                  ? 'bg-blue-600 text-white shadow-[0_10px_25px_rgba(37,99,235,0.3)] translate-x-2' 
                  : 'text-slate-700 hover:bg-slate-50 hover:translate-x-1'
                }`}
              >
                <span className={`text-lg transition-transform duration-500 ${activeTab === item.id ? 'scale-125' : 'opacity-50 grayscale group-hover:grayscale-0 group-hover:opacity-100'}`}>
                  {item.label.split(' ')[0]}
                </span>
                <span className="flex-1 text-left tracking-tight">{item.label.split(' ').slice(1).join(' ')}</span>
                
                {badgeCount > 0 && (
                  <div className={`flex items-center justify-center min-w-[1.4rem] h-[1.4rem] px-1.5 rounded-full ${badgeColor} text-white text-[9px] font-black animate-pulse border-2 border-white shadow-sm`}>
                    {item.badge === 'due' ? '!' : badgeCount}
                  </div>
                )}
                
                {activeTab === item.id && <div className="absolute left-1 w-1 h-6 bg-white/40 rounded-full"></div>}
              </button>
            );
          })}
        </nav>

        <div className="p-6 border-t border-slate-100 bg-slate-50/50 space-y-3">
           {user.role !== 'CUSTOMER' && canOfferAndroidApp() && (
             <a href={APK_URL} download="IFZA-ERP.apk"
               className="w-full flex items-center justify-center gap-3 py-4 rounded-2xl bg-emerald-600 text-white font-black text-[11px] tracking-wide shadow-sm active:scale-95">
               📱 Android অ্যাপ নামান
             </a>
           )}
           <button 
             onClick={async () => {
               if (window.confirm("অ্যাপটি রিফ্রেশ করলে ক্যাশ ক্লিয়ার হবে এবং লেটেস্ট ভার্সন লোড হবে। আপনি কি নিশ্চিত?")) {
                 if ('serviceWorker' in navigator) {
                   const regs = await navigator.serviceWorker.getRegistrations();
                   for (const reg of regs) await reg.unregister();
                 }
                 window.location.reload();
               }
             }}
             className="w-full flex items-center justify-center gap-3 py-4 rounded-2xl bg-white border border-slate-200 text-slate-500 font-bold text-[10px] uppercase tracking-widest hover:bg-slate-100 transition-all active:scale-95"
           >
             🔄 ক্যাশ রিফ্রেশ করুন
           </button>

           <button 
             onClick={onLogout}
             className="w-full flex items-center justify-center gap-3 py-4 rounded-2xl bg-red-50 text-red-600 font-black text-[10px] uppercase tracking-[0.2em] shadow-sm hover:bg-red-600 hover:text-white transition-all active:scale-95"
           >
             🚪 লগ-আউট করুন
           </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
