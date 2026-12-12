const MAX_IMAGE_BYTES = 250 * 1024;
const MAX_RECEIPT_BYTES = 350 * 1024;

function decodeBase64DataUrl(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mime = match[1].toLowerCase();
  const b64 = match[2];
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { mime, bytes };
  } catch {
    return null;
  }
}

function matchesMagicBytes(mime: string, bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (mime === 'image/png') {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  if (mime === 'application/pdf') {
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  }
  return false;
}

export function validateProductImage(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value.trim() === '') return null;
  const trimmed = value.trim();

  if (trimmed.startsWith('https://')) {
    if (trimmed.length > 500) {
      throw new Error('Image URL is too long');
    }
    new URL(trimmed);
    return trimmed;
  }

  const decoded = decodeBase64DataUrl(trimmed);
  if (!decoded) {
    throw new Error('Image must be a valid PNG, JPEG, or WebP data URL or HTTPS URL');
  }
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(decoded.mime)) {
    throw new Error('Only PNG, JPEG, and WebP images are permitted');
  }
  if (decoded.bytes.length > MAX_IMAGE_BYTES) {
    throw new Error('Product image must be 250 KB or smaller');
  }
  if (!matchesMagicBytes(decoded.mime, decoded.bytes)) {
    throw new Error('Image file content does not match declared image type');
  }
  return trimmed;
}

export function validateReceiptAttachment(
  dataUrl: string | null | undefined,
  name?: string | null,
): { data: string; mime: string; name: string } | null {
  if (!dataUrl || dataUrl.trim() === '') return null;
  const decoded = decodeBase64DataUrl(dataUrl.trim());
  if (!decoded) {
    throw new Error('Receipt must be a valid base64 data URL (PNG, JPEG, WebP, or PDF)');
  }
  if (!['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(decoded.mime)) {
    throw new Error('Receipt only supports PNG, JPEG, WebP, or PDF');
  }
  if (decoded.bytes.length > MAX_RECEIPT_BYTES) {
    throw new Error('Receipt attachment must be 350 KB or smaller');
  }
  if (!matchesMagicBytes(decoded.mime, decoded.bytes)) {
    throw new Error('Receipt file signature does not match declared file type');
  }
  const safeName = (name ?? 'receipt')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100);
  return {
    data: dataUrl.trim(),
    mime: decoded.mime,
    name: safeName || 'receipt',
  };
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function parsePositiveIntId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

export function sanitizeCsvLikeSearch(raw: string | undefined): string {
  return (raw ?? '').trim().slice(0, 100);
}
