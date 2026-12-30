
import React, { useState, useEffect } from 'react';
import { User, Company, CompanyRecord } from '../types';
import { supabase, mapToDbCompany, bdToday, bdDayStart, bdDayEnd } from '../lib/supabase';
import { parseAmount } from '../lib/utils';
import { APK_URL, canOfferAndroidApp } from '../lib/offline';
import { teamUnreadCount } from './TeamChat';
import IfzaLogo from './IfzaLogo';
import { MENU_GROUPS, BOTTOM_BAR, itemsForRole, searchMenu, openMenuItem, MenuItem, Role } from '../lib/menu';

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

  // 🗂️ সব পাতা lib/menu.ts থেকে আসে (ভাগ করা, নতুন আইকন); প্রত্যেক role আগের মতোই শুধু নিজের পাতা দেখে
  const menu = itemsForRole(user.role);
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [allQuery, setAllQuery] = useState('');
  const bar = (BOTTOM_BAR[user.role as Role] || []).map(id => menu.find(m => m.id === id && !m.sub)).filter(Boolean) as MenuItem[];

  const badgeOf = (m: MenuItem) => {
    if (m.badge === 'pending_collections') return pendingCollections;
    if (m.badge === 'unread_chat') return unreadChat;
    if (m.badge === 'due' && hasCustomerDue) return 1;
    return 0;
  };
  const badgeText = (m: MenuItem, n: number) => (m.badge === 'due' ? '!' : n > 99 ? '99+' : String(n));
  const go = (m: MenuItem) => {
    openMenuItem(m, setActiveTab);
    setShowAll(false); setQuery(''); setAllQuery('');
    if (window.innerWidth < 768) onClose();
  };
  const isOn = (m: MenuItem) => activeTab === m.id && !m.searchOnly;
  const groupTint = (gid: string) => MENU_GROUPS.find(g => g.id === gid)?.tint || '#f1f5f9';
  const groupsWithItems = MENU_GROUPS.map(g => ({ g, items: menu.filter(m => m.group === g.id && !m.searchOnly) })).filter(x => x.items.length > 0);
  const results = searchMenu(user.role, query);
  const allResults = searchMenu(user.role, allQuery);
  const showGroupTitles = menu.filter(m => !m.searchOnly).length > 5;

  const navButton = (item: MenuItem, idx: number) => {
    const n = badgeOf(item);
    return (
      <button
        key={item.id + (item.sub || '')}
        onClick={() => go(item)}
        className={`ifza-nav-item ${isOn(item) ? 'is-active' : ''}`}
        style={{ animationDelay: `${Math.min(idx, 14) * 25}ms` }}
      >
        <span className="ifza-nav-icon" style={isOn(item) ? undefined : { background: groupTint(item.group) }}>{item.icon}</span>
        <span className="ifza-nav-label">{item.label}</span>
        {n > 0 && (
          <div className="flex items-center justify-center min-w-[1.5rem] h-[1.5rem] px-1.5 rounded-full bg-red-600 text-white text-[11px] font-black border-2 border-white shadow-sm">
            {badgeText(item, n)}
          </div>
        )}
        <span className="ifza-nav-arrow" aria-hidden="true">›</span>
      </button>
    );
  };

  const tile = (item: MenuItem) => {
    const n = badgeOf(item);
    return (
      <button key={item.id + (item.sub || '')} onClick={() => go(item)}
        className={`relative flex flex-col items-center gap-1.5 p-2 rounded-2xl active:scale-95 transition-transform ${isOn(item) ? 'bg-blue-50 ring-2 ring-blue-500' : 'bg-white'}`}>
        <span className="w-12 h-12 rounded-2xl flex items-center justify-center text-[24px] shadow-sm" style={{ background: groupTint(item.group) }}>{item.icon}</span>
        <span className="text-[12px] leading-tight font-semibold text-slate-700 text-center" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{item.label}</span>
        {n > 0 && <span className="absolute top-1 right-3 min-w-[1.3rem] h-[1.3rem] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center border-2 border-white">{badgeText(item, n)}</span>}
      </button>
    );
  };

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
 
          <div className="flex justify-center mb-6 mt-2">
            <IfzaLogo variant="light" size="sm" tagline="Enterprise V4" />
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

        <nav className="flex-1 px-3 overflow-y-auto custom-scroll pb-10 mt-1">
          {menu.length > 4 && (
            <div className="sticky top-0 z-10 bg-white/95 pb-2 pt-1">
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="🔍 পাতা খুঁজুন (যেমন: স্টক, বাকি, অফার)"
                className="w-full px-4 py-3 rounded-2xl border border-slate-200 bg-slate-50 text-[14px] font-semibold text-slate-700 outline-none focus:border-blue-400 focus:bg-white"
                style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
              />
            </div>
          )}
          {query.trim() ? (
            <div className="space-y-1">
              {results.length === 0 && <p className="text-center text-slate-400 text-[13px] py-6">কিছু পাওয়া যায়নি। অন্য শব্দে খুঁজুন।</p>}
              {results.map((item, idx) => navButton(item, idx))}
            </div>
          ) : (
            groupsWithItems.map(({ g, items }) => (
              <div key={g.id} className="mb-3">
                {showGroupTitles && (
                  <p className="px-3 pt-2 pb-1 text-[12px] font-bold text-slate-400" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{g.icon} {g.title}</p>
                )}
                <div className="space-y-1">{items.map((item, idx) => navButton(item, idx))}</div>
              </div>
            ))
          )}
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

      {/* 📱 ফোনের নিচের বার: বেশি লাগা ৪টা পাতা + "সব" */}
      <div className="md:hidden no-print fixed bottom-0 inset-x-0 z-[230] bg-white border-t border-slate-200 shadow-[0_-6px_20px_rgba(15,23,42,0.08)]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
        <div className="flex">
          {bar.map(item => {
            const n = badgeOf(item);
            const on = isOn(item);
            return (
              <button key={item.id} onClick={() => go(item)} className="relative flex-1 flex flex-col items-center justify-center pt-2 pb-1.5 gap-0.5 active:bg-slate-50">
                <span className={`w-11 h-8 rounded-full flex items-center justify-center text-[20px] ${on ? 'bg-blue-600/10' : ''}`}>{item.icon}</span>
                <span className={`text-[11px] font-bold ${on ? 'text-blue-700' : 'text-slate-500'}`} style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{item.short || item.label}</span>
                {n > 0 && <span className="absolute top-1 left-1/2 ml-2 min-w-[1.2rem] h-[1.2rem] px-1 rounded-full bg-red-600 text-white text-[10px] font-black flex items-center justify-center border-2 border-white">{badgeText(item, n)}</span>}
              </button>
            );
          })}
          {menu.filter(m => !m.searchOnly).length > bar.length && (
            <button onClick={() => setShowAll(true)} className="flex-1 flex flex-col items-center justify-center pt-2 pb-1.5 gap-0.5 active:bg-slate-50">
              <span className={`w-11 h-8 rounded-full flex items-center justify-center text-[20px] ${showAll ? 'bg-blue-600/10' : ''}`}>🔳</span>
              <span className={`text-[11px] font-bold ${showAll ? 'text-blue-700' : 'text-slate-500'}`} style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>সব</span>
            </button>
          )}
        </div>
      </div>

      {/* 🔳 "সব" পাতা: খোঁজা + কাজ অনুযায়ী ভাগ করা বড় আইকন */}
      {showAll && (
        <div className="md:hidden no-print fixed inset-0 z-[260] bg-slate-50 flex flex-col">
          <div className="bg-white border-b border-slate-200 px-4 pt-4 pb-3 space-y-3 shrink-0">
            <div className="flex items-center justify-between">
              <p className="text-[17px] font-bold text-slate-800" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>সব পাতা</p>
              <button onClick={() => { setShowAll(false); setAllQuery(''); }} className="w-10 h-10 rounded-full bg-slate-100 text-slate-500 text-lg">✕</button>
            </div>
            <input
              value={allQuery}
              onChange={e => setAllQuery(e.target.value)}
              placeholder="🔍 পাতা খুঁজুন (যেমন: স্টক, বাকি, অফার)"
              className="w-full px-4 py-3 rounded-2xl border border-slate-200 bg-slate-50 text-[15px] font-semibold text-slate-700 outline-none focus:border-blue-400 focus:bg-white"
              style={{ fontFamily: "'Hind Siliguri', sans-serif" }}
            />
            {canSwitch && companies.length > 1 && (
              <div className="flex gap-2 overflow-x-auto">
                {companies.map(co => (
                  <button key={co.id} onClick={() => onCompanyChange(co.name)}
                    className={`shrink-0 px-4 py-2 rounded-full text-[12px] font-black ${selectedCompany === co.name ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-500'}`}>
                    {co.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto px-3 pt-3 pb-28">
            {allQuery.trim() ? (
              allResults.length === 0
                ? <p className="text-center text-slate-400 text-[14px] py-10">কিছু পাওয়া যায়নি। অন্য শব্দে খুঁজুন।</p>
                : <div className="grid grid-cols-3 gap-2">{allResults.map(tile)}</div>
            ) : (
              groupsWithItems.map(({ g, items }) => (
                <div key={g.id} className="mb-4">
                  <p className="px-1 pb-2 text-[13px] font-bold text-slate-500" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{g.icon} {g.title}</p>
                  <div className="grid grid-cols-3 gap-2">{items.map(tile)}</div>
                </div>
              ))
            )}
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button onClick={() => { setShowAll(false); onLogout(); }} className="py-3 rounded-2xl bg-red-50 text-red-600 font-black text-[12px]">🚪 লগ-আউট</button>
              <button onClick={async () => {
                if (window.confirm("অ্যাপটি রিফ্রেশ করলে ক্যাশ ক্লিয়ার হবে এবং লেটেস্ট ভার্সন লোড হবে। আপনি কি নিশ্চিত?")) {
                  if ('serviceWorker' in navigator) { const regs = await navigator.serviceWorker.getRegistrations(); for (const reg of regs) await reg.unregister(); }
                  window.location.reload();
                }
              }} className="py-3 rounded-2xl bg-white border border-slate-200 text-slate-500 font-bold text-[12px]">🔄 ক্যাশ রিফ্রেশ</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default Sidebar;
