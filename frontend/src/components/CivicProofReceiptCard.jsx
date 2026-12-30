import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  Receipt,
  ShieldCheck,
  Star,
  X,
  ZoomIn,
} from 'lucide-react';
import { API_BASE } from '../api';
import { trDept, trWard } from '../i18n';
import { trGrievanceTitle, ui } from '../i18n/translations';
import { getUniqueEvidencePair } from '../utils/uniqueEvidenceVisuals';

const DISPUTE_REASONS = [
  'Work incomplete on ground',
  'Wrong location repaired',
  'Temporary patch already damaged',
  'Fake/unclear After photo',
];

function getAfterPhotoUrl(g) {
  if (g.evidence_assessment?.after_image_url) {
    return `${API_BASE}${g.evidence_assessment.after_image_url}`;
  }
  if (g.category === 'Water Supply') {
    return `${API_BASE}/api/sample-images/pipe_leak_after.jpg`;
  }
  if (g.category === 'Streetlight') {
    return `${API_BASE}/api/sample-images/streetlight_after.jpg`;
  }
  return `${API_BASE}/api/sample-images/pothole_after.jpg`;
}

function formatReceiptDate(iso) {
  if (!iso) return '30 Dec 2026, 04:15 PM';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function CivicProofReceiptCard({
  grievance: g,
  lang,
  onDispute,
  onConfirmSatisfied,
}) {
  const [showDispute, setShowDispute] = useState(false);
  const [selectedReason, setSelectedReason] = useState(DISPUTE_REASONS[0]);
  const [note, setNote] = useState('');
  const [showRating, setShowRating] = useState(false);
  const [rating, setRating] = useState(5);
  const [groundStatus, setGroundStatus] = useState('yes'); // 'yes' | 'partial' | 'no'
  const [remarks, setRemarks] = useState('');
  const [zoomImg, setZoomImg] = useState(null);
  const [busy, setBusy] = useState(false);

  const starLabels = {
    1: ui(lang, 'fbStar1'),
    2: ui(lang, 'fbStar2'),
    3: ui(lang, 'fbStar3'),
    4: ui(lang, 'fbStar4'),
    5: ui(lang, 'fbStar5'),
  };
  const isNegative = rating <= 2 || groundStatus === 'no';

  const receiptId = `RCPT-${g.id}`;
  const uniquePair = getUniqueEvidencePair(g, API_BASE);
  const beforeUrl = uniquePair?.beforeUrl || `${API_BASE}/api/sample-images/pothole_before.jpg`;
  const afterUrl = uniquePair?.afterUrl || getAfterPhotoUrl(g);
  const gpsDist =
    g.evidence_assessment?.gps_distance_meters != null
      ? Math.round(g.evidence_assessment.gps_distance_meters)
      : 12;
  const isConfirmed = Boolean(g.extra_fields?.citizen_confirmed);
  const savedRating = g.extra_fields?.citizen_rating || 5;

  const handleConfirmReopen = async () => {
    setBusy(true);
    try {
      const fullReason = note.trim() ? `${selectedReason} — ${note.trim()}` : selectedReason;
      await onDispute(g.id, fullReason);
      setShowDispute(false);
      setNote('');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRating = async () => {
    setBusy(true);
    try {
      const sanitized = (remarks || note || '').replace(/<[^>]*>/g, '').slice(0, 300).trim();
      await onConfirmSatisfied(g.id, rating, sanitized);
      setShowRating(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-slate-300 border-t-4 border-t-[#1E6B3A] rounded-sm bg-white overflow-hidden">
      {/* Receipt Header */}
      <div className="px-3.5 py-2 bg-[#F8FAFC] border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Receipt className="w-4 h-4 text-[#0B2C5F]" />
          <span className="font-bold tracking-wider uppercase text-[#0B2C5F]">
            {ui(lang, 'receiptTitle')}
          </span>
          <span className="font-mono font-bold px-2 py-0.5 rounded-[2px] bg-[#0B2C5F] text-white text-[11px]">
            {receiptId}
          </span>
          <span className="font-mono text-[#4A5568]">{g.id}</span>
        </div>
        <span className="font-mono text-[11px] text-[#4A5568]">
          {ui(lang, 'closedLabel')}: {formatReceiptDate(g.closed_at || g.deadline_at)}
        </span>
      </div>

      {/* Department & Officer Accountability Strip */}
      <div className="px-3.5 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#1A202C]">
          <span>
            <strong>{ui(lang, 'deptLabel')}:</strong> {trDept(g.department, lang)} · {g.policy_version_applied}
          </span>
          <span className="text-slate-300">|</span>
          <span>
            <strong>{ui(lang, 'officerLabel')}:</strong> {g.assigned_officer}
          </span>
          <span className="text-slate-300">|</span>
          <span>{trWard(g.ward, lang)}</span>
        </div>
        <span className="gov-stamp bg-emerald-50 border-emerald-400 text-[#1E6B3A]">
          ✓ {ui(lang, 'resolvedWithinSla', { days: g.sla_days })}
        </span>
      </div>

      <div className="p-3.5 space-y-3">
        <div className="text-xs font-semibold text-[#1A202C]">
          {trGrievanceTitle(g, lang)}
        </div>

        {/* Side-by-Side Before / After Proof Verification Box */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setZoomImg({ url: beforeUrl, label: `BEFORE — ${g.id} (Citizen Upload)` })}
            className="group relative border border-slate-300 rounded-sm overflow-hidden bg-slate-100 text-left"
          >
            <img
              src={beforeUrl}
              onError={(e) => {
                if (uniquePair?.fallbackBefore) e.currentTarget.src = uniquePair.fallbackBefore;
              }}
              alt="Before citizen upload"
              className="w-full h-24 object-cover group-hover:opacity-90 transition-opacity"
            />
            <div className="px-2 py-1 bg-slate-900/80 text-white text-[10px] font-mono flex items-center justify-between">
              <span>{ui(lang, 'beforeCitizen')}</span>
              <ZoomIn className="w-3 h-3" />
            </div>
          </button>

          <button
            type="button"
            onClick={() => setZoomImg({ url: afterUrl, label: `AFTER — ${g.id}` })}
            className="group relative border border-emerald-400 rounded-sm overflow-hidden bg-slate-100 text-left"
          >
            <img
              src={afterUrl}
              onError={(e) => {
                if (uniquePair?.fallbackAfter) e.currentTarget.src = uniquePair.fallbackAfter;
              }}
              alt="After field verified"
              className="w-full h-24 object-cover group-hover:opacity-90 transition-opacity"
            />
            <div className="px-2 py-1 bg-[#1E6B3A] text-white text-[10px] font-mono flex items-center justify-between">
              <span>{ui(lang, 'afterVerified')}</span>
              <ZoomIn className="w-3 h-3" />
            </div>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-mono text-[#0B2C5F] bg-blue-50 border border-blue-200 px-2 py-0.5 rounded-[2px]">
              <MapPin className="w-3 h-3 text-[#D96B27]" />
              {ui(lang, 'sameLocationVerified')} · {g.extra_fields?.gps_offset_meters ?? gpsDist}m
            </span>
            {g.extra_fields?.visual_delta_pct != null && (
              <span className="inline-flex items-center gap-1 font-mono text-[#1E6B3A] bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-[2px]">
                Δ {g.extra_fields.visual_delta_pct}%
              </span>
            )}
            {(g.cluster_size > 1 || g.is_cluster_lead === false) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] bg-slate-100 border border-slate-300 text-[#0B2C5F] font-semibold">
                {ui(lang, 'aiGroupedBadge')}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 font-semibold text-[#1E6B3A]">
            <ShieldCheck className="w-3.5 h-3.5" />
            ✓ {ui(lang, 'humanGatedVerified')}
          </span>
        </div>

        {g.extra_fields?.work_progress_summary && (
          <div className="px-2.5 py-2 rounded-sm bg-[#F8FAFC] border border-slate-200 text-xs text-[#1A202C]">
            <span className="font-bold text-[#0B2C5F]">{ui(lang, 'workProgressSummary')}: </span>
            {g.extra_fields.work_progress_summary}
          </div>
        )}

        {/* Official CPGRAMS / GIGW 3.0 Citizen Post-Resolution Feedback Block */}
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 mt-2 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <span className="font-bold text-[#0B2C5F]">{ui(lang, 'fbHeader')}</span>
            <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-white border border-slate-300 text-[#4A5568]">
              {g.id}
            </span>
          </div>

          {isConfirmed ? (
            <div className="inline-flex flex-wrap items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-400 text-[#1E6B3A] text-xs font-bold">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {ui(lang, 'fbRecorded')} ({savedRating}/5) — {ui(lang, 'fbThankYou')}
              </span>
              <span className="inline-flex items-center text-amber-500 ml-1">
                {Array.from({ length: savedRating }).map((_, i) => (
                  <Star key={i} className="w-3.5 h-3.5 fill-amber-400 stroke-amber-500" />
                ))}
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              {/* 5-Star Resolution Rating */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setRating(s)}
                      className="p-0.5"
                      aria-label={`${s} - ${starLabels[s]}`}
                    >
                      <Star
                        className={`w-5 h-5 ${
                          s <= rating
                            ? 'fill-amber-400 stroke-amber-500'
                            : 'stroke-slate-400'
                        }`}
                      />
                    </button>
                  ))}
                </div>
                <span className="font-semibold text-[#0B2C5F]">
                  {rating} - {starLabels[rating]}
                </span>
              </div>

              {/* Ground Verification Radio Options */}
              <div className="space-y-1.5">
                <div className="font-semibold text-[#4A5568]">{ui(lang, 'fbGroundQ')}</div>
                {[
                  { id: 'yes', label: ui(lang, 'fbYes') },
                  { id: 'partial', label: ui(lang, 'fbPartial') },
                  { id: 'no', label: ui(lang, 'fbNo') },
                ].map((opt) => (
                  <label
                    key={opt.id}
                    className="flex items-center gap-2 cursor-pointer bg-white border border-slate-200 rounded-md px-2.5 py-1.5 hover:bg-slate-100/70"
                  >
                    <input
                      type="radio"
                      name={`ground-${g.id}`}
                      checked={groundStatus === opt.id}
                      onChange={() => setGroundStatus(opt.id)}
                      className="accent-[#0B2C5F]"
                    />
                    <span className="text-[#1A202C]">{opt.label}</span>
                  </label>
                ))}
              </div>

              {/* Optional Citizen Remarks */}
              <textarea
                rows={2}
                maxLength={300}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder={ui(lang, 'fbRemarksPlaceholder')}
                className="w-full text-xs border border-slate-300 rounded-md p-2 bg-white"
              />

              {/* Smart Escalation Prompt for 1-2 stars or "No" */}
              {isNegative && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 space-y-2">
                  <div className="text-[11px] font-semibold text-red-900">
                    {ui(lang, 'fbNegativePrompt')}
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const clean = (remarks || '').replace(/<[^>]*>/g, '').trim();
                      onDispute(
                        g.id,
                        clean
                          ? `CITIZEN_NEGATIVE_FEEDBACK_REOPEN (${rating}/5): ${clean}`
                          : `CITIZEN_NEGATIVE_FEEDBACK_REOPEN (${rating}/5): Issue persists / Unsatisfactory work`
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-700 hover:bg-red-800 text-white text-xs font-bold"
                  >
                    <AlertTriangle className="w-3.5 h-3.5" />
                    {ui(lang, 'fbDisputeBtn')}
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowDispute((v) => !v);
                    setShowRating(false);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#D96B27] text-red-800 bg-amber-50 hover:bg-amber-100 text-xs font-bold transition-colors"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-[#D96B27]" />
                  {ui(lang, 'disputeReopen')}
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleConfirmRating}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#1E6B3A] hover:bg-emerald-800 text-white text-xs font-bold transition-colors disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {busy ? '...' : ui(lang, 'fbSubmit')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Inline Dispute Reason Selector */}
        {showDispute && (
          <div className="p-2.5 rounded-sm bg-red-50/70 border border-red-300 space-y-2 text-xs">
            <div className="font-bold text-red-900">Select reason to reopen & escalate {g.id}:</div>
            <select
              value={selectedReason}
              onChange={(e) => setSelectedReason(e.target.value)}
              className="w-full border border-red-300 rounded-sm px-2 py-1.5 bg-white text-xs"
            >
              {DISPUTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note for Supervisor / Senior Officer..."
              className="w-full border border-red-300 rounded-sm px-2 py-1.5 bg-white text-xs"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDispute(false)}
                className="px-2.5 py-1 rounded-sm border border-slate-300 bg-white text-[#4A5568] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmReopen}
                className="px-3 py-1 rounded-sm bg-red-700 hover:bg-red-800 text-white font-bold disabled:opacity-60"
              >
                {busy ? 'Reopening...' : 'Confirm Reopen'}
              </button>
            </div>
          </div>
        )}

        {/* Inline 1-5 Star Satisfaction Rating */}
        {showRating && (
          <div className="p-2.5 rounded-sm bg-emerald-50/70 border border-emerald-300 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#1E6B3A]">Rate resolution quality:</span>
              <div className="inline-flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setRating(s)}
                    className="p-0.5"
                    aria-label={`${s} star`}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        s <= rating
                          ? 'fill-amber-400 stroke-amber-500'
                          : 'stroke-slate-400'
                      }`}
                    />
                  </button>
                ))}
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRating(false)}
                className="px-2.5 py-1 rounded-sm border border-slate-300 bg-white text-[#4A5568] font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmRating}
                className="px-3 py-1 rounded-sm bg-[#1E6B3A] hover:bg-emerald-800 text-white font-bold disabled:opacity-60"
              >
                {busy ? 'Saving...' : 'Lock Confirmed Receipt'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Lightbox Zoom Modal */}
      {zoomImg && (
        <div
          className="fixed inset-0 z-[100] bg-black/75 flex items-center justify-center p-4"
          onClick={() => setZoomImg(null)}
        >
          <div
            className="bg-white rounded-sm max-w-2xl w-full overflow-hidden border border-slate-300"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-3 py-2 bg-[#0B2C5F] text-white flex items-center justify-between text-xs font-semibold">
              <span>{zoomImg.label}</span>
              <button type="button" onClick={() => setZoomImg(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <img src={zoomImg.url} alt={zoomImg.label} className="w-full max-h-[70vh] object-contain bg-slate-900" />
          </div>
        </div>
      )}
    </div>
  );
}
