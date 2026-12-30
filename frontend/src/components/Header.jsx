import React from 'react';
import {
  Wifi,
  WifiOff,
  ShieldCheck,
  FileText,
  Briefcase,
  Settings,
  ClipboardCheck,
  LogOut,
  User,
} from 'lucide-react';
import { TEXT } from '../i18n';

export default function Header({
  lang,
  setLang,
  activeTab,
  setActiveTab,
  isOnline,
  pendingSyncCount,
  systemState,
  userSession,
  onLogout,
}) {
  const t = TEXT[lang];
  const effectiveOnline = isOnline;

  const navItems = [
    { id: 'citizen', label: t.tabs.citizen, icon: FileText },
    { id: 'officer', label: t.tabs.officer, icon: Briefcase },
    { id: 'admin', label: t.tabs.admin, icon: Settings },
    { id: 'audit', label: t.tabs.audit, icon: ClipboardCheck },
  ];

  return (
    <header className="w-full border-b border-gov-border bg-white">
      {/* 3px Muted Saffron Accent Bar (GIGW 3.0) */}
      <div className="h-[3px] w-full bg-[#D96B27]" />

      {/* Top Utility Strip */}
      <div className="bg-[#071E42] text-white text-xs">
        <div className="max-w-7xl mx-auto px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium tracking-wide">{t.govStrip}</span>

          <div className="flex flex-wrap items-center gap-3">
            {/* Passive Network Connectivity Status Badge */}
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-xs font-medium ${
                effectiveOnline
                  ? 'bg-[#1E6B3A] border-emerald-400/40 text-white'
                  : 'bg-[#D96B27] border-amber-300 text-white'
              }`}
            >
              {effectiveOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span>{effectiveOnline ? t.onlineBadge : t.offlineBadge}</span>
              {pendingSyncCount > 0 && (
                <span className="ml-1 px-1.5 py-0.2 bg-white text-[#0B2C5F] rounded font-bold">
                  {pendingSyncCount} {t.queued}
                </span>
              )}
            </span>

            {/* Trilingual Toggle (English / मराठी / हिंदी) */}
            <div className="inline-flex items-center border border-white/25 rounded overflow-hidden">
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2 py-0.5 ${lang === 'en' ? 'bg-white text-[#0B2C5F] font-bold' : 'hover:bg-white/10'}`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('mr')}
                className={`px-2 py-0.5 border-l border-white/25 ${lang === 'mr' ? 'bg-white text-[#0B2C5F] font-bold' : 'hover:bg-white/10'}`}
              >
                मराठी
              </button>
              <button
                type="button"
                onClick={() => setLang('hi')}
                className={`px-2 py-0.5 border-l border-white/25 ${lang === 'hi' ? 'bg-white text-[#0B2C5F] font-bold' : 'hover:bg-white/10'}`}
              >
                हिंदी
              </button>
            </div>

            {userSession && (
              <div className="inline-flex items-center gap-2 pl-2 border-l border-white/25">
                <span className="inline-flex items-center gap-1 text-slate-200">
                  <User className="w-3.5 h-3.5 text-amber-300" />
                  <span className="font-mono font-semibold">
                    {userSession.masked_identifier || userSession.name}
                  </span>
                  <span className="text-[11px] text-slate-300">
                    (
                    {userSession.role === 'citizen'
                      ? t.roleCitizen
                      : userSession.role === 'admin'
                      ? t.roleAdmin
                      : t.roleOfficer}
                    )
                  </span>
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-[#D96B27] border border-white/25 text-white font-semibold transition-colors"
                >
                  <LogOut className="w-3 h-3" />
                  <span>{t.logout}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Primary Official Navy Header */}
      <div className="bg-[#0B2C5F] text-white">
        <div className="max-w-7xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {/* State Administrative Emblem Placeholder */}
            <div className="w-11 h-11 rounded border border-white/30 bg-white/10 flex items-center justify-center shrink-0">
              <svg viewBox="0 0 36 36" className="w-7 h-7 text-amber-300" fill="none" stroke="currentColor" strokeWidth="1.6">
                <circle cx="18" cy="18" r="14" />
                <circle cx="18" cy="18" r="4" />
                <path d="M18 4v6M18 26v6M4 18h6M26 18h6M8.1 8.1l4.2 4.2M23.7 23.7l4.2 4.2M27.9 8.1l-4.2 4.2M12.3 23.7l-4.2 4.2" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold tracking-tight">{t.portalTitle}</h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold bg-[#1E6B3A] border border-emerald-400/40 rounded">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {t.activePolicy}: {systemState?.active_policy_version || 'V1'}
                </span>
              </div>
              <p className="text-xs text-slate-200 mt-0.5">{t.portalSubtitle}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Clean 4-Tab Role Navigation */}
      <nav className="bg-white border-t border-gov-border">
        <div className="max-w-7xl mx-auto px-4 flex flex-wrap gap-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold border-b-2 transition-colors ${
                  active
                    ? 'border-[#0B2C5F] text-[#0B2C5F] bg-[#F4F6F9]'
                    : 'border-transparent text-[#4A5568] hover:text-[#0B2C5F] hover:bg-slate-50'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </header>
  );
}
