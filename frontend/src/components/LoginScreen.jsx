import React, { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  RefreshCw,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from '../api';
import { TEXT } from '../i18n';

const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
const DUMMY_PHONES = new Set([
  '0000000000',
  '1111111111',
  '2222222222',
  '3333333333',
  '4444444444',
  '5555555555',
  '6666666666',
  '7777777777',
  '8888888888',
  '9999999999',
  '1234567890',
  '9876543210',
]);
const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'throwaway.email',
  'yopmail.com',
  'fakeinbox.com',
]);

function normalizeMobile(raw) {
  let digits = (raw || '').replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  return digits;
}

function validateIdentifier(raw, l) {
  const val = (raw || '').trim();
  if (!val) return { valid: false, normalized: '', channel: 'sms', error: '' };
  if (val.includes('@')) {
    const email = val.toLowerCase();
    const domain = email.split('@')[1] || '';
    if (!EMAIL_RE.test(email) || DISPOSABLE_DOMAINS.has(domain)) {
      return { valid: false, normalized: email, channel: 'email', error: l.invalidEmail };
    }
    return { valid: true, normalized: email, channel: 'email', error: '' };
  }
  const digits = normalizeMobile(val);
  if (!INDIAN_MOBILE_RE.test(digits) || DUMMY_PHONES.has(digits) || new Set(digits).size === 1) {
    return { valid: false, normalized: digits, channel: 'sms', error: l.invalidIdentifier };
  }
  return { valid: true, normalized: digits, channel: 'sms', error: '' };
}

function formatMMSS(totalSec) {
  const s = Math.max(0, totalSec);
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

export default function LoginScreen({ lang, setLang, onLogin }) {
  const t = TEXT[lang];
  const l = t.login;

  const [role, setRole] = useState('citizen');
  const [identifier, setIdentifier] = useState('');
  const [step, setStep] = useState(1);

  const [otpDigits, setOtpDigits] = useState(['', '', '', '', '', '']);
  const [maskedDest, setMaskedDest] = useState('');
  const [gatewayOtp, setGatewayOtp] = useState(null);
  const [deliveryMode, setDeliveryMode] = useState(null);

  const [expirySec, setExpirySec] = useState(0);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(null);
  const [serverError, setServerError] = useState('');

  const inputRefs = useRef([]);
  const validation = validateIdentifier(identifier, l);

  useEffect(() => {
    if (step !== 2) return;
    const timer = setInterval(() => {
      setExpirySec((prev) => (prev > 0 ? prev - 1 : 0));
      setCooldownSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step]);

  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    if (!validation.valid || busy) return;
    setBusy(true);
    setServerError('');
    try {
      const res = await api.sendOtp({
        identifier: validation.normalized,
        channel: validation.channel,
        role,
      });
      setMaskedDest(res.masked_destination || '');
      setDeliveryMode(res.delivery_mode || null);
      setGatewayOtp(res.gateway_otp_notice || null);
      setExpirySec(res.expires_in_seconds || 300);
      setCooldownSec(30);
      setOtpDigits(['', '', '', '', '', '']);
      setStep(2);
      setTimeout(() => inputRefs.current[0]?.focus(), 50);
    } catch (err) {
      setServerError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleInstantLogin = async (targetRole) => {
    setDemoBusy(targetRole);
    setServerError('');
    try {
      const res = await api.demoLogin(targetRole);
      onLogin({
        token: res.token,
        identifier: res.user.identifier,
        masked_identifier: res.user.masked_identifier,
        role: res.user.role,
        channel: res.user.channel,
      });
    } catch (err) {
      setServerError(err.message);
    } finally {
      setDemoBusy(null);
    }
  };

  const handleDigitChange = (idx, val) => {
    const clean = val.replace(/\D/g, '');
    if (!clean) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[idx] = '';
        return next;
      });
      return;
    }
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      setOtpDigits((prev) => {
        const next = [...prev];
        chars.forEach((ch, offset) => {
          if (idx + offset < 6) next[idx + offset] = ch;
        });
        return next;
      });
      inputRefs.current[Math.min(idx + chars.length, 5)]?.focus();
      return;
    }
    setOtpDigits((prev) => {
      const next = [...prev];
      next[idx] = clean;
      return next;
    });
    if (idx < 5) inputRefs.current[idx + 1]?.focus();
  };

  const handleKeyDown = (idx, e) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      inputRefs.current[idx - 1]?.focus();
    }
  };

  const handlePaste = (e) => {
    const pasted = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (pasted.length === 6) {
      e.preventDefault();
      setOtpDigits(pasted.split(''));
      inputRefs.current[5]?.focus();
    }
  };

  const fullOtp = otpDigits.join('');

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (fullOtp.length !== 6 || busy) return;
    setBusy(true);
    setServerError('');
    try {
      const res = await api.verifyOtp({
        identifier: validation.normalized,
        channel: validation.channel,
        otp: fullOtp,
      });
      onLogin({
        token: res.token,
        identifier: res.user.identifier,
        masked_identifier: res.user.masked_identifier,
        role: res.user.role,
        channel: res.user.channel,
      });
    } catch (err) {
      setServerError(err.message);
      setOtpDigits(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    } finally {
      setBusy(false);
    }
  };

  const handleChangeIdentifier = () => {
    setStep(1);
    setServerError('');
    setGatewayOtp(null);
    setDeliveryMode(null);
    setOtpDigits(['', '', '', '', '', '']);
  };

  const roleOptions = [
    { id: 'citizen', label: l.citizenRole, icon: User },
    { id: 'officer', label: l.officerRole, icon: Briefcase },
    { id: 'admin', label: l.adminRole, icon: Shield },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#1A202C]">
      <div className="h-[3px] w-full bg-[#D96B27]" />

      {/* Top Utility Strip */}
      <div className="bg-[#071E42] text-white text-xs">
        <div className="max-w-7xl mx-auto px-4 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium tracking-wide">{t.govStrip}</span>
          <div className="inline-flex items-center border border-white/25 rounded overflow-hidden">
            {['en', 'mr', 'hi'].map((code, i) => (
              <button
                key={code}
                type="button"
                onClick={() => setLang(code)}
                className={`px-2 py-0.5 ${i > 0 ? 'border-l border-white/25' : ''} ${
                  lang === code ? 'bg-white text-[#0B2C5F] font-bold' : 'hover:bg-white/10'
                }`}
              >
                {code === 'en' ? 'English' : code === 'mr' ? 'मराठी' : 'हिंदी'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Navy Header */}
      <div className="bg-[#0B2C5F] text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded border border-white/30 bg-white/10 flex items-center justify-center shrink-0">
            <svg viewBox="0 0 36 36" className="w-7 h-7 text-amber-300" fill="none" stroke="currentColor" strokeWidth="1.6">
              <circle cx="18" cy="18" r="14" />
              <circle cx="18" cy="18" r="4" />
              <path d="M18 4v6M18 26v6M4 18h6M26 18h6M8.1 8.1l4.2 4.2M23.7 23.7l4.2 4.2M27.9 8.1l-4.2 4.2M12.3 23.7l-4.2 4.2" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">{t.portalTitle}</h1>
            <p className="text-xs text-slate-200 mt-0.5">{t.portalSubtitle}</p>
          </div>
        </div>
      </div>

      {/* Main Sign-In Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-4xl gov-card overflow-hidden grid grid-cols-1 md:grid-cols-12">
          {/* Left Panel */}
          <div className="md:col-span-5 bg-[#0B2C5F] text-white p-6 flex flex-col justify-between">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded bg-white/10 border border-white/20 text-amber-200 font-semibold mb-4">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{l.secureNote}</span>
              </div>
              <h2 className="text-lg font-bold">{l.heading}</h2>
              <p className="text-xs text-slate-200 mt-1">{l.subheading}</p>

              <ul className="mt-5 space-y-2.5 text-xs text-slate-100">
                {l.highlights.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <svg viewBox="0 0 280 70" className="w-full mt-6 opacity-35" fill="none">
              <path d="M0 64h280" stroke="#93C5FD" strokeWidth="1.5" />
              <rect x="18" y="34" width="28" height="30" fill="#60A5FA" />
              <rect x="52" y="22" width="22" height="42" fill="#93C5FD" />
              <path d="M112 64V36c0-10 8-18 18-18s18 8 18 18v28" fill="#FBBF24" />
              <circle cx="130" cy="14" r="3" fill="#FDE68A" />
              <rect x="160" y="30" width="32" height="34" fill="#60A5FA" />
              <rect x="198" y="40" width="26" height="24" fill="#93C5FD" />
              <path d="M228 64c8-12 20-12 28 0" stroke="#34D399" strokeWidth="2" />
            </svg>
          </div>

          {/* Right Panel: Option A (Quick OTP) + Option B (Instant Role Access) */}
          <div className="md:col-span-7 p-6 bg-white space-y-5">
            {/* Role Tabs */}
            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-2">
                {l.selectRole}
              </label>
              <div className="grid grid-cols-3 gap-2">
                {roleOptions.map((r) => {
                  const Icon = r.icon;
                  const active = role === r.id;
                  return (
                    <button
                      key={r.id}
                      type="button"
                      disabled={step === 2}
                      onClick={() => {
                        setRole(r.id);
                        setServerError('');
                      }}
                      className={`flex flex-col items-center justify-center gap-1 py-2 px-2 rounded border text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-[#0B2C5F] border-[#0B2C5F] text-white'
                          : 'bg-[#F4F6F9] border-gov-border text-[#1A202C] hover:bg-slate-100'
                      } disabled:opacity-60`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span className="text-center leading-tight">{r.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Option A: Quick OTP Login */}
            {step === 1 ? (
              <form onSubmit={handleSendOtp} className="space-y-3 text-sm">
                <div>
                  <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                    {l.mobileLabel}
                  </label>
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => {
                      setIdentifier(e.target.value);
                      setServerError('');
                    }}
                    placeholder={l.mobilePlaceholder}
                    className="w-full border border-gov-border rounded px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
                  />
                  {validation.error && (
                    <p className="text-[11px] text-red-700 font-medium mt-1">{validation.error}</p>
                  )}
                </div>

                {serverError && (
                  <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded px-3 py-2 font-medium">
                    {serverError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={!validation.valid || busy}
                  className="w-full py-2.5 rounded bg-[#0B2C5F] hover:bg-[#071E42] text-white font-semibold text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {busy ? l.sendingOtp : l.sendOtpBtn}
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-3.5 text-sm">
                <div className="bg-emerald-50/70 border border-emerald-200 rounded px-3 py-2 text-xs space-y-1">
                  <div className="text-[#1A202C]">
                    {l.otpSentTo}{' '}
                    <strong className="font-mono text-[#0B2C5F]">{maskedDest}</strong>.{' '}
                    {deliveryMode === 'smtp_email' ? l.checkInboxNote : ''}
                  </div>
                  <button
                    type="button"
                    onClick={handleChangeIdentifier}
                    className="text-[#0B2C5F] font-semibold underline"
                  >
                    {l.changeIdentifier}
                  </button>
                </div>

                {/* Inline Local SMS/Email Gateway Delivery Notice (only when SMTP/SMS offline) */}
                {deliveryMode === 'local_gateway' && gatewayOtp && (
                  <div className="bg-amber-50 border border-amber-300 rounded px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-amber-900">{l.localGatewayTitle}</span>
                    <span className="text-amber-950 font-mono">
                      {l.localGatewayCode}{' '}
                      <strong className="px-1.5 py-0.5 bg-white border border-amber-300 rounded text-sm tracking-widest">
                        {gatewayOtp}
                      </strong>
                    </span>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-xs font-semibold text-[#4A5568]">
                      {l.enterOtpLabel}
                    </label>
                    <span className="text-xs font-mono text-[#D96B27] font-semibold">
                      {l.expiresIn} {formatMMSS(expirySec)}
                    </span>
                  </div>
                  <div className="grid grid-cols-6 gap-2" onPaste={handlePaste}>
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          inputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={digit}
                        onChange={(e) => handleDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleKeyDown(idx, e)}
                        className="w-full h-11 text-center text-lg font-bold font-mono border border-gov-border rounded bg-white focus:outline-none focus:border-[#0B2C5F] focus:ring-1 focus:ring-[#0B2C5F]"
                        aria-label={`OTP digit ${idx + 1}`}
                      />
                    ))}
                  </div>
                </div>

                {serverError && (
                  <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded px-3 py-2 font-medium">
                    {serverError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={fullOtp.length !== 6 || busy || expirySec === 0}
                  className="w-full py-2.5 rounded bg-[#1E6B3A] hover:bg-emerald-800 text-white font-semibold text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {busy ? l.verifying : l.verifyBtn}
                </button>

                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    disabled={cooldownSec > 0 || busy}
                    onClick={handleSendOtp}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0B2C5F] disabled:text-[#4A5568] disabled:cursor-not-allowed"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>
                      {cooldownSec > 0 ? `${l.resendIn} ${cooldownSec}s` : l.resendOtp}
                    </span>
                  </button>
                </div>
              </form>
            )}

            {/* Option B: Instant Portal Access (Hackathon Evaluation Mode) */}
            <div className="pt-4 border-t border-gov-border space-y-2">
              <div className="text-xs font-semibold text-[#4A5568]">{l.instantHeading}</div>
              <div className="space-y-1.5">
                <button
                  type="button"
                  disabled={Boolean(demoBusy)}
                  onClick={() => handleInstantLogin('citizen')}
                  className="w-full text-left px-3 py-2 rounded border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-100/70 transition-colors disabled:opacity-60"
                >
                  <div className="text-xs font-bold text-[#1E6B3A]">{l.instantCitizen}</div>
                  <div className="text-[11px] text-[#4A5568]">{l.instantCitizenDesc}</div>
                </button>

                <button
                  type="button"
                  disabled={Boolean(demoBusy)}
                  onClick={() => handleInstantLogin('officer')}
                  className="w-full text-left px-3 py-2 rounded border border-blue-200 bg-blue-50/50 hover:bg-blue-100/70 transition-colors disabled:opacity-60"
                >
                  <div className="text-xs font-bold text-[#0B2C5F]">{l.instantOfficer}</div>
                  <div className="text-[11px] text-[#4A5568]">{l.instantOfficerDesc}</div>
                </button>

                <button
                  type="button"
                  disabled={Boolean(demoBusy)}
                  onClick={() => handleInstantLogin('admin')}
                  className="w-full text-left px-3 py-2 rounded border border-amber-200 bg-amber-50/50 hover:bg-amber-100/70 transition-colors disabled:opacity-60"
                >
                  <div className="text-xs font-bold text-[#D96B27]">{l.instantAdmin}</div>
                  <div className="text-[11px] text-[#4A5568]">{l.instantAdminDesc}</div>
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="bg-[#0B2C5F] text-slate-200 text-xs py-3 border-t border-gov-border">
        <div className="max-w-7xl mx-auto px-4">
          <span>{t.footer}</span>
        </div>
      </footer>
    </div>
  );
}
