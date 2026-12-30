/**
 * Nanded District Fast-Lookup Landmark Dictionary + Nominatim Geocoder
 * Supports instant forward geocoding and pin-drag reverse geocoding.
 */

export const NANDED_LANDMARKS = [
  {
    lat: 19.1815,
    lng: 77.3322,
    label: 'Taroda Naka Junction, Nanded',
    ward: 'Ward 8 - Taroda Naka',
    geo_grid: '19.18N-77.33E',
    keywords: ['taroda naka', 'taroda', 'taroda naka junction', 'taroda signal', 'water tank taroda'],
  },
  {
    lat: 19.1663,
    lng: 77.3104,
    label: 'Vazirabad Bus Stop, Station Road, Nanded',
    ward: 'Ward 12 - Vazirabad',
    geo_grid: '19.16N-77.31E',
    keywords: ['vazirabad', 'vazirabad bus stop', 'vazirabad chowk', 'old post office vazirabad', 'wazirabad'],
  },
  {
    lat: 19.1636,
    lng: 77.3131,
    label: 'Station Road, Vazirabad, Nanded',
    ward: 'Ward 12 - Vazirabad',
    geo_grid: '19.16N-77.31E',
    keywords: ['station road', 'main station road', 'station rd'],
  },
  {
    lat: 19.1604,
    lng: 77.3149,
    label: 'Hazur Sahib Nanded Railway Station',
    ward: 'Ward 12 - Vazirabad',
    geo_grid: '19.16N-77.31E',
    keywords: ['railway station', 'nanded railway station', 'nanded station', 'train station'],
  },
  {
    lat: 19.1806,
    lng: 77.3189,
    label: 'Guru Gobind Singh Ji Airport Road, Nanded',
    ward: 'Ward 8 - Taroda Naka',
    geo_grid: '19.18N-77.33E',
    keywords: ['airport', 'airport road', 'guru gobind singh ji airport', 'shri guru gobind singh ji airport'],
  },
  {
    lat: 19.1157,
    lng: 77.2916,
    label: 'Vishnupuri Main Chowk, Nanded',
    ward: 'Ward 15 - Shivaji Nagar',
    geo_grid: '19.15N-77.32E',
    keywords: ['vishnupuri', 'vishnupuri chowk', 'vishnupuri main square', 'visnupuri'],
  },
  {
    lat: 19.1114,
    lng: 77.2923,
    label: 'SGGSIE&T Campus, Vishnupuri, Nanded',
    ward: 'Ward 15 - Shivaji Nagar',
    geo_grid: '19.15N-77.32E',
    keywords: ['sggs', 'sggsiet', 'sggsie&t', 'sggs college', 'engineering college vishnupuri'],
  },
  {
    lat: 19.1412,
    lng: 77.2945,
    label: 'CIDCO Sector B, Nanded',
    ward: 'Ward 4 - CIDCO Nanded',
    geo_grid: '19.14N-77.29E',
    keywords: ['cidco', 'cidco nanded', 'sector b', 'new nanded'],
  },
  {
    lat: 19.1520,
    lng: 77.3228,
    label: 'Shivaji Nagar, Nanded',
    ward: 'Ward 15 - Shivaji Nagar',
    geo_grid: '19.15N-77.32E',
    keywords: ['shivaji nagar', 'shivajinagar', 'guru gobind singh ji chowk'],
  },
  {
    lat: 19.1497,
    lng: 77.3264,
    label: 'Itwara Bazar, Old Nanded',
    ward: 'Ward 15 - Shivaji Nagar',
    geo_grid: '19.15N-77.32E',
    keywords: ['itwara', 'itwara bazar', 'itwara bazaar', 'old nanded'],
  },
  {
    lat: 19.1710,
    lng: 77.3018,
    label: 'Bhagya Nagar, Nanded',
    ward: 'Ward 6 - Bhagya Nagar',
    geo_grid: '19.17N-77.30E',
    keywords: ['bhagya nagar', 'bhagyanagar', 'iti corner'],
  },
  {
    lat: 19.1492,
    lng: 77.3309,
    label: 'Takht Sachkhand Sri Hazur Sahib, Nanded',
    ward: 'Ward 15 - Shivaji Nagar',
    geo_grid: '19.15N-77.32E',
    keywords: ['hazur sahib', 'gurudwara', 'sachkhand', 'godavari ghat', 'nagina ghat'],
  },
  {
    lat: 19.1578,
    lng: 77.3196,
    label: 'Kalamandir / Hingoli Gate, Nanded',
    ward: 'Ward 12 - Vazirabad',
    geo_grid: '19.16N-77.31E',
    keywords: ['kalamandir', 'hingoli gate', 'gokul nagar'],
  },
  {
    lat: 19.1383,
    lng: 77.3210,
    label: 'District Collectorate, Nanded',
    ward: 'Ward 12 - Vazirabad',
    geo_grid: '19.16N-77.31E',
    keywords: ['collectorate', 'collector office', 'nwcmc', 'mahanagarpalika'],
  },
];

function matchNearestWard(lat, lng) {
  let best = NANDED_LANDMARKS[0];
  let bestDist = Infinity;
  for (const lm of NANDED_LANDMARKS) {
    const d = Math.hypot(lm.lat - lat, lm.lng - lng);
    if (d < bestDist) {
      bestDist = d;
      best = lm;
    }
  }
  return { ward: best.ward, geo_grid: best.geo_grid, nearestLabel: best.label, distDeg: bestDist };
}

export async function forwardGeocodeNanded(rawQuery) {
  const q = String(rawQuery || '').trim();
  if (q.length < 3) return null;
  const low = q.toLowerCase();

  // 1. Instant local Nanded dictionary match (zero latency)
  let bestLocal = null;
  let bestScore = 0;
  for (const lm of NANDED_LANDMARKS) {
    for (const kw of lm.keywords) {
      if (low === kw) {
        bestLocal = lm;
        bestScore = 100;
        break;
      }
      if (low.includes(kw)) {
        const s = 50 + kw.length;
        if (s > bestScore) {
          bestScore = s;
          bestLocal = lm;
        }
      } else if (kw.includes(low) && low.length >= 4) {
        const s = 30 + low.length;
        if (s > bestScore) {
          bestScore = s;
          bestLocal = lm;
        }
      }
    }
  }
  if (bestLocal && bestScore >= 40) {
    return {
      lat: Number(bestLocal.lat.toFixed(5)),
      lng: Number(bestLocal.lng.toFixed(5)),
      label: bestLocal.label,
      ward: bestLocal.ward,
      geo_grid: bestLocal.geo_grid,
      source: 'nanded_dict',
    };
  }

  // 2. Free Nominatim OpenStreetMap API for any other Nanded street/address
  try {
    const search = /nanded/i.test(q) ? q : `${q}, Nanded, Maharashtra, India`;
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(search)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const first = rows[0];
    const lat = Number(parseFloat(first.lat).toFixed(5));
    const lng = Number(parseFloat(first.lon).toFixed(5));
    if (Number.isNaN(lat) || Number.isNaN(lng)) return null;
    const near = matchNearestWard(lat, lng);
    return {
      lat,
      lng,
      label: first.display_name || q,
      ward: near.ward,
      geo_grid: near.geo_grid,
      source: 'nominatim',
    };
  } catch {
    return null;
  }
}

export async function reverseGeocodeNanded(lat, lng) {
  const near = matchNearestWard(lat, lng);
  // Instant match if within ~350m of a known landmark
  if (near.distDeg < 0.0032) {
    return {
      label: near.nearestLabel,
      ward: near.ward,
      geo_grid: near.geo_grid,
      source: 'nanded_dict',
    };
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
      lat
    )}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address || {};
      const parts = [
        addr.road || addr.pedestrian || addr.neighbourhood || addr.suburb,
        addr.suburb !== addr.neighbourhood ? addr.suburb : null,
        addr.city || addr.town || 'Nanded',
      ].filter(Boolean);
      const label = parts.length ? parts.join(', ') : data?.display_name || near.nearestLabel;
      return {
        label,
        ward: near.ward,
        geo_grid: near.geo_grid,
        source: 'nominatim',
      };
    }
  } catch {
    // fallback below
  }

  return {
    label: `Near ${near.nearestLabel} (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
    ward: near.ward,
    geo_grid: near.geo_grid,
    source: 'fallback',
  };
}
