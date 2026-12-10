import { spawn } from 'node:child_process';
import dns from 'node:dns';
import net from 'node:net';
import { getKrasnoyarskTodayIso } from '../src/lib/houses.ts';

export interface EnrichedProductMeta {
  resolvedUrl?: string;
  title?: string;
  priceRub?: number;
  rating?: number;
  reviewsCount?: number;
  deliveryDaysMax?: number;
  deliveryLabel?: string;
  imageUrl?: string;
  blockedByAntibot?: boolean;
  lastHttpStatus?: number;
}

function isRestrictedIpAddress(ip: string): boolean {
  if (!ip) return true;
  const normalized = ip.toLowerCase();
  if (normalized.startsWith('::ffff:')) {
    return isRestrictedIpAddress(normalized.slice(7));
  }
  if (net.isIPv4(normalized)) {
    const parts = normalized.split('.').map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized === '::' || normalized === '::1') return true;
    if (normalized.startsWith('fe80:') || normalized.startsWith('fc') || normalized.startsWith('fd')) {
      return true;
    }
    return false;
  }
  return true;
}

export async function isPublicHttpUrlSafe(rawUrl: string): Promise<URL | null> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return null;
    }
    if (net.isIP(host)) {
      return isRestrictedIpAddress(host) ? null : parsed;
    }
    const records = await dns.promises.lookup(host, { all: true });
    if (!records || records.length === 0) return null;
    if (records.some((r) => isRestrictedIpAddress(r.address))) return null;
    return parsed;
  } catch {
    return null;
  }
}

const MONTH_MAP: Array<[RegExp, number, string]> = [
  [/январ|^янв/i, 1, 'янв'],
  [/феврал|^фев/i, 2, 'фев'],
  [/март|^мар/i, 3, 'мар'],
  [/апрел|^апр/i, 4, 'апр'],
  [/^ма[йяе]/i, 5, 'мая'],
  [/июн/i, 6, 'июн'],
  [/июл/i, 7, 'июл'],
  [/август|^авг/i, 8, 'авг'],
  [/сентябр|^сен/i, 9, 'сен'],
  [/октябр|^окт/i, 10, 'окт'],
  [/ноябр|^ноя/i, 11, 'ноя'],
  [/декабр|^дек/i, 12, 'дек'],
];

export function parseDeliveryHint(
  rawText: string,
  todayIso = getKrasnoyarskTodayIso(),
): { deliveryDaysMax: number; deliveryLabel: string } | null {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return null;

  if (/(?:^|[\s,(«"])сегодня(?=$|[\s.,)!»"])/i.test(clean)) {
    return { deliveryDaysMax: 1, deliveryLabel: 'сегодня (1 дн.)' };
  }
  if (/(?:^|[\s,(«"])послезавтра(?=$|[\s.,)!»"])/i.test(clean)) {
    return { deliveryDaysMax: 2, deliveryLabel: 'послезавтра (2 дн.)' };
  }
  if (/(?:^|[\s,(«"])завтра(?=$|[\s.,)!»"])/i.test(clean)) {
    return { deliveryDaysMax: 1, deliveryLabel: 'завтра (1 дн.)' };
  }

  // Match Russian date like "12 декабря" or "14 дек"
  const dateMatch = clean.match(
    /(?:^|[\s,(«"])(\d{1,2})\s+(январ[яь]?|феврал[яь]?|март[а]?|апрел[яь]?|ма[йяе]|июн[яь]?|июл[яь]?|август[а]?|сентябр[яь]?|октябр[яь]?|ноябр[яь]?|декабр[яь]?|дек\.?|янв\.?)(?=$|[\s.,)!»"])/i,
  );
  if (dateMatch) {
    const dayNum = Number(dateMatch[1]);
    const monthToken = dateMatch[2];
    const mEntry = MONTH_MAP.find(([re]) => re.test(monthToken));
    if (mEntry && dayNum >= 1 && dayNum <= 31) {
      const [, monthNum, shortMon] = mEntry;
      const [todayY, todayM, todayD] = todayIso.split('-').map(Number);
      let targetYear = todayY;
      if (todayM >= 11 && monthNum <= 2) {
        targetYear = todayY + 1;
      }
      const todayMs = Date.UTC(todayY, todayM - 1, todayD);
      const targetMs = Date.UTC(targetYear, monthNum - 1, dayNum);
      const diffDays = Math.round((targetMs - todayMs) / 86_400_000);
      if (diffDays >= 0 && diffDays <= 45) {
        const clamped = Math.max(1, Math.min(30, diffDays || 1));
        return {
          deliveryDaysMax: clamped,
          deliveryLabel: `${dayNum} ${shortMon} (~${clamped} дн.)`,
        };
      }
      return {
        deliveryDaysMax: 4,
        deliveryLabel: `${dayNum} ${shortMon}`,
      };
    }
  }

  // Match "через 3 дня", "доставка 2-4 дня", "до 5 дней"
  const rangeMatch = clean.match(
    /(?:доставк[аиуе]?\s*(?:за|через|от|до)?|через|привез[уё]т\s*(?:за|через)?)\s*(\d{1,2})\s*(?:[-–]\s*(\d{1,2}))?\s*(?:дн|дня|дней)/i,
  );
  if (rangeMatch) {
    const d1 = Number(rangeMatch[1]);
    const d2 = rangeMatch[2] ? Number(rangeMatch[2]) : d1;
    const maxD = Math.max(1, Math.min(30, Math.max(d1, d2)));
    const minD = Math.max(1, Math.min(maxD, Math.min(d1, d2)));
    return {
      deliveryDaysMax: maxD,
      deliveryLabel: minD < maxD ? `${minD}–${maxD} дн.` : `~${maxD} дн.`,
    };
  }

  return null;
}

function wbBasketHost(vol: number): string {
  if (vol <= 143) return '01';
  if (vol <= 287) return '02';
  if (vol <= 431) return '03';
  if (vol <= 719) return '04';
  if (vol <= 1007) return '05';
  if (vol <= 1061) return '06';
  if (vol <= 1115) return '07';
  if (vol <= 1169) return '08';
  if (vol <= 1313) return '09';
  if (vol <= 1601) return '10';
  if (vol <= 1655) return '11';
  if (vol <= 1919) return '12';
  if (vol <= 2045) return '13';
  if (vol <= 2189) return '14';
  if (vol <= 2405) return '15';
  if (vol <= 2621) return '16';
  if (vol <= 2837) return '17';
  if (vol <= 3053) return '18';
  if (vol <= 3269) return '19';
  if (vol <= 3485) return '20';
  if (vol <= 3701) return '21';
  if (vol <= 3917) return '22';
  if (vol <= 4133) return '23';
  if (vol <= 4349) return '24';
  return '25';
}

function buildWbImageUrl(nmId: number): string {
  const vol = Math.floor(nmId / 100000);
  const part = Math.floor(nmId / 1000);
  const host = wbBasketHost(vol);
  return `https://basket-${host}.wbbasket.ru/vol${vol}/part${part}/${nmId}/images/c516x688/1.webp`;
}

async function fetchWbCardMeta(nmId: number): Promise<EnrichedProductMeta | null> {
  // -3651806 is Krasnoyarsk dest; -1257786 is Moscow fallback
  const dests = [-3651806, -1257786];
  for (const dest of dests) {
    try {
      const apiUrl = `https://card.wb.ru/cards/v2/detail?appType=1&curr=rub&dest=${dest}&nm=${nmId}`;
      const res = await fetch(apiUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(3500),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as {
        data?: {
          products?: Array<{
            id?: number;
            name?: string;
            rating?: number;
            reviewRating?: number;
            feedbacks?: number;
            salePriceU?: number;
            time1?: number;
            time2?: number;
            sizes?: Array<{
              price?: { product?: number; total?: number; basic?: number };
            }>;
          }>;
        };
      };
      const prod = json.data?.products?.[0];
      if (!prod) continue;

      const sizePriceKop = prod.sizes?.[0]?.price?.product ?? prod.sizes?.[0]?.price?.total;
      const kopeks = sizePriceKop ?? prod.salePriceU;
      const priceRub =
        typeof kopeks === 'number' && kopeks > 0 ? Math.round(kopeks / 100) : undefined;
      const validPrice =
        priceRub && priceRub >= 50 && priceRub <= 50000 ? priceRub : undefined;

      const ratingRaw = prod.reviewRating || prod.rating;
      const rating =
        typeof ratingRaw === 'number' && ratingRaw >= 1 && ratingRaw <= 5
          ? Math.round(ratingRaw * 10) / 10
          : undefined;
      const reviewsCount =
        typeof prod.feedbacks === 'number' && prod.feedbacks >= 0 ? prod.feedbacks : undefined;

      const totalHours = (prod.time1 || 0) + (prod.time2 || 0);
      let deliveryDaysMax: number | undefined;
      let deliveryLabel: string | undefined;
      if (totalHours > 0) {
        deliveryDaysMax = Math.max(1, Math.min(30, Math.ceil(totalHours / 24)));
        deliveryLabel =
          deliveryDaysMax === 1
            ? 'завтра (1 дн.)'
            : deliveryDaysMax === 2
              ? 'послезавтра (2 дн.)'
              : `~${deliveryDaysMax} дн. в ПВЗ`;
      }

      return {
        title: prod.name?.trim() || undefined,
        priceRub: validPrice,
        rating,
        reviewsCount,
        deliveryDaysMax,
        deliveryLabel,
        imageUrl: buildWbImageUrl(nmId),
      };
    } catch {
      continue;
    }
  }
  return null;
}

function escapeCurlVal(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function fetchHttpText(
  targetUrl: string,
  headers: Record<string, string>,
  timeoutMs = 4000,
): Promise<{ ok: boolean; status: number; finalUrl: string; body: string }> {
  const safe = await isPublicHttpUrlSafe(targetUrl);
  if (!safe) {
    return { ok: false, status: 0, finalUrl: targetUrl, body: '' };
  }

  const cookieJar = new Map<string, string>();
  let currentUrl = safe.href;
  for (let hop = 0; hop < 5; hop += 1) {
    const hopSafe = await isPublicHttpUrlSafe(currentUrl);
    if (!hopSafe) break;

    const reqHeaders: Record<string, string> = { ...headers };
    if (cookieJar.size > 0) {
      reqHeaders.Cookie = [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }

    const res = await fetch(hopSafe.href, {
      method: 'GET',
      redirect: 'manual',
      headers: reqHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });

    const getSetCookie = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(res.headers) : [];
    const fallbackHeader = res.headers.get('set-cookie');
    const cookieStrings = rawCookies.length > 0 ? rawCookies : fallbackHeader ? [fallbackHeader] : [];
    for (const c of cookieStrings) {
      const pair = c.split(';')[0]?.trim();
      const eqIdx = pair?.indexOf('=') ?? -1;
      if (pair && eqIdx > 0) {
        cookieJar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
      }
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) {
        return { ok: false, status: res.status, finalUrl: hopSafe.href, body: '' };
      }
      currentUrl = new URL(loc, hopSafe.href).href;
      continue;
    }

    const body = (await res.text()).slice(0, 450_000);
    // Follow HTML <meta http-equiv="refresh"> or JS location redirect if short redirect page
    if (res.ok && body.length < 18_000 && !/<meta\s+property=["']og:title["']/i.test(body)) {
      const metaRefresh = body.match(
        /<meta[^>]*http-equiv=["']refresh["'][^>]*content=["'][^"']*url=([^"'\s>]+)/i,
      );
      const jsLoc = body.match(
        /(?:window\.)?location\.(?:replace|href)\s*(?:=|\()\s*["'](https?:\/\/[^"']+)["']/i,
      );
      const nextHref = metaRefresh?.[1] || jsLoc?.[1];
      if (nextHref) {
        try {
          currentUrl = new URL(decodeHtmlEntities(nextHref), hopSafe.href).href;
          continue;
        } catch {
          // ignore malformed redirect URL
        }
      }
    }

    return {
      ok: res.ok,
      status: res.status,
      finalUrl: hopSafe.href,
      body,
    };
  }

  return { ok: false, status: 0, finalUrl: currentUrl, body: '' };
}

async function fetchViaCurl(
  targetUrl: string,
  userAgent: string,
  timeoutMs = 4500,
): Promise<{ ok: boolean; status: number; finalUrl: string; body: string }> {
  const safe = await isPublicHttpUrlSafe(targetUrl);
  if (!safe) {
    return { ok: false, status: 0, finalUrl: targetUrl, body: '' };
  }

  return new Promise((resolve) => {
    const timeoutSec = Math.max(2, Math.ceil(timeoutMs / 1000));
    const args = [
      '-sS',
      '-L',
      '-b',
      '',
      '--max-redirs',
      '5',
      '--compressed',
      '-K',
      '-',
      '-w',
      '\n__META_END__%{http_code}__%{url_effective}',
    ];
    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxBytes = 480_000;

    child.stdout.on('data', (chunk: Buffer) => {
      if (totalBytes < maxBytes) {
        chunks.push(chunk);
        totalBytes += chunk.length;
      }
    });
    child.on('error', () => {
      resolve({ ok: false, status: 0, finalUrl: safe.href, body: '' });
    });
    child.on('close', (code) => {
      if (code !== 0 && chunks.length === 0) {
        resolve({ ok: false, status: 0, finalUrl: safe.href, body: '' });
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf-8');
      const idx = raw.lastIndexOf('\n__META_END__');
      const body = idx >= 0 ? raw.slice(0, idx) : raw;
      const meta = idx >= 0 ? raw.slice(idx + '\n__META_END__'.length).trim() : '';
      const [statusStr, effectiveUrl] = meta.split('__');
      const status = Number(statusStr) || 0;
      resolve({
        ok: status >= 200 && status < 300,
        status,
        finalUrl: effectiveUrl || safe.href,
        body,
      });
    });

    const cfg = [
      `url = "${escapeCurlVal(safe.href)}"`,
      `user-agent = "${escapeCurlVal(userAgent)}"`,
      'header = "Accept: text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"',
      'header = "Accept-Language: ru-RU,ru;q=0.9,en;q=0.7"',
      `max-time = "${timeoutSec}"`,
    ].join('\n');
    child.stdin.write(`${cfg}\n`);
    child.stdin.end();
  });
}

function isAntibotChallenge(status: number, body: string): boolean {
  if (status === 403 || status === 429 || status === 307) return true;
  if (!body) return false;
  return (
    /abt_data|captcha|Access denied|Just a moment|cf-browser-verification|__cf_chl|Доступ ограничен/i.test(
      body.slice(0, 6000),
    ) && !/<meta\s+property=["']og:title["']/i.test(body)
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function extractMetaTagContent(html: string, attrRegex: RegExp): string {
  const tags = html.match(/<meta\s+[^>]*>/gi) ?? [];
  for (const tag of tags) {
    if (!attrRegex.test(tag)) continue;
    const m = tag.match(/content\s*=\s*["']([^"']+)["']/i);
    if (m?.[1]) return decodeHtmlEntities(m[1]).trim();
  }
  return '';
}

function parsePriceNumber(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.round(raw);
    return rounded >= 50 && rounded <= 50000 ? rounded : undefined;
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[\u00a0\u202f\s]/g, '').replace(/[^\d.,]/g, '').replace(',', '.');
    const num = Math.round(Number(cleaned));
    return Number.isFinite(num) && num >= 50 && num <= 50000 ? num : undefined;
  }
  return undefined;
}

function extractMetaFromHtmlOrJson(body: string, baseUrl: string): EnrichedProductMeta {
  const result: EnrichedProductMeta = {};

  // 1. Meta tags (OG, product:price:amount, itemprop)
  const ogImage = extractMetaTagContent(
    body,
    /(?:property|name)\s*=\s*["'](?:og:image|og:image:secure_url|twitter:image)["']/i,
  );
  if (ogImage) {
    try {
      const resolvedImg = new URL(ogImage, baseUrl).href;
      if (
        /^https?:\/\//i.test(resolvedImg) &&
        !/captcha|favicon|logo|placeholder|badge|ozon-logo/i.test(resolvedImg)
      ) {
        result.imageUrl = resolvedImg.slice(0, 1000);
      }
    } catch {
      // Ignore malformed image URL
    }
  }

  const ogTitle = extractMetaTagContent(
    body,
    /(?:property|name)\s*=\s*["'](?:og:title|twitter:title)["']/i,
  );
  if (ogTitle && !/^(?:ozon|ozon\.ru|wildberries|доставка|access denied)/i.test(ogTitle)) {
    result.title = ogTitle
      .replace(/\s*[—–-]\s*купить.*$/i, '')
      .replace(/\s*\|\s*Ozon.*$/i, '')
      .trim()
      .slice(0, 140);
  }

  const ogDesc = extractMetaTagContent(
    body,
    /(?:property|name)\s*=\s*["'](?:og:description|description)["']/i,
  );

  const metaPriceRaw = extractMetaTagContent(
    body,
    /(?:property|itemprop|name)\s*=\s*["'](?:product:price:amount|price|og:price:amount)["']/i,
  );
  const metaPrice = parsePriceNumber(metaPriceRaw);
  if (metaPrice) result.priceRub = metaPrice;

  // 2. JSON-LD blocks
  const ldMatches = body.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const m of ldMatches) {
    try {
      const parsed = JSON.parse(m[1]) as Record<string, unknown>;
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed['@graph'])
          ? (parsed['@graph'] as Array<Record<string, unknown>>)
          : [parsed];
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        if (!result.title && typeof node.name === 'string' && node.name.trim().length >= 3) {
          result.title = node.name.trim().slice(0, 140);
        }
        if (!result.imageUrl) {
          const img = Array.isArray(node.image) ? node.image[0] : node.image;
          if (typeof img === 'string' && /^https?:\/\//i.test(img)) {
            result.imageUrl = img.slice(0, 1000);
          }
        }
        const offers = Array.isArray(node.offers) ? node.offers[0] : node.offers;
        if (offers && typeof offers === 'object' && !result.priceRub) {
          const offerObj = offers as Record<string, unknown>;
          const p = parsePriceNumber(offerObj.price ?? offerObj.lowPrice);
          if (p) result.priceRub = p;
        }
        const agg = node.aggregateRating as Record<string, unknown> | undefined;
        if (agg && typeof agg === 'object') {
          const rv = Number(agg.ratingValue);
          if (Number.isFinite(rv) && rv >= 1 && rv <= 5) {
            result.rating = Math.round(rv * 10) / 10;
          }
          const rc = Number(agg.reviewCount ?? agg.ratingCount);
          if (Number.isFinite(rc) && rc >= 0) {
            result.reviewsCount = Math.round(rc);
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD
    }
  }

  // 3. Ozon SSR / widget JSON patterns (cardPrice, price, finalPrice, deliverySchema, etc.)
  if (!result.priceRub) {
    const pricePatterns = [
      /"cardPrice"\s*:\s*"([^"]+)"/i,
      /"finalPrice"\s*:\s*(\d{2,5})/i,
      /"price"\s*:\s*"(\d[\d\s\u00a0\u202f]{1,6})\s*₽"/i,
      /"priceValue"\s*:\s*"?(\d[\d\s]{1,5})"?/i,
    ];
    for (const re of pricePatterns) {
      const pm = body.match(re);
      if (pm?.[1]) {
        const p = parsePriceNumber(pm[1]);
        if (p) {
          result.priceRub = p;
          break;
        }
      }
    }
  }

  // Price inside ogTitle or ogDesc like "847 ₽" or "за 847 руб"
  if (!result.priceRub) {
    const textPriceMatch = `${ogTitle} ${ogDesc}`.match(
      /(\d[\d\s\u00a0\u202f]{1,5})\s*(?:₽|руб\.?)/i,
    );
    if (textPriceMatch?.[1]) {
      const p = parsePriceNumber(textPriceMatch[1]);
      if (p) result.priceRub = p;
    }
  }

  // Rating / reviews in SSR JSON
  if (result.rating === undefined) {
    const rm = body.match(/"(?:totalScore|rating)"\s*:\s*([1-5](?:\.\d{1,2})?)/i);
    if (rm?.[1]) {
      const rv = Number(rm[1]);
      if (Number.isFinite(rv) && rv >= 1 && rv <= 5) {
        result.rating = Math.round(rv * 10) / 10;
      }
    }
  }
  if (result.reviewsCount === undefined) {
    const rcm = body.match(/"(?:reviewsCount|feedbacksCount)"\s*:\s*(\d{1,7})/i);
    if (rcm?.[1]) {
      result.reviewsCount = Number(rcm[1]);
    }
  }

  // Image in SSR JSON
  if (!result.imageUrl) {
    const imgMatch = body.match(/"(?:coverImage|skuImage)"\s*:\s*"(https?:[^"]+)"/i);
    if (imgMatch?.[1]) {
      result.imageUrl = imgMatch[1].replace(/\\u002F/g, '/').slice(0, 1000);
    }
  }

  // Delivery hint from Ozon SSR JSON or og:description
  const deliverySnippets: string[] = [];
  const jsonDeliveryMatches = body.matchAll(
    /"(?:deliveryDate|deliveryTime|deliveryText|text)"\s*:\s*"([^"]{3,120})"/gi,
  );
  for (const dm of jsonDeliveryMatches) {
    const snippet = dm[1].replace(/\\u[\da-f]{4}/gi, ' ').trim();
    if (/достав|завтра|послезавтра|сегодня|январ|феврал|март|апрел|декабр|\bдек\b|дн/i.test(snippet)) {
      deliverySnippets.push(snippet);
      if (deliverySnippets.length >= 6) break;
    }
  }
  if (ogDesc) deliverySnippets.push(ogDesc);

  for (const snippet of deliverySnippets) {
    const parsedDel = parseDeliveryHint(snippet);
    if (parsedDel) {
      result.deliveryDaysMax = parsedDel.deliveryDaysMax;
      result.deliveryLabel = parsedDel.deliveryLabel;
      break;
    }
  }

  return result;
}

function mergeMeta(base: EnrichedProductMeta, incoming: EnrichedProductMeta): EnrichedProductMeta {
  const nextPrice = base.priceRub ?? incoming.priceRub;
  return {
    resolvedUrl: incoming.resolvedUrl || base.resolvedUrl,
    title: base.title || incoming.title,
    priceRub: nextPrice,
    rating: base.rating ?? incoming.rating,
    reviewsCount: base.reviewsCount ?? incoming.reviewsCount,
    deliveryDaysMax: base.deliveryDaysMax ?? incoming.deliveryDaysMax,
    deliveryLabel: base.deliveryLabel ?? incoming.deliveryLabel,
    imageUrl: base.imageUrl || incoming.imageUrl,
    blockedByAntibot: nextPrice ? false : Boolean(base.blockedByAntibot || incoming.blockedByAntibot),
    lastHttpStatus: incoming.lastHttpStatus ?? base.lastHttpStatus,
  };
}

export async function enrichOfferMetadataFromUrl(
  rawUrl: string,
  marketplaceHint?: 'ozon' | 'wb',
): Promise<EnrichedProductMeta> {
  const cleanUrl = rawUrl.trim();
  if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
    return {};
  }

  const tgUa = 'TelegramBot (like TwitterBot)';
  const chromeUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  let resolvedUrl = cleanUrl;
  let merged: EnrichedProductMeta = {};

  // Check if URL already has a WB nmId directly
  const directWbMatch = cleanUrl.match(/wildberries\.ru\/catalog\/(\d+)/i);
  if (directWbMatch?.[1]) {
    const wbMeta = await fetchWbCardMeta(Number(directWbMatch[1]));
    if (wbMeta) return { ...wbMeta, resolvedUrl: cleanUrl };
  }

  // Step 1: Fetch with TelegramBot UA (Ozon frequently whitelists OpenGraph preview bots)
  try {
    const tgRes = await fetchHttpText(
      cleanUrl,
      {
        'User-Agent': tgUa,
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9',
      },
      3800,
    );
    if (tgRes.finalUrl) resolvedUrl = tgRes.finalUrl;
    if (tgRes.status) merged.lastHttpStatus = tgRes.status;

    const wbAfterRedirect = resolvedUrl.match(/wildberries\.ru\/catalog\/(\d+)/i);
    if (wbAfterRedirect?.[1]) {
      const wbMeta = await fetchWbCardMeta(Number(wbAfterRedirect[1]));
      if (wbMeta) return { ...wbMeta, resolvedUrl };
    }

    if (tgRes.body && !isAntibotChallenge(tgRes.status, tgRes.body)) {
      merged = mergeMeta(merged, {
        ...extractMetaFromHtmlOrJson(tgRes.body, resolvedUrl),
        resolvedUrl,
        lastHttpStatus: tgRes.status,
      });
    } else if (isAntibotChallenge(tgRes.status, tgRes.body)) {
      merged.blockedByAntibot = true;
    }
  } catch {
    // Ignore transient fetch errors
  }

  const isOzon = marketplaceHint === 'ozon' || /ozon\.ru/i.test(resolvedUrl) || /ozon\.ru/i.test(cleanUrl);

  // Step 2: If price or delivery still missing on Ozon, try curl HTTP/2 + Ozon entrypoint API
  if (isOzon && (!merged.priceRub || !merged.deliveryLabel)) {
    try {
      const curlRes = await fetchViaCurl(resolvedUrl, chromeUa, 4200);
      if (curlRes.finalUrl) resolvedUrl = curlRes.finalUrl;
      if (curlRes.status) merged.lastHttpStatus = curlRes.status;

      const wbAfterCurl = resolvedUrl.match(/wildberries\.ru\/catalog\/(\d+)/i);
      if (wbAfterCurl?.[1]) {
        const wbMeta = await fetchWbCardMeta(Number(wbAfterCurl[1]));
        if (wbMeta) return { ...wbMeta, resolvedUrl };
      }

      if (curlRes.body && !isAntibotChallenge(curlRes.status, curlRes.body)) {
        const extracted = extractMetaFromHtmlOrJson(curlRes.body, resolvedUrl);
        merged = mergeMeta(merged, {
          ...extracted,
          resolvedUrl,
          lastHttpStatus: curlRes.status,
        });
      } else if (isAntibotChallenge(curlRes.status, curlRes.body)) {
        merged.blockedByAntibot = true;
      }
    } catch {
      // Ignore
    }

    // Try Ozon entrypoint API if we resolved to a /product/... path and still lack price/delivery
    if (!merged.priceRub || !merged.deliveryLabel) {
      try {
        const parsedResolved = new URL(resolvedUrl);
        if (/\/product\//i.test(parsedResolved.pathname)) {
          const entryUrl = `https://www.ozon.ru/api/entrypoint-api.bx/page/json/v2?url=${encodeURIComponent(
            `${parsedResolved.pathname}${parsedResolved.search}`,
          )}`;
          const apiRes = await fetchViaCurl(entryUrl, chromeUa, 3800);
          if (apiRes.ok && apiRes.body && !isAntibotChallenge(apiRes.status, apiRes.body)) {
            const extractedApi = extractMetaFromHtmlOrJson(apiRes.body, resolvedUrl);
            merged = mergeMeta(merged, {
              ...extractedApi,
              resolvedUrl,
              lastHttpStatus: apiRes.status,
            });
          } else if (isAntibotChallenge(apiRes.status, apiRes.body)) {
            merged.blockedByAntibot = true;
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  return merged;
}
