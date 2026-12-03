import { useEffect, useState } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useScroll,
  useSpring,
} from 'motion/react';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Gift,
  HeartHandshake,
  ImagePlus,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
} from 'lucide-react';
import type {
  MarketplaceType,
  MessengerChannel,
  NeighborLookupResponse,
  PublicStatsResponse,
} from '../types';
import {
  AUTO_EXCLUDE_DEADLINE_LABEL,
  DISTRICT_IDS,
  type DistrictId,
  getAllowedPvzAddresses,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
  getHousesByDistrict,
  getKrasnoyarskTodayIso,
  getMaxEntrances,
  getPickupDayOptions,
  ORDER_DEADLINE_LABEL,
} from '../lib/houses';
import giftPackageImg from '../assets/images/gift_mandarin_package_1795869015081.jpg';
import { WinterMotionBackdrop } from './WinterMotionBackdrop';

interface PublicResidentSiteProps {
  stats: PublicStatsResponse;
  onRefreshStats: () => Promise<void>;
  onGoToAdmin: () => void;
}

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

const PAIRING_TARGET_MS = new Date('2026-12-11T09:00:00+07:00').getTime();

function computeCountdownParts(nowMs: number) {
  const diff = Math.max(0, PAIRING_TARGET_MS - nowMs);
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { diff, days, hours, minutes, seconds };
}

function buildOverviewSteps(district: DistrictId) {
  const meta = getDistrictMeta(district);
  const wbSummary = getDistrictPvzSummary('wb', district);
  const ozonSummary = getDistrictPvzSummary('ozon', district);

  return [
    {
      num: '01',
      when: 'Сейчас · до 10 дек',
      title: 'Запись и подключение бота',
      short: 'Выберите свой район, заполните анкету за минуту и подключите Telegram или MAX.',
      detail:
        'Выберите район (Светлый или Преображенский), укажите имя (или @ник), дом и подъезд, напишите пару идей подарка от 800 до 1000 ₽ и на что возможна аллергия. После сохранения нажмите Start в боте Telegram или MAX — туда придут анкета соседа и код выдачи.',
      ctaLabel: 'Заполнить анкету',
      targetMode: 'register' as const,
      icon: Bell,
    },
    {
      num: '02',
      when: '11 декабря · 09:00',
      title: 'Жеребьёвка',
      short: 'Система случайным образом выберет соседа из вашего района и пришлёт его пожелания в бот.',
      detail:
        '11 декабря в 09:00 по Красноярску бот и ваш кабинет на сайте раскроют анкету соседа-получателя: его дом, подъезд, интересы и ограничения. Круги Светлого и Преображенского разыгрываются отдельно, а вы остаётесь инкогнито до самого конца!',
      ctaLabel: 'Открыть кабинет',
      targetMode: 'cabinet' as const,
      icon: CalendarClock,
    },
    {
      num: '03',
      when: '12–21 декабря',
      title: 'Заказ WB / Ozon (800–1000 ₽)',
      short: `${meta.shortName}: WB (${wbSummary}) · Ozon (${ozonSummary}) — доставка по РФ до 27 дек.`,
      detail: `Выберите подарок от 800 до 1000 ₽ с быстрой доставкой по России до 21 декабря (чтобы заказ точно успел до 27 дек) на удобный ПВЗ района ${meta.shortName}: WB — ${wbSummary}; Ozon — ${ozonSummary}. Маленький совет: лучше оформить туда, где сейчас нет ваших личных покупок — на ПВЗ по одному коду выдают сразу все готовые посылки, и так ваши личные вещи точно останутся только у вас.`,
      ctaLabel: 'Выбрать ПВЗ в кабинете',
      targetMode: 'cabinet' as const,
      icon: ShoppingBag,
    },
    {
      num: '04',
      when: 'Сразу после заказа',
      title: 'Нажмите «Я заказал подарок»',
      short: 'Обязательно подтвердите заказ в боте или на сайте, чтобы остаться в круге.',
      detail:
        'Сразу после оформления заказа на WB или Ozon нажмите кнопку «Я заказал подарок» и укажите ПВЗ — иначе система будет считать, что подарок не заказан. Пока заказ не отмечен, получение вашего подарка закрыто, а 24 декабря в 20:00 система автоматически удалит всех, кто не заказал, и перенесёт их входящие подарки напрямую тем, кто остался без дарителя — так никто не останется без подарка.',
      ctaLabel: 'Отметить заказ',
      targetMode: 'cabinet' as const,
      icon: CheckCircle2,
    },
    {
      num: '05',
      when: 'В выбранный день',
      title: 'Передача кода и получение',
      short: 'Сосед выбирает день визита, а утром вы присылаете код или скриншот QR.',
      detail:
        'Когда заказ приедет, отметьте «Подарок приехал в ПВЗ». Получатель выберет удобный день визита, а утром этого дня бот напомнит вам прислать свежие цифры кода или скриншот QR — сосед заберёт подарок сам.',
      ctaLabel: 'Открыть кабинет',
      targetMode: 'cabinet' as const,
      icon: Gift,
    },
  ];
}

function buildFaqItems(district: DistrictId) {
  const meta = getDistrictMeta(district);
  const wbSummary = getDistrictPvzSummary('wb', district);
  const ozonSummary = getDistrictPvzSummary('ozon', district);

  return [
    {
      q: 'Можно ли написать просто имя, даже если у кого-то такое же?',
      a: 'Да! Напишите любое имя (например, «Наташа» или «Саша») или @ник. Если два соседа в одном районе запишутся под одинаковым именем, система автоматически добавит к второму адрес дома (например, «Наташа (5а)» или «Наташа (Ломако 16)»), чтобы никого не перепутать.',
    },
    {
      q: 'Смешиваются ли участники из Светлого и Преображенского?',
      a: 'Нет. У каждого района свой отдельный круг жеребьёвки, свой список домов и свои ПВЗ, но сайт и боты Telegram/MAX общие — просто выберите нужный район при регистрации.',
    },
    {
      q: 'Почему нужно обязательно подключить Telegram или MAX на Шаге 2?',
      a: 'Весь обмен кодом выдачи WB/Ozon проходит через бота: туда придёт анкета соседа, отметки о заказе и свежий код или скриншот QR в день получения.',
    },
    {
      q: 'Зачем выбирать ПВЗ, где нет моих личных заказов?',
      a: `Сотрудники WB и Ozon по одному штрих-коду выдают сразу все заказы, которые лежат на вашем аккаунте в этом пункте. Чтобы сосед случайно не забрал ваши личные покупки вместе с подарком, просто выберите любой другой доступный ПВЗ в своём районе (${meta.shortName}: для WB — ${wbSummary}; для Ozon — ${ozonSummary}).`,
    },
    {
      q: 'Что будет, если кто-то не купит подарок или забудет нажать «Я заказал»?',
      a: `После заказа нужно обязательно нажать «Я заказал подарок» — без этого система считает, что подарок ещё не куплен, и держит выдачу вашего подарка закрытой. Если до ${AUTO_EXCLUDE_DEADLINE_LABEL} участник так и не отметил заказ, система автоматически исключит его из игры и перенесёт его входящий подарок напрямую тому соседу, которому он должен был дарить.`,
    },
    {
      q: 'Нужно ли нести подарок куда-то лично или подписывать пакет?',
      a: 'Нет! Ничего никуда заносить и подписывать не нужно. Вы заказываете подарок от 800 до 1000 ₽ на WB или Ozon, а в день, когда сосед пойдёт в ПВЗ, присылаете ему код или скриншот QR прямо через бота или этот сайт.',
    },
  ];
}

async function compressQrImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Файл не похож на изображение.'));
      img.onload = () => {
        const maxWidth = 960;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Ошибка обработки изображения.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function formatMarketplace(mp: MarketplaceType | null): string {
  if (mp === 'ozon') return 'Ozon';
  if (mp === 'wb') return 'Wildberries';
  return 'WB / Ozon';
}

const INTEREST_PRESETS = [
  'Чай, кофе и сладкое',
  'Уют для дома и свечи',
  'Тёплые носки или плед',
  'Сюрприз на вкус Санты',
] as const;

function getInitialDistrictFromUrl(): DistrictId {
  if (typeof window === 'undefined') return 'svetly';
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('district') || params.get('r') || '').trim().toLowerCase();
  if (raw === 'preo' || raw === 'preobrazhensky' || raw === 'p') {
    return 'preobrazhensky';
  }
  return 'svetly';
}

type StepKey = 'step1' | 'step2' | 'step3' | 'step4' | 'step5';
type StepPhase = 'completed' | 'active' | 'future';

export function PublicResidentSite({
  stats,
  onRefreshStats,
  onGoToAdmin,
}: PublicResidentSiteProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [activeMode, setActiveMode] = useState<'register' | 'cabinet'>('register');

  // Scroll progress bar at top of viewport
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  });

  // Registration state
  const [regDistrict, setRegDistrict] = useState<DistrictId>(() => getInitialDistrictFromUrl());
  const [nick, setNick] = useState('');
  const [building, setBuilding] = useState<number>(
    () => getHousesByDistrict(getInitialDistrictFromUrl())[0]?.id ?? 1,
  );
  const [entrance, setEntrance] = useState(1);
  const [preferredMessenger, setPreferredMessenger] = useState<MessengerChannel>('telegram');
  const [interests, setInterests] = useState('');
  const [wishes, setWishes] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);

  const toggleInterestPreset = (preset: string) => {
    setInterests((prev) => {
      const parts = prev
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const exists = parts.some((p) => p.toLowerCase() === preset.toLowerCase());
      if (exists) {
        return parts.filter((p) => p.toLowerCase() !== preset.toLowerCase()).join(', ');
      }
      return [...parts, preset].join(', ');
    });
  };

  // Neighbor cabinet lookup state
  const [loginNick, setLoginNick] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [cabinet, setCabinet] = useState<NeighborLookupResponse | null>(null);
  const [remindBusy, setRemindBusy] = useState(false);
  const [remindStatus, setRemindStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Live countdown state (updates every second)
  const [nowMs, setNowMs] = useState(() => Date.now());
  // Overview "Как проходит игра" collapsible accordion state
  const [overviewStepOverride, setOverviewStepOverride] = useState<number | null | undefined>(
    undefined,
  );
  // Single-open accordion state for cabinet step cards & secondary drawers
  const [activeCabinetStepOverride, setActiveCabinetStepOverride] = useState<
    StepKey | null | undefined
  >(undefined);
  const [inboxExpanded, setInboxExpanded] = useState(false);

  // Interactive step 3 & step 4 controls
  const [selectedMp, setSelectedMp] = useState<MarketplaceType | null>(null);
  const [selectedPvz, setSelectedPvz] = useState<string>('');
  const [codeInput, setCodeInput] = useState('');
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [showResendForm, setShowResendForm] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const regHouses = getHousesByDistrict(regDistrict);
  const regDistrictMeta = getDistrictMeta(regDistrict);
  const regDistrictOpen =
    stats.districts?.[regDistrict]?.registrationOpen ?? stats.registrationOpen;
  const maxEntrances = getMaxEntrances(building);

  const handleDistrictChange = (nextDistrict: DistrictId) => {
    setRegDistrict(nextDistrict);
    const houses = getHousesByDistrict(nextDistrict);
    if (houses.length > 0) {
      setBuilding(houses[0].id);
      setEntrance(1);
    }
    setRegError(null);
  };

  const handleBuildingChange = (nextBuilding: number) => {
    setBuilding(nextBuilding);
    const nextMax = getMaxEntrances(nextBuilding);
    if (entrance > nextMax) {
      setEntrance(1);
    }
  };

  const scrollToId = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const openTab = (mode: 'register' | 'cabinet') => {
    setActiveMode(mode);
    scrollToId('participate');
  };

  const performLookup = async (targetNick: string, targetPin: string, silent = false) => {
    if (!silent) setLookupError(null);
    setLookupBusy(true);
    try {
      const res = await fetch('/api/public/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nick: targetNick, pinCode: targetPin }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (silent) {
          localStorage.removeItem('santa_neighbor_session');
          return;
        }
        throw new Error(data.error || 'Не получилось войти. Проверьте имя и 4 цифры PIN.');
      }
      setCabinet(data as NeighborLookupResponse);
      setLoginNick((data as NeighborLookupResponse).participant.nick);
      setLoginPin(targetPin);
      localStorage.setItem(
        'santa_neighbor_session',
        JSON.stringify({
          nick: (data as NeighborLookupResponse).participant.nick,
          pinCode: targetPin,
        }),
      );
    } catch (err) {
      if (!silent) {
        setLookupError(err instanceof Error ? err.message : 'Ошибка входа.');
      }
    } finally {
      setLookupBusy(false);
    }
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem('santa_neighbor_session');
      if (!saved) return;
      const parsed = JSON.parse(saved) as { nick?: string; pinCode?: string };
      if (parsed.nick && parsed.pinCode) {
        setActiveMode('cabinet');
        void performLookup(parsed.nick, parsed.pinCode, true);
      }
    } catch {
      localStorage.removeItem('santa_neighbor_session');
    }
  }, []);

  const handleLogoutCabinet = () => {
    setCabinet(null);
    setActiveMode('register');
    setRemindStatus(null);
    setActionMsg(null);
    setActiveCabinetStepOverride(undefined);
    setOverviewStepOverride(undefined);
    setInboxExpanded(false);
    localStorage.removeItem('santa_neighbor_session');
  };

  const handleRemindPin = async () => {
    setRemindStatus(null);
    setRemindBusy(true);
    try {
      const res = await fetch('/api/public/remind-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nick: loginNick }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRemindStatus({
          ok: false,
          text: data.error || 'Не удалось отправить PIN. Напишите @mondarink.',
        });
      } else {
        setRemindStatus({
          ok: true,
          text: data.message || 'PIN отправлен в ваш мессенджер!',
        });
      }
    } catch {
      setRemindStatus({
        ok: false,
        text: 'Ошибка соединения. Если забыли PIN — напишите организатору @mondarink.',
      });
    } finally {
      setRemindBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setRegError(null);
    setRegBusy(true);
    try {
      const res = await fetch('/api/public/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          district: regDistrict,
          nick,
          building,
          entrance,
          preferredMessenger,
          interests,
          wishes,
          isReserveSanta: false,
          consentGiven,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить заявку.');
      }
      setNick('');
      setInterests('');
      setWishes('');
      setConsentGiven(false);
      setActiveCabinetStepOverride(undefined);
      await onRefreshStats();
      await performLookup(data.nick, data.pinCode);
      setActionMsg({
        ok: true,
        text: data.nameAdjusted
          ? `Анкета сохранена как «${data.nick}» (добавили номер дома, чтобы не путать тёзок)! Ваш PIN: ${data.pinCode}. Теперь подключите бота на Шаге 2.`
          : `Анкета сохранена, ${data.nick}! Ваш PIN для входа: ${data.pinCode}. Теперь подключите бота на Шаге 2.`,
      });
    } catch (err) {
      setRegError(err instanceof Error ? err.message : 'Ошибка отправки.');
    } finally {
      setRegBusy(false);
    }
  };

  const callGiftApi = async (
    endpoint: string,
    body: Record<string, unknown>,
    successText: string,
  ) => {
    if (!cabinet) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nick: cabinet.participant.nick,
          pinCode: cabinet.participant.pinCode,
          ...body,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setActionMsg({ ok: false, text: data.error || 'Не удалось выполнить действие.' });
        return;
      }
      setActionMsg({ ok: true, text: successText });
      await performLookup(cabinet.participant.nick, cabinet.participant.pinCode);
    } catch {
      setActionMsg({ ok: false, text: 'Ошибка соединения с сервером.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleQrFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setActionMsg(null);
    try {
      const dataUrl = await compressQrImageFile(file);
      setQrPreview(dataUrl);
    } catch (err) {
      setActionMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Не удалось обработать картинку.',
      });
    }
  };

  const handleSwitchMessenger = async (channel: MessengerChannel) => {
    if (!cabinet) return;
    await fetch('/api/public/messenger-preference', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nick: cabinet.participant.nick,
        pinCode: cabinet.participant.pinCode,
        preferredMessenger: channel,
      }),
    });
    await performLookup(cabinet.participant.nick, cabinet.participant.pinCode);
  };

  const copyValue = async (val: string, key: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Ignore
    }
  };

  const isAnyMessengerLinked = cabinet
    ? cabinet.participant.telegramConnected || cabinet.participant.maxConnected
    : false;

  const isPaired = Boolean(cabinet?.settings.pairedAt);
  const todayKrasnoyarskIso = getKrasnoyarskTodayIso();
  const pickupDayOptions = getPickupDayOptions();

  const countdown = computeCountdownParts(nowMs);
  const daysUntilPairing = Math.max(
    0,
    Math.ceil((PAIRING_TARGET_MS - nowMs) / 86400_000),
  );

  const rec = cabinet?.recipient ?? null;
  const isExcluded = Boolean(cabinet?.participant.isExcluded);
  const hasUnorderedOutgoing = Boolean(
    cabinet &&
      isPaired &&
      rec &&
      !isExcluded &&
      (rec.giftStatus === 'pending' || (rec.giftStatus === 'issue' && !rec.orderMarketplace)),
  );
  const isSendCodeDayReached =
    !rec?.pickupTargetDate || rec.pickupTargetDate <= todayKrasnoyarskIso;

  const activeDistrict: DistrictId = cabinet?.participant.district ?? regDistrict;
  const overviewSteps = buildOverviewSteps(activeDistrict);
  const faqItems = buildFaqItems(activeDistrict);
  const heroPaired = cabinet
    ? isPaired
    : Boolean(
        stats.districts?.svetly?.pairedAt && stats.districts?.preobrazhensky?.pairedAt,
      );

  // Determine currently active step in "Как проходит игра" (only active expanded by default)
  const activeOverviewStepIndex: number = (() => {
    if (cabinet ? isPaired : stats.pairedAt) {
      if (rec) {
        if (
          rec.giftStatus === 'arrived_pvz' ||
          rec.giftStatus === 'pickup_day_chosen' ||
          rec.giftStatus === 'code_sent' ||
          rec.giftStatus === 'picked_up'
        ) {
          return 4;
        }
        if (rec.giftStatus === 'ordered') {
          return 3;
        }
      }
      return 2;
    }
    if (cabinet && isAnyMessengerLinked) {
      return 1;
    }
    return 0;
  })();

  const openOverviewStepIndex: number | null =
    overviewStepOverride === undefined ? activeOverviewStepIndex : overviewStepOverride;

  const toggleOverviewStep = (idx: number) => {
    setOverviewStepOverride((prev) => {
      const current = prev === undefined ? activeOverviewStepIndex : prev;
      return current === idx ? null : idx;
    });
  };

  // Step phases across the full 5-step journey (Registration -> Bot -> Pairing -> Santa -> Incoming Gift)
  const step1Phase: StepPhase = cabinet ? 'completed' : 'active';

  const step2Phase: StepPhase = !cabinet
    ? 'future'
    : isAnyMessengerLinked
      ? 'completed'
      : 'active';

  const step3Phase: StepPhase =
    !cabinet || !isAnyMessengerLinked
      ? 'future'
      : rec || isPaired
        ? 'completed'
        : 'future';

  const step4Visible = true;
  const step4Phase: StepPhase =
    !cabinet || !isAnyMessengerLinked || !rec
      ? 'future'
      : rec.giftStatus === 'picked_up'
        ? 'completed'
        : 'active';

  const step5Visible = true;
  const myStatus = cabinet?.participant.giftStatus ?? 'pending';
  const step5Phase: StepPhase =
    !cabinet || !isAnyMessengerLinked || !isPaired || isExcluded || hasUnorderedOutgoing
      ? 'future'
      : myStatus === 'picked_up'
        ? 'completed'
        : myStatus === 'arrived_pvz' || myStatus === 'code_sent' || myStatus === 'issue'
          ? 'active'
          : 'future';

  const visibleStepPhases: StepPhase[] = [
    step1Phase,
    step2Phase,
    step3Phase,
    ...(step4Visible ? [step4Phase] : []),
    ...(step5Visible ? [step5Phase] : []),
  ];
  const completedStepsCount = visibleStepPhases.filter((p) => p === 'completed').length;
  const totalStepsCount = visibleStepPhases.length;
  const progressRatio = totalStepsCount > 0 ? completedStepsCount / totalStepsCount : 0;

  // Strictly ONE card open by default (active step or upcoming unlock step), all others collapsed
  const defaultFocusedStep: StepKey = !cabinet
    ? 'step1'
    : step2Phase === 'active'
      ? 'step2'
      : step5Visible && step5Phase === 'active'
        ? 'step5'
        : step4Visible && step4Phase === 'active'
          ? 'step4'
          : !isPaired && !rec
            ? 'step3'
            : step5Visible && step5Phase === 'future'
              ? 'step5'
              : step4Visible
                ? 'step4'
                : 'step3';

  const openCabinetStep: StepKey | null =
    activeCabinetStepOverride === undefined ? defaultFocusedStep : activeCabinetStepOverride;

  const isStepExpanded = (key: StepKey): boolean => openCabinetStep === key;

  const toggleStep = (key: StepKey) => {
    setActiveCabinetStepOverride((prev) => {
      const current = prev === undefined ? defaultFocusedStep : prev;
      return current === key ? null : key;
    });
  };

  const linkedMessengerText = cabinet
    ? cabinet.participant.telegramConnected && cabinet.participant.maxConnected
      ? 'Telegram и MAX'
      : cabinet.participant.telegramConnected
        ? 'Telegram'
        : 'MAX'
    : '';

  const pairingCountdownText =
    daysUntilPairing === 0
      ? 'Откроется сегодня, 11 декабря'
      : `Откроется 11 декабря · через ${daysUntilPairing} дн.`;

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-[#F8F6F1] text-[#181412] flex flex-col overflow-x-hidden">
        <WinterMotionBackdrop />

        {/* Top Bar: strict 3-zone contract */}
        <header className="sticky top-0 z-40 bg-[#F8F6F1]/85 backdrop-blur-md border-b border-stone-200/75">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
            <a
              href="/"
              className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-[#181412] whitespace-nowrap shrink-0"
            >
              <Gift className="w-5 h-5 text-[#D63348]" />
              <span>Тайный Санта</span>
            </a>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5E554F]">
              <a
                href="#steps"
                className="hover:text-[#181412] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Шаги игры
              </a>
              <button
                type="button"
                onClick={() => openTab('register')}
                className="hover:text-[#181412] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Записаться
              </button>
              <button
                type="button"
                onClick={() => openTab('cabinet')}
                className="hover:text-[#181412] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Кабинет
              </button>
              <a
                href="#ideas"
                className="hover:text-[#181412] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Частые вопросы
              </a>
            </nav>

            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => openTab('register')}
              className="px-4 py-2 text-xs font-bold text-white bg-[#D63348] hover:bg-[#BD2438] rounded-xl transition-colors whitespace-nowrap shrink-0 shadow-[0_6px_18px_-6px_rgba(214,51,72,0.5)]"
            >
              Участвовать
            </motion.button>
          </div>

          {/* Hairline Scroll Progress Track */}
          <motion.div
            style={{ scaleX }}
            className="h-[2px] w-full bg-[#D63348] origin-left"
          />
        </header>

        <main className="relative z-10 flex-1">
          {/* HERO */}
          <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 sm:pt-14 pb-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
              <motion.div
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.48, ease: EASE_OUT }}
                className="lg:col-span-7 flex flex-col justify-center space-y-5"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#5E554F]">
                  <span className="font-semibold text-[#D63348]">Микрорайон Светлый</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#D63348]">Преображенский</span>
                  <span aria-hidden="true">·</span>
                  <span>Красноярск</span>
                </div>

                <h1
                  className="text-4xl sm:text-5xl lg:text-[3.4rem] font-extrabold tracking-tight text-[#181412] leading-[1.06]"
                  style={{ textWrap: 'balance' }}
                >
                  Новогодний Тайный Санта{' '}
                  <span className="text-[#D63348]">для нашего двора</span>
                </h1>

                <p className="text-base sm:text-lg text-[#5E554F] leading-relaxed max-w-xl">
                  Дарим соседям подарки от{' '}
                  <strong className="text-[#181412]">800 до 1000 ₽</strong>. Заказываем на{' '}
                  <strong className="text-[#CB11AB]">Wildberries</strong> или{' '}
                  <strong className="text-[#005BFF]">Ozon</strong> в ближайший ПВЗ, а код выдачи
                  передаём через бота в день получения.
                </p>

                {/* Live Countdown to Pairing (down to seconds) */}
                {!heroPaired && countdown.diff > 0 ? (
                  <div className="bg-white/95 border border-stone-200/90 rounded-2xl p-3.5 sm:p-4 max-w-md shadow-[0_12px_30px_-22px_rgba(24,20,18,0.22)]">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#5E554F] mb-2">
                      <span>До жеребьёвки (11 декабря, 09:00)</span>
                      <span className="text-[#D63348] font-bold">Обратный отсчёт</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {(
                        [
                          [countdown.days, 'дн'],
                          [countdown.hours, 'ч'],
                          [countdown.minutes, 'мин'],
                          [countdown.seconds, 'сек'],
                        ] as const
                      ).map(([value, unit]) => (
                        <div
                          key={unit}
                          className="bg-[#F8F6F1] border border-stone-200/70 rounded-xl py-2 px-1"
                        >
                          <div className="text-xl sm:text-2xl font-mono font-extrabold text-[#181412] tabular-nums leading-none">
                            {String(value).padStart(2, '0')}
                          </div>
                          <div className="text-[10px] font-medium text-[#5E554F] mt-1">
                            {unit}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-white border border-stone-200/80 rounded-xl text-xs font-bold text-[#166544] w-fit">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Жеребьёвка уже открыта — проверьте свой кабинет</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#5E554F]">
                  <span>
                    <strong className="text-[#181412] tabular-nums">
                      {stats.totalMainParticipants}
                    </strong>{' '}
                    соседей в игре
                    {(stats.districts?.svetly?.totalMainParticipants ?? 0) >= 20 &&
                      (stats.districts?.preobrazhensky?.totalMainParticipants ?? 0) >= 20 && (
                        <span className="text-xs text-[#5E554F] tabular-nums">
                          {' '}
                          (Светлый: {stats.districts.svetly.totalMainParticipants} · Преобр.:{' '}
                          {stats.districts.preobrazhensky.totalMainParticipants})
                        </span>
                      )}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Жеребьёвка 11 декабря</span>
                  <span aria-hidden="true">·</span>
                  <span>Подарки до 27 декабря</span>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <motion.button
                    type="button"
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => openTab('register')}
                    className="inline-flex items-center gap-2 px-6 py-3.5 text-sm font-bold text-white bg-[#D63348] hover:bg-[#BD2438] rounded-2xl transition-colors whitespace-nowrap shrink-0 shadow-[0_14px_30px_-10px_rgba(214,51,72,0.5)]"
                  >
                    <span>Записаться в игру</span>
                    <ArrowRight className="w-4 h-4" />
                  </motion.button>
                  <motion.button
                    type="button"
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => openTab('cabinet')}
                    className="px-5 py-3.5 text-sm font-semibold text-[#181412] bg-white hover:bg-stone-50 border border-stone-200/90 rounded-2xl transition-colors whitespace-nowrap shrink-0"
                  >
                    Мой кабинет
                  </motion.button>
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 22, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.55, delay: 0.08, ease: EASE_OUT }}
                whileHover={{ y: -4 }}
                className="lg:col-span-5"
              >
                <div className="h-full bg-white rounded-3xl overflow-hidden border border-stone-200/80 shadow-[0_22px_50px_-24px_rgba(24,20,18,0.16)] flex flex-col">
                  <div className="relative flex-1 min-h-[250px] bg-stone-100 overflow-hidden">
                    {!imageFailed ? (
                      <motion.img
                        src={giftPackageImg}
                        alt="Новогодний подарок от 800 до 1000 рублей с мандарином"
                        referrerPolicy="no-referrer"
                        onError={() => setImageFailed(true)}
                        whileHover={{ scale: 1.03 }}
                        transition={{ duration: 0.45, ease: EASE_OUT }}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-orange-50 to-amber-50">
                        <Gift className="w-10 h-10 text-[#D63348] mb-3" />
                        <div className="text-base font-bold text-[#181412]">
                          Подарок от 800 до 1000 ₽ с WB или Ozon
                        </div>
                      </div>
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/35 via-black/10 to-transparent"
                    />
                  </div>
                  <div className="px-5 py-3.5 flex items-center justify-between gap-2 text-xs text-[#5E554F] bg-white">
                    <span className="font-semibold text-[#181412]">Без квартир и телефонов</span>
                    <span>Только имя, дом и подъезд</span>
                  </div>
                </div>
              </motion.div>
            </div>
          </section>

          {/* COLLAPSIBLE HOW THE GAME WORKS (ONLY ACTIVE STEP VISIBLE BY DEFAULT, OTHERS EXPANDABLE) */}
          <section id="steps" className="max-w-5xl mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#181412]">
                  Как проходит игра
                </h2>
                <p className="text-xs sm:text-sm text-[#5E554F] mt-0.5">
                  Сейчас открыт текущий шаг — нажмите на любой другой этап, чтобы развернуть
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {overviewSteps.map((item, idx) => {
                const Icon = item.icon;
                const isOpen = openOverviewStepIndex === idx;
                const isCurrentActive = idx === activeOverviewStepIndex;
                return (
                  <motion.div
                    key={item.num}
                    layout
                    transition={{ duration: 0.22, ease: EASE_OUT }}
                    className={`rounded-2xl border overflow-hidden transition-colors ${
                      isCurrentActive
                        ? 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-18px_rgba(214,51,72,0.26)]'
                        : isOpen
                          ? 'bg-white border-stone-300 shadow-[0_10px_28px_-20px_rgba(24,20,18,0.16)]'
                          : 'bg-white/80 border-stone-200/80 hover:border-stone-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleOverviewStep(idx)}
                      aria-expanded={isOpen}
                      className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`text-xs font-mono font-bold tabular-nums shrink-0 ${
                            isCurrentActive ? 'text-[#D63348]' : 'text-[#5E554F]'
                          }`}
                        >
                          {item.num}
                        </span>
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isCurrentActive ? 'text-[#D63348]' : 'text-[#5E554F]'
                          }`}
                        />
                        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-extrabold text-[#181412]">
                            {item.title}
                          </span>
                          <span className="text-xs text-[#5E554F] tabular-nums">
                            · {item.when}
                            {isCurrentActive ? ' · Действующий шаг' : ''}
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                        <span className="hidden sm:inline">
                          {isOpen ? 'Свернуть' : 'Развернуть'}
                        </span>
                        <motion.span
                          animate={{ rotate: isOpen ? 180 : 0 }}
                          transition={{ duration: 0.2 }}
                          className="inline-flex"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </motion.span>
                      </span>
                    </button>

                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.18, ease: EASE_OUT }}
                          className="px-4 sm:px-5 pb-4 pt-2.5 border-t border-stone-200/60 bg-white/95 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        >
                          <div className="space-y-1 max-w-3xl">
                            <div className="text-xs font-bold text-[#181412]">{item.short}</div>
                            <p className="text-xs sm:text-sm text-[#5E554F] leading-relaxed">
                              {item.detail}
                            </p>
                          </div>
                          {item.targetMode && (
                            <button
                              type="button"
                              onClick={() => openTab(item.targetMode!)}
                              className="px-4 py-2 text-xs font-bold text-[#181412] bg-[#F8F6F1] hover:bg-stone-200/70 border border-stone-200 rounded-xl transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
                            >
                              {item.ctaLabel}
                            </button>
                          )}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </div>
          </section>

          {/* MAIN WORKSPACE: STEP-BY-STEP CARDS (ONE OPEN CARD, OTHERS COLLAPSED & EXPANDABLE) */}
          <section id="participate" className="max-w-3xl mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ duration: 0.45, ease: EASE_OUT }}
              className="bg-white border border-stone-200/85 rounded-3xl p-5 sm:p-8 shadow-[0_24px_56px_-24px_rgba(24,20,18,0.12)] space-y-4"
            >
              {/* Workspace Header: Mode switcher before login OR Progress bar after login */}
              {!cabinet ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#F2EEE7] rounded-2xl">
                    {(
                      [
                        ['register', 'Участвовать по шагам'],
                        ['cabinet', 'Уже записался · вход по PIN'],
                      ] as const
                    ).map(([mode, label]) => {
                      const isActive = activeMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setActiveMode(mode)}
                          className={`relative py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap z-10 truncate ${
                            isActive ? 'text-[#181412]' : 'text-[#5E554F] hover:text-[#181412]'
                          }`}
                        >
                          {isActive && (
                            <motion.span
                              layoutId="workspace-mode-pill"
                              transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                              className="absolute inset-0 bg-white rounded-xl shadow-xs -z-10"
                            />
                          )}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-3 pb-3 border-b border-stone-100">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm sm:text-base font-extrabold text-[#181412]">
                        {cabinet.participant.nick} ·{' '}
                        {getDistrictMeta(cabinet.participant.district).shortName} ·{' '}
                        {getHouseName(cabinet.participant.building)}, подъезд{' '}
                        {cabinet.participant.entrance}
                      </div>
                      <div className="text-xs text-[#5E554F] tabular-nums">
                        PIN:{' '}
                        <span className="font-mono font-bold text-[#181412]">
                          {cabinet.participant.pinCode}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          Выполнено {completedStepsCount} из {totalStepsCount} шагов
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleLogoutCabinet}
                      className="text-xs font-semibold text-[#5E554F] hover:text-[#181412]"
                    >
                      Сменить участника
                    </button>
                  </div>

                  {/* Spring Progress Bar */}
                  <div className="h-1.5 w-full bg-[#EFEAE2] rounded-full overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: Math.max(0.08, progressRatio) }}
                      transition={{ type: 'spring', stiffness: 260, damping: 28 }}
                      className="h-full bg-[#166544] origin-left rounded-full"
                    />
                  </div>
                </div>
              )}

              <AnimatePresence mode="wait">
                {!cabinet && activeMode === 'cabinet' ? (
                  <motion.form
                    key="tab-login"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22, ease: EASE_OUT }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      performLookup(loginNick, loginPin);
                    }}
                    className="space-y-4 pt-1"
                  >
                    <p className="text-xs sm:text-sm text-[#5E554F]">
                      Введите имя (или @ник) из заявки и 4 цифры PIN-кода, чтобы продолжить с
                      текущего шага.
                    </p>

                    {lookupError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                        {lookupError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#181412] mb-1">
                          Имя или @ник
                        </label>
                        <input
                          type="text"
                          required
                          value={loginNick}
                          onChange={(e) => setLoginNick(e.target.value)}
                          placeholder="Анна И. или @ivan"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63348]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#181412] mb-1">
                          PIN (4 цифры)
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            required
                            maxLength={6}
                            value={loginPin}
                            onChange={(e) => setLoginPin(e.target.value)}
                            placeholder="1234"
                            className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-[#F8F6F1] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63348]"
                          />
                        </div>
                      </div>
                    </div>

                    <motion.button
                      type="submit"
                      disabled={lookupBusy}
                      whileHover={{ y: -1 }}
                      whileTap={{ scale: 0.985 }}
                      className="w-full py-3 text-sm font-bold text-white bg-[#181412] hover:bg-black rounded-2xl transition-colors"
                    >
                      {lookupBusy ? 'Открываем...' : 'Войти и продолжить'}
                    </motion.button>

                    <div className="pt-2 border-t border-stone-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[#5E554F]">Забыли PIN-код?</span>
                        <button
                          type="button"
                          onClick={handleRemindPin}
                          disabled={remindBusy}
                          className="text-xs font-bold text-[#D63348] hover:underline disabled:opacity-50"
                        >
                          {remindBusy ? 'Отправляем...' : 'Напомнить в Telegram / MAX'}
                        </button>
                      </div>
                      {remindStatus && (
                        <div
                          className={`p-2.5 rounded-xl text-xs ${
                            remindStatus.ok
                              ? 'bg-[#F2FBF6] border border-[#CBEBD9] text-[#145339]'
                              : 'bg-amber-50 border border-amber-200 text-amber-900'
                          }`}
                        >
                          {remindStatus.text}
                        </div>
                      )}
                    </div>
                  </motion.form>
                ) : (
                  /* UNIFIED STEP-BY-STEP CARDS FLOW (Step 1 Registration -> Step 2 Bot -> Step 3 Pairing -> Step 4 Santa -> Step 5 Your Gift) */
                  <motion.div
                    key="steps-flow"
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.24, ease: EASE_OUT }}
                    className="space-y-3"
                  >
                    <AnimatePresence>
                      {actionMsg && (
                        <motion.div
                          initial={{ opacity: 0, y: -6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          className={`p-3 rounded-xl text-xs font-medium border ${
                            actionMsg.ok
                              ? 'bg-[#F2FBF6] border-[#CBEBD9] text-[#145339]'
                              : 'bg-red-50 border-red-200 text-red-800'
                          }`}
                        >
                          {actionMsg.text}
                        </motion.div>
                      )}
                    </AnimatePresence>

                    {isExcluded && (
                      <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
                        <div className="font-bold">
                          Участие в игре аннулировано организатором
                        </div>
                        <p className="leading-relaxed">
                          Подарок вашему соседу не был заказан и отмечен до {ORDER_DEADLINE_LABEL}.
                          Доступ к получению подарка закрыт. Если произошла ошибка, напишите{' '}
                          <span className="font-mono font-semibold">@mondarink</span>.
                        </p>
                      </div>
                    )}

                    {/* STEP CARD 1: Registration / Participant Profile */}
                    {(() => {
                      const open = isStepExpanded('step1');
                      return (
                        <motion.div
                          layout
                          transition={{ duration: 0.25, ease: EASE_OUT }}
                          className={`rounded-2xl border overflow-hidden transition-colors ${
                            step1Phase === 'completed'
                              ? 'bg-[#F3FAF6] border-[#CBEBD9]'
                              : 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-16px_rgba(214,51,72,0.28)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleStep('step1')}
                            aria-expanded={open}
                            className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {step1Phase === 'completed' ? (
                                <CheckCircle2 className="w-4 h-4 text-[#166544] shrink-0" />
                              ) : (
                                <Gift className="w-4 h-4 text-[#D63348] shrink-0" />
                              )}
                              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-bold text-[#181412]">
                                  Шаг 1. Анкета участника
                                </span>
                                <span className="text-xs text-[#5E554F]">
                                  {cabinet
                                    ? `· Выполнено (${cabinet.participant.nick}, ${getHouseName(cabinet.participant.building)})`
                                    : '· Активно сейчас'}
                                </span>
                              </div>
                            </div>

                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                              <span className="hidden sm:inline">
                                {open ? 'Свернуть' : 'Открыть'}
                              </span>
                              <motion.span
                                animate={{ rotate: open ? 180 : 0 }}
                                transition={{ duration: 0.2 }}
                                className="inline-flex"
                              >
                                <ChevronDown className="w-4 h-4" />
                              </motion.span>
                            </span>
                          </button>

                          <AnimatePresence initial={false}>
                            {open && (
                              <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2, ease: EASE_OUT }}
                                className="px-4 sm:px-5 pb-5 pt-3 border-t border-stone-200/60 bg-white/85"
                              >
                                {cabinet ? (
                                  <div className="space-y-3 text-xs text-[#5E554F]">
                                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F8F6F1] border border-stone-200/80 rounded-xl px-3.5 py-2.5">
                                      <div>
                                        Ваш PIN для входа:{' '}
                                        <strong className="font-mono text-sm text-[#181412] tabular-nums">
                                          {cabinet.participant.pinCode}
                                        </strong>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          copyValue(cabinet.participant.pinCode, 'cabpin')
                                        }
                                        className="inline-flex items-center gap-1 font-semibold text-[#166544]"
                                      >
                                        {copiedKey === 'cabpin' ? (
                                          <Check className="w-3.5 h-3.5" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                        {copiedKey === 'cabpin' ? 'Скопировано' : 'Копировать PIN'}
                                      </button>
                                    </div>
                                    <div>
                                      <strong className="text-[#181412]">Интересы:</strong>{' '}
                                      {cabinet.participant.interests}
                                    </div>
                                    <div>
                                      <strong className="text-[#181412]">Пожелания:</strong>{' '}
                                      {cabinet.participant.wishes}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="space-y-4">
                                    <div>
                                      <label className="block text-xs font-semibold text-[#181412] mb-1.5">
                                        Выберите свой район
                                      </label>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        {DISTRICT_IDS.map((dId) => {
                                          const meta = getDistrictMeta(dId);
                                          const isSelected = regDistrict === dId;
                                          const districtOpen =
                                            stats.districts?.[dId]?.registrationOpen ??
                                            stats.registrationOpen;
                                          return (
                                            <motion.button
                                              key={dId}
                                              type="button"
                                              whileTap={{ scale: 0.985 }}
                                              onClick={() => handleDistrictChange(dId)}
                                              className={`p-3 rounded-xl border text-left transition-colors ${
                                                isSelected
                                                  ? 'border-[#D63348] bg-[#D63348]/8 shadow-xs'
                                                  : 'border-stone-200 bg-[#F8F6F1] hover:border-stone-300'
                                              }`}
                                            >
                                              <div className="flex items-center justify-between gap-2">
                                                <span
                                                  className={`text-xs sm:text-sm font-bold ${
                                                    isSelected
                                                      ? 'text-[#D63348]'
                                                      : 'text-[#181412]'
                                                  }`}
                                                >
                                                  {meta.name}
                                                </span>
                                                {!districtOpen && (
                                                  <span className="text-[10px] font-semibold text-[#5E554F]">
                                                    запись закрыта
                                                  </span>
                                                )}
                                              </div>
                                              <div className="text-[11px] text-[#5E554F] mt-0.5">
                                                {dId === 'svetly'
                                                  ? '7 домов · круг Светлого'
                                                  : '26 домов (включая Подзолкова 19, 21)'}
                                              </div>
                                            </motion.button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    {!regDistrictOpen ? (
                                      <div className="py-5 text-sm text-[#5E554F] text-center space-y-3 bg-[#F8F6F1] rounded-2xl px-4">
                                        <p>
                                          Набор участников в районе «{regDistrictMeta.name}» уже
                                          закрыт.
                                        </p>
                                        <button
                                          type="button"
                                          onClick={() => setActiveMode('cabinet')}
                                          className="px-4 py-2 text-xs font-bold text-white bg-[#181412] rounded-xl"
                                        >
                                          Войти по имени и PIN
                                        </button>
                                      </div>
                                    ) : (
                                      <form onSubmit={handleRegister} className="space-y-4">
                                        {regError && (
                                          <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                                            {regError}
                                          </div>
                                        )}

                                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                          <div>
                                            <label className="block text-xs font-semibold text-[#181412] mb-1">
                                              Как вас подписать?
                                            </label>
                                            <input
                                              type="text"
                                              required
                                              value={nick}
                                              onChange={(e) => setNick(e.target.value)}
                                              placeholder="Анна И. или @ivan"
                                              className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63348]"
                                            />
                                            <p className="text-[11px] text-[#5E554F] mt-1">
                                              Можно любое имя (тёзки различаются по дому)
                                            </p>
                                          </div>

                                          <div>
                                            <label className="block text-xs font-semibold text-[#181412] mb-1">
                                              Ваш дом
                                            </label>
                                            <select
                                              value={building}
                                              onChange={(e) =>
                                                handleBuildingChange(Number(e.target.value))
                                              }
                                              className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl"
                                            >
                                              {regHouses.map((h) => (
                                                <option key={h.id} value={h.id}>
                                                  {h.name}
                                                </option>
                                              ))}
                                            </select>
                                          </div>

                                      <div>
                                        <label className="block text-xs font-semibold text-[#181412] mb-1">
                                          Подъезд
                                        </label>
                                        <select
                                          value={entrance}
                                          onChange={(e) => setEntrance(Number(e.target.value))}
                                          className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl"
                                        >
                                          {Array.from(
                                            { length: maxEntrances },
                                            (_, idx) => idx + 1,
                                          ).map((ent) => (
                                            <option key={ent} value={ent}>
                                              Подъезд {ent}
                                            </option>
                                          ))}
                                        </select>
                                      </div>
                                    </div>

                                    <div>
                                      <label className="block text-xs font-semibold text-[#181412] mb-1.5">
                                        Куда присылать уведомления и код?
                                      </label>
                                      <div className="grid grid-cols-2 gap-2.5">
                                        <motion.button
                                          type="button"
                                          whileTap={{ scale: 0.98 }}
                                          onClick={() => setPreferredMessenger('telegram')}
                                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                                            preferredMessenger === 'telegram'
                                              ? 'border-[#181412] bg-[#181412] text-white'
                                              : 'border-stone-200 bg-[#F8F6F1] text-[#5E554F] hover:text-[#181412]'
                                          }`}
                                        >
                                          <Send className="w-3.5 h-3.5" />
                                          Telegram
                                        </motion.button>
                                        <motion.button
                                          type="button"
                                          whileTap={{ scale: 0.98 }}
                                          onClick={() => setPreferredMessenger('max')}
                                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                                            preferredMessenger === 'max'
                                              ? 'border-[#5B5CE6] bg-[#5B5CE6] text-white'
                                              : 'border-stone-200 bg-[#F8F6F1] text-[#5E554F] hover:text-[#181412]'
                                          }`}
                                        >
                                          <MessageCircle className="w-3.5 h-3.5" />
                                          MAX
                                        </motion.button>
                                      </div>
                                    </div>

                                    <div>
                                      <label className="block text-xs font-semibold text-[#181412] mb-1">
                                        Что вы любите? (подсказка вашему Санте)
                                      </label>
                                      <input
                                        type="text"
                                        required
                                        value={interests}
                                        onChange={(e) => setInterests(e.target.value)}
                                        placeholder="Выберите ниже в 1 касание или напишите своё"
                                        className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63348]"
                                      />
                                      <div className="flex flex-wrap gap-1.5 mt-2">
                                        {INTEREST_PRESETS.map((preset) => {
                                          const active = interests
                                            .split(',')
                                            .map((s) => s.trim().toLowerCase())
                                            .includes(preset.toLowerCase());
                                          return (
                                            <button
                                              key={preset}
                                              type="button"
                                              onClick={() => toggleInterestPreset(preset)}
                                              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                                                active
                                                  ? 'bg-[#D63348] text-white border-[#D63348]'
                                                  : 'bg-[#F8F6F1] text-[#5E554F] border-stone-200 hover:border-stone-300 hover:text-[#181412]'
                                              }`}
                                            >
                                              {active ? `✓ ${preset}` : `+ ${preset}`}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>

                                    <div>
                                      <label className="block text-xs font-semibold text-[#181412] mb-1">
                                        Пожелания или аллергия{' '}
                                        <span className="font-normal text-[#5E554F]">
                                          (необязательно)
                                        </span>
                                      </label>
                                      <textarea
                                        rows={2}
                                        value={wishes}
                                        onChange={(e) => setWishes(e.target.value)}
                                        placeholder="Например: без орехов и горького шоколада (можно оставить пустым)"
                                        className="w-full px-3.5 py-2.5 text-sm bg-[#F8F6F1] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D63348]"
                                      />
                                    </div>

                                    <div className="space-y-2.5 pt-1">
                                      <label className="flex items-start gap-2.5 text-xs text-[#5E554F] cursor-pointer">
                                        <input
                                          type="checkbox"
                                          required
                                          checked={consentGiven}
                                          onChange={(e) => setConsentGiven(e.target.checked)}
                                          className="mt-0.5 h-4 w-4 rounded border-stone-300 text-[#D63348]"
                                        />
                                        <span>
                                          Подтверждаю, что до {ORDER_DEADLINE_LABEL} закажу подарок
                                          (800–1000 ₽) на WB/Ozon и нажму «Я заказал» (иначе участие
                                          аннулируется {AUTO_EXCLUDE_DEADLINE_LABEL}). После Нового
                                          года анкеты удаляются.
                                        </span>
                                      </label>
                                    </div>

                                        <motion.button
                                          type="submit"
                                          disabled={regBusy}
                                          whileHover={{ y: -1 }}
                                          whileTap={{ scale: 0.985 }}
                                          className="w-full py-3.5 text-sm font-bold text-white bg-[#D63348] hover:bg-[#BD2438] disabled:opacity-50 rounded-2xl transition-colors shadow-[0_12px_28px_-12px_rgba(214,51,72,0.55)]"
                                        >
                                          {regBusy ? 'Сохраняем заявку...' : 'Готово — перейти к Шагу 2'}
                                        </motion.button>
                                      </form>
                                    )}
                                  </div>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })()}

                    {/* STEP CARD 2: Link Messenger */}
                    {(() => {
                      const open = isStepExpanded('step2');
                      return (
                        <motion.div
                          layout
                          transition={{ duration: 0.25, ease: EASE_OUT }}
                          className={`rounded-2xl border overflow-hidden transition-colors ${
                            step2Phase === 'completed'
                              ? 'bg-[#F3FAF6] border-[#CBEBD9]'
                              : step2Phase === 'active' || open
                                ? 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-16px_rgba(214,51,72,0.28)]'
                                : 'bg-[#F8F6F1]/90 border-stone-200/85'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleStep('step2')}
                            aria-expanded={open}
                            className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {step2Phase === 'completed' ? (
                                <CheckCircle2 className="w-4 h-4 text-[#166544] shrink-0" />
                              ) : step2Phase === 'active' ? (
                                <Bell className="w-4 h-4 text-[#D63348] shrink-0" />
                              ) : (
                                <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                              )}
                              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-bold text-[#181412]">
                                  Шаг 2. Подключить бота
                                </span>
                                <span className="text-xs text-[#5E554F]">
                                  {step2Phase === 'completed'
                                    ? `· Выполнено (${linkedMessengerText})`
                                    : step2Phase === 'active'
                                      ? '· Активно сейчас'
                                      : '· Откроется сразу после Шага 1'}
                                </span>
                              </div>
                            </div>

                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                              <span className="hidden sm:inline">
                                {open ? 'Свернуть' : 'Открыть'}
                              </span>
                              <motion.span
                                animate={{ rotate: open ? 180 : 0 }}
                                transition={{ duration: 0.2 }}
                                className="inline-flex"
                              >
                                <ChevronDown className="w-4 h-4" />
                              </motion.span>
                            </span>
                          </button>

                          <AnimatePresence initial={false}>
                            {open && (
                              <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2, ease: EASE_OUT }}
                                className="px-4 sm:px-5 pb-4 pt-2 border-t border-stone-200/60 bg-white/75 space-y-3"
                              >
                                {!cabinet ? (
                                  <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                    <Lock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                    <div>
                                      <div className="font-semibold text-[#181412]">
                                        Откроется сразу после отправки анкеты (Шаг 1)
                                      </div>
                                      <p className="mt-0.5">
                                        После сохранения анкеты здесь появятся кнопки Telegram и MAX
                                        с вашим личным токеном — просто нажмите «Запустить» (Start).
                                      </p>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="text-xs text-[#5E554F] leading-relaxed">
                                        {isAnyMessengerLinked
                                          ? `Подключён ${linkedMessengerText}. Все уведомления о жеребьёвке и кодах выдачи придут туда.`
                                          : 'Нажмите кнопку Telegram или MAX и нажмите «Start» («Запустить»). После этого откроются следующие шаги.'}
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          performLookup(
                                            cabinet.participant.nick,
                                            cabinet.participant.pinCode,
                                          )
                                        }
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 rounded-lg hover:bg-stone-100 shrink-0"
                                      >
                                        <RefreshCw className="w-3.5 h-3.5" />
                                        Проверить
                                      </button>
                                    </div>

                                    <div className="flex flex-wrap gap-2">
                                      {cabinet.settings.telegramBotUsername ? (
                                        <a
                                          href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#181412] hover:bg-black rounded-xl"
                                        >
                                          <Send className="w-3.5 h-3.5" />
                                          {cabinet.participant.telegramConnected
                                            ? 'Открыть Telegram'
                                            : 'Подключить Telegram'}
                                        </a>
                                      ) : (
                                        <span className="px-3 py-2 text-xs bg-[#F8F6F1] border border-stone-200 rounded-xl text-[#5E554F]">
                                          Telegram-бот подключается...
                                        </span>
                                      )}

                                      {cabinet.settings.maxBotUsername && (
                                        <a
                                          href={`https://max.ru/${cabinet.settings.maxBotUsername}?start=${cabinet.participant.linkToken}`}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#5B5CE6] hover:bg-[#4B4CD6] rounded-xl"
                                        >
                                          <MessageCircle className="w-3.5 h-3.5" />
                                          {cabinet.participant.maxConnected
                                            ? 'Открыть MAX'
                                            : 'Подключить MAX'}
                                        </a>
                                      )}
                                    </div>

                                    {cabinet.participant.telegramConnected &&
                                      cabinet.participant.maxConnected && (
                                        <div className="flex items-center gap-2 text-xs text-[#5E554F] pt-1">
                                          <span>Основной канал:</span>
                                          <button
                                            type="button"
                                            onClick={() => handleSwitchMessenger('telegram')}
                                            className={`px-2.5 py-1 rounded-lg font-semibold ${
                                              cabinet.participant.preferredMessenger === 'telegram'
                                                ? 'bg-[#181412] text-white'
                                                : 'bg-[#F8F6F1] border border-stone-200 text-[#5E554F]'
                                            }`}
                                          >
                                            Telegram
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleSwitchMessenger('max')}
                                            className={`px-2.5 py-1 rounded-lg font-semibold ${
                                              cabinet.participant.preferredMessenger === 'max'
                                                ? 'bg-[#5B5CE6] text-white'
                                                : 'bg-[#F8F6F1] border border-stone-200 text-[#5E554F]'
                                            }`}
                                          >
                                            MAX
                                          </button>
                                        </div>
                                      )}
                                  </>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })()}

                    {/* STEP CARD 3: Pairing */}
                    {(() => {
                      const open = isStepExpanded('step3');
                      return (
                        <motion.div
                          layout
                          transition={{ duration: 0.25, ease: EASE_OUT }}
                          className={`rounded-2xl border overflow-hidden transition-colors ${
                            step3Phase === 'completed'
                              ? 'bg-[#F3FAF6] border-[#CBEBD9]'
                              : open
                                ? 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-16px_rgba(214,51,72,0.22)]'
                                : 'bg-[#F8F6F1]/90 border-stone-200/85'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => toggleStep('step3')}
                            aria-expanded={open}
                            className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {step3Phase === 'completed' ? (
                                <CheckCircle2 className="w-4 h-4 text-[#166544] shrink-0" />
                              ) : (
                                <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0" />
                              )}
                              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-bold text-[#181412]">
                                  Шаг 3. Жеребьёвка
                                </span>
                                <span className="text-xs text-[#5E554F] tabular-nums">
                                  {step3Phase === 'completed'
                                    ? rec
                                      ? `· Выполнено (дарите ${rec.nick})`
                                      : '· Выполнено'
                                    : !cabinet || !isAnyMessengerLinked
                                      ? `· После Шага 2 · ${pairingCountdownText}`
                                      : `· ${pairingCountdownText}`}
                                </span>
                              </div>
                            </div>

                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                              <span className="hidden sm:inline">
                                {open ? 'Свернуть' : 'Открыть'}
                              </span>
                              <motion.span
                                animate={{ rotate: open ? 180 : 0 }}
                                transition={{ duration: 0.2 }}
                                className="inline-flex"
                              >
                                <ChevronDown className="w-4 h-4" />
                              </motion.span>
                            </span>
                          </button>

                          <AnimatePresence initial={false}>
                            {open && (
                              <motion.div
                                initial={{ opacity: 0, y: -6 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.2, ease: EASE_OUT }}
                                className="px-4 sm:px-5 pb-4 pt-2.5 border-t border-stone-200/60 bg-white/65"
                              >
                                {!cabinet || !isAnyMessengerLinked ? (
                                  <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                    <Lock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                    <div>
                                      <div className="font-semibold text-[#181412]">
                                        Откроется после Шага 2 · {pairingCountdownText}
                                      </div>
                                      <p className="mt-0.5">
                                        11 декабря система распределит пары и пришлёт имя соседа с
                                        пожеланиями в ваш мессенджер и сюда.
                                      </p>
                                    </div>
                                  </div>
                                ) : rec ? (
                                  <div className="space-y-1.5">
                                    <div className="text-xs text-[#5E554F]">
                                      Вы дарите подарок соседу:
                                    </div>
                                    <div className="text-base font-bold text-[#181412]">
                                      {rec.nick} · {getHouseName(rec.building)}, подъезд{' '}
                                      {rec.entrance}
                                    </div>
                                    <div className="text-xs text-[#181412]">
                                      <strong>Любит:</strong> {rec.interests}
                                    </div>
                                    <div className="text-xs text-[#181412]">
                                      <strong>Пожелания:</strong> {rec.wishes}
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-start gap-3 text-xs text-[#5E554F]">
                                    <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                    <div>
                                      <div className="font-bold text-[#181412] tabular-nums">
                                        {pairingCountdownText}
                                      </div>
                                      <p className="mt-0.5">
                                        Бот подключён! 11 декабря система случайным образом подберёт
                                        вам соседа и пришлёт уведомление.
                                      </p>
                                    </div>
                                  </div>
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </motion.div>
                      );
                    })()}

                    {/* STEP CARD 4: Santa Ordering & Code Transfer */}
                    {step4Visible &&
                      (() => {
                        const open = isStepExpanded('step4');
                        const subStepHint = !cabinet || !isAnyMessengerLinked
                          ? 'Откроется после жеребьёвки 11 декабря'
                          : !rec
                            ? pairingCountdownText
                            : rec.giftStatus === 'pending' || rec.giftStatus === 'issue'
                              ? 'Оформите заказ на WB / Ozon'
                              : rec.giftStatus === 'ordered'
                                ? 'Отметьте прибытие заказа в ПВЗ'
                                : rec.giftStatus === 'arrived_pvz'
                                  ? 'Ждём выбор дня от соседа'
                                  : rec.giftStatus === 'pickup_day_chosen'
                                    ? isSendCodeDayReached
                                      ? 'Отправьте код выдачи сегодня'
                                      : `Откроется ${rec.pickupDayLabel}`
                                    : rec.giftStatus === 'code_sent'
                                      ? 'Код отправлен получателю'
                                      : `Выполнено (вручён ${rec.nick})`;

                        return (
                          <motion.div
                            layout
                            transition={{ duration: 0.25, ease: EASE_OUT }}
                            className={`rounded-2xl border overflow-hidden transition-colors ${
                              step4Phase === 'completed'
                                ? 'bg-[#F3FAF6] border-[#CBEBD9]'
                                : step4Phase === 'active' || open
                                  ? 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-16px_rgba(214,51,72,0.28)]'
                                  : 'bg-[#F8F6F1]/90 border-stone-200/85'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleStep('step4')}
                              aria-expanded={open}
                              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {step4Phase === 'completed' ? (
                                  <CheckCircle2 className="w-4 h-4 text-[#166544] shrink-0" />
                                ) : step4Phase === 'active' ? (
                                  <ShoppingBag className="w-4 h-4 text-[#D63348] shrink-0" />
                                ) : (
                                  <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                                )}
                                <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="text-sm font-bold text-[#181412]">
                                    Шаг 4. Заказ WB / Ozon и код соседу
                                  </span>
                                  <span className="text-xs text-[#5E554F] tabular-nums">
                                    · {subStepHint}
                                  </span>
                                </div>
                              </div>

                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                                <span className="hidden sm:inline">
                                  {open ? 'Свернуть' : 'Открыть'}
                                </span>
                                <motion.span
                                  animate={{ rotate: open ? 180 : 0 }}
                                  transition={{ duration: 0.2 }}
                                  className="inline-flex"
                                >
                                  <ChevronDown className="w-4 h-4" />
                                </motion.span>
                              </span>
                            </button>

                            <AnimatePresence initial={false}>
                              {open && (
                                <motion.div
                                  initial={{ opacity: 0, y: -6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -4 }}
                                  transition={{ duration: 0.2, ease: EASE_OUT }}
                                  className="px-4 sm:px-5 pb-5 pt-3 border-t border-stone-200/60 bg-white/80 space-y-3"
                                >
                                  {!cabinet || !isAnyMessengerLinked || !rec ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                      <CalendarClock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-semibold text-[#181412]">
                                          {!cabinet || !isAnyMessengerLinked
                                            ? 'Откроется после жеребьёвки 11 декабря'
                                            : `${pairingCountdownText} — сразу после жеребьёвки`}
                                        </div>
                                        <p className="mt-0.5">
                                          После 11 декабря вы увидите пожелания соседа и сможете
                                          выбрать WB ({getDistrictPvzSummary('wb', activeDistrict)}) или Ozon (
                                          {getDistrictPvzSummary('ozon', activeDistrict)}).
                                        </p>
                                      </div>
                                    </div>
                                  ) : (
                                    <>
                                      <div className="p-3 bg-[#F8F6F1] rounded-xl text-xs text-[#5E554F] space-y-0.5">
                                        <div className="font-bold text-[#181412]">
                                          Для {rec.nick} ({getDistrictMeta(rec.district).shortName} ·{' '}
                                          {getHouseName(rec.building)}, под. {rec.entrance})
                                        </div>
                                        <div>
                                          <strong>Любит:</strong> {rec.interests}
                                        </div>
                                        <div>
                                          <strong>Пожелания:</strong> {rec.wishes}
                                        </div>
                                      </div>

                                      {isExcluded ? (
                                        <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900">
                                          Ваше участие аннулировано организатором за пропуск срока заказа — действия недоступны.
                                        </div>
                                      ) : rec.giftStatus === 'pending' ||
                                      rec.giftStatus === 'issue' ? (
                                        <div className="space-y-3">
                                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1 leading-relaxed">
                                            <div className="font-bold">
                                              Важно: закажите до {ORDER_DEADLINE_LABEL} и нажмите «Я заказал подарок!»
                                            </div>
                                            <div>
                                              • Пока вы не отметите заказ кнопкой ниже, получение вашего собственного подарка на Шаге 5 заблокировано.
                                            </div>
                                            <div>
                                              • Крайний авто-срез — {AUTO_EXCLUDE_DEADLINE_LABEL}: не заказавших система автоматически удаляет из круга, а их входящий подарок переносит тому, кому они должны были дарить.
                                            </div>
                                          </div>

                                          <div className="text-xs text-[#5E554F] leading-relaxed space-y-1">
                                            <div>
                                              • Бюджет подарка — <strong>от 800 до 1000 ₽</strong>, с{' '}
                                              <strong>быстрой доставкой по РФ</strong> (чтобы приехало
                                              до 27 декабря, не из-за границы!).
                                            </div>
                                            <div>
                                              • Выбирайте ПВЗ района {getDistrictMeta(rec.district).shortName}, где у вас{' '}
                                              <strong>нет ваших личных заказов</strong> (для WB:{' '}
                                              {getDistrictPvzSummary('wb', rec.district)}; для Ozon:{' '}
                                              {getDistrictPvzSummary('ozon', rec.district)}) — на выдаче по
                                              одному коду выдают все готовые посылки, и так вы точно
                                              не передадите свои покупки.
                                            </div>
                                          </div>

                                          <div className="grid grid-cols-2 gap-2">
                                            {(
                                              [
                                                ['wb', 'Wildberries'],
                                                ['ozon', 'Ozon'],
                                              ] as const
                                            ).map(([mp, label]) => (
                                              <button
                                                key={mp}
                                                type="button"
                                                onClick={() => {
                                                  setSelectedMp(mp);
                                                  const allowed = getAllowedPvzAddresses(
                                                    mp,
                                                    rec.district,
                                                  );
                                                  if (!allowed.includes(selectedPvz)) {
                                                    setSelectedPvz('');
                                                  }
                                                }}
                                                className={`py-2.5 px-3 text-xs font-bold rounded-xl border transition-colors ${
                                                  selectedMp === mp
                                                    ? 'border-[#181412] bg-[#181412] text-white'
                                                    : 'border-stone-200 bg-[#F8F6F1] text-[#181412]'
                                                }`}
                                              >
                                                {label}
                                              </button>
                                            ))}
                                          </div>

                                          {!selectedMp ? (
                                            <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 text-xs text-[#5E554F]">
                                              Сначала выберите Wildberries или Ozon выше, чтобы увидеть доступные ПВЗ района {getDistrictMeta(rec.district).shortName}.
                                            </div>
                                          ) : (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                              {getAllowedPvzAddresses(selectedMp, rec.district).map((addr) => (
                                                <button
                                                  key={addr}
                                                  type="button"
                                                  onClick={() => setSelectedPvz(addr)}
                                                  className={`py-2.5 px-3 text-xs font-semibold rounded-xl border text-left flex items-center gap-2 transition-colors ${
                                                    selectedPvz === addr
                                                      ? 'border-[#D63348] bg-[#D63348]/10 text-[#D63348]'
                                                      : 'border-stone-200 bg-white text-[#181412]'
                                                  }`}
                                                >
                                                  <MapPin className="w-3.5 h-3.5 shrink-0" />
                                                  <span>{addr}</span>
                                                </button>
                                              ))}
                                            </div>
                                          )}

                                          <motion.button
                                            type="button"
                                            whileTap={{ scale: 0.985 }}
                                            disabled={actionBusy || !selectedMp || !selectedPvz}
                                            onClick={() =>
                                              callGiftApi(
                                                '/api/public/gift/ordered',
                                                {
                                                  marketplace: selectedMp,
                                                  pvzAddress: selectedPvz,
                                                },
                                                'Отметили заказ и сообщили вашему получателю! Шаг 5 разблокирован.',
                                              )
                                            }
                                            className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#D63348] hover:bg-[#BD2438] disabled:opacity-40 rounded-xl transition-colors"
                                          >
                                            {actionBusy ? 'Сохраняем...' : 'Я заказал подарок!'}
                                          </motion.button>
                                        </div>
                                      ) : rec.giftStatus === 'ordered' ? (
                                        <div className="space-y-3">
                                          <div className="text-xs text-[#5E554F]">
                                            Заказ оформлен:{' '}
                                            <strong className="text-[#181412]">
                                              {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                              {rec.orderPvzAddress}
                                            </strong>
                                            . Когда в приложении появится статус «Готов к выдаче»,
                                            нажмите:
                                          </div>
                                          <motion.button
                                            type="button"
                                            whileTap={{ scale: 0.985 }}
                                            disabled={actionBusy}
                                            onClick={() =>
                                              callGiftApi(
                                                '/api/public/gift/arrived',
                                                {},
                                                'Сообщили получателю! Ждём, когда он выберет день.',
                                              )
                                            }
                                            className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#181412] hover:bg-black disabled:opacity-50 rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                                          >
                                            <Package className="w-4 h-4" />
                                            Подарок приехал в ПВЗ
                                          </motion.button>
                                        </div>
                                      ) : rec.giftStatus === 'arrived_pvz' ? (
                                        <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                          <Clock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                          <div>
                                            <div className="font-semibold text-[#181412]">
                                              Форма отправки кода откроется, когда сосед выберет день
                                            </div>
                                            <p className="mt-0.5">
                                              Подарок уже в ПВЗ (
                                              {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                              {rec.orderPvzAddress}). Мы уже спросили у соседа,
                                              когда он пойдёт забирать.
                                            </p>
                                          </div>
                                        </div>
                                      ) : rec.giftStatus === 'pickup_day_chosen' ? (
                                        !isSendCodeDayReached ? (
                                          <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                            <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                            <div>
                                              <div className="font-bold text-[#181412]">
                                                Откроется в выбранный день: {rec.pickupDayLabel}
                                              </div>
                                              <p className="mt-0.5">
                                                Код WB/Ozon действует один день, поэтому утром
                                                выбранного дня мы пришлём вам напоминание и откроем
                                                поле отправки кода.
                                              </p>
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="space-y-3">
                                            <div className="text-xs font-bold text-[#181412]">
                                              Выбранный день ({rec.pickupDayLabel}) наступил!
                                              Отправьте код выдачи (цифры и/или скриншот QR):
                                            </div>

                                            <input
                                              type="text"
                                              value={codeInput}
                                              onChange={(e) => setCodeInput(e.target.value)}
                                              placeholder="Цифры кода выдачи (например, 48192)"
                                              className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F8F6F1] border border-stone-200 rounded-xl"
                                            />

                                            <div className="flex flex-wrap items-center gap-3">
                                              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 rounded-xl cursor-pointer hover:bg-stone-100">
                                                <ImagePlus className="w-4 h-4 text-[#D63348]" />
                                                <span>
                                                  {qrPreview
                                                    ? 'Скриншот QR прикреплён'
                                                    : 'Прикрепить фото QR'}
                                                </span>
                                                <input
                                                  type="file"
                                                  accept="image/*"
                                                  onChange={handleQrFileSelect}
                                                  className="hidden"
                                                />
                                              </label>
                                              {qrPreview && (
                                                <button
                                                  type="button"
                                                  onClick={() => setQrPreview(null)}
                                                  className="text-xs text-red-700 hover:underline"
                                                >
                                                  Убрать фото
                                                </button>
                                              )}
                                            </div>

                                            {qrPreview && (
                                              <img
                                                src={qrPreview}
                                                alt="Предпросмотр QR-кода"
                                                className="max-h-40 rounded-xl border border-stone-200"
                                              />
                                            )}

                                            <motion.button
                                              type="button"
                                              whileTap={{ scale: 0.985 }}
                                              disabled={
                                                actionBusy || (!codeInput.trim() && !qrPreview)
                                              }
                                              onClick={async () => {
                                                await callGiftApi(
                                                  '/api/public/gift/send-code',
                                                  { codeText: codeInput, qrImage: qrPreview },
                                                  'Код выдачи отправлен получателю!',
                                                );
                                                setCodeInput('');
                                                setQrPreview(null);
                                              }}
                                              className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#D63348] hover:bg-[#BD2438] disabled:opacity-40 rounded-xl transition-colors"
                                            >
                                              {actionBusy
                                                ? 'Отправляем...'
                                                : 'Отправить код получателю'}
                                            </motion.button>
                                          </div>
                                        )
                                      ) : rec.giftStatus === 'code_sent' ? (
                                        <div className="space-y-3">
                                          <div className="p-3 bg-[#F2FBF6] border border-[#CBEBD9] rounded-xl text-xs text-[#145339]">
                                            Код передан ({rec.pickupCodeText || 'QR-код'},{' '}
                                            {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                            {rec.orderPvzAddress}). Если увидите в приложении
                                            «Получено» — нажмите кнопку ниже:
                                          </div>

                                          <div className="flex flex-wrap gap-2">
                                            <motion.button
                                              type="button"
                                              whileTap={{ scale: 0.98 }}
                                              disabled={actionBusy}
                                              onClick={() =>
                                                callGiftApi(
                                                  '/api/public/gift/picked-up',
                                                  { role: 'santa' },
                                                  'Подарок отмечен как вручённый! С наступающим!',
                                                )
                                              }
                                              className="px-4 py-2.5 text-xs font-bold text-white bg-[#166544] hover:bg-[#145339] rounded-xl"
                                            >
                                              Заказ уже забрали (в WB/Ozon)
                                            </motion.button>
                                            <button
                                              type="button"
                                              onClick={() => setShowResendForm(!showResendForm)}
                                              className="px-4 py-2.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 rounded-xl"
                                            >
                                              {showResendForm ? 'Скрыть' : 'Отправить новый код'}
                                            </button>
                                          </div>

                                          {showResendForm && (
                                            <div className="p-3 bg-[#F8F6F1] border border-stone-200 rounded-xl space-y-2.5">
                                              <input
                                                type="text"
                                                value={codeInput}
                                                onChange={(e) => setCodeInput(e.target.value)}
                                                placeholder="Новый код выдачи..."
                                                className="w-full px-3 py-2 text-sm font-mono bg-white border border-stone-200 rounded-xl"
                                              />
                                              <div className="flex flex-wrap items-center gap-2">
                                                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-stone-200 rounded-lg cursor-pointer">
                                                  <ImagePlus className="w-3.5 h-3.5 text-[#D63348]" />
                                                  <span>
                                                    {qrPreview ? 'Фото QR выбрано' : 'Фото QR'}
                                                  </span>
                                                  <input
                                                    type="file"
                                                    accept="image/*"
                                                    onChange={handleQrFileSelect}
                                                    className="hidden"
                                                  />
                                                </label>
                                                <button
                                                  type="button"
                                                  disabled={
                                                    actionBusy || (!codeInput.trim() && !qrPreview)
                                                  }
                                                  onClick={async () => {
                                                    await callGiftApi(
                                                      '/api/public/gift/send-code',
                                                      { codeText: codeInput, qrImage: qrPreview },
                                                      'Свежий код отправлен получателю!',
                                                    );
                                                    setCodeInput('');
                                                    setQrPreview(null);
                                                    setShowResendForm(false);
                                                  }}
                                                  className="px-4 py-1.5 text-xs font-bold text-white bg-[#D63348] rounded-lg disabled:opacity-40"
                                                >
                                                  Отправить
                                                </button>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      ) : (
                                        <div className="text-xs font-semibold text-[#166544]">
                                          Подарок вручён получателю! Спасибо, что порадовали соседа.
                                        </div>
                                      )}
                                    </>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })()}

                    {/* STEP CARD 5: Incoming Gift (Recipient Side) */}
                    {step5Visible &&
                      (() => {
                        const open = isStepExpanded('step5');
                        const step5Hint = !cabinet || !isAnyMessengerLinked
                          ? 'Откроется после жеребьёвки 11 декабря'
                          : isExcluded
                            ? 'Участие аннулировано организатором'
                            : hasUnorderedOutgoing
                              ? 'Заблокировано: сначала закажите подарок на Шаге 4'
                              : !isPaired
                                ? pairingCountdownText
                                : myStatus === 'pending'
                                  ? 'Откроется, когда подарок приедет в ПВЗ'
                                  : myStatus === 'ordered'
                                    ? `Заказан на ${formatMarketplace(cabinet.participant.orderMarketplace)} · ждём ПВЗ`
                                    : myStatus === 'arrived_pvz'
                                      ? 'Подарок в ПВЗ — выберите день'
                                      : myStatus === 'pickup_day_chosen'
                                        ? `Код придёт утром: ${cabinet.participant.pickupDayLabel}`
                                        : myStatus === 'code_sent'
                                          ? 'Код выдачи готов — пора в ПВЗ!'
                                          : myStatus === 'picked_up'
                                            ? 'Выполнено (подарок получен!)'
                                            : 'Ожидает уточнения у организатора';

                        return (
                          <motion.div
                            layout
                            transition={{ duration: 0.25, ease: EASE_OUT }}
                            className={`rounded-2xl border overflow-hidden transition-colors ${
                              step5Phase === 'completed'
                                ? 'bg-[#F3FAF6] border-[#CBEBD9]'
                                : step5Phase === 'active' || open
                                  ? 'bg-white border-[#D63348]/45 shadow-[0_14px_34px_-16px_rgba(214,51,72,0.28)]'
                                  : 'bg-[#F8F6F1]/90 border-stone-200/85'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleStep('step5')}
                              aria-expanded={open}
                              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                {step5Phase === 'completed' ? (
                                  <CheckCircle2 className="w-4 h-4 text-[#166544] shrink-0" />
                                ) : isExcluded || hasUnorderedOutgoing ? (
                                  <Lock className="w-4 h-4 text-[#D63348] shrink-0" />
                                ) : step5Phase === 'active' ? (
                                  <Gift className="w-4 h-4 text-[#D63348] shrink-0" />
                                ) : (
                                  <CalendarClock className="w-4 h-4 text-stone-400 shrink-0" />
                                )}
                                <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className="text-sm font-bold text-[#181412]">
                                    Шаг 5. Ваш подарок от Санты
                                  </span>
                                  <span className="text-xs text-[#5E554F] tabular-nums">
                                    · {step5Hint}
                                  </span>
                                </div>
                              </div>

                              <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#5E554F] shrink-0">
                                <span className="hidden sm:inline">
                                  {open ? 'Свернуть' : 'Открыть'}
                                </span>
                                <motion.span
                                  animate={{ rotate: open ? 180 : 0 }}
                                  transition={{ duration: 0.2 }}
                                  className="inline-flex"
                                >
                                  <ChevronDown className="w-4 h-4" />
                                </motion.span>
                              </span>
                            </button>

                            <AnimatePresence initial={false}>
                              {open && (
                                <motion.div
                                  initial={{ opacity: 0, y: -6 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  exit={{ opacity: 0, y: -4 }}
                                  transition={{ duration: 0.2, ease: EASE_OUT }}
                                  className="px-4 sm:px-5 pb-5 pt-3 border-t border-stone-200/60 bg-white/80 space-y-3"
                                >
                                  {!cabinet || !isAnyMessengerLinked || !isPaired ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                      <CalendarClock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-semibold text-[#181412]">
                                          {!cabinet || !isAnyMessengerLinked
                                            ? 'Откроется после жеребьёвки 11 декабря'
                                            : `${pairingCountdownText} — после жеребьёвки`}
                                        </div>
                                        <p className="mt-0.5">
                                          Когда ваш Санта оформит заказ и он приедет в ПВЗ, вы
                                          выберете удобный день и получите код выдачи прямо сюда и в
                                          бота.
                                        </p>
                                      </div>
                                    </div>
                                  ) : isExcluded ? (
                                    <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-900 space-y-1">
                                      <div className="font-bold">
                                        Получение подарка аннулировано
                                      </div>
                                      <p>
                                        Вы исключены из активного круга, так как подарок соседу не
                                        был заказан до срока ({AUTO_EXCLUDE_DEADLINE_LABEL}), а ваш
                                        входящий подарок перенесён другому участнику. Вопросы —{' '}
                                        <span className="font-mono font-semibold">@mondarink</span>.
                                      </p>
                                    </div>
                                  ) : hasUnorderedOutgoing ? (
                                    <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-950 space-y-2.5">
                                      <div className="flex items-start gap-2">
                                        <Lock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                        <div className="space-y-1">
                                          <div className="font-bold text-sm">
                                            Получение подарка закрыто до вашего заказа соседу
                                          </div>
                                          <p className="leading-relaxed">
                                            {myStatus === 'arrived_pvz' ||
                                            myStatus === 'pickup_day_chosen' ||
                                            myStatus === 'code_sent'
                                              ? 'Ваш подарок уже приехал в ПВЗ! Но выбор дня и код выдачи заблокированы, пока вы не закажете подарок своему соседу и не нажмёте «Я заказал подарок!» на Шаге 4.'
                                              : myStatus === 'ordered'
                                                ? 'Ваш Санта уже оформил заказ для вас! Чтобы разблокировать получение, закажите подарок соседу до 21 декабря и нажмите «Я заказал подарок!» на Шаге 4.'
                                                : `По правилу взаимности сначала закажите подарок соседу (${rec?.nick}) до ${ORDER_DEADLINE_LABEL} и отметьте его на Шаге 4. Иначе участие будет аннулировано организатором.`}
                                          </p>
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setActiveCabinetStepOverride('step4')}
                                        className="w-full py-2.5 px-4 text-xs font-bold text-white bg-[#D63348] hover:bg-[#BD2438] rounded-xl transition-colors"
                                      >
                                        Перейти к Шагу 4 и отметить заказ
                                      </button>
                                    </div>
                                  ) : myStatus === 'pending' ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                      <Clock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-semibold text-[#181412]">
                                          Выбор дня откроется, когда заказ приедет в ПВЗ
                                        </div>
                                        <p className="mt-0.5">
                                          Ваш Тайный Санта уже получил анкету и выбирает подарок!
                                        </p>
                                      </div>
                                    </div>
                                  ) : myStatus === 'ordered' ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                      <Package className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-semibold text-[#181412]">
                                          Подарок едет с{' '}
                                          {formatMarketplace(cabinet.participant.orderMarketplace)}!
                                        </div>
                                        <p className="mt-0.5">
                                          Кнопки выбора дня откроются автоматически, как только
                                          Санта отметит прибытие заказа в ПВЗ.
                                        </p>
                                      </div>
                                    </div>
                                  ) : myStatus === 'arrived_pvz' ? (
                                    <div className="space-y-3">
                                      <p className="text-xs text-[#181412] font-medium">
                                        Подарок приехал в ПВЗ{' '}
                                        <strong>
                                          {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                          · {cabinet.participant.orderPvzAddress}
                                        </strong>
                                        ! Выберите день, когда зайдёте за ним:
                                      </p>
                                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                        {pickupDayOptions.map((opt) => (
                                          <motion.button
                                            key={opt.offsetDays}
                                            type="button"
                                            whileTap={{ scale: 0.98 }}
                                            disabled={actionBusy}
                                            onClick={() =>
                                              callGiftApi(
                                                '/api/public/gift/choose-day',
                                                { offsetDays: opt.offsetDays },
                                                `Записали выбранный день: ${opt.label}!`,
                                              )
                                            }
                                            className="py-2.5 px-3 text-xs font-bold text-[#181412] bg-[#F8F6F1] hover:bg-[#D63348] hover:text-white border border-stone-200 rounded-xl transition-colors"
                                          >
                                            {opt.label}
                                          </motion.button>
                                        ))}
                                      </div>
                                    </div>
                                  ) : myStatus === 'pickup_day_chosen' ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                      <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-bold text-[#181412]">
                                          Код выдачи откроется утром:{' '}
                                          {cabinet.participant.pickupDayLabel}
                                        </div>
                                        <p className="mt-0.5">
                                          ПВЗ:{' '}
                                          {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                          · {cabinet.participant.orderPvzAddress}. Утром этого дня
                                          Санта пришлёт свежий код сюда и в бот.
                                        </p>
                                      </div>
                                    </div>
                                  ) : myStatus === 'code_sent' ? (
                                    <div className="space-y-3">
                                      <div className="p-4 bg-[#F2FBF6] border border-[#CBEBD9] rounded-xl space-y-3">
                                        <div className="text-xs font-bold text-[#145339]">
                                          Пора за подарком! ПВЗ:{' '}
                                          {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                          · {cabinet.participant.orderPvzAddress}
                                        </div>

                                        {cabinet.participant.pickupCodeText && (
                                          <div className="flex items-center justify-between gap-2 p-3 bg-white border border-stone-200/80 rounded-xl">
                                            <span className="text-2xl font-mono font-extrabold text-[#181412] tabular-nums">
                                              {cabinet.participant.pickupCodeText}
                                            </span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                copyValue(
                                                  cabinet.participant.pickupCodeText || '',
                                                  'reccode',
                                                )
                                              }
                                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 rounded-lg"
                                            >
                                              {copiedKey === 'reccode' ? (
                                                <Check className="w-3.5 h-3.5 text-[#166544]" />
                                              ) : (
                                                <Copy className="w-3.5 h-3.5" />
                                              )}
                                              {copiedKey === 'reccode'
                                                ? 'Скопировано'
                                                : 'Копировать'}
                                            </button>
                                          </div>
                                        )}

                                        {cabinet.participant.pickupQrImage && (
                                          <div className="space-y-1">
                                            <div className="text-[11px] text-[#5E554F]">
                                              Покажите этот QR-код сотруднику ПВЗ:
                                            </div>
                                            <img
                                              src={cabinet.participant.pickupQrImage}
                                              alt="QR-код выдачи подарка"
                                              className="max-h-64 rounded-xl border border-stone-200"
                                            />
                                          </div>
                                        )}
                                      </div>

                                      <div className="flex flex-wrap gap-2">
                                        <motion.button
                                          type="button"
                                          whileTap={{ scale: 0.98 }}
                                          disabled={actionBusy}
                                          onClick={() =>
                                            callGiftApi(
                                              '/api/public/gift/picked-up',
                                              { role: 'recipient' },
                                              'Ура! Подарок получен! С наступающим Новым годом!',
                                            )
                                          }
                                          className="px-4 py-2.5 text-xs font-bold text-white bg-[#166544] hover:bg-[#145339] rounded-xl"
                                        >
                                          Я забрал подарок!
                                        </motion.button>
                                        <button
                                          type="button"
                                          disabled={actionBusy}
                                          onClick={() =>
                                            callGiftApi(
                                              '/api/public/gift/bad-code',
                                              {},
                                              'Попросили вашего Санту прислать свежий код!',
                                            )
                                          }
                                          className="px-4 py-2.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 hover:bg-stone-100 rounded-xl"
                                        >
                                          Код не подошёл / нужен новый
                                        </button>
                                      </div>
                                    </div>
                                  ) : myStatus === 'picked_up' ? (
                                    <div className="text-xs font-semibold text-[#166544]">
                                      Вы уже получили свой подарок! С наступающим Новым годом!
                                    </div>
                                  ) : (
                                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                                      Статус уточняется организатором @mondarink — скоро обновим
                                      информацию.
                                    </div>
                                  )}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        );
                      })()}

                    {/* Secondary Drawers: Messages History & Help (shown when logged in) */}
                    {cabinet && (
                      <div className="pt-2 border-t border-stone-100 space-y-2">
                        <div className="rounded-2xl border border-stone-200/75 bg-[#F8F6F1]/75 overflow-hidden">
                          <button
                            type="button"
                            onClick={() => setInboxExpanded(!inboxExpanded)}
                            aria-expanded={inboxExpanded}
                            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
                          >
                            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#181412]">
                              <Mail className="w-4 h-4 text-[#D63348]" />
                              <span>Сообщения от Санты</span>
                              <span className="text-[#5E554F] font-normal tabular-nums">
                                · {cabinet.notifications.length}
                              </span>
                            </span>
                            <motion.span
                              animate={{ rotate: inboxExpanded ? 180 : 0 }}
                              transition={{ duration: 0.2 }}
                              className="inline-flex text-[#5E554F]"
                            >
                              <ChevronDown className="w-4 h-4" />
                            </motion.span>
                          </button>

                          <AnimatePresence initial={false}>
                            {inboxExpanded && (
                              <motion.div
                                initial={{ opacity: 0, y: -4 }}
                                animate={{ opacity: 1, y: 0 }}
                                exit={{ opacity: 0, y: -4 }}
                                transition={{ duration: 0.18, ease: EASE_OUT }}
                                className="px-4 pb-4 pt-1 space-y-2 max-h-60 overflow-y-auto"
                              >
                                {cabinet.notifications.length === 0 ? (
                                  <div className="text-xs text-[#5E554F]">
                                    Пока сообщений нет. Письма появятся здесь и в боте после
                                    жеребьёвки 11 декабря.
                                  </div>
                                ) : (
                                  cabinet.notifications.map((n) => (
                                    <div
                                      key={n.id}
                                      className="p-3 bg-white border border-stone-200/70 rounded-xl space-y-1"
                                    >
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-xs font-bold text-[#181412]">
                                          {n.title}
                                        </span>
                                        <span className="text-[10px] text-[#5E554F] tabular-nums shrink-0">
                                          {new Date(n.createdAt).toLocaleString('ru-RU', {
                                            day: '2-digit',
                                            month: '2-digit',
                                            hour: '2-digit',
                                            minute: '2-digit',
                                          })}
                                        </span>
                                      </div>
                                      <p className="text-xs text-[#5E554F] whitespace-pre-line leading-relaxed">
                                        {n.body}
                                      </p>
                                    </div>
                                  ))
                                )}
                              </motion.div>
                            )}
                          </AnimatePresence>
                        </div>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </section>

          {/* FAQ */}
          <section id="ideas" className="max-w-5xl mx-auto px-4 sm:px-6 py-4 space-y-4 pb-14 scroll-mt-20">
            <div className="max-w-3xl mx-auto">
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#181412]">
                Частые вопросы
              </h2>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={{ duration: 0.42, ease: EASE_OUT }}
              className="max-w-3xl mx-auto divide-y divide-stone-200/70 bg-white border border-stone-200/80 rounded-3xl overflow-hidden"
            >
              {faqItems.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left font-bold text-sm text-[#181412] hover:bg-[#F8F6F1]/80 transition-colors"
                    >
                      <span>{item.q}</span>
                      <motion.span
                        animate={{ rotate: isOpen ? 45 : 0 }}
                        transition={{ duration: 0.2 }}
                        className={`inline-flex shrink-0 ${
                          isOpen ? 'text-[#D63348]' : 'text-[#5E554F]'
                        }`}
                      >
                        <Plus className="w-4 h-4" />
                      </motion.span>
                    </button>

                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: -4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.18, ease: EASE_OUT }}
                          className="px-5 pb-4 text-xs sm:text-sm text-[#5E554F] leading-relaxed"
                        >
                          {item.a}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </motion.div>
          </section>
        </main>

        <footer className="relative z-10 bg-white/85 border-t border-stone-200/75 py-6">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#5E554F]">
            <div className="flex items-center gap-2">
              <HeartHandshake className="w-4 h-4 text-[#D63348]" />
              <span className="font-bold text-[#181412]">
                Тайный Санта · Светлый и Преображенский · Красноярск
              </span>
            </div>
            <button
              type="button"
              onClick={onGoToAdmin}
              className="inline-flex items-center gap-1.5 font-semibold text-[#5E554F] hover:text-[#181412]"
            >
              <Lock className="w-3.5 h-3.5" />
              Вход для организатора
            </button>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
