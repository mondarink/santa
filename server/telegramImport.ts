import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { upsertAffiliateOffer } from './db.ts';
import { parseQuickOfferText, type ParsedQuickOffer } from './gifts.ts';
import { enrichOfferMetadataFromUrl } from './productMeta.ts';

export interface TelegramChannelImportResult {
  channel: string;
  postsScanned: number;
  importedCount: number;
  skippedCount: number;
  enrichedPriceCount?: number;
  enrichedDeliveryCount?: number;
  antibotBlockedCount?: number;
  errors: string[];
}

export interface ParsedTelegramPostBlock {
  postId: number;
  text: string;
  photoUrl: string;
  buttonLinks: Array<{ label: string; url: string }>;
}

const PRIVATE_TG_HINT =
  'Похоже, это ссылка на приватный канал или закрытый чат (t.me/+... / joinchat / c/...). Веб-просмотр Telegram открывает только публичные каналы с @именем. ' +
  'Самый быстрый способ для приватного канала: откройте вашего Telegram-бота, отправьте ему команду /import и просто перешлите посты с товарами (можно сразу пачкой) — бот сам загрузит все ссылки, цены и erid!';

export function normalizeTelegramChannelSlug(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  // Reject private invite or internal /c/<id> links cleanly (callers can inspect via classifyTelegramChannelInput)
  if (/(?:t\.me|telegram\.me)\/(?:\+|joinchat\/|c\/)/i.test(raw)) {
    return null;
  }

  let candidate = raw.replace(/^@/, '').replace(/\/+$/, '');
  const urlMatch = candidate.match(
    /^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,64})(?:\/\d+)?\/?(?:[?#].*)?$/i,
  );
  if (urlMatch?.[1]) {
    candidate = urlMatch[1];
  }

  if (!/^[a-zA-Z0-9_]{4,64}$/.test(candidate)) {
    return null;
  }
  return candidate;
}

export function classifyTelegramChannelInput(input: string): {
  slug: string | null;
  isPrivateInvite: boolean;
} {
  const raw = String(input ?? '').trim();
  const isPrivateInvite = /(?:t\.me|telegram\.me)\/(?:\+|joinchat\/|c\/)/i.test(raw);
  if (isPrivateInvite) {
    return { slug: null, isPrivateInvite: true };
  }
  return { slug: normalizeTelegramChannelSlug(raw), isPrivateInvite: false };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : '';
    });
}

function extractBalancedDivInnerHtml(chunk: string, openTagRegex: RegExp): string {
  const match = openTagRegex.exec(chunk);
  if (!match) return '';

  const contentStart = match.index + match[0].length;
  const tagRegex = /<\/?div\b[^>]*>/gi;
  tagRegex.lastIndex = contentStart;

  let depth = 1;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRegex.exec(chunk)) !== null) {
    if (tagMatch[0].toLowerCase().startsWith('</div')) {
      depth -= 1;
      if (depth === 0) {
        return chunk.slice(contentStart, tagMatch.index);
      }
    } else {
      depth += 1;
    }
  }

  return chunk.slice(contentStart);
}

function htmlFragmentToOfferText(fragmentHtml: string): string {
  const withBreaks = fragmentHtml.replace(/<br\s*\/?>/gi, '\n');
  const withLinks = withBreaks.replace(
    /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
    (_m, rawHref: string, innerHtml: string) => {
      const href = decodeHtmlEntities(rawHref).trim();
      const innerText = decodeHtmlEntities(innerHtml.replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim();
      if (!/^https?:\/\//i.test(href)) return innerText;
      if (/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(href)) return innerText;
      if (/^https?:\/\//i.test(innerText)) return ` ${href} `;
      return innerText ? `${innerText} ${href}` : ` ${href} `;
    },
  );

  return decodeHtmlEntities(withLinks.replace(/<[^>]+>/g, ''))
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

export function extractPostsFromTelegramWebHtml(html: string): ParsedTelegramPostBlock[] {
  const blocks: ParsedTelegramPostBlock[] = [];
  const parts = html.split(/<div class="tgme_widget_message_wrap\b/i);

  for (let i = 1; i < parts.length; i += 1) {
    const chunk = parts[i];
    const postMatch = chunk.match(/data-post="[^/"]+\/(\d+)"/i);
    if (!postMatch?.[1]) continue;
    const postId = Number(postMatch[1]);
    if (!Number.isFinite(postId) || postId <= 0) continue;

    // Extract text block inside .tgme_widget_message_text using balanced div matching
    const rawTextHtml = extractBalancedDivInnerHtml(
      chunk,
      /<div class="tgme_widget_message_text[^"]*"[^>]*>/i,
    );
    let text = rawTextHtml ? htmlFragmentToOfferText(rawTextHtml) : '';

    // Extract link preview title/description/url/image if present
    const previewHrefMatch = chunk.match(
      /<a class="tgme_widget_message_link_preview"[^>]*\bhref=["']([^"']+)["']/i,
    );
    const previewTitleMatch = chunk.match(
      /<div class="(?:tgme_widget_message_)?link_preview_title"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const previewDescMatch = chunk.match(
      /<div class="(?:tgme_widget_message_)?link_preview_description"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const pTitleRaw = previewTitleMatch?.[1]
      ? decodeHtmlEntities(previewTitleMatch[1].replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim()
      : '';
    const pTitle = /^(?:ozon|ozon\.ru|wildberries|wb|telegram)$/i.test(pTitleRaw) ? '' : pTitleRaw;
    const pDesc = previewDescMatch?.[1]
      ? decodeHtmlEntities(previewDescMatch[1].replace(/<[^>]+>/g, ' '))
          .replace(/\s+/g, ' ')
          .trim()
      : '';
    const pDescHasMeta = Boolean(
      pDesc &&
        /(?:\d[\d\s]*\s*(?:₽|руб)|достав|завтра|послезавтра|\d{1,2}\s*(?:декабр|дек\b|январ|янв\b))/i.test(
          pDesc,
        ),
    );

    if (previewHrefMatch?.[1]) {
      const pHref = decodeHtmlEntities(previewHrefMatch[1]).trim();
      if (/^https?:\/\//i.test(pHref) && !/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(pHref)) {
        const extraHeading = [
          pTitle && !text.includes(pTitle) ? pTitle : '',
          pDescHasMeta && !text.includes(pDesc) ? pDesc : '',
        ]
          .filter(Boolean)
          .join(' ');
        if (!text.includes(pHref)) {
          text = [extraHeading, text, pHref].filter(Boolean).join('\n');
        } else if (extraHeading) {
          text = [extraHeading, text].filter(Boolean).join('\n');
        }
      }
    } else if (pTitle && !text.includes(pTitle)) {
      text = [pTitle, text].filter(Boolean).join('\n');
    }

    // Extract first photo URL (message photo or link preview photo)
    let photoUrl = '';
    const photoTagMatch = chunk.match(
      /<[^>]+(?:tgme_widget_message_photo_wrap|tgme_widget_message_link_preview_image|link_preview_right_image|link_preview_image)[^>]*>/i,
    );
    const bgMatch = photoTagMatch?.[0]?.match(
      /background-image:\s*url\(\s*['"]?(https?:\/\/[^'")\s]+)['"]?\s*\)/i,
    );
    if (bgMatch?.[1]) {
      photoUrl = decodeHtmlEntities(bgMatch[1]).trim();
    } else {
      const imgMatch =
        photoTagMatch?.[0]?.match(/\bsrc=["'](https?:\/\/[^"']+)["']/i) ??
        chunk.match(/<img[^>]+class="[^"]*link_preview[^"]*"[^>]+src=["'](https?:\/\/[^"']+)["']/i) ??
        chunk.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["'][^>]+class="[^"]*link_preview[^"]*"/i);
      if (imgMatch?.[1]) {
        photoUrl = decodeHtmlEntities(imgMatch[1]).trim();
      }
    }

    // Extract inline URL buttons
    const buttonLinks: Array<{ label: string; url: string }> = [];
    const btnRegex =
      /<a class="tgme_widget_message_inline_button url_button"[^>]*\bhref=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let btnMatch: RegExpExecArray | null;
    while ((btnMatch = btnRegex.exec(chunk)) !== null) {
      const url = decodeHtmlEntities(btnMatch[1]).trim();
      const label = decodeHtmlEntities(btnMatch[2].replace(/<[^>]+>/g, ' ')).trim();
      if (/^https?:\/\//i.test(url) && !/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(url)) {
        buttonLinks.push({ label, url });
      }
    }

    blocks.push({ postId, text, photoUrl, buttonLinks });
  }

  return blocks;
}

export function extractOffersFromTelegramPosts(posts: ParsedTelegramPostBlock[]): {
  items: Array<ParsedQuickOffer & { imageUrl: string }>;
  errors: string[];
} {
  const allItems: Array<ParsedQuickOffer & { imageUrl: string }> = [];
  const errors: string[] = [];
  const seenUrls = new Set<string>();

  for (const post of posts) {
    let combinedText = post.text;
    for (const btn of post.buttonLinks) {
      if (!combinedText.includes(btn.url)) {
        const cleanBtnLabel = /купить|открыть|перейти|ссылка|ozon|wb|заказать/i.test(btn.label)
          ? ''
          : btn.label;
        combinedText = [combinedText, cleanBtnLabel, btn.url].filter(Boolean).join('\n');
      }
    }

    if (!/https?:\/\/\S+/i.test(combinedText)) {
      continue;
    }

    const parsed = parseQuickOfferText(combinedText);
    for (const err of parsed.errors) {
      errors.push(`Пост #${post.postId}: ${err}`);
    }

    const attachPhoto = parsed.items.length === 1 && /^https?:\/\/\S+/i.test(post.photoUrl);
    for (const item of parsed.items) {
      const normUrl = item.affiliateUrl.trim();
      if (seenUrls.has(normUrl)) continue;
      seenUrls.add(normUrl);
      allItems.push({
        ...item,
        imageUrl: attachPhoto ? post.photoUrl : '',
      });
    }
  }

  return { items: allItems, errors };
}

export function deterministicTelegramOfferId(affiliateUrl: string): string {
  const hash = crypto.createHash('sha1').update(affiliateUrl.trim()).digest('hex').slice(0, 14);
  return `tg-${hash}`;
}

function escapeCurlConfigValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function fetchTelegramWebPage(
  targetUrl: string,
  timeoutMs = 5500,
): Promise<{ ok: boolean; status: number; finalUrl: string; html: string }> {
  const iface = process.env.TELEGRAM_INTERFACE?.trim() || '';
  const ua =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  if (iface) {
    return new Promise((resolve, reject) => {
      const timeoutSec = Math.max(2, Math.ceil(timeoutMs / 1000));
      const args = [
        '-sS',
        '-4',
        '-L',
        '--max-redirs',
        '3',
        '--interface',
        iface,
        '-K',
        '-',
        '-w',
        '\n__TG_META__%{http_code}__%{url_effective}',
      ];
      const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`curl (${iface}) error ${code}: ${stderr.trim() || 'network error'}`));
          return;
        }
        const markerIdx = stdout.lastIndexOf('\n__TG_META__');
        const html = markerIdx >= 0 ? stdout.slice(0, markerIdx) : stdout;
        const meta = markerIdx >= 0 ? stdout.slice(markerIdx + '\n__TG_META__'.length).trim() : '';
        const [statusStr, effectiveUrl] = meta.split('__');
        const status = Number(statusStr) || 0;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          finalUrl: effectiveUrl || targetUrl,
          html,
        });
      });

      const cfg = [
        `url = "${escapeCurlConfigValue(targetUrl)}"`,
        `user-agent = "${escapeCurlConfigValue(ua)}"`,
        'header = "Accept: text/html,application/xhtml+xml,*/*;q=0.8"',
        'header = "Accept-Language: ru-RU,ru;q=0.9"',
        `max-time = "${timeoutSec}"`,
      ].join('\n');
      child.stdin.write(`${cfg}\n`);
      child.stdin.end();
    });
  }

  const res = await fetch(targetUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': ua,
      Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'ru-RU,ru;q=0.9',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const html = await res.text();
  return {
    ok: res.ok,
    status: res.status,
    finalUrl: res.url || targetUrl,
    html,
  };
}

export async function fetchTelegramPostPreview(
  channelUsername: string,
  postId: number,
): Promise<ParsedTelegramPostBlock | null> {
  const cleanSlug = normalizeTelegramChannelSlug(channelUsername);
  if (!cleanSlug || !Number.isFinite(postId) || postId <= 0) return null;
  try {
    const res = await fetchTelegramWebPage(
      `https://t.me/${cleanSlug}/${Math.floor(postId)}?embed=1`,
      4500,
    );
    if (!res.ok || !res.html) return null;
    const wrappedHtml = res.html.includes('tgme_widget_message_wrap')
      ? res.html
      : `<div class="tgme_widget_message_wrap">${res.html}</div>`;
    const posts = extractPostsFromTelegramWebHtml(wrappedHtml);
    return posts[0] ?? null;
  } catch {
    return null;
  }
}

export async function importOffersFromTelegramChannel(
  channelInput: string,
): Promise<TelegramChannelImportResult> {
  const { slug, isPrivateInvite } = classifyTelegramChannelInput(channelInput);
  if (isPrivateInvite) {
    throw new Error(PRIVATE_TG_HINT);
  }
  if (!slug) {
    throw new Error(
      'Укажите адрес публичного канала в формате @channel_name, t.me/channel_name или https://t.me/channel_name (минимум 4 латинских символа, цифры или _). Если канал закрытый/приватный — откройте бота и отправьте команду /import, чтобы переслать посты прямо в чат.',
    );
  }

  const collectedPosts: ParsedTelegramPostBlock[] = [];
  const seenPostIds = new Set<number>();
  let beforeId: number | null = null;
  const maxPages = 8;
  const startedAt = Date.now();
  const totalBudgetMs = 22_000;

  for (let page = 0; page < maxPages; page += 1) {
    if (page > 0 && Date.now() - startedAt >= totalBudgetMs) {
      break;
    }

    const targetUrl = beforeId
      ? `https://t.me/s/${slug}?before=${beforeId}`
      : `https://t.me/s/${slug}`;

    let pageRes: { ok: boolean; status: number; finalUrl: string; html: string };
    try {
      pageRes = await fetchTelegramWebPage(targetUrl, 5500);
    } catch (fetchErr) {
      if (page === 0) {
        const reason = fetchErr instanceof Error ? fetchErr.message : 'таймаут или нет соединения';
        throw new Error(
          `Сервер не смог подключиться к t.me/s/${slug} (${reason}). Самый надёжный способ без ограничений сети — откройте вашего Telegram-бота, отправьте ему команду /import и перешлите посты из канала прямо в чат бота.`,
        );
      }
      break;
    }

    if (!pageRes.ok) {
      if (page === 0) {
        throw new Error(
          `Telegram вернул HTTP ${pageRes.status} для @${slug}. Проверьте адрес канала или воспользуйтесь командой /import в боте (перешлите посты туда).`,
        );
      }
      break;
    }

    const html = pageRes.html;
    if (page === 0) {
      const redirectedOffWebPreview =
        pageRes.finalUrl && !pageRes.finalUrl.toLowerCase().includes(`/s/${slug.toLowerCase()}`);
      if (
        redirectedOffWebPreview ||
        /tgme_page_icon_private|You can contact @/i.test(html) ||
        !/tgme_widget_message_wrap/i.test(html)
      ) {
        throw new Error(
          `Веб-просмотр постов для @${slug} недоступен (канал приватный, пустой или у него отключён предпросмотр в браузере). Откройте вашего Telegram-бота, напишите /import и перешлите посты из канала туда — бот импортирует всё мгновенно.`,
        );
      }
    }

    const pagePosts = extractPostsFromTelegramWebHtml(html);
    if (pagePosts.length === 0) break;

    let minIdOnPage = Number.POSITIVE_INFINITY;
    let addedOnPage = 0;
    for (const p of pagePosts) {
      if (p.postId < minIdOnPage) minIdOnPage = p.postId;
      if (!seenPostIds.has(p.postId)) {
        seenPostIds.add(p.postId);
        collectedPosts.push(p);
        addedOnPage += 1;
      }
    }

    if (addedOnPage === 0 || !Number.isFinite(minIdOnPage) || minIdOnPage <= 1) {
      break;
    }
    beforeId = minIdOnPage;
    if (collectedPosts.length >= 250) break;
  }

  const { items, errors } = extractOffersFromTelegramPosts(collectedPosts);
  const toSave = items.slice(0, 250);

  let enrichedPriceCount = 0;
  let enrichedDeliveryCount = 0;
  let antibotBlockedCount = 0;

  for (let i = 0; i < toSave.length; i += 6) {
    const chunk = toSave.slice(i, i + 6);
    await Promise.all(
      chunk.map(async (item) => {
        let priceRub = item.priceRub;
        let priceSource = item.priceSource;
        let deliveryDaysMax = item.deliveryDaysMax;
        let deliveryLabel = item.deliveryLabel;
        let deliverySource = item.deliverySource;
        let rating = item.rating;
        let reviewsCount = item.reviewsCount;
        let imageUrl = item.imageUrl;

        if (priceSource === 'default' || deliverySource === 'default' || !imageUrl) {
          const fetched = await enrichOfferMetadataFromUrl(item.affiliateUrl, item.marketplace);
          if (fetched.blockedByAntibot) antibotBlockedCount += 1;
          if (fetched.priceRub && priceSource === 'default') {
            priceRub = fetched.priceRub;
            priceSource = 'fetched';
            enrichedPriceCount += 1;
          }
          if (fetched.deliveryLabel && deliverySource === 'default') {
            deliveryLabel = fetched.deliveryLabel;
            deliveryDaysMax = fetched.deliveryDaysMax ?? deliveryDaysMax;
            deliverySource = 'fetched';
            enrichedDeliveryCount += 1;
          }
          if (fetched.rating) rating = fetched.rating;
          if (typeof fetched.reviewsCount === 'number' && fetched.reviewsCount > 0) {
            reviewsCount = fetched.reviewsCount;
          }
          if (!imageUrl && fetched.imageUrl) {
            imageUrl = fetched.imageUrl;
          }
        }

        await upsertAffiliateOffer({
          id: deterministicTelegramOfferId(item.affiliateUrl),
          title: item.title,
          marketplace: item.marketplace,
          priceRub,
          priceSource,
          rating,
          reviewsCount,
          deliveryDaysMax,
          deliveryLabel,
          deliverySource,
          keywords: item.keywords,
          allergenTags: item.allergenTags,
          affiliateUrl: item.affiliateUrl,
          legalText: item.legalText,
          imageUrl,
          sourceProvider: 'manual',
          isUniversal: item.isUniversal,
          isActive: true,
        });
      }),
    );
  }

  return {
    channel: slug,
    postsScanned: collectedPosts.length,
    importedCount: toSave.length,
    skippedCount: errors.length,
    enrichedPriceCount,
    enrichedDeliveryCount,
    antibotBlockedCount,
    errors: errors.slice(0, 15),
  };
}
