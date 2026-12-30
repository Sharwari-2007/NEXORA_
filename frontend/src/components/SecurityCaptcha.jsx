import React from 'react';
import { RefreshCw, Volume2 } from 'lucide-react';

export function generateCaptchaCode(length = 6) {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export default function SecurityCaptcha({
  code,
  onRefresh,
  value,
  onChange,
  label = 'Security code *',
  placeholder = 'Enter security code',
  error,
}) {
  const handleSpeak = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const spaced = code.split('').join(' ');
      const utter = new SpeechSynthesisUtterance(spaced);
      utter.lang = 'en-IN';
      utter.rate = 0.8;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis errors
    }
  };

  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-semibold text-[#4A5568]">{label}</label>
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="select-none px-4 py-1.5 rounded-sm border border-slate-400 font-mono text-base font-bold tracking-[0.28em] text-[#0B2C5F]"
          style={{
            background:
              'repeating-linear-gradient(45deg, #F1F5F9, #F1F5F9 6px, #E2E8F0 6px, #E2E8F0 12px)',
            textDecoration: 'line-through',
            textDecorationColor: 'rgba(11,44,95,0.28)',
          }}
          aria-label="Security code image"
        >
          {code}
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="p-2 rounded-sm border border-slate-300 bg-white text-[#0B2C5F] hover:bg-slate-100"
          title="Refresh security code"
          aria-label="Refresh security code"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleSpeak}
          className="p-2 rounded-sm border border-slate-300 bg-white text-[#0B2C5F] hover:bg-slate-100"
          title="Listen to security code"
          aria-label="Listen to security code"
        >
          <Volume2 className="w-3.5 h-3.5" />
        </button>
      </div>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value.toUpperCase())}
        placeholder={placeholder}
        maxLength={6}
        className="w-full border border-slate-300 rounded-sm px-3 py-2 text-sm bg-white font-mono tracking-wider uppercase focus:outline-none focus:border-[#0B2C5F]"
      />
      {error && <p className="text-[11px] text-red-700 font-medium">{error}</p>}
    </div>
  );
}
