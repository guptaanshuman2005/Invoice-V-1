import {
  isCatalystConfigured,
  CATALYST_STRATUS_BUCKET,
  CATALYST_STRATUS_BUCKET_URL,
} from '../catalyst';

/**
 * Convert a File to a base64 Data URL as a zero-downtime local fallback.
 */
const readFileAsDataUrl = (file: File): Promise<string | null> =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });

/**
 * Upload files (company logos, signatures, documents) to Zoho Catalyst Stratus.
 * Falls back cleanly to a local Data URL when Stratus/session auth is unavailable.
 */
export const uploadFileToCatalyst = async (
  file: File,
  bucketName: string = CATALYST_STRATUS_BUCKET,
  customPath?: string
): Promise<string | null> => {
  if (!isCatalystConfigured) {
    console.warn('Catalyst is not configured. Falling back to local data URL.');
    return readFileAsDataUrl(file);
  }

  const objectKey = (customPath || `uploads/${Date.now()}_${file.name}`).replace(/^\/+/, '');
  const baseUrl =
    bucketName === CATALYST_STRATUS_BUCKET
      ? CATALYST_STRATUS_BUCKET_URL
      : `https://${bucketName}-development.zohostratus.in`;

  try {
    // 1. Try Catalyst Web SDK Stratus client if available in an authenticated Catalyst session
    const catalystSdk = typeof window !== 'undefined' ? (window as any).catalyst : null;
    if (catalystSdk?.stratus) {
      const bucket = catalystSdk.stratus().bucket(bucketName);
      if (bucket?.putObject) {
        await bucket.putObject(objectKey, file, {
          overwrite: true,
          contentType: file.type || 'application/octet-stream',
        });
        return `${baseUrl}/${objectKey}`;
      }
    }

    // 2. Fallback to direct Stratus PUT (works when session/CORS permits)
    const response = await fetch(`${baseUrl}/${objectKey}`, {
      method: 'PUT',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        overwrite: 'true',
      },
      body: file,
    });

    if (!response.ok) {
      console.warn('Remote Stratus upload not available, falling back to local data URL.');
      return readFileAsDataUrl(file);
    }

    return `${baseUrl}/${objectKey}`;
  } catch (error) {
    console.warn('Falling back to local data URL due to error:', error);
    return readFileAsDataUrl(file);
  }
};
