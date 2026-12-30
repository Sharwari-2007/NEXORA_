import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Layers,
  MapPin,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { api } from '../api';
import { TEXT, trCat, trDept, trLevel, trStatus, trWard } from '../i18n';
import { trGrievanceTitle } from '../i18n/translations';
import { AdminHotspotMap } from './NandedMaps';

const V4_INVALID_PAYLOAD = {
  version: 'V4',
  description: 'Invalid policy test',
  rules: {
    Pothole: {
      department: 'Unknown Alien Dept',
      sla_days: -2,
      required_fields: [],
    },
  },
};

export default function AdminPolicyConsole({
  lang,
  policies,
  grievances,
  hotspots,
  systemState,
  onRefresh,
  notify,
}) {
  const t = TEXT[lang].admin;
  const [policyError, setPolicyError] = useState(null);
  const [policySuccess, setPolicySuccess] = useState(null);
  const [busy, setBusy] = useState(false);

  const handleApplyPreset = async (version) => {
    setBusy(true);
    setPolicyError(null);
    setPolicySuccess(null);
    try {
      const payload = version === 'V4' ? V4_INVALID_PAYLOAD : { version };
      const res = await api.applyPolicy(payload);
      setPolicySuccess(res.message);
      notify(res.idempotent ? 'warning' : 'success', res.message);
      await onRefresh();
    } catch (err) {
      const detailMsg = err.detail?.errors ? err.detail.errors.join(' | ') : err.message;
      setPolicyError(detailMsg);
      notify('error', `${t.validationRejected} ${detailMsg}`);
    } finally {
      setBusy(false);
    }
  };

  const handleApproveWorkOrder = async (woId) => {
    try {
      await api.approveWorkOrder(woId);
      notify('success', `${woId} — ${t.approved}`);
      await onRefresh();
    } catch (err) {
      notify('error', err.message);
    }
  };

  const criticalOrLoopCases = grievances.filter(
    (g) =>
      g.status.includes('Critical') ||
      g.escalation_level !== 'Duty Officer' ||
      g.tasks?.some((tk) => tk.loop_detected)
  );

  return (
    <div className="space-y-4">
      <div className="gov-card gov-panel-accent p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gov-border pb-2.5 mb-3">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-[#0B2C5F]" />
            <div>
              <h2 className="font-bold text-sm text-[#0B2C5F]">{t.policiesTitle}</h2>
              <ul className="mt-0.5 flex flex-wrap gap-x-4 list-disc pl-4 text-xs text-[#4A5568]">
                {t.policyBullets.map((b, i) => (
                  <li key={i}>{b}</li>
                ))}
              </ul>
            </div>
          </div>
          <span className="text-xs px-2 py-0.5 bg-[#1E6B3A] text-white rounded font-semibold">
            {t.active}: {systemState?.active_policy_version || 'V1'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-3">
          {policies.map((p) => (
            <div
              key={p.version}
              className={`border rounded p-3 text-xs flex flex-col justify-between ${
                p.is_active ? 'border-[#1E6B3A] bg-emerald-50/50' : 'border-gov-border bg-[#F4F6F9]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between font-bold text-sm">
                  <span className="text-[#0B2C5F]">
                    {t.policy} {p.version}
                  </span>
                  {p.is_active && (
                    <span className="text-[11px] px-1.5 py-0.5 bg-[#1E6B3A] text-white rounded">
                      {t.activeBadge}
                    </span>
                  )}
                </div>
                <ul className="mt-1.5 list-disc pl-4 space-y-0.5 text-[#4A5568]">
                  {Object.entries(p.rules || {}).slice(0, 2).map(([cat, rule]) => (
                    <li key={cat}>
                      {trCat(cat, lang)} → {trDept(rule.department, lang)} ({rule.sla_days}d)
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleApplyPreset(p.version)}
                className="mt-3 w-full py-1.5 rounded font-semibold bg-[#0B2C5F] text-white hover:bg-[#071E42] disabled:opacity-50"
              >
                {p.is_active ? `${t.reapply} ${p.version}` : `${t.apply} ${p.version}`}
              </button>
            </div>
          ))}

          <div className="border border-red-300 rounded p-3 text-xs bg-red-50/40 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between font-bold text-sm text-red-900">
                <span>{t.invalidTitle}</span>
                <span className="text-[11px] px-1.5 py-0.5 bg-red-700 text-white rounded">
                  {t.blockedBadge}
                </span>
              </div>
              <ul className="mt-1.5 list-disc pl-4 space-y-0.5 text-red-900">
                <li><code>sla_days: -2</code></li>
                <li><code>department: Unknown</code></li>
              </ul>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleApplyPreset('V4')}
              className="mt-3 w-full py-1.5 rounded font-semibold bg-red-700 text-white hover:bg-red-800"
            >
              {t.validateV4}
            </button>
          </div>
        </div>

        {policySuccess && (
          <div className="p-2.5 rounded bg-emerald-50 border border-emerald-300 text-xs text-[#1E6B3A] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{policySuccess}</span>
          </div>
        )}
        {policyError && (
          <div className="p-2.5 rounded bg-red-50 border border-red-300 text-xs text-red-900 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              <strong>{t.validationRejected}</strong> {policyError}
            </span>
          </div>
        )}
      </div>

      <div className="gov-card gov-panel-accent p-4">
        <div className="flex items-center gap-2 border-b border-gov-border pb-2.5 mb-2.5">
          <AlertTriangle className="w-4 h-4 text-[#D96B27]" />
          <h2 className="font-bold text-sm text-[#0B2C5F]">{t.escalationsTitle}</h2>
        </div>
        {criticalOrLoopCases.length === 0 ? (
          <p className="text-xs text-[#4A5568]">{t.noneActive}</p>
        ) : (
          <div className="space-y-2">
            {criticalOrLoopCases.map((g) => (
              <div
                key={g.id}
                className="border border-amber-300 bg-amber-50/50 rounded p-2.5 text-xs flex flex-wrap justify-between gap-2"
              >
                <div>
                  <span className="font-mono font-bold text-[#0B2C5F]">{g.id}</span> — {trGrievanceTitle(g, lang)}
                  <div className="text-[#4A5568] mt-0.5">
                    {t.assigned}: <strong>{g.assigned_officer}</strong> ({trLevel(g.escalation_level, lang)})
                  </div>
                </div>
                <span className="px-2 py-0.5 h-fit rounded bg-[#D96B27] text-white font-semibold">
                  {trStatus(g.status, lang)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="gov-card gov-panel-accent p-4">
        <div className="flex items-center gap-2 border-b border-gov-border pb-2.5 mb-3">
          <Layers className="w-4 h-4 text-[#0B2C5F]" />
          <div>
            <h2 className="font-bold text-sm text-[#0B2C5F]">{t.hotspotsTitle}</h2>
            <ul className="mt-0.5 flex flex-wrap gap-x-4 list-disc pl-4 text-xs text-[#4A5568]">
              {t.hotspotBullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mb-3">
          <AdminHotspotMap
            hotspots={hotspots}
            grievances={grievances}
            lang={lang}
            openMapsLabel={TEXT[lang].citizen.openMaps}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="border border-gov-border rounded p-3 bg-[#F4F6F9]">
            <h3 className="font-bold text-xs text-[#0B2C5F] mb-2">{t.burstTitle}</h3>
            {hotspots?.burst_duplicates?.length ? (
              hotspots.burst_duplicates.map((b) => (
                <div
                  key={b.primary_case_id}
                  className="bg-white border border-gov-border rounded p-2.5 text-xs space-y-1"
                >
                  <div className="font-bold text-[#0B2C5F]">
                    {t.primary}: {b.primary_case_id} ({trWard(b.ward, lang)})
                  </div>
                  <div>{trGrievanceTitle({ id: b.primary_case_id, title: b.title }, lang)}</div>
                  <div className="text-[#4A5568]">
                    {t.linkedDuplicates}: <span className="font-mono">{b.duplicate_case_ids.join(', ')}</span>
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-[#4A5568]">{t.noBursts}</p>
            )}
          </div>

          <div className="border border-gov-border rounded p-3 bg-[#F4F6F9]">
            <h3 className="font-bold text-xs text-[#D96B27] mb-2">{t.recurringTitle}</h3>
            {hotspots?.recurring_hotspots?.length ? (
              hotspots.recurring_hotspots.map((rh) => (
                <div
                  key={rh.geo_grid}
                  className="bg-white border border-amber-300 rounded p-2.5 text-xs space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 font-bold text-[#0B2C5F]">
                    <MapPin className="w-3.5 h-3.5 text-[#D96B27]" />
                    <span>
                      {trWard(rh.ward, lang)} ({rh.geo_grid}) — {rh.span_days} {t.daysSpan}
                    </span>
                  </div>
                  <div className="space-y-1">
                    {rh.case_citations.map((c) => (
                      <div
                        key={c.id}
                        className="text-[11px] bg-slate-50 px-2 py-1 rounded border border-gov-border"
                      >
                        <span className="font-mono font-bold">{c.id}</span> ({c.created_at}) —{' '}
                        {trCat(c.category, lang)} [{trStatus(c.status, lang)}]: {trGrievanceTitle(c, lang)}
                      </div>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <p className="text-xs text-[#4A5568]">{t.noRecurring}</p>
            )}
          </div>
        </div>

        {hotspots?.preventive_work_orders?.length > 0 && (
          <div className="mt-3 pt-3 border-t border-gov-border space-y-2">
            <div className="text-xs font-bold text-[#0B2C5F] flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5" />
              <span>{t.pwoTitle}</span>
            </div>
            {hotspots.preventive_work_orders.map((wo) => (
              <div
                key={wo.id}
                className="border border-gov-border rounded p-3 bg-white text-xs flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5 max-w-3xl">
                  <div className="font-bold text-[#0B2C5F]">
                    {wo.id}: {wo.cluster_title} ({trWard(wo.ward, lang)})
                  </div>
                  <div>{wo.proposed_action}</div>
                  <div className="text-amber-900 italic">
                    {t.uncertainty}: {wo.uncertainty_note}
                  </div>
                </div>
                <div>
                  {wo.status === 'Approved' ? (
                    <span className="px-3 py-1.5 rounded bg-[#1E6B3A] text-white font-semibold">
                      {t.approved} ({wo.approved_by})
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleApproveWorkOrder(wo.id)}
                      className="px-3 py-1.5 rounded bg-[#0B2C5F] text-white font-semibold hover:bg-[#071E42]"
                    >
                      {t.approveBtn}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
