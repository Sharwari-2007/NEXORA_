import React, { useEffect } from 'react';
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
import { ExternalLink, LocateFixed, MapPin } from 'lucide-react';
import { trCat, trStatus, trWard } from '../i18n';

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

function Recenter({ center, zoom }) {
  const map = useMap();
  useEffect(() => {
    if (center && center[0] != null && center[1] != null) {
      map.setView(center, zoom ?? map.getZoom(), { animate: true });
    }
  }, [center?.[0], center?.[1], zoom, map]);
  return null;
}

function ClickPicker({ onPick }) {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    },
  });
  return null;
}

export function googleMapsUrl(lat, lng) {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

export function CitizenLocationMap({
  lat,
  lng,
  onChange,
  onDetectGps,
  detectLabel,
  openMapsLabel,
  pinHint,
}) {
  const currentLat = lat ?? NANDED_CENTER[0];
  const currentLng = lng ?? NANDED_CENTER[1];

  return (
    <div className="border border-gov-border rounded overflow-hidden bg-white">
      <div className="px-3 py-1.5 bg-[#F4F6F9] border-b border-gov-border flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1 font-semibold text-[#0B2C5F]">
          <MapPin className="w-3.5 h-3.5 text-[#D96B27]" />
          <span className="font-mono">
            {currentLat.toFixed(5)}, {currentLng.toFixed(5)}
          </span>
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDetectGps}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0B2C5F] text-white font-semibold hover:bg-[#071E42]"
          >
            <LocateFixed className="w-3 h-3" />
            <span>{detectLabel}</span>
          </button>
          <a
            href={googleMapsUrl(currentLat, currentLng)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-gov-border bg-white text-[#0B2C5F] hover:bg-slate-50 font-medium"
          >
            <ExternalLink className="w-3 h-3" />
            <span>{openMapsLabel}</span>
          </a>
        </div>
      </div>

      <div className="h-[190px] w-full relative z-0">
        <MapContainer
          center={[currentLat, currentLng]}
          zoom={13}
          scrollWheelZoom={false}
          className="h-full w-full"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <Recenter center={[currentLat, currentLng]} />
          <ClickPicker onPick={onChange} />
          <Marker position={[currentLat, currentLng]} icon={CITIZEN_PIN}>
            <Popup>
              <div className="text-xs font-semibold">
                {pinHint} ({currentLat.toFixed(4)}, {currentLng.toFixed(4)})
              </div>
            </Popup>
          </Marker>
        </MapContainer>
      </div>
    </div>
  );
}

export function EvidenceGpsMap({ citizenGps, photoGps, distanceMeters, openMapsLabel }) {
  if (!citizenGps && !photoGps) return null;
  const cPos = citizenGps ? [citizenGps.lat, citizenGps.lng] : null;
  const pPos = photoGps ? [photoGps.lat, photoGps.lng] : null;
  const center = pPos || cPos || NANDED_CENTER;
  const isMismatch = distanceMeters != null && distanceMeters > 250;

  return (
    <div className="border border-gov-border rounded overflow-hidden bg-white mt-2">
      <div className="px-2.5 py-1.5 bg-[#F4F6F9] border-b border-gov-border flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-2 font-semibold">
          <span className="text-[#0B2C5F]">Citizen Pin (C)</span>
          <span className={isMismatch ? 'text-red-700' : 'text-[#1E6B3A]'}>
            Photo GPS (P)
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
              <Popup>Citizen Complaint Pin</Popup>
            </Marker>
          )}
          {pPos && (
            <Marker position={pPos} icon={isMismatch ? PHOTO_WARN_PIN : PHOTO_OK_PIN}>
              <Popup>Officer Photo EXIF GPS</Popup>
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

export function AdminHotspotMap({ hotspots, lang, openMapsLabel }) {
  const bursts = hotspots?.burst_duplicates || [];
  const recurring = hotspots?.recurring_hotspots || [];

  return (
    <div className="border border-gov-border rounded overflow-hidden bg-white">
      <div className="px-3 py-1.5 bg-[#F4F6F9] border-b border-gov-border flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold">
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1 text-[#0B2C5F]">
            <span className="w-2.5 h-2.5 rounded-full bg-[#D96B27] inline-block" />
            48h Burst Duplicates ({bursts.length})
          </span>
          <span className="inline-flex items-center gap-1 text-red-800">
            <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
            Recurring Hotspots ({recurring.length})
          </span>
        </div>
        <span className="text-[#4A5568]">Nanded District (19.1383, 77.3210)</span>
      </div>

      <div className="h-[260px] w-full relative z-0">
        <MapContainer
          center={NANDED_CENTER}
          zoom={12}
          scrollWheelZoom={false}
          className="h-full w-full"
        >
          <TileLayer
            attribution="&copy; OpenStreetMap"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />

          {bursts.map((b) => {
            const lat = b.latitude ?? 19.1815;
            const lng = b.longitude ?? 77.3322;
            return (
              <CircleMarker
                key={`burst-${b.primary_case_id}`}
                center={[lat, lng]}
                radius={14}
                pathOptions={{ color: '#D96B27', fillColor: '#F59E0B', fillOpacity: 0.55 }}
              >
                <Popup>
                  <div className="text-xs space-y-1">
                    <div className="font-bold text-[#0B2C5F]">
                      {b.primary_case_id} ({trWard(b.ward, lang)})
                    </div>
                    <div>{b.title}</div>
                    <div className="text-[#4A5568]">
                      Duplicates: {b.duplicate_case_ids.join(', ')}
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
              </CircleMarker>
            );
          })}

          {recurring.flatMap((rh) =>
            (rh.case_citations || []).map((c) => {
              const lat = c.latitude ?? 19.1663;
              const lng = c.longitude ?? 77.3104;
              return (
                <CircleMarker
                  key={`rec-${c.id}`}
                  center={[lat, lng]}
                  radius={9}
                  pathOptions={{ color: '#991B1B', fillColor: '#DC2626', fillOpacity: 0.7 }}
                >
                  <Popup>
                    <div className="text-xs space-y-1">
                      <div className="font-bold text-red-900">
                        {c.id} ({c.created_at})
                      </div>
                      <div>
                        {trCat(c.category, lang)} · {trStatus(c.status, lang)}
                      </div>
                      <div>{c.title}</div>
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
                </CircleMarker>
              );
            })
          )}
        </MapContainer>
      </div>
    </div>
  );
}
