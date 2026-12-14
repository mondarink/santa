import type {
  AffiliateOffer,
  AffiliateSettings,
  MarketplaceType,
  OfferMetaSource,
  Participant,
  RecommendedGiftItem,
} from '../src/types.ts';
import { parseDeliveryHint } from './productMeta.ts';

export interface RecipientProfileInput {
  id?: string;
  nick?: string;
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

export interface ParticipantGiftPreview {
  participantId: string;
  nick: string;
  interests: string;
  wishes: string;
  isSurpriseMode: boolean;
  hasExactMatch: boolean;
  recommendations: RecommendedGiftItem[];
}

export interface CatalogCoverageReport {
  totalActiveMain: number;
  coveredSpecificCount: number;
  surpriseCount: number;
  uncoveredCount: number;
  hasUniversalOffers: boolean;
  uncoveredItems: UncoveredWishItem[];
  participantPreviews: ParticipantGiftPreview[];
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
  'дома',
  'люблю',
  'есть',
  'нужно',
  'хочется',
  'нравится',
  'порадует',
  'сюрприз',
  'сюрпризу',
  'сюрприза',
  'усмотрение',
  'угодно',
  'вкус',
  'предпочтений',
  'предпочтения',
  'удиви',
  'удивите',
  'тест',
  'крутой',
  'крутая',
  'крутое',
  'крутые',
  'крутую',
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
  { id: 'tea', label: 'чай', stems: ['чай', 'чаи', 'чая', 'чаю', 'чаем', 'чаев', 'чайный', 'чайн', 'улун', 'пуэр', 'матэ', 'матча', 'бергамот', 'иван-чай', 'травян'] },
  { id: 'coffee', label: 'кофе', stems: ['кофе', 'кофей', 'зернов', 'дрип', 'эспрессо', 'турк', 'капучин', 'арабик', 'молот'] },
  { id: 'cozy', label: 'уют и тепло', stems: ['плед', 'носк', 'вареж', 'тапоч', 'уютн', 'тепл', 'вяза', 'шарф'] },
  { id: 'candles', label: 'свечи и релакс', stems: ['свеч', 'аромасвеч', 'диффузор', 'аромадиффузор', 'бомбочк', 'эфирн', 'аромат', 'скраб', 'спа', 'ванн', 'соль для ванн'] },
  { id: 'cosmetics', label: 'уход и косметика', stems: ['крем для рук', 'крем для тела', 'крем', 'гель для душа', 'средство для душа', 'маска для лица', 'маска для шеи', 'маска косметич', 'косметик', 'уход за кож', 'увлажн', 'лифтинг', 'корея', 'synergetic'] },
  { id: 'drinkware', label: 'кружки и посуда', stems: ['круж', 'чашк', 'чайная пара', 'термос', 'термокруж', 'стакан', 'чайник', 'френч-пресс', 'фарфор', 'блюд', 'сервировоч'] },
  { id: 'books', label: 'книги и блокноты', stems: ['книг', 'читат', 'чтен', 'литератур', 'классик', 'достоевск', 'детектив', 'роман', 'заклад', 'блокнот', 'ежеднев'] },
  { id: 'crafts', label: 'творчество и хобби', stems: ['рукодел', 'бисер', 'плетен', 'аппликац', 'эпоксид', 'resin', 'творчеств', 'скетч', 'акварел', 'линер', 'рисован', 'поделк'] },
  { id: 'stickers', label: 'стикеры и сувениры', stems: ['наклейк', 'стикер', 'мем', 'прикол', 'статуэт', 'фигурк', 'сова', 'совы', 'сову', 'совой', 'филин', 'сувенир'] },
  { id: 'auto', label: 'авто', stems: ['автомобил', 'автоаксесс', 'автощет', 'автоскреб', 'для авто', 'в авто', 'в салон', 'в машину', 'салон автомобил', 'скребок', 'ароматизатор автомобил', 'замша для авто', 'зеркал', 'машин'] },
  { id: 'pets', label: 'питомцы', stems: ['кошк', 'котик', 'кошач', 'собак', 'собач', 'питом', 'животн', 'для кота', 'миска'] },
  { id: 'kids', label: 'детям и игрушки', stems: ['детск', 'детей', 'малыш', 'ребен', 'девочк', 'мальчик', 'игруш', 'сортер', 'монтессори', 'прорезывател', 'грызунок', 'робот', 'трансформер', 'кубик', 'развивающ', 'аппликац'] },
  { id: 'kitchen', label: 'кухня и специи', stems: ['кухн', 'кухон', 'выпеч', 'формоч', 'специ', 'приправ', 'пряност', 'глинтвейн', 'полотенц', 'мельниц', 'посуд', 'прихват', 'засол'] },
  { id: 'sweets', label: 'сладости и ПП', stems: ['какао', 'шоколад', 'зефир', 'пряник', 'марципан', 'пастил', 'конфет', 'сладост', 'крем-мед', 'печень', 'брауни', 'батончик', 'протеин', 'без сахар'] },
  { id: 'games', label: 'игры и хобби', stems: ['настол', 'головолом', 'пазл', 'шахмат', 'нарды', 'лото', 'мафия'] },
  { id: 'sport', label: 'спорт и прогулки', stems: ['бегов', 'бафф', 'спорт', 'фитнес', 'протеин', 'вело', 'мультитул', 'туризм', 'поход', 'перчат'] },
  { id: 'decor', label: 'декор и интерьер', stems: ['растен', 'кашпо', 'керамик', 'елочн', 'гирлянд', 'декор', 'подсвеч', 'фонарь', 'под елк', 'украшен'] },
];

export function isNewYearThemedOffer(offer: Pick<AffiliateOffer, 'title' | 'keywords'>): boolean {
  const norm = normalizeRu(offer.title);
  if (/щетк.*авто|подвеск.*полиц|прорезыват|для мальчика|для девочки/.test(norm)) {
    return false;
  }
  return /новогодн|нов(?:ый|ого|ому)\s+год|елочн|под\s+елк|санта\s+клаус|дед\s+мороз|символ\s+года|рождеств/.test(
    norm,
  );
}

export function describeGiftOfferForSanta(
  offer: Pick<AffiliateOffer, 'title' | 'priceRub'>,
): { hook: string; description: string } {
  const t = normalizeRu(offer.title);

  if (/дрип/.test(t)) {
    return {
      hook: 'Кофе за минуту',
      description: 'Удобные дрип-пакеты: ароматный свежезаваренный фильтр-кофе прямо в кружке.',
    };
  }
  if (/кофе|bushido|бушидо|mehmet|арабик|мокко/.test(t) && !/специ|пряност/.test(t)) {
    return {
      hook: 'Ароматный кофе',
      description: /зерн/.test(t)
        ? 'Насыщенный зерновой кофе с мягким вкусом для бодрого утра и уютных вечеров.'
        : 'Натуральный молотый кофе с ярким ароматом для турки, френч-пресса или чашки.',
    };
  }
  if (/матча/.test(t)) {
    return {
      hook: 'Необычный чай',
      description: 'Яркий порошковый чай с мягким сливочным послевкусием для тёплой паузы.',
    };
  }
  if (/чай|улун|бергамот/.test(t) && !/чайная пара|специ|пряност/.test(t)) {
    return {
      hook: 'Уютное чаепитие',
      description: 'Ароматный чай с богатым вкусом — приятно заварить холодным зимним вечером.',
    };
  }
  if (/чайная пара|блюд.*закус|блюдо сервировоч|фарфор/.test(t)) {
    return {
      hook: 'Красивая посуда',
      description: 'Аккуратный фарфор, который украсит стол и сделает каждое чаепитие уютнее.',
    };
  }
  if (/щетк.*авто|скребк/.test(t)) {
    return {
      hook: 'Зимний автопомощник',
      description: 'Удобная автощётка со скребком — быстро очистит стёкла и кузов от снега и льда.',
    };
  }
  if (/ароматизатор.*авто|замш.*авто|чистк.*салон|подвеск.*зеркал/.test(t)) {
    return {
      hook: 'Свежесть в авто',
      description: 'Практичный аксессуар для ухода за салоном и комфорта в каждой поездке.',
    };
  }
  if (/достоевск|преступлен.*наказан|игрок/.test(t)) {
    return {
      hook: 'Классика в подарок',
      description: 'Вечная русская классика в красивом издании для спокойных вечеров с книгой.',
    };
  }
  if (/маск.*лиц|маск.*ше|маска косметич|гидрогел/.test(t)) {
    return {
      hook: 'Домашнее бьюти-спа',
      description: 'Увлажняющий уход для лица и свежести кожи — приятный вечер заботы о себе.',
    };
  }
  if (/гель для душа|средство для душа|крем для рук/.test(t)) {
    return {
      hook: 'Нежный уход',
      description: 'Парфюмированный уход за кожей с приятным ароматом и мягкой текстурой.',
    };
  }
  if (/соль для ванн/.test(t)) {
    return {
      hook: 'Тёплое расслабление',
      description: 'Ароматная соль для тёплой ванны — помогает отдохнуть и снять усталость зимой.',
    };
  }
  if (/диффузор|эфирн.*масел/.test(t)) {
    return {
      hook: 'Уютный аромат дома',
      description: 'Наполнит комнату мягким, ненавязчивым ароматом и создаст тёплую атмосферу.',
    };
  }
  if (/свеч/.test(t)) {
    return {
      hook: 'Новогодний свет',
      description: 'Красивые свечи для уютного вечернего освещения и праздничного настроения.',
    };
  }
  if (/плед/.test(t)) {
    return {
      hook: 'Тепло и уют',
      description: 'Мягкий флисовый плед — приятно укутаться зимним вечером с горячим напитком.',
    };
  }
  if (/носк/.test(t)) {
    return {
      hook: 'Зимний уют',
      description: 'Практичный набор мягких тёплых носков — всегда нужный и душевный подарок.',
    };
  }
  if (/специ|приправ|пряност|соли с приправ/.test(t)) {
    return {
      hook: 'Вкусные пряности',
      description: 'Ароматный набор специй для любимых домашних блюд, выпечки и кофе.',
    };
  }
  if (/протеин|брауни|zero\/зеро/.test(t)) {
    return {
      hook: 'Сладкое с пользой',
      description: 'Вкусный ПП-перекус без лишнего сахара — порадует любителей сладостей.',
    };
  }
  if (/бисер|resin|эпоксид|аппликац/.test(t)) {
    return {
      hook: 'Набор для творчества',
      description: 'Увлекательное занятие для вдохновения и создания красивых вещей своими руками.',
    };
  }
  if (/прорезыват|кубик.*ванн|сортер|монтессори|робот|трансформер/.test(t)) {
    return {
      hook: 'Радость ребёнку',
      description: 'Яркая и полезная игрушка, которая точно подарит ребёнку море эмоций.',
    };
  }
  if (/миск.*животн/.test(t)) {
    return {
      hook: 'Для любимого питомца',
      description: 'Аккуратная и практичная керамическая миска — порадует и питомца, и хозяина.',
    };
  }
  if (/стикер|наклейк|статуэт|сова|филин/.test(t)) {
    return {
      hook: 'Оригинальный сувенир',
      description: 'Необычный акцент для настроения, рабочего стола или любимых вещей.',
    };
  }
  if (/елочн|фонарь.*санта|под елк/.test(t)) {
    return {
      hook: 'Атмосфера праздника',
      description: 'Красивое новогоднее украшение для ёлки и по-настоящему сказочного уюта.',
    };
  }
  return {
    hook: 'Отличный выбор',
    description: 'Удачный подарок с хорошими отзывами и быстрой доставкой по РФ.',
  };
}

export function normalizeRu(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').trim();
}

const NON_GIFT_TITLE_BLOCKLIST_RE =
  /грунт-эмаль|эмаль\s+пф|(?<![а-яa-z0-9])эмаль(?![а-яa-z0-9])|акриловая\s+краска|термостойк.*краск|латексн.*краск|водн(?:ая|о-?дисперсионн).*краск|краск[аи]\s+(?:[а-яa-z0-9-]+\s+){0,6}(?:по|для)\s+(?:стен|обо|металл|дерев|труб|потолк|фасад|пола|радиатор|батаре|бетон|шифер|кровл|крыш|наруж|внутрен|ржавчин)|для\s+труб[,\s]+батаре|радиатор(?:ов|а)?\s+отоплен|лакокрасоч|шпаклев|герметик|саморез|дюбель|анкер|шуруп|(?<![а-яa-z0-9])болт(?![а-яa-z0-9])|(?<![а-яa-z0-9])гайк[аи](?![а-яa-z0-9])|сверло|клей\s+монтаж|жидкие\s+гвозди|растворител|уайт-спирит|затирк|штукатур|пена\s+монтаж|морилк|антисептик\s+для\s+древ|свеча\s+зажиган|свечи\s+зажиган|тормозн|маслян.*фильтр|салонный\s+фильтр|воздушный\s+фильтр|топливн.*фильтр|антифриз|тосол|незамерз|стеклоомыват|масло\s+мотор|трансмиссион|подгузник|прокладк|тампон|18\+|лубрикант|презерватив|клизма|от\s+таракан|от\s+грызун|от\s+клещ|гербицид|инсектицид|удобрен|корм\s+для\s+сельскохоз|комбикорм|шприц|катетер|туалетн.*бумаг|бумажные\s+полотенц|стиральн.*порошок|порошок\s+стиральн|гель\s+для\s+стирк|капсул.*для\s+стирк|кондиционер\s+для\s+бел|средство\s+для\s+(?:унитаз|посуд|труб|чистк|мытья\s+пола)|таблетк.*для\s+посудомоеч|освежител.*воздух|жидкое\s+мыло\s+[345]\s*л|отбеливат|пятновыводител|мусорн.*пакет|пакет.*для\s+мусор|(?<![а-яa-z0-9])магни(?:й|я|ем)(?![а-яa-z0-9])|цитрат\s+магния|глицинат\s+магния|малат\s+магния|(?<![а-яa-z0-9])цинк(?![а-яa-z0-9])|(?<![а-яa-z0-9])железо\s+хелат|(?<![а-яa-z0-9])селен(?![а-яa-z0-9])|(?<![а-яa-z0-9])йод(?![а-яa-z0-9])|(?<![а-яa-z0-9])кальций(?![а-яa-z0-9])|витамин|мультивитамин|омега-?3|рыбий\s+жир|коллаген\s+(?:в\s+капсул|порошок|морской|говяж)|пробиотик|пребиотик|мелатонин|глюкозамин|хондроитин|l-карнитин|креатин|протеин|аминокислот|ашваганд|спирулин|хлорелл|шипуч.*таблет|(?<![а-яa-z0-9])таблет(?:ка|ки|ок)(?![а-яa-z0-9])|(?<![а-яa-z0-9])капсул[аы]?(?![а-яa-z0-9])|биодобавк|(?<![а-яa-z0-9])бад(?![а-яa-z0-9])|сироп\s+от|мазь\s+(?:от|для)|суппозитори/i;

const NON_GIFT_CATEGORY_BLOCKLIST_RE =
  /строитель|отделочн|ремонт|лакокрас|краск|сантехник|крепеж|инструмент|автозапчаст|автохим|моторные\s+масла|шины\s+и\s+диски|спецодежд|товары\s+для\s+взросл|интим|лекарств|медицин|аптек|витамин|бад|ветеринар|сельскохоз|ритуальн|бытовая\s+химия|уборка\s+и\s+стирка/i;

export function isGiftAppropriateTitleAndCategory(title: string, categoryTitle?: string): boolean {
  const normTitle = normalizeRu(title);
  if (NON_GIFT_TITLE_BLOCKLIST_RE.test(normTitle)) {
    return false;
  }
  if (categoryTitle && NON_GIFT_CATEGORY_BLOCKLIST_RE.test(normalizeRu(categoryTitle))) {
    return false;
  }
  return true;
}

const GIFT_FRIENDLY_CATEGORY_TITLE_RE =
  /кофе|чай|сладост|кондитер|шоколад|продукт|бакале|посуд|кухн|текстил|плед|интерьер|декор|свеч|книг|канцеляр|настольн|хобби|творч|сувенир|подар|автоаксесс|косметик|уход\s+за|ванн|парфюм|арома|зоотовар|животн|аксессуар/i;

export function isGiftFriendlyCategoryTitle(categoryTitle: string): boolean {
  const norm = normalizeRu(categoryTitle);
  if (!norm || NON_GIFT_CATEGORY_BLOCKLIST_RE.test(norm)) return false;
  return GIFT_FRIENDLY_CATEGORY_TITLE_RE.test(norm);
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textHasStem(normalizedText: string, stem: string): boolean {
  if (!stem || stem.length < 2) return false;
  if (stem.includes(' ')) {
    return normalizedText.includes(stem);
  }
  const re = new RegExp(`(?<![а-яa-z0-9])${escapeRegExp(stem)}`, 'i');
  return re.test(normalizedText);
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
    /(?:аллерги[яюи]\s+(?:на\s+)?|нельзя\s+|не\s+ем\s+|не\s+пью\s+|не\s+люблю\s+|не\s+хоч[уе]\w*\s+|не\s+надо\s+|не\s+нужн[оаы]\s+|не\s+дари(?:те)?\s+|только\s+не\s+|исключи(?:ть|те)?\s+|кроме\s+)([a-zа-я0-9-]+(?:\s*(?:,|и|или)?\s*[a-zа-я0-9-]+){0,4})/g,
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
    if (stem.length >= 3 && textHasStem(allergenText, stem)) {
      return true;
    }
  }

  // Strip "без <word>" from title/keywords so "пастила без сахара" isn't flagged for "сахар"
  const sanitizedProductText = normalizeRu(`${offer.title} ${offer.keywords}`).replace(
    /без\s+[a-zа-я0-9-]+/g,
    ' ',
  );

  for (const stem of forbiddenStems) {
    if (stem.length >= 3 && textHasStem(sanitizedProductText, stem)) {
      return true;
    }
  }

  return false;
}

const SURPRISE_GENERIC_TOKENS = new Set([
  'разное',
  'мелочи',
  'мелочь',
  'уют',
  'дом',
  'тепло',
  'атмосфера',
  'настроение',
  'все',
  'ничего',
  'нет',
]);

function stripExclusionsAndSurpriseBoilerplate(text: string): string {
  return normalizeRu(text)
    .replace(
      /(?:^|[\s,(.;])(?:без|кроме|нельзя|не\s+ем|не\s+пью|не\s+люблю|не\s+хоч[уе]\w*|не\s+надо|не\s+нужн[оаы]|не\s+дари(?:те)?|только\s+не|исключи(?:ть|те)?|аллерги[яюи]\s+(?:на\s+)?)[a-zа-я0-9-]+(?:\s+(?:и|или|[a-zа-я0-9-]+)){0,3}/gi,
      ' ',
    )
    .replace(/любой\s+приятный\s+новогодний\s+сюрприз(?:\s*\(тест\))?/gi, ' ')
    .replace(
      /новогодний\s+сюрприз|на\s+усмотрение(?:\s+санты)?|что\s+угодно|на\s+(?:твой|ваш)\s+вкус|без\s+предпочтений|удиви(?:те)?|приятные\s+мелочи|сюрприз/gi,
      ' ',
    );
}

function isSurpriseIntent(interests: string, wishes: string): boolean {
  const combined = normalizeRu(`${interests} ${wishes}`);
  const hasSurprisePhrase =
    /сюрприз|на усмотрение|что угодно|на твой вкус|на ваш вкус|без предпочтений|удиви/.test(
      combined,
    );

  const concreteTokens = tokenizeRu(
    stripExclusionsAndSurpriseBoilerplate(`${interests} ${wishes}`),
  ).filter((t) => !SURPRISE_GENERIC_TOKENS.has(t));

  if (concreteTokens.length > 0) {
    return false;
  }

  if (hasSurprisePhrase) {
    return true;
  }

  return tokenizeRu(combined).filter((t) => !SURPRISE_GENERIC_TOKENS.has(t)).length <= 1;
}

function buildSearchQueryForRecipient(recipient: RecipientProfileInput, surprise: boolean): string {
  if (surprise) {
    return 'новогодний подарочный набор';
  }
  const wishTokens = tokenizeRu(recipient.wishes);
  const tokens = wishTokens.length > 0 ? wishTokens : tokenizeRu(`${recipient.wishes} ${recipient.interests}`);
  return tokens.length > 0 ? tokens.slice(0, 4).join(' ') : 'новогодний подарочный набор';
}

function buildSearchFallbackItems(
  recipient: RecipientProfileInput,
  settings?: AffiliateSettings,
  existingCount = 0,
  options?: { surprise?: boolean; preferMarketplace?: MarketplaceType },
): RecommendedGiftItem[] {
  if (!settings?.enabled) return [];
  const ozonTpl = settings.ozonSearchDeeplinkTemplate?.trim() || '';
  const wbTpl = settings.wbSearchDeeplinkTemplate?.trim() || '';
  if (!ozonTpl && !wbTpl) return [];

  const queryWords = buildSearchQueryForRecipient(recipient, Boolean(options?.surprise));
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

  const buildWbItem = (): RecommendedGiftItem => {
    const rawWb = `https://www.wildberries.ru/catalog/0/search.aspx?search=${encodeURIComponent(queryWords)}&priceU=75000;105000&sort=popular`;
    return {
      id: 'fallback-wb-search',
      title: options?.surprise
        ? 'Популярные новогодние подарки на WB (800–1000 ₽)'
        : `Подборка на WB: «${queryWords}»`,
      marketplace: 'wb',
      priceRub: 900,
      rating: 4.8,
      reviewsCount: 0,
      deliveryDaysMax: 4,
      deliveryLabel: 'быстрая доставка по РФ',
      affiliateUrl: applyTemplate(wbTpl, rawWb, queryWords),
      matchReason: options?.surprise ? 'Популярное для сюрприза' : `Поиск по запросу «${queryWords}»`,
      isSearchFallback: true,
    };
  };

  const buildOzonItem = (): RecommendedGiftItem => {
    const rawOzon = `https://www.ozon.ru/search/?text=${encodeURIComponent(queryWords)}&from_global=true&price=750-1050&rating=4.7`;
    return {
      id: 'fallback-ozon-search',
      title: options?.surprise
        ? 'Популярные новогодние подарки на Ozon (800–1000 ₽)'
        : `Подборка на Ozon: «${queryWords}»`,
      marketplace: 'ozon',
      priceRub: 900,
      rating: 4.8,
      reviewsCount: 0,
      deliveryDaysMax: 4,
      deliveryLabel: 'быстрая доставка по РФ',
      affiliateUrl: applyTemplate(ozonTpl, rawOzon, queryWords),
      matchReason: options?.surprise ? 'Популярное для сюрприза' : `Поиск по запросу «${queryWords}»`,
      isSearchFallback: true,
    };
  };

  const order: MarketplaceType[] =
    options?.preferMarketplace === 'ozon' ? ['ozon', 'wb'] : ['wb', 'ozon'];

  for (const mp of order) {
    if (existingCount + results.length >= 3) break;
    if (mp === 'wb' && wbTpl) {
      results.push(buildWbItem());
    } else if (mp === 'ozon' && ozonTpl) {
      results.push(buildOzonItem());
    }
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
  const activeOffers = allOffers.filter(
    (o) => o.isActive && Boolean(o.affiliateUrl?.trim()),
  );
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

  // Detect active semantic clusters in wishes vs interests separately (excluding negative clauses & surprise boilerplate)
  const wishNormalized = stripExclusionsAndSurpriseBoilerplate(recipient.wishes);
  const interestNormalized = stripExclusionsAndSurpriseBoilerplate(recipient.interests);
  const wishClusterIds = new Set<string>();
  const interestClusterIds = new Set<string>();
  for (const cluster of TOPIC_CLUSTERS) {
    if (cluster.stems.some((st) => textHasStem(wishNormalized, st))) {
      wishClusterIds.add(cluster.id);
    }
    if (cluster.stems.some((st) => textHasStem(interestNormalized, st))) {
      interestClusterIds.add(cluster.id);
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
    wishHits: number;
    relevanceHits: number;
    inGiftCluster: boolean;
    reasonParts: string[];
  }

  const scored: ScoredOffer[] = safeOffers.map((offer) => {
    const offerText = normalizeRu(`${offer.title} ${offer.keywords}`);
    const offerWords = tokenizeRu(offerText);
    const offerStems = offerWords.map((w) => getStem(w));

    let score = 0;
    let wishHits = 0;
    let relevanceHits = 0;
    const matchedLabels: string[] = [];

    // 1. Direct token / stem matches (strict word-start match to prevent substring false positives)
    const wishMatched = new Set<string>();
    for (const token of wishTokens) {
      const stem = getStem(token);
      if (stem.length < 3) continue;
      // Avoid matching generic "авто" against "автоматический" / "авторский"
      const directWordMatch =
        stem === 'авто'
          ? offerWords.some((w) => w === 'авто' || w.startsWith('автомобил') || w.startsWith('автоаксесс') || w.startsWith('автощет') || w.startsWith('автоскреб'))
          : textHasStem(offerText, stem) || offerStems.some((os) => os === stem || (os.length >= 4 && stem.length >= 4 && (os.startsWith(stem) || stem.startsWith(os))));
      if (directWordMatch && !wishMatched.has(stem)) {
        wishMatched.add(stem);
        score += 48;
        wishHits += 2;
        relevanceHits += 2;
        matchedLabels.push(token);
      }
    }

    const interestMatched = new Set<string>();
    for (const token of interestTokens) {
      const stem = getStem(token);
      if (stem.length < 3 || wishMatched.has(stem)) continue;
      const directWordMatch =
        stem === 'авто'
          ? offerWords.some((w) => w === 'авто' || w.startsWith('автомобил') || w.startsWith('автоаксесс') || w.startsWith('автощет') || w.startsWith('автоскреб'))
          : textHasStem(offerText, stem) || offerStems.some((os) => os === stem || (os.length >= 4 && stem.length >= 4 && (os.startsWith(stem) || stem.startsWith(os))));
      if (directWordMatch && !interestMatched.has(stem)) {
        interestMatched.add(stem);
        score += 20;
        relevanceHits += 1;
        matchedLabels.push(token);
      }
    }

    // 2. Semantic topic cluster matches
    const isTreeOrnament = /под\s+елк|елочн/.test(offerText);
    for (const cluster of TOPIC_CLUSTERS) {
      const inWishCluster = wishClusterIds.has(cluster.id);
      const inInterestCluster = interestClusterIds.has(cluster.id);
      if (!inWishCluster && !inInterestCluster) continue;
      if (cluster.id === 'kids' && isTreeOrnament) continue;
      if (cluster.stems.some((st) => textHasStem(offerText, st))) {
        score += inWishCluster ? 28 : 14;
        if (inWishCluster) wishHits += 1;
        relevanceHits += 1;
        if (matchedLabels.length < 2 && !matchedLabels.includes(cluster.label)) {
          matchedLabels.push(cluster.label);
        }
      }
    }

    // 3. New Year / Festive / Universal fit boost
    const inGiftCluster = TOPIC_CLUSTERS.some((c) => c.stems.some((st) => textHasStem(offerText, st)));
    const isNewYear = isNewYearThemedOffer(offer);
    if (isNewYear) {
      score += surprise || recipientStems.length === 0 ? 48 : 8;
    }
    if (offer.isUniversal || /сюрприз|универсал|подарочн.*набор/.test(offerText)) {
      score += surprise || recipientStems.length === 0 ? 28 : 4;
    }
    if (surprise && inGiftCluster) {
      score += 14;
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
    } else if (isNewYear) {
      reasonParts.push('Новогодний сюрприз');
    } else if (offer.isUniversal) {
      reasonParts.push('Универсальный сюрприз');
    } else {
      reasonParts.push('Популярный подарок 800–1000 ₽');
    }

    return {
      offer,
      score,
      wishHits,
      relevanceHits,
      inGiftCluster,
      reasonParts,
    };
  });

  const recipientSeedKey = `${recipient.id || ''}:${recipient.nick || ''}`;
  const tieHash = (offerId: string): number => {
    let h = 2166136261;
    const str = `${recipientSeedKey}|${offerId}`;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  };

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.offer.rating !== a.offer.rating) return b.offer.rating - a.offer.rating;
    if (b.offer.reviewsCount !== a.offer.reviewsCount) {
      return b.offer.reviewsCount - a.offer.reviewsCount;
    }
    if (recipientSeedKey !== ':') {
      return tieHash(a.offer.id) - tieHash(b.offer.id);
    }
    return 0;
  });

  const pickWithDiversity = (pool: ScoredOffer[], maxCount: number, existing: ScoredOffer[] = []): ScoredOffer[] => {
    const picked = [...existing];
    const remaining = [...pool];
    while (picked.length < maxCount && remaining.length > 0) {
      if (picked.length === 0) {
        picked.push(remaining.shift()!);
        continue;
      }
      const haveOzon = picked.some((s) => s.offer.marketplace === 'ozon');
      const haveWb = picked.some((s) => s.offer.marketplace === 'wb');
      const best = remaining[0];

      if (haveOzon && !haveWb) {
        const wbAltIdx = remaining.findIndex(
          (cand) => cand.offer.marketplace === 'wb' && best.score - cand.score <= 22,
        );
        if (wbAltIdx > 0) {
          picked.push(remaining.splice(wbAltIdx, 1)[0]);
          continue;
        }
      } else if (haveWb && !haveOzon) {
        const ozonAltIdx = remaining.findIndex(
          (cand) => cand.offer.marketplace === 'ozon' && best.score - cand.score <= 22,
        );
        if (ozonAltIdx > 0) {
          picked.push(remaining.splice(ozonAltIdx, 1)[0]);
          continue;
        }
      }
      picked.push(remaining.shift()!);
    }
    return picked;
  };

  const toRecItem = ({ offer, reasonParts }: ScoredOffer): RecommendedGiftItem => {
    const desc = describeGiftOfferForSanta(offer);
    return {
      id: offer.id,
      title: offer.title,
      marketplace: offer.marketplace,
      priceRub: offer.priceRub,
      priceSource: offer.priceSource,
      rating: offer.rating,
      reviewsCount: offer.reviewsCount,
      deliveryDaysMax: offer.deliveryDaysMax,
      deliveryLabel: offer.deliveryLabel,
      deliverySource: offer.deliverySource,
      affiliateUrl: offer.affiliateUrl,
      matchReason: reasonParts.join(' · '),
      shortDescription: desc.description,
      legalText: offer.legalText || undefined,
      imageUrl: offer.imageUrl || undefined,
    };
  };

  const hasSearchFallbacksConfigured = Boolean(
    options?.affiliateSettings?.enabled &&
      (options.affiliateSettings.wbSearchDeeplinkTemplate?.trim() ||
        options.affiliateSettings.ozonSearchDeeplinkTemplate?.trim()),
  );

  let selectedScored: ScoredOffer[] = [];
  let recommendations: RecommendedGiftItem[] = [];

  if (!surprise) {
    // Specific wish mode: prioritize wish hits, then interest/topic hits; if fewer than 2 items matched in organizer catalog, top up with New Year / universal festive gifts
    const wishMatchedPool = scored.filter((s) => s.wishHits > 0);
    const interestOnlyPool = scored.filter((s) => s.wishHits === 0 && s.relevanceHits > 0);
    const combinedSpecificPool = [...wishMatchedPool, ...interestOnlyPool];

    selectedScored = pickWithDiversity(combinedSpecificPool, limit);

    const minGuaranteedFromCatalog = Math.min(limit, selectedScored.length === 0 ? limit : 2);
    if (selectedScored.length < minGuaranteedFromCatalog && safeOffers.length > 0) {
      const pickedIds = new Set(selectedScored.map((s) => s.offer.id));
      const festiveFallbackPool = scored
        .filter((s) => !pickedIds.has(s.offer.id))
        .sort((a, b) => {
          const aNy = isNewYearThemedOffer(a.offer) ? 2 : a.offer.isUniversal ? 1 : 0;
          const bNy = isNewYearThemedOffer(b.offer) ? 2 : b.offer.isUniversal ? 1 : 0;
          if (bNy !== aNy) return bNy - aNy;
          return b.score - a.score;
        });

      const toppedUp = festiveFallbackPool
        .slice(0, minGuaranteedFromCatalog - selectedScored.length)
        .map((s) => ({
          ...s,
          reasonParts: [
            isNewYearThemedOffer(s.offer)
              ? 'Новогодний подарок от Санты'
              : 'Универсальный подарок к Новому году',
          ],
        }));
      selectedScored = [...selectedScored, ...toppedUp];
    }

    recommendations = selectedScored.map(toRecItem);

    if (recommendations.length < limit && hasSearchFallbacksConfigured) {
      const searchItems = buildSearchFallbackItems(recipient, options?.affiliateSettings, recommendations.length, {
        surprise: false,
        preferMarketplace: recommendations.some((r) => r.marketplace === 'wb') ? 'ozon' : 'wb',
      });
      for (const sItem of searchItems) {
        if (recommendations.length < limit && !recommendations.some((r) => r.id === sItem.id)) {
          recommendations.push(sItem);
        }
      }
    }
  } else {
    // Surprise mode: pick 2-3 New Year themed / universal gift items
    const newYearPool = scored.filter((s) => isNewYearThemedOffer(s.offer));
    const giftPool = scored.filter((s) => s.offer.isUniversal || s.inGiftCluster || s.relevanceHits > 0);
    const surprisePool =
      newYearPool.length >= limit
        ? newYearPool
        : [...newYearPool, ...giftPool.filter((s) => !newYearPool.some((n) => n.offer.id === s.offer.id))];
    const finalSurprisePool = surprisePool.length > 0 ? surprisePool : scored;
    selectedScored = pickWithDiversity(finalSurprisePool, limit);
    recommendations = selectedScored.map(toRecItem);

    if (recommendations.length < limit && hasSearchFallbacksConfigured) {
      const searchItems = buildSearchFallbackItems(recipient, options?.affiliateSettings, recommendations.length, {
        surprise: true,
        preferMarketplace: recommendations.some((r) => r.marketplace === 'wb') ? 'ozon' : 'wb',
      });
      for (const sItem of searchItems) {
        if (recommendations.length < limit && !recommendations.some((r) => r.id === sItem.id)) {
          recommendations.push(sItem);
        }
      }
    }
  }

  // Guarantee at least 1 WB referral search link if WB deeplink template is configured and catalog returned 0 WB offers
  const wbTplConfigured = Boolean(
    options?.affiliateSettings?.enabled &&
      options.affiliateSettings.wbSearchDeeplinkTemplate?.trim(),
  );
  if (
    wbTplConfigured &&
    recommendations.length > 0 &&
    !recommendations.some((r) => r.marketplace === 'wb')
  ) {
    const wbItems = buildSearchFallbackItems(recipient, options?.affiliateSettings, 0, {
      surprise,
      preferMarketplace: 'wb',
    }).filter((x) => x.marketplace === 'wb');
    if (wbItems.length > 0) {
      if (recommendations.length >= limit) {
        recommendations[recommendations.length - 1] = wbItems[0];
      } else {
        recommendations.push(wbItems[0]);
      }
    }
  }

  const hasExactMatch = selectedScored.some((s) => s.relevanceHits > 0);

  return {
    recommendations: recommendations.slice(0, limit),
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
    (o) =>
      o.isUniversal ||
      isNewYearThemedOffer(o) ||
      /сюрприз|универсал/i.test(`${o.title} ${o.keywords}`),
  );

  let coveredSpecificCount = 0;
  let surpriseCount = 0;
  const uncoveredItems: UncoveredWishItem[] = [];
  const participantPreviews: ParticipantGiftPreview[] = [];

  for (const p of activeMain) {
    const diag = matchGiftOffersWithDiagnostics(
      { id: p.id, nick: p.nick, interests: p.interests, wishes: p.wishes },
      activeOffers,
      { limit: 3, affiliateSettings },
    );

    participantPreviews.push({
      participantId: p.id,
      nick: p.nick,
      interests: p.interests,
      wishes: p.wishes,
      isSurpriseMode: diag.isSurpriseMode,
      hasExactMatch: diag.hasExactMatch,
      recommendations: diag.recommendations,
    });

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
    participantPreviews,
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
  priceSource: OfferMetaSource;
  rating: number;
  reviewsCount: number;
  deliveryDaysMax: number;
  deliveryLabel: string;
  deliverySource: OfferMetaSource;
  keywords: string;
  allergenTags: string;
  affiliateUrl: string;
  legalText?: string;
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

  const chunks: Array<{ text: string; legalText: string }> = [];
  let pendingText = '';

  const isLegalLine = (line: string): boolean =>
    /^(?:\(?\s*реклама\b|инн\b|erid[:\s=]|токен\b|маркировка\b)/i.test(line) ||
    (/^реклама\./i.test(line) && /erid/i.test(line));

  for (const line of rawLines) {
    if (/https?:\/\/\S+/i.test(line)) {
      const urls = line.match(/https?:\/\/[^\s"'<>]+/gi) ?? [];
      if (urls.length <= 1) {
        chunks.push({ text: pendingText ? `${pendingText} ${line}` : line, legalText: '' });
        pendingText = '';
      } else {
        // Multiple links on one line: split segment-by-segment before each URL
        let rest = line;
        for (const u of urls) {
          const idx = rest.indexOf(u);
          const before = rest.slice(0, idx).trim();
          const segmentText = [pendingText, before, u].filter(Boolean).join(' ');
          chunks.push({ text: segmentText, legalText: '' });
          pendingText = '';
          rest = rest.slice(idx + u.length).trim();
        }
        if (rest) {
          if (isLegalLine(rest) && chunks.length > 0) {
            chunks[chunks.length - 1].legalText = [chunks[chunks.length - 1].legalText, rest]
              .filter(Boolean)
              .join(' ')
              .slice(0, 350);
          } else {
            pendingText = rest;
          }
        }
      }
    } else if (isLegalLine(line) && chunks.length > 0 && !pendingText) {
      const last = chunks[chunks.length - 1];
      last.legalText = [last.legalText, line].filter(Boolean).join(' ').slice(0, 350);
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
    const chunk = chunks[i].text;
    const urlMatch = chunk.match(/https?:\/\/[^\s"'<>]+/i);
    if (!urlMatch) continue;
    const affiliateUrl = urlMatch[0].replace(/[),.;]+$/, '');

    // Extract inline legal / erid marker if embedded on same line
    let legalText = chunks[i].legalText;
    let textPart = chunk.replace(urlMatch[0], ' ');
    const inlineErid = textPart.match(/\(?\s*реклама[^)]*erid[:\s=]*[a-z0-9_-]+\)?/i);
    if (inlineErid) {
      if (!legalText) legalText = inlineErid[0].trim().slice(0, 350);
      textPart = textPart.replace(inlineErid[0], ' ');
    }

    textPart = textPart
      .replace(/посмотри,?\s*какой\s+товар\s+на\s+(ozon|wildberries|вб|озон):?/gi, ' ')
      .replace(/\|/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Extract price like "890 ₽", "890 руб", "890р", "1 050 ₽"
    let priceRub = 900;
    let priceSource: OfferMetaSource = 'default';
    const priceMatch = textPart.match(/(\d[\d\s]{1,5})\s*(?:₽|руб\.?|р(?:\b|(?=\s|$)))/i);
    if (priceMatch) {
      const parsedPrice = Number(priceMatch[1].replace(/\s+/g, ''));
      if (parsedPrice >= 100 && parsedPrice <= 20000) {
        priceRub = parsedPrice;
        priceSource = 'parsed';
      }
      textPart = textPart.replace(priceMatch[0], ' ').replace(/\s+/g, ' ').trim();
    }

    // Extract delivery hint like "доставка 12 декабря" / "доставка 2-3 дня" / "завтра"
    let deliveryDaysMax = 4;
    let deliveryLabel = '2–4 дня по РФ';
    let deliverySource: OfferMetaSource = 'default';
    const explicitDeliveryPhrase = textPart.match(
      /(?:доставка(?:\s+в\s+пвз)?[:\s-]*(?:завтра|послезавтра|сегодня|\d{1,2}\s+(?:декабр[яь]?|дек\.?|январ[яь]?|янв\.?)|\d{1,2}\s*(?:[-–]\s*\d{1,2}\s*)?(?:дн|дня|дней)))/i,
    );
    const deliveryHint = parseDeliveryHint(explicitDeliveryPhrase?.[0] || textPart);
    if (deliveryHint) {
      deliveryDaysMax = deliveryHint.deliveryDaysMax;
      deliveryLabel = deliveryHint.deliveryLabel;
      deliverySource = 'parsed';
      if (explicitDeliveryPhrase?.[0]) {
        textPart = textPart.replace(explicitDeliveryPhrase[0], ' ').replace(/\s+/g, ' ').trim();
      }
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

    // Remove standalone marketplace marker words & leading list bullets/numbers
    let title = textPart
      .replace(/\b(ozon|wildberries|wb|озон|вб)\b/gi, ' ')
      .replace(/^(?:[\d]{1,3}[.)]\s*|[\p{Extended_Pictographic}\uFE0F\u200D•\-–—]+\s*)+/gu, '')
      .replace(/(?:цена|стоимость|ссылка|купить|заказать)[:\s]*$/i, '')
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
      priceSource,
      rating,
      reviewsCount: 500,
      deliveryDaysMax,
      deliveryLabel,
      deliverySource,
      keywords: meta.keywords,
      allergenTags: meta.allergenTags,
      affiliateUrl,
      legalText: legalText || undefined,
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
    if (cluster.id === 'kids' && /под\s+елк|елочн/.test(normCombined)) continue;
    if (cluster.stems.some((st) => textHasStem(normCombined, st))) {
      for (const lblWord of cluster.label.split(/\s+/)) {
        if (lblWord.length >= 3) tagSet.add(lblWord);
      }
      tagSet.add(cluster.stems[0]);
    }
  }

  const normTitle = normalizeRu(title);
  const isNewYearUniversal =
    isNewYearThemedOffer({ title, keywords: combinedText }) ||
    /ча[йяюе]|кофе|плед|свеч|круж|чайная пара|термос|носк|сюрприз|универсал|полотенц|соль/.test(
      normTitle,
    );
  const isUniversal = isNewYearUniversal;
  if (isUniversal) {
    tagSet.add('сюрприз');
  }

  const sanitizedForAllergens = normTitle.replace(/без\s+[a-zа-я0-9-]+/g, ' ');
  const allergenList: string[] = [];
  if (/шоколад|какао|трюфел|брауни/.test(sanitizedForAllergens)) allergenList.push('шоколад');
  if (/орех|арахис|фундук|миндал|кешью|фисташ|пралин/.test(sanitizedForAllergens)) {
    allergenList.push('орехи');
  }
  if (/(?:^|\s)мед(?:ом|а|у|ов)?(?:\s|$)|крем-мед/.test(sanitizedForAllergens)) {
    allergenList.push('мёд');
  }
  if (/цитрус|апельсин|мандарин|лимон|грейпфрут/.test(sanitizedForAllergens)) {
    allergenList.push('цитрус');
  }
  if (/куриц|курин/.test(sanitizedForAllergens)) allergenList.push('курица');

  return {
    keywords: Array.from(tagSet).slice(0, 12).join(', '),
    allergenTags: allergenList.join(', '),
    isUniversal,
  };
}

export interface ProfileCompatibilityReport {
  score: number;
  hardAllergenOrDislikeConflict: boolean;
  conflictingTerms: string[];
  recipientHasAllergies: boolean;
  sharedTopics: string[];
}

export function evaluateTransferProfileCompatibility(
  boughtFor: { interests: string; wishes: string },
  newRecipient: { interests: string; wishes: string },
): ProfileCompatibilityReport {
  const { rawExclusions, forbiddenStems } = extractForbiddenTerms(
    newRecipient.interests,
    newRecipient.wishes,
  );
  const recipientHasAllergies = forbiddenStems.length > 0;

  const boughtPositiveText = stripExclusionsAndSurpriseBoilerplate(
    `${boughtFor.interests} ${boughtFor.wishes}`,
  );
  const recipientPositiveText = stripExclusionsAndSurpriseBoilerplate(
    `${newRecipient.interests} ${newRecipient.wishes}`,
  );

  const boughtClusters = new Set<string>();
  const recipientClusters = new Set<string>();
  for (const cluster of TOPIC_CLUSTERS) {
    if (cluster.stems.some((st) => textHasStem(boughtPositiveText, st))) {
      boughtClusters.add(cluster.id);
    }
    if (cluster.stems.some((st) => textHasStem(recipientPositiveText, st))) {
      recipientClusters.add(cluster.id);
    }
  }

  // Also check positive clusters on boughtFor against forbiddenStems of newRecipient
  const boughtClusterLabelsText = TOPIC_CLUSTERS.filter((c) => boughtClusters.has(c.id))
    .map((c) => `${c.label} ${c.stems.slice(0, 4).join(' ')}`)
    .join(' ');
  const boughtCheckSurface = `${boughtPositiveText} ${boughtClusterLabelsText}`.trim();

  const conflictingTerms: string[] = [];
  for (const stem of forbiddenStems) {
    if (stem.length >= 3 && textHasStem(boughtCheckSurface, stem)) {
      if (!conflictingTerms.includes(stem)) conflictingTerms.push(stem);
    }
  }

  const hardAllergenOrDislikeConflict = conflictingTerms.length > 0;
  let score = 0;

  if (hardAllergenOrDislikeConflict) {
    score -= 10_000;
  }

  const boughtSurprise = isSurpriseIntent(boughtFor.interests, boughtFor.wishes);
  const recipientSurprise = isSurpriseIntent(newRecipient.interests, newRecipient.wishes);

  // If recipient has strict allergies/dislikes and the bought-for profile was vague "surprise", prefer safer matches
  if (recipientHasAllergies && boughtSurprise && !hardAllergenOrDislikeConflict) {
    score -= 450;
  } else if (!recipientHasAllergies) {
    score += 120;
  }

  const sharedTopics: string[] = [];
  for (const cluster of TOPIC_CLUSTERS) {
    if (boughtClusters.has(cluster.id) && recipientClusters.has(cluster.id)) {
      sharedTopics.push(cluster.label);
      score += 220;
    }
  }

  const boughtStems = new Set(
    tokenizeRu(boughtPositiveText)
      .map((t) => getStem(t))
      .filter((s) => s.length >= 3),
  );
  const recipientStems = new Set(
    tokenizeRu(recipientPositiveText)
      .map((t) => getStem(t))
      .filter((s) => s.length >= 3),
  );
  let tokenOverlap = 0;
  for (const s of boughtStems) {
    if (recipientStems.has(s)) tokenOverlap += 1;
  }
  score += Math.min(225, tokenOverlap * 45);

  if (recipientSurprise) {
    score += 140;
  }

  // Slight penalty if boughtFor was very niche (kids/pets/auto) while newRecipient explicitly asked for a specific different category
  if (
    !hardAllergenOrDislikeConflict &&
    sharedTopics.length === 0 &&
    !recipientSurprise &&
    (boughtClusters.has('kids') || boughtClusters.has('pets') || boughtClusters.has('auto')) &&
    !recipientClusters.has('kids') &&
    !recipientClusters.has('pets') &&
    !recipientClusters.has('auto')
  ) {
    score -= 300;
  }

  void rawExclusions;
  return {
    score,
    hardAllergenOrDislikeConflict,
    conflictingTerms,
    recipientHasAllergies,
    sharedTopics,
  };
}
