import type jsPDF from 'jspdf';

export const MAYAPADA_LOGO_URL = '/assets/aistudio/logo_mayapada_684a4f40.png';
export const MAYAPADA_LOGO_ASPECT = 1122 / 329;

export const MAYAPADA_NAVY_RGB: [number, number, number] = [10, 54, 108]; // #0A366C
export const MAYAPADA_GREEN_RGB: [number, number, number] = [0, 168, 89]; // #00A859

let cachedLogoDataUrl: string | null = null;
let loadAttempted = false;
let inflightPromise: Promise<string | null> | null = null;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read logo blob'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read logo blob'));
    reader.readAsDataURL(blob);
  });
}

export function getCachedMayapadaLogoDataUrl(): string | null {
  return cachedLogoDataUrl;
}

export function loadMayapadaLogoDataUrl(): Promise<string | null> {
  if (cachedLogoDataUrl) return Promise.resolve(cachedLogoDataUrl);
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (inflightPromise) return inflightPromise;

  inflightPromise = fetch(MAYAPADA_LOGO_URL)
    .then(async (res) => {
      if (!res.ok) return null;
      const blob = await res.blob();
      const dataUrl = await blobToDataUrl(blob);
      cachedLogoDataUrl = dataUrl;
      return dataUrl;
    })
    .catch(() => null)
    .finally(() => {
      loadAttempted = true;
      inflightPromise = null;
    });

  return inflightPromise;
}

export function withMayapadaLogo(render: (logoDataUrl: string | null) => void): void {
  if (cachedLogoDataUrl || loadAttempted || typeof window === 'undefined') {
    render(cachedLogoDataUrl);
    return;
  }
  void loadMayapadaLogoDataUrl().then((dataUrl) => {
    render(dataUrl);
  });
}

// Eagerly preload so most synchronous PDF exports have the logo immediately ready.
if (typeof window !== 'undefined') {
  void loadMayapadaLogoDataUrl();
}

export interface LogoBadgeOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  radius?: number;
  paddingX?: number;
  paddingY?: number;
  dataUrl?: string | null;
}

export function drawMayapadaLogoBadge(doc: jsPDF, opts: LogoBadgeOptions): boolean {
  const {
    x,
    y,
    width,
    height,
    radius = 2,
    paddingX = width * 0.08,
    paddingY = height * 0.14,
    dataUrl = cachedLogoDataUrl,
  } = opts;

  doc.setFillColor(255, 255, 255);
  doc.roundedRect(x, y, width, height, radius, radius, 'F');

  if (!dataUrl) return false;

  const availW = Math.max(1, width - paddingX * 2);
  const availH = Math.max(1, height - paddingY * 2);
  let imgW = availW;
  let imgH = imgW / MAYAPADA_LOGO_ASPECT;
  if (imgH > availH) {
    imgH = availH;
    imgW = imgH * MAYAPADA_LOGO_ASPECT;
  }
  const imgX = x + (width - imgW) / 2;
  const imgY = y + (height - imgH) / 2;

  try {
    doc.addImage(dataUrl, 'PNG', imgX, imgY, imgW, imgH, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

export interface HeaderBannerOptions {
  x?: number;
  y?: number;
  width: number;
  height: number;
  accentHeight: number;
  badgeX: number;
  badgeY: number;
  badgeWidth: number;
  badgeHeight: number;
  badgeRadius: number;
  badgeGap: number;
  dataUrl?: string | null;
}

export function drawMayapadaHeaderBanner(
  doc: jsPDF,
  opts: HeaderBannerOptions
): { textStartX: number } {
  const {
    x = 0,
    y = 0,
    width,
    height,
    accentHeight,
    badgeX,
    badgeY,
    badgeWidth,
    badgeHeight,
    badgeRadius,
    badgeGap,
    dataUrl,
  } = opts;

  doc.setFillColor(...MAYAPADA_NAVY_RGB);
  doc.rect(x, y, width, height, 'F');

  doc.setFillColor(...MAYAPADA_GREEN_RGB);
  doc.rect(x, y + height, width, accentHeight, 'F');

  drawMayapadaLogoBadge(doc, {
    x: badgeX,
    y: badgeY,
    width: badgeWidth,
    height: badgeHeight,
    radius: badgeRadius,
    dataUrl,
  });

  return { textStartX: badgeX + badgeWidth + badgeGap };
}
