import React, { useCallback, useEffect, useState } from 'react';
import { get, set } from 'idb-keyval';
import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import { api } from './api';
import { TEXT } from './i18n';
import Header from './components/Header';
import LoginScreen from './components/LoginScreen';
import CitizenPortal from './components/CitizenPortal';
import OfficerWorkbench from './components/OfficerWorkbench';
import AdminPolicyConsole from './components/AdminPolicyConsole';
import AuditExportView from './components/AuditExportView';
import SahayakDrawer from './components/SahayakDrawer';

const QUEUE_KEY = 'nivaaran_offline_queue';
const SESSION_KEY = 'nivaaran_user_session';

export default function App() {
  const [userSession, setUserSession] = useState(() => {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed?.token ? parsed : null;
    } catch {
      return null;
    }
  });
  const [lang, setLang] = useState('en');
  const [activeTab, setActiveTab] = useState('citizen');
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineQueue, setOfflineQueue] = useState([]);
  const [authorizedPii, setAuthorizedPii] = useState(false);

  const [systemState, setSystemState] = useState(null);
  const [grievances, setGrievances] = useState([]);
  const [policies, setPolicies] = useState([]);
  const [hotspots, setHotspots] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [toast, setToast] = useState(null);
  const [backendError, setBackendError] = useState(null);

  const effectiveOnline = isOnline;

  const notify = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 6000);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      const [st, gr, pol, hs, logs] = await Promise.all([
        api.getState(),
        api.getGrievances(authorizedPii),
        api.getPolicies(),
        api.getHotspots(),
        api.getAuditLogs(),
      ]);
      setSystemState(st);
      setGrievances(gr);
      setPolicies(pol);
      setHotspots(hs);
      setAuditLogs(logs);
      setBackendError(null);
    } catch (err) {
      console.error(err);
      setBackendError('Unable to reach NIVAARAN backend at http://127.0.0.1:8000. Start uvicorn main:app --reload --port 8000.');
    }
  }, [authorizedPii]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    get(QUEUE_KEY).then((q) => {
      if (Array.isArray(q)) setOfflineQueue(q);
    });
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Auto-sync offline queue once when connectivity is restored (Ext 05)
  useEffect(() => {
    if (!effectiveOnline || offlineQueue.length === 0) return;

    let cancelled = false;
    (async () => {
      const remaining = [];
      let syncedCount = 0;
      for (const item of offlineQueue) {
        try {
          await api.createGrievance(item);
          syncedCount += 1;
        } catch {
          remaining.push(item);
        }
      }
      if (!cancelled) {
        await set(QUEUE_KEY, remaining);
        setOfflineQueue(remaining);
        if (syncedCount > 0) {
          notify(
            'success',
            `Synced ${syncedCount} offline grievance(s) using idempotency keys (zero duplicates).`
          );
          await refreshAll();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [effectiveOnline, offlineQueue, notify, refreshAll]);

  const handleLogin = (session) => {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore storage errors
    }
    setUserSession(session);
    if (session.role === 'admin') setActiveTab('admin');
    else if (session.role === 'officer') setActiveTab('officer');
    else setActiveTab('citizen');
  };

  const handleLogout = () => {
    try {
      sessionStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore storage errors
    }
    setUserSession(null);
  };

  const t = TEXT[lang];

  if (!userSession) {
    return <LoginScreen lang={lang} setLang={setLang} onLogin={handleLogin} />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#1A202C] text-base">
      <Header
        lang={lang}
        setLang={setLang}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isOnline={isOnline}
        pendingSyncCount={offlineQueue.length}
        systemState={systemState}
        userSession={userSession}
        onLogout={handleLogout}
      />

      {backendError && (
        <div className="max-w-7xl mx-auto w-full px-4 pt-4">
          <div className="px-4 py-2.5 rounded border border-red-300 bg-red-50 text-red-900 text-xs font-semibold flex items-center justify-between">
            <span>{t.backendError}</span>
            <button type="button" onClick={refreshAll} className="underline ml-4">
              {t.retryConnection}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="max-w-7xl mx-auto w-full px-4 pt-4">
          <div
            className={`px-4 py-2.5 rounded border text-xs font-semibold flex items-center justify-between ${
              toast.type === 'error'
                ? 'bg-red-50 border-red-300 text-red-900'
                : toast.type === 'warning'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-[#1E6B3A]'
                : 'bg-blue-50 border-blue-200 text-[#0B2C5F]'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'error' || toast.type === 'warning' ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Info className="w-4 h-4 shrink-0" />
              )}
              <span>{toast.message}</span>
            </div>
            <button type="button" onClick={() => setToast(null)} className="ml-4 underline">
              {t.dismiss}
            </button>
          </div>
        </div>
      )}

      <main className="max-w-7xl mx-auto w-full px-4 py-6 flex-1">
        {activeTab === 'citizen' && (
          <CitizenPortal
            lang={lang}
            userSession={userSession}
            grievances={grievances}
            systemState={systemState}
            effectiveOnline={effectiveOnline}
            offlineQueue={offlineQueue}
            setOfflineQueue={setOfflineQueue}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {activeTab === 'officer' && (
          <OfficerWorkbench
            lang={lang}
            grievances={grievances}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {activeTab === 'admin' && (
          <AdminPolicyConsole
            lang={lang}
            policies={policies}
            grievances={grievances}
            hotspots={hotspots}
            systemState={systemState}
            onRefresh={refreshAll}
            notify={notify}
          />
        )}
        {activeTab === 'audit' && (
          <AuditExportView
            lang={lang}
            auditLogs={auditLogs}
            grievances={grievances}
            authorizedPii={authorizedPii}
            setAuthorizedPii={setAuthorizedPii}
            onResetDemo={refreshAll}
            notify={notify}
          />
        )}
      </main>

      <footer className="bg-[#0B2C5F] text-slate-200 text-xs py-3 border-t border-gov-border">
        <div className="max-w-7xl mx-auto px-4 flex flex-wrap items-center justify-between gap-2">
          <span>{t.footer}</span>
        </div>
      </footer>

      <SahayakDrawer
        lang={lang}
        userSession={userSession}
        effectiveOnline={effectiveOnline}
        offlineQueue={offlineQueue}
        setOfflineQueue={setOfflineQueue}
        onRefresh={refreshAll}
        notify={notify}
      />
    </div>
  );
}
