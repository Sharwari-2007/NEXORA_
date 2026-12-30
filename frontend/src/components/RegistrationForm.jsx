import React, { useState } from 'react';
import { ArrowLeft, ShieldCheck, UserPlus } from 'lucide-react';
import { api } from '../api';
import SecurityCaptcha, { generateCaptchaCode } from './SecurityCaptcha';

export const REGISTERED_USERS_KEY = 'nivaaran_registered_users_v1';

export function loadRegisteredUsers() {
  try {
    const raw = localStorage.getItem(REGISTERED_USERS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveRegisteredUsers(users) {
  try {
    localStorage.setItem(REGISTERED_USERS_KEY, JSON.stringify(users));
  } catch {
    // ignore storage errors
  }
}

export function maskPhoneLocal(phone) {
  const d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10) return `${d.slice(0, 2)}XXXXXX${d.slice(8)}`;
  return phone || '—';
}

export function maskAadhaarLocal(aadhaar) {
  const d = String(aadhaar || '').replace(/\D/g, '');
  if (d.length >= 4) return `XXXX-XXXX-${d.slice(-4)}`;
  return 'XXXX-XXXX-0000';
}

export default function RegistrationForm({
  initialProfile = null,
  isEditMode = false,
  onComplete,
  onCancel,
}) {
  const [form, setForm] = useState({
    name: initialProfile?.name || '',
    gender: initialProfile?.gender || 'Female',
    address: initialProfile?.address || '',
    subLocality: initialProfile?.subLocality || '',
    country: initialProfile?.country || 'India',
    state: initialProfile?.state || 'Maharashtra',
    district: initialProfile?.district || 'Nanded',
    pincode: initialProfile?.pincode || '431601',
    aadhaar: initialProfile?.aadhaar || '',
    mobile: initialProfile?.mobile || '',
    email: initialProfile?.email || '',
    password: initialProfile?.password || '',
  });
  const [captchaCode, setCaptchaCode] = useState(() => generateCaptchaCode());
  const [captchaInput, setCaptchaInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const setField = (k, v) => {
    setForm((prev) => ({ ...prev, [k]: v }));
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanMobile = form.mobile.replace(/\D/g, '');
    if (!form.name.trim() || !form.address.trim() || !cleanMobile || !form.email.trim()) {
      setError('Please fill all mandatory fields marked with *.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setError('Enter a valid 10-digit Indian mobile number starting with 6–9.');
      return;
    }
    if (!isEditMode && form.password.trim().length < 4) {
      setError('Password must be at least 4 characters.');
      return;
    }
    if (captchaInput.trim().toUpperCase() !== captchaCode) {
      setError('Security code does not match. Please try again.');
      setCaptchaCode(generateCaptchaCode());
      setCaptchaInput('');
      return;
    }

    setBusy(true);
    try {
      const profile = {
        ...form,
        mobile: cleanMobile,
        email: form.email.trim().toLowerCase(),
        username: form.email.trim().toLowerCase(),
        role: 'citizen',
        updatedAt: new Date().toISOString(),
      };

      // Persist citizen profile in localStorage (nivaaran_registered_users_v1)
      const existing = loadRegisteredUsers();
      const idx = existing.findIndex(
        (u) => u.mobile === profile.mobile || u.email === profile.email
      );
      if (idx >= 0) existing[idx] = profile;
      else existing.push(profile);
      saveRegisteredUsers(existing);

      // Obtain signed RBAC session token for backend API access
      const res = await api.demoLogin('citizen');
      onComplete({
        token: res.token,
        role: 'citizen',
        identifier: profile.mobile,
        masked_identifier: maskPhoneLocal(profile.mobile),
        channel: 'sms',
        profile,
      });
    } catch (err) {
      setError(err.message || 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full max-w-4xl mx-auto gov-card gov-panel-accent overflow-hidden bg-white">
      <div className="px-6 py-4 bg-[#0B2C5F] text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <UserPlus className="w-5 h-5 text-amber-300" />
          <div>
            <h2 className="text-base font-bold">
              {isEditMode ? 'Edit Citizen Profile' : 'Registration / Sign up Form'}
            </h2>
            <p className="text-[11px] text-slate-200">
              Fields marked with * are mandatory · Register once, auto-fill on every grievance
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-sm bg-white/10 hover:bg-white/20 border border-white/25 font-semibold"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{isEditMode ? 'Back to Portal' : 'Back to Sign In'}</span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-5 text-sm">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-3.5">
          {/* LEFT COLUMN */}
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">Name *</label>
              <input
                required
                value={form.name}
                onChange={(e) => setField('name', e.target.value)}
                placeholder="Full Name"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">Address *</label>
              <input
                required
                value={form.address}
                onChange={(e) => setField('address', e.target.value)}
                placeholder="Premise Number / Name + Locality"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">State *</label>
              <select
                value={form.state}
                onChange={(e) => setField('state', e.target.value)}
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white"
              >
                <option value="Maharashtra">Maharashtra</option>
                <option value="Karnataka">Karnataka</option>
                <option value="Telangana">Telangana</option>
                <option value="Madhya Pradesh">Madhya Pradesh</option>
                <option value="Gujarat">Gujarat</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">Pincode</label>
              <input
                value={form.pincode}
                onChange={(e) => setField('pincode', e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="431601"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                Aadhaar Number (Optional, auto-masked for PII protection)
              </label>
              <input
                value={form.aadhaar}
                onChange={(e) => setField('aadhaar', e.target.value)}
                placeholder="XXXX-XXXX-4821"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                Password {isEditMode ? '(Keep blank to retain)' : '*'}
              </label>
              <input
                type="password"
                required={!isEditMode}
                value={form.password}
                onChange={(e) => setField('password', e.target.value)}
                placeholder="Create login password"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>
          </div>

          {/* RIGHT COLUMN */}
          <div className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1.5">Gender *</label>
              <div className="flex items-center gap-5 py-1.5 text-xs font-medium">
                {['Male', 'Female', 'Transgender'].map((g) => (
                  <label key={g} className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="radio"
                      name="gender"
                      value={g}
                      checked={form.gender === g}
                      onChange={(e) => setField('gender', e.target.value)}
                    />
                    <span>{g}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">Sub-locality</label>
              <input
                value={form.subLocality}
                onChange={(e) => setField('subLocality', e.target.value)}
                placeholder="Ward / Landmark / Sector"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">Country *</label>
              <select
                value={form.country}
                onChange={(e) => setField('country', e.target.value)}
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white"
              >
                <option value="India">India</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">District *</label>
              <input
                required
                value={form.district}
                onChange={(e) => setField('district', e.target.value)}
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                Mobile number *
              </label>
              <input
                required
                type="tel"
                value={form.mobile}
                onChange={(e) => setField('mobile', e.target.value)}
                placeholder="10-digit mobile (e.g., 9823456710)"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A5568] mb-1">
                E-mail address *
              </label>
              <input
                required
                type="email"
                value={form.email}
                onChange={(e) => setField('email', e.target.value)}
                placeholder="name@example.com"
                className="w-full border border-slate-300 rounded-sm px-3 py-2 bg-white"
              />
            </div>
          </div>
        </div>

        {/* Security Code Row */}
        <div className="pt-3 border-t border-slate-200 max-w-md">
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
            label="Security Code *"
          />
        </div>

        {error && (
          <div className="text-xs text-red-800 bg-red-50 border border-red-300 rounded-sm px-3 py-2 font-medium">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200">
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#4A5568]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1E6B3A]" />
            Saved locally in browser · PII auto-masked in public traces
          </span>
          <button
            type="submit"
            disabled={busy}
            className="px-8 py-2.5 rounded-sm bg-[#0B2C5F] hover:bg-[#071E42] text-white font-semibold text-sm disabled:opacity-50"
          >
            {busy ? 'Saving...' : isEditMode ? 'Save Profile' : 'Submit'}
          </button>
        </div>
      </form>
    </div>
  );
}
