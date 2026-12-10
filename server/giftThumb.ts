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
  const H = 320;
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

  // Soft snow dots in header/footer
  const snowPoints = [
    [32, 34, 4],
    [282, 44, 5],
    [264, 24, 3],
    [48, 286, 4],
    [276, 282, 4],
    [164, 24, 3],
  ];
  for (const [sx, sy, sr] of snowPoints) {
    drawCircle(buf, W, H, sx, sy, sr, [255, 255, 255], 0.25);
  }

  // Warm cream inner card
  drawRoundedRect(buf, W, H, 22, 22, W - 44, H - 44, 28, [255, 251, 244], 1);

  // Marketplace pill badge at top center
  const mpLabel = isOzon ? 'OZON' : 'WB';
  const mpScale = 3;
  const mpTextW = measureBitmapText(mpLabel, mpScale);
  const pillW = mpTextW + 34;
  drawRoundedRect(buf, W, H, (W - pillW) / 2, 38, pillW, 38, 19, accent, 1);
  drawBitmapText(buf, W, H, mpLabel, (W - mpTextW) / 2, 47, mpScale, [255, 255, 255]);

  // Center soft backdrop circle
  const cx = 160;
  const cy = 162;
  drawCircle(buf, W, H, cx, cy, 68, accent, 0.08);
  drawCircle(buf, W, H, cx, cy, 56, [229, 75, 94], 0.09);

  // Category icon art
  if (theme === 'coffee') {
    // Saucer + mug + steam
    drawRoundedRect(buf, W, H, cx - 42, cy + 32, 84, 12, 6, [120, 72, 44], 1);
    drawRoundedRect(buf, W, H, cx - 32, cy - 12, 64, 48, 12, [92, 50, 28], 1);
    drawCircle(buf, W, H, cx + 34, cy + 10, 14, [92, 50, 28], 1);
    drawCircle(buf, W, H, cx + 34, cy + 10, 7, [255, 251, 244], 1);
    drawLineCapsule(buf, W, H, cx - 14, cy - 26, cx - 8, cy - 42, 3.5, [205, 130, 82], 0.9);
    drawLineCapsule(buf, W, H, cx + 2, cy - 28, cx + 8, cy - 46, 3.5, [205, 130, 82], 0.9);
    drawLineCapsule(buf, W, H, cx + 18, cy - 24, cx + 22, cy - 40, 3.5, [205, 130, 82], 0.9);
  } else if (theme === 'auto') {
    // Crisp winter snowflake + scraper handle
    for (let k = 0; k < 3; k += 1) {
      const ang = (k * Math.PI) / 3;
      const dx = Math.cos(ang) * 44;
      const dy = Math.sin(ang) * 44;
      drawLineCapsule(buf, W, H, cx - dx, cy - dy, cx + dx, cy + dy, 4.5, [2, 132, 199], 1);
    }
    drawCircle(buf, W, H, cx, cy, 12, [14, 165, 233], 1);
    drawCircle(buf, W, H, cx, cy, 5, [255, 251, 244], 1);
  } else if (theme === 'candle') {
    // Warm candle + flame glow
    drawCircle(buf, W, H, cx, cy - 30, 24, [251, 191, 36], 0.35);
    drawCircle(buf, W, H, cx, cy - 30, 11, [245, 158, 11], 1);
    drawCircle(buf, W, H, cx, cy - 28, 5, [254, 243, 199], 1);
    drawRoundedRect(buf, W, H, cx - 22, cy - 10, 44, 54, 8, [229, 75, 94], 1);
    drawRoundedRect(buf, W, H, cx - 22, cy - 10, 44, 14, 7, [253, 230, 138], 1);
  } else if (theme === 'cozy') {
    // Warm cup + stars
    drawRoundedRect(buf, W, H, cx - 34, cy - 14, 68, 52, 14, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 36, cy + 10, 14, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 36, cy + 10, 7, [255, 251, 244], 1);
    drawRoundedRect(buf, W, H, cx - 34, cy + 2, 68, 12, 3, [253, 224, 71], 0.9);
    drawCircle(buf, W, H, cx - 12, cy - 30, 7, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx + 14, cy - 36, 5, [251, 191, 36], 1);
  } else if (theme === 'sweet') {
    // Candy / star cluster
    drawCircle(buf, W, H, cx - 18, cy + 8, 24, [217, 70, 239], 1);
    drawCircle(buf, W, H, cx + 18, cy - 10, 24, [229, 75, 94], 1);
    drawCircle(buf, W, H, cx + 14, cy + 20, 20, [245, 158, 11], 1);
    drawCircle(buf, W, H, cx, cy + 2, 14, [255, 251, 244], 0.45);
  } else if (theme === 'beauty') {
    // Spa bottle + sparkles
    drawRoundedRect(buf, W, H, cx - 22, cy - 8, 44, 52, 12, [16, 185, 129], 1);
    drawRoundedRect(buf, W, H, cx - 10, cy - 26, 20, 20, 4, [217, 119, 6], 1);
    drawCircle(buf, W, H, cx + 34, cy - 24, 7, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 34, cy - 18, 5, [251, 191, 36], 1);
  } else {
    // Classic wrapped holiday gift box + ribbon bow
    drawRoundedRect(buf, W, H, cx - 38, cy - 12, 76, 54, 10, [229, 75, 94], 1);
    drawRoundedRect(buf, W, H, cx - 44, cy - 24, 88, 20, 8, [210, 56, 76], 1);
    drawRoundedRect(buf, W, H, cx - 7, cy - 24, 14, 66, 3, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 14, cy - 34, 12, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx + 14, cy - 34, 12, [251, 191, 36], 1);
    drawCircle(buf, W, H, cx - 14, cy - 34, 5, [255, 251, 244], 1);
    drawCircle(buf, W, H, cx + 14, cy - 34, 5, [255, 251, 244], 1);
  }

  // Bottom price pill badge
  const pScale = 3;
  const pTextW = measureBitmapText(priceTag, pScale);
  const pPillW = Math.min(W - 64, pTextW + 32);
  drawRoundedRect(buf, W, H, (W - pPillW) / 2, 242, pPillW, 38, 19, [28, 25, 23], 0.92);
  drawBitmapText(buf, W, H, priceTag, (W - pTextW) / 2, 251, pScale, [255, 255, 255]);

  const png = encodeRgbaPng(W, H, buf);
  if (thumbCache.size > 64) {
    thumbCache.clear();
  }
  thumbCache.set(cacheKey, png);
  return png;
}
