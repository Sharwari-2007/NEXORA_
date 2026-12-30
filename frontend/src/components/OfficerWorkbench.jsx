import React, { useState } from 'react';
import {
  AlertOctagon,
  ArrowRightLeft,
  Camera,
  CheckCircle2,
  Lock,
  Upload,
} from 'lucide-react';
import { api } from '../api';
import { TEXT, trDept, trLevel, trStatus, trVerdict, trWard } from '../i18n';
import { EvidenceGpsMap } from './NandedMaps';

const DEPARTMENTS = [
  'Public Works',
  'Road Inspection',
  'Water Supply',
  'Sanitation & Drainage',
  'Monsoon Drainage Taskforce',
  'Electricity',
  'Road Repairs',
];

export default function OfficerWorkbench({ lang, grievances, onRefresh, notify }) {
  const t = TEXT[lang].officer;
  const [transferTarget, setTransferTarget] = useState({});
  const [transferProgress, setTransferProgress] = useState({});
  const [evidenceModalCase, setEvidenceModalCase] = useState(null);
  const [customBefore, setCustomBefore] = useState(null);
  const [customAfter, setCustomAfter] = useState(null);
  const [busy, setBusy] = useState(false);

  const openCases = grievances.filter((g) => g.status !== 'Duplicate');

  const handleTaskStatus = async (taskId, status) => {
    try {
      const res = await api.updateTaskStatus(taskId, status);
      notify(
        'success',
        `${taskId} → ${trStatus(status, lang)}` +
          (res.unblocked_tasks?.length ? ` (${res.unblocked_tasks.join(', ')})` : '')
      );
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleTransfer = async (taskId) => {
    const toDept = transferTarget[taskId] || 'Public Works';
    const progress = Boolean(transferProgress[taskId]);
    try {
      const res = await api.transferTask(taskId, {
        to_department: toDept,
        work_progress_made: progress,
        note: progress ? 'Field work completed before handoff' : 'Re-routing without work progress',
      });
      if (res.loop_detected) {
        notify('warning', res.message);
      } else {
        notify('success', `${taskId} → ${trDept(res.department, lang)}`);
      }
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const readFileAsDataUrl = (file, setter) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setter(reader.result);
    reader.readAsDataURL(file);
  };

  const handleRunSampleEvidence = async (samplePair) => {
    if (!evidenceModalCase) return;
    setBusy(true);
    try {
      const updated = await api.submitEvidence(evidenceModalCase.id, { sample_pair: samplePair });
      setEvidenceModalCase(updated);
      notify(
        updated.evidence_status === 'Needs Human Review' ? 'warning' : 'success',
        `${updated.id}: ${trVerdict(updated.evidence_assessment?.verdict, lang)}`
      );
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRunCustomEvidence = async () => {
    if (!evidenceModalCase || !customAfter) return;
    setBusy(true);
    try {
      const updated = await api.submitEvidence(evidenceModalCase.id, {
        after_image_base64: customAfter,
        before_image_base64: customBefore,
      });
      setEvidenceModalCase(updated);
      notify('success', `${updated.id}: ${trVerdict(updated.evidence_assessment?.verdict, lang)}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSignoff = async (grievanceId) => {
    try {
      const updated = await api.signoffEvidence(grievanceId);
      if (evidenceModalCase?.id === grievanceId) setEvidenceModalCase(updated);
      notify('success', `${grievanceId}: ${t.humanSignoff}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const handleCloseCase = async (grievanceId) => {
    try {
      await api.closeGrievance(grievanceId);
      notify('success', `${grievanceId}: ${trStatus('Closed', lang)}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="gov-card gov-panel-accent p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gov-border pb-2.5 mb-3">
          <div>
            <h2 className="font-bold text-sm text-[#0B2C5F]">{t.heading}</h2>
            <ul className="mt-0.5 flex flex-wrap gap-x-4 list-disc pl-4 text-xs text-[#4A5568]">
              {t.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
          <span className="text-xs font-semibold px-2 py-0.5 bg-slate-100 border border-gov-border rounded">
            {openCases.length} {t.casesCount}
          </span>
        </div>

        <div className="space-y-3">
          {openCases.map((g) => (
            <div key={g.id} className="border border-gov-border rounded p-3.5 bg-white">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono font-bold text-xs text-[#0B2C5F]">{g.id}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-100 border border-gov-border font-semibold">
                      {trDept(g.department, lang)}
                    </span>
                    <span
                      className={`text-[11px] px-1.5 py-0.5 rounded font-semibold ${
                        g.status === 'Closed'
                          ? 'bg-emerald-50 text-[#1E6B3A] border border-emerald-300'
                          : g.status === 'Needs Human Review'
                          ? 'bg-amber-50 text-amber-900 border border-amber-300'
                          : g.status.includes('Critical')
                          ? 'bg-red-50 text-red-800 border border-red-300'
                          : 'bg-blue-50 text-[#0B2C5F] border border-blue-200'
                      }`}
                    >
                      {trStatus(g.status, lang)}
                    </span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-slate-50 border border-gov-border">
                      {t.level}: <strong>{trLevel(g.escalation_level, lang)}</strong>
                    </span>
                  </div>
                  <h3 className="font-semibold text-sm mt-1">{g.title}</h3>
                  <p className="text-xs text-[#4A5568]">
                    {trWard(g.ward, lang)} · {t.assigned}: {g.assigned_officer}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEvidenceModalCase(g)}
                    className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 bg-[#0B2C5F] text-white rounded font-semibold hover:bg-[#071E42]"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {t.evidenceBtn} ({trStatus(g.evidence_status, lang)})
                  </button>

                  {g.evidence_status === 'Needs Human Review' && (
                    <button
                      type="button"
                      onClick={() => handleSignoff(g.id)}
                      className="text-xs px-3 py-1.5 bg-[#D96B27] text-white rounded font-semibold"
                    >
                      {t.humanSignoff}
                    </button>
                  )}

                  {g.status !== 'Closed' && (
                    <button
                      type="button"
                      onClick={() => handleCloseCase(g.id)}
                      className="inline-flex items-center gap-1 text-xs px-3 py-1.5 bg-[#1E6B3A] text-white rounded font-semibold hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {t.verifyClose}
                    </button>
                  )}
                </div>
              </div>

              {g.tasks?.length > 0 && (
                <div className="mt-3 pt-2.5 border-t border-gov-border">
                  <div className="text-xs font-bold text-[#0B2C5F] mb-2">{t.subTasks}</div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {g.tasks.map((task) => {
                      const isBlocked = task.status === 'Blocked';
                      return (
                        <div
                          key={task.id}
                          className={`border rounded p-2.5 text-xs ${
                            task.loop_detected
                              ? 'bg-red-50 border-red-300'
                              : isBlocked
                              ? 'bg-amber-50/70 border-amber-300'
                              : task.status === 'Completed'
                              ? 'bg-emerald-50/60 border-emerald-300'
                              : 'bg-[#F4F6F9] border-gov-border'
                          }`}
                        >
                          <div className="flex items-center justify-between font-bold">
                            <span>
                              {t.task} {task.task_code}: {trDept(task.department, lang)}
                            </span>
                            <span className="font-mono">{task.id}</span>
                          </div>
                          <div className="mt-1 text-[#1A202C]">{task.title}</div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.5 rounded font-semibold ${
                                task.loop_detected
                                  ? 'bg-red-700 text-white'
                                  : isBlocked
                                  ? 'bg-amber-200 text-amber-950'
                                  : task.status === 'Completed'
                                  ? 'bg-[#1E6B3A] text-white'
                                  : 'bg-[#0B2C5F] text-white'
                              }`}
                            >
                              {task.loop_detected ? t.loopFrozen : trStatus(task.status, lang)}
                            </span>
                            {task.depends_on_task_id && (
                              <span className="inline-flex items-center gap-1 text-amber-900 font-medium">
                                <Lock className="w-3 h-3" />
                                {t.dependsOn} {task.depends_on_task_id}
                              </span>
                            )}
                          </div>

                          {!task.loop_detected && task.status !== 'Completed' && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleTaskStatus(task.id, 'In Progress')}
                                className="px-2 py-1 bg-white border border-gov-border rounded hover:bg-slate-50 font-medium"
                              >
                                {t.start}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleTaskStatus(task.id, 'Completed')}
                                className="px-2 py-1 bg-[#1E6B3A] text-white rounded font-medium"
                              >
                                {t.markCompleted}
                              </button>
                            </div>
                          )}

                          {!task.loop_detected && task.status !== 'Completed' && (
                            <div className="mt-2 pt-2 border-t border-slate-200 space-y-1.5">
                              <div className="flex items-center gap-1">
                                <select
                                  value={transferTarget[task.id] || 'Public Works'}
                                  onChange={(e) =>
                                    setTransferTarget((p) => ({ ...p, [task.id]: e.target.value }))
                                  }
                                  className="flex-1 border border-gov-border rounded px-1.5 py-1 bg-white text-[11px]"
                                >
                                  {DEPARTMENTS.map((d) => (
                                    <option key={d} value={d}>
                                      {trDept(d, lang)}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleTransfer(task.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 bg-[#0B2C5F] text-white rounded text-[11px] font-semibold"
                                >
                                  <ArrowRightLeft className="w-3 h-3" />
                                  {t.transfer}
                                </button>
                              </div>
                              <label className="flex items-center gap-1 text-[11px] text-[#4A5568]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(transferProgress[task.id])}
                                  onChange={(e) =>
                                    setTransferProgress((p) => ({
                                      ...p,
                                      [task.id]: e.target.checked,
                                    }))
                                  }
                                />
                                <span>{t.progressMade}</span>
                              </label>
                            </div>
                          )}

                          {task.loop_detected && (
                            <div className="mt-2 text-[11px] text-red-900 font-semibold flex items-start gap-1">
                              <AlertOctagon className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                              <span>{t.frozenMsg} {task.assigned_to}.</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {g.evidence_assessment?.verdict && (
                <div className="mt-3 pt-2.5 border-t border-gov-border">
                  <EvidenceCard assessment={g.evidence_assessment} lang={lang} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {evidenceModalCase && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-gov-border rounded max-w-3xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-gov-border pb-3">
              <div>
                <h3 className="font-bold text-base text-[#0B2C5F]">
                  {t.modalTitle} — {evidenceModalCase.id}
                </h3>
                <ul className="mt-0.5 flex flex-wrap gap-x-4 list-disc pl-4 text-xs text-[#4A5568]">
                  {t.modalBullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => setEvidenceModalCase(null)}
                className="text-xs px-2.5 py-1 border border-gov-border rounded font-semibold"
              >
                {t.close}
              </button>
            </div>

            <div>
              <div className="text-xs font-bold text-[#0B2C5F] mb-2">{t.refPairsTitle}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="border border-gov-border rounded p-3 bg-[#F4F6F9]">
                  <div className="font-semibold text-xs text-[#1E6B3A] mb-1">{t.pair1Title}</div>
                  <ul className="text-[11px] text-[#4A5568] list-disc pl-4 mb-2 space-y-0.5">
                    {t.pair1Bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                  <div className="flex gap-2 mb-2">
                    <img
                      src={api.sampleImageUrl('pair1_before_pothole.jpg')}
                      alt="Before"
                      className="w-1/2 h-20 object-cover rounded border"
                    />
                    <img
                      src={api.sampleImageUrl('pair1_after_fixed.jpg')}
                      alt="After"
                      className="w-1/2 h-20 object-cover rounded border"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRunSampleEvidence('pair1_plausible')}
                    className="w-full text-xs py-1.5 bg-[#1E6B3A] text-white rounded font-semibold"
                  >
                    {t.pair1Btn}
                  </button>
                </div>

                <div className="border border-gov-border rounded p-3 bg-[#F4F6F9]">
                  <div className="font-semibold text-xs text-[#D96B27] mb-1">{t.pair2Title}</div>
                  <ul className="text-[11px] text-[#4A5568] list-disc pl-4 mb-2 space-y-0.5">
                    {t.pair2Bullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                  <div className="flex gap-2 mb-2">
                    <img
                      src={api.sampleImageUrl('pair1_before_pothole.jpg')}
                      alt="Before"
                      className="w-1/2 h-20 object-cover rounded border"
                    />
                    <img
                      src={api.sampleImageUrl('pair2_after_reused_cropped.jpg')}
                      alt="After"
                      className="w-1/2 h-20 object-cover rounded border"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleRunSampleEvidence('pair2_suspicious')}
                    className="w-full text-xs py-1.5 bg-[#D96B27] text-white rounded font-semibold"
                  >
                    {t.pair2Btn}
                  </button>
                </div>
              </div>
            </div>

            <div className="border border-gov-border rounded p-3">
              <div className="text-xs font-bold text-[#0B2C5F] mb-2 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>{t.customUploadTitle}</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium mb-1">{t.beforePhoto}</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => readFileAsDataUrl(e.target.files?.[0], setCustomBefore)}
                  />
                </div>
                <div>
                  <label className="block font-medium mb-1">{t.afterPhoto}</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => readFileAsDataUrl(e.target.files?.[0], setCustomAfter)}
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busy || !customAfter}
                onClick={handleRunCustomEvidence}
                className="mt-2.5 text-xs px-4 py-1.5 bg-[#0B2C5F] text-white rounded font-semibold disabled:opacity-50"
              >
                {t.analyzeBtn}
              </button>
            </div>

            {evidenceModalCase.evidence_assessment?.verdict && (
              <EvidenceCard assessment={evidenceModalCase.evidence_assessment} lang={lang} />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function EvidenceCard({ assessment, lang }) {
  const t = TEXT[lang].officer;
  return (
    <div className="border border-gov-border rounded bg-[#F4F6F9] p-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-bold text-[#0B2C5F]">
          {t.evidenceCheck}:{' '}
          <span
            className={
              assessment.verdict === 'NEEDS_HUMAN_REVIEW' ? 'text-[#D96B27]' : 'text-[#1E6B3A]'
            }
          >
            {trVerdict(assessment.verdict, lang)}
          </span>
        </span>
        <span className="font-mono text-[11px] text-[#4A5568]">
          dHash: {assessment.after_dhash} | {assessment.resolution} | Δ:{' '}
          {assessment.visual_delta_pct ?? 'N/A'}%
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <div className="bg-white border border-emerald-200 rounded p-2">
          <div className="font-bold text-[#1E6B3A] mb-1">{t.whatMatched}</div>
          <ul className="list-disc pl-4 space-y-0.5 text-[#1A202C]">
            {assessment.what_matched?.length ? (
              assessment.what_matched.map((item, i) => <li key={i}>{item}</li>)
            ) : (
              <li className="text-[#4A5568]">{t.noMatches}</li>
            )}
          </ul>
        </div>

        <div className="bg-white border border-red-200 rounded p-2">
          <div className="font-bold text-red-800 mb-1">{t.whatSuspicious}</div>
          <ul className="list-disc pl-4 space-y-0.5 text-[#1A202C]">
            {assessment.what_looks_suspicious?.length ? (
              assessment.what_looks_suspicious.map((item, i) => <li key={i}>{item}</li>)
            ) : (
              <li className="text-[#4A5568]">{t.noSuspicious}</li>
            )}
          </ul>
        </div>

        <div className="bg-white border border-amber-200 rounded p-2">
          <div className="font-bold text-amber-900 mb-1">{t.whatUncertain}</div>
          <ul className="list-disc pl-4 space-y-0.5 text-[#1A202C]">
            {assessment.what_remains_uncertain?.map((item, i) => (
              <li key={i}>{item}</li>
            ))}
          </ul>
        </div>
      </div>

      <EvidenceGpsMap
        citizenGps={assessment.citizen_gps}
        photoGps={assessment.photo_gps}
        distanceMeters={assessment.gps_distance_m}
        openMapsLabel={TEXT[lang].citizen.openMaps}
      />
    </div>
  );
}
