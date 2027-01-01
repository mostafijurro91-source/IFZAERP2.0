
import React, { useState, useEffect, useRef, useLayoutEffect } from 'react';
import Sidebar from './components/Sidebar';
import Dashboard from './components/Dashboard';
import Sales from './components/Sales';
import Inventory from './components/Inventory';
import Customers from './components/Customers';
import Replacements from './components/Replacements';
import AdvanceReplace from './components/AdvanceReplace';
import Reports from './components/Reports';
import Team from './components/Team';
import CompanyLedger from './components/CompanyLedger';
import Collections from './components/Collections';
import DeliveryHub from './components/DeliveryHub';
import Login from './components/Login';
import MarketingPage from './components/MarketingPage';
import CustomerPortal from './components/CustomerPortal';
import DatabaseExplorer from './components/DatabaseExplorer';
import { User, Company, CompanyRecord } from './types';
import { supabase, checkSupabaseConnection, db } from './lib/supabase';

// বুকিং খাতা (booking.html) এই পাতার ভিতরে খোলে; সে এখান থেকে সবসময় তাজা লগইন-চাবি নেয়,
// যাতে মেয়াদ ফুরানো চাবির কারণে খাতা খুলতে বা সেভ করতে সমস্যা না হয়।
(window as any).ifzaFreshToken = async () => {
  try { const { data } = await supabase.auth.getSession(); return data.session?.access_token || null; } catch { return null; }
};
import CompanySettings from './components/CompanySettings';
import StockAudit from './components/StockAudit';
import MonthlyOffers from './components/MonthlyOffers';
import LightOffers from './components/LightOffers';
import CompanyRebate from './components/CompanyRebate';
import Targets from './components/Targets';
import ProfitLossReport from './components/ProfitLossReport';
import { ExtraGiftPage } from './components/ExtraGift';
import MoneySummary from './components/MoneySummary';
import LossRecovery from './components/LossRecovery';
import DueExtra from './components/DueExtra';
import RouteToday, { RouteTodayCard } from './components/RouteToday';
import CollectProgressCard from './components/CollectProgress';
import TargetMini from './components/TargetMini';
import SalaryPanel from './components/SalaryPanel';
import MonthPlan from './components/MonthPlan';
import SmartPanel from './components/SmartPanel';
import SrChat from './components/SrChat';
import { playChime } from './lib/chime';
import { ensurePushSubscription } from './lib/push';
import PushSetup from './components/PushSetup';
import { clearOfflineData, useOnline } from './lib/offline';
import IfzaLogo from './components/IfzaLogo';
import { tabTitle } from './lib/menu';

const App: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [activeTab, setActiveTab] = useState(() => { const q = new URLSearchParams(window.location.search).get('tab'); const t = q || localStorage.getItem('ifza_active_tab') || 'dashboard'; if (q) { try { window.history.replaceState(null, '', window.location.pathname); } catch { /* ignore */ } } if (t === 'github_sync') return 'team'; if (t === 'stock_count') return 'stock_audit'; if (t === 'sr_orders') return 'chat'; if (t === 'team_chat') { try { localStorage.setItem('ifza_chat_view', 'team'); } catch { /* ignore */ } return 'chat'; } if (t === 'portal_order' || t === 'portal_order_history') return 'portal_dashboard'; return t; });
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [companies, setCompanies] = useState<CompanyRecord[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<Company>(() => (localStorage.getItem('ifza_company') as Company) || 'Transtec');
  const [initialized, setInitialized] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [dbError, setDbError] = useState(false);
  const [toast, setToast] = useState<{title: string, message: string, tab?: string} | null>(null);
  const online = useOnline();
  // ⬆️ মেনু থেকে নতুন পাতা খুললে সবসময় একদম ওপর থেকে শুরু হয় (আগের পাতার স্ক্রল জায়গা থেকে নয়)
  const scrollRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    try { window.scrollTo(0, 0); } catch { /* ignore */ }
  }, [activeTab]);

  // 🔔 নোটিফিকেশন: নতুন কালেকশন জমা, চ্যাট মেসেজ আর অর্ডার এলে সাথে সাথে জানা যায়;
  // অর্ডার দেখা হলে, মেমো হলে বা বাতিল হলে যে পাঠিয়েছে সে জানতে পারে। পাতার ভেতরে বার্তা + শব্দ, ফোনে অনুমতি থাকলে ফোনের নোটিফিকেশনও।
  useEffect(() => {
    if (!user || !['ADMIN', 'STAFF', 'DELIVERY'].includes(user.role)) return;
    const notify = (title: string, message: string, tab: string) => {
      setToast({ title, message, tab });
      playChime();
      setTimeout(() => setToast(t => (t && t.title === title ? null : t)), 10000);
      try { navigator.vibrate?.([200, 100, 200]); } catch { /* ignore */ }
    };
    const money = (v: any) => '৳' + Math.round(Number(v) || 0).toLocaleString('en-IN');
    // আগে অনুমতি দেওয়া থাকলে এই ফোনকে চুপচাপ নোটিফিকেশনের তালিকায় রাখি (লগইন বদলালে ঠিক মানুষের নামে যায়)
    ensurePushSubscription(false);
    // ফোনের নোটিফিকেশনে চাপলে সাইট খোলা থাকলে ঠিক পাতায় যাই
    const onSwMsg = (e: MessageEvent) => {
      if (e.data?.type === 'open-tab') { try { const t = new URL(e.data.url, window.location.href).searchParams.get('tab'); if (t === 'team_chat') { localStorage.setItem('ifza_chat_view', 'team'); setActiveTab('chat'); window.dispatchEvent(new Event('ifza-open-team')); } else if (t) setActiveTab(t); } catch { /* ignore */ } }
    };
    navigator.serviceWorker?.addEventListener('message', onSwMsg);
    // 💬 নতুন চ্যাট মেসেজ বা অর্ডার (নিজের পাঠানো নয়) — চ্যাট পাতা খোলা থাকলে শুধু টুং, অন্য পাতায় থাকলে বার্তা + টুং
    const seen = new Set<number>();
    const seenTeam = new Set<number>();
    let lastId = -1;
    const onNewMsg = (m: any) => {
      const id = Number(m.id) || 0;
      if (id > lastId) lastId = id;
      if (seen.has(id)) return;
      seen.add(id);
      if (m.sender_id === user.id) return;
      if (activeTabRef.current === 'chat') { playChime(); try { navigator.vibrate?.(150); } catch { /* ignore */ } return; }
      if (m.kind === 'order') notify(`🧾 নতুন অর্ডার: ${m.sender_name || 'SR'}`, `${m.order_data?.shop_name || 'দোকান'} — মোট ${money(m.order_data?.total)} (${m.order_data?.company || ''})`, 'chat');
      else notify(`💬 ${m.sender_name || 'নতুন মেসেজ'}`, String(m.body || '').slice(0, 140), 'chat');
    };
    // রিয়েল টাইম কাজ না করলেও (পুরোনো ফোন, নেট কেটে যাওয়া) প্রতি ২০ সেকেন্ডে নতুন মেসেজ খুঁজে দেখে
    const pollMsgs = async () => {
      try {
        if (lastId < 0) {
          const { data } = await supabase.from('ifza_messages').select('id').order('id', { ascending: false }).limit(1);
          lastId = data && data[0] ? Number(data[0].id) : 0;
          return;
        }
        const { data } = await supabase.from('ifza_messages').select('id, sender_id, sender_name, kind, body, order_data').gt('id', lastId).order('id', { ascending: true }).limit(20);
        (data || []).forEach(onNewMsg);
      } catch { /* পরের বার আবার */ }
    };
    pollMsgs();
    const pollTimer = setInterval(pollMsgs, 20000);
    let ch = supabase.channel(`ifza-alerts-${user.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_messages' }, (p: any) => onNewMsg(p.new || {}))
      // 👥 দলের চ্যাটে নতুন মেসেজ (নিজের পাঠানো নয়)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'ifza_team_chat' }, (p: any) => {
        const m = p.new || {};
        if (!m.id || m.sender_id === user.id || seenTeam.has(Number(m.id))) return;
        seenTeam.add(Number(m.id));
        if (activeTabRef.current === 'chat') { playChime(); try { navigator.vibrate?.(150); } catch { /* ignore */ } return; }
        notify(`👥 দল: ${m.sender_name || 'নতুন মেসেজ'}`, String(m.body || '').slice(0, 140), 'chat');
      })
      // 🧾 নিজের পাঠানো অর্ডারের অবস্থা বদলালে (দেখেছে / মেমো হয়েছে / বাতিল)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'ifza_messages' }, (p: any) => {
        const m = p.new || {};
        if (m.kind !== 'order' || m.sender_id !== user.id || !m.order_status_at || activeTabRef.current === 'chat') return;
        if (Date.now() - new Date(m.order_status_at).getTime() > 60000) return;
        const word: Record<string, string> = { SEEN: '👀 অর্ডার দেখা হয়েছে', DONE: '✅ অর্ডারের মেমো হয়েছে', CANCELLED: '❌ অর্ডার বাতিল' };
        if (word[m.order_status]) notify(word[m.order_status], `${m.order_data?.shop_name || 'দোকান'} — মোট ${money(m.order_data?.total)}`, 'chat');
      });
    if (user.role === 'ADMIN') {
      ch = ch
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'collection_requests' }, (p: any) => {
          const r = p.new || {};
          notify('💰 নতুন কালেকশন জমা', `${r.submitted_by || 'স্টাফ'} ${money(r.amount)} জমা দিয়েছেন (${r.company || ''})। অনুমোদন করুন।`, 'collections');
        });
    }
    ch.subscribe();
    return () => { clearInterval(pollTimer); supabase.removeChannel(ch); navigator.serviceWorker?.removeEventListener('message', onSwMsg); };
  }, [user?.id, user?.role]);

  useEffect(() => {
    const boot = async () => {
      try {
        let isConnected = await checkSupabaseConnection();
        if (!isConnected) { await new Promise(r => setTimeout(r, 2500)); isConnected = await checkSupabaseConnection(); }
        // নেট না থাকলে "Connection Lost" না দেখিয়ে শেষবার দেখা তথ্য নিয়ে খোলে
        if (!isConnected && navigator.onLine) setDbError(true);

        // Only a real server session counts as logged in. An old login saved in the
        // browser without a session must log in once more.
        const saved = localStorage.getItem('ifza_user');
        const { data: { session } } = await supabase.auth.getSession();
        if (saved && session) {
          const parsed = JSON.parse(saved);
          const meta: any = session.user?.app_metadata || {};
          if (parsed?.id && String(meta.uid) === String(parsed.id)) {
            setUser(parsed);
          } else {
            localStorage.removeItem('ifza_user');
            await supabase.auth.signOut();
          }
        } else if (saved) {
          localStorage.removeItem('ifza_user');
        }

      } catch (e) {
        // লগইনের আগে ডাটাবেস কিছু পড়তে দেয় না (নিরাপত্তা) — তাই এখানে ভুল হলে "Connection Lost" নয়, লগইন পাতা দেখাই
        console.warn('boot', e);
      } finally {
        setTimeout(() => setInitialized(true), 1500);
      }
    };
    boot();
  }, []);

  // কোম্পানির তালিকা: লগইনের পরেই পড়া যায় (লগইন ছাড়া ডাটাবেস কিছু দেয় না)
  useEffect(() => {
    if (!user) return;
    db.getCompanies().then((cos) => {
      setCompanies(cos);
      const savedCo = localStorage.getItem('ifza_company');
      if (cos.length > 0 && (!savedCo || !cos.find(c => c.name === savedCo)) && !cos.find(c => c.name === user.company)) {
        setSelectedCompany(cos[0].name);
      }
    }).catch((e) => console.warn('companies', e));
  }, [user?.id]);

  // If the session ends (password changed by admin, expired), go back to the login screen.
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT' && localStorage.getItem('ifza_user')) {
        localStorage.removeItem('ifza_user');
        clearOfflineData().finally(() => window.location.reload());
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (user && initialized) {
      localStorage.setItem('ifza_active_tab', activeTab);
      localStorage.setItem('ifza_company', selectedCompany);
    }
  }, [activeTab, selectedCompany, user, initialized]);

  // 🛰️ Online Pulse (Heartbeat) - Updates last_seen every 1 minute (no location)
  useEffect(() => {
    if (!user || !initialized) return;

    const pulse = async () => {
      try {
        // If the admin changed this person's password or role, this device is logged out.
        const { data: myRole, error: roleErr } = await supabase.rpc('ifza_auth_role');
        if (!roleErr && !myRole) {
          await supabase.auth.signOut();
          localStorage.removeItem('ifza_user');
          await clearOfflineData();
          window.location.reload();
          return;
        }
        // Only marks this person online (staff location tracking was removed on 23 Dec 2026).
        await supabase.rpc('ifza_ping_location', {});
      } catch (e) {}
    };

    pulse(); // Initial pulse
    const interval = setInterval(pulse, 60000); // Pulse every 60s
    return () => clearInterval(interval);
  }, [user, initialized]);

  const handleLogin = (u: User) => {
    setUser(u);
    setShowLogin(false);
    setActiveTab(u.role === 'CUSTOMER' ? 'portal_dashboard' : 'dashboard');
    setSelectedCompany(u.company);
    localStorage.setItem('ifza_user', JSON.stringify(u));
  };

  const handleLogout = () => {
    if(confirm("আপনি কি নিশ্চিতভাবে লগ-আউট করতে চান?")) {
      supabase.auth.signOut().finally(async () => {
        await clearOfflineData();
        const inApp = localStorage.getItem('ifza_in_app');
        localStorage.clear();
        if (inApp) localStorage.setItem('ifza_in_app', inApp);
        window.location.reload();
      });
    }
  };

  if (!initialized) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-[#05070a] text-white overflow-hidden relative">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.1),transparent_70%)] animate-pulse"></div>
        <div className="text-center relative z-10">
           <div className="flex flex-col items-center mb-10">
              <IfzaLogo variant="dark" size="lg" />
              <div className="h-[1px] w-40 bg-gradient-to-r from-transparent via-cyan-400/20 to-transparent mt-8"></div>
           </div>
           <div className="ifza-loadbar mb-10"></div>
           <p className="font-black uppercase text-[10px] tracking-[1.2em] text-cyan-400/30 italic animate-pulse">Syncing Enterprise v4</p>
        </div>
      </div>
    );
  }

  if (dbError) {
    return (
      <div className="h-screen flex flex-col items-center justify-center bg-[#0a0f1d] text-white text-center">
        <h1 className="text-4xl font-black mb-4 uppercase italic">Connection Lost</h1>
        <p className="max-w-sm px-6 mb-6 text-[13px] font-bold text-slate-300 leading-relaxed">সার্ভারে পৌঁছানো যাচ্ছে না। ফোনের ইন্টারনেট চালু আছে কি না, আর ফোনের তারিখ ও সময় ঠিক আছে কি না দেখুন। পুরোনো ফোনে Google Chrome আপডেট করে নিন।</p>
        <button onClick={() => window.location.reload()} className="bg-cyan-600 px-12 py-5 rounded-2xl font-black">Reconnect 🔄</button>
      </div>
    );
  }

  if (!user) {
    return showLogin ? <Login onLogin={handleLogin} onBack={() => setShowLogin(false)} /> : <MarketingPage onEnterERP={() => setShowLogin(true)} />;
  }

  return (
    <div className="flex h-screen bg-[#f1f5f9] overflow-hidden">
      {/* 🔔 In-App Toast Notification Bubble (Pop-up inside app) */}
      {toast && (
        <div className="fixed top-6 right-6 left-6 md:left-auto md:w-[420px] z-[9000] bg-white border-2 border-cyan-600 p-8 rounded-[3rem] shadow-[0_30px_90px_rgba(37,99,235,0.3)] animate-reveal flex items-start gap-5 ring-[12px] ring-cyan-50">
           <div className="w-14 h-14 bg-cyan-600 rounded-2xl flex items-center justify-center text-white text-2xl shrink-0 shadow-lg animate-bounce">🔔</div>
           <div className="flex-1">
              <h4 className="font-black text-slate-900 uppercase italic text-sm tracking-tighter">{toast.title}</h4>
              <p className="text-[11px] font-bold text-slate-500 mt-2 leading-relaxed">{toast.message}</p>
              <div className="mt-4 flex gap-2">
                 <button onClick={() => { setActiveTab(toast.tab || (user.role === 'CUSTOMER' ? 'portal_ledger' : 'collections')); setToast(null); }} className="bg-slate-900 text-white px-4 py-2 rounded-xl text-[9px] font-black uppercase">দেখুন ➔</button>
                 <button onClick={() => setToast(null)} className="text-slate-400 font-bold text-[9px] uppercase px-4 py-2">পরে</button>
              </div>
           </div>
           <button onClick={() => setToast(null)} className="text-slate-300 hover:text-red-500 text-2xl font-black">×</button>
        </div>
      )}

      <Sidebar 
        activeTab={activeTab} 
        setActiveTab={setActiveTab} 
        onLogout={handleLogout} 
        user={user} 
        companies={companies}
        selectedCompany={selectedCompany} 
        onCompanyChange={setSelectedCompany} 
        isOpen={isSidebarOpen} 
        onClose={() => setIsSidebarOpen(false)} 
      />
      
      <main className="flex-1 flex flex-col md:ml-[320px] overflow-hidden relative">
        {!online && (
          <div className="no-print bg-amber-500 text-white text-[12px] font-black text-center px-4 py-2 shrink-0 z-50">
            📴 নেট নেই: শেষবার দেখা তথ্য দেখাচ্ছে। নতুন মেমো বা জমা নেট এলে করুন।
          </div>
        )}
        <header className="no-print h-20 bg-white border-b border-slate-200 flex justify-between items-center px-6 md:px-10 shrink-0 z-40 shadow-sm relative">
          <span className="ifza-header-line" aria-hidden="true"></span>
          <div className="flex items-center gap-4">
            <button onClick={() => setIsSidebarOpen(true)} className="md:hidden p-2.5 bg-slate-900 text-white rounded-xl shadow-lg">☰</button>
            <div>
              <h1 key={activeTab} className="ifza-title-in text-[15px] font-bold text-slate-900 leading-tight" style={{ fontFamily: "'Hind Siliguri', sans-serif" }}>{tabTitle(activeTab, user.role)}</h1>
              <p className="text-[8px] font-black text-cyan-600 uppercase tracking-[0.2em] mt-1.5 italic">• Node: {selectedCompany}</p>
            </div>
          </div>
          
          <div className="flex items-center gap-4">
            <div className="hidden md:flex items-center gap-2 bg-emerald-50 text-emerald-600 px-3.5 py-1.5 rounded-full border border-emerald-200/60 shadow-sm animate-pulse-glow">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping inline-block"></span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block -ml-4"></span>
              <span className="text-[9px] font-black uppercase tracking-widest italic ml-1">Live Sync Active</span>
            </div>
            <div className="text-right hidden sm:block">
              <p className="text-[10px] font-black text-slate-900 uppercase italic leading-none">{user.name}</p>
              <p className="text-[7px] font-bold text-slate-400 mt-1 uppercase tracking-widest">{user.role} ACCESS</p>
            </div>
            <div className="w-10 h-10 bg-cyan-600 rounded-xl flex items-center justify-center text-white font-black italic shadow-lg hover-smooth">
              {user.name.charAt(0)}
            </div>
          </div>
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 pb-28 md:p-8 custom-scroll bg-[#f8fafc]">
          <div key={activeTab} className="max-w-7xl mx-auto ifza-page">
            {activeTab === 'dashboard' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(String(user.role).toUpperCase()) && <TargetMini onOpen={() => setActiveTab('route_today')} />}
            {activeTab === 'dashboard' && user.role === 'ADMIN' && <MoneySummary compact onOpen={() => setActiveTab('money')} />}
            {activeTab === 'dashboard' && user.role === 'STAFF' && <Targets user={user} mine />}
            {activeTab === 'dashboard' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(user.role) && <PushSetup />}
            {activeTab === 'dashboard' && (user.role === 'ADMIN' || user.role === 'STAFF') && <SmartPanel company={selectedCompany} user={user} onGo={setActiveTab} />}
            {activeTab === 'dashboard' && <Dashboard company={selectedCompany} role={user.role} />}
            {/* মালিকের কথা (৩১ ডিসেম্বর): বাকির হিসাব আগে উপরে, আদায়ের লক্ষ্য আর রুটের বাক্স স্ক্রল করে নিচে */}
            {activeTab === 'dashboard' && user.role === 'ADMIN' && <div className="mt-6"><MonthPlan /></div>}
            {activeTab === 'dashboard' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(String(user.role).toUpperCase()) && <div className="mt-6"><CollectProgressCard /></div>}
            {activeTab === 'dashboard' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(String(user.role).toUpperCase()) && <RouteTodayCard user={user} onOpen={() => setActiveTab('route_today')} />}
            {activeTab === 'chat' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(user.role) && <SrChat user={user} onOpenMemo={(co) => { setSelectedCompany(co as Company); setActiveTab('sales'); }} />}
            {activeTab === 'targets' && user.role === 'ADMIN' && <Targets user={user} />}
            {activeTab === 'portal_dashboard' && <CustomerPortal type="DASHBOARD" user={user} />}
            {activeTab === 'portal_ledger' && <CustomerPortal type="LEDGER" user={user} />}
            {activeTab === 'portal_catalog' && <CustomerPortal type="CATALOG" user={user} />}
            {activeTab === 'sales' && <Sales company={selectedCompany} role={user.role} user={user} onGo={setActiveTab} />}
            {activeTab === 'collections' && <Collections company={selectedCompany} user={user} companies={companies} />}
            {activeTab === 'booking_khata' && (user.role === 'ADMIN' || user.role === 'STAFF') && (
              <iframe src="/booking.html" title="বুকিং খাতা" className="w-full rounded-2xl border border-slate-200 bg-white" style={{ height: 'calc(100vh - 150px)', minHeight: 600 }} />
            )}
            {activeTab === 'replacements' && <Replacements company={selectedCompany} role={user.role} user={user} />}
            {activeTab === 'advance_replace' && (user.role === 'ADMIN' || user.role === 'DELIVERY') && <AdvanceReplace company={selectedCompany} user={user} companies={companies} />}
            {activeTab === 'delivery_hub' && <DeliveryHub company={selectedCompany} user={user} companies={companies} />}
            {activeTab === 'inventory' && <Inventory company={selectedCompany} role={user.role} />}
            {activeTab === 'stock_audit' && user.role === 'ADMIN' && <StockAudit company={selectedCompany} />}
            {/* গুদাম গণনা পাতা মালিকের কথায় বন্ধ (২৮ ডিসে): তথ্য ডেটাবেসে রাখা আছে */}
            {activeTab === 'monthly_offers' && user.role === 'ADMIN' && <MonthlyOffers companies={companies} />}
            {activeTab === 'light_offers' && user.role === 'ADMIN' && <LightOffers userName={user.name} />}
            {activeTab === 'money' && user.role === 'ADMIN' && <MoneySummary onRecovery={() => setActiveTab('loss_recovery')} />}
            {activeTab === 'loss_recovery' && user.role === 'ADMIN' && <LossRecovery onGo={setActiveTab} />}
            {activeTab === 'due_extra' && user.role === 'ADMIN' && <DueExtra onGo={setActiveTab} />}
            {activeTab === 'salary' && user.role === 'ADMIN' && <SalaryPanel />}
            {activeTab === 'route_today' && ['ADMIN', 'STAFF', 'DELIVERY'].includes(String(user.role).toUpperCase()) && <RouteToday user={user} />}
            {activeTab === 'profit_loss' && user.role === 'ADMIN' && <ProfitLossReport onBack={() => setActiveTab('dashboard')} />}
            {activeTab === 'extra_gift' && user.role === 'ADMIN' && <ExtraGiftPage />}
            {activeTab === 'company_rebate' && user.role === 'ADMIN' && <CompanyRebate company={selectedCompany} />}
            {activeTab === 'customers' && <Customers company={selectedCompany} role={user.role} userName={user.name} />}
            {activeTab === 'ledger' && <CompanyLedger company={selectedCompany} role={user.role} />}
            {activeTab === 'reports' && <Reports company={selectedCompany} userRole={user.role} userName={user.name} />}
            {activeTab === 'team' && <Team />}
            {activeTab === 'db_explorer' && <DatabaseExplorer />}
            {activeTab === 'company_settings' && <CompanySettings onUpdate={() => db.getCompanies().then(setCompanies)} />}
          </div>
        </div>
      </main>
    </div>
  );
};

export default App;
