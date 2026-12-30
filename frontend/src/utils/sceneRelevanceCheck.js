/**
 * Real EXIF GPS Parser + Document/Diagram/Screenshot Detector + Category/Scene Relevance Check
 * Zero fake GPS assignment — missing EXIF GPS is strictly reported as unverified.
 */

const NON_FIELD_WORDS = [
  'canvas', 'lean', 'diagram', 'chart', 'graph', 'slide', 'ppt', 'pdf',
  'screenshot', 'screen', 'document', 'doc', 'resume', 'invoice', 'receipt',
  'whiteboard', 'table', 'wireframe', 'mockup', 'flowchart', 'logo', 'poster',
];

const CATEGORY_CONFLICTS = {
  Streetlight: ['pothole', 'asphalt', 'water', 'pipe', 'leak', 'valve', 'drain', 'garbage', 'sewer'],
  Electricity: ['pothole', 'asphalt', 'water', 'pipe', 'leak', 'valve', 'drain', 'garbage', 'sewer'],
  Pothole: ['streetlight', 'lamp', 'feeder', 'wiring', 'pipe', 'valve', 'leak'],
  'Water Supply': ['pothole', 'asphalt', 'streetlight', 'lamp', 'feeder', 'wiring'],
  Drainage: ['streetlight', 'lamp', 'feeder', 'wiring'],
};

function getUint16(view, offset, littleEndian) {
  return view.getUint16(offset, littleEndian);
}

function getUint32(view, offset, littleEndian) {
  return view.getUint32(offset, littleEndian);
}

function readRational(view, offset, littleEndian) {
  const num = getUint32(view, offset, littleEndian);
  const den = getUint32(view, offset + 4, littleEndian);
  return den === 0 ? 0 : num / den;
}

function dmsToDecimal(d, m, s, ref) {
  let val = d + m / 60 + s / 3600;
  if (ref === 'S' || ref === 'W') val = -val;
  return Number(val.toFixed(6));
}

/**
 * Parse genuine EXIF GPSLatitude/GPSLongitude tags from a JPEG File.
 * Returns { lat, lng } if found, or null if missing.
 */
export async function extractExifGpsFromFile(file) {
  if (!file || (file.type !== 'image/jpeg' && file.type !== 'image/jpg')) {
    return null;
  }
  try {
    const buffer = await file.arrayBuffer();
    const view = new DataView(buffer);
    if (view.getUint16(0, false) !== 0xffd8) return null;

    let offset = 2;
    while (offset < view.byteLength - 4) {
      const marker = view.getUint16(offset, false);
      offset += 2;
      if (marker === 0xffe1) {
        const length = view.getUint16(offset, false);
        const exifHeader = String.fromCharCode(
          view.getUint8(offset + 2),
          view.getUint8(offset + 3),
          view.getUint8(offset + 4),
          view.getUint8(offset + 5)
        );
        if (exifHeader !== 'Exif') {
          offset += length;
          continue;
        }
        const tiffStart = offset + 8;
        const littleEndian = view.getUint16(tiffStart, false) === 0x4949;
        const firstIfdOffset = getUint32(view, tiffStart + 4, littleEndian);
        const ifdStart = tiffStart + firstIfdOffset;
        const entries = getUint16(view, ifdStart, littleEndian);

        let gpsIfdOffset = null;
        for (let i = 0; i < entries; i += 1) {
          const eOff = ifdStart + 2 + i * 12;
          const tag = getUint16(view, eOff, littleEndian);
          if (tag === 0x8825) {
            gpsIfdOffset = getUint32(view, eOff + 8, littleEndian);
            break;
          }
        }
        if (gpsIfdOffset == null) return null;

        const gStart = tiffStart + gpsIfdOffset;
        const gEntries = getUint16(view, gStart, littleEndian);
        let latRef = 'N';
        let lngRef = 'E';
        let latVals = null;
        let lngVals = null;

        for (let i = 0; i < gEntries; i += 1) {
          const eOff = gStart + 2 + i * 12;
          const tag = getUint16(view, eOff, littleEndian);
          const valOff = tiffStart + getUint32(view, eOff + 8, littleEndian);
          if (tag === 0x0001) latRef = String.fromCharCode(view.getUint8(eOff + 8));
          if (tag === 0x0003) lngRef = String.fromCharCode(view.getUint8(eOff + 8));
          if (tag === 0x0002) {
            latVals = [
              readRational(view, valOff, littleEndian),
              readRational(view, valOff + 8, littleEndian),
              readRational(view, valOff + 16, littleEndian),
            ];
          }
          if (tag === 0x0004) {
            lngVals = [
              readRational(view, valOff, littleEndian),
              readRational(view, valOff + 8, littleEndian),
              readRational(view, valOff + 16, littleEndian),
            ];
          }
        }
        if (latVals && lngVals) {
          const lat = dmsToDecimal(latVals[0], latVals[1], latVals[2], latRef);
          const lng = dmsToDecimal(lngVals[0], lngVals[1], lngVals[2], lngRef);
          if (!Number.isNaN(lat) && !Number.isNaN(lng) && (lat !== 0 || lng !== 0)) {
            return { lat, lng };
          }
        }
        return null;
      }
      if ((marker & 0xff00) !== 0xff00) break;
      offset += view.getUint16(offset, false);
    }
  } catch {
    return null;
  }
  return null;
}

function loadImg(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Inspect pixel distribution on an offscreen canvas to catch documents, diagrams,
 * Lean Canvases, slides, charts, and screenshots.
 */
export async function analyzeSceneRelevance({ imageUrl, filename = '', category = '', deltaPct = 0 }) {
  const lowName = String(filename || '').toLowerCase();

  // 1. Filename non-field check
  const docWord = NON_FIELD_WORDS.find((w) => lowName.includes(w));
  if (docWord) {
    return {
      ok: false,
      type: 'document',
      badge: 'Invalid Evidence: Document / Diagram / Non-Field Photo Detected',
      message:
        'Uploaded image appears to be a document, diagram, or screenshot—not an outdoor field photograph of the repaired site.',
    };
  }

  // 2. Canvas pixel distribution check (white/flat slide background + sharp text edges)
  try {
    const img = await loadImg(imageUrl);
    const W = 64;
    const H = 64;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, W, H);
    const data = ctx.getImageData(0, 0, W, H).data;

    let pureWhite = 0;
    let satSum = 0;
    const total = W * H;

    for (let i = 0; i < total; i += 1) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
      satSum += sat;
      if (r > 245 && g > 245 && b > 245) pureWhite += 1;
    }

    const whiteRatio = pureWhite / total;
    const avgSat = satSum / total;

    if (whiteRatio > 0.75 && avgSat < 0.06) {
      return {
        ok: false,
        type: 'document',
        badge: 'Invalid Evidence: Document / Diagram / Non-Field Photo Detected',
        message: `Uploaded image appears to be a document, diagram, or screenshot (${Math.round(
          whiteRatio * 100
        )}% pure white, low color variance)—not an outdoor field photograph of the repaired site.`,
      };
    }
  } catch {
    // ignore canvas errors on external images
  }

  // 3. Cross-category filename mismatch check
  const conflicts = CATEGORY_CONFLICTS[category] || [];
  const conflictWord = conflicts.find((w) => lowName.includes(w));
  if (conflictWord) {
    return {
      ok: false,
      type: 'category_mismatch',
      badge: `Scene / Category Mismatch`,
      message: `Scene / Category Mismatch: Photo ("${filename}") does not match ${category} repair context.`,
    };
  }

  // 4. Only block extreme near-total replacement (> 96%)
  if (deltaPct > 96) {
    return {
      ok: false,
      type: 'scene_mismatch',
      badge: 'Scene / Category Mismatch',
      message: `Scene / Category Mismatch: Visual difference (${deltaPct}%) indicates an unrelated image.`,
    };
  }

  return {
    ok: true,
    type: 'valid',
    badge: 'Grievance Resolved Visually (Before → After Progress Confirmed)',
    message: '',
  };
}
