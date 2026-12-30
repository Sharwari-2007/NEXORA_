import React, { useEffect, useMemo, useRef, useState } from 'react';
import { get, set, del } from 'idb-keyval';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FilePlus2,
  History,
  Link2,
  Mic,
  MicOff,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Volume2,
  WifiOff,
  Zap,
} from 'lucide-react';
import { api, API_BASE } from '../api';
import { TEXT, trCat, trDept, trField, trLevel, trStatus, trWard } from '../i18n';
import { t as tr, trGrievanceTitle, ui } from '../i18n/translations';
import { maskAadhaarLocal, maskPhoneLocal } from './RegistrationForm';
import { CitizenLocationMap } from './NandedMaps';
import { buildStatusSpeech, buildVoiceConfirmation, getSpeechLang, speakText } from '../voice';
import { findMatchingCluster } from '../utils/clusterMatcher';
import { forwardGeocodeNanded, reverseGeocodeNanded } from '../utils/nandedGeocoder';
import { validateRealImageFile } from '../utils/imageValidator';
import CivicProofReceiptCard from './CivicProofReceiptCard';

const DRAFT_KEY = 'nivaaran_citizen_draft';
const DRAFT_LS_KEY = 'nivaaran_citizen_offline_draft_v1';
const LEGACY_DRAFT_LS_KEY = 'nivaaran_citizen_draft_ls';
const QUEUE_KEY = 'nivaaran_offline_queue';

function readDraftFromStorage() {
  try {
    const raw =
      localStorage.getItem(DRAFT_LS_KEY) || localStorage.getItem(LEGACY_DRAFT_LS_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore storage errors
  }
  return null;
}

function persistDraftBoth(draftObj) {
  set(DRAFT_KEY, draftObj);
  try {
    localStorage.setItem(DRAFT_LS_KEY, JSON.stringify(draftObj));
  } catch {
    // ignore storage errors
  }
}

function clearDraftBoth() {
  del(DRAFT_KEY);
  try {
    localStorage.removeItem(DRAFT_LS_KEY);
    localStorage.removeItem(LEGACY_DRAFT_LS_KEY);
  } catch {
    // ignore storage errors
  }
}

const INITIAL_FORM = {
  title: '',
  description: '',
  category: 'Pothole',
  ward: 'Ward 12 - Vazirabad',
  geo_grid: '19.16N-77.31E',
  location_text: '',
  latitude: 19.1663,
  longitude: 77.3104,
  before_photo_url: '',
  before_photo_base64: '',
  before_photo_filename: '',
  before_photo_meta: '',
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
  onEditProfile,
  grievances,
  systemState,
  effectiveOnline,
  offlineQueue,
  setOfflineQueue,
  onRefresh,
  notify,
}) {
  const citizenProfile = userSession?.profile || {
    name: 'Verified Citizen',
    mobile: userSession?.identifier || '9823456710',
    aadhaar: '4512-8890-4821',
    address: 'Ward 12, Nanded',
    district: 'Nanded',
    state: 'Maharashtra',
  };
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
  const [sampleAutoFilled, setSampleAutoFilled] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [voiceSupported, setVoiceSupported] = useState(true);
  const recognitionRef = useRef(null);
  const [matchedCluster, setMatchedCluster] = useState(null);
  const [savedDraftCluster, setSavedDraftCluster] = useState(null);
  const [savedDraftObj, setSavedDraftObj] = useState(null);
  const [dismissedClusterIds, setDismissedClusterIds] = useState([]);
  const [linkingCluster, setLinkingCluster] = useState(false);
  const [mergedBanner, setMergedBanner] = useState(null);
  const [photoError, setPhotoError] = useState(null);
  const [mapZoom, setMapZoom] = useState(14);
  const [detectedAddress, setDetectedAddress] = useState('');
  const [mapQuery, setMapQuery] = useState('');
  const [geoStatus, setGeoStatus] = useState('idle'); // 'idle' | 'searching' | 'found' | 'not_found'
  const skipNextForwardGeoRef = useRef(false);

  const activeRules = systemState?.active_policy?.rules || {};
  const currentCatRule = activeRules[form.category] || {
    department: 'Public Works',
    sla_days: 5,
    required_fields: [],
  };

  useEffect(() => {
    const parsed = readDraftFromStorage();
    if (parsed && (parsed.title || parsed.description || parsed.location_text || parsed.ward)) {
      setHasSavedDraft(true);
      setDraftSavedAt(parsed._savedAt || null);
      setSavedDraftObj(parsed);
      return;
    }
    get(DRAFT_KEY).then((d) => {
      if (d && (d.title || d.description || d.location_text || d.ward)) {
        setHasSavedDraft(true);
        setDraftSavedAt(d._savedAt || null);
        setSavedDraftObj(d);
      }
    });
  }, []);

  // Debounced (350ms) Proactive Draft-to-Cluster Detection Engine
  useEffect(() => {
    const timer = setTimeout(() => {
      const match = findMatchingCluster({
        title: form.title,
        description: form.description,
        location_text: form.location_text,
        ward: form.ward,
        category: form.category,
        grievances,
      });
      setMatchedCluster(match);
      if (match?.primary?.id && (form.title || form.description || form.location_text)) {
        const currentStored = readDraftFromStorage();
        if (currentStored && currentStored.detectedClusterId !== match.primary.id) {
          const updated = { ...currentStored, detectedClusterId: match.primary.id };
          persistDraftBoth(updated);
          setSavedDraftObj(updated);
        }
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [form.title, form.description, form.location_text, form.ward, form.category, grievances]);

  // Also scan saved offline draft for active cluster match
  useEffect(() => {
    if (!savedDraftObj) {
      setSavedDraftCluster(null);
      return;
    }
    const match = findMatchingCluster({
      title: savedDraftObj.title,
      description: savedDraftObj.description,
      location_text: savedDraftObj.location_text,
      ward: savedDraftObj.ward,
      category: savedDraftObj.category,
      grievances,
    });
    setSavedDraftCluster(match);
  }, [savedDraftObj, grievances]);

  useEffect(() => {
    if (userSession?.channel === 'sms' && userSession?.identifier) {
      setForm((prev) =>
        prev.citizen_phone ? prev : { ...prev, citizen_phone: userSession.identifier }
      );
    }
  }, [userSession]);

  const myReporterId = (
    userSession?.identifier ||
    citizenProfile.mobile ||
    '9822001110'
  ).trim();
  const isDemoCitizen =
    myReporterId === '9822001110' ||
    myReporterId === 'citizen@nivaaran.gov.in' ||
    myReporterId === 'citizen';

  const myGrievances = useMemo(() => {
    if (isDemoCitizen) return grievances;
    return grievances.filter(
      (g) =>
        (g.reporter_id && g.reporter_id === myReporterId) ||
        g.citizen_phone === citizenProfile.mobile ||
        g.reporters?.some((r) => r.reporter_id === myReporterId)
    );
  }, [grievances, myReporterId, isDemoCitizen, citizenProfile.mobile]);

  const filteredGrievances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return myGrievances;
    return myGrievances.filter(
      (g) =>
        g.id.toLowerCase().includes(q) ||
        g.title.toLowerCase().includes(q) ||
        g.category.toLowerCase().includes(q) ||
        g.department.toLowerCase().includes(q) ||
        g.ward.toLowerCase().includes(q) ||
        g.status.toLowerCase().includes(q)
    );
  }, [myGrievances, searchQuery]);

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
      const draftObj = {
        ...next,
        detectedClusterId: matchedCluster?.primary?.id || null,
        _savedAt: savedAt,
      };
      persistDraftBoth(draftObj);
      setSavedDraftObj(draftObj);
      setDraftSavedAt(savedAt);
      setHasSavedDraft(true);
      return next;
    });
  };

  const handleProblemPhotoFile = async (file) => {
    if (!file) return;
    try {
      const validated = await validateRealImageFile(file);
      setForm((prev) => {
        const next = {
          ...prev,
          before_photo_base64: validated.dataUrl,
          before_photo_url: '',
          before_photo_filename: file.name,
          before_photo_meta: `${file.name} (${validated.width}×${validated.height}, ${validated.sizeKb} KB · dHash:${validated.dhash.slice(0, 6)})`,
        };
        const savedAt = new Date().toLocaleTimeString();
        persistDraftBoth({ ...next, _savedAt: savedAt });
        setDraftSavedAt(savedAt);
        setHasSavedDraft(true);
        return next;
      });
      setSampleAutoFilled(false);
      setPhotoError(null);
    } catch (err) {
      setPhotoError(err.message);
      notify('error', err.message);
    }
  };

  const SAMPLE_PRESETS = {
    pothole: {
      url: '/api/sample-images/pair1_before_pothole.jpg',
      category: 'Pothole',
      ward: 'Ward 12 - Vazirabad',
      geo_grid: '19.16N-77.31E',
      latitude: 19.1663,
      longitude: 77.3104,
      en: {
        meta: 'Sample: Nanded Pothole Before',
        title: 'Deep asphalt pothole damaging vehicles near Vazirabad Chowk',
        location_text: 'Main Station Road, Near Vazirabad Bus Stop, Nanded',
        description:
          'Large 3-foot wide waterlogged pothole in the middle lane causing severe traffic congestion and two-wheeler accidents.',
        nearest_landmark: 'Opposite Old Post Office, Vazirabad',
      },
      mr: {
        meta: 'नमुना: नांदेड खड्डा (पूर्वीचा)',
        title: 'वझीराबाद चौकाजवळ वाहनांचे नुकसान करणारा खोल डांबरी खड्डा',
        location_text: 'मुख्य स्टेशन रोड, वझीराबाद बस स्टॉपजवळ, नांदेड',
        description:
          'मधल्या लेनमध्ये ३ फूट रुंद पाण्याने भरलेला खड्डा असून त्यामुळे वाहतूक कोंडी व दुचाकी अपघात होत आहेत.',
        nearest_landmark: 'जुन्या पोस्ट ऑफिससमोर, वझीराबाद',
      },
      hi: {
        meta: 'नमूना: नांदेड़ गड्ढा (पहले)',
        title: 'वजीराबाद चौक के पास वाहनों को नुकसान पहुँचाने वाला गहरा गड्ढा',
        location_text: 'मुख्य स्टेशन रोड, वजीराबाद बस स्टॉप के पास, नांदेड़',
        description:
          'बीच की लेन में 3 फुट चौड़ा जलभरा गड्ढा है जिससे भारी ट्रैफिक जाम और दोपहिया दुर्घटनाएं हो रही हैं।',
        nearest_landmark: 'पुराने डाकघर के सामने, वजीराबाद',
      },
    },
    pipe: {
      url: '/api/sample-images/pair3_before_water_pipe.jpg',
      category: 'Water Supply',
      ward: 'Ward 8 - Taroda Naka',
      geo_grid: '19.18N-77.33E',
      latitude: 19.1815,
      longitude: 77.3322,
      en: {
        meta: 'Sample: Burst Water Pipe Before',
        title: 'Burst municipal water supply pipeline flooding Taroda Naka road',
        location_text: 'Taroda Naka Junction, Corner Valve Line, Nanded',
        description:
          'Pressurized drinking water pipe joint ruptured since morning, wasting clean water and eroding the road edge.',
        nearest_landmark: 'Beside Taroda Naka Water Tank Gate',
      },
      mr: {
        meta: 'नमुना: फुटलेली पाईपलाईन (पूर्वीचा)',
        title: 'तरोडा नाका रस्त्यावर पाणी साचवणारी फुटलेली महापालिका पाईपलाईन',
        location_text: 'तरोडा नाका चौक, कोपरा व्हॉल्व्ह लाईन, नांदेड',
        description:
          'सकाळपासून पिण्याच्या पाण्याच्या पाईपचा सांधा फुटल्याने स्वच्छ पाणी वाया जात असून रस्त्याची कडा खचली आहे.',
        nearest_landmark: 'तरोडा नाका पाण्याच्या टाकीच्या गेटजवळ',
      },
      hi: {
        meta: 'नमूना: फटी पाइपलाइन (पहले)',
        title: 'तरोडा नाका सड़क पर जलभराव करने वाली फटी जल आपूर्ति पाइपलाइन',
        location_text: 'तरोडा नाका चौक, कॉर्नर वाल्व लाइन, नांदेड़',
        description:
          'सुबह से पेयजल पाइप का जोड़ फटने से साफ पानी बह रहा है और सड़क का किनारा कट गया है।',
        nearest_landmark: 'तरोडा नाका पानी की टंकी के गेट के पास',
      },
    },
  };

  const handleSelectSampleBefore = (presetKey) => {
    const preset = SAMPLE_PRESETS[presetKey];
    if (!preset) return;
    const loc = preset[lang] || preset.en;
    const reqFields = (activeRules[preset.category]?.required_fields) || [];
    setForm((prev) => {
      const nextExtra = { ...prev.extra_fields };
      if (reqFields.includes('nearest_landmark') || preset.category === 'Pothole' || preset.category === 'Water Supply') {
        nextExtra.nearest_landmark = loc.nearest_landmark;
      }
      const next = {
        ...prev,
        title: loc.title,
        category: preset.category,
        ward: preset.ward,
        geo_grid: preset.geo_grid,
        latitude: preset.latitude,
        longitude: preset.longitude,
        location_text: loc.location_text,
        description: loc.description,
        before_photo_url: preset.url,
        before_photo_base64: '',
        before_photo_meta: loc.meta,
        extra_fields: nextExtra,
      };
      const savedAt = new Date().toLocaleTimeString();
      set(DRAFT_KEY, { ...next, _savedAt: savedAt });
      setDraftSavedAt(savedAt);
      setHasSavedDraft(true);
      return next;
    });
    setSampleAutoFilled(true);
    setPhotoError(null);
  };

  const handleClearFormAll = async () => {
    clearDraftBoth();
    setForm(INITIAL_FORM);
    setHasSavedDraft(false);
    setDraftSavedAt(null);
    setSavedDraftObj(null);
    setSavedDraftCluster(null);
    setSampleAutoFilled(false);
  };

  const handleRemoveBeforePhoto = () => {
    setForm((prev) => {
      const next = {
        ...prev,
        before_photo_url: '',
        before_photo_base64: '',
        before_photo_meta: '',
      };
      set(DRAFT_KEY, { ...next, _savedAt: new Date().toLocaleTimeString() });
      return next;
    });
  };

  const handleLocateStreet = async (overrideQuery) => {
    const q = (overrideQuery ?? form.location_text ?? '').trim();
    if (q.length < 3) return;
    setMapQuery(q);
    setGeoStatus('searching');
    const result = await forwardGeocodeNanded(q);
    if (result) {
      skipNextForwardGeoRef.current = true;
      setForm((prev) => {
        const next = {
          ...prev,
          latitude: result.lat,
          longitude: result.lng,
          ward: result.ward && WARD_GRIDS[result.ward] ? result.ward : prev.ward,
          geo_grid: result.geo_grid || prev.geo_grid,
        };
        const savedAt = new Date().toLocaleTimeString();
        const draftObj = { ...next, _savedAt: savedAt };
        persistDraftBoth(draftObj);
        setSavedDraftObj(draftObj);
        setDraftSavedAt(savedAt);
        setHasSavedDraft(true);
        return next;
      });
      setMapZoom(17);
      setDetectedAddress(result.label);
      setMapQuery(result.label);
      setGeoStatus('found');
    } else {
      setGeoStatus('not_found');
    }
  };

  // 450ms debounced forward geocoding while typing Location / Street
  useEffect(() => {
    const q = (form.location_text || '').trim();
    if (q.length < 4) return;
    if (skipNextForwardGeoRef.current) {
      skipNextForwardGeoRef.current = false;
      return;
    }
    const timer = setTimeout(() => {
      handleLocateStreet(q);
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.location_text]);

  const handleMapPick = async (lat, lng, shouldReverseGeocode = false) => {
    setForm((prev) => {
      const next = { ...prev, latitude: lat, longitude: lng };
      const savedAt = new Date().toLocaleTimeString();
      const draftObj = { ...next, _savedAt: savedAt };
      persistDraftBoth(draftObj);
      setSavedDraftObj(draftObj);
      setDraftSavedAt(savedAt);
      setHasSavedDraft(true);
      return next;
    });
    setMapZoom(17);
    if (shouldReverseGeocode) {
      setGeoStatus('searching');
      const rev = await reverseGeocodeNanded(lat, lng);
      if (rev) {
        skipNextForwardGeoRef.current = true;
        setDetectedAddress(rev.label);
        setGeoStatus('found');
        setForm((prev) => ({
          ...prev,
          location_text: rev.label,
          ward: rev.ward && WARD_GRIDS[rev.ward] ? rev.ward : prev.ward,
          geo_grid: rev.geo_grid || prev.geo_grid,
        }));
      }
    }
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
    let saved = readDraftFromStorage();
    if (!saved) saved = await get(DRAFT_KEY);
    if (saved) {
      const { _savedAt, detectedClusterId, ...rest } = saved;
      setForm({ ...INITIAL_FORM, ...rest });
      setSavedDraftObj(saved);
      // Immediately scan resumed draft for active cluster
      const match = findMatchingCluster({ ...rest, grievances });
      setMatchedCluster(match);
      if (match?.primary?.id) {
        setDismissedClusterIds((prev) => prev.filter((id) => id !== match.primary.id));
      }
      notify('success', `${t.draftSavedAt} ${_savedAt || ''}`);
    } else {
      notify('warning', 'No saved draft found yet.');
    }
  };

  const handleClearDraft = async () => {
    clearDraftBoth();
    setForm(INITIAL_FORM);
    setHasSavedDraft(false);
    setDraftSavedAt(null);
    setSavedDraftObj(null);
    setSavedDraftCluster(null);
    setSampleAutoFilled(false);
  };

  const handleLinkToActiveCluster = async (clusterMatch, sourceData, source = 'form', queueKeyToRemove = null) => {
    const primaryId = clusterMatch?.primary?.id;
    if (!primaryId) return;
    const idempotencyKey =
      sourceData?.idempotency_key ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `link-${Date.now()}-${Math.random().toString(36).slice(2)}`);

    if (!effectiveOnline) {
      notify(
        'warning',
        `Offline: Cluster target ${primaryId} saved on device. Connect to sync your corroborating report.`
      );
      return;
    }

    setLinkingCluster(true);
    try {
      await api.linkToCluster(primaryId, {
        idempotency_key: idempotencyKey,
        title: sourceData?.title || '',
        description: sourceData?.description || '',
        category: sourceData?.category || clusterMatch.primary.category,
        ward: sourceData?.ward || clusterMatch.primary.ward,
        geo_grid: sourceData?.geo_grid || clusterMatch.primary.geo_grid,
        location_text: sourceData?.location_text || clusterMatch.primary.location_text,
        latitude: sourceData?.latitude ?? clusterMatch.primary.latitude,
        longitude: sourceData?.longitude ?? clusterMatch.primary.longitude,
        before_photo_url: sourceData?.before_photo_url || '',
        before_photo_base64: sourceData?.before_photo_base64 || '',
        before_photo_filename: sourceData?.before_photo_filename || '',
        citizen_name: citizenProfile.name || 'Verified Citizen',
        citizen_phone: citizenProfile.mobile || '9823456710',
        citizen_aadhaar: citizenProfile.aadhaar || '0000-0000-0000',
        citizen_address:
          [citizenProfile.address, citizenProfile.district, citizenProfile.state]
            .filter(Boolean)
            .join(', ') || 'Nanded',
        source,
      });

      if (queueKeyToRemove) {
        const nextQueue = offlineQueue.filter((q) => q.idempotency_key !== queueKeyToRemove);
        await set(QUEUE_KEY, nextQueue);
        setOfflineQueue(nextQueue);
      }

      clearDraftBoth();
      setForm(INITIAL_FORM);
      setHasSavedDraft(false);
      setDraftSavedAt(null);
      setSavedDraftObj(null);
      setSavedDraftCluster(null);
      setSampleAutoFilled(false);
      setDismissedClusterIds([]);

      notify(
        'success',
        `Linked to Active Cluster ${primaryId}! You will receive live SLA updates without creating municipal backlog.`
      );
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setLinkingCluster(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const hasPhoto = Boolean(form.before_photo_base64 || form.before_photo_url);
    if (!hasPhoto) {
      const msg =
        "Registration Blocked: Baseline 'Before' photo evidence of the affected area is mandatory so the Field Officer can verify and compare repair work upon completion.";
      setPhotoError(msg);
      notify('error', msg);
      return;
    }
    setPhotoError(null);

    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;

    const payload = {
      ...form,
      citizen_name: citizenProfile.name || 'Verified Citizen',
      citizen_phone: citizenProfile.mobile || '9823456710',
      citizen_aadhaar: citizenProfile.aadhaar || '0000-0000-0000',
      citizen_address:
        [citizenProfile.address, citizenProfile.district, citizenProfile.state]
          .filter(Boolean)
          .join(', ') || 'Nanded',
      reporter_id: myReporterId,
      idempotency_key: idempotencyKey,
    };

    if (!effectiveOnline) {
      const queuedItem = {
        ...payload,
        queued_at: new Date().toISOString(),
        status_label: t.pendingSync,
      };
      const nextQueue = [...offlineQueue, queuedItem];
      await set(QUEUE_KEY, nextQueue);
      setOfflineQueue(nextQueue);
      clearDraftBoth();
      setForm(INITIAL_FORM);
      setHasSavedDraft(false);
      notify('warning', `${t.pendingSync} (${idempotencyKey.slice(0, 8)})`);
      return;
    }

    setSubmitting(true);
    try {
      const created = await api.createGrievance(payload);
      clearDraftBoth();
      setForm(INITIAL_FORM);
      setHasSavedDraft(false);
      setSampleAutoFilled(false);
      if (created.merged_into_master) {
        setMergedBanner(created.merge_message);
        notify('info', created.merge_message);
      } else {
        setMergedBanner(null);
        notify(
          created.quarantined_directives?.length > 0 ? 'warning' : 'success',
          `${created.id} — ${trStatus(created.status, lang)}`
        );
      }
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

  const handleDisputeFromReceipt = async (grievanceId, reason) => {
    try {
      const res = await api.disputeGrievance(grievanceId, reason);
      notify(
        'warning',
        `${res.id} disputed & reopened — escalated to ${trLevel(res.escalation_level, lang)} and moved to top of Officer Workbench.`
      );
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleConfirmSatisfied = async (grievanceId, rating, note) => {
    try {
      await api.confirmSatisfied(grievanceId, rating, note);
      notify('success', `RCPT-${grievanceId} locked as CITIZEN CONFIRMED (${rating}/5 stars).`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const closedReceipts = useMemo(
    () =>
      myGrievances.filter((g) => g.status === 'Closed' && !g.parent_incident_id),
    [myGrievances]
  );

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
                <span>{tr(lang, 'telemetry.badge')}</span>
                <span>·</span>
                <span>{tr(lang, 'activePolicy')} {systemState?.active_policy_version || 'V1'}</span>
              </div>
              <h2 className="text-[15px] font-bold leading-snug tracking-tight pt-1">
                {tr(lang, 'telemetry.heading')}
              </h2>
              <p className="text-xs text-slate-200">
                {tr(lang, 'telemetry.sub')}
              </p>
            </div>
          </div>

          {/* Live Ward Telemetry Grid (2x2 crisp rounded-sm cells) */}
          <div className="flex-1 p-4 bg-[#F8FAFC] flex flex-col justify-between">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  {tr(lang, 'telemetry.activeTickets')}
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B2C5F]">
                  {grievances.filter((g) => g.status !== 'Closed' && g.status !== 'Duplicate').length}
                </div>
                <div className="text-[10px] font-mono text-[#1E6B3A] mt-0.5">
                  {grievances.filter((g) => g.status === 'Duplicate').length} {tr(lang, 'telemetry.linkedDupes')}
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  {tr(lang, 'telemetry.medianSla')}
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#0B2C5F]">
                  {tr(lang, 'telemetry.daysUnit')}
                </div>
                <div className="text-[10px] font-mono text-[#4A5568] mt-0.5">
                  {tr(lang, 'activePolicy')} {systemState?.active_policy_version || 'V1'} · {tr(lang, 'telemetry.policyActive')}
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  {tr(lang, 'telemetry.escalations')}
                </div>
                <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-[#D96B27]">
                  {
                    grievances.filter(
                      (g) =>
                        g.status.includes('Critical') ||
                        g.status.includes('Disputed') ||
                        g.reopened_count > 0 ||
                        g.escalation_level !== 'Duty Officer' ||
                        g.tasks?.some((tk) => tk.loop_detected || tk.status === 'Blocked')
                    ).length
                  }
                </div>
                <div className="text-[10px] font-mono text-[#D96B27] mt-0.5">
                  {tr(lang, 'telemetry.monitored')}
                </div>
              </div>

              <div className="bg-white border border-slate-300 rounded-sm p-3">
                <div className="text-[10px] uppercase tracking-wider font-semibold text-[#4A5568]">
                  {tr(lang, 'telemetry.photoAudit')}
                </div>
                <div className="mt-1.5 text-xl font-bold font-mono tabular-nums text-[#1E6B3A]">
                  100%
                </div>
                <div className="text-[10px] font-mono text-[#1E6B3A] mt-0.5">
                  {tr(lang, 'telemetry.humanGated')}
                </div>
              </div>
            </div>

            <div className="pt-3 flex items-center justify-between text-[10px] font-mono text-[#4A5568] border-t border-slate-200 mt-3">
              <span>{tr(lang, 'telemetry.helpline')}</span>
              <span>{tr(lang, 'telemetry.ledger')}</span>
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
                            {g.sla_days}{t.daysShort} {t.sla}
                          </span>
                          {(g.report_count > 1 || g.cluster_size > 1) && (
                            <span className="gov-stamp bg-blue-50 border-blue-400 text-[#0B2C5F]">
                              Combined Reports: {Math.max(g.report_count || 1, g.cluster_size || 1)}
                            </span>
                          )}
                          {(g.cluster_size > 1 || g.is_cluster_lead === false) && (
                            <span className="gov-stamp bg-slate-100 border-slate-300 text-[#0B2C5F]">
                              AI Grouped • 48h Ward Cluster
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-xs text-[#1A202C] mt-1 truncate">
                          {trGrievanceTitle(g, lang)}
                        </div>
                        {g.before_photo_url && (
                          <div className="mt-1 inline-flex items-center gap-1.5 text-[10px] font-mono text-[#1E6B3A]">
                            <img
                              src={`${API_BASE}${g.before_photo_url}`}
                              alt="Before"
                              className="w-7 h-5 object-cover rounded-[2px] border border-slate-300"
                            />
                            <span className="inline-flex items-center gap-0.5 font-semibold">
                              <Camera className="w-3 h-3" />
                              {tr(lang, 'photo.photoAttachedBadge')}
                            </span>
                          </div>
                        )}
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

      {/* Civic Proof Receipts Strip (Closed / Verified Tickets with Dispute & Confirm) */}
      {closedReceipts.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0B2C5F] uppercase tracking-wide flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[#1E6B3A]" />
              <span>{ui(lang, 'civicProofReceipts')} ({closedReceipts.length})</span>
            </h2>
            <span className="text-[11px] font-mono text-[#4A5568]">
              Click any Before / After photo to zoom · Dispute escalates immediately
            </span>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {closedReceipts.slice(0, 4).map((rc) => (
              <CivicProofReceiptCard
                key={rc.id}
                grievance={rc}
                lang={lang}
                onDispute={handleDisputeFromReceipt}
                onConfirmSatisfied={handleConfirmSatisfied}
              />
            ))}
          </div>
        </div>
      )}

      {/* Offline Queue Banner (when items queued offline) */}
      {offlineQueue.length > 0 && (
        <div className="gov-card p-3.5 border-l-4 border-l-[#D96B27]">
          <div className="flex items-center gap-2 text-xs font-bold text-[#D96B27] mb-1.5">
            <WifiOff className="w-3.5 h-3.5" />
            <span>
              {t.pendingSync} ({offlineQueue.length})
            </span>
          </div>
          <ul className="space-y-1.5 text-xs">
            {offlineQueue.map((item) => (
              <li
                key={item.idempotency_key}
                className="bg-amber-50 border border-amber-200 rounded px-2.5 py-2 flex flex-wrap items-center justify-between gap-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium truncate">{item.title}</div>
                  <div className="text-[11px] text-[#4A5568] font-mono">
                    Key: {item.idempotency_key.slice(0, 8)} · {item.ward} · {item.category}
                  </div>
                </div>
                <span className="text-[11px] font-mono text-amber-900">
                  Queued for auto-sync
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

        {/* Permanently Visible Offline Draft Resume Bar */}
        <div className="mb-3 px-3 py-2 rounded-sm bg-amber-50/80 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-amber-950">
            {draftSavedAt
              ? `${t.draftSavedAt} ${draftSavedAt} (saved offline on device)`
              : 'Offline Draft Auto-Save Active — keystrokes saved automatically'}
            {!(form.before_photo_base64 || form.before_photo_url) && (hasSavedDraft || form.title || form.description) && (
              <span className="ml-2 inline-block px-1.5 py-0.5 rounded-[2px] bg-red-100 border border-red-400 text-red-900 font-mono text-[10px] font-bold">
                INCOMPLETE DRAFT (Photo Required)
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResumeDraft}
              className="px-2.5 py-1 bg-white border border-amber-400 text-amber-950 rounded-sm font-semibold hover:bg-amber-100"
            >
              {t.resumeDraft}
            </button>
            <button
              type="button"
              onClick={handleClearFormAll}
              className="text-red-700 hover:underline font-semibold"
            >
              {t.clear}
            </button>
          </div>
        </div>

        {/* Read-Only Verified Citizen Profile Banner (Zero Re-Typing!) */}
        <div className="mb-4 px-3.5 py-2.5 rounded-sm bg-emerald-50/80 border border-emerald-300 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#1A202C]">
            <CheckCircle2 className="w-4 h-4 text-[#1E6B3A] shrink-0" />
            <span className="font-bold text-[#1E6B3A]">{ui(lang, 'verifiedProfile')}:</span>
            <span className="font-semibold">{citizenProfile.name}</span>
            <span>·</span>
            <span className="font-mono">{maskPhoneLocal(citizenProfile.mobile)}</span>
            <span>·</span>
            <span className="font-mono">{maskAadhaarLocal(citizenProfile.aadhaar)}</span>
            <span>·</span>
            <span>{citizenProfile.district || 'Nanded'}</span>
            <span className="gov-stamp bg-white border-emerald-400 text-[#1E6B3A]">
              {ui(lang, 'piiAutoMasked')}
            </span>
          </div>
          {onEditProfile && (
            <button
              type="button"
              onClick={onEditProfile}
              className="text-[#0B2C5F] font-bold underline hover:text-[#D96B27]"
            >
              [{ui(lang, 'editProfile')}]
            </button>
          )}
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
          {mergedBanner && (
            <div className="p-3 rounded-sm bg-blue-50 border-2 border-[#0B2C5F] text-[#0B2C5F] text-xs font-semibold flex items-start justify-between gap-2">
              <span>{mergedBanner}</span>
              <button
                type="button"
                onClick={() => setMergedBanner(null)}
                className="underline text-[11px] shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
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
              <div className="flex items-center gap-1.5">
                <input
                  required
                  value={form.location_text}
                  onChange={(e) => updateField('location_text', e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleLocateStreet();
                    }
                  }}
                  placeholder="e.g., Taroda Naka Junction, Vazirabad Bus Stop..."
                  className="flex-1 border border-gov-border rounded-sm px-3 py-1.5 bg-white focus:outline-none focus:border-[#0B2C5F]"
                />
                <button
                  type="button"
                  onClick={() => handleLocateStreet()}
                  className="px-2.5 py-1.5 rounded-sm bg-[#0B2C5F] text-white text-xs font-semibold hover:bg-[#071E42] shrink-0"
                >
                  {geoStatus === 'searching' ? ui(lang, 'locating') : ui(lang, 'locateOnMap')}
                </button>
              </div>
              {geoStatus === 'found' && detectedAddress && (
                <div className="text-[11px] text-[#1E6B3A] mt-0.5 truncate">
                  Pinned: {detectedAddress}
                </div>
              )}
              {geoStatus === 'not_found' && (
                <div className="text-[11px] text-amber-800 mt-0.5">
                  No exact match found — click or drag the pin directly on the map.
                </div>
              )}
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

          {/* Attach Problem Photo (Before Evidence — STRICTLY MANDATORY) */}
          <div
            className={`rounded-sm p-3 space-y-2 transition-colors ${
              photoError
                ? 'border-2 border-red-600 bg-red-50/70'
                : 'border border-slate-300 bg-[#F8FAFC]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-[#0B2C5F] inline-flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5" />
                <span>
                  {ui(lang, 'beforePhotoMandatory')} <span className="text-red-700">*</span>
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectSampleBefore('pothole')}
                  className="text-[11px] px-2 py-0.5 rounded-sm border border-[#0B2C5F] text-[#0B2C5F] bg-white hover:bg-blue-50 font-semibold"
                >
                  {tr(lang, 'photo.samplePothole')}
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectSampleBefore('pipe')}
                  className="text-[11px] px-2 py-0.5 rounded-sm border border-[#0B2C5F] text-[#0B2C5F] bg-white hover:bg-blue-50 font-semibold"
                >
                  {tr(lang, 'photo.samplePipe')}
                </button>
                <button
                  type="button"
                  onClick={handleClearFormAll}
                  className="text-[11px] px-2 py-0.5 rounded-sm border border-red-300 text-red-700 bg-white hover:bg-red-50 font-semibold"
                >
                  {t.clear}
                </button>
              </div>
            </div>

            {photoError && (
              <div className="p-2 rounded-sm bg-red-100 border border-red-400 text-red-900 text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 text-red-700" />
                <span>{photoError}</span>
              </div>
            )}

            {sampleAutoFilled && (
              <div className="text-[11px] px-2.5 py-1 rounded-sm bg-emerald-50 border border-emerald-300 text-[#1E6B3A] font-medium">
                {lang === 'mr'
                  ? 'नमुना फोटोवरून तक्रारीचा तपशील स्वयं-भरला आहे (बदलण्यायोग्य).'
                  : lang === 'hi'
                  ? 'नमूना फ़ोटो से शिकायत का विवरण स्वतः भर दिया गया है (संपादन योग्य)।'
                  : 'Demo case details auto-filled from sample photo (editable).'}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <input
                type="file"
                accept="image/*"
                onChange={(e) => handleProblemPhotoFile(e.target.files?.[0])}
                className="text-xs"
              />
              {(form.before_photo_base64 || form.before_photo_url) && (
                <div className="flex items-center gap-2 bg-white border border-slate-300 rounded-sm px-2 py-1">
                  <img
                    src={
                      form.before_photo_base64 || `${API_BASE}${form.before_photo_url}`
                    }
                    alt="Problem preview"
                    className="w-12 h-9 object-cover rounded-[2px] border border-slate-200"
                  />
                  <span className="text-[11px] font-mono text-[#1A202C]">
                    {form.before_photo_meta || tr(lang, 'photo.attachedTag')}
                  </span>
                  <button
                    type="button"
                    onClick={handleRemoveBeforePhoto}
                    className="text-[11px] text-red-700 hover:underline inline-flex items-center gap-0.5 ml-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    {tr(lang, 'photo.remove')}
                  </button>
                </div>
              )}
            </div>
          </div>

          <CitizenLocationMap
            lat={form.latitude}
            lng={form.longitude}
            locationQuery={mapQuery || form.location_text}
            detectedAddress={detectedAddress}
            onDetectGps={handleDetectGps}
            detectLabel={t.detectGps}
            openMapsLabel={ui(lang, 'openFullGoogleMaps')}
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
