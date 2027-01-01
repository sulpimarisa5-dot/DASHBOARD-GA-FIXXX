export interface CompressedCameraPhoto {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  fileName: string;
  sizeBytes: number;
  width: number;
  height: number;
}

function estimateBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function encodeCanvasAutoCompress(
  canvas: HTMLCanvasElement,
  filePrefix: string,
  maxBytes = 320_000,
): CompressedCameraPhoto {
  let quality = 0.78;
  let dataUrl = canvas.toDataURL('image/jpeg', quality);
  let base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  let sizeBytes = estimateBase64Bytes(base64);

  while (sizeBytes > maxBytes && quality > 0.36) {
    quality = Math.max(0.35, Number((quality - 0.1).toFixed(2)));
    dataUrl = canvas.toDataURL('image/jpeg', quality);
    base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    sizeBytes = estimateBase64Bytes(base64);
  }

  // Kualitas terendah pun masih di atas batas: kecilkan dimensi bertahap
  // supaya hasil kompresi benar-benar tidak melebihi maxBytes (penting
  // untuk kuota localStorage/Firestore), bukan hanya mendekatinya.
  let workCanvas = canvas;
  while (sizeBytes > maxBytes && workCanvas.width > 160 && workCanvas.height > 160) {
    const next = document.createElement('canvas');
    next.width = Math.max(160, Math.round(workCanvas.width * 0.8));
    next.height = Math.max(160, Math.round(workCanvas.height * 0.8));
    const nextCtx = next.getContext('2d');
    if (!nextCtx) break;
    nextCtx.drawImage(workCanvas, 0, 0, next.width, next.height);
    workCanvas = next;
    dataUrl = workCanvas.toDataURL('image/jpeg', quality);
    base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    sizeBytes = estimateBase64Bytes(base64);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const cleanPrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'temuan';
  return {
    dataUrl,
    base64,
    mimeType: 'image/jpeg',
    fileName: `${cleanPrefix}_${stamp}.jpg`,
    sizeBytes,
    width: workCanvas.width,
    height: workCanvas.height,
  };
}

export function compressVideoFrameToJpeg(
  video: HTMLVideoElement,
  filePrefix = 'temuan',
  maxDimension = 1280,
  maxBytes = 320_000,
): CompressedCameraPhoto {
  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;
  const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas tidak tersedia untuk kompresi foto.');
  }
  ctx.drawImage(video, 0, 0, targetW, targetH);
  return encodeCanvasAutoCompress(canvas, filePrefix, maxBytes);
}

export function compressImageFileToJpeg(
  file: File,
  filePrefix = 'temuan',
  maxDimension = 1280,
  maxBytes = 320_000,
): Promise<CompressedCameraPhoto> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const srcW = img.naturalWidth || 1280;
        const srcH = img.naturalHeight || 720;
        const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
        const targetW = Math.max(1, Math.round(srcW * scale));
        const targetH = Math.max(1, Math.round(srcH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas tidak tersedia untuk kompresi foto.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        URL.revokeObjectURL(objectUrl);
        resolve(encodeCanvasAutoCompress(canvas, filePrefix, maxBytes));
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Gagal mengompresi foto kamera.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('File foto kamera tidak dapat dibaca.'));
    };
    img.src = objectUrl;
  });
}

export interface CompressedEvidenceFile {
  fileName: string;
  mimeType: string;
  dataUrl: string;
  compression: 'gzip' | 'jpeg' | 'raw';
  originalBytes: number;
  compressedBytes: number;
}

function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export const MAX_EVIDENCE_ORIGINAL_BYTES = 15 * 1024 * 1024;
export const MAX_EVIDENCE_COMPRESSED_BYTES = 2_200_000;

export async function compressServiceEvidenceFile(
  file: File,
  filePrefix = 'bukti_servis',
): Promise<CompressedEvidenceFile> {
  if (file.size > MAX_EVIDENCE_ORIGINAL_BYTES) {
    throw new Error('Ukuran file asli melebihi 15 MB. Gunakan file dengan ukuran lebih kecil.');
  }
  const isPdf =
    file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

  if (!isPdf && file.type.startsWith('image/')) {
    const compressedImg = await compressImageFileToJpeg(file, filePrefix, 1280);
    return {
      fileName: compressedImg.fileName,
      mimeType: compressedImg.mimeType,
      dataUrl: compressedImg.dataUrl,
      compression: 'jpeg',
      originalBytes: file.size,
      compressedBytes: compressedImg.sizeBytes,
    };
  }

  if (!isPdf) {
    throw new Error('Format file harus berupa PDF (.pdf) atau gambar.');
  }

  const rawBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);
  const originalBytes = rawBytes.byteLength;

  let finalBytes = rawBytes;
  let compression: 'gzip' | 'raw' = 'raw';

  if (typeof CompressionStream !== 'undefined') {
    try {
      const stream = new Blob([rawBuffer]).stream().pipeThrough(new CompressionStream('gzip'));
      const gzBuf = await new Response(stream).arrayBuffer();
      const gzBytes = new Uint8Array(gzBuf);
      if (gzBytes.byteLength < originalBytes) {
        finalBytes = gzBytes;
        compression = 'gzip';
      }
    } catch {
      compression = 'raw';
    }
  }

  if (finalBytes.byteLength > MAX_EVIDENCE_COMPRESSED_BYTES) {
    throw new Error('Ukuran file PDF setelah kompresi melebihi 2,2 MB. Gunakan PDF dengan ukuran lebih kecil.');
  }

  const b64 = uint8ArrayToBase64(finalBytes);
  const dataUrl =
    compression === 'gzip'
      ? `data:application/gzip;base64,${b64}`
      : `data:application/pdf;base64,${b64}`;

  return {
    fileName: file.name || `${filePrefix}.pdf`,
    mimeType: 'application/pdf',
    dataUrl,
    compression,
    originalBytes,
    compressedBytes: finalBytes.byteLength,
  };
}

export async function resolveEvidenceBlobUrl(
  dataUrl: string,
  compression?: 'gzip' | 'jpeg' | 'raw',
  mimeType = 'application/pdf',
): Promise<string> {
  if (!dataUrl) return '';
  if (compression !== 'gzip' && !dataUrl.startsWith('data:application/gzip')) {
    return dataUrl;
  }
  const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const gzBytes = base64ToUint8Array(b64);
  if (typeof DecompressionStream !== 'undefined') {
    const stream = new Blob([gzBytes.slice().buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
    const plainBuf = await new Response(stream).arrayBuffer();
    const blob = new Blob([plainBuf], { type: mimeType || 'application/pdf' });
    return URL.createObjectURL(blob);
  }
  return dataUrl;
}

