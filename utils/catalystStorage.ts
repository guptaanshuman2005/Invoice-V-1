import {
  isCatalystConfigured,
  CATALYST_STRATUS_BUCKET,
} from '../catalyst';
import { getFirebaseIdToken } from './firebaseAuth';

const WORKSPACE_API_BASE = (
  (import.meta.env.VITE_CASHFREE_FUNCTION_URL as string) ||
  'https://invoicepro-60091577554.catalystserverless.in/server/cashfree_api'
).replace(/\/$/, '');

/**
 * Convert a File to a base64 Data URL.
 */
const readFileAsDataUrl = (file: File): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

/**
 * Compresses raster images (PNG/JPEG/WebP) to crisp invoice-ready dimensions (max 800px wide)
 * while preserving PNG transparency for logos and digital signatures.
 */
async function compressImageFile(file: File, maxDim = 800): Promise<{ dataUrl: string; contentType: string; ext: string } | null> {
  // SVG blocked intentionally to prevent stored XSS attacks on public image URLs
  const allowedRaster = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'];
  if (!allowedRaster.includes(file.type.toLowerCase())) {
    return null;
  }
  if (file.type === 'image/gif') {
    const raw = await readFileAsDataUrl(file);
    if (!raw) return null;
    return { dataUrl: raw, contentType: 'image/gif', ext: 'gif' };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        if (width >= height) {
          height = Math.round((height * maxDim) / width);
          width = maxDim;
        } else {
          width = Math.round((width * maxDim) / height);
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        void readFileAsDataUrl(file).then((raw) =>
          resolve(raw ? { dataUrl: raw, contentType: file.type || 'image/png', ext: 'png' } : null)
        );
        return;
      }
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      // Keep PNG for logos/signatures to preserve transparency; JPEG for photos
      const isJpeg = file.type === 'image/jpeg' || file.type === 'image/jpg';
      const outType = isJpeg ? 'image/jpeg' : 'image/png';
      const outExt = isJpeg ? 'jpg' : 'png';
      const dataUrl = isJpeg ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png');
      resolve({ dataUrl, contentType: outType, ext: outExt });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      void readFileAsDataUrl(file).then((raw) =>
        resolve(raw ? { dataUrl: raw, contentType: file.type || 'image/png', ext: 'png' } : null)
      );
    };
    img.src = objectUrl;
  });
}

/**
 * Upload files (company logos, signatures, documents) to Zoho Catalyst Stratus
 * via the Firebase-JWT-authenticated server endpoint so uploads work across all domains.
 * Falls back cleanly to a compressed Data URL (~40 KB) when offline or unauthenticated.
 */
export const uploadFileToCatalyst = async (
  file: File,
  _bucketName: string = CATALYST_STRATUS_BUCKET,
  customPath?: string
): Promise<string | null> => {
  const compressed = await compressImageFile(file);
  if (!compressed) return null;

  if (!isCatalystConfigured) {
    return compressed.dataUrl;
  }

  try {
    const token = await getFirebaseIdToken();
    if (!token) {
      return compressed.dataUrl;
    }

    const rawKey = (customPath || `uploads/${Date.now()}.${compressed.ext}`)
      .replace(/^\/+/, '')
      .replace(/\.[^/.]+$/, `.${compressed.ext}`);

    const response = await fetch(`${WORKSPACE_API_BASE}/workspace/upload-asset`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Token': token,
      },
      body: JSON.stringify({
        path: rawKey,
        contentType: compressed.contentType,
        base64Data: compressed.dataUrl,
      }),
    });

    if (!response.ok) {
      console.warn('[Stratus Upload] Server returned HTTP', response.status, '— using compressed local fallback.');
      return compressed.dataUrl;
    }

    const json = await response.json().catch(() => ({}));
    if (json?.ok && typeof json.url === 'string') {
      return json.url;
    }

    return compressed.dataUrl;
  } catch (error) {
    console.warn('[Stratus Upload] Falling back to compressed data URL:', error);
    return compressed.dataUrl;
  }
};
