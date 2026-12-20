import { AttachmentMimeType, VALIDATION_LIMITS } from '../types/hvac';

export interface CompressedPhotoResult {
  fileName: string;
  mimeType: AttachmentMimeType;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

const TARGET_MAX_DATA_URL_LEN = 540_000; // Keep compressed photos small enough for fast local persistence

export function isPdfFile(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

export function isImageFile(file: File): boolean {
  return (
    file.type.startsWith('image/') ||
    /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(file.name)
  );
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function dataUrlToBlob(dataUrl: string, fallbackMime = 'application/pdf'): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const mimeType = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error(`Could not read "${file.name}".`));
      }
    };
    reader.onerror = () => {
      reject(new Error(`Could not read "${file.name}".`));
    };
    reader.readAsDataURL(file);
  });
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`Could not read "${file.name}" as an image.`));
    };
    img.src = objectUrl;
  });
}

function renderToCanvasDataUrl(
  img: HTMLImageElement,
  maxDimension: number,
  quality: number
): { dataUrl: string; width: number; height: number } {
  const naturalWidth = img.naturalWidth || img.width || 1;
  const naturalHeight = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas is unavailable for image compression.');
  }

  // Fill white behind transparent PNGs before encoding JPEG
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, width, height };
}

/**
 * Compresses any uploaded photo (including large mobile camera images) client-side
 * so it uploads fast, looks crisp on desktop & mobile, and stays compact for
 * the app's independent server-side store.
 */
export async function compressPhotoFile(file: File): Promise<CompressedPhotoResult> {
  if (!isImageFile(file)) {
    throw new Error(`"${file.name}" is not a supported image file.`);
  }

  const img = await loadImageFromFile(file);

  const attempts: Array<{ maxDim: number; quality: number }> = [
    { maxDim: 1280, quality: 0.8 },
    { maxDim: 1280, quality: 0.68 },
    { maxDim: 1024, quality: 0.62 },
    { maxDim: 860, quality: 0.55 },
    { maxDim: 720, quality: 0.5 },
  ];

  let chosen: { dataUrl: string; width: number; height: number } | null = null;
  for (const step of attempts) {
    const attempt = renderToCanvasDataUrl(img, step.maxDim, step.quality);
    chosen = attempt;
    if (attempt.dataUrl.length <= TARGET_MAX_DATA_URL_LEN) {
      break;
    }
  }

  if (!chosen || chosen.dataUrl.length > VALIDATION_LIMITS.photoDataUrlMax) {
    throw new Error(`"${file.name}" is still too large after compression. Try a smaller photo.`);
  }

  const cleanName = (file.name || 'photo.jpg')
    .trim()
    .slice(0, VALIDATION_LIMITS.photoFileNameMax);

  return {
    fileName: cleanName || 'photo.jpg',
    mimeType: 'image/jpeg',
    dataUrl: chosen.dataUrl,
    width: chosen.width,
    height: chosen.height,
    sizeBytes: chosen.dataUrl.length,
  };
}

/**
 * Prepares either a picture (compressed to JPEG) or a PDF document (up to 10 MB)
 * for storage on the DispatchFlow server.
 */
export async function prepareAttachmentFile(
  file: File,
  allowPdf: boolean
): Promise<CompressedPhotoResult> {
  if (isPdfFile(file)) {
    if (!allowPdf) {
      throw new Error(`"${file.name}" is a PDF. Upload it from the Documents button on the Mass Save page.`);
    }
    if (file.size > VALIDATION_LIMITS.pdfMaxBytes) {
      throw new Error(
        `"${file.name}" is ${formatFileSize(file.size)}. Maximum PDF size is ${formatFileSize(
          VALIDATION_LIMITS.pdfMaxBytes
        )}.`
      );
    }

    const rawDataUrl = await readFileAsDataUrl(file);
    const commaIdx = rawDataUrl.indexOf(',');
    const base64Body = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;
    const normalizedDataUrl = `data:application/pdf;base64,${base64Body}`;

    const cleanName = (file.name || 'document.pdf')
      .trim()
      .slice(0, VALIDATION_LIMITS.photoFileNameMax);

    return {
      fileName: cleanName || 'document.pdf',
      mimeType: 'application/pdf',
      dataUrl: normalizedDataUrl,
      width: 0,
      height: 0,
      sizeBytes: file.size || base64Body.length,
    };
  }

  if (isImageFile(file)) {
    return compressPhotoFile(file);
  }

  throw new Error(
    allowPdf
      ? `"${file.name}" is not supported. Please upload a picture or PDF file.`
      : `"${file.name}" is not a supported image file.`
  );
}
