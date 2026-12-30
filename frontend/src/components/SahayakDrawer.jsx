import React, { useEffect, useRef, useState } from 'react';
import { set } from 'idb-keyval';
import {
  Bot,
  CheckCircle2,
  KeyRound,
  MessageSquare,
  Send,
  ShieldAlert,
  X,
} from 'lucide-react';
import { api } from '../api';
import { trCat, trDept, trField, trWard } from '../i18n';
import { TRANSLATIONS } from '../i18n/translations';
import {
  askNivaaranGemini,
  getGeminiApiKey,
  hasGeminiKey,
  saveGeminiApiKey,
} from '../utils/geminiService';

const QUEUE_KEY = 'nivaaran_offline_queue';

export default function SahayakDrawer({
  lang,
  userSession,
  grievances = [],
  systemState = null,
  effectiveOnline,
  offlineQueue,
  setOfflineQueue,
  onRefresh,
  notify,
}) {
  const c = (TRANSLATIONS[lang] || TRANSLATIONS.en).sahayak;
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingDraft, setPendingDraft] = useState(null);
  const [showKeyBox, setShowKeyBox] = useState(false);
  const [keyInput, setKeyInput] = useState(() => getGeminiApiKey());
  const [geminiConnected, setGeminiConnected] = useState(() => hasGeminiKey());
  const [messages, setMessages] = useState([
    { id: 'welcome', role: 'bot', text: c.welcome, blocked: false, draft: null },
  ]);
  const endRef = useRef(null);

  useEffect(() => {
    setMessages((prev) =>
      prev.length === 1 && prev[0].id === 'welcome'
        ? [{ id: 'welcome', role: 'bot', text: c.welcome, blocked: false, draft: null }]
        : prev
    );
  }, [lang, c.welcome]);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, open]);

  const sendMessage = async (textToSend) => {
    const msg = (textToSend ?? input).trim();
    if (!msg || busy) return;
    setInput('');
    setMessages((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: msg }]);
    setBusy(true);
    try {
      const gRes = await askNivaaranGemini({
        message: msg,
        lang,
        grievances,
        systemState,
      });
      if (gRes.blocked) {
        // Also record blocked injection in backend audit log silently
        api
          .chatSahayak({
            message: msg,
            lang,
            user_identifier: userSession?.channel === 'sms' ? userSession.identifier : undefined,
          })
          .catch(() => {});
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `b-${Date.now()}`,
          role: 'bot',
          text: gRes.text,
          blocked: Boolean(gRes.blocked),
          mode: gRes.mode,
          draft: null,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApiKey = () => {
    saveGeminiApiKey(keyInput);
    setGeminiConnected(hasGeminiKey());
    setShowKeyBox(false);
    notify(
      hasGeminiKey() ? 'success' : 'info',
      hasGeminiKey() ? 'Gemini Live API key saved!' : 'Switched to Local Knowledge Mode.'
    );
  };

  const handleConfirmSubmit = async (draft) => {
    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `sahayak-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const payload = {
      idempotency_key: idempotencyKey,
      title: draft.title,
      description: draft.description,
      category: draft.category,
      ward: draft.ward,
      geo_grid: draft.geo_grid,
      location_text: draft.location_text,
      latitude: draft.latitude,
      longitude: draft.longitude,
      citizen_name: userSession?.role === 'citizen' ? 'Verified Citizen' : 'Portal User',
      citizen_phone: userSession?.channel === 'sms' ? userSession.identifier : '9823456710',
      citizen_aadhaar: '0000-0000-0000',
      citizen_address: draft.location_text || 'Nanded',
      extra_fields: draft.extra_fields || {},
    };

    if (!effectiveOnline) {
      const nextQueue = [...offlineQueue, { ...payload, queued_at: new Date().toISOString() }];
      await set(QUEUE_KEY, nextQueue);
      setOfflineQueue(nextQueue);
      setPendingDraft(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `ok-${Date.now()}`,
          role: 'bot',
          text: `${c.queuedOffline}: ${idempotencyKey.slice(0, 8)}`,
        },
      ]);
      notify('warning', c.queuedOffline);
      return;
    }

    setBusy(true);
    try {
      const created = await api.createGrievance(payload);
      setPendingDraft(null);
      setMessages((prev) => [
        ...prev,
        {
          id: `ok-${Date.now()}`,
          role: 'bot',
          text: `${c.submitted}: ${created.id} (${created.category} → ${created.department}, ${created.sla_days}d SLA).`,
        },
      ]);
      notify('success', `${c.submitted}: ${created.id}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* Bottom-right Floating Launcher Button (no page layout distortion) */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-[#0B2C5F] hover:bg-[#071E42] text-white text-xs font-bold shadow-lg border border-white/25 transition-colors"
        >
          <MessageSquare className="w-4 h-4 text-amber-300" />
          <span>{c.fab}</span>
        </button>
      )}

      {/* Clean 380px Bordered Side Drawer */}
      {open && (
        <aside className="fixed top-0 right-0 h-full w-full sm:w-[380px] z-50 bg-white border-l border-gov-border shadow-2xl flex flex-col">
          <div className="h-[3px] w-full bg-[#D96B27] shrink-0" />
          <div className="bg-[#0B2C5F] text-white px-4 py-3 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-amber-300 shrink-0" />
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-bold leading-tight">{c.title}</span>
                  <span
                    className={`text-[9px] font-mono px-1.5 py-0.5 rounded-full font-bold ${
                      geminiConnected
                        ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/50'
                        : 'bg-amber-500/20 text-amber-200 border border-amber-400/40'
                    }`}
                  >
                    {geminiConnected ? '● Gemini Live' : '● Local Mode'}
                  </span>
                </div>
                <div className="text-[10px] text-slate-200">{c.subtitle}</div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowKeyBox((v) => !v)}
                className="p-1 rounded hover:bg-white/15"
                title="Configure Gemini API Key"
              >
                <KeyRound className="w-4 h-4 text-amber-300" />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="p-1 rounded hover:bg-white/15"
                aria-label={c.closeDrawer}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {showKeyBox && (
            <div className="p-2.5 bg-slate-900 text-white text-xs space-y-1.5 border-b border-slate-700 shrink-0">
              <div className="text-[10px] font-mono text-amber-300 font-semibold">
                Google AI Studio API Key (stored locally in browser)
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="password"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="AIza..."
                  className="flex-1 text-xs px-2 py-1 rounded-sm bg-slate-800 border border-slate-600 text-white font-mono"
                />
                <button
                  type="button"
                  onClick={handleSaveApiKey}
                  className="px-2.5 py-1 rounded-sm bg-[#1E6B3A] hover:bg-emerald-700 text-white font-semibold"
                >
                  Save
                </button>
              </div>
            </div>
          )}

          {/* Quick-Action Chips */}
          <div className="p-2.5 bg-[#F4F6F9] border-b border-gov-border flex flex-wrap gap-1.5 shrink-0">
            {c.chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={busy}
                onClick={() => sendMessage(chip)}
                className="text-[11px] px-2.5 py-1 rounded-full bg-white border border-gov-border text-[#0B2C5F] font-semibold hover:bg-blue-50 transition-colors"
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs bg-white">
            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[90%] rounded px-3 py-2 whitespace-pre-line border ${
                    m.role === 'user'
                      ? 'bg-[#0B2C5F] text-white border-[#0B2C5F]'
                      : m.blocked
                      ? 'bg-red-50 text-red-900 border-red-300'
                      : 'bg-[#F4F6F9] text-[#1A202C] border-gov-border'
                  }`}
                >
                  {m.blocked && (
                    <div className="flex items-center gap-1 font-bold text-red-800 mb-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      <span>{c.securityGuard}</span>
                    </div>
                  )}
                  {m.text}
                  {m.role === 'bot' && m.mode === 'local' && (
                    <div className="mt-1 text-[9px] font-mono text-slate-500">
                      Offline / Local Knowledge Mode — Click key icon to connect Gemini Live
                    </div>
                  )}
                </div>

                {/* Inline Confirm & Submit Card (calls idempotent POST /api/grievances) */}
                {m.draft && (
                  <div className="mt-1.5 w-[92%] border border-emerald-300 bg-emerald-50/70 rounded p-2.5 space-y-1.5">
                    <div className="font-bold text-[#1E6B3A] flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {trCat(m.draft.category, lang)} → {trDept(m.draft.department, lang)} ({m.draft.sla_days}d · {m.draft.policy_version})
                      </span>
                    </div>
                    <div className="text-[11px] text-[#1A202C]">
                      <strong>{m.draft.title}</strong>
                      <div className="text-[#4A5568]">{trWard(m.draft.ward, lang)}</div>
                      {Object.entries(m.draft.extra_fields || {}).map(([k, v]) => (
                        <div key={k} className="text-[#4A5568]">
                          {trField(k, lang)}: <strong>{v}</strong>
                        </div>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleConfirmSubmit(m.draft)}
                      className="w-full py-1.5 rounded bg-[#1E6B3A] hover:bg-emerald-800 text-white font-semibold text-xs"
                    >
                      {c.confirmBtn}
                    </button>
                  </div>
                )}
              </div>
            ))}
            <div ref={endRef} />
          </div>

          {/* Input Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage();
            }}
            className="p-2.5 border-t border-gov-border bg-[#F4F6F9] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={c.placeholder}
              className="flex-1 text-xs border border-gov-border rounded px-2.5 py-2 bg-white focus:outline-none focus:border-[#0B2C5F]"
            />
            <button
              type="submit"
              disabled={!input.trim() || busy}
              className="p-2 rounded bg-[#0B2C5F] text-white disabled:opacity-50"
              aria-label={c.sendMessage}
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
