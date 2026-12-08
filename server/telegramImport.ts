import crypto from 'crypto';
import { upsertAffiliateOffer } from './db.ts';
import { parseQuickOfferText, type ParsedQuickOffer } from './gifts.ts';

export interface TelegramChannelImportResult {
  channel: string;
  postsScanned: number;
  importedCount: number;
  skippedCount: number;
  errors: string[];
}

export interface ParsedTelegramPostBlock {
  postId: number;
  text: string;
  photoUrl: string;
  buttonLinks: Array<{ label: string; url: string }>;
}

export function normalizeTelegramChannelSlug(input: string): string | null {
  const raw = String(input ?? '').trim();
  if (!raw) return null;

  let candidate = raw.replace(/^@/, '');
  const urlMatch = candidate.match(
    /^https?:\/\/(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,64})(?:\/\d+)?(?:[?#].*)?$/i,
  );
  if (urlMatch?.[1]) {
    candidate = urlMatch[1];
  }

  if (!/^[a-zA-Z0-9_]{4,64}$/.test(candidate)) {
    return null;
  }
  return candidate;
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
      // Ignore internal telegram channel/post self-links when collecting product links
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

    // Extract text block inside js-message_text
    let text = '';
    const textMatch = chunk.match(
      /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>\s*(?:<div class="tgme_widget_message_(?:footer|inline_keyboard|link_preview|media|poll|reply|grouped))/i,
    );
    if (textMatch?.[1]) {
      text = htmlFragmentToOfferText(textMatch[1]);
    } else {
      const fallbackTextMatch = chunk.match(
        /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i,
      );
      if (fallbackTextMatch?.[1]) {
        text = htmlFragmentToOfferText(fallbackTextMatch[1]);
      }
    }

    // Extract link preview title/url if present
    const previewTitleMatch = chunk.match(
      /<div class="tgme_widget_message_link_preview_title"[^>]*>([\s\S]*?)<\/div>/i,
    );
    const previewHrefMatch = chunk.match(
      /<a class="tgme_widget_message_link_preview"[^>]*\bhref=["']([^"']+)["']/i,
    );
    if (previewHrefMatch?.[1]) {
      const pHref = decodeHtmlEntities(previewHrefMatch[1]).trim();
      const pTitle = previewTitleMatch?.[1]
        ? decodeHtmlEntities(previewTitleMatch[1].replace(/<[^>]+>/g, ' ')).trim()
        : '';
      if (/^https?:\/\//i.test(pHref) && !/^https?:\/\/(?:t\.me|telegram\.me)\//i.test(pHref)) {
        if (!text.includes(pHref)) {
          text = [text, pTitle, pHref].filter(Boolean).join('\n');
        }
      }
    }

    // Extract first photo URL (message photo or link preview photo)
    let photoUrl = '';
    const photoMatch = chunk.match(
      /tgme_widget_message_(?:photo_wrap|link_preview_image)[^>]*style="[^"]*background-image:url\(['"]?(https?:\/\/[^'")]+)['"]?\)/i,
    );
    if (photoMatch?.[1]) {
      photoUrl = decodeHtmlEntities(photoMatch[1]).trim();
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

function deterministicTelegramOfferId(affiliateUrl: string): string {
  const hash = crypto.createHash('sha1').update(affiliateUrl.trim()).digest('hex').slice(0, 14);
  return `tg-${hash}`;
}

export async function importOffersFromTelegramChannel(
  channelInput: string,
): Promise<TelegramChannelImportResult> {
  const slug = normalizeTelegramChannelSlug(channelInput);
  if (!slug) {
    throw new Error(
      'Укажите публичный адрес канала в виде @channel_name или https://t.me/channel_name (минимум 4 латинских символа/цифры/_).',
    );
  }

  const collectedPosts: ParsedTelegramPostBlock[] = [];
  const seenPostIds = new Set<number>();
  let beforeId: number | null = null;
  const maxPages = 10;

  for (let page = 0; page < maxPages; page += 1) {
    const targetUrl = beforeId
      ? `https://t.me/s/${slug}?before=${beforeId}`
      : `https://t.me/s/${slug}`;

    const res = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        'Accept-Language': 'ru-RU,ru;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      if (page === 0) {
        throw new Error(`Telegram вернул статус ${res.status} для @${slug}. Проверьте адрес канала.`);
      }
      break;
    }

    const html = await res.text();
    if (
      page === 0 &&
      (/tgme_page_icon_private|You can contact @/i.test(html) ||
        !/tgme_widget_message_wrap/i.test(html))
    ) {
      throw new Error(
        `Не удалось прочитать посты канала @${slug} через веб-просмотр Telegram. Убедитесь, что канал публичный (не приватный по инвайт-ссылке) и в нём есть опубликованные посты — либо просто скопируйте текст постов во вкладку «Вставить списком (авто)».`,
      );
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

  for (const item of items.slice(0, 250)) {
    await upsertAffiliateOffer({
      id: deterministicTelegramOfferId(item.affiliateUrl),
      title: item.title,
      marketplace: item.marketplace,
      priceRub: item.priceRub,
      rating: item.rating,
      reviewsCount: item.reviewsCount,
      deliveryDaysMax: item.deliveryDaysMax,
      deliveryLabel: item.deliveryLabel,
      keywords: item.keywords,
      allergenTags: item.allergenTags,
      affiliateUrl: item.affiliateUrl,
      legalText: item.legalText,
      imageUrl: item.imageUrl,
      sourceProvider: 'manual',
      isUniversal: item.isUniversal,
      isActive: true,
    });
  }

  return {
    channel: slug,
    postsScanned: collectedPosts.length,
    importedCount: Math.min(items.length, 250),
    skippedCount: errors.length,
    errors: errors.slice(0, 15),
  };
}
