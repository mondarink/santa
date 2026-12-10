import zlib from 'node:zlib';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  const combined = Buffer.concat([typeBuf, data]);
  crcBuf.writeUInt32BE(crc32(combined), 0);
  return Buffer.concat([lenBuf, combined, crcBuf]);
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    const srcStart = y * width * 4;
    raw.set(rgba.subarray(srcStart, srcStart + width * 4), rowStart + 1);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

type Rgb = [number, number, number];

function blendPixel(
  buf: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  color: Rgb,
  alpha: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height || alpha <= 0) return;
  const a = alpha > 1 ? 1 : alpha;
  const idx = (y * width + x) * 4;
  const inv = 1 - a;
  buf[idx] = Math.round(buf[idx] * inv + color[0] * a);
  buf[idx + 1] = Math.round(buf[idx + 1] * inv + color[1] * a);
  buf[idx + 2] = Math.round(buf[idx + 2] * inv + color[2] * a);
  buf[idx + 3] = 255;
}

function drawRoundedRect(
  buf: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  color: Rgb,
  alpha = 1,
): void {
  const minX = Math.max(0, Math.floor(x0 - 1));
  const maxX = Math.min(w - 1, Math.ceil(x0 + rw + 1));
  const minY = Math.max(0, Math.floor(y0 - 1));
  const maxY = Math.min(h - 1, Math.ceil(y0 + rh + 1));
  const cx = x0 + rw / 2;
  const cy = y0 + rh / 2;
  const hx = rw / 2 - r;
  const hy = rh / 2 - r;

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = Math.abs(x + 0.5 - cx) - hx;
      const dy = Math.abs(y + 0.5 - cy) - hy;
      const dist =
        Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
      if (dist <= -0.5) {
        blendPixel(buf, w, h, x, y, color, alpha);
      } else if (dist < 0.5) {
        blendPixel(buf, w, h, x, y, color, alpha * (0.5 - dist));
      }
    }
  }
}

function drawCircle(
  buf: Uint8Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  r: number,
  color: Rgb,
  alpha = 1,
): void {
  const minX = Math.max(0, Math.floor(cx - r - 1));
  const maxX = Math.min(w - 1, Math.ceil(cx + r + 1));
  const minY = Math.max(0, Math.floor(cy - r - 1));
  const maxY = Math.min(h - 1, Math.ceil(cy + r + 1));
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r;
      if (dist <= -0.5) {
        blendPixel(buf, w, h, x, y, color, alpha);
      } else if (dist < 0.5) {
        blendPixel(buf, w, h, x, y, color, alpha * (0.5 - dist));
      }
    }
  }
}

function drawLineCapsule(
  buf: Uint8Array,
  w: number,
  h: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number,
  color: Rgb,
  alpha = 1,
): void {
  const minX = Math.max(0, Math.floor(Math.min(x1, x2) - radius - 2));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x1, x2) + radius + 2));
  const minY = Math.max(0, Math.floor(Math.min(y1, y2) - radius - 2));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y1, y2) + radius + 2));
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy || 1;

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const px = x + 0.5 - x1;
      const py = y + 0.5 - y1;
      const t = Math.max(0, Math.min(1, (px * vx + py * vy) / lenSq));
      const dist = Math.hypot(px - vx * t, py - vy * t) - radius;
      if (dist <= -0.5) {
        blendPixel(buf, w, h, x, y, color, alpha);
      } else if (dist < 0.5) {
        blendPixel(buf, w, h, x, y, color, alpha * (0.5 - dist));
      }
    }
  }
}

const FONT_5X7: Record<string, string[]> = {
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function drawBitmapText(
  buf: Uint8Array,
  w: number,
  h: number,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: Rgb,
): void {
  let cursorX = Math.round(startX);
  const baseY = Math.round(startY);
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_5X7[ch];
    if (!glyph) {
      cursorX += 4 * scale;
      continue;
    }
    for (let gy = 0; gy < 7; gy += 1) {
      const row = glyph[gy];
      for (let gx = 0; gx < 5; gx += 1) {
        if (row[gx] === '1') {
          for (let sy = 0; sy < scale; sy += 1) {
            for (let sx = 0; sx < scale; sx += 1) {
              blendPixel(buf, w, h, cursorX + gx * scale + sx, baseY + gy * scale + sy, color, 1);
            }
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

function measureBitmapText(text: string, scale: number): number {
  if (!text) return 0;
  return text.length * 6 * scale - scale;
}

type ThemeKind = 'coffee' | 'auto' | 'candle' | 'cozy' | 'sweet' | 'beauty' | 'gift';

function detectThemeKind(title: string, keywords: string): ThemeKind {
  const s = `${title} ${keywords}`.toLowerCase();
  if (/кофе|coffee|арабик|bushido|дрип|турк|чай|tea|матча|какао/.test(s)) return 'coffee';
  if (/авто|машин|щ[её]тк|скреб|снег|омыв|парк|рул|водител/.test(s)) return 'auto';
  if (/свеч|аромат|диффуз|подсвеч|гирлянд|ламп|ночник|фонар/.test(s)) return 'candle';
  if (/плед|носк|шарф|вареж|тапоч|кружк|термос|термокруж|подушк|полотен/.test(s)) return 'cozy';
  if (/шоколад|конфет|мармелад|печень|пряник|м[её]д|сладост|орех|варень/.test(s)) return 'sweet';
  if (/крем|маск|скраб|соль|бомбочк|уход|бьюти|мыло|парфюм|бальзам/.test(s)) return 'beauty';
  return 'gift';
}

const thumbCache = new Map<string, Buffer>();

export function renderGiftOfferThumbPng(params: {
  id: string;
  title: string;
  keywords?: string;
  marketplace: 'ozon' | 'wb';
  priceRub?: number;
  priceSource?: string;
}): Buffer {
  const theme = detectThemeKind(params.title, params.keywords || '');
  const hasRealPrice = Boolean(params.priceRub && params.priceSource && params.priceSource !== 'default');
  const priceTag = hasRealPrice ? `${params.priceRub} P` : '800-1000 P';
  const cacheKey = `${params.marketplace}|${theme}|${priceTag}`;
  const cached = thumbCache.get(cacheKey);
  if (cached) return cached;

  const W = 320;
  const H = 160;
  const buf = new Uint8Array(W * H * 4);

  const isOzon = params.marketplace === 'ozon';
  const topGrad: Rgb = isOzon ? [0, 91, 255] : [139, 33, 155];
  const botGrad: Rgb = isOzon ? [12, 48, 145] : [78, 16, 102];
  const accent: Rgb = isOzon ? [0, 91, 255] : [139, 33, 155];

  for (let y = 0; y < H; y += 1) {
    const t = y / (H - 1);
    const r = Math.round(topGrad[0] * (1 - t) + botGrad[0] * t);
    const g = Math.round(topGrad[1] * (1 - t) + botGrad[1] * t);
    const b = Math.round(topGrad[2] * (1 - t) + botGrad[2] * t);
    for (let x = 0; x < W; x += 1) {
      const idx = (y * W + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }

  // Soft snow dots
  const snowPoints = [
    [24, 20, 3],
    [296, 22, 4],
    [274, 140, 3],
    [36, 142, 3],
    [164, 14, 3],
  ];
  for (const [sx, sy, sr] of snowPoints) {
    drawCircle(buf, W, H, sx, sy, sr, [255, 255, 255], 0.25);
  }

  // Warm cream inner card
  drawRoundedRect(buf, W, H, 14, 14, W - 28, H - 28, 22, [255, 251, 244], 1);

  // Left soft backdrop circle + category icon art
  const cx = 82;
  const cy = 84;
  drawCircle(buf, W, H, cx, cy, 46, accent, 0.09);
  drawCircle(buf, W, H, cx, cy, 36, [229, 75, 94], 0.09);

  if (theme === 'coffee') {
    drawRoundedRect(buf, W, H, cx - 28, cy + 20, 56, 9, 4, [120, 72, 44], 1);
    drawRoundedRect(buf, W, H, cx - 22, cy - 8, 44, 32, 9, [92, 50, 28], 1);
    drawCircle(buf, W, H, cx + 23, cy + 7, 10, [92, 50, 28], 1);
    drawCircle(buf, W, H, cx + 23, cy + 7, 5, [255, 251, 244], 1);
    drawLineCapsule(buf, W, H, cx - 10, cy - 16, cx - 6, cy - 28, 2.5, [205, 130, 82], 0.9);
    drawLineCapsule(buf, W, H, cx + 1, cy - 18, cx + 5, cy - 30, 2.5, [205, 130, 82], 0.9);
    drawLineCapsule(buf, W, H, cx + 12, cy - 15, cx + 15, cy - 26, 2.5, [205, 130, 82], 0.9);
  } else if (theme === 'auto') {
    for (let k = 0; k < 3; k += 1) {
      const ang = (k * Math.PI) / 3;
      const dx = Math.cos(ang) * 30;
      const dy = Math.sin(ang) * 30;
      drawLineCapsule(buf, W, H, cx - dx, cy - dy, cx + dx, cy + dy, 3.5, [2, 132, 199], 1);
    }
    drawCircle(buf, W, H, cx, cy, 9, [14, 165, 233], 1);
    drawCircle(buf, W, H, cx, cy, 4, [255, 251, 244], 1);
  } else if (theme === 'candle') {
    drawCircle(buf, W, H, cx, cy - 20, 17, [251, 191, 36], 0.35);
    drawCircle(buf, W, H, cx, cy - 20, 8, [245, 158, 11], 1);
    drawCircle(buf, W, H, cx, cy - 18, 3.5, [254, 243, 199], 1);
    drawRoundedRect(buf, W, H, cx - 16, cy - 6, 32, 36, 6, [229, 75, 94], 1);
    drawRoundedRect(buf, W, H, cx - 16, cy - 6, 32, 10, 5, [253, 230, 138], 1);
  } else if (theme === 'cozy') {
    drawRoundedRect(buf, W, H, cx - 24, cy - 10, 48, 36, 10, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 25, cy + 7, 10, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 25, cy + 7, 5, [255, 251, 244], 1);
    drawRoundedRect(buf, W, H, cx - 24, cy + 1, 48, 9, 3, [253, 224, 71], 0.9);
    drawCircle(buf, W, H, cx - 8, cy - 21, 5, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx + 10, cy - 25, 4, [251, 191, 36], 1);
  } else if (theme === 'sweet') {
    drawCircle(buf, W, H, cx - 12, cy + 5, 17, [217, 70, 239], 1);
    drawCircle(buf, W, H, cx + 12, cy - 7, 17, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 10, cy + 14, 14, [245, 158, 11], 1);
    drawCircle(buf, W, H, cx, cy + 1, 10, [255, 251, 244], 0.45);
  } else if (theme === 'beauty') {
    drawRoundedRect(buf, W, H, cx - 16, cy - 5, 32, 36, 9, [16, 185, 129], 1);
    drawRoundedRect(buf, W, H, cx - 7, cy - 18, 14, 14, 3, [217, 119, 6], 1);
    drawCircle(buf, W, H, cx + 24, cy - 16, 5, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 24, cy - 12, 4, [251, 191, 36], 1);
  } else {
    drawRoundedRect(buf, W, H, cx - 26, cy - 8, 52, 38, 8, [229, 75, 94], 1);
    drawRoundedRect(buf, W, H, cx - 30, cy - 16, 60, 14, 6, [210, 56, 76], 1);
    drawRoundedRect(buf, W, H, cx - 5, cy - 16, 10, 46, 2, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 10, cy - 23, 8, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx + 10, cy - 23, 8, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 10, cy - 23, 3.5, [255, 251, 244], 1);
    drawCircle(buf, W, H, cx + 10, cy - 23, 3.5, [255, 251, 244], 1);
  }

  // Right side: Marketplace pill on top, price badge below
  const rightCenter = 216;
  const mpLabel = isOzon ? 'OZON' : 'WB';
  const mpScale = 3;
  const mpTextW = measureBitmapText(mpLabel, mpScale);
  const pillW = Math.max(96, mpTextW + 28);
  drawRoundedRect(buf, W, H, rightCenter - pillW / 2, 34, pillW, 38, 19, accent, 1);
  drawBitmapText(buf, W, H, mpLabel, rightCenter - mpTextW / 2, 43, mpScale, [255, 255, 255]);

  const pScale = 2;
  const pTextW = measureBitmapText(priceTag, pScale);
  const pPillW = Math.min(156, Math.max(110, pTextW + 24));
  drawRoundedRect(buf, W, H, rightCenter - pPillW / 2, 88, pPillW, 34, 17, [28, 25, 23], 0.92);
  drawBitmapText(buf, W, H, priceTag, rightCenter - pTextW / 2, 98, pScale, [255, 255, 255]);

  const png = encodeRgbaPng(W, H, buf);
  if (thumbCache.size > 64) {
    thumbCache.clear();
  }
  thumbCache.set(cacheKey, png);
  return png;
}
