import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  CircleMarker,
  Polyline,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import L from 'leaflet';
import { ExternalLink, Layers, LocateFixed, MapPin } from 'lucide-react';
import { trCat, trStatus, trWard } from '../i18n';
import { t as tr, trGrievanceTitle, ui } from '../i18n/translations';

export const NANDED_CENTER = [19.1383, 77.3210];

function makePinIcon(color, label) {
  return L.divIcon({
    className: 'nivaaran-map-pin',
    html: `<div style="
      width: 24px; height: 24px; border-radius: 50% 50% 50% 0;
      background: ${color}; border: 2px solid #FFFFFF;
      transform: rotate(-45deg);
      box-shadow: 0 2px 5px rgba(0,0,0,0.35);
      display: flex; align-items: center; justify-content: center;
    "><span style="transform: rotate(45deg); color: #fff; font-size: 9px; font-weight: 700;">${label}</span></div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 24],
    popupAnchor: [0, -24],
  });
}

const CITIZEN_PIN = makePinIcon('#0B2C5F', 'C');
const PHOTO_OK_PIN = makePinIcon('#1E6B3A', 'P');
const PHOTO_WARN_PIN = makePinIcon('#DC2626', 'P');

function MapResizeFix() {
  const map = useMap();
  useEffect(() => {
    const fix = () => map.invalidateSize({ pan: false });
    const t1 = setTimeout(fix, 150);
    const t2 = setTimeout(fix, 500);
    window.addEventListener('resize', fix);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener('resize', fix);
    };
  }, [map]);
  return null;
}

function Recenter({ center, zoom }) {
  const map = useMap();
  useEffect(() => {
    if (center && center[0] != null && center[1] != null) {
      map.flyTo(center, zoom ?? map.getZoom(), { duration: 0.9, animate: true });
    }
  }, [center?.[0], center?.[1], zoom, map]);
  return null;
}

function ClickPicker({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)), true);
    },
  });
  return null;
}

function DraggablePin({ position, icon, onDragEnd, children }) {
  const markerRef = useRef(null);
  const eventHandlers = useMemo(
    () => ({
      dragend() {
        const marker = markerRef.current;
        if (marker) {
          const { lat, lng } = marker.getLatLng();
          onDragEnd(Number(lat.toFixed(5)), Number(lng.toFixed(5)), true);
        }
      },
    }),
    [onDragEnd]
  );
  return (
    <Marker
      draggable
      eventHandlers={eventHandlers}
      position={position}
      ref={markerRef}
      icon={icon}
    >
      {children}
    </Marker>
  );
}

export function googleMapsUrl(lat, lng) {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export function googleMapsSearchUrl(query) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function CitizenLocationMap({
  lat,
  lng,
  locationQuery = '',
  detectedAddress = '',
  onDetectGps,
  detectLabel,
  openMapsLabel,
}) {
  const currentLat = lat ?? NANDED_CENTER[0];
  const currentLng = lng ?? NANDED_CENTER[1];
  const [layerMode, setLayerMode] = useState('road'); // 'road' (t=m) | 'satellite' (t=k)

  const effectiveQuery = (() => {
    const raw = (locationQuery || detectedAddress || '').trim();
    if (raw.length >= 3) {
      return /nanded/i.test(raw) ? raw : `${raw}, Nanded, Maharashtra`;
    }
    return `${currentLat},${currentLng}`;
  })();

  const mapTypeParam = layerMode === 'satellite' ? 'k' : 'm';
  const embedUrl = `https://maps.google.com/maps?q=${encodeURIComponent(
    effectiveQuery
  )}&t=${mapTypeParam}&z=17&ie=UTF8&iwloc=&output=embed`;

  return (
    <div className="space-y-2">
      <div className="px-3 py-1.5 bg-[#F4F6F9] border border-slate-300 rounded-sm flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B2C5F]">
          <MapPin className="w-3.5 h-3.5 text-[#D96B27]" />
          <span className="font-mono tabular-nums">
            {currentLat.toFixed(5)}, {currentLng.toFixed(5)}
          </span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-sm border border-slate-400 bg-white overflow-hidden text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setLayerMode('road')}
              className={`px-2.5 py-1 inline-flex items-center gap-1 transition-colors ${
                layerMode === 'road'
                  ? 'bg-[#0B2C5F] text-white'
                  : 'text-[#1A202C] hover:bg-slate-100'
              }`}
            >
              <Layers className="w-3 h-3" />
              Road View
            </button>
            <button
              type="button"
              onClick={() => setLayerMode('satellite')}
              className={`px-2.5 py-1 border-l border-slate-300 transition-colors ${
                layerMode === 'satellite'
                  ? 'bg-[#0B2C5F] text-white'
                  : 'text-[#1A202C] hover:bg-slate-100'
              }`}
            >
              Satellite View
            </button>
          </div>

          <button
            type="button"
            onClick={onDetectGps}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-[#0B2C5F] text-white font-semibold hover:bg-[#071E42]"
          >
            <LocateFixed className="w-3 h-3" />
            <span>{detectLabel}</span>
          </button>
        </div>
      </div>

      <div className="h-[320px] w-full rounded-lg border border-slate-300 overflow-hidden bg-slate-100 relative">
        <iframe
          key={embedUrl}
          title="Nanded Civic Grievance Location Map"
          src={embedUrl}
          width="100%"
          height="100%"
          className="h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
        />
      </div>

      <div className="px-3 py-2 bg-[#F8FAFC] border border-slate-300 rounded-sm flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[#4A5568] truncate max-w-xl">
          <strong className="text-[#0B2C5F]">Detected Location:</strong>{' '}
          {detectedAddress || effectiveQuery}
        </span>
        <a
          href={googleMapsSearchUrl(effectiveQuery)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-sm border border-[#0B2C5F] bg-white text-[#0B2C5F] hover:bg-[#0B2C5F] hover:text-white font-semibold transition-colors shrink-0"
        >
          <ExternalLink className="w-3 h-3" />
          <span>{openMapsLabel || 'Open in Full Google Maps'}</span>
        </a>
      </div>
    </div>
  );
}

export function EvidenceGpsMap({ lang = 'en', citizenGps, photoGps, distanceMeters, openMapsLabel }) {
  if (!citizenGps && !photoGps) return null;
  const cPos = citizenGps ? [citizenGps.lat, citizenGps.lng] : null;
  const pPos = photoGps ? [photoGps.lat, photoGps.lng] : null;
  const center = pPos || cPos || NANDED_CENTER;
  const isMismatch = distanceMeters != null && distanceMeters > 250;

  return (
    <div className="border border-gov-border rounded overflow-hidden bg-white mt-2">
      <div className="px-2.5 py-1.5 bg-[#F4F6F9] border-b border-gov-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 font-semibold">
          <span className="text-[#0B2C5F]">{tr(lang, 'map.citizenPin')}</span>
          <span className={isMismatch ? 'text-red-700' : 'text-[#1E6B3A]'}>
            {tr(lang, 'map.photoGps')}
          </span>
          {distanceMeters != null && (
            <span
              className={`px-1.5 py-0.5 rounded font-mono font-bold ${
                isMismatch ? 'bg-red-100 text-red-900' : 'bg-emerald-100 text-[#1E6B3A]'
              }`}
            >
              Δ {Math.round(distanceMeters)}m
            </span>
          )}
        </div>
        <a
          href={googleMapsUrl(center[0], center[1])}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[#0B2C5F] hover:underline font-semibold"
        >
          <ExternalLink className="w-3 h-3" />
          <span>{openMapsLabel}</span>
        </a>
      </div>

      <div className="h-[160px] w-full relative z-0">
        <MapContainer center={center} zoom={14} scrollWheelZoom={false} className="h-full w-full">
          <TileLayer
            attribution="&copy; OpenStreetMap"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          {cPos && (
            <Marker position={cPos} icon={CITIZEN_PIN}>
              <Popup>{tr(lang, 'map.popupCitizen')}</Popup>
            </Marker>
          )}
          {pPos && (
            <Marker position={pPos} icon={isMismatch ? PHOTO_WARN_PIN : PHOTO_OK_PIN}>
              <Popup>{tr(lang, 'map.popupPhoto')}</Popup>
            </Marker>
          )}
          {cPos && pPos && (
            <Polyline
              positions={[cPos, pPos]}
              pathOptions={{ color: isMismatch ? '#DC2626' : '#1E6B3A', dashArray: '5,6', weight: 2 }}
            />
          )}
        </MapContainer>
      </div>
    </div>
  );
}

export function AdminHotspotMap({ hotspots, grievances = [], lang, openMapsLabel }) {
  const [layerMode, setLayerMode] = useState('road'); // 'road' (lyrs=m) | 'satellite' (lyrs=y)
  const bursts = hotspots?.burst_duplicates || [];
  const recurring = hotspots?.recurring_hotspots || [];
  const activeTickets = (grievances || []).filter(
    (g) => g.status !== 'Closed' && g.status !== 'Duplicate'
  );
  const districtCenter = [19.1550, 77.3150];
  const fullDistrictUrl = 'https://www.google.com/maps/@19.1550,77.3150,13z';

  const burstPin = makePinIcon('#D96B27', 'B');
  const recurringPin = makePinIcon('#DC2626', 'R');
  const activePin = makePinIcon('#0B2C5F', 'A');

  return (
    <div className="rounded-xl border border-slate-300 shadow-sm overflow-hidden bg-white">
      <div className="h-[380px] w-full relative z-0">
        {/* Top-Left Floating Google-Maps-Style [Map | Satellite] Pill */}
        <div className="absolute top-3 left-3 z-[400] inline-flex rounded-md border border-slate-300 bg-white shadow-md overflow-hidden text-xs font-semibold">
          <button
            type="button"
            onClick={() => setLayerMode('road')}
            className={`px-3 py-1.5 transition-colors ${
              layerMode === 'road'
                ? 'bg-[#0B2C5F] text-white'
                : 'text-[#1A202C] hover:bg-slate-100'
            }`}
          >
            Map
          </button>
          <button
            type="button"
            onClick={() => setLayerMode('satellite')}
            className={`px-3 py-1.5 border-l border-slate-300 transition-colors ${
              layerMode === 'satellite'
                ? 'bg-[#0B2C5F] text-white'
                : 'text-[#1A202C] hover:bg-slate-100'
            }`}
          >
            Satellite
          </button>
        </div>

        <MapContainer
          center={districtCenter}
          zoom={13}
          maxZoom={19}
          scrollWheelZoom
          className="h-full w-full"
        >
          {layerMode === 'road' ? (
            <TileLayer
              key="gmaps-road"
              attribution="&copy; Google Maps / OpenStreetMap"
              url="https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
              maxZoom={19}
            />
          ) : (
            <TileLayer
              key="gmaps-sat-hybrid"
              attribution="&copy; Google Maps Satellite"
              url="https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}"
              maxZoom={19}
            />
          )}
          <MapResizeFix />

          {/* 48h Burst Clusters (Amber Pin + Translucent Ring) */}
          {bursts.map((b) => {
            const isTaroda = b.primary_case_id === 'NDD-TN-0189';
            const lat = isTaroda ? 19.1725 : b.latitude ?? 19.1725;
            const lng = isTaroda ? 77.3198 : b.longitude ?? 77.3198;
            const totalReports = 1 + (b.duplicate_case_ids?.length || 0);
            return (
              <React.Fragment key={`burst-${b.primary_case_id}`}>
                <CircleMarker
                  center={[lat, lng]}
                  radius={28}
                  pathOptions={{
                    color: '#D96B27',
                    weight: 2,
                    fillColor: '#F59E0B',
                    fillOpacity: 0.28,
                  }}
                />
                <Marker position={[lat, lng]} icon={burstPin}>
                  <Popup>
                    <div className="text-xs space-y-1 min-w-[200px]">
                      <div className="inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 font-bold text-[10px]">
                        {totalReports} Combined Reports · 48h Burst
                      </div>
                      <div className="font-bold text-[#0B2C5F] font-mono">
                        CLST-{b.primary_case_id} ({trWard(b.ward, lang)})
                      </div>
                      <div>{trGrievanceTitle({ id: b.primary_case_id, title: b.title }, lang)}</div>
                      <div className="text-[#4A5568]">
                        Primary: <span className="font-mono font-semibold">{b.primary_case_id}</span>
                        {b.duplicate_case_ids?.length ? (
                          <>
                            <br />
                            Merged: <span className="font-mono">{b.duplicate_case_ids.join(', ')}</span>
                          </>
                        ) : null}
                      </div>
                      <a
                        href={googleMapsUrl(lat, lng)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#0B2C5F] font-semibold underline inline-flex items-center gap-1"
                      >
                        {openMapsLabel}
                      </a>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}

          {/* Recurring Hotspots (Crimson Pin + Corridor Highlight) */}
          {recurring.map((rh) => {
            const lat = 19.1663;
            const lng = 77.3104;
            const isVazirabad = (rh.ward || '').includes('Vazirabad');
            const cLat = isVazirabad ? lat : rh.case_citations?.[0]?.latitude ?? lat;
            const cLng = isVazirabad ? lng : rh.case_citations?.[0]?.longitude ?? lng;
            return (
              <React.Fragment key={`rec-cluster-${rh.geo_grid}`}>
                <CircleMarker
                  center={[cLat, cLng]}
                  radius={32}
                  pathOptions={{
                    color: '#991B1B',
                    weight: 2,
                    dashArray: '4,4',
                    fillColor: '#DC2626',
                    fillOpacity: 0.22,
                  }}
                />
                <Marker position={[cLat, cLng]} icon={recurringPin}>
                  <Popup>
                    <div className="text-xs space-y-1 min-w-[210px]">
                      <div className="inline-block px-1.5 py-0.5 rounded bg-red-100 text-red-900 font-bold text-[10px]">
                        {rh.case_citations?.length || 3} Repeat Cave-ins · {rh.span_days} Days
                      </div>
                      <div className="font-bold text-red-900">
                        {trWard(rh.ward, lang)} ({rh.geo_grid})
                      </div>
                      <div className="text-[#4A5568]">
                        Preventive Work Order:{' '}
                        <span className="font-mono font-bold text-[#0B2C5F]">PWO-2026-01</span>
                      </div>
                      <div className="space-y-0.5 max-h-24 overflow-y-auto">
                        {(rh.case_citations || []).map((c) => (
                          <div key={c.id} className="text-[11px] font-mono text-slate-700">
                            • {c.id} ({c.created_at})
                          </div>
                        ))}
                      </div>
                      <a
                        href={googleMapsUrl(cLat, cLng)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[#0B2C5F] font-semibold underline inline-flex items-center gap-1"
                      >
                        {openMapsLabel}
                      </a>
                    </div>
                  </Popup>
                </Marker>
              </React.Fragment>
            );
          })}

          {/* Dynamic Active Ward Tickets from Unified Store */}
          {activeTickets.slice(0, 12).map((tk) => {
            const lat = tk.latitude ?? 19.155;
            const lng = tk.longitude ?? 77.315;
            return (
              <Marker key={`active-${tk.id}`} position={[lat, lng]} icon={activePin}>
                <Popup>
                  <div className="text-xs space-y-0.5 min-w-[180px]">
                    <div className="font-mono font-bold text-[#0B2C5F]">{tk.id}</div>
                    <div className="font-semibold">{trGrievanceTitle(tk, lang)}</div>
                    <div className="text-[#4A5568]">
                      {trCat(tk.category, lang)} · {trStatus(tk.status, lang)}
                    </div>
                    <div className="text-[#0B2C5F] font-mono text-[11px]">
                      Combined Reports: {tk.report_count || 1}
                    </div>
                  </div>
                </Popup>
              </Marker>
            );
          })}
        </MapContainer>
      </div>

      {/* Compact Bottom Legend Bar + Open Full District View */}
      <div className="px-3.5 py-2 bg-[#F8FAFC] border-t border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-[#D96B27]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D96B27] inline-block" />
            {ui(lang, 'burstClusterLegend')} ({bursts.length})
          </span>
          <span className="inline-flex items-center gap-1.5 text-red-800">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
            {ui(lang, 'recurringHotspotLegend')} ({recurring.length})
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#0B2C5F]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0B2C5F] inline-block" />
            {ui(lang, 'activeWardTicketLegend')} ({activeTickets.length})
          </span>
        </div>

        <a
          href={fullDistrictUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-[#0B2C5F] hover:underline font-semibold"
        >
          <ExternalLink className="w-3 h-3" />
          {ui(lang, 'openDistrictMaps')}
        </a>
      </div>
    </div>
  );
}
