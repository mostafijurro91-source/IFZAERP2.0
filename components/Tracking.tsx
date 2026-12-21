
import React, { useState, useEffect, useRef } from 'react';
import { supabase, mapToDbCompany } from '../lib/supabase';
import { formatCurrency, Company } from '../types';

declare var L: any;

const Tracking: React.FC = () => {
  const [staff, setStaff] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeFilter, setActiveFilter] = useState<string>('ALL');
  const [connStatus, setConnStatus] = useState<'CONNECTED' | 'RECONNECTING' | 'OFFLINE'>('CONNECTED');

  // Day route (চলার পথ) for one person, from saved location history
  const dhakaToday = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
  const [routeUser, setRouteUser] = useState<string>('');
  const [routeDate, setRouteDate] = useState<string>(dhakaToday());
  const [routePoints, setRoutePoints] = useState<any[]>([]);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeMsg, setRouteMsg] = useState('');
  const routeLayerRef = useRef<any>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const staffLayerRef = useRef<any>(null);
  const shopLayerRef = useRef<any>(null);

  useEffect(() => {
    fetchLiveLogistics();

    const staffChannel = supabase.channel('staff-location-sync')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users' }, (payload) => {
        setStaff(prev => prev.map(s => s.id === payload.new.id ? { ...s, ...payload.new } : s));
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') setConnStatus('CONNECTED');
        else if (status === 'TIMED_OUT') setConnStatus('RECONNECTING');
      });

    return () => {
      supabase.removeChannel(staffChannel);
    };
  }, []);

  useEffect(() => {
    if (typeof L === 'undefined') return;

    if (!mapInstanceRef.current && mapContainerRef.current) {
      mapInstanceRef.current = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: false
      }).setView([23.8103, 90.4125], 11);

      L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png').addTo(mapInstanceRef.current);

      staffLayerRef.current = L.layerGroup().addTo(mapInstanceRef.current);
      shopLayerRef.current = L.layerGroup().addTo(mapInstanceRef.current);
      routeLayerRef.current = L.layerGroup().addTo(mapInstanceRef.current);
    }

    if (mapInstanceRef.current) {
      updateMapUI();
    }
  }, [staff, tasks, activeFilter]);

  const fetchLiveLogistics = async () => {
    try {
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const [staffRes, tasksRes] = await Promise.all([
        supabase.from('users').select('id, name, role, company, last_lat, last_lng, last_seen').in('role', ['DELIVERY', 'STAFF', 'ADMIN']),
        supabase.from('delivery_tasks').select('*, customers(id, name, phone, address, lat, lng)').gte('created_at', today.toISOString())
      ]);

      setStaff(staffRes.data || []);
      setTasks(tasksRes.data || []);
    } catch (err) {
      console.error("Tracking error:", err);
    } finally {
      setLoading(false);
    }
  };

  const distanceKm = (pts: any[]) => {
    let m = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const R = 6371e3, toR = Math.PI / 180;
      const dφ = (b.lat - a.lat) * toR, dλ = (b.lng - a.lng) * toR;
      const h = Math.sin(dφ / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dλ / 2) ** 2;
      m += 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }
    return m / 1000;
  };

  const loadRoute = async () => {
    if (!routeUser || !routeDate) { setRouteMsg('স্টাফ আর তারিখ বেছে নিন'); return; }
    setRouteLoading(true); setRouteMsg('');
    try {
      const { data, error } = await supabase
        .from('user_location_history')
        .select('lat, lng, recorded_at')
        .eq('user_id', routeUser)
        .gte('recorded_at', `${routeDate}T00:00:00+06:00`)
        .lte('recorded_at', `${routeDate}T23:59:59.999+06:00`)
        .order('recorded_at', { ascending: true })
        .limit(5000);
      if (error) throw error;
      const pts = (data || [])
        .map((p: any) => ({ lat: Number(p.lat), lng: Number(p.lng), at: p.recorded_at }))
        .filter((p: any) => p.lat && p.lng);
      setRoutePoints(pts);
      if (pts.length === 0) setRouteMsg('এই দিনে কোনো লোকেশন পাওয়া যায়নি');
    } catch (e: any) {
      setRouteMsg('লোড করা যায়নি: ' + (e?.message || ''));
    } finally { setRouteLoading(false); }
  };

  useEffect(() => {
    if (typeof L === 'undefined' || !routeLayerRef.current) return;
    routeLayerRef.current.clearLayers();
    if (routePoints.length === 0) return;
    const latlngs = routePoints.map(p => [p.lat, p.lng]);
    L.polyline(latlngs, { color: '#38bdf8', weight: 4, opacity: 0.85 }).addTo(routeLayerRef.current);
    const fmt = (t: string) => new Date(t).toLocaleTimeString('bn-BD', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dhaka' });
    const first = routePoints[0], last = routePoints[routePoints.length - 1];
    L.circleMarker([first.lat, first.lng], { radius: 9, color: '#10b981', fillOpacity: 1 }).bindPopup(`শুরু: ${fmt(first.at)}`).addTo(routeLayerRef.current);
    L.circleMarker([last.lat, last.lng], { radius: 9, color: '#f43f5e', fillOpacity: 1 }).bindPopup(`শেষ: ${fmt(last.at)}`).addTo(routeLayerRef.current);
    if (mapInstanceRef.current) mapInstanceRef.current.fitBounds(L.latLngBounds(latlngs), { padding: [60, 60], maxZoom: 16 });
  }, [routePoints]);

  const updateMapUI = () => {
    if (!staffLayerRef.current || !shopLayerRef.current || typeof L === 'undefined') return;

    staffLayerRef.current.clearLayers();
    shopLayerRef.current.clearLayers();

    const bounds = L.latLngBounds();
    let hasValidLocation = false;

    staff.forEach(s => {
      // Normalize comparison
      const dbCo = mapToDbCompany(s.company);
      if (activeFilter !== 'ALL' && dbCo !== activeFilter) return;

      if (s.last_lat && s.last_lng) {
        const lastSeen = s.last_seen ? new Date(s.last_seen).getTime() : 0;
        const diffMinutes = (Date.now() - lastSeen) / 60000;
        const isLive = diffMinutes < 2;

        const color = dbCo === 'Transtec' ? '#fbbf24' : dbCo === 'SQ Light' ? '#06b6d4' : '#f43f5e';

        const staffIcon = L.divIcon({
          className: 'custom-fleet-icon',
          html: `
            <div class="relative transition-all duration-1000 ${!isLive ? 'opacity-40 grayscale' : ''}">
              ${isLive ? `<div class="absolute -inset-2 bg-white/20 rounded-full animate-ping"></div>` : ''}
              <div style="background-color: ${color};" class="w-10 h-10 rounded-2xl shadow-[0_0_20px_rgba(0,0,0,0.5)] flex items-center justify-center border-2 border-white/50">
                <span class="text-white font-black text-xs italic">${s.name?.charAt(0) || '?'}</span>
              </div>
            </div>
          `,
          iconSize: [40, 40],
          iconAnchor: [20, 20]
        });

        const marker = L.marker([s.last_lat, s.last_lng], { icon: staffIcon }).addTo(staffLayerRef.current);
        marker.bindPopup(`<div class="font-black text-xs uppercase italic">${s.name}</div><div class="text-[9px] text-blue-500">${isLive ? '🟢 LIVE NOW' : `Last seen ${Math.floor(diffMinutes)}m ago`}</div>`);
        bounds.extend([s.last_lat, s.last_lng]);
        hasValidLocation = true;
      }
    });

    if (hasValidLocation && mapInstanceRef.current && routePoints.length === 0) {
      mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 16 });
    }
  };

  return (
    <div className="relative w-full h-[75vh] md:h-[85vh] rounded-[4rem] overflow-hidden border-[8px] border-white shadow-2xl bg-slate-950 animate-reveal">
      {loading && <div className="absolute inset-0 bg-slate-900 z-[1001] flex items-center justify-center text-white font-black uppercase tracking-[0.5em] animate-pulse">Establishing Satellite Link...</div>}
      <div ref={mapContainerRef} className="w-full h-full z-0"></div>

      {/* Top Left Control Panel */}
      <div className="absolute top-8 left-8 z-[1000] w-full max-w-sm pointer-events-none">
        <div className="bg-slate-900/80 backdrop-blur-3xl p-8 rounded-[3.5rem] border border-white/10 shadow-2xl space-y-6 pointer-events-auto">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 bg-blue-600 rounded-2xl flex items-center justify-center text-2xl animate-pulse">🛰️</div>
              <div>
                <h3 className="text-white font-black uppercase italic tracking-tighter leading-none">Fleet Monitor</h3>
                <p className="text-[8px] text-blue-400 font-black uppercase mt-2 tracking-[0.3em]">Real-time Satellite Link</p>
              </div>
            </div>
            <div className={`w-2.5 h-2.5 rounded-full ${connStatus === 'CONNECTED' ? 'bg-emerald-500 shadow-[0_0_10px_#10b981]' : 'bg-red-500'}`}></div>
          </div>
          <div className="space-y-2 p-4 bg-black/40 rounded-2xl">
            <p className="text-[10px] text-sky-300 font-black">🧭 চলার পথ দেখুন</p>
            <select value={routeUser} onChange={e => setRouteUser(e.target.value)} className="w-full p-2.5 rounded-xl bg-slate-800 text-white text-[11px] font-bold outline-none">
              <option value="">স্টাফ বেছে নিন</option>
              {staff.map(s => <option key={s.id} value={s.id}>{s.name} ({s.role})</option>)}
            </select>
            <div className="flex gap-2">
              <input type="date" value={routeDate} max={dhakaToday()} onChange={e => setRouteDate(e.target.value)} className="flex-1 p-2.5 rounded-xl bg-slate-800 text-white text-[11px] font-bold outline-none" />
              <button onClick={loadRoute} disabled={routeLoading} className="px-4 rounded-xl bg-sky-500 text-white text-[11px] font-black disabled:opacity-50">{routeLoading ? '...' : 'দেখুন'}</button>
            </div>
            {routePoints.length > 0 && (
              <div className="flex items-center justify-between text-[10px] text-white font-bold">
                <span>{routePoints.length} টি জায়গা · প্রায় {distanceKm(routePoints).toFixed(1)} কিমি</span>
                <button onClick={() => { setRoutePoints([]); setRouteMsg(''); }} className="text-rose-400 font-black">মুছুন</button>
              </div>
            )}
            {routeMsg && <p className="text-[10px] text-amber-300 font-bold">{routeMsg}</p>}
          </div>
          <div className="flex gap-2 p-1.5 bg-black/40 rounded-2xl">
            {['ALL', 'Transtec', 'SQ Light', 'SQ Cables'].map(co => (
              <button key={co} onClick={() => setActiveFilter(co)} className={`flex-1 py-3 rounded-xl text-[8px] font-black uppercase tracking-tighter transition-all ${activeFilter === co ? 'bg-white text-slate-900' : 'text-slate-500'}`}>{co}</button>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Right Staff List Panel */}
      <div className="absolute bottom-8 right-8 z-[1000] w-[300px] pointer-events-none hidden md:block">
        <div className="bg-slate-900/80 backdrop-blur-3xl p-6 rounded-[2.5rem] border border-white/10 shadow-2xl pointer-events-auto max-h-[300px] overflow-y-auto custom-scroll">
          <h4 className="text-[9px] text-slate-400 font-black uppercase tracking-widest italic mb-4">Active Team Nodes</h4>
          <div className="space-y-3">
            {staff.filter(s => activeFilter === 'ALL' || mapToDbCompany(s.company) === activeFilter).map(s => {
              const lastSeen = s.last_seen ? new Date(s.last_seen).getTime() : 0;
              const diffMinutes = lastSeen > 0 ? (Date.now() - lastSeen) / 60000 : Infinity;
              const isLive = diffMinutes < 2;
              const hasLoc = s.last_lat && s.last_lng;

              return (
                <div key={s.id} className="flex justify-between items-center bg-white/5 p-3 rounded-2xl hover:bg-white/10 transition-colors cursor-pointer" onClick={() => {
                  if (hasLoc && mapInstanceRef.current) {
                    mapInstanceRef.current.setView([s.last_lat, s.last_lng], 16);
                  }
                }}>
                  <div className="truncate pr-2">
                    <p className="text-white font-black uppercase italic text-[11px] truncate">{s.name}</p>
                    <p className="text-[7px] text-slate-400 font-black uppercase">{s.role}</p>
                  </div>
                  <div className="text-right shrink-0">
                    {!hasLoc ? (
                      <span className="text-[8px] text-rose-500 font-black uppercase italic bg-rose-500/10 px-2 py-1 rounded-md">No Signal</span>
                    ) : isLive ? (
                      <span className="text-[8px] text-emerald-400 font-black uppercase italic bg-emerald-400/10 px-2 py-1 rounded-md flex items-center gap-1"><span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse"></span> Live</span>
                    ) : (
                      <span className="text-[8px] text-slate-400 font-black uppercase italic bg-slate-800 px-2 py-1 rounded-md">{Math.floor(diffMinutes)}m ago</span>
                    )}
                  </div>
                </div>
              );
            })}
            {staff.length === 0 && <p className="text-[10px] text-slate-500 italic text-center py-4">No team nodes found</p>}
          </div>
        </div>
      </div>
      <style>{`.custom-fleet-icon { background: none !important; border: none !important; margin: 0 !important; } .leaflet-popup-content-wrapper { background: #0f172a; color: white; border-radius: 1rem; border: 1px solid rgba(255,255,255,0.1); } .leaflet-popup-tip { background: #0f172a; }`}</style>
    </div>
  );
};

export default Tracking;
