import React, { useEffect, useMemo, useRef, useState } from 'react';
import { get, set, del } from 'idb-keyval';
import {
  AlertTriangle,
  CheckCircle2,
  FilePlus2,
  History,
  Mic,
  MicOff,
  RotateCcw,
  Search,
  ShieldAlert,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { api } from '../api';
import { TEXT, trCat, trDept, trField, trLevel, trStatus, trWard } from '../i18n';
import { CitizenLocationMap } from './NandedMaps';
import { buildStatusSpeech, buildVoiceConfirmation, getSpeechLang, speakText } from '../voice';

const DRAFT_KEY = 'nivaaran_citizen_draft';
const QUEUE_KEY = 'nivaaran_offline_queue';

const INITIAL_FORM = {
  title: '',
  description: '',
  category: 'Pothole',
  ward: 'Ward 12 - Vazirabad',
  geo_grid: '19.16N-77.31E',
  location_text: '',
  latitude: 19.1663,
  longitude: 77.3104,
  citizen_name: '',
  citizen_phone: '',
  citizen_aadhaar: '',
  citizen_address: '',
  multi_department: false,
  extra_fields: {},
};

const WARD_GRIDS = {
  'Ward 12 - Vazirabad': '19.16N-77.31E',
  'Ward 4 - CIDCO Nanded': '19.14N-77.29E',
  'Ward 8 - Taroda Naka': '19.18N-77.33E',
  'Ward 15 - Shivaji Nagar': '19.15N-77.32E',
  'Ward 6 - Bhagya Nagar': '19.17N-77.30E',
};

const WARD_COORDS = {
  'Ward 12 - Vazirabad': [19.1663, 77.3104],
  'Ward 4 - CIDCO Nanded': [19.1412, 77.2945],
  'Ward 8 - Taroda Naka': [19.1815, 77.3322],
  'Ward 15 - Shivaji Nagar': [19.1520, 77.3228],
  'Ward 6 - Bhagya Nagar': [19.1710, 77.3018],
};

export default function CitizenPortal({
  lang,
  userSession,
  grievances,
  systemState,
  effectiveOnline,
  offlineQueue,
  setOfflineQueue,
  onRefresh,
  notify,
}) {
  const t = TEXT[lang].citizen;
  const formRef = useRef(null);
  const [form, setForm] = useState(INITIAL_FORM);
  const [draftSavedAt, setDraftSavedAt] = useState(null);
  const [hasSavedDraft, setHasSavedDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [landmarkInputs, setLandmarkInputs] = useState({});
  const [expandedId, setExpandedId] = useState(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [listening, setListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceSupported, setVoiceSupported] = useState(true);
  const recognitionRef = useRef(null);

  const activeRules = systemState?.active_policy?.rules || {};
  const currentCatRule = activeRules[form.category] || {
    department: 'Public Works',
    sla_days: 5,
    required_fields: [],
  };

  useEffect(() => {
    get(DRAFT_KEY).then((d) => {
      if (d && (d.title || d.description || d.citizen_name)) {
        setHasSavedDraft(true);
        setDraftSavedAt(d._savedAt || null);
      }
    });
  }, []);

  useEffect(() => {
    if (userSession?.channel === 'sms' && userSession?.identifier) {
      setForm((prev) =>
        prev.citizen_phone ? prev : { ...prev, citizen_phone: userSession.identifier }
      );
    }
  }, [userSession]);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return grievances;
    return grievances.filter(
      (g) =>
        g.id.toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.department.toLowerCase().includes(q) ||
        g.ward.toLowerCase().includes(q) ||
        g.status.toLowerCase().includes(q)
    );
  }, [grievances, searchQuery]);

  const updateField = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'ward' && WARD_GRIDS[value]) {
        next.geo_grid = WARD_GRIDS[value];
        if (WARD_COORDS[value]) {
          next.latitude = WARD_COORDS[value][0];
          next.longitude = WARD_COORDS[value][1];
        }
      }
      const savedAt = new Date().toLocaleTimeString();
      set(DRAFT_KEY, { ...next, _savedAt: savedAt });
      setDraftSavedAt(savedAt);
      setHasSavedDraft(true);
      return next;
    });
  };

  const handleMapPick = (lat, lng) => {
    setForm((prev) => {
      const next = { ...prev, latitude: lat, longitude: lng };
      const savedAt = new Date().toLocaleTimeString();
      set(DRAFT_KEY, { ...next, _savedAt: savedAt });
      setDraftSavedAt(savedAt);
      setHasSavedDraft(true);
      return next;
    });
  };

  const handleDetectGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      notify('warning', t.gpsUnavailable);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(5));
        const lng = Number(pos.coords.longitude.toFixed(5));
        handleMapPick(lat, lng);
        notify('success', `${t.gpsDetected}: ${lat}, ${lng}`);
      },
      () => notify('warning', t.gpsUnavailable),
      { timeout: 8000 }
    );
  };

  const applyVoiceTranscript = async (text) => {
    const clean = (text || '').trim();
    if (!clean) return;
    try {
      const parsed = await api.parseVoice(clean, lang);
      setForm((prev) => {
        const next = {
          ...prev,
          category: parsed.category || prev.category,
          ward: parsed.ward || prev.ward,
          geo_grid: parsed.geo_grid || prev.geo_grid,
          latitude: parsed.latitude ?? prev.latitude,
          longitude: parsed.longitude ?? prev.longitude,
          location_text: parsed.location_text || prev.location_text,
          title: parsed.title || prev.title,
          description: parsed.description || prev.description,
          extra_fields: { ...prev.extra_fields, ...(parsed.extra_fields || {}) },
        };
        const savedAt = new Date().toLocaleTimeString();
        set(DRAFT_KEY, { ...next, _savedAt: savedAt });
        setDraftSavedAt(savedAt);
        setHasSavedDraft(true);
        return next;
      });
      if (parsed.quarantined_directives?.length > 0) {
        notify(
          'warning',
          `Security Guard stripped ${parsed.quarantined_directives.length} adversarial directive(s) from voice input.`
        );
      } else {
        notify('success', `${parsed.category} → ${trDept(parsed.department, lang)}`);
      }
      speakText(buildVoiceConfirmation(parsed, lang), lang);
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleToggleVoice = () => {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const SpeechRecognition =
      typeof window !== 'undefined'
        ? window.SpeechRecognition || window.webkitSpeechRecognition
        : null;
    if (!SpeechRecognition) {
      setVoiceSupported(false);
      notify('warning', 'Browser speech recognition unavailable. Use the text fallback box.');
      return;
    }
    try {
      const recog = new SpeechRecognition();
      recog.lang = getSpeechLang(lang);
      recog.interimResults = true;
      recog.maxAlternatives = 1;
      recognitionRef.current = recog;
      let finalChunk = '';
      recog.onstart = () => setListening(true);
      recog.onresult = (event) => {
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const piece = event.results[i][0].transcript;
          if (event.results[i].isFinal) finalChunk += `${piece} `;
          else interim += piece;
        }
        setVoiceTranscript((finalChunk + interim).trim());
      };
      recog.onerror = () => {
        setListening(false);
        setVoiceSupported(false);
      };
      recog.onend = () => {
        setListening(false);
        if (finalChunk.trim()) {
          applyVoiceTranscript(finalChunk.trim());
        }
      };
      recog.start();
    } catch {
      setVoiceSupported(false);
      setListening(false);
    }
  };

  const updateExtraField = (key, val) => {
    setForm((prev) => {
      const next = { ...prev, extra_fields: { ...prev.extra_fields, [key]: val } };
      const savedAt = new Date().toLocaleTimeString();
      set(DRAFT_KEY, { ...next, _savedAt: savedAt });
      setDraftSavedAt(savedAt);
      return next;
    });
  };

  const handleResumeDraft = async () => {
    const saved = await get(DRAFT_KEY);
    if (saved) {
      const { _savedAt, ...rest } = saved;
      setForm({ ...INITIAL_FORM, ...rest });
      notify('success', `${t.draftSavedAt} ${_savedAt || ''}`);
    }
  };

  const handleClearDraft = async () => {
    await del(DRAFT_KEY);
    setForm(INITIAL_FORM);
    setHasSavedDraft(false);
    setDraftSavedAt(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const payload = { ...form, idempotency_key: idempotencyKey };

    if (!effectiveOnline) {
      const queuedItem = {
        ...payload,
        queued_at: new Date().toISOString(),
        status_label: t.pendingSync,
      };
      const nextQueue = [...offlineQueue, queuedItem];
      await set(QUEUE_KEY, nextQueue);
      setOfflineQueue(nextQueue);
      await del(DRAFT_KEY);
      setForm(INITIAL_FORM);
      setHasSavedDraft(false);
      notify('warning', `${t.pendingSync} (${idempotencyKey.slice(0, 8)})`);
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createGrievance(payload);
      await del(DRAFT_KEY);
      setForm(INITIAL_FORM);
      setHasSavedDraft(false);
      notify(
        created.quarantined_directives?.length > 0 ? 'warning' : 'success',
        `${created.id} — ${trStatus(created.status, lang)}`
      );
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveMissingField = async (grievanceId, fieldName) => {
    const val = (landmarkInputs[`${grievanceId}:${fieldName}`] || '').trim();
    if (!val) return;
    try {
      await api.patchExtraFields(grievanceId, { [fieldName]: val });
      notify('success', `${grievanceId}: ${trField(fieldName, lang)}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleDispute = async (grievanceId) => {
    if (!disputeReason.trim()) return;
    try {
      const res = await api.disputeGrievance(grievanceId, disputeReason.trim());
      setExpandedId(null);
      setDisputeReason('');
      notify('success', `${res.id} — ${trLevel(res.escalation_level, lang)}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const scrollToForm = () => {
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const catKeys =
    Object.keys(activeRules).length > 0
      ? Object.keys(activeRules)
      : ['Pothole', 'Water Supply', 'Drainage', 'Streetlight'];

  return (
    <div className="space-y-5">
      {/* Top Row: Equal-Height Two-Column Section (420px each) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Card: Nanded Municipal & District Civic Desk (h-[420px]) */}
        <div className="lg:col-span-5 h-[420px] gov-card gov-panel-accent overflow-hidden flex flex-col">
          {/* Header Band with subtle Hazur Sahib / Godavari Ghat line-art silhouette */}
          <div className="relative bg-[#0B2C5F] px-4 py-4 text-white overflow-hidden shrink-0">
            <svg
              viewBox="0 0 380 96"
              className="w-full h-24 absolute inset-x-0 bottom-0 opacity-[0.14] pointer-events-none"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1.2"
              aria-hidden="true"
            >
              {/* Takht Sachkhand Sri Hazur Sahib / Godavari Ghat Line-Art Silhouette */}
              <path d="M0 84h380M0 90q19-3 38 0t38 0 38 0 38 0 38 0 38 0 38 0 38 0 38 0 38 0" />
              {/* Left & Right Minarets */}
              <path d="M128 84V40h10v44M128 40q5-10 10 0M242 84V40h10v44M242 40q5-10 10 0" />
              {/* Central Dome */}
              <path d="M150 84V50h80v34M162 50c0-20 12-30 28-30s28 10 28 30M190 12v8M188 12h4" />
              {/* Arches */}
              <path d="M174 84V66c0-7 7-12 16-12s16 5 16 12v18M156 84V69c0-4 3-7 7-7s7 3 7 7v15M210 84V69c0-4 3-7 7-7s7 3 7 7v15" />
              {/* Ghat Steps */}
              <path d="M22 84v-8h72v8M28 76v-6h60v6M286 84v-8h72v8M292 76v-6h60v6" />
            </svg>

            <div className="relative z-10 space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-mono tracking-wider uppercase text-amber-200 border border-amber-300/40 bg-[#071E42]/60 px-2 py-0.5 rounded-[2px]">
                <span>MH-26 · NANDED</span>
                <span>·</span>
                <span>POLICY {systemState?.active_policy_version || 'V1'}</span>
              </div>
              <h2 className="text-[15px] font-bold leading-snug tracking-tight pt-1">
                District Collectorate & NWCMC Civic Command — Nanded
              </h2>
              <p className="text-xs text-slate-200">
                जिल्हाधिकारी कार्यालय व नांदेड वाघाळा शहर महानगरपालिका
              </p>
            </div>
          </div>

          {/* Live Ward Telemetry Grid (2x2 crisp rounded-sm cells) */}
          <div className="flex-1 p-4 bg-[#F8FAFC] flex flex-col justify-between">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  Active Ward Tickets
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B2C5F]">
                  {grievances.filter((g) => g.status !== 'Closed' && g.status !== 'Duplicate').length}
                </div>
                <div className="text-[10px] font-mono text-[#1E6B3A] mt-0.5">
                  {grievances.filter((g) => g.status === 'Duplicate').length} LINKED DUPES
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  Median SLA Window
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B2C5F]">
                  3.8 Days
                </div>
                <div className="text-[10px] font-mono text-[#4A5568] mt-0.5">
                  POLICY {systemState?.active_policy_version || 'V1'} ACTIVE
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  Escalation Freeze / Loops
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#D96B27]">
                  {
                    grievances.filter(
                      (g) =>
                        g.status.includes('Critical') ||
                        g.escalation_level !== 'Duty Officer' ||
                        g.tasks?.some((tk) => tk.loop_detected || tk.status === 'Blocked')
                    ).length
                  }
                </div>
                <div className="text-[10px] font-mono text-[#D96B27] mt-0.5">
                  EXT 03 / 07 MONITORED
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  Field Photo Audit Rate
                </div>
                <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-[#1E6B3A]">
                  100%
                </div>
                <div className="text-[10px] font-mono text-[#1E6B3A] mt-0.5">
                  HUMAN-GATED
                </div>
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between text-[10px] font-mono text-[#4A5568] border-t border-slate-200 mt-3">
              <span>HELPLINE: 1800-233-4567</span>
              <span>NWCMC · 24×7 LEDGER</span>
            </div>
          </div>

          <div className="p-3 bg-white border-t border-slate-300 shrink-0">
            <button
              type="button"
              onClick={scrollToForm}
              className="w-full py-2.5 rounded-sm bg-[#0B2C5F] hover:bg-[#071E42] text-white font-semibold text-sm tracking-wide transition-colors"
            >
              {t.fileNewCta}
            </button>
          </div>
        </div>

        {/* Right Card: Track Grievances (h-[420px] flex flex-col with internal scroll) */}
        <div className="lg:col-span-7 h-[420px] gov-card gov-panel-accent flex flex-col overflow-hidden">
          {/* Sticky Header */}
          <div className="px-4 py-3 border-b border-gov-border bg-white shrink-0 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#0B2C5F]" />
              <h2 className="font-bold text-sm text-[#0B2C5F]">{t.trackGrievances}</h2>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-slate-100 border border-gov-border text-[#0B2C5F]">
                {filteredGrievances.length} {t.casesLabel}
              </span>
            </div>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-[#4A5568] absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="w-full text-xs border border-gov-border rounded pl-8 pr-2.5 py-1.5 bg-[#F4F6F9] focus:bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>
          </div>

          {/* Scrollable List Body */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-200 pr-1 bg-white">
            {filteredGrievances.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#4A5568]">
                {t.noMatches}
              </div>
            ) : (
              filteredGrievances.map((g) => {
                const isExpanded = expandedId === g.id;
                const needsField = g.missing_required_fields?.length > 0;
                return (
                  <div key={g.id} className="px-4 py-3 hover:bg-slate-50/70 transition-colors">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono tabular-nums font-bold text-xs text-[#0B2C5F]">
                            {g.id}
                          </span>
                          <span className="gov-stamp bg-slate-50 border-slate-300 text-slate-700">
                            {trCat(g.category, lang)} · {trDept(g.department, lang)}
                          </span>
                          <span
                            className={`gov-stamp ${
                              g.status === 'Closed'
                                ? 'bg-emerald-50 text-[#1E6B3A] border-emerald-400'
                                : g.status.includes('Critical')
                                ? 'bg-red-50 text-red-900 border-red-400'
                                : g.status === 'Needs Human Review'
                                ? 'bg-amber-50 text-amber-950 border-amber-400'
                                : g.status === 'Duplicate'
                                ? 'bg-slate-100 text-slate-600 border-slate-300'
                                : 'bg-blue-50 text-[#0B2C5F] border-blue-300'
                            }`}
                          >
                            {trStatus(g.status, lang)}
                          </span>
                          <span className="text-[11px] text-[#4A5568] font-mono tabular-nums">
                            {g.sla_days}{t.daysShort} SLA
                          </span>
                        </div>
                        <div className="font-semibold text-xs text-[#1A202C] mt-1 truncate">
                          {g.title}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => speakText(buildStatusSpeech(g, lang), lang)}
                          className="inline-flex items-center gap-1 text-[11px] px-2 py-1 rounded border border-gov-border bg-white text-[#0B2C5F] hover:bg-slate-100 font-semibold"
                          title={t.listenBtn}
                          aria-label={t.listenBtn}
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                          <span>{t.listenBtn}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedId(isExpanded ? null : g.id);
                            setDisputeReason('');
                          }}
                          className="text-[11px] px-2.5 py-1 rounded border border-[#0B2C5F] text-[#0B2C5F] hover:bg-[#0B2C5F] hover:text-white font-semibold shrink-0 transition-colors"
                        >
                          {isExpanded ? t.hideDetails : t.viewDispute}
                        </button>
                      </div>
                    </div>

                    {/* Inline Expandable Details / Policy V2 Field / Dispute */}
                    {(isExpanded || needsField) && (
                      <div className="mt-2 pt-2 border-t border-slate-100 space-y-2 text-[11px]">
                        {isExpanded && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[#4A5568]">
                            <span>
                              {trWard(g.ward, lang)} · {t.due}:{' '}
                              <span className="font-mono">{g.deadline_at.slice(0, 10)}</span> ·{' '}
                              {t.level}: <strong>{trLevel(g.escalation_level, lang)}</strong>
                            </span>
                            <span>
                              <code className="bg-slate-100 px-1">{g.citizen_phone}</code> ·{' '}
                              <code className="bg-slate-100 px-1">{g.citizen_aadhaar}</code>
                            </span>
                          </div>
                        )}

                        {needsField && (
                          <div className="bg-amber-50 border border-amber-300 rounded p-2">
                            <div className="flex items-center gap-1 font-semibold text-amber-900 mb-1">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>
                                {t.required} ({g.policy_version_applied}):{' '}
                                {g.missing_required_fields.map((f) => trField(f, lang)).join(', ')}
                              </span>
                            </div>
                            {g.missing_required_fields.map((mf) => (
                              <div key={mf} className="flex items-center gap-2">
                                <input
                                  value={landmarkInputs[`${g.id}:${mf}`] || ''}
                                  onChange={(e) =>
                                    setLandmarkInputs((p) => ({
                                      ...p,
                                      [`${g.id}:${mf}`]: e.target.value,
                                    }))
                                  }
                                  placeholder={`${t.enterPrefix} ${trField(mf, lang)}`}
                                  className="flex-1 text-xs border border-amber-300 rounded px-2 py-1 bg-white"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveMissingField(g.id, mf)}
                                  className="text-xs px-2.5 py-1 bg-[#0B2C5F] text-white rounded font-semibold"
                                >
                                  {t.save}
                                </button>
                              </div>
                            ))}
                          </div>
                        )}

                        {isExpanded && Object.keys(g.extra_fields || {}).length > 0 && (
                          <div className="text-[#1E6B3A] flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>
                              {Object.entries(g.extra_fields)
                                .map(([k, v]) => `${trField(k, lang)}: ${v}`)
                                .join(' · ')}
                            </span>
                          </div>
                        )}

                        {isExpanded && g.is_silent_citizen_flagged && (
                          <span className="inline-flex items-center gap-1 text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded font-medium">
                            <ShieldAlert className="w-3 h-3" />
                            {t.needsFollowup}
                          </span>
                        )}

                        {isExpanded && g.status === 'Closed' && (
                          <div className="flex items-center gap-2 bg-slate-50 p-2 rounded border border-gov-border">
                            <input
                              value={disputeReason}
                              onChange={(e) => setDisputeReason(e.target.value)}
                              placeholder={t.disputePlaceholder}
                              className="flex-1 text-xs border border-gov-border rounded px-2 py-1 bg-white"
                            />
                            <button
                              type="button"
                              onClick={() => handleDispute(g.id)}
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1 bg-[#D96B27] text-white rounded font-semibold"
                            >
                              <RotateCcw className="w-3 h-3" />
                              {t.dispute}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Offline Queue Banner (when items queued offline) */}
      {offlineQueue.length > 0 && (
        <div className="gov-card p-3.5 border-l-4 border-l-[#D96B27]">
          <div className="flex items-center gap-2 text-xs font-bold text-[#D96B27] mb-1.5">
            <WifiOff className="w-3.5 h-3.5" />
            <span>
              {t.pendingSync} ({offlineQueue.length})
            </span>
          </div>
          <ul className="space-y-1 text-xs">
            {offlineQueue.map((item) => (
              <li
                key={item.idempotency_key}
                className="bg-amber-50 border border-amber-200 rounded px-2 py-1 flex justify-between gap-2"
              >
                <span className="font-medium truncate">{item.title}</span>
                <span className="text-[#4A5568] font-mono shrink-0">
                  {item.idempotency_key.slice(0, 8)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Below-the-Fold Full-Width File New Grievance Form */}
      <div ref={formRef} id="file-grievance-form" className="gov-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gov-border pb-3 mb-4">
          <div className="flex items-center gap-2">
            <FilePlus2 className="w-4 h-4 text-[#0B2C5F]" />
            <h2 className="font-bold text-sm text-[#0B2C5F]">{t.fileGrievance}</h2>
          </div>

          <div className="flex items-center gap-2">
            {draftSavedAt && (
              <span className="text-xs text-[#4A5568]">
                {t.draftSavedAt} {draftSavedAt}{' '}
                <button
                  type="button"
                  onClick={handleClearDraft}
                  className="text-red-700 hover:underline ml-1"
                >
                  {t.clear}
                </button>
              </span>
            )}
            {hasSavedDraft && (
              <button
                type="button"
                onClick={handleResumeDraft}
                className="text-xs px-2.5 py-1 bg-amber-50 border border-amber-300 text-amber-900 rounded font-semibold hover:bg-amber-100"
              >
                {t.resumeDraft}
              </button>
            )}
          </div>
        </div>

        {/* Multilingual Voice Assistant Bar ("Bolkar Shikayat") */}
        <div className="mb-4 p-3 rounded border border-blue-200 bg-[#F4F6F9] flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleVoice}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded text-xs font-bold text-white transition-colors ${
              listening
                ? 'bg-red-600 animate-pulse'
                : 'bg-[#0B2C5F] hover:bg-[#071E42]'
            }`}
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            <span>{listening ? `${t.listening} (${t.stopListening})` : t.speakBtn}</span>
          </button>

          <input
            type="text"
            value={voiceTranscript}
            onChange={(e) => setVoiceTranscript(e.target.value)}
            placeholder={
              voiceSupported ? t.voiceFallbackPlaceholder : t.voiceFallbackPlaceholder
            }
            className="flex-1 min-w-[200px] text-xs border border-gov-border rounded px-3 py-2 bg-white"
          />
          <button
            type="button"
            disabled={!voiceTranscript.trim()}
            onClick={() => applyVoiceTranscript(voiceTranscript)}
            className="text-xs px-3 py-2 rounded bg-[#1E6B3A] text-white font-semibold disabled:opacity-50"
          >
            {t.autoFillBtn}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-6">
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.titleLabel}
              </label>
              <input
                required
                value={form.title}
                onChange={(e) => updateField('title', e.target.value)}
                placeholder={t.titlePlaceholder}
                className="w-full border border-gov-border rounded px-3 py-1.5 bg-white focus:outline-none focus:border-[#0B2C5F]"
              />
            </div>

            <div className="md:col-span-3">
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.categoryLabel}
              </label>
              <select
                value={form.category}
                onChange={(e) => updateField('category', e.target.value)}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              >
                {catKeys.map((cat) => (
                  <option key={cat} value={cat}>
                    {trCat(cat, lang)}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.wardLabel}
              </label>
              <select
                value={form.ward}
                onChange={(e) => updateField('ward', e.target.value)}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              >
                {Object.keys(WARD_GRIDS).map((w) => (
                  <option key={w} value={w}>
                    {trWard(w, lang)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="text-xs bg-[#F4F6F9] border border-gov-border rounded px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>
              {systemState?.active_policy_version || 'V1'} {t.routing}:{' '}
              <strong>{trDept(currentCatRule.department, lang)}</strong>
            </span>
            <span className="font-semibold text-[#0B2C5F]">
              {t.sla}: {currentCatRule.sla_days} {t.days}
            </span>
          </div>

          {(currentCatRule.required_fields || []).map((reqField) => (
            <div key={reqField} className="bg-amber-50 border border-amber-300 rounded p-2.5">
              <label className="block font-semibold text-xs text-amber-900 mb-1">
                {t.requiredByPolicy} {systemState?.active_policy_version}: {trField(reqField, lang)} *
              </label>
              <input
                required
                value={form.extra_fields[reqField] || ''}
                onChange={(e) => updateExtraField(reqField, e.target.value)}
                placeholder={`${t.enterPrefix} ${trField(reqField, lang)}`}
                className="w-full border border-amber-300 rounded px-2.5 py-1.5 bg-white text-sm"
              />
            </div>
          ))}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.locationLabel}
              </label>
              <input
                required
                value={form.location_text}
                onChange={(e) => updateField('location_text', e.target.value)}
                placeholder={t.locationPlaceholder}
                className="w-full border border-gov-border rounded px-3 py-1.5 bg-white"
              />
            </div>

            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.descLabel}
              </label>
              <input
                required
                value={form.description}
                onChange={(e) => updateField('description', e.target.value)}
                placeholder={t.descPlaceholder}
                className="w-full border border-gov-border rounded px-3 py-1.5 bg-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.nameLabel}
              </label>
              <input
                required
                value={form.citizen_name}
                onChange={(e) => updateField('citizen_name', e.target.value)}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.phoneLabel}
              </label>
              <input
                required
                value={form.citizen_phone}
                onChange={(e) => updateField('citizen_phone', e.target.value)}
                placeholder={t.phonePlaceholder}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.aadhaarLabel}
              </label>
              <input
                value={form.citizen_aadhaar}
                onChange={(e) => updateField('citizen_aadhaar', e.target.value)}
                placeholder={t.aadhaarPlaceholder}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              />
            </div>
            <div>
              <label className="block font-semibold text-xs text-[#4A5568] mb-1">
                {t.addressLabel}
              </label>
              <input
                value={form.citizen_address}
                onChange={(e) => updateField('citizen_address', e.target.value)}
                placeholder={t.addressPlaceholder}
                className="w-full border border-gov-border rounded px-2.5 py-1.5 bg-white"
              />
            </div>
          </div>

          <CitizenLocationMap
            lat={form.latitude}
            lng={form.longitude}
            onChange={handleMapPick}
            onDetectGps={handleDetectGps}
            detectLabel={t.detectGps}
            openMapsLabel={t.openMaps}
            pinHint={t.pinHint}
          />

          <div className="flex justify-end pt-1">
            <button
              type="submit"
              disabled={submitting}
              className={`px-6 py-2.5 rounded font-semibold text-white text-sm ${
                effectiveOnline ? 'bg-[#0B2C5F] hover:bg-[#071E42]' : 'bg-[#D96B27] hover:bg-amber-700'
              }`}
            >
              {submitting ? t.submitting : effectiveOnline ? t.submitBtn : t.saveOfflineBtn}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
