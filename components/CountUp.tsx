import React, { useEffect, useRef, useState } from 'react';

// 🔢 সংখ্যা গুনে গুনে বাড়ে (শুধু দেখানোর জন্য) — শেষে সবসময় আসল সংখ্যাটাই দেখায়
// "কম নড়াচড়া" চালু থাকলে সরাসরি আসল সংখ্যা

interface CountUpProps {
  value: number | string;
  format: (n: number) => string;
  duration?: number;
}

const reduceMotion = () =>
  typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const CountUp: React.FC<CountUpProps> = ({ value, format, duration = 1100 }) => {
  const target = typeof value === 'number' ? value : parseFloat(String(value)) || 0;
  const [shown, setShown] = useState<number>(reduceMotion() ? target : 0);
  const fromRef = useRef<number>(shown);

  useEffect(() => {
    if (!isFinite(target) || reduceMotion()) { setShown(target); fromRef.current = target; return; }
    const from = fromRef.current;
    if (from === target) { setShown(target); return; }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = t >= 1 ? target : from + (target - from) * eased;
      fromRef.current = cur;
      setShown(t >= 1 ? target : Math.round(cur));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return <span className={shown === target ? 'ifza-count-done' : undefined}>{format(shown)}</span>;
};

export default CountUp;
