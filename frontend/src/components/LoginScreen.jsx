import React, { useEffect, useRef, useState } from 'react';
import {
  Briefcase,
  CheckCircle2,
  KeyRound,
  LogIn,
  RefreshCw,
  Shield,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from '../api';
import { TEXT } from '../i18n';
import SecurityCaptcha, { generateCaptchaCode } from './SecurityCaptcha';
import RegistrationForm, {
  loadRegisteredUsers,
  maskPhoneLocal,
} from './RegistrationForm';

const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;
const OFFICIAL_GOV_EMAIL_RE = /^[a-zA-Z0-9._-]+@mah\.gov\.in$/i;

function normalizeMobile(raw) {
  let digits = (raw || '').replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  return digits;
}

const PRESEEDED_ACCOUNTS = [
  {
    role: 'citizen',
    name: 'Demo Citizen (Nanded)',
    mobile: '9822001110',
    email: 'citizen@nivaaran.gov.in',
    username: 'citizen',
    password: 'Citizen@123',
    aadhaar: '4512-8890-4821',
    address: 'Plot 42, Vazirabad, Nanded 431601',
    district: 'Nanded',
    state: 'Maharashtra',
    pincode: '431601',
  },
  {
    role: 'officer',
    name: 'Shri R. Deshmukh',
    mobile: '9422178901',
    email: 'officer.nanded@mah.gov.in',
    username: 'officer',
    password: 'Officer@123',
  },
  {
    role: 'admin',
    name: 'District Collectorate Admin',
    mobile: '9890451233',
    email: 'admin.nanded@mah.gov.in',
    username: 'admin',
    password: 'Admin@123',
  },
];

function formatMMSS(totalSec) {
  const s = Math.max(0, totalSec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export default function LoginScreen({
  lang,
  setLang,
  initialMode = 'signin',
  initialRole = 'citizen',
  onLogin,
}) {
  const t = TEXT[lang];
  const [mode, setMode] = useState(initialMode); // 'signin' | 'signup'
  const [role, setRole] = useState(initialRole); // 'citizen' | 'officer' | 'admin'

  // Password login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captchaCode, setCaptchaCode] = useState(() => generateCaptchaCode());
  const [captchaInput, setCaptchaInput] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    setRole(initialRole);
  }, [initialRole]);

  const handleInstantLogin = async (targetRole) => {
    setBusy(true);
    setError('');
    try {
      const res = await api.demoLogin(targetRole);
      const users = loadRegisteredUsers();
      const citizenProfile =
        targetRole === 'citizen'
          ? users[users.length - 1] || {
              name: 'Rajesh Shinde',
              mobile: '9823456710',
              email: 'rajesh.shinde@nanded.in',
              aadhaar: '4512-8890-4821',
              address: 'Plot 42, Vazirabad, Nanded 431601',
              district: 'Nanded',
              state: 'Maharashtra',
              pincode: '431601',
            }
          : null;
      onLogin({
        token: res.token,
        identifier: citizenProfile?.mobile || res.user.identifier,
        masked_identifier: citizenProfile
          ? maskPhoneLocal(citizenProfile.mobile)
          : res.user.masked_identifier,
        role: res.user.role,
        channel: res.user.channel,
        profile: citizenProfile,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    const idVal = username.trim();
    if (!idVal || !password.trim()) {
      setError('Please enter your Mobile / Email / Username and Password.');
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
      return;
    }

    // 1. Validate CAPTCHA first; regenerate on every failure
    if (captchaInput.trim().toUpperCase() !== captchaCode) {
      setError('Invalid security code (CAPTCHA). Please try again.');
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
      return;
    }

    // 2. Strict Official @mah.gov.in Rule for Field Officer & District Admin
    if (role === 'officer' || role === 'admin') {
      const emailLow = idVal.toLowerCase();
      if (!OFFICIAL_GOV_EMAIL_RE.test(emailLow)) {
        setError('Access Denied: Official portals require a valid @mah.gov.in government email ID.');
        setCaptchaCode(generateCaptchaCode());
        setCaptchaInput('');
        return;
      }

      const officialUser = emailLow.split('@')[0];
      const isAdminEmail =
        officialUser.startsWith('admin.') ||
        officialUser === 'admin' ||
        officialUser.startsWith('collector');

      if (role === 'admin' && !isAdminEmail) {
        setError('Unauthorized role for this account. Use District Admin @mah.gov.in credentials.');
        setCaptchaCode(generateCaptchaCode());
        setCaptchaInput('');
        return;
      }
      if (role === 'officer' && isAdminEmail) {
        setError('Unauthorized role for this account. Admin IDs must sign in under District Admin.');
        setCaptchaCode(generateCaptchaCode());
        setCaptchaInput('');
        return;
      }

      const expectedPass = `${officialUser}1234`;
      if (password !== expectedPass) {
        setError('Invalid official password. Access denied.');
        setCaptchaCode(generateCaptchaCode());
        setCaptchaInput('');
        return;
      }

      setBusy(true);
      setError('');
      try {
        const res = await api.demoLogin(role);
        onLogin({
          token: res.token,
          identifier: emailLow,
          masked_identifier: emailLow,
          role,
          channel: 'email',
          profile: null,
        });
      } catch (err) {
        setError(err.message);
        setCaptchaCode(generateCaptchaCode());
        setCaptchaInput('');
      } finally {
        setBusy(false);
      }
      return;
    }

    // 3. Citizen Login strictly against registered accounts + pre-seeded citizen demo account
    const normMob = normalizeMobile(idVal);
    const idLow = idVal.toLowerCase();
    const savedUsers = loadRegisteredUsers().map((u) => ({
      ...u,
      role: 'citizen',
    }));
    const citizenAccounts = [
      ...PRESEEDED_ACCOUNTS.filter((a) => a.role === 'citizen'),
      ...savedUsers,
    ];

    const matched = citizenAccounts.find(
      (u) =>
        (u.mobile && normalizeMobile(u.mobile) === normMob) ||
        (u.email && u.email.toLowerCase() === idLow) ||
        (u.username && u.username.toLowerCase() === idLow) ||
        (u.name && u.name.toLowerCase() === idLow)
    );

    if (!matched) {
      setError('Account not found. Please check your Mobile/Email or click Sign Up to register first.');
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
      return;
    }

    if (matched.password !== password) {
      setError('Invalid password. Please try again.');
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const res = await api.demoLogin('citizen');
      onLogin({
        token: res.token,
        identifier: matched.mobile || matched.email,
        masked_identifier: matched.mobile
          ? maskPhoneLocal(matched.mobile)
          : res.user.masked_identifier,
        role: 'citizen',
        channel: idVal.includes('@') ? 'email' : 'sms',
        profile: matched,
      });
    } catch (err) {
      setError(err.message);
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
    } finally {
      setBusy(false);
    }
  };

  const handleDigitChange = (idx, val) => {
    const clean = val.replace(/\D/g, '');
    if (!clean) {
      setOtpDigits((p) => {
        const n = [...p];
        n[idx] = '';
        return n;
      });
      return;
    }
    if (clean.length > 1) {
      const chars = clean.slice(0, 6).split('');
      setOtpDigits((p) => {
        const n = [...p];
        chars.forEach((ch, offset) => {
          if (idx + offset < 6) n[idx + offset] = ch;
        });
        return n;
      });
      inputRefs.current[Math.min(idx + chars.length, 5)]?.focus();
      return;
    }
    setOtpDigits((p) => {
      const n = [...p];
      n[idx] = clean;
      return n;
    });
    if (idx < 5) inputRefs.current[idx + 1]?.focus();
  };

  const roleTabs = [
    { id: 'citizen', label: 'Citizen', icon: User },
    { id: 'officer', label: 'Field Officer', icon: Briefcase },
    { id: 'admin', label: 'District Admin', icon: Shield },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#1A202C]">
      <div className="h-[3px] w-full bg-[#D96B27]" />

      {/* Clean Distraction-Free Government Header (no top nav pills or role switchers) */}
      <div className="bg-[#0B2C5F] text-white border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 py-4 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-sm border border-white/30 bg-white/10 flex items-center justify-center shrink-0">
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

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        {mode === 'signup' ? (
          <RegistrationForm
            onComplete={onLogin}
            onCancel={() => {
              setMode('signin');
              setError('');
            }}
          />
        ) : (
          <div className="w-full max-w-5xl gov-card gov-panel-accent overflow-hidden grid grid-cols-1 md:grid-cols-12">
            {/* LEFT COLUMN: CPGRAMS-Style Clean White Civic Cards */}
            <div
              className="md:col-span-5 p-6 flex flex-col justify-between space-y-4 border-r border-slate-200"
              style={{
                backgroundColor: '#f8fafc',
                backgroundImage: 'radial-gradient(#cbd5e1 1.4px, transparent 1.4px)',
                backgroundSize: '22px 22px',
              }}
            >
              {/* Card 1: Main White Hero Block — A ONE-STOP CIVIC PLATFORM */}
              <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5 space-y-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-lg bg-[#0B2C5F] text-amber-300 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[10px] font-mono uppercase tracking-wider text-[#D96B27] font-bold">
                      GIGW 3.0 · Nanded Collectorate
                    </div>
                    <h2 className="text-base font-extrabold text-[#0B2C5F] leading-snug">
                      NIVAARAN — ONE-STOP CIVIC PLATFORM
                    </h2>
                    <p className="text-xs text-[#4A5568] mt-0.5">
                      For Citizens of Nanded District to Lodge &amp; Track Municipal Grievances
                    </p>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2 border-t border-slate-100">
                  <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <CheckCircle2 className="w-4 h-4 text-[#1E6B3A] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-[#0B2C5F]">
                        100% Photo-Verified Closures
                      </div>
                      <div className="text-[11px] text-[#4A5568]">
                        Mandatory Before &amp; After geo-tagged field evidence.
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <CheckCircle2 className="w-4 h-4 text-[#1E6B3A] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-[#0B2C5F]">
                        Offline-First Filing &amp; Sync
                      </div>
                      <div className="text-[11px] text-[#4A5568]">
                        Save drafts without internet; auto-sync when online.
                      </div>
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <CheckCircle2 className="w-4 h-4 text-[#1E6B3A] shrink-0 mt-0.5" />
                    <div>
                      <div className="text-xs font-bold text-[#0B2C5F]">
                        Time-Bound SLA &amp; Proof Receipts
                      </div>
                      <div className="text-[11px] text-[#4A5568]">
                        Transparent tracking with 1-tap Right to Dispute.
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Card 2: 3-Step Grievance Redressal Process & Helpline Strip */}
              <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#0B2C5F]">
                  3-Step Grievance Redressal Process
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <div className="w-6 h-6 mx-auto rounded-full bg-[#0B2C5F] text-white text-[11px] font-bold flex items-center justify-center mb-1">
                      1
                    </div>
                    <div className="text-[10px] font-semibold text-[#1A202C] leading-tight">
                      Lodge with Photo
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <div className="w-6 h-6 mx-auto rounded-full bg-[#D96B27] text-white text-[11px] font-bold flex items-center justify-center mb-1">
                      2
                    </div>
                    <div className="text-[10px] font-semibold text-[#1A202C] leading-tight">
                      Geo-Verified Action
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-[#F8FAFC] border border-slate-200">
                    <div className="w-6 h-6 mx-auto rounded-full bg-[#1E6B3A] text-white text-[11px] font-bold flex items-center justify-center mb-1">
                      3
                    </div>
                    <div className="text-[10px] font-semibold text-[#1A202C] leading-tight">
                      Civic Proof Receipt
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[10px] font-mono text-[#4A5568]">
                  <span>24×7 Helpline: 1800-233-4567</span>
                  <span className="text-[#1E6B3A] font-semibold">GIGW 3.0</span>
                </div>

                <div className="flex items-center justify-center gap-1.5 pt-0.5" aria-hidden="true">
                  <span className="w-4 h-1.5 rounded-full bg-[#0B2C5F]" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: CPGRAMS-Style User Login Card */}
            <div className="md:col-span-7 p-6 bg-white flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                  <h2 className="text-lg font-bold text-[#0B2C5F]">User Login</h2>
                  <span className="text-[11px] font-mono text-[#4A5568]">
                    {role === 'citizen' ? 'Citizen Credentials + CAPTCHA' : 'Official @mah.gov.in + CAPTCHA'}
                  </span>
                </div>

                {/* Role Selector Tabs */}
                <div className="grid grid-cols-3 gap-2">
                  {roleTabs.map((r) => {
                    const Icon = r.icon;
                    const active = role === r.id;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setRole(r.id);
                          setError('');
                        }}
                        className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-sm border text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#0B2C5F] border-[#0B2C5F] text-white'
                            : 'bg-[#F4F6F9] border-slate-300 text-[#1A202C] hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{r.label}</span>
                      </button>
                    );
                  })}
                </div>

                <form onSubmit={handlePasswordLogin} className="space-y-3 text-sm">
                  <div>
                    <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                      {role === 'citizen'
                        ? 'Mobile No / Email ID / Username *'
                        : 'Official Government Email (@mah.gov.in) *'}
                    </label>
                    <input
                      required
                      type="text"
                      value={username}
                      onChange={(e) => {
                        setUsername(e.target.value);
                        setError('');
                      }}
                      placeholder={
                        role === 'citizen'
                          ? '98XXXXXXXX or name@example.com'
                          : role === 'officer'
                          ? 'officer.nanded@mah.gov.in'
                          : 'admin.nanded@mah.gov.in'
                      }
                      className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                      Password *
                    </label>
                    <input
                      required
                      type="password"
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setError('');
                      }}
                      placeholder={
                        role === 'citizen'
                          ? 'Enter password'
                          : 'Enter <username>1234'
                      }
                      className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
                    />
                  </div>

                  <SecurityCaptcha
                    code={captchaCode}
                    onRefresh={() => {
                      setCaptchaCode(generateCaptchaCode());
                      setCaptchaInput('');
                    }}
                    value={captchaInput}
                    onChange={(v) => {
                      setCaptchaInput(v);
                      setError('');
                    }}
                    label="Security code *"
                  />

                  {error && (
                    <div className="text-xs text-red-800 bg-red-50 border border-red-300 rounded-sm px-3 py-2 font-medium">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-sm bg-[#0B2C5F] hover:bg-[#071E42] text-white font-semibold text-sm disabled:opacity-50"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{busy ? 'Signing in...' : 'Login'}</span>
                  </button>
                </form>
              </div>

              {role === 'citizen' && (
                <div className="mt-5 pt-3 border-t border-slate-200 text-center text-xs text-[#4A5568]">
                  Don't have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setMode('signup');
                      setError('');
                    }}
                    className="text-[#0B2C5F] font-bold underline hover:text-[#D96B27]"
                  >
                    Click here to sign up
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <footer className="bg-[#0B2C5F] text-slate-200 text-xs py-3 border-t border-gov-border">
        <div className="max-w-7xl mx-auto px-4">
          <span>{t.footer}</span>
        </div>
      </footer>
    </div>
  );
}
