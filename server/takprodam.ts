import type {
  MarketplaceType,
  TakprodamCommissionSummary,
  TakprodamSource,
  TakprodamSyncResult,
} from '../src/types.ts';
import {
  deleteAffiliateOffersByIds,
  getAllAffiliateOffers,
  getSettings,
  upsertAffiliateOffer,
} from './db.ts';
import {
  analyzeProductTextMetadata,
  isGiftAppropriateTitleAndCategory,
  isGiftFriendlyCategoryTitle,
} from './gifts.ts';

const TAKPRODAM_API_BASE = 'https://api.takprodam.ru/v2/publisher';

// Fallback category IDs if /product-category/ tree is unavailable
const FALLBACK_GIFT_CATEGORY_IDS = [18, 6, 16, 8, 5, 3];

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface RawTakprodamProduct {
  id?: string | number;
  product_id?: string | number;
  product_sku?: string | number;
  sku?: string | number;
  title?: string;
  image_url?: string;
  price?: number | string;
  commission?: number | string;
  product_category?: number | string | { id?: number | string; title?: string };
  marketplace_title?: string;
  store_title?: string;
  external_link?: string;
  favorite?: boolean;
  payment_type?: string;
  tracking_link?: string | null;
  legal_text?: string;
}

interface RawTakprodamCategoryNode {
  id?: number | string;
  title?: string;
  children?: RawTakprodamCategoryNode[];
}

interface RawTakprodamCommission {
  id?: string | number;
  payment_type?: string;
  status?: string;
  commission_date?: string;
  subid?: string;
  marketplace?: string;
  commission_amount?: number | string;
  cart_amount?: number | string;
  created_at?: string;
}

function getApiToken(): string {
  return process.env.TAKPRODAM_API_TOKEN?.trim() || '';
}

export function isTakprodamConfigured(): boolean {
  return Boolean(getApiToken());
}

export function getTakprodamSubid(): string {
  return process.env.TAKPRODAM_SUBID?.trim() || 'santa_cuddle';
}

export function getConfiguredSourceId(): string | null {
  return process.env.TAKPRODAM_SOURCE_ID?.trim() || null;
}

function parseNumberSafe(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const cleaned = val.replace(/\s+/g, '').replace(',', '.').replace(/[^\d.-]/g, '');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function extractItemsAndHasNext<T>(
  payload: unknown,
  currentPage = 1,
  currentLimit = 100,
): { items: T[]; hasNext: boolean } {
  if (Array.isArray(payload)) {
    return { items: payload as T[], hasNext: false };
  }
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const list =
      (Array.isArray(obj.items) && obj.items) ||
      (Array.isArray(obj.results) && obj.results) ||
      (Array.isArray(obj.data) && obj.data) ||
      [];
    const totalCount = parseNumberSafe(obj.total_count ?? obj.totalCount ?? obj.count);
    const page = parseNumberSafe(obj.page) || currentPage;
    const limit = parseNumberSafe(obj.limit) || currentLimit;
    const hasNextByTotal = totalCount > 0 && page * limit < totalCount;
    const hasNext = Boolean(obj.next || obj.has_next || obj.hasNext || hasNextByTotal);
    return { items: list as T[], hasNext };
  }
  return { items: [], hasNext: false };
}

async function takprodamGet(
  endpointPath: string,
  params?: Record<string, string | number | boolean | undefined>,
  attempt = 0,
): Promise<unknown> {
  const token = getApiToken();
  if (!token) {
    throw new Error('TAKPRODAM_API_TOKEN не задан на сервере.');
  }

  const url = new URL(`${TAKPRODAM_API_BASE}${endpointPath}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        url.searchParams.set(k, String(v));
      }
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (res.status === 429 && attempt < 2) {
      await sleepMs(1200 * (attempt + 1));
      return takprodamGet(endpointPath, params, attempt + 1);
    }

    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }

    if (!res.ok) {
      const detail =
        parsed && typeof parsed === 'object'
          ? String(
              (parsed as Record<string, unknown>).detail ||
                (parsed as Record<string, unknown>).message ||
                (parsed as Record<string, unknown>).error ||
                '',
            ).trim()
          : '';
      throw new Error(`Такпродам API ${res.status}${detail ? `: ${detail}` : ''}`);
    }

    return parsed;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError' && attempt < 1) {
      await sleepMs(800);
      return takprodamGet(endpointPath, params, attempt + 1);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchTakprodamSources(): Promise<TakprodamSource[]> {
  const payload = await takprodamGet('/source/');
  const { items } = extractItemsAndHasNext<Record<string, unknown>>(payload);
  return items.map((s) => {
    const rawType = s.source_type;
    const sourceType =
      rawType && typeof rawType === 'object'
        ? String((rawType as Record<string, unknown>).title || (rawType as Record<string, unknown>).slug || '')
        : String(rawType ?? '');
    return {
      id: String(s.id ?? ''),
      title: String(s.title ?? 'Площадка').trim(),
      status: String(s.status ?? 'unknown'),
      sourceType,
      sourceUrl: String(s.source_url ?? ''),
      createdAt: String(s.created_at ?? ''),
    };
  });
}

export function resolveApprovedSourceId(sources: TakprodamSource[]): string | null {
  const explicit = getConfiguredSourceId();
  if (explicit) return explicit;

  const approved = sources.filter(
    (s) => ['approved', 'active', 'verified'].includes(s.status.toLowerCase()) && s.id,
  );
  if (approved.length === 0) return null;

  const matchingDomain = approved.find((s) =>
    /santa\.cuddle\.su|cuddle\.su/i.test(`${s.sourceUrl} ${s.title}`),
  );
  return (matchingDomain ?? approved[0]).id;
}

export async function fetchTakprodamCategories(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  try {
    const payload = await takprodamGet('/product-category/');
    const { items } = extractItemsAndHasNext<RawTakprodamCategoryNode>(payload);
    const walk = (nodes: RawTakprodamCategoryNode[]) => {
      for (const node of nodes) {
        if (node.id !== undefined && node.title) {
          map.set(String(node.id), String(node.title).trim());
        }
        if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children);
        }
      }
    };
    walk(items);
  } catch {
    // Non-fatal: category enrichment is optional
  }
  return map;
}

function normalizeMarketplaceSlug(mp: string): 'ozon' | 'wildberries' {
  const low = mp.toLowerCase().trim();
  if (low.includes('wild') || low === 'wb') return 'wildberries';
  return 'ozon';
}

function mapMarketplaceName(
  rawTitle: unknown,
  fallbackSlug: 'ozon' | 'wildberries',
): MarketplaceType {
  const str = String(rawTitle ?? fallbackSlug).toLowerCase();
  if (str.includes('wild') || str === 'wb') return 'wb';
  return 'ozon';
}

function formatCommissionLabel(commissionRaw: unknown, paymentTypeRaw: unknown): string {
  const paymentType = String(paymentTypeRaw ?? '').toUpperCase();
  const num = parseNumberSafe(commissionRaw);
  if (num <= 0 && !paymentType) return '';
  if (num > 0) {
    const str =
      typeof commissionRaw === 'string' && commissionRaw.includes('%')
        ? commissionRaw.trim()
        : `${Math.round(num * 100) / 100} ₽`;
    return paymentType ? `${paymentType}: ${str}` : str;
  }
  return paymentType;
}

async function fetchPaginatedProductFeed(
  endpointPath: '/product/' | '/promotion/product/',
  params: {
    sourceId: string;
    subid: string;
    marketplace: 'ozon' | 'wildberries';
    categoryId?: number;
    favoritesOnly?: boolean;
    maxPages?: number;
    limit?: number;
  },
): Promise<RawTakprodamProduct[]> {
  const collected: RawTakprodamProduct[] = [];
  const maxPages = params.maxPages ?? 1;
  const limit = params.limit ?? 100;

  for (let page = 1; page <= maxPages; page += 1) {
    const payload = await takprodamGet(endpointPath, {
      source_id: params.sourceId,
      subid: params.subid,
      marketplace: params.marketplace,
      category_id: params.categoryId,
      favorite: params.favoritesOnly ? 'true' : undefined,
      page,
      limit,
    });
    const { items, hasNext } = extractItemsAndHasNext<RawTakprodamProduct>(payload, page, limit);
    if (items.length === 0) break;
    collected.push(...items);
    if (!hasNext && items.length < limit) break;
    await sleepMs(250);
  }

  return collected;
}

export async function cleanupNonGiftTakprodamOffers(): Promise<number> {
  const existing = await getAllAffiliateOffers();
  const junkIds = existing
    .filter((o) => o.sourceProvider === 'takprodam' && !isGiftAppropriateTitleAndCategory(o.title))
    .map((o) => o.id);
  if (junkIds.length === 0) return 0;
  return deleteAffiliateOffersByIds(junkIds);
}

export async function syncTakprodamCatalog(options?: {
  minPrice?: number;
  maxPrice?: number;
  includePromotions?: boolean;
  favoritesOnly?: boolean;
  marketplaces?: Array<'Ozon' | 'Wildberries' | 'ozon' | 'wildberries'>;
}): Promise<TakprodamSyncResult> {
  const syncedAt = new Date().toISOString();
  if (!isTakprodamConfigured()) {
    return {
      ok: false,
      sourceId: null,
      sources: [],
      fetchedCount: 0,
      importedCount: 0,
      skippedByPriceCount: 0,
      skippedInvalidCount: 0,
      promoFetchedCount: 0,
      syncedAt,
      error: 'Переменная TAKPRODAM_API_TOKEN не задана в .env на сервере.',
    };
  }

  const minPrice = Math.max(100, Math.round(options?.minPrice ?? 400));
  const maxPrice = Math.max(minPrice, Math.round(options?.maxPrice ?? 1350));
  const includePromotions = options?.includePromotions !== false;
  const favoritesOnly = Boolean(options?.favoritesOnly);
  const rawMarketplaces =
    options?.marketplaces && options.marketplaces.length > 0
      ? options.marketplaces
      : ['ozon', 'wildberries'];
  const marketplaces: Array<'ozon' | 'wildberries'> = Array.from(
    new Set(rawMarketplaces.map((m) => normalizeMarketplaceSlug(m))),
  );

  const sources = await fetchTakprodamSources();
  const sourceId = resolveApprovedSourceId(sources);

  if (!sourceId) {
    const statuses =
      sources.length > 0
        ? sources.map((s) => `«${s.title}» (${s.status})`).join(', ')
        : 'площадки ещё не добавлены';
    return {
      ok: false,
      sourceId: null,
      sources,
      fetchedCount: 0,
      importedCount: 0,
      skippedByPriceCount: 0,
      skippedInvalidCount: 0,
      promoFetchedCount: 0,
      syncedAt,
      error: `В Такпродам пока нет подтверждённой площадки (status: approved). Сейчас: ${statuses}. Пока площадка на проверке (verification), Такпродам возвращает tracking_link: null — дождитесь подтверждения сайта santa.cuddle.su.`,
    };
  }

  const subid = getTakprodamSubid();
  const categories = await fetchTakprodamCategories();

  const prioritizedCategoryIds: number[] = [];
  const secondaryCategoryIds: number[] = [];
  for (const [idStr, catTitle] of categories.entries()) {
    const numId = Number(idStr);
    if (!Number.isInteger(numId) || numId <= 0) continue;
    if (!isGiftFriendlyCategoryTitle(catTitle)) continue;
    if (/кофе|чай|подар|сувенир|сладост|шоколад|авто|свеч|плед|круж/i.test(catTitle)) {
      prioritizedCategoryIds.push(numId);
    } else {
      secondaryCategoryIds.push(numId);
    }
  }
  const discoveredCategoryIds = Array.from(
    new Set([...prioritizedCategoryIds, ...secondaryCategoryIds]),
  ).slice(0, 12);
  const categoryIdsToFetch =
    discoveredCategoryIds.length > 0 ? discoveredCategoryIds : FALLBACK_GIFT_CATEGORY_IDS;

  const seenMap = new Map<
    string,
    { raw: RawTakprodamProduct; fallbackMarket: 'ozon' | 'wildberries'; isPromo: boolean }
  >();
  let promoFetchedCount = 0;

  for (const mp of marketplaces) {
    // Quick probe to skip empty marketplace feeds (e.g., if 0 products for that marketplace)
    let hasRegularProducts = true;
    try {
      const probe = await takprodamGet('/product/', {
        source_id: sourceId,
        subid,
        marketplace: mp,
        favorite: favoritesOnly ? 'true' : undefined,
        page: 1,
        limit: 1,
      });
      const { items } = extractItemsAndHasNext<RawTakprodamProduct>(probe, 1, 1);
      hasRegularProducts = items.length > 0;
    } catch {
      hasRegularProducts = false;
    }

    if (hasRegularProducts) {
      if (favoritesOnly) {
        try {
          const favItems = await fetchPaginatedProductFeed('/product/', {
            sourceId,
            subid,
            marketplace: mp,
            favoritesOnly: true,
            maxPages: 3,
            limit: 100,
          });
          for (const item of favItems) {
            const key = `${mp}:${String(item.id ?? item.product_id ?? '')}`;
            if (key && !seenMap.has(key)) {
              seenMap.set(key, { raw: item, fallbackMarket: mp, isPromo: false });
            }
          }
        } catch (err) {
          console.warn(`[Takprodam] Favorite fetch failed for ${mp}:`, err);
        }
      } else {
        let fetchedForMp = 0;
        for (const catId of categoryIdsToFetch) {
          await sleepMs(220);
          try {
            const catItems = await fetchPaginatedProductFeed('/product/', {
              sourceId,
              subid,
              marketplace: mp,
              categoryId: catId,
              maxPages: 1,
              limit: 100,
            });
            for (const item of catItems) {
              const key = `${mp}:${String(item.id ?? item.product_id ?? '')}`;
              if (key && !seenMap.has(key)) {
                seenMap.set(key, { raw: item, fallbackMarket: mp, isPromo: false });
                fetchedForMp += 1;
              }
            }
          } catch (err) {
            console.warn(`[Takprodam] Category ${catId} fetch failed for ${mp}:`, err);
          }
        }

        if (fetchedForMp === 0) {
          await sleepMs(250);
          try {
            const generalItems = await fetchPaginatedProductFeed('/product/', {
              sourceId,
              subid,
              marketplace: mp,
              maxPages: 2,
              limit: 100,
            });
            for (const item of generalItems) {
              const key = `${mp}:${String(item.id ?? item.product_id ?? '')}`;
              if (key && !seenMap.has(key)) {
                seenMap.set(key, { raw: item, fallbackMarket: mp, isPromo: false });
              }
            }
          } catch (err) {
            console.warn(`[Takprodam] General fallback fetch failed for ${mp}:`, err);
          }
        }
      }
    }

    if (includePromotions) {
      await sleepMs(250);
      try {
        const promoItems = await fetchPaginatedProductFeed('/promotion/product/', {
          sourceId,
          subid,
          marketplace: mp,
          favoritesOnly,
          maxPages: 2,
          limit: 100,
        });
        promoFetchedCount += promoItems.length;
        for (const item of promoItems) {
          const key = `${mp}:${String(item.id ?? item.product_id ?? '')}`;
          if (key && !seenMap.has(key)) {
            seenMap.set(key, { raw: item, fallbackMarket: mp, isPromo: true });
          }
        }
      } catch (err) {
        console.warn(`[Takprodam] Promotion product fetch failed for ${mp}:`, err);
      }
    }
  }

  const cleanedJunkCount = await cleanupNonGiftTakprodamOffers();

  let importedCount = 0;
  let ozonCount = 0;
  let wbCount = 0;
  let skippedByPriceCount = 0;
  let skippedInvalidCount = 0;
  let nullTrackingCount = 0;

  for (const { raw, fallbackMarket } of seenMap.values()) {
    const title = String(raw.title ?? '').trim();
    const trackingLink = String(raw.tracking_link ?? '').trim();
    if (!trackingLink) {
      nullTrackingCount += 1;
      skippedInvalidCount += 1;
      continue;
    }
    if (title.length < 3 || !/^https?:\/\/\S+/i.test(trackingLink)) {
      skippedInvalidCount += 1;
      continue;
    }

    const priceRub = Math.round(parseNumberSafe(raw.price));
    if (priceRub > 0 && (priceRub < minPrice || priceRub > maxPrice)) {
      skippedByPriceCount += 1;
      continue;
    }
    const effectivePrice = priceRub >= 100 ? priceRub : 900;

    let categoryTitle = '';
    if (raw.product_category && typeof raw.product_category === 'object') {
      categoryTitle = String(raw.product_category.title ?? '').trim();
    } else if (raw.product_category !== undefined && raw.product_category !== null) {
      const catKey = String(raw.product_category);
      categoryTitle = categories.get(catKey) || (Number.isNaN(Number(catKey)) ? catKey : '');
    }

    if (!isGiftAppropriateTitleAndCategory(title, categoryTitle)) {
      skippedInvalidCount += 1;
      continue;
    }

    const marketplace = mapMarketplaceName(raw.marketplace_title, fallbackMarket);
    const meta = analyzeProductTextMetadata(title, categoryTitle);
    const rawId = String(raw.id ?? raw.product_id ?? '').replace(/[^a-zA-Z0-9_-]/g, '');
    const deterministicId = rawId
      ? `tp-${marketplace}-${rawId}`
      : `tp-${marketplace}-${Math.abs(hashCode(trackingLink))}`;

    await upsertAffiliateOffer({
      id: deterministicId,
      title,
      marketplace,
      priceRub: effectivePrice,
      rating: 4.8,
      reviewsCount: 100,
      deliveryDaysMax: 4,
      deliveryLabel: 'по РФ (Такпродам)',
      keywords: meta.keywords,
      allergenTags: meta.allergenTags,
      affiliateUrl: trackingLink,
      isUniversal: meta.isUniversal,
      isActive: true,
      legalText: String(raw.legal_text ?? '').trim(),
      imageUrl: String(raw.image_url ?? '').trim(),
      sourceProvider: 'takprodam',
      commissionLabel: formatCommissionLabel(raw.commission, raw.payment_type),
    });
    importedCount += 1;
    if (marketplace === 'wb') wbCount += 1;
    else ozonCount += 1;
  }

  const warningError =
    importedCount === 0 && nullTrackingCount > 0
      ? `API вернул ${seenMap.size} товаров, но у всех поле tracking_link пока пустое (null) — проверьте статус площадки #${sourceId} в Такпродам.`
      : undefined;

  return {
    ok: importedCount > 0 || !warningError,
    sourceId,
    sources,
    fetchedCount: seenMap.size,
    importedCount,
    skippedByPriceCount,
    skippedInvalidCount,
    promoFetchedCount,
    ozonCount,
    wbCount,
    cleanedJunkCount,
    syncedAt,
    error: warningError,
  };
}

function hashCode(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return hash;
}

export async function fetchTakprodamCommissionSummary(): Promise<TakprodamCommissionSummary> {
  const payload = await takprodamGet('/commission/', {
    limit: 100,
    page: 1,
  });
  const { items } = extractItemsAndHasNext<RawTakprodamCommission>(payload, 1, 100);

  let pendingCount = 0;
  let approvedCount = 0;
  let declinedCount = 0;
  let pendingRub = 0;
  let approvedRub = 0;

  const recent = items.slice(0, 10).map((c) => ({
    id: String(c.id ?? ''),
    status: String(c.status ?? 'pending'),
    paymentType: String(c.payment_type ?? ''),
    marketplace: String(c.marketplace ?? ''),
    commissionAmount: parseNumberSafe(c.commission_amount),
    cartAmount: parseNumberSafe(c.cart_amount),
    subid: String(c.subid ?? ''),
    createdAt: String(c.created_at ?? c.commission_date ?? ''),
  }));

  for (const c of items) {
    const status = String(c.status ?? '').toLowerCase();
    const amount = parseNumberSafe(c.commission_amount);
    if (status === 'approved') {
      approvedCount += 1;
      approvedRub += amount;
    } else if (status === 'declined') {
      declinedCount += 1;
    } else {
      pendingCount += 1;
      pendingRub += amount;
    }
  }

  return {
    totalCount: items.length,
    pendingCount,
    approvedCount,
    declinedCount,
    pendingRub: Math.round(pendingRub * 100) / 100,
    approvedRub: Math.round(approvedRub * 100) / 100,
    recent,
  };
}

let autoSyncStarted = false;

export function startTakprodamAutoSyncLoop(): void {
  if (autoSyncStarted || !isTakprodamConfigured()) return;
  autoSyncStarted = true;

  const runSafe = async () => {
    try {
      const settings = await getSettings();
      if (!settings.affiliate?.takprodamAutoSyncEnabled) {
        return;
      }
      const result = await syncTakprodamCatalog();
      if (result.ok) {
        console.log(
          `[Takprodam] Auto-sync completed: ${result.importedCount} imported (fetched ${result.fetchedCount})`,
        );
      } else if (result.error) {
        console.warn(`[Takprodam] Auto-sync skipped: ${result.error}`);
      }
    } catch (err) {
      console.error('[Takprodam] Auto-sync error:', err);
    }
  };

  setTimeout(() => {
    void runSafe();
  }, 15_000);

  setInterval(() => {
    void runSafe();
  }, 6 * 60 * 60 * 1000);
}
