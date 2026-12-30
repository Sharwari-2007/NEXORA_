import React from 'react';
import { Download, Eye, EyeOff, RotateCcw, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import { TEXT, trStatus } from '../i18n';

export default function AuditExportView({
  lang,
  auditLogs,
  grievances,
  authorizedPii,
  setAuthorizedPii,
  onResetDemo,
  notify,
}) {
  const t = TEXT[lang].audit;

  const handleReset = async () => {
    try {
      await api.resetDemo();
      notify('success', t.resetData);
      await onResetDemo();
    } catch (err) {
      notify('error', err.message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="gov-card gov-panel-accent p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-bold text-sm text-[#0B2C5F] flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#1E6B3A]" />
            <span>{t.heading}</span>
          </h2>
          <ul className="mt-0.5 flex flex-wrap gap-x-4 list-disc pl-4 text-xs text-[#4A5568]">
            {t.bullets.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAuthorizedPii(!authorizedPii)}
            className={`inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded border font-semibold ${
              authorizedPii
                ? 'bg-amber-50 border-amber-400 text-amber-900'
                : 'bg-white border-gov-border text-[#0B2C5F]'
            }`}
          >
            {authorizedPii ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{authorizedPii ? t.authModeOn : t.authModeOff}</span>
          </button>

          <a
            href={api.excelExportUrl(authorizedPii)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs px-3.5 py-1.5 rounded bg-[#1E6B3A] text-white font-semibold hover:bg-emerald-800"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.downloadExcel}</span>
          </a>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded border border-gov-border text-[#4A5568] hover:bg-slate-50 font-semibold"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t.resetData}</span>
          </button>
        </div>
      </div>

      <div className="gov-card p-4">
        <h3 className="font-bold text-sm text-[#0B2C5F] mb-2.5">
          {t.piiTableTitle} ({authorizedPii ? t.unmasked : t.masked})
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-[#0B2C5F] text-white">
                <th className="p-2 border border-gov-border">{t.colCaseId}</th>
                <th className="p-2 border border-gov-border">{t.colCitizen}</th>
                <th className="p-2 border border-gov-border">{t.colPhone}</th>
                <th className="p-2 border border-gov-border">{t.colAadhaar}</th>
                <th className="p-2 border border-gov-border">{t.colAddress}</th>
                <th className="p-2 border border-gov-border">{t.colStatus}</th>
              </tr>
            </thead>
            <tbody>
              {grievances.slice(0, 6).map((g) => (
                <tr key={g.id} className="even:bg-[#F4F6F9]">
                  <td className="p-2 border border-gov-border font-mono font-bold text-[#0B2C5F]">
                    {g.id}
                  </td>
                  <td className="p-2 border border-gov-border">{g.citizen_name}</td>
                  <td className="p-2 border border-gov-border font-mono">{g.citizen_phone}</td>
                  <td className="p-2 border border-gov-border font-mono">{g.citizen_aadhaar}</td>
                  <td className="p-2 border border-gov-border">{g.citizen_address}</td>
                  <td className="p-2 border border-gov-border font-semibold">
                    {trStatus(g.status, lang)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="gov-card p-4">
        <h3 className="font-bold text-sm text-[#0B2C5F] mb-2.5">
          {t.logTableTitle} ({auditLogs.length} {t.entries})
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="bg-[#071E42] text-white">
                <th className="p-2 border border-gov-border">#</th>
                <th className="p-2 border border-gov-border">{t.colTimestamp}</th>
                <th className="p-2 border border-gov-border">{t.colActor}</th>
                <th className="p-2 border border-gov-border">{t.colAction}</th>
                <th className="p-2 border border-gov-border">{t.colCaseId}</th>
                <th className="p-2 border border-gov-border">{t.colSummary}</th>
              </tr>
            </thead>
            <tbody>
              {auditLogs.map((log) => {
                const isQuarantined =
                  log.actor === 'SECURITY_GUARD' ||
                  log.action_type?.includes('INJECTION') ||
                  log.action_type?.includes('QUARANTINED');
                const det = log.details || {};
                const preview =
                  det.quarantined_preview ||
                  (det.quarantined_directives && det.quarantined_directives.join(' | ')) ||
                  det.masked_message ||
                  '';
                return (
                  <tr key={log.id} className="even:bg-[#F4F6F9] align-top">
                    <td className="p-2 border border-gov-border font-mono">{log.id}</td>
                    <td className="p-2 border border-gov-border font-mono whitespace-nowrap">
                      {log.timestamp.slice(0, 19).replace('T', ' ')}
                    </td>
                    <td className="p-2 border border-gov-border font-semibold">{log.actor}</td>
                    <td className="p-2 border border-gov-border">
                      {isQuarantined ? (
                        <span className="gov-stamp bg-red-100 border-red-400 text-red-900">
                          QUARANTINED
                        </span>
                      ) : log.action_type === 'EVIDENCE_REUSE_BLOCKED' ? (
                        <span className="gov-stamp bg-red-100 border-red-500 text-red-950">
                          EVIDENCE_REUSE_BLOCKED
                        </span>
                      ) : log.action_type === 'DUPLICATE_MERGED_INTO_MASTER' ? (
                        <span className="gov-stamp bg-indigo-50 border-indigo-400 text-indigo-900">
                          DUPLICATE_MERGED_INTO_MASTER
                        </span>
                      ) : log.action_type === 'AI_48H_CLUSTER_ASSIGNED' ? (
                        <span className="gov-stamp bg-blue-50 border-blue-400 text-[#0B2C5F]">
                          AI_48H_CLUSTER_ASSIGNED
                        </span>
                      ) : log.action_type === 'CLUSTER_RESOLUTION_PROPAGATED' ? (
                        <span className="gov-stamp bg-emerald-50 border-emerald-400 text-[#1E6B3A]">
                          CLUSTER_RESOLUTION_PROPAGATED
                        </span>
                      ) : log.action_type === 'DRAFT_LINKED_TO_CLUSTER' ? (
                        <span className="gov-stamp bg-blue-50 border-blue-400 text-[#0B2C5F]">
                          DRAFT_LINKED_TO_CLUSTER
                        </span>
                      ) : log.action_type === 'CITIZEN_DISPUTE_REOPENED' ? (
                        <span className="gov-stamp bg-red-100 border-red-400 text-red-900">
                          CITIZEN_DISPUTE_REOPENED
                        </span>
                      ) : log.action_type === 'CITIZEN_RECEIPT_CONFIRMED' ? (
                        <span className="gov-stamp bg-emerald-50 border-emerald-400 text-[#1E6B3A]">
                          CITIZEN_RECEIPT_CONFIRMED
                        </span>
                      ) : (
                        <span
                          className={`px-1.5 py-0.5 rounded-sm font-mono text-[11px] font-semibold ${
                            log.action_type.includes('BLOCKED') ||
                            log.action_type.includes('REJECTED') ||
                            log.action_type.includes('LOOP') ||
                            log.action_type.includes('CRITICAL')
                              ? 'bg-red-100 text-red-900'
                              : 'bg-slate-100 text-[#0B2C5F]'
                          }`}
                        >
                          {log.action_type}
                        </span>
                      )}
                    </td>
                    <td className="p-2 border border-gov-border font-mono">
                      {log.grievance_id || '—'}
                    </td>
                    <td className="p-2 border border-gov-border space-y-1.5">
                      <div className="font-medium text-[#1A202C]">
                        {det.detection_reason || log.summary}
                      </div>
                      {isQuarantined && preview && (
                        <div className="bg-slate-900 text-amber-200 font-mono text-[11px] p-2 rounded-sm max-w-xl overflow-x-auto">
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <span className="text-[9px] text-emerald-400 font-bold tracking-wider">
                              NON-EXECUTABLE / SANITIZED
                            </span>
                            {det.source_vectors && (
                              <span className="text-[9px] text-slate-300">
                                Vector: {det.source_vectors.join(', ')}
                              </span>
                            )}
                          </div>
                          <div>[QUARANTINED RAW SNIPPET]: &quot;{preview}&quot;</div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
