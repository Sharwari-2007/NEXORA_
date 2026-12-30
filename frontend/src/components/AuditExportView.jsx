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
              {auditLogs.map((log) => (
                <tr key={log.id} className="even:bg-[#F4F6F9]">
                  <td className="p-2 border border-gov-border font-mono">{log.id}</td>
                  <td className="p-2 border border-gov-border font-mono whitespace-nowrap">
                    {log.timestamp.slice(0, 19).replace('T', ' ')}
                  </td>
                  <td className="p-2 border border-gov-border font-semibold">{log.actor}</td>
                  <td className="p-2 border border-gov-border">
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono text-[11px] font-semibold ${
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
                  </td>
                  <td className="p-2 border border-gov-border font-mono">
                    {log.grievance_id || '—'}
                  </td>
                  <td className="p-2 border border-gov-border">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
