// 🔔 নরম "টুং" শব্দ — কোনো অডিও ফাইল লাগে না, ব্রাউজার নিজেই বানায় (পুরোনো ফোনেও হালকা)।
// ব্রাউজারের নিয়মে পাতায় অন্তত একবার ছোঁয়া/চাপ না দিলে শব্দ বাজানো যায় না, তাই প্রথম ছোঁয়াতেই চালু করে রাখি।

let ctx: AudioContext | null = null;
let lastPlayed = 0;

const getCtx = (): AudioContext | null => {
  try {
    if (!ctx) {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    return ctx;
  } catch { return null; }
};

const unlock = () => {
  const c = getCtx();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
};
if (typeof window !== 'undefined') {
  ['pointerdown', 'touchstart', 'keydown'].forEach(ev => window.addEventListener(ev, unlock, { passive: true }));
}

const note = (c: AudioContext, freq: number, start: number, dur: number, vol: number) => {
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(vol, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(start + dur + 0.05);
};

/** দুই সুরের নরম টুং-টাং। একসাথে অনেক নোটিফিকেশন এলে এক সেকেন্ডে একবারই বাজে। */
export const playChime = () => {
  const now = Date.now();
  if (now - lastPlayed < 1000) return;
  lastPlayed = now;
  try {
    if (localStorage.getItem('ifza_sound') === 'off') return;
  } catch { /* ignore */ }
  const c = getCtx();
  if (!c) return;
  if (c.state === 'suspended') c.resume().catch(() => {});
  const t = c.currentTime + 0.02;
  note(c, 880, t, 0.35, 0.18);        // টুং
  note(c, 1318.5, t + 0.12, 0.5, 0.14); // টাং (একটু উঁচু সুর)
};

export const isSoundOn = () => { try { return localStorage.getItem('ifza_sound') !== 'off'; } catch { return true; } };
export const setSoundOn = (on: boolean) => { try { localStorage.setItem('ifza_sound', on ? 'on' : 'off'); } catch { /* ignore */ } };
