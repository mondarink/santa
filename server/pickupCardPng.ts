import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import type { MarketplaceType } from '../src/types.ts';

export type PickupCardVariant = 'ticket' | 'emerald' | 'pass';

export interface PickupCardRenderParams {
  variant: PickupCardVariant;
  recipientNick: string;
  marketplace: MarketplaceType | null;
  pvzAddress: string;
  pickupHours?: string;
  dayLabel?: string | null;
  codeText?: string | null;
  qrImageDataUrl?: string | null;
  waveLabel?: string | null;
  hideQrIfEmpty?: boolean;
}

const FONT = 'Noto Sans, DejaVu Sans, Liberation Sans, Arial, sans-serif';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function formatCodeDisplay(code: string | null | undefined): string {
  const clean = (code || '').trim();
  if (!clean) return 'QR-код';
  if (/^\d{5,6}$/.test(clean)) {
    return clean.length === 5 ? `${clean.slice(0, 3)} ${clean.slice(3)}` : `${clean.slice(0, 3)} ${clean.slice(3)}`;
  }
  return truncateText(clean, 24);
}

/** Deterministic decorative QR pattern for sample previews or when no QR screenshot was uploaded */
function buildSampleQrMatrix(seedText: string, sizePx: number, x0: number, y0: number, darkColor = '#181412'): string {
  const cells = 21;
  const cell = sizePx / cells;
  let seed = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    seed ^= seedText.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const rects: string[] = [];

  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= cells - 7) || (r >= cells - 7 && c < 7);

  const isFinderDark = (r: number, c: number, fr: number, fc: number) => {
    const lr = r - fr;
    const lc = c - fc;
    if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
    if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
    return false;
  };

  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      let fill = false;
      if (r < 7 && c < 7) fill = isFinderDark(r, c, 0, 0);
      else if (r < 7 && c >= cells - 7) fill = isFinderDark(r, c, 0, cells - 7);
      else if (r >= cells - 7 && c < 7) fill = isFinderDark(r, c, cells - 7, 0);
      else if (
        (r === 7 && (c <= 7 || c >= cells - 8)) ||
        (c === 7 && (r <= 7 || r >= cells - 8)) ||
        (r === cells - 8 && c <= 7) ||
        (c === cells - 8 && r <= 7)
      ) {
        fill = false;
      } else if (!isFinder(r, c)) {
        seed ^= (r * 31 + c * 17) & 0xff;
        seed = Math.imul(seed, 16777619);
        fill = (seed >>> 28) % 2 === 0;
      }
      if (fill) {
        rects.push(
          `<rect x="${(x0 + c * cell).toFixed(2)}" y="${(y0 + r * cell).toFixed(2)}" width="${(cell + 0.15).toFixed(2)}" height="${(cell + 0.15).toFixed(2)}" fill="${darkColor}" />`,
        );
      }
    }
  }
  return rects.join('');
}

export function detectRasterMimeFromBuffer(buf: Buffer): string | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  if (buf.toString('ascii', 0, 3) === 'GIF') {
    return 'image/gif';
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return 'image/bmp';
  }
  if (
    (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
    (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
  ) {
    return 'image/tiff';
  }
  if (buf.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buf.toString('ascii', 8, 12).toLowerCase();
    if (
      ['heic', 'heix', 'hevc', 'hevx', 'heif', 'heim', 'heis', 'hevs', 'mif1', 'msf1', 'avic'].includes(
        brand,
      )
    ) {
      return 'image/heic';
    }
    if (['avif', 'avis'].includes(brand)) {
      return 'image/avif';
    }
  }
  return null;
}

function getJpegExifOrientation(buf: Buffer): number {
  if (buf.length < 12 || buf[0] !== 0xff || buf[1] !== 0xd8) return 1;
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    offset += 2;
    if (marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > buf.length) break;
    const len = buf.readUInt16BE(offset);
    if (marker === 0xe1 && offset + 10 < buf.length && buf.toString('ascii', offset + 2, offset + 6) === 'Exif') {
      const tiff = offset + 8;
      if (tiff + 8 > buf.length) break;
      const endianMark = buf.toString('ascii', tiff, tiff + 2);
      const le = endianMark === 'II';
      const u16 = (pos: number) => (le ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos));
      const u32 = (pos: number) => (le ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos));
      const ifdOffset = tiff + u32(tiff + 4);
      if (ifdOffset + 2 <= buf.length) {
        const count = u16(ifdOffset);
        for (let i = 0; i < count; i += 1) {
          const entry = ifdOffset + 2 + i * 12;
          if (entry + 12 > buf.length) break;
          if (u16(entry) === 0x0112) {
            return u16(entry + 8) || 1;
          }
        }
      }
      break;
    }
    if (len < 2) break;
    offset += len;
  }
  return 1;
}

function parseBufferImageDimensions(buf: Buffer): { width: number; height: number } | null {
  // PNG
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 0 && h > 0) return { width: w, height: h };
  }

  // WebP
  if (
    buf.length >= 30 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      const w = buf.readUInt16LE(26) & 0x3fff;
      const h = buf.readUInt16LE(28) & 0x3fff;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21);
      const w = (bits & 0x3fff) + 1;
      const h = ((bits >> 14) & 0x3fff) + 1;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      const w = (buf[24] | (buf[25] << 8) | (buf[26] << 16)) + 1;
      const h = (buf[27] | (buf[28] << 8) | (buf[29] << 16)) + 1;
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  }

  // JPEG SOF markers
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 4 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < buf.length && buf[i] === 0xff) i++;
      if (i >= buf.length) break;
      const marker = buf[i];
      i++;
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 1 >= buf.length) break;
      const segLen = buf.readUInt16BE(i);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 < buf.length) {
          const h = buf.readUInt16BE(i + 3);
          const w = buf.readUInt16BE(i + 5);
          if (w > 0 && h > 0) return { width: w, height: h };
        }
        break;
      }
      if (segLen < 2) break;
      i += segLen;
    }
  }

  return null;
}

/**
 * Normalizes any uploaded/messenger screenshot (especially WebP from MAX Messenger, HEIC/AVIF,
 * rotated JPEG EXIF, or mislabeled PNG/JPEG buffers) into clean sRGB PNG or JPEG that
 * `@resvg/resvg-js`, Telegram, MAX, and browsers all decode identically.
 */
export function normalizePickupImageDataUrl(
  input: string | Buffer | null | undefined,
): string | null {
  if (!input) return null;

  let rawBuf: Buffer;
  let declaredMime: string | null = null;

  if (Buffer.isBuffer(input)) {
    rawBuf = input;
  } else {
    const trimmed = input.trim();
    const match = /^data:([^;,]*);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
    if (!match) return null;
    const rawMime = match[1].trim().toLowerCase();
    declaredMime = rawMime.startsWith('image/') ? rawMime : null;
    try {
      rawBuf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    } catch {
      return null;
    }
  }

  if (rawBuf.length === 0 || rawBuf.length > 25 * 1024 * 1024) return null;

  const magicMime = detectRasterMimeFromBuffer(rawBuf);
  const effectiveMime = magicMime || declaredMime;
  if (!effectiveMime) return null;

  const isSvgSafeNative = effectiveMime === 'image/png' || effectiveMime === 'image/jpeg';
  const exifRot = effectiveMime === 'image/jpeg' ? getJpegExifOrientation(rawBuf) : 1;
  const dims = isSvgSafeNative ? parseBufferImageDimensions(rawBuf) : null;
  const tooHuge = Boolean(dims && (dims.width > 1800 || dims.height > 2800));

  if (isSvgSafeNative && exifRot === 1 && !tooHuge && rawBuf.length <= 2_500_000) {
    return `data:${effectiveMime};base64,${rawBuf.toString('base64')}`;
  }

  const runConvert = (sourceSpec: string, inputBuf?: Buffer): string | null => {
    try {
      const pngOut = execFileSync(
        'convert',
        [sourceSpec, '-auto-orient', '-colorspace', 'sRGB', '-depth', '8', '-strip', '-resize', '1400x2600>', 'png:-'],
        {
          ...(inputBuf ? { input: inputBuf } : {}),
          maxBuffer: 48 * 1024 * 1024,
          timeout: 20_000,
        },
      );
      if (pngOut.length > 0 && pngOut.length <= 2_000_000) {
        return `data:image/png;base64,${pngOut.toString('base64')}`;
      }
    } catch {
      // Fall through to JPEG output (e.g. PNG exceeded size/buffer or took too long)
    }
    try {
      const jpgOut = execFileSync(
        'convert',
        [
          sourceSpec,
          '-auto-orient',
          '-colorspace',
          'sRGB',
          '-depth',
          '8',
          '-background',
          'white',
          '-alpha',
          'remove',
          '-strip',
          '-resize',
          '1400x2600>',
          '-quality',
          '90',
          'jpeg:-',
        ],
        {
          ...(inputBuf ? { input: inputBuf } : {}),
          maxBuffer: 48 * 1024 * 1024,
          timeout: 20_000,
        },
      );
      if (jpgOut.length > 0) {
        return `data:image/jpeg;base64,${jpgOut.toString('base64')}`;
      }
    } catch (err) {
      console.warn(
        '[PickupCardPng] ImageMagick convert failed for',
        sourceSpec === '-[0]' ? 'stdin' : path.extname(sourceSpec),
        err instanceof Error ? err.message : err,
      );
    }
    return null;
  };

  // Convert WebP / HEIC / AVIF / TIFF / BMP / GIF / rotated JPEG / oversized images to sRGB PNG or JPEG.
  // First try stdin single-frame decode ('-[0]'); for seekable containers like Apple HEIC/TIFF, retry via temp file.
  const stdinResult = runConvert('-[0]', rawBuf);
  if (stdinResult) return stdinResult;

  const tempExt =
    effectiveMime === 'image/heic' || effectiveMime === 'image/heif'
      ? '.heic'
      : effectiveMime === 'image/avif'
        ? '.avif'
        : effectiveMime === 'image/tiff'
          ? '.tiff'
          : effectiveMime === 'image/webp'
            ? '.webp'
            : '.img';
  const tempPath = path.join(os.tmpdir(), `pickup-norm-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${tempExt}`);
  try {
    fs.writeFileSync(tempPath, rawBuf);
    const fileResult = runConvert(`${tempPath}[0]`);
    if (fileResult) return fileResult;

    // Last resort: ffmpeg decode from seekable file to JPEG
    try {
      const ffOut = execFileSync(
        'ffmpeg',
        ['-v', 'error', '-y', '-i', tempPath, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '3', 'pipe:1'],
        {
          maxBuffer: 32 * 1024 * 1024,
          timeout: 15_000,
        },
      );
      if (ffOut.length > 0) {
        return `data:image/jpeg;base64,${ffOut.toString('base64')}`;
      }
    } catch {
      // Fall through to safe check below
    }
  } finally {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // Ignore cleanup error
    }
  }

  return isSvgSafeNative ? `data:${effectiveMime};base64,${rawBuf.toString('base64')}` : null;
}

/**
 * Async normalizer powered by `sharp` (libvips — no external OS binaries required for
 * PNG, JPEG, WebP, AVIF, TIFF, GIF), with automatic fallback to `normalizePickupImageDataUrl`
 * (ImageMagick / ffmpeg) for Apple HEIC/HEIF and exotic containers.
 */
export async function normalizePickupImageDataUrlAsync(
  input: string | Buffer | null | undefined,
): Promise<string | null> {
  if (!input) return null;

  let rawBuf: Buffer;
  let declaredMime: string | null = null;
  if (Buffer.isBuffer(input)) {
    rawBuf = input;
  } else {
    const trimmed = input.trim();
    const match = /^data:([^;,]*);base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
    if (!match) return null;
    const rawMime = match[1].trim().toLowerCase();
    declaredMime = rawMime.startsWith('image/') ? rawMime : null;
    try {
      rawBuf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    } catch {
      return null;
    }
  }

  if (rawBuf.length === 0 || rawBuf.length > 25 * 1024 * 1024) return null;

  const magicMime = detectRasterMimeFromBuffer(rawBuf);
  const effectiveMime = magicMime || declaredMime;
  if (!effectiveMime) return null;

  const isSvgSafeNative = effectiveMime === 'image/png' || effectiveMime === 'image/jpeg';
  const exifRot = effectiveMime === 'image/jpeg' ? getJpegExifOrientation(rawBuf) : 1;
  const dims = isSvgSafeNative ? parseBufferImageDimensions(rawBuf) : null;
  const tooHuge = Boolean(dims && (dims.width > 1800 || dims.height > 2800));

  if (isSvgSafeNative && exifRot === 1 && !tooHuge && rawBuf.length <= 2_500_000) {
    return `data:${effectiveMime};base64,${rawBuf.toString('base64')}`;
  }

  try {
    const basePipe = sharp(rawBuf, { failOn: 'none', limitInputPixels: 100_000_000 })
      .rotate()
      .resize(1400, 2600, { fit: 'inside', withoutEnlargement: true })
      .toColorspace('srgb');

    try {
      const pngOut = await basePipe.clone().png({ compressionLevel: 9 }).toBuffer();
      if (pngOut.length > 0 && pngOut.length <= 2_000_000) {
        return `data:image/png;base64,${pngOut.toString('base64')}`;
      }
    } catch {
      // Try JPEG next
    }

    const jpgOut = await basePipe
      .clone()
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer();
    if (jpgOut.length > 0) {
      return `data:image/jpeg;base64,${jpgOut.toString('base64')}`;
    }
  } catch (err) {
    console.warn(
      '[PickupCardPng] sharp failed (falling back to convert/ffmpeg):',
      effectiveMime,
      err instanceof Error ? err.message : err,
    );
  }

  return normalizePickupImageDataUrl(rawBuf);
}

function parseDataUrlImageDimensions(
  dataUrl: string | null | undefined,
): { width: number; height: number } | null {
  if (!dataUrl) return null;
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!m) return null;
  return parseBufferImageDimensions(Buffer.from(m[2], 'base64'));
}

function getSafeImageDataUrl(qrImageDataUrl: string | null | undefined): string | null {
  const normalized = normalizePickupImageDataUrl(qrImageDataUrl);
  if (!normalized) return null;
  return /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/i.test(normalized)
    ? normalized
    : null;
}

function buildQrBlock(params: {
  x: number;
  y: number;
  size: number;
  qrImageDataUrl?: string | null;
  seedText: string;
}): string {
  const { x, y, size, qrImageDataUrl, seedText } = params;
  const pad = 8;
  const inner = size - pad * 2;
  const safeHref = getSafeImageDataUrl(qrImageDataUrl);

  return `
    <rect x="${x}" y="${y}" width="${size}" height="${size}" rx="12" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.2" />
    ${
      safeHref
        ? `<image x="${x + pad}" y="${y + pad}" width="${inner}" height="${inner}" href="${safeHref}" preserveAspectRatio="xMidYMid meet" />`
        : buildSampleQrMatrix(seedText, inner, x + pad, y + pad, '#181412')
    }
  `;
}

function buildPinIcon(x: number, y: number, color: string): string {
  return `<g transform="translate(${x}, ${y})">
    <path d="M7 0C3.69 0 1 2.69 1 6c0 4.25 6 10 6 10s6-5.75 6-10c0-3.31-2.69-6-6-6zm0 8.2A2.2 2.2 0 1 1 7 3.8a2.2 2.2 0 0 1 0 4.4z" fill="${color}" />
  </g>`;
}

function buildClockIcon(x: number, y: number, color: string): string {
  return `<g transform="translate(${x}, ${y})">
    <circle cx="7" cy="7" r="6" fill="none" stroke="${color}" stroke-width="1.5" />
    <path d="M7 3.6V7.2L9.4 8.6" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" />
  </g>`;
}

export function buildPickupCardSvg(params: PickupCardRenderParams): string {
  const mpName = params.marketplace === 'ozon' ? 'Ozon' : 'Wildberries';
  const mpShort = params.marketplace === 'ozon' ? 'OZON' : 'WB';
  const mpBg = params.marketplace === 'ozon' ? '#005BFF' : '#8B1FA9';
  const mpSoftBg = params.marketplace === 'ozon' ? '#EFF6FF' : '#FAF5FF';
  const mpSoftText = params.marketplace === 'ozon' ? '#1D4ED8' : '#7E22CE';
  const hours = params.pickupHours || '09:00–21:00';
  const dayStr = truncateText(params.dayLabel || 'Сегодня', 22);
  const pvzLine = truncateText(params.pvzAddress || 'ПВЗ по заказу', 38);
  const codeDisplay = formatCodeDisplay(params.codeText);
  const showQr = Boolean(params.qrImageDataUrl) || !params.hideQrIfEmpty;
  const nick = truncateText(params.recipientNick || '@sosed', 22);
  const waveTag = truncateText(params.waveLabel || 'Тайный Санта', 20);

  if (params.variant === 'ticket') {
    const W = 440;
    const badgeText = `ТАЛОН ВЫДАЧИ · ${dayStr.toUpperCase()}`;
    const badgeWidth = Math.min(350, Math.max(160, Math.round(badgeText.length * 6.3 + 30)));
    const safeImgHref = getSafeImageDataUrl(params.qrImageDataUrl);
    const hasNumericCode = Boolean(params.codeText && params.codeText.trim());

    let mainAreaSvg = '';
    let dy = 0;

    if (safeImgHref) {
      // Real uploaded screenshot (Ozon wide barcode, WB square QR, or tall full-phone screenshot):
      // Render FULL WIDTH (372 SVG = 744 PNG px) with height adapted to its real aspect ratio!
      const dims = parseDataUrlImageDimensions(safeImgHref);
      const aspect = dims ? dims.height / dims.width : 0.72;
      const boxW = 372;
      const pad = 10;
      const innerW = boxW - pad * 2;
      const innerH =
        aspect >= 1.25
          ? Math.min(640, Math.max(250, Math.round(innerW * aspect)))
          : aspect >= 0.88
            ? 230
            : Math.max(150, Math.round(innerW * aspect));
      const boxH = innerH + pad * 2;
      const stripCodeFontSize =
        codeDisplay.length <= 10 ? 19 : codeDisplay.length <= 18 ? 15.5 : 13;
      const stripLetterSpacing = codeDisplay.length <= 10 ? '1.2' : '0.4';

      const optionalCodeStrip = hasNumericCode
        ? `
  <rect x="34" y="${120 + boxH + 10}" width="372" height="50" rx="14" fill="#FAF8F4" stroke="#E7E2D8" stroke-width="1" />
  <text x="50" y="${120 + boxH + 29}" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#64748B">ЦИФРОВОЙ КОД</text>
  <text x="50" y="${120 + boxH + 49}" font-family="${FONT}" font-size="${stripCodeFontSize}" font-weight="800" fill="#181412" letter-spacing="${stripLetterSpacing}">${escapeXml(codeDisplay)}</text>
  <rect x="266" y="${120 + boxH + 21}" width="126" height="28" rx="9" fill="${mpSoftBg}" />
  <text x="329" y="${120 + boxH + 38.5}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="${mpSoftText}">${escapeXml(mpShort)} · на кассе</text>`
        : '';

      const extraCodeH = hasNumericCode ? 60 : 0;
      dy = 120 + boxH + extraCodeH - 256;

      mainAreaSvg = `
  <rect x="34" y="120" width="${boxW}" height="${boxH}" rx="16" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.2" />
  <image x="${34 + pad}" y="${120 + pad}" width="${innerW}" height="${innerH}" href="${safeImgHref}" preserveAspectRatio="xMidYMid meet" />${optionalCodeStrip}`;
    } else if (showQr) {
      // Sample preview mode (when no real screenshot is supplied)
      mainAreaSvg = `
  <rect x="34" y="120" width="222" height="136" rx="16" fill="#FAF8F4" stroke="#E7E2D8" stroke-width="1" />
  <text x="48" y="142" font-family="${FONT}" font-size="10" font-weight="700" fill="#64748B">КОД ПОЛУЧЕНИЯ В ПВЗ</text>
  <text x="48" y="186" font-family="${FONT}" font-size="34" font-weight="800" fill="#181412" letter-spacing="1.5">${escapeXml(codeDisplay)}</text>
  <rect x="48" y="206" width="194" height="28" rx="9" fill="${mpSoftBg}" />
  <text x="145" y="223.5" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="${mpSoftText}">${escapeXml(mpName)} · покажите на кассе</text>

  ${buildQrBlock({
    x: 270,
    y: 120,
    size: 136,
    qrImageDataUrl: null,
    seedText: `${nick}:${codeDisplay}`,
  })}`;
    } else {
      // Digits-only mode (hideQrIfEmpty: true and no screenshot uploaded)
      mainAreaSvg = `
  <rect x="34" y="120" width="372" height="136" rx="16" fill="#FAF8F4" stroke="#E7E2D8" stroke-width="1" />
  <text x="${W / 2}" y="144" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="700" fill="#64748B">ЦИФРОВОЙ КОД ПОЛУЧЕНИЯ В ПВЗ</text>
  <text x="${W / 2}" y="190" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="800" fill="#181412" letter-spacing="2.4">${escapeXml(codeDisplay)}</text>
  <rect x="110" y="210" width="220" height="28" rx="9" fill="${mpSoftBg}" />
  <text x="${W / 2}" y="227.5" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="${mpSoftText}">${escapeXml(mpName)} · назовите код на кассе</text>`;
    }

    const H = 490 + dy;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#F6F3EC" />
  <rect x="17" y="19" width="406" height="${454 + dy}" rx="22" fill="#181412" opacity="0.06" />
  <rect x="16" y="16" width="408" height="${454 + dy}" rx="22" fill="#FFFFFF" stroke="#E7E2D8" stroke-width="1.2" />

  <!-- Coral Festive Header -->
  <path d="M 16 38 Q 16 16 38 16 L 402 16 Q 424 16 424 38 L 424 102 L 16 102 Z" fill="#D92638" />
  <circle cx="386" cy="40" r="2.2" fill="#FFE4E6" opacity="0.7" />
  <circle cx="404" cy="58" r="3" fill="#FDE68A" opacity="0.65" />
  <circle cx="372" cy="68" r="1.8" fill="#FFFFFF" opacity="0.55" />

  <rect x="34" y="28" width="${badgeWidth}" height="22" rx="11" fill="#FFFFFF" opacity="0.2" />
  <text x="${34 + badgeWidth / 2}" y="42.5" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#FFFFFF">${escapeXml(badgeText)}</text>

  <text x="34" y="72" font-family="${FONT}" font-size="19" font-weight="800" fill="#FFFFFF">Сегодня за подарком!</text>
  <text x="34" y="90" font-family="${FONT}" font-size="10.5" font-weight="500" fill="#FFE4E6">Для ${escapeXml(nick)} · ${escapeXml(waveTag)} — все коды открыты</text>

  <!-- Code & QR/Barcode Main Area -->
  ${mainAreaSvg}

  <!-- Perforation line with ticket notches -->
  <circle cx="16" cy="${278 + dy}" r="11" fill="#F6F3EC" />
  <circle cx="424" cy="${278 + dy}" r="11" fill="#F6F3EC" />
  <line x1="34" y1="${278 + dy}" x2="406" y2="${278 + dy}" stroke="#CBD5E1" stroke-width="1.4" stroke-dasharray="6 5" />

  <!-- Address Block -->
  <text x="34" y="${306 + dy}" font-family="${FONT}" font-size="10" font-weight="700" fill="#64748B">КУДА ИДТИ (АДРЕС ПВЗ)</text>
  <rect x="34" y="${315 + dy}" width="372" height="58" rx="14" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
  <rect x="48" y="${328 + dy}" width="44" height="22" rx="7" fill="${mpBg}" />
  <text x="70" y="${342.5 + dy}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#FFFFFF">${escapeXml(mpShort)}</text>
  <text x="102" y="${343 + dy}" font-family="${FONT}" font-size="13" font-weight="800" fill="#181412">${escapeXml(pvzLine)}</text>
  ${buildClockIcon(48, 355 + dy, '#64748B')}
  <text x="66" y="${365.5 + dy}" font-family="${FONT}" font-size="10" font-weight="600" fill="#475569">Режим работы ПВЗ: ${escapeXml(hours)}</text>

  <!-- Only Today Warning -->
  <rect x="34" y="${388 + dy}" width="372" height="58" rx="14" fill="#FFFBEB" stroke="#FCD34D" stroke-width="1.1" />
  <text x="50" y="${408 + dy}" font-family="${FONT}" font-size="11" font-weight="800" fill="#92400E">Важно: код действует только сегодня!</text>
  <text x="50" y="${424 + dy}" font-family="${FONT}" font-size="9.8" font-weight="500" fill="#78350F">На WB и Ozon код меняется каждые сутки. Если пойдёте завтра —</text>
  <text x="50" y="${437 + dy}" font-family="${FONT}" font-size="9.8" font-weight="500" fill="#78350F">спокойно дома нажмите «Нужен свежий код».</text>

  <text x="${W / 2}" y="${462 + dy}" text-anchor="middle" font-family="${FONT}" font-size="9" font-weight="600" fill="#94A3B8">После получения нажмите в боте или на сайте «Я забрал подарок!»</text>
</svg>`;
  }

  if (params.variant === 'emerald') {
    const W = 440;
    const qrOffset = showQr ? 0 : -154;
    const H = 516 + qrOffset;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <defs>
    <linearGradient id="emeraldTop" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#145339" />
      <stop offset="100%" stop-color="#0F766E" />
    </linearGradient>
  </defs>

  <rect x="0" y="0" width="${W}" height="${H}" fill="#ECFDF5" />
  <rect x="17" y="19" width="406" height="${480 + qrOffset}" rx="24" fill="#064E3B" opacity="0.08" />
  <rect x="16" y="16" width="408" height="${480 + qrOffset}" rx="24" fill="#FFFFFF" stroke="#A7F3D0" stroke-width="1.2" />

  <!-- Emerald Banner -->
  <path d="M 16 40 Q 16 16 40 16 L 400 16 Q 424 16 424 40 L 424 112 L 16 112 Z" fill="url(#emeraldTop)" />
  <rect x="140" y="28" width="160" height="21" rx="10.5" fill="#ECFDF5" opacity="0.2" />
  <text x="${W / 2}" y="42" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#D1FAE5">ПОДАРОК ЖДЁТ В ПВЗ</text>
  <text x="${W / 2}" y="74" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="800" fill="#FFFFFF">Вам сегодня за подарком!</text>
  <text x="${W / 2}" y="94" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="500" fill="#A7F3D0">${escapeXml(nick)} · ${escapeXml(dayStr)} · круг выдачи открыт</text>

  <!-- Centered QR + Giant Code Pill -->
  ${
    showQr
      ? buildQrBlock({
          x: 145,
          y: 126,
          size: 150,
          qrImageDataUrl: params.qrImageDataUrl,
          seedText: `${nick}:${codeDisplay}`,
        })
      : ''
  }

  <rect x="90" y="${288 + qrOffset}" width="260" height="54" rx="16" fill="#F0FDF4" stroke="#86EFAC" stroke-width="1.3" />
  <text x="${W / 2}" y="${304 + qrOffset}" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#15803D">КОД ВЫДАЧИ ${escapeXml(mpShort)}</text>
  <text x="${W / 2}" y="${332 + qrOffset}" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="800" fill="#145339" letter-spacing="2.2">${escapeXml(codeDisplay)}</text>

  <!-- Address Row -->
  <rect x="34" y="${356 + qrOffset}" width="372" height="56" rx="14" fill="#F8FAFC" stroke="#E2E8F0" stroke-width="1" />
  ${buildPinIcon(48, 368 + qrOffset, '#145339')}
  <text x="68" y="${380 + qrOffset}" font-family="${FONT}" font-size="12.5" font-weight="800" fill="#181412">${escapeXml(mpName)} · ${escapeXml(pvzLine)}</text>
  <text x="68" y="${398 + qrOffset}" font-family="${FONT}" font-size="10" font-weight="600" fill="#64748B">Время работы ПВЗ: ${escapeXml(hours)} · заберите сегодня</text>

  <!-- Daily expiry notice -->
  <rect x="34" y="${422 + qrOffset}" width="372" height="44" rx="12" fill="#FFF7ED" stroke="#FED7AA" stroke-width="1" />
  <text x="${W / 2}" y="${440 + qrOffset}" text-anchor="middle" font-family="${FONT}" font-size="10.2" font-weight="700" fill="#9A3412">Код действует только сегодня (меняется каждые 24 часа)</text>
  <text x="${W / 2}" y="${455 + qrOffset}" text-anchor="middle" font-family="${FONT}" font-size="9.3" font-weight="500" fill="#9A3412">Не успели сегодня? Утром дома нажмите «Нужен свежий код»</text>

  <text x="${W / 2}" y="${484 + qrOffset}" text-anchor="middle" font-family="${FONT}" font-size="9" font-weight="600" fill="#64748B">После получения не забудьте нажать «Я забрал подарок!»</text>
</svg>`;
  }

  // variant === 'pass' — High-contrast Mobile Pass for PVZ counter
  const W = 440;
  const H = 486;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
  <rect x="0" y="0" width="${W}" height="${H}" fill="#EFECE6" />
  <rect x="17" y="19" width="406" height="450" rx="22" fill="#0F172A" opacity="0.07" />
  <rect x="16" y="16" width="408" height="450" rx="22" fill="#FFFFFF" stroke="#D6D3CD" stroke-width="1.2" />

  <!-- Top Minimal Header -->
  <rect x="34" y="34" width="144" height="24" rx="8" fill="#181412" />
  <text x="106" y="49.5" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#FFFFFF">СЕГОДНЯ В ПВЗ</text>
  <rect x="310" y="34" width="96" height="24" rx="8" fill="${mpBg}" />
  <text x="358" y="49.5" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#FFFFFF">${escapeXml(mpName)}</text>

  <text x="34" y="84" font-family="${FONT}" font-size="18.5" font-weight="800" fill="#181412">Ваш подарок готов к выдаче</text>
  <text x="34" y="102" font-family="${FONT}" font-size="10.5" font-weight="500" fill="#64748B">Получатель: ${escapeXml(nick)} · покажите экран сотруднику ПВЗ</text>

  <line x1="34" y1="116" x2="406" y2="116" stroke="#ECEAE4" stroke-width="1.1" />

  <!-- Large Contrast Code + QR side-by-side -->
  ${buildQrBlock({
    x: 34,
    y: 132,
    size: 144,
    qrImageDataUrl: params.qrImageDataUrl,
    seedText: `${nick}:${codeDisplay}`,
  })}

  <rect x="192" y="132" width="214" height="144" rx="16" fill="#181412" />
  <text x="299" y="160" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="700" fill="#94A3B8">ЦИФРОВОЙ КОД</text>
  <text x="299" y="210" text-anchor="middle" font-family="${FONT}" font-size="33" font-weight="800" fill="#FFFFFF" letter-spacing="1.5">${escapeXml(codeDisplay)}</text>
  <rect x="216" y="232" width="166" height="26" rx="8" fill="#D92638" />
  <text x="299" y="248.5" text-anchor="middle" font-family="${FONT}" font-size="9.5" font-weight="700" fill="#FFFFFF">ДЕЙСТВУЕТ ТОЛЬКО СЕГОДНЯ</text>

  <!-- Address Box -->
  <rect x="34" y="294" width="372" height="66" rx="16" fill="#F8F7F4" stroke="#E5E2DC" stroke-width="1.1" />
  ${buildPinIcon(50, 309, '#D92638')}
  <text x="72" y="321" font-family="${FONT}" font-size="10" font-weight="700" fill="#64748B">ПУНКТ ВЫДАЧИ (${escapeXml(mpShort)})</text>
  <text x="72" y="340" font-family="${FONT}" font-size="13.5" font-weight="800" fill="#181412">${escapeXml(pvzLine)}</text>
  <text x="72" y="354" font-family="${FONT}" font-size="9.3" font-weight="600" fill="#64748B">Часы работы: ${escapeXml(hours)} · заберите сегодня до закрытия</text>

  <!-- Checklist strip -->
  <rect x="34" y="374" width="372" height="60" rx="14" fill="#FFF1F2" stroke="#FECDD3" stroke-width="1" />
  <text x="50" y="394" font-family="${FONT}" font-size="10.2" font-weight="800" fill="#9F1239">Памятка на сегодня:</text>
  <text x="50" y="410" font-family="${FONT}" font-size="9.5" font-weight="500" fill="#881337">• Этот код или QR действуют только до закрытия ПВЗ (${escapeXml(hours)})</text>
  <text x="50" y="424" font-family="${FONT}" font-size="9.5" font-weight="500" fill="#881337">• Если заберёте завтра — утром дома нажмите «Нужен свежий код»</text>

  <text x="${W / 2}" y="454" text-anchor="middle" font-family="${FONT}" font-size="9" font-weight="600" fill="#94A3B8">После получения нажмите «Я забрал подарок!» — Санте будет приятно</text>
</svg>`;
}

export function renderPickupCardPngBuffer(params: PickupCardRenderParams): Buffer {
  const svg = buildPickupCardSvg(params);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 880 },
    font: {
      loadSystemFonts: true,
      defaultFontFamily: 'Noto Sans',
    },
  });
  return Buffer.from(resvg.render().asPng());
}

export function renderPickupCardPngDataUrl(params: PickupCardRenderParams): string {
  const buf = renderPickupCardPngBuffer(params);
  return `data:image/png;base64,${buf.toString('base64')}`;
}
