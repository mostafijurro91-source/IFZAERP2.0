// 💧 বোতামে চাপ দিলে আঙুলের জায়গায় একটা নরম নীল ঢেউ ছড়িয়ে মিলিয়ে যায়
// বোতামের নিজের সাজ বা কাজে হাত দেয় না — পর্দার ওপর আলাদা একটা ছোট গোল আঁকে মাত্র
export function installTapGlow() {
  if (typeof window === 'undefined' || (window as any).__ifzaTapGlow) return;
  (window as any).__ifzaTapGlow = true;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  document.addEventListener('pointerdown', (e: PointerEvent) => {
    if (reduce && reduce.matches) return;
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    const el = target && target.closest ? target.closest('button, a, [role="button"], .ifza-tap') as HTMLElement | null : null;
    if (!el || (el as HTMLButtonElement).disabled) return;
    const dot = document.createElement('span');
    dot.className = 'ifza-tap-glow';
    dot.style.left = e.clientX + 'px';
    dot.style.top = e.clientY + 'px';
    document.body.appendChild(dot);
    const remove = () => dot.remove();
    dot.addEventListener('animationend', remove);
    setTimeout(remove, 900);
  }, { passive: true });
}
