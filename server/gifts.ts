import type {
  AffiliateOffer,
  AffiliateSettings,
  Participant,
  RecommendedGiftItem,
} from '../src/types.ts';

export interface RecipientProfileInput {
  interests: string;
  wishes: string;
}

export interface GiftMatchDiagnostics {
  recommendations: RecommendedGiftItem[];
  rawExclusions: string[];
  forbiddenStems: string[];
  isSurpriseMode: boolean;
  hasExactMatch: boolean;
  excludedCount: number;
}

export interface UncoveredWishItem {
  participantId: string;
  nick: string;
  interests: string;
  wishes: string;
  rawExclusions: string[];
  suggestedTags: string[];
  searchQuery: string;
  ozonSearchUrl: string;
  wbSearchUrl: string;
}

export interface CatalogCoverageReport {
  totalActiveMain: number;
  coveredSpecificCount: number;
  surpriseCount: number;
  uncoveredCount: number;
  hasUniversalOffers: boolean;
  uncoveredItems: UncoveredWishItem[];
}

const STOP_WORDS = new Set([
  'и',
  'в',
  'во',
  'на',
  'с',
  'со',
  'к',
  'по',
  'от',
  'до',
  'из',
  'за',
  'для',
  'или',
  'ли',
  'не',
  'без',
  'но',
  'а',
  'что',
  'чтобы',
  'что-нибудь',
  'чтонибудь',
  'какой',
  'какая',
  'какое',
  'какие',
  'любой',
  'любая',
  'любое',
  'любые',
  'хочу',
  'буду',
  'рад',
  'рада',
  'очень',
  'если',
  'можно',
  'хороший',
  'хорошая',
  'хорошее',
  'хорошие',
  'приятный',
  'приятная',
  'приятное',
  'красивый',
  'красивая',
  'красивое',
  'вкусный',
  'вкусная',
  'вкусное',
  'небольшой',
  'маленький',
  'полезный',
  'подарок',
  'подарки',
  'новый',
  'новогодний',
  'новогодняя',
  'новогоднее',
  'год',
  'праздник',
  'зима',
  'зимний',
  'зимняя',
  'зимнее',
  'сосед',
  'соседа',
  'санта',
  'санты',
  'усмотрение',
  'другое',
  'вещь',
  'набор',
  'пачка',
  'баночка',
]);

const EXCLUSION_SYNONYMS: Array<[string, string[]]> = [
  ['шоколад', ['шоколад', 'какао', 'трюфел', 'нутелл', 'пралин']],
  ['слад', ['сладк', 'сахар', 'конфет', 'зефир', 'мармелад', 'пряник', 'шоколад', 'пастил', 'печень']],
  ['сахар', ['сахар', 'сладк', 'конфет', 'зефир', 'мармелад', 'шоколад', 'сироп']],
  ['орех', ['орех', 'арахис', 'фундук', 'миндал', 'кешью', 'грецк', 'фисташ', 'пекан', 'марципан', 'пралин']],
  ['арахис', ['арахис', 'орех']],
  ['мед', ['мед', 'медов', 'крем-мед']],
  ['цитрус', ['цитрус', 'апельсин', 'мандарин', 'лимон', 'грейпфрут', 'лайм', 'бергамот']],
  ['апельсин', ['апельсин', 'цитрус', 'мандарин']],
  ['мандарин', ['мандарин', 'цитрус', 'апельсин']],
  ['кофе', ['кофе', 'кофейн', 'эспрессо', 'дрип', 'капучин']],
  ['чай', ['чай', 'улун', 'пуэр', 'матэ', 'бергамот']],
  ['куриц', ['куриц', 'курин', 'птиц']],
  ['молоч', ['молоч', 'лактоз', 'сливк', 'сыр', 'капучин']],
  ['лактоз', ['лактоз', 'молоч', 'сливк']],
  ['глютен', ['глютен', 'пшенич', 'печень', 'пряник']],
  ['алкогол', ['алкогол', 'вино', 'коньяк', 'ликер', 'шампан', 'виски']],
  ['аромат', ['арома', 'свеч', 'диффузор', 'парфюм', 'эфирн']],
  ['запах', ['арома', 'свеч', 'диффузор', 'парфюм', 'эфирн']],
  ['свеч', ['свеч', 'аромасвеч']],
];

const TOPIC_CLUSTERS: Array<{ id: string; label: string; stems: string[] }> = [
  { id: 'tea', label: 'чай', stems: ['чаи', 'чай', 'улун', 'пуэр', 'матэ', 'бергамот', 'иван-чай', 'травян', 'листов'] },
  { id: 'coffee', label: 'кофе', stems: ['кофе', 'кофей', 'зерн', 'дрип', 'молот', 'эспрессо', 'турк'] },
  { id: 'cozy', label: 'уют и тепло', stems: ['плед', 'носк', 'вареж', 'тапоч', 'уют', 'тепл', 'вяза', 'шарф'] },
  { id: 'candles', label: 'свечи и релакс', stems: ['свеч', 'арома', 'диффузор', 'соль', 'ванн', 'бомбоч', 'эфир', 'масл', 'скраб', 'спа'] },
  { id: 'drinkware', label: 'кружки и термосы', stems: ['круж', 'термос', 'термокруж', 'стакан', 'чайник', 'френч'] },
  { id: 'books', label: 'книги и творчество', stems: ['книг', 'детектив', 'заклад', 'блокнот', 'ежеднев', 'скетч', 'акварел', 'линер', 'рисован', 'рукодел'] },
  { id: 'auto', label: 'авто', stems: ['авто', 'машин', 'автомобил', 'салон', 'держател', 'скребок'] },
  { id: 'pets', label: 'питомцы', stems: ['кот', 'кошк', 'котик', 'собак', 'питом', 'вкусняш'] },
  { id: 'kitchen', label: 'кухня и специи', stems: ['кухн', 'выпеч', 'формоч', 'спец', 'глинтвейн', 'полотенц', 'оливк', 'мельниц', 'посуд', 'прихват'] },
  { id: 'sweets', label: 'сладости и какао', stems: ['какао', 'шоколад', 'зефир', 'пряник', 'марципан', 'паст', 'мед', 'конфет', 'сладк'] },
  { id: 'games', label: 'игры и хобби', stems: ['настол', 'головолом', 'пазл', 'шахмат', 'игр', 'кубик'] },
  { id: 'sport', label: 'спорт и прогулки', stems: ['бег', 'бафф', 'спорт', 'фитнес', 'вело', 'мультитул', 'туризм', 'поход', 'перчат'] },
  { id: 'decor', label: 'декор и растения', stems: ['растен', 'кашпо', 'керамик', 'елочн', 'гирлянд', 'декор', 'подстав', 'дерев'] },
];

export function normalizeRu(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').trim();
}

function getStem(word: string): string {
  const clean = normalizeRu(word).replace(/[^a-zа-я0-9-]/g, '');
  if (clean === 'чаи' || clean === 'чая' || clean === 'чаю' || clean === 'чаем' || clean === 'чаев') {
    return 'чай';
  }
  if (clean.length <= 4) return clean;
  if (clean.length <= 6) return clean.slice(0, clean.length - 1);
  return clean.slice(0, clean.length - 2);
}

function tokenizeRu(text: string): string[] {
  return normalizeRu(text)
    .split(/[^a-zа-я0-9-]+/i)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function extractForbiddenTerms(interests: string, wishes: string): {
  rawExclusions: string[];
  forbiddenStems: string[];
} {
  const combined = normalizeRu(`${interests}. ${wishes}`);
  const rawExclusions: string[] = [];
  const forbiddenSet = new Set<string>();

  const patterns = [
    /(?:^|[\s,(.;])без\s+([a-zа-я0-9-]+(?:\s*(?:,|и|или)?\s*[a-zа-я0-9-]+){0,4})/g,
    /(?:аллерги[яюи]\s+(?:на\s+)?|нельзя\s+|не\s+ем\s+|не\s+пью\s+|не\s+люблю\s+|кроме\s+)([a-zа-я0-9-]+(?:\s*(?:,|и|или)?\s*[a-zа-я0-9-]+){0,4})/g,
  ];

  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(combined)) !== null) {
      const phrase = match[1]?.trim();
      if (!phrase) continue;
      if (/^разниц/.test(phrase)) continue;

      const words = phrase
        .split(/[\s,]+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w) && w !== 'аллергия');
      if (words.length === 0) continue;

      const cleanPhrase = words.join(', ');
      if (!rawExclusions.includes(cleanPhrase)) {
        rawExclusions.push(cleanPhrase);
      }

      for (const word of words) {
        const stem = getStem(word);
        if (stem.length >= 3) {
          forbiddenSet.add(stem);
        }
        for (const [key, expanded] of EXCLUSION_SYNONYMS) {
          if (word.includes(key) || stem.includes(key)) {
            for (const s of expanded) {
              forbiddenSet.add(s);
            }
          }
        }
      }
    }
  }

  return {
    rawExclusions,
    forbiddenStems: Array.from(forbiddenSet),
  };
}

function isOfferBlocked(offer: AffiliateOffer, forbiddenStems: string[]): boolean {
  if (forbiddenStems.length === 0) return false;

  // Check explicit allergenTags directly first
  const allergenText = normalizeRu(offer.allergenTags);
  for (const stem of forbiddenStems) {
    if (stem.length >= 3 && allergenText.includes(stem)) {
      return true;
    }
  }

  // Strip "без <word>" from title/keywords so "пастила без сахара" isn't flagged for "сахар"
  const sanitizedProductText = normalizeRu(`${offer.title} ${offer.keywords}`).replace(
    /без\s+[a-zа-я0-9-]+/g,
    ' ',
  );

  for (const stem of forbiddenStems) {
    if (stem.length >= 3 && sanitizedProductText.includes(stem)) {
      return true;
    }
  }

  return false;
}

function isSurpriseIntent(interests: string, wishes: string): boolean {
  const combined = normalizeRu(`${interests} ${wishes}`);
  if (
    /сюрприз|на усмотрение|что угодно|на твой вкус|на ваш вкус|без предпочтений|удиви/.test(
      combined,
    )
  ) {
    return true;
  }
  return tokenizeRu(combined).length <= 1;
}

function buildSearchFallbackItems(
  recipient: RecipientProfileInput,
  settings?: AffiliateSettings,
  existingCount = 0,
): RecommendedGiftItem[] {
  if (!settings?.enabled) return [];
  const ozonTpl = settings.ozonSearchDeeplinkTemplate?.trim() || '';
  const wbTpl = settings.wbSearchDeeplinkTemplate?.trim() || '';
  if (!ozonTpl && !wbTpl) return [];

  const tokens = tokenizeRu(`${recipient.wishes} ${recipient.interests}`);
  const queryWords = tokens.length > 0 ? tokens.slice(0, 3).join(' ') : 'новогодний подарочный набор';
  const results: RecommendedGiftItem[] = [];

  const applyTemplate = (template: string, rawSearchUrl: string, query: string): string => {
    if (template.includes('{encodedUrl}')) {
      return template.replace(/\{encodedUrl\}/g, encodeURIComponent(rawSearchUrl));
    }
    if (template.includes('{url}')) {
      return template.replace(/\{url\}/g, rawSearchUrl);
    }
    if (template.includes('{query}')) {
      return template.replace(/\{query\}/g, encodeURIComponent(query));
    }
    return template;
  };

  if (ozonTpl && existingCount + results.length < 3) {
    const rawOzon = `https://www.ozon.ru/search/?text=${encodeURIComponent(queryWords)}&from_global=true&price=750-1050&rating=4.7`;
    results.push({
      id: 'fallback-ozon-search',
      title: `Подборка на Ozon по запросу «${queryWords}» (800–1000 ₽, высокий рейтинг)`,
      marketplace: 'ozon',
      priceRub: 900,
      rating: 4.8,
      reviewsCount: 0,
      deliveryDaysMax: 4,
      deliveryLabel: 'быстрая доставка по РФ',
      affiliateUrl: applyTemplate(ozonTpl, rawOzon, queryWords),
      matchReason: 'Поиск с фильтром цены и рейтинга',
      isSearchFallback: true,
    });
  }

  if (wbTpl && existingCount + results.length < 3) {
    const rawWb = `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodeURIComponent(queryWords)}&priceU=75000;105000&sort=popular`;
    results.push({
      id: 'fallback-wb-search',
      title: `Подборка на WB по запросу «${queryWords}» (800–1000 ₽, высокий рейтинг)`,
      marketplace: 'wb',
      priceRub: 900,
      rating: 4.8,
      reviewsCount: 0,
      deliveryDaysMax: 4,
      deliveryLabel: 'быстрая доставка по РФ',
      affiliateUrl: applyTemplate(wbTpl, rawWb, queryWords),
      matchReason: 'Поиск с фильтром цены и рейтинга',
      isSearchFallback: true,
    });
  }

  return results;
}

export function matchGiftOffersWithDiagnostics(
  recipient: RecipientProfileInput,
  allOffers: AffiliateOffer[],
  options?: {
    limit?: number;
    affiliateSettings?: AffiliateSettings;
  },
): GiftMatchDiagnostics {
  const limit = options?.limit ?? 3;
  const activeOffers = allOffers.filter((o) => o.isActive && Boolean(o.affiliateUrl?.trim()));
  const { rawExclusions, forbiddenStems } = extractForbiddenTerms(
    recipient.interests,
    recipient.wishes,
  );
  const surprise = isSurpriseIntent(recipient.interests, recipient.wishes);

  if (options?.affiliateSettings && !options.affiliateSettings.enabled) {
    return {
      recommendations: [],
      rawExclusions,
      forbiddenStems,
      isSurpriseMode: surprise,
      hasExactMatch: false,
      excludedCount: 0,
    };
  }

  const wishTokens = tokenizeRu(recipient.wishes);
  const interestTokens = tokenizeRu(recipient.interests);
  const allRecipientTokens = Array.from(new Set([...wishTokens, ...interestTokens]));
  const recipientStems = allRecipientTokens.map((t) => getStem(t)).filter((s) => s.length >= 3);

  // Detect active semantic clusters in recipient profile
  const recipientClusterIds = new Set<string>();
  const recipientNormalized = normalizeRu(`${recipient.interests} ${recipient.wishes}`);
  for (const cluster of TOPIC_CLUSTERS) {
    if (cluster.stems.some((st) => recipientNormalized.includes(st))) {
      recipientClusterIds.add(cluster.id);
    }
  }

  const nonAllergenOffers: AffiliateOffer[] = [];
  let excludedCount = 0;

  for (const offer of activeOffers) {
    if (isOfferBlocked(offer, forbiddenStems)) {
      excludedCount += 1;
    } else {
      nonAllergenOffers.push(offer);
    }
  }

  // Enforce practical guardrails when compliant offers exist (fast arrival before Dec 27, 800-1000 budget, high rating)
  const dec27Ms = Date.parse('2026-12-27T18:00:00+07:00');
  const daysLeftToDec27 = Math.max(3, Math.floor((dec27Ms - Date.now()) / 86_400_000));
  const maxPracticalDeliveryDays = Math.min(10, daysLeftToDec27);

  const practicalOffers = nonAllergenOffers.filter(
    (o) =>
      o.deliveryDaysMax <= maxPracticalDeliveryDays &&
      o.priceRub >= 450 &&
      o.priceRub <= 1350 &&
      o.rating >= 4.3,
  );
  const safeOffers = practicalOffers.length > 0 ? practicalOffers : nonAllergenOffers;

  interface ScoredOffer {
    offer: AffiliateOffer;
    score: number;
    relevanceHits: number;
    reasonParts: string[];
  }

  const scored: ScoredOffer[] = safeOffers.map((offer) => {
    const offerText = normalizeRu(`${offer.title} ${offer.keywords}`);
    const offerWords = tokenizeRu(offerText);
    const offerStems = offerWords.map((w) => getStem(w));

    let score = 0;
    let relevanceHits = 0;
    const matchedLabels: string[] = [];

    // 1. Direct token / stem matches (wishes weighted slightly higher than interests)
    const wishMatched = new Set<string>();
    for (const token of wishTokens) {
      const stem = getStem(token);
      if (
        stem.length >= 3 &&
        (offerText.includes(stem) || offerStems.some((os) => os.startsWith(stem) || stem.startsWith(os)))
      ) {
        if (!wishMatched.has(stem)) {
          wishMatched.add(stem);
          score += 34;
          relevanceHits += 2;
          matchedLabels.push(token);
        }
      }
    }

    const interestMatched = new Set<string>();
    for (const token of interestTokens) {
      const stem = getStem(token);
      if (
        stem.length >= 3 &&
        !wishMatched.has(stem) &&
        (offerText.includes(stem) || offerStems.some((os) => os.startsWith(stem) || stem.startsWith(os)))
      ) {
        if (!interestMatched.has(stem)) {
          interestMatched.add(stem);
          score += 24;
          relevanceHits += 1;
          matchedLabels.push(token);
        }
      }
    }

    // 2. Semantic topic cluster matches
    for (const cluster of TOPIC_CLUSTERS) {
      if (!recipientClusterIds.has(cluster.id)) continue;
      if (cluster.stems.some((st) => offerText.includes(st))) {
        score += 18;
        relevanceHits += 1;
        if (matchedLabels.length < 2 && !matchedLabels.includes(cluster.label)) {
          matchedLabels.push(cluster.label);
        }
      }
    }

    // 3. Universal / Surprise fit
    if (offer.isUniversal || /сюрприз|универсал/.test(offerText)) {
      score += surprise || recipientStems.length === 0 ? 22 : 6;
    }

    // 4. Budget fit (target 800-1000 RUB)
    if (offer.priceRub >= 750 && offer.priceRub <= 1050) {
      score += 16;
    } else if (offer.priceRub >= 600 && offer.priceRub <= 1200) {
      score += 8;
    } else if (offer.priceRub > 1350) {
      score -= 18;
    } else if (offer.priceRub < 500) {
      score -= 8;
    }

    // 5. Delivery speed before Dec 27 (fast local RF warehouse)
    if (offer.deliveryDaysMax <= 3) {
      score += 14;
    } else if (offer.deliveryDaysMax <= 5) {
      score += 10;
    } else if (offer.deliveryDaysMax <= 7) {
      score += 5;
    } else if (offer.deliveryDaysMax > 10) {
      score -= 16;
    }

    // 6. Rating & Reviews confidence
    if (offer.rating >= 4.8) score += 10;
    else if (offer.rating >= 4.5) score += 6;
    else if (offer.rating < 4.2) score -= 10;

    score += Math.min(8, Math.log10(Math.max(1, offer.reviewsCount) + 1) * 2.2);

    const reasonParts: string[] = [];
    if (matchedLabels.length > 0) {
      reasonParts.push(`Под запрос: ${matchedLabels.slice(0, 2).join(', ')}`);
    } else if (offer.isUniversal) {
      reasonParts.push('Универсальный сюрприз');
    } else {
      reasonParts.push('Топ-рейтинг в бюджете 800–1000 ₽');
    }

    return {
      offer,
      score,
      relevanceHits,
      reasonParts,
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.offer.rating !== a.offer.rating) return b.offer.rating - a.offer.rating;
    return b.offer.reviewsCount - a.offer.reviewsCount;
  });

  // Select top N with gentle marketplace diversity so Santa can pick a PVZ without personal orders
  const selected: ScoredOffer[] = [];
  const remaining = [...scored];

  while (selected.length < limit && remaining.length > 0) {
    if (selected.length === 0) {
      selected.push(remaining.shift()!);
      continue;
    }
    const haveOzon = selected.some((s) => s.offer.marketplace === 'ozon');
    const haveWb = selected.some((s) => s.offer.marketplace === 'wb');
    const best = remaining[0];

    if (haveOzon && !haveWb) {
      const wbAltIdx = remaining.findIndex(
        (cand) => cand.offer.marketplace === 'wb' && best.score - cand.score <= 16,
      );
      if (wbAltIdx > 0) {
        selected.push(remaining.splice(wbAltIdx, 1)[0]);
        continue;
      }
    } else if (haveWb && !haveOzon) {
      const ozonAltIdx = remaining.findIndex(
        (cand) => cand.offer.marketplace === 'ozon' && best.score - cand.score <= 16,
      );
      if (ozonAltIdx > 0) {
        selected.push(remaining.splice(ozonAltIdx, 1)[0]);
        continue;
      }
    }

    selected.push(remaining.shift()!);
  }

  const recommendations: RecommendedGiftItem[] = selected.map(({ offer, reasonParts }) => ({
    id: offer.id,
    title: offer.title,
    marketplace: offer.marketplace,
    priceRub: offer.priceRub,
    rating: offer.rating,
    reviewsCount: offer.reviewsCount,
    deliveryDaysMax: offer.deliveryDaysMax,
    deliveryLabel: offer.deliveryLabel,
    affiliateUrl: offer.affiliateUrl,
    matchReason: reasonParts.join(' · '),
    legalText: offer.legalText || undefined,
    imageUrl: offer.imageUrl || undefined,
  }));

  if (recommendations.length < limit) {
    const fallbacks = buildSearchFallbackItems(
      recipient,
      options?.affiliateSettings,
      recommendations.length,
    );
    recommendations.push(...fallbacks.slice(0, limit - recommendations.length));
  }

  const hasExactMatch = selected.some((s) => s.relevanceHits > 0);

  return {
    recommendations,
    rawExclusions,
    forbiddenStems,
    isSurpriseMode: surprise,
    hasExactMatch,
    excludedCount,
  };
}

export function matchGiftOffersForRecipient(
  recipient: RecipientProfileInput,
  allOffers: AffiliateOffer[],
  options?: {
    limit?: number;
    affiliateSettings?: AffiliateSettings;
  },
): RecommendedGiftItem[] {
  return matchGiftOffersWithDiagnostics(recipient, allOffers, options).recommendations;
}

export function analyzeCatalogCoverage(
  participants: Participant[],
  allOffers: AffiliateOffer[],
  affiliateSettings?: AffiliateSettings,
): CatalogCoverageReport {
  const activeMain = participants.filter((p) => !p.isReserveSanta && !p.isExcluded);
  const activeOffers = allOffers.filter((o) => o.isActive && Boolean(o.affiliateUrl?.trim()));
  const hasUniversalOffers = activeOffers.some(
    (o) => o.isUniversal || /сюрприз|универсал/i.test(`${o.title} ${o.keywords}`),
  );

  let coveredSpecificCount = 0;
  let surpriseCount = 0;
  const uncoveredItems: UncoveredWishItem[] = [];

  for (const p of activeMain) {
    const diag = matchGiftOffersWithDiagnostics(
      { interests: p.interests, wishes: p.wishes },
      activeOffers,
      { limit: 3, affiliateSettings },
    );

    if (diag.isSurpriseMode) {
      surpriseCount += 1;
      continue;
    }

    if (diag.hasExactMatch) {
      coveredSpecificCount += 1;
      continue;
    }

    const tokens = tokenizeRu(`${p.wishes} ${p.interests}`).filter(
      (t) => !diag.forbiddenStems.some((fs) => t.includes(fs)),
    );
    const suggestedTags = Array.from(new Set(tokens)).slice(0, 6);
    const searchQuery =
      suggestedTags.length > 0 ? suggestedTags.slice(0, 3).join(' ') : 'новогодний подарок';

    uncoveredItems.push({
      participantId: p.id,
      nick: p.nick,
      interests: p.interests,
      wishes: p.wishes,
      rawExclusions: diag.rawExclusions,
      suggestedTags,
      searchQuery,
      ozonSearchUrl: `https://www.ozon.ru/search/?text=${encodeURIComponent(searchQuery)}&from_global=true&price=750-1050&rating=4.7`,
      wbSearchUrl: `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodeURIComponent(searchQuery)}&priceU=75000;105000&sort=popular`,
    });
  }

  return {
    totalActiveMain: activeMain.length,
    coveredSpecificCount,
    surpriseCount,
    uncoveredCount: uncoveredItems.length,
    hasUniversalOffers,
    uncoveredItems,
  };
}

export function formatRecommendationsForBot(
  recommendations: RecommendedGiftItem[],
  disclosureNote?: string,
): string {
  if (!recommendations || recommendations.length === 0) return '';

  const lines = recommendations.map((item, idx) => {
    const mpName = item.marketplace === 'wb' ? 'WB' : 'Ozon';
    const reviewsStr =
      item.reviewsCount > 0 ? `, ${item.reviewsCount.toLocaleString('ru-RU')} отз.` : '';
    const statsLine = item.isSearchFallback
      ? `${mpName} · ${item.deliveryLabel}`
      : `${mpName} · ${item.priceRub} ₽ · ★${item.rating.toFixed(1)}${reviewsStr} · ${item.deliveryLabel}`;

    const legalLine = item.legalText?.trim() ? `\n   (${item.legalText.trim()})` : '';
    return (
      `${idx + 1}) ${item.title}\n` +
      `   ${statsLine} (${item.matchReason})\n` +
      `   👉 ${item.affiliateUrl}${legalLine}`
    );
  });

  const footer = disclosureNote?.trim()
    ? `\n(${disclosureNote.trim()})`
    : '\n(Реклама · Партнёрская подборка организатора)';

  return (
    `\n🎁 Идеи подарка под анкету (проверенные отзывы и быстрая доставка):\n` +
    lines.join('\n') +
    footer +
    '\n'
  );
}

export interface ParsedQuickOffer {
  title: string;
  marketplace: 'ozon' | 'wb';
  priceRub: number;
  rating: number;
  reviewsCount: number;
  deliveryDaysMax: number;
  deliveryLabel: string;
  keywords: string;
  allergenTags: string;
  affiliateUrl: string;
  isUniversal: boolean;
}

const TRANSLIT_MAP: Array<[string, string]> = [
  ['shch', 'щ'],
  ['sch', 'щ'],
  ['zh', 'ж'],
  ['kh', 'х'],
  ['ts', 'ц'],
  ['ch', 'ч'],
  ['sh', 'ш'],
  ['yu', 'ю'],
  ['ya', 'я'],
  ['yo', 'е'],
  ['a', 'а'],
  ['b', 'б'],
  ['v', 'в'],
  ['g', 'г'],
  ['d', 'д'],
  ['e', 'е'],
  ['z', 'з'],
  ['i', 'и'],
  ['y', 'й'],
  ['k', 'к'],
  ['l', 'л'],
  ['m', 'м'],
  ['n', 'н'],
  ['o', 'о'],
  ['p', 'п'],
  ['r', 'р'],
  ['s', 'с'],
  ['t', 'т'],
  ['u', 'у'],
  ['f', 'ф'],
  ['h', 'х'],
];

function extractTitleFromUrlSlug(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const m = parsed.pathname.match(/\/product\/([a-z0-9-]+?)(?:-\d+)?\/?$/i);
    if (!m || !m[1]) return '';
    let slug = m[1].toLowerCase().replace(/-/g, ' ');
    for (const [lat, cyr] of TRANSLIT_MAP) {
      slug = slug.split(lat).join(cyr);
    }
    const clean = slug.trim();
    return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : '';
  } catch {
    return '';
  }
}

export function parseQuickOfferText(rawText: string): {
  items: ParsedQuickOffer[];
  errors: string[];
} {
  const rawLines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const chunks: string[] = [];
  let pendingText = '';

  for (const line of rawLines) {
    if (/https?:\/\/\S+/i.test(line)) {
      chunks.push(pendingText ? `${pendingText} ${line}` : line);
      pendingText = '';
    } else {
      pendingText = pendingText ? `${pendingText} ${line}` : line;
    }
  }

  if (pendingText && chunks.length === 0) {
    return {
      items: [],
      errors: ['Не найдено ни одной ссылки https://... — вставьте рядом с названием вашу реф-ссылку.'],
    };
  }

  const items: ParsedQuickOffer[] = [];
  const errors: string[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const urlMatch = chunk.match(/https?:\/\/[^\s"'<>]+/i);
    if (!urlMatch) continue;
    const affiliateUrl = urlMatch[0].replace(/[),.;]+$/, '');

    // Remove common share-text boilerplate and URL
    let textPart = chunk
      .replace(urlMatch[0], ' ')
      .replace(/посмотри,?\s*какой\s+товар\s+на\s+(ozon|wildberries|вб|озон):?/gi, ' ')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Extract price like "890 ₽", "890 руб", "890р"
    let priceRub = 900;
    const priceMatch = textPart.match(/(\d{3,5})\s*(?:₽|руб\.?|р(?:\b|(?=\s|$)))/i);
    if (priceMatch) {
      const parsedPrice = Number(priceMatch[1]);
      if (parsedPrice >= 100 && parsedPrice <= 20000) {
        priceRub = parsedPrice;
      }
      textPart = textPart.replace(priceMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }

    // Extract rating like "★ 4.9" or "4.8"
    let rating = 4.8;
    const ratingMatch = textPart.match(/(?:★|⭐|рейтинг\s*)([45][.,]\d)/i);
    if (ratingMatch) {
      rating = Number(ratingMatch[1].replace(',', '.')) || 4.8;
      textPart = textPart.replace(ratingMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }

    const lowerChunk = chunk.toLowerCase();
    const marketplace: 'ozon' | 'wb' =
      /wildberries|wb\.ru|wibes|(^|\s)(wb|вб)(\s|$)/i.test(lowerChunk) ? 'wb' : 'ozon';

    // Remove standalone marketplace marker words from title
    let title = textPart
      .replace(/\b(ozon|wildberries|wb|озон|вб)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (title.length < 3) {
      title = extractTitleFromUrlSlug(affiliateUrl);
    }

    if (title.length < 3) {
      errors.push(
        `Ссылка ${i + 1} (${affiliateUrl.slice(0, 40)}...): допишите перед ссылкой 2–3 слова названия товара (например: «Набор чая 890 ₽ ${affiliateUrl}»).`,
      );
      continue;
    }

    const meta = analyzeProductTextMetadata(title);

    items.push({
      title: title.slice(0, 140),
      marketplace,
      priceRub,
      rating,
      reviewsCount: 500,
      deliveryDaysMax: 4,
      deliveryLabel: '2–4 дня по РФ',
      keywords: meta.keywords,
      allergenTags: meta.allergenTags,
      affiliateUrl,
      isUniversal: meta.isUniversal,
    });
  }

  return { items, errors };
}

export function analyzeProductTextMetadata(
  title: string,
  extraText = '',
): {
  keywords: string;
  allergenTags: string;
  isUniversal: boolean;
} {
  const combinedText = `${title} ${extraText}`.trim();
  const normCombined = normalizeRu(combinedText);
  const tokens = tokenizeRu(combinedText);
  const tagSet = new Set<string>(tokens);

  for (const cluster of TOPIC_CLUSTERS) {
    if (cluster.stems.some((st) => normCombined.includes(st))) {
      for (const lblWord of cluster.label.split(/\s+/)) {
        if (lblWord.length >= 3) tagSet.add(lblWord);
      }
      tagSet.add(cluster.stems[0]);
    }
  }

  const normTitle = normalizeRu(title);
  const isUniversal =
    /ча[йяюе]|кофе|плед|свеч|круж|термос|носк|сюрприз|универсал|полотенц|соль/.test(normTitle);
  if (isUniversal) {
    tagSet.add('сюрприз');
  }

  const sanitizedForAllergens = normTitle.replace(/без\s+[a-zа-я0-9-]+/g, ' ');
  const allergenList: string[] = [];
  if (/шоколад|какао|трюфел/.test(sanitizedForAllergens)) allergenList.push('шоколад');
  if (/орех|арахис|фундук|миндал|кешью|фисташ/.test(sanitizedForAllergens)) {
    allergenList.push('орехи');
  }
  if (/(?:^|\s)мед(?:ом|а|у|ов)?(?:\s|$)|крем-мед/.test(sanitizedForAllergens)) {
    allergenList.push('мёд');
  }
  if (/цитрус|апельсин|мандарин|лимон/.test(sanitizedForAllergens)) {
    allergenList.push('цитрус');
  }
  if (/куриц|курин/.test(sanitizedForAllergens)) allergenList.push('курица');

  return {
    keywords: Array.from(tagSet).slice(0, 12).join(', '),
    allergenTags: allergenList.join(', '),
    isUniversal,
  };
}
