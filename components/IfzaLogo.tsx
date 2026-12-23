import React from 'react';

// ✨ ইফজার নতুন লোগো: ঘুরন্ত ফ্যানের পাখার প্রতীক + আলোর রিং + ঝলমলে "ইফজা" লেখা
// শুধু SVG আর CSS (index.css-এ ifza-logo অংশ) — সস্তা ফোনেও হালকা চলে।
// variant: light = সাদা পটভূমি (পাশের মেনু), dark = কালো পটভূমি (শুরুর পর্দা)

interface IfzaLogoProps {
  variant?: 'light' | 'dark';
  size?: 'sm' | 'lg';
  tagline?: string;
}

const IfzaLogo: React.FC<IfzaLogoProps> = ({ variant = 'light', size = 'sm', tagline }) => {
  const uid = variant + size; // একই পাতায় দুটো লোগো থাকলেও গ্রেডিয়েন্টের নাম আলাদা থাকে
  return (
    <div className={`ifza-logo ifza-logo--${variant} ifza-logo--${size}`} aria-label="ইফজা">
      <svg className="ifza-logo__mark" viewBox="0 0 64 64" aria-hidden="true">
        <defs>
          <linearGradient id={`ifzaRing-${uid}`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38bdf8" />
            <stop offset="55%" stopColor="#2563eb" />
            <stop offset="100%" stopColor="#6366f1" />
          </linearGradient>
          <radialGradient id={`ifzaDisk-${uid}`} cx="35%" cy="30%" r="75%">
            <stop offset="0%" stopColor="#3b82f6" />
            <stop offset="60%" stopColor="#1d4ed8" />
            <stop offset="100%" stopColor="#1e3a8a" />
          </radialGradient>
          <linearGradient id={`ifzaBlade-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#bae6fd" />
          </linearGradient>
        </defs>

        {/* হালকা আভা */}
        <circle className="ifza-logo__halo" cx="32" cy="32" r="30" fill={`url(#ifzaRing-${uid})`} />
        {/* ভেতরের নীল গোল */}
        <circle cx="32" cy="32" r="24" fill={`url(#ifzaDisk-${uid})`} />
        {/* বাইরের রিং: শুরুতে একবার আঁকা হয় */}
        <circle className="ifza-logo__ring" cx="32" cy="32" r="28" fill="none"
          stroke={`url(#ifzaRing-${uid})`} strokeWidth="3" strokeLinecap="round" pathLength={100} />
        {/* রিংয়ের ওপর ঘুরতে থাকা আলো */}
        <g className="ifza-logo__orbit">
          <circle cx="32" cy="4" r="3.2" fill="#e0f2fe" />
          <circle cx="32" cy="4" r="1.6" fill="#ffffff" />
        </g>
        {/* ফ্যানের তিনটা পাখা — ধীরে ঘোরে */}
        <g className="ifza-logo__fan">
          {[0, 120, 240].map(a => (
            <path key={a} transform={`rotate(${a} 32 32)`} fill={`url(#ifzaBlade-${uid})`}
              d="M32 32 C29.5 26 29 18.5 33.5 13.2 C36.6 11.4 39.4 13.6 38.6 17.4 C37.6 22.6 35 27.6 32 32 Z" />
          ))}
        </g>
        {/* মাঝের হাব */}
        <circle cx="32" cy="32" r="4.6" fill="#ffffff" />
        <circle className="ifza-logo__hub" cx="32" cy="32" r="2.2" fill="#38bdf8" />
      </svg>

      <div className="ifza-logo__text">
        <span className="ifza-logo__word">ইফজা</span>
        {tagline && <span className="ifza-logo__tag">{tagline}</span>}
      </div>
    </div>
  );
};

export default IfzaLogo;
