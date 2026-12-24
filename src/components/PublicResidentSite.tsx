import { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  useScroll,
  useSpring,
} from 'motion/react';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Gift,
  HeartHandshake,
  ImagePlus,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Maximize2,
  Menu,
  MessageCircle,
  Package,
  PackageCheck,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import type {
  MarketplaceType,
  MessengerChannel,
  NeighborLookupResponse,
  PublicStatsResponse,
} from '../types';
import {
  AUTO_EXCLUDE_DEADLINE_LABEL,
  buildPvzStorageDeadlineOptions,
  computeEstimatedStorageDeadlineDate,
  type DistrictId,
  formatShortRuDate,
  formatWaveDayLabel,
  getAllowedPvzAddresses,
  getDaysLeftUntilKrasnoyarskDate,
  getDefaultStorageDays,
  getDistrictMeta,
  getDistrictPvzSummary,
  getDynamicOrderEtaOptions,
  getHouseName,
  getHousesByDistrict,
  getKrasnoyarskTodayIso,
  getMaxEntrances,
  getPickupDayOptions,
  inferOrderEtaEndDate,
  isQrSubmissionWindowOpen,
  ORDER_DEADLINE_LABEL,
  parseUserStorageDateInput,
} from '../lib/houses';
import { PublicWaveCircleGraph } from './WaveCircleGraph';
import { WinterMotionBackdrop } from './WinterMotionBackdrop';
import heroWinterCourtyardImg from '../assets/images/hero_winter_courtyard_1796288273146.jpg';

interface PublicResidentSiteProps {
  stats: PublicStatsResponse;
  onRefreshStats: () => Promise<void>;
  onGoToAdmin: () => void;
}

const EASE_OUT = [0.16, 1, 0.3, 1] as const;

const HERO_SNOW_CIRCLES = [
  { left: '6%', size: 5, duration: '11s', delay: '0s', drift: '14px', opacity: 0.45 },
  { left: '14%', size: 7, duration: '14s', delay: '2s', drift: '-16px', opacity: 0.35 },
  { left: '22%', size: 4, duration: '10s', delay: '4s', drift: '12px', opacity: 0.52 },
  { left: '33%', size: 6, duration: '13s', delay: '1.2s', drift: '-14px', opacity: 0.4 },
  { left: '44%', size: 5, duration: '12s', delay: '3.4s', drift: '18px', opacity: 0.48 },
  { left: '56%', size: 7, duration: '15s', delay: '0.6s', drift: '-18px', opacity: 0.34 },
  { left: '65%', size: 4, duration: '10.5s', delay: '4.8s', drift: '10px', opacity: 0.55 },
  { left: '74%', size: 6, duration: '13.5s', delay: '2.2s', drift: '-12px', opacity: 0.38 },
  { left: '84%', size: 5, duration: '11.5s', delay: '5.2s', drift: '15px', opacity: 0.5 },
  { left: '92%', size: 6, duration: '14.5s', delay: '1.5s', drift: '-15px', opacity: 0.32 },
] as const;

const PAIRING_TARGET_MS = new Date('2026-12-11T09:00:00+07:00').getTime();
const VIRTUAL_ORDERS_END_MS = new Date('2026-12-13T23:59:59+07:00').getTime();
const ORDER_WINDOW_END_MS = new Date('2026-12-15T23:59:00+07:00').getTime();
const PVZ_ARRIVAL_START_MS = new Date('2026-12-12T10:00:00+07:00').getTime();
const PVZ_ARRIVAL_LEGACY_END_MS = new Date('2026-12-21T21:00:00+07:00').getTime();
const PVZ_ARRIVAL_ANCHOR_MS = new Date('2026-12-15T23:30:00+07:00').getTime();
const PVZ_ARRIVAL_ANCHOR_COUNT = 39;
const PVZ_ARRIVAL_END_MS = new Date('2026-12-23T21:00:00+07:00').getTime();
const PICKUP_STAGE_SWITCH_MS = new Date('2026-12-19T18:00:00+07:00').getTime();
const AUTO_EXCLUDE_FALLBACK_MS = new Date('2026-12-15T23:59:00+07:00').getTime();
const EXCHANGE_END_MS = new Date('2026-12-25T21:00:00+07:00').getTime();

const VIRTUAL_POOL_BASE = 100;
const KRAT_OFFSET_MS = 7 * 3600_000;

function easeSmootherstep(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function computeSmoothDaytimeProgress(nowMs: number, startMs: number, endMs: number): number {
  if (nowMs <= startMs || endMs <= startMs) return 0;
  if (nowMs >= endMs) return 1;

  const stepMs = 15 * 60_000;
  let totalWeight = 0;
  let elapsedWeight = 0;

  for (let t = startMs; t < endMs; t += stepMs) {
    const segEnd = Math.min(endMs, t + stepMs);
    const segLen = segEnd - t;
    const midKratHour = new Date((t + segEnd) / 2 + KRAT_OFFSET_MS).getUTCHours();
    // Active daytime in Krasnoyarsk (08:00-23:59) progresses steadily; nighttime slows down
    const rate = midKratHour >= 8 ? 1 : 0.14;
    const w = segLen * rate;
    totalWeight += w;

    if (nowMs >= segEnd) {
      elapsedWeight += w;
    } else if (nowMs > t) {
      elapsedWeight += (nowMs - t) * rate;
    }
  }

  return totalWeight > 0 ? Math.min(1, Math.max(0, elapsedWeight / totalWeight)) : 0;
}

function computePublicStageProgress(
  nowMs: number,
  heroPaired: boolean,
  stats: PublicStatsResponse,
): {
  label: string;
  current: number;
  total: number;
  percent: number;
  sublabel: string;
  ordered: number;
  arrived: number;
  pickedUp: number;
} | null {
  if (!heroPaired && nowMs < PAIRING_TARGET_MS) {
    return null;
  }

  const totalDisplay = VIRTUAL_POOL_BASE + stats.totalMainParticipants;
  const virtualOrdered = Math.round(
    VIRTUAL_POOL_BASE *
      easeSmootherstep(computeSmoothDaytimeProgress(nowMs, PAIRING_TARGET_MS, VIRTUAL_ORDERS_END_MS)),
  );
  const arrivalProgressPostAnchor = computeSmoothDaytimeProgress(
    nowMs,
    PVZ_ARRIVAL_ANCHOR_MS,
    PVZ_ARRIVAL_END_MS,
  );
  const rawVirtualArrived =
    nowMs <= PVZ_ARRIVAL_ANCHOR_MS
      ? Math.min(
          PVZ_ARRIVAL_ANCHOR_COUNT,
          Math.round(
            VIRTUAL_POOL_BASE *
              computeSmoothDaytimeProgress(nowMs, PVZ_ARRIVAL_START_MS, PVZ_ARRIVAL_LEGACY_END_MS),
          ),
        )
      : PVZ_ARRIVAL_ANCHOR_COUNT +
        Math.round(
          (VIRTUAL_POOL_BASE - PVZ_ARRIVAL_ANCHOR_COUNT) *
            (1 - Math.pow(1 - arrivalProgressPostAnchor, 1.5)),
        );
  const virtualArrived = Math.min(virtualOrdered, rawVirtualArrived);
  const realPickedUp = stats.pickedUpCount ?? 0;
  const parsedPickupStartMs = stats.virtualPickupStartedAt
    ? Date.parse(stats.virtualPickupStartedAt)
    : NaN;
  const virtualPickupStartMs = Number.isFinite(parsedPickupStartMs)
    ? parsedPickupStartMs
    : realPickedUp >= 1
      ? nowMs
      : NaN;
  const virtualPickupEndMs = Number.isFinite(virtualPickupStartMs)
    ? Math.max(EXCHANGE_END_MS, virtualPickupStartMs + 24 * 3600_000)
    : EXCHANGE_END_MS;
  const pickupProgress =
    realPickedUp >= 1 && Number.isFinite(virtualPickupStartMs)
      ? computeSmoothDaytimeProgress(nowMs, virtualPickupStartMs, virtualPickupEndMs)
      : 0;
  const virtualPickedUp =
    realPickedUp >= 1 && Number.isFinite(virtualPickupStartMs)
      ? Math.min(
          virtualArrived,
          3 + Math.round((VIRTUAL_POOL_BASE - 3) * Math.pow(pickupProgress, 1.08)),
        )
      : 0;

  const orderedDisplay = Math.min(totalDisplay, (stats.orderedCount ?? 0) + virtualOrdered);
  const arrivedDisplay = Math.min(orderedDisplay, (stats.arrivedCount ?? 0) + virtualArrived);
  const pickedUpDisplay = Math.min(arrivedDisplay, realPickedUp + virtualPickedUp);

  const orderCutoffMs = getOrderCutoffMs(stats.autoExcludeEnabled, stats.autoExcludeDeadlineIso);
  if (nowMs < orderCutoffMs) {
    const percent = totalDisplay > 0 ? Math.min(100, Math.round((orderedDisplay / totalDisplay) * 100)) : 0;
    return {
      label: 'Уже заказали подарки',
      current: orderedDisplay,
      total: totalDisplay,
      percent,
      sublabel: '',
      ordered: orderedDisplay,
      arrived: arrivedDisplay,
      pickedUp: pickedUpDisplay,
    };
  }

  const shouldShowPickupStage =
    realPickedUp >= 1 &&
    (nowMs >= PICKUP_STAGE_SWITCH_MS || pickedUpDisplay >= Math.round(totalDisplay * 0.25));

  if (!shouldShowPickupStage) {
    const percent = totalDisplay > 0 ? Math.min(100, Math.round((arrivedDisplay / totalDisplay) * 100)) : 0;
    return {
      label: 'Прибыли в ПВЗ',
      current: arrivedDisplay,
      total: totalDisplay,
      percent,
      sublabel: 'Подарки постепенно поступают на пункты выдачи',
      ordered: orderedDisplay,
      arrived: arrivedDisplay,
      pickedUp: pickedUpDisplay,
    };
  }

  const percent = totalDisplay > 0 ? Math.min(100, Math.round((pickedUpDisplay / totalDisplay) * 100)) : 0;
  return {
    label: 'Уже забрали подарки',
    current: pickedUpDisplay,
    total: totalDisplay,
    percent,
    sublabel: 'Соседи обмениваются QR-кодами и получают подарки',
    ordered: orderedDisplay,
    arrived: arrivedDisplay,
    pickedUp: pickedUpDisplay,
  };
}

function getOrderCutoffMs(
  autoExcludeEnabled?: boolean,
  autoExcludeDeadlineIso?: string,
): number {
  const parsedAutoMs = autoExcludeDeadlineIso ? Date.parse(autoExcludeDeadlineIso) : NaN;
  return autoExcludeEnabled !== false && Number.isFinite(parsedAutoMs)
    ? parsedAutoMs
    : ORDER_WINDOW_END_MS;
}

function getNextEventCountdown(
  nowMs: number,
  heroPaired: boolean,
  autoExcludeEnabled?: boolean,
  autoExcludeDeadlineIso?: string,
): {
  targetMs: number;
  label: string;
  badge: string;
  phase: 'pairing' | 'ordering';
} | null {
  if (!heroPaired && nowMs < PAIRING_TARGET_MS) {
    return {
      targetMs: PAIRING_TARGET_MS,
      label: 'До жеребьёвки 11 декабря · 09:00',
      badge: 'Обратный отсчёт',
      phase: 'pairing',
    };
  }
  const orderCutoffMs = getOrderCutoffMs(autoExcludeEnabled, autoExcludeDeadlineIso);
  if (nowMs < orderCutoffMs) {
    const customLabel = new Date(orderCutoffMs).toLocaleString('ru-RU', {
      timeZone: 'Asia/Krasnoyarsk',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    return {
      targetMs: orderCutoffMs,
      label:
        autoExcludeEnabled !== false
          ? `До закрытия заказов · ${customLabel}`
          : 'До окончания приёма заказов · 15 декабря',
      badge: 'Заказ подарка',
      phase: 'ordering',
    };
  }
  return null;
}

function computeCountdownParts(targetMs: number, nowMs: number) {
  const diff = Math.max(0, targetMs - nowMs);
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { diff, days, hours, minutes, seconds };
}

function AnimatedCounter({ value }: { value: number }) {
  const [display, setDisplay] = useState(0);
  const currentRef = useRef(0);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      currentRef.current = value;
      setDisplay(value);
      return;
    }

    const from = currentRef.current;
    const to = value;
    if (from === to) {
      setDisplay(to);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();
    const duration = 800;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(from + (to - from) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentRef.current = to;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value]);

  return <>{display}</>;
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
      short: 'Заполните анкету за минуту (имя, дом и подъезд) и подключите Telegram или MAX.',
      detail:
        'Укажите имя (или @ник), свой дом и подъезд, напишите пару идей подарка от 800 до 1000 ₽ и на что возможна аллергия. После сохранения нажмите Start в боте Telegram или MAX — туда придут анкета соседа и код выдачи.',
      ctaLabel: 'Заполнить анкету',
      targetMode: 'register' as const,
      icon: Bell,
    },
    {
      num: '02',
      when: '11 декабря · 09:00',
      title: 'Жеребьёвка',
      short: `Система случайным образом выберет соседа из района «${meta.shortName}» и пришлёт его пожелания в бот.`,
      detail:
        '11 декабря в 09:00 по Красноярску бот и ваш кабинет на сайте раскроют анкету соседа-получателя: его дом, подъезд, интересы и ограничения. Вы остаётесь инкогнито до самого конца!',
      ctaLabel: 'Открыть кабинет',
      targetMode: 'cabinet' as const,
      icon: CalendarClock,
    },
    {
      num: '03',
      when: '11–15 декабря',
      title: 'Заказ WB / Ozon (800–1000 ₽)',
      short: `${meta.shortName}: WB (${wbSummary}) · Ozon (${ozonSummary}) — заказываем с 11 по 15 дек, чтобы всё приехало до 27 дек.`,
      detail: `Оформите подарок от 800 до 1000 ₽ с быстрой доставкой по РФ строго с 11 до ${ORDER_DEADLINE_LABEL}, чтобы предновогодняя нагрузка на пункты выдачи не затянула доставку до января. Выберите ПВЗ района ${meta.shortName}, где нет ваших личных покупок (WB — ${wbSummary}; Ozon — ${ozonSummary}): на ПВЗ по одному штрих-коду выдают сразу все готовые заказы.`,
      ctaLabel: 'Выбрать ПВЗ в кабинете',
      targetMode: 'cabinet' as const,
      icon: ShoppingBag,
    },
    {
      num: '04',
      when: `До ${AUTO_EXCLUDE_DEADLINE_LABEL}`,
      title: 'Нажмите «Я заказал»',
      short: `Без отметки заказа получение вашего подарка заблокировано, а ${AUTO_EXCLUDE_DEADLINE_LABEL} не заказавшие выбывают.`,
      detail: `Сразу после оплаты заказа на WB или Ozon нажмите «Я заказал подарок» — без этого выбор дня и получение вашего собственного подарка закрыты. Если не подтвердить заказ до ${AUTO_EXCLUDE_DEADLINE_LABEL}, система автоматически исключит из игры и передаст ваш подарок другому соседу.`,
      ctaLabel: 'Отметить заказ',
      targetMode: 'cabinet' as const,
      icon: CheckCircle2,
    },
    {
      num: '05',
      when: 'Волны выдачи · до 27 дек',
      title: 'Голосование за день и общий сейф кодов',
      short: 'Небольшие группы и общий обмен кодами защищают от нечестных участников: все получают коды одновременно.',
      detail:
        'Для надёжности большой районный обмен разбит на небольшие группы. Когда все подарки вашей группы приезжают в ПВЗ, вы голосуете за 1 из 2 дней (решает большинство). В день выдачи каждый отправляет свой код (чем быстрее, тем раньше откроются подарки; ПВЗ открыты до 21:00) — и как только сдали все, коды открываются одновременно. Если в этот день вы не смогли прийти, с утра дома нажмите «Нужен свежий код».',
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
  const sameNameExample =
    district === 'preobrazhensky' ? '«Наташа (Ломако 16)»' : '«Наташа (5а)»';

  return [
    {
      q: 'Можно ли написать просто имя, даже если у кого-то такое же?',
      a: `Да! Напишите любое имя (например, «Наташа» или «Саша») или @ник. Если два соседа запишутся под одинаковым именем, система автоматически добавит к второму номер дома (например, ${sameNameExample}), чтобы никого не перепутать.`,
    },
    {
      q: 'Почему важно заказать подарок именно с 11 до 15 декабря?',
      a: `В середине и конце декабря перед Новым годом в Красноярске растёт загрузка сортировочных центров и ПВЗ. Заказ до ${ORDER_DEADLINE_LABEL} (с быстрой доставкой по РФ, не из-за границы) даёт запас по времени, чтобы все подарки успели приехать и выдаться до 27 декабря, а не застряли до января.`,
    },
    {
      q: 'Для чего сделаны группы (волны) выдачи и одновременное открытие кодов?',
      a: 'Главная цель групп — защитить всех участников от ситуации, когда кто-то первым забирает свой подарок, а затем забывает или отказывается прислать код своему получателю. Когда у всех в группе приезжают подарки, вы голосуете за удобный день (из 2 вариантов, побеждает большинство). В день выдачи приём скриншотов работает с 08:00 до 20:00 (ПВЗ открыты до 21:00) — чем раньше все отправят, тем быстрее откроются подарки. Если кто-то не успел сдать до 20:00, вечерние коды сбрасываются, а сбор переносится на следующее утро (в 09:00 бот пришлёт напоминание).',
    },
    {
      q: 'В каких случаях и в какие даты участник выбывает из игры?',
      a: `Есть два случая исключения: 1) Автоматически ${AUTO_EXCLUDE_DEADLINE_LABEL} — если вы не заказали подарок соседу и не нажали кнопку «Я заказал подарок» до 23:59 ${ORDER_DEADLINE_LABEL} (основной срок заказа — с 11 по 15 декабря). При исключении участие закрывается, а подарок от другого соседа передаётся следующему участнику (если заказ всё же висел без отметки — отмените его на WB/Ozon). 2) Вручную организатором на этапе выдачи — за отправку неработающего/фейкового кода или систематическое игнорирование запросов свежего кода. А вот если вы просто не успели сходить в ПВЗ в общий день — из игры вас НЕ исключают: перенос на утро безопасен.`,
    },
    {
      q: 'Что делать, если я не могу пойти в ПВЗ в день большинства?',
      a: 'Ничего страшного: просто отправьте свежий скриншот QR-кода своему получателю с телефона в день выдачи (чем раньше, тем лучше), чтобы подарки открылись для всех, а на следующее утро спокойно дома (не мёрзнуть у ПВЗ!) нажмите в боте или кабинете «Нужен свежий код» — вам пришлют актуальный скрин штрих-кода, когда ваш Санта обновит его.',
    },
    {
      q: 'Зачем выбирать ПВЗ, где нет моих личных заказов?',
      a: `Сотрудники WB и Ozon по одному штрих-коду выдают сразу все заказы, которые лежат на вашем аккаунте в этом пункте. Чтобы сосед случайно не забрал ваши личные покупки вместе с подарком, просто выберите любой другой доступный ПВЗ в нашем районе (${meta.shortName}: для WB — ${wbSummary}; для Ozon — ${ozonSummary}).`,
    },
    {
      q: 'Почему нужно обязательно подключить Telegram или MAX на Шаге 2?',
      a: 'Весь обмен проходит через бота: туда придёт анкета соседа после жеребьёвки 11 декабря, уведомление о готовности подарка, голосование за день волны, напоминания о сейфе и свежий код выдачи.',
    },
  ];
}

async function compressQrImageFile(file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('Файл слишком большой (максимум 20 МБ). Сделайте обычный скриншот экрана.');
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      const isLikelyImage =
        file.type.startsWith('image/') ||
        /\.(png|jpe?g|webp|heic|heif|avif|bmp|gif|tiff?)$/i.test(file.name || '');

      const img = new Image();
      img.onerror = () => {
        // iOS/WebView may pick HEIC/TIFF that <img> cannot decode directly — let server normalize it
        if (isLikelyImage && rawDataUrl.startsWith('data:') && file.size <= 18 * 1024 * 1024) {
          resolve(rawDataUrl);
          return;
        }
        reject(new Error('Файл не похож на изображение. Попробуйте сделать обычный скриншот экрана.'));
      };
      img.onload = () => {
        const maxWidth = 1280;
        const maxHeight = 2400;
        const scale = Math.min(1, maxWidth / Math.max(1, img.width), maxHeight / Math.max(1, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          if (isLikelyImage && rawDataUrl.startsWith('data:') && file.size <= 18 * 1024 * 1024) {
            resolve(rawDataUrl);
            return;
          }
          reject(new Error('Ошибка обработки изображения.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        try {
          resolve(canvas.toDataURL('image/jpeg', 0.92));
        } catch {
          if (isLikelyImage && rawDataUrl.startsWith('data:') && file.size <= 18 * 1024 * 1024) {
            resolve(rawDataUrl);
            return;
          }
          reject(new Error('Ошибка сжатия изображения.'));
        }
      };
      img.src = rawDataUrl;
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
  const pathname = window.location.pathname.toLowerCase();
  if (pathname === '/preo' || pathname.startsWith('/preo/')) {
    return 'preobrazhensky';
  }
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('district') || params.get('r') || '').trim().toLowerCase();
  if (raw === 'preo' || raw === 'preobrazhensky' || raw === 'p') {
    return 'preobrazhensky';
  }
  return 'svetly';
}

type StepKey = 'step1' | 'step2' | 'step3' | 'step4' | 'step5';
type StepPhase = 'completed' | 'active' | 'future';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function getServiceWorkerReadyWithTimeout(
  reg: ServiceWorkerRegistration,
  timeoutMs = 6000,
): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<ServiceWorkerRegistration>((resolve, reject) => {
        timer = setTimeout(() => {
          if (reg.active) {
            resolve(reg);
          } else {
            reject(new Error('Сервис-воркер браузера не успел запуститься. Обновите страницу.'));
          }
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function ensureFreshPushSubscription(
  reg: ServiceWorkerRegistration,
  vapidPublicKey: string,
): Promise<PushSubscription> {
  const desiredKey = urlBase64ToUint8Array(vapidPublicKey);
  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const currentKeyBuf = existing.options?.applicationServerKey;
    if (currentKeyBuf) {
      const currentKey = new Uint8Array(currentKeyBuf);
      if (uint8ArraysEqual(currentKey, desiredKey)) {
        return existing;
      }
      await existing.unsubscribe().catch(() => false);
    } else {
      return existing;
    }
  }
  return reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: desiredKey,
  });
}

export function PublicResidentSite({
  stats,
  onRefreshStats,
  onGoToAdmin,
}: PublicResidentSiteProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [activeMode, setActiveMode] = useState<'register' | 'cabinet'>('register');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [heroImgError, setHeroImgError] = useState(false);

  // Scroll progress bar at top of viewport
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  });

  // Registration state
  const [regDistrict] = useState<DistrictId>(() => getInitialDistrictFromUrl());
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
  const [selectedEta, setSelectedEta] = useState<string>('');
  const [customEtaDraft, setCustomEtaDraft] = useState('');
  const [thanksDraft, setThanksDraft] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [showResendForm, setShowResendForm] = useState(false);
  const [editingOrderedPvz, setEditingOrderedPvz] = useState(false);
  const [editingStep5Pvz, setEditingStep5Pvz] = useState(false);
  const [prePickupConfirmed, setPrePickupConfirmed] = useState(false);
  const [storageDateDraft, setStorageDateDraft] = useState('');
  const [showStoragePicker, setShowStoragePicker] = useState(false);
  const [shortDeadlineConfirm, setShortDeadlineConfirm] = useState<{
    dateIso: string;
    label: string;
    daysLeft: number;
  } | null>(null);
  const [confirmFakeReport, setConfirmFakeReport] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [rawQrModalOpen, setRawQrModalOpen] = useState(false);
  const [emergencyPhoneInput, setEmergencyPhoneInput] = useState('');
  const [emergencyPhoneSaving, setEmergencyPhoneSaving] = useState(false);
  const [emergencyPhoneMsg, setEmergencyPhoneMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Browser Web Push state
  const [pushSubscribed, setPushSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushNote, setPushNote] = useState<string | null>(null);
  const [pushPermission, setPushPermission] = useState<NotificationPermission | 'unsupported'>(() => {
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return 'unsupported';
    }
    return Notification.permission;
  });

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
    setMobileNavOpen(false);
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

  useEffect(() => {
    if (!cabinet) return;
    let lastRefreshAt = Date.now();
    const refreshOnFocus = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastRefreshAt < 10_000) return;
      lastRefreshAt = now;
      void performLookup(cabinet.participant.nick, cabinet.participant.pinCode, true);
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    return () => {
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, [cabinet?.participant.nick, cabinet?.participant.pinCode]);

  useEffect(() => {
    if (!cabinet) {
      setPushSubscribed(false);
      return;
    }
    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      setPushPermission('unsupported');
      return;
    }
    setPushPermission(Notification.permission);
    if (Notification.permission !== 'granted') return;

    let cancelled = false;
    void (async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        const readyReg = await getServiceWorkerReadyWithTimeout(reg, 6000);
        const keyRes = await fetch('/api/public/push-key');
        const keyData = (await keyRes.json()) as { publicKey?: string };
        if (!keyRes.ok || !keyData.publicKey) return;
        const sub = await ensureFreshPushSubscription(readyReg, keyData.publicKey);
        if (cancelled) return;
        const subRes = await fetch('/api/public/push-subscribe', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            nick: cabinet.participant.nick,
            pinCode: cabinet.participant.pinCode,
            subscription: sub.toJSON(),
            sendWelcome: false,
          }),
        });
        if (!cancelled && subRes.ok) {
          setPushSubscribed(true);
        }
      } catch {
        // Ignore silent sync errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cabinet?.participant.nick, cabinet?.participant.pinCode]);

  const handleEnableBrowserPush = async () => {
    if (!cabinet) return;
    setPushNote(null);

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
    const isIos = /iphone|ipad|ipod/.test(ua);
    const isStandalone =
      typeof window !== 'undefined' &&
      (window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true);

    if (
      typeof window === 'undefined' ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      setPushNote(
        isIos && !isStandalone
          ? 'На iPhone браузерные Push работают только после «Поделиться» → «На экран Домой» (или просто подключите Telegram).'
          : 'Этот браузер не поддерживает фоновые Push-уведомления — подключите Telegram или MAX.',
      );
      return;
    }

    setPushBusy(true);
    try {
      const perm = await Notification.requestPermission();
      setPushPermission(perm);
      if (perm !== 'granted') {
        setPushNote(
          perm === 'denied'
            ? 'Браузер заблокировал уведомления для этого сайта. Разрешите их в настройках сайта (значок замка в адресной строке).'
            : 'Разрешение на уведомления не выдано.',
        );
        return;
      }

      const reg = await navigator.serviceWorker.register('/sw.js');
      const readyReg = await getServiceWorkerReadyWithTimeout(reg, 6000);
      const keyRes = await fetch('/api/public/push-key');
      const keyData = (await keyRes.json()) as { publicKey?: string; error?: string };
      if (!keyRes.ok || !keyData.publicKey) {
        throw new Error(keyData.error || 'Не удалось получить ключ Push-уведомлений');
      }
      const sub = await ensureFreshPushSubscription(readyReg, keyData.publicKey);

      const saveRes = await fetch('/api/public/push-subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nick: cabinet.participant.nick,
          pinCode: cabinet.participant.pinCode,
          subscription: sub.toJSON(),
          sendWelcome: true,
        }),
      });
      if (!saveRes.ok) {
        throw new Error('Не удалось сохранить подписку на сервере');
      }
      setPushSubscribed(true);
      setPushNote('Готово! Push-уведомления в браузере включены.');
    } catch (err) {
      setPushNote(
        err instanceof Error
          ? err.message
          : 'Не удалось включить Push-уведомления. Попробуйте открыть сайт в Chrome.',
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleLogoutCabinet = () => {
    setCabinet(null);
    setActiveMode('register');
    setRemindStatus(null);
    setActionMsg(null);
    setActiveCabinetStepOverride(undefined);
    setOverviewStepOverride(undefined);
    setInboxExpanded(false);
    setPrePickupConfirmed(false);
    setEditingStep5Pvz(false);
    setEditingOrderedPvz(false);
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
      setActionMsg({ ok: true, text: typeof data.message === 'string' && data.message ? data.message : successText });
      setEditingOrderedPvz(false);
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

  const handleSaveEmergencyPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cabinet) return;
    setEmergencyPhoneSaving(true);
    setEmergencyPhoneMsg(null);
    try {
      const res = await fetch('/api/public/emergency-phone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nick: cabinet.participant.nick,
          pinCode: cabinet.participant.pinCode,
          phone: emergencyPhoneInput,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string; emergencyPhone?: string };
      if (!res.ok) {
        setEmergencyPhoneMsg({ ok: false, text: data.error || 'Не удалось сохранить номер.' });
      } else {
        setEmergencyPhoneMsg({
          ok: true,
          text: `Сохранили ${data.emergencyPhone} строго для организатора — спасибо!`,
        });
        setEmergencyPhoneInput('');
        await performLookup(cabinet.participant.nick, cabinet.participant.pinCode, true);
      }
    } catch {
      setEmergencyPhoneMsg({ ok: false, text: 'Ошибка сети. Попробуйте ещё раз.' });
    } finally {
      setEmergencyPhoneSaving(false);
    }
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
  const dynamicEtaOptions = getDynamicOrderEtaOptions(nowMs);
  const isRescueOutgoingAllowed = Boolean(
    rec &&
      (rec.earlyRescueState === 'mutual_escrow' ||
        rec.earlyRescueState === 'pledge_required' ||
        rec.earlyRescueState === 'active_owed' ||
        rec.earlyRescueState === 'completed' ||
        cabinet?.participant.earlyRescueState === 'mutual_escrow' ||
        cabinet?.participant.earlyRescueState === 'active_owed'),
  );
  const isSendCodeDayReached =
    isRescueOutgoingAllowed ||
    (cabinet?.isDayReached ??
      (!rec?.pickupTargetDate || rec.pickupTargetDate <= todayKrasnoyarskIso));

  const activeDistrict: DistrictId = cabinet?.participant.district ?? regDistrict;
  const activeDistrictMeta = getDistrictMeta(activeDistrict);
  const overviewSteps = buildOverviewSteps(activeDistrict);
  const faqItems = buildFaqItems(activeDistrict);
  const heroPaired = cabinet
    ? isPaired
    : Boolean(stats.districts?.[activeDistrict]?.pairedAt ?? stats.pairedAt);
  const heroRegOpen =
    stats.districts?.[activeDistrict]?.registrationOpen ?? stats.registrationOpen;
  const orderCutoffMs = getOrderCutoffMs(stats.autoExcludeEnabled, stats.autoExcludeDeadlineIso);
  const isPostOrderPhase = nowMs >= orderCutoffMs;
  const nextEvent = getNextEventCountdown(
    nowMs,
    heroPaired,
    stats.autoExcludeEnabled,
    stats.autoExcludeDeadlineIso,
  );
  const stageProgress = computePublicStageProgress(nowMs, heroPaired, stats);
  const countdown = computeCountdownParts(nextEvent?.targetMs ?? nowMs, nowMs);

  useEffect(() => {
    if (activeDistrict === 'preobrazhensky') {
      document.title = 'Тайный Санта — Преображенский';
    } else {
      document.title = 'Тайный Санта — Светлый, Чижи и Подзолкова 21';
    }
  }, [activeDistrict]);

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
      <div className="relative min-h-screen bg-[#F7F6F2] text-[#1C1917] flex flex-col overflow-x-hidden">
        <WinterMotionBackdrop />

        {/* Festive Sticky Top Bar */}
        <header className="sticky top-0 z-40 bg-[linear-gradient(90deg,#6B121B_0%,#8E1826_52%,#164234_100%)] text-white border-b border-white/10 shadow-sm">
          <div className="max-w-[820px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-6">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setMobileNavOpen((prev) => !prev)}
                aria-label={mobileNavOpen ? 'Закрыть меню' : 'Открыть меню'}
                aria-expanded={mobileNavOpen}
                className="md:hidden p-2 -ml-2 text-white/90 hover:text-white rounded-full hover:bg-white/10 transition-colors"
              >
                {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>

              <a
                href={activeDistrict === 'preobrazhensky' ? '/?r=preo' : '/'}
                className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
              >
                <Gift className="w-5 h-5 text-[#F5C97B]" />
                <span>Тайный Санта</span>
              </a>
            </div>

            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-white/85">
              <button
                type="button"
                onClick={() => openTab('register')}
                className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Записаться
              </button>
              <button
                type="button"
                onClick={() => openTab('cabinet')}
                className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Кабинет
              </button>
              <a
                href="#steps"
                className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Шаги игры
              </a>
              <a
                href="#ideas"
                className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
              >
                Частые вопросы
              </a>
            </nav>

            <motion.button
              type="button"
              whileHover={{ y: -1 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => openTab('register')}
              className="px-4 sm:px-5 py-2 text-xs font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] border border-amber-200/40 rounded-full transition-colors whitespace-nowrap shrink-0 shadow-[0_6px_18px_rgba(217,38,56,0.4)]"
            >
              Участвовать
            </motion.button>
          </div>

          <AnimatePresence>
            {mobileNavOpen && (
              <motion.nav
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.16, ease: EASE_OUT }}
                className="md:hidden px-4 pb-3 pt-1 border-t border-white/10 flex flex-col gap-1 bg-[#5D1019]/95 backdrop-blur-md"
              >
                <button
                  type="button"
                  onClick={() => openTab('register')}
                  className="w-full text-left px-3 py-2.5 text-sm font-semibold text-white rounded-xl hover:bg-white/10"
                >
                  Записаться в игру
                </button>
                <button
                  type="button"
                  onClick={() => openTab('cabinet')}
                  className="w-full text-left px-3 py-2.5 text-sm font-semibold text-white rounded-xl hover:bg-white/10"
                >
                  Мой кабинет
                </button>
                <a
                  href="#steps"
                  onClick={() => setMobileNavOpen(false)}
                  className="w-full text-left px-3 py-2.5 text-sm font-medium text-white/90 rounded-xl hover:bg-white/10"
                >
                  Как проходит игра
                </a>
                <a
                  href="#ideas"
                  onClick={() => setMobileNavOpen(false)}
                  className="w-full text-left px-3 py-2.5 text-sm font-medium text-white/90 rounded-xl hover:bg-white/10"
                >
                  Частые вопросы
                </a>
              </motion.nav>
            )}
          </AnimatePresence>

          {/* Hairline Scroll Progress Track */}
          <motion.div
            style={{ scaleX }}
            className="h-[2px] w-full bg-[#F5C97B] origin-left"
          />
        </header>

        <main className="relative z-10 flex-1">
          {/* FESTIVE HERO BANNER (WINE -> DARK RED -> PINE EMERALD + 3D COURTYARD + SNOWDRIFT) */}
          <section className={`relative overflow-hidden bg-[linear-gradient(128deg,#6B121B_0%,#9E1B28_48%,#164234_100%)] text-white pt-6 sm:pt-10 ${heroImgError ? 'pb-12' : 'pb-0'} md:pb-24`}>
            {/* Desktop 3D Winter Courtyard Backdrop (Right side artwork + seamless left gradient scrim) */}
            {!heroImgError && (
              <div
                aria-hidden="true"
                className="pointer-events-none select-none hidden md:block absolute inset-0"
              >
                <img
                  src={heroWinterCourtyardImg}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setHeroImgError(true)}
                  className="w-full h-full object-cover object-[78%_bottom] lg:object-right-bottom"
                />
                <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(107,18,27,0.96)_0%,rgba(107,18,27,0.88)_36%,rgba(142,24,38,0.45)_54%,rgba(22,66,52,0)_74%)]" />
                <div className="absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-[#6B121B]/45 to-transparent" />
              </div>
            )}

            {/* Lightweight CSS snow circles */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
              {HERO_SNOW_CIRCLES.map((flake, idx) => (
                <span
                  key={idx}
                  className="hero-snow-circle"
                  style={
                    {
                      left: flake.left,
                      width: `${flake.size}px`,
                      height: `${flake.size}px`,
                      '--snow-duration': flake.duration,
                      '--snow-delay': flake.delay,
                      '--snow-drift': flake.drift,
                      '--snow-opacity': flake.opacity,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>

            <div className="relative z-10 max-w-[820px] mx-auto px-4 sm:px-6">
              <motion.div
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: EASE_OUT }}
                className="max-w-[470px] space-y-4"
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-white/90">
                  {activeDistrict === 'svetly' ? (
                    <>
                      <span>Микрорайон Светлый</span>
                      <span aria-hidden="true">·</span>
                      <span>ЖК «Чижи»</span>
                      <span aria-hidden="true">·</span>
                      <span>Подзолкова 21</span>
                      <span aria-hidden="true">·</span>
                      <span>Красноярск</span>
                    </>
                  ) : (
                    <>
                      <span>{activeDistrictMeta.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>Красноярск</span>
                    </>
                  )}
                </div>

                <h1
                  className="text-[28px] sm:text-[40px] lg:text-[42px] font-extrabold tracking-tight text-white leading-[1.15]"
                  style={{ textWrap: 'balance' }}
                >
                  Новогодний Тайный Санта{' '}
                  <span className="text-[#F5C97B]">для нашего двора</span>
                </h1>

                <p className="text-[14px] sm:text-[15px] text-white/90 leading-[1.55]">
                  {activeDistrict === 'svetly'
                    ? 'Дарим соседям Светлого, «Чижей» и Подзолкова 21 подарки от '
                    : 'Дарим соседям подарки от '}
                  <strong className="text-white font-bold">800 до 1000 ₽</strong>.{' '}
                  {isPostOrderPhase ? (
                    <>
                      Заказы на <strong className="text-[#F9A8D4] font-bold">Wildberries</strong> и{' '}
                      <strong className="text-[#93C5FD] font-bold">Ozon</strong> уже едут в ПВЗ —
                      выбирайте удобный день получения (09:00–21:00) и получайте коды одновременно
                      в кругу через бота до 27 декабря.
                    </>
                  ) : (
                    <>
                      Заказываем на{' '}
                      <strong className="text-[#F9A8D4] font-bold">Wildberries</strong> или{' '}
                      <strong className="text-[#93C5FD] font-bold">Ozon</strong> до 15 декабря (кто
                      не заказал — выбывает, а остальные делятся на небольшие группы, чтобы никто не
                      остался без подарка), выбираем удобный день и получаем коды одновременно через
                      бота.
                    </>
                  )}
                </p>

                {/* Live Countdown or Animated Gift Exchange Showcase */}
                {heroPaired && (
                  <div className="inline-flex items-center gap-2 px-4 py-2 bg-[#ECFDF5] border border-[#A7F3D0] rounded-[16px] text-xs font-bold text-[#15803D] w-fit">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Жеребьёвка уже открыта — проверьте свой кабинет</span>
                  </div>
                )}

                {nextEvent && countdown.diff > 0 ? (
                  <div className="max-w-[436px] bg-[#FCFAF6] text-[#1C1917] rounded-[18px] p-3 sm:p-3.5 border border-white/90 shadow-[0_14px_30px_rgba(28,25,23,0.22)]">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#57534E] mb-2">
                      <span>{nextEvent.label}</span>
                      <span className="text-[#BE123C] font-bold shrink-0">{nextEvent.badge}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2 text-center">
                      {(
                        [
                          [countdown.days, 'дней'],
                          [countdown.hours, 'часов'],
                          [countdown.minutes, 'минут'],
                          [countdown.seconds, 'секунд'],
                        ] as const
                      ).map(([value, unit]) => (
                        <div
                          key={unit}
                          className="bg-[#F8F5EE] border-[1.5px] border-dashed border-[#B6A598] rounded-[14px] py-2 px-1"
                        >
                          <div className="text-[24px] sm:text-[28px] font-bold text-[#1C1917] tabular-nums leading-none">
                            {String(value).padStart(2, '0')}
                          </div>
                          <div className="text-[11px] font-medium text-[#57534E] mt-1">
                            {unit}
                          </div>
                        </div>
                      ))}
                    </div>
                    {stageProgress && (
                      <div className="mt-2.5 pt-2.5 border-t border-[#E8E2D9] space-y-2">
                        <div className="flex items-center justify-between gap-2 text-[11px] sm:text-xs font-semibold text-[#1C1917]">
                          <span>{stageProgress.label}</span>
                          <span className="tabular-nums font-bold text-[#BE123C]">
                            <AnimatedCounter value={stageProgress.current} /> из {stageProgress.total}
                          </span>
                        </div>
                        <div className="relative h-2.5 w-full rounded-full bg-[#ECE6DC] overflow-hidden">
                          <motion.div
                            className="relative h-full w-full origin-left rounded-full bg-gradient-to-r from-[#D92638] to-[#F59E0B] overflow-hidden"
                            initial={{ scaleX: 0 }}
                            animate={{ scaleX: Math.max(0.02, stageProgress.percent / 100) }}
                            transition={{ duration: 0.9, ease: EASE_OUT }}
                          >
                            <span className="gift-bar-shimmer" />
                          </motion.div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 pt-0.5">
                          <div className="bg-[#F8F5EE] border border-[#E8E2D9] rounded-[11px] px-2.5 py-1.5 text-center">
                            <div className="text-[10px] font-medium text-[#57534E] leading-tight">
                              Прибыли в ПВЗ
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#B45309] tabular-nums mt-0.5">
                              <AnimatedCounter value={stageProgress.arrived} />
                            </div>
                          </div>
                          <div className="bg-[#F8F5EE] border border-[#E8E2D9] rounded-[11px] px-2.5 py-1.5 text-center">
                            <div className="text-[10px] font-medium text-[#57534E] leading-tight">
                              Забрали
                            </div>
                            <div className="text-xs sm:text-sm font-bold text-[#15803D] tabular-nums mt-0.5">
                              <AnimatedCounter value={stageProgress.pickedUp} />
                            </div>
                          </div>
                        </div>
                        {stageProgress.sublabel && (
                          <div className="text-[11px] text-[#57534E] font-medium">
                            {stageProgress.sublabel}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : stageProgress ? (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.45, ease: EASE_OUT }}
                    className="max-w-[446px] bg-[#FCFAF6] text-[#1C1917] rounded-[18px] p-3.5 sm:p-4 border border-white/90 shadow-[0_14px_30px_rgba(28,25,23,0.22)] space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                      <span className="text-[#1C1917] font-bold">
                        Волны выдачи подарков
                      </span>
                      <span className="text-[#57534E] whitespace-nowrap shrink-0">
                        Ориентир — до 27 дек
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, delay: 0.05, ease: EASE_OUT }}
                        className="bg-[#FFFBEB] border border-[#FDE68A] rounded-[14px] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[11px] font-semibold text-[#92400E]">
                          <span>Прибыли в ПВЗ</span>
                          <Package className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-[26px] sm:text-[30px] font-extrabold text-[#B45309] tabular-nums leading-none">
                            <AnimatedCounter value={stageProgress.arrived} />
                          </span>
                          <span className="text-[11px] font-medium text-[#92400E]/80 tabular-nums">
                            из {stageProgress.total}
                          </span>
                        </div>
                        <div className="relative h-2 w-full rounded-full bg-[#FDE68A]/70 overflow-hidden">
                          <motion.div
                            className="relative h-full w-full origin-left rounded-full bg-gradient-to-r from-[#D97706] via-[#F59E0B] to-[#FBBF24] overflow-hidden"
                            initial={{ scaleX: 0 }}
                            animate={{
                              scaleX:
                                stageProgress.total > 0
                                  ? Math.max(0.03, stageProgress.arrived / stageProgress.total)
                                  : 0.03,
                            }}
                            transition={{ duration: 0.95, ease: EASE_OUT }}
                          >
                            <span className="gift-bar-shimmer" />
                          </motion.div>
                        </div>
                        <div className="text-[10px] font-medium text-[#92400E]/90 tabular-nums">
                          {stageProgress.total > 0
                            ? `${Math.min(100, Math.round((stageProgress.arrived / stageProgress.total) * 100))}% доставлено на пункты`
                            : '0% доставлено'}
                        </div>
                      </motion.div>

                      <motion.div
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.4, delay: 0.14, ease: EASE_OUT }}
                        className="bg-[#ECFDF5] border border-[#A7F3D0] rounded-[14px] p-3 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[11px] font-semibold text-[#166534]">
                          <span>Уже забрали</span>
                          <Gift className="w-3.5 h-3.5 text-[#15803D] shrink-0" />
                        </div>
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-[26px] sm:text-[30px] font-extrabold text-[#15803D] tabular-nums leading-none">
                            <AnimatedCounter value={stageProgress.pickedUp} />
                          </span>
                          <span className="text-[11px] font-medium text-[#166534]/80 tabular-nums">
                            из {stageProgress.total}
                          </span>
                        </div>
                        <div className="relative h-2 w-full rounded-full bg-[#A7F3D0]/70 overflow-hidden">
                          <motion.div
                            className="relative h-full w-full origin-left rounded-full bg-gradient-to-r from-[#15803D] via-[#10B981] to-[#34D399] overflow-hidden"
                            initial={{ scaleX: 0 }}
                            animate={{
                              scaleX:
                                stageProgress.total > 0
                                  ? Math.max(0.03, stageProgress.pickedUp / stageProgress.total)
                                  : 0.03,
                            }}
                            transition={{ duration: 0.95, delay: 0.1, ease: EASE_OUT }}
                          >
                            <span className="gift-bar-shimmer" />
                          </motion.div>
                        </div>
                        <div className="text-[10px] font-medium text-[#166534]/90 tabular-nums">
                          {stageProgress.total > 0
                            ? `${Math.min(100, Math.round((stageProgress.pickedUp / stageProgress.total) * 100))}% уже с подарком`
                            : '0% уже с подарком'}
                        </div>
                      </motion.div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2 border-t border-[#E8E2D9] text-[11px] font-medium text-[#57534E]">
                      <span className="tabular-nums">
                        Ещё в пути: {Math.max(0, stageProgress.ordered - stageProgress.arrived)}
                      </span>
                      <span>Коды сразу в выбранный день · ПВЗ 09:00–21:00</span>
                    </div>
                  </motion.div>
                ) : !heroPaired ? (
                  <div className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-[16px] text-xs font-bold text-[#15803D] w-fit">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Жеребьёвка открывается сегодня — следите за кабинетом</span>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs sm:text-sm text-white/95">
                  <span>
                    <strong className="text-white tabular-nums">
                      {100 + stats.totalMainParticipants}
                    </strong>{' '}
                    соседей в игре
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Заказ 11–15 декабря</span>
                  <span aria-hidden="true">·</span>
                  <span>Подарки до 27 декабря</span>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 pt-1">
                  {heroRegOpen ? (
                    <>
                      <motion.button
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => openTab('register')}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] border border-amber-200/35 rounded-full transition-colors whitespace-nowrap shrink-0 shadow-[0_10px_28px_rgba(217,38,56,0.45)]"
                      >
                        <span>Записаться в игру</span>
                        <ArrowRight className="w-4 h-4" />
                      </motion.button>
                      <motion.button
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => openTab('cabinet')}
                        className="w-full sm:w-auto inline-flex items-center justify-center px-6 py-3.5 text-sm font-semibold text-[#1C1917] bg-white hover:bg-stone-100 border border-stone-200/80 rounded-full transition-colors whitespace-nowrap shrink-0 shadow-[0_8px_20px_rgba(28,25,23,0.14)]"
                      >
                        Мой кабинет
                      </motion.button>
                    </>
                  ) : (
                    <>
                      <motion.button
                        type="button"
                        whileHover={{ y: -2 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => openTab('cabinet')}
                        className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3.5 text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] border border-amber-200/35 rounded-full transition-colors whitespace-nowrap shrink-0 shadow-[0_10px_28px_rgba(217,38,56,0.45)]"
                      >
                        <span>Мой кабинет</span>
                        <ArrowRight className="w-4 h-4" />
                      </motion.button>
                      <span className="inline-flex items-center justify-center px-5 py-3 text-xs font-semibold text-white/90 bg-white/10 border border-white/25 rounded-full whitespace-nowrap">
                        Набор участников закрыт
                      </span>
                    </>
                  )}
                </div>
              </motion.div>

              {/* Mobile 3D Winter Courtyard Showcase (seamless top alpha fade into hero gradient + bottom merged under snowbank) */}
              {!heroImgError && (
                <div
                  aria-hidden="true"
                  className="md:hidden mt-1 -mx-4 relative h-[195px] overflow-hidden"
                  style={{
                    WebkitMaskImage:
                      'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.72) 34%, rgba(0,0,0,1) 62%)',
                    maskImage:
                      'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0.72) 34%, rgba(0,0,0,1) 62%)',
                  }}
                >
                  <img
                    src={heroWinterCourtyardImg}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgError(true)}
                    className="w-full h-full object-cover object-[78%_bottom]"
                  />
                </div>
              )}
            </div>

            {/* Sweeping Multi-Layer Hero Bottom Snowdrift */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 z-[15] leading-none"
            >
              <svg
                viewBox="0 0 1440 110"
                className="w-full h-[46px] sm:h-[64px] md:h-[78px] block"
                preserveAspectRatio="none"
              >
                <path
                  d="M0,48 C220,92 420,18 680,52 C940,86 1190,14 1440,40 L1440,110 L0,110 Z"
                  fill="#ECEFF4"
                  opacity="0.88"
                />
                <path
                  d="M0,66 C260,34 520,96 810,64 C1070,36 1270,74 1440,56 L1440,110 L0,110 Z"
                  fill="#F7F6F2"
                />
              </svg>
            </div>
          </section>

          {/* MAIN WORKSPACE: STEP-BY-STEP CARDS (ONE OPEN CARD, OTHERS COLLAPSED & EXPANDABLE) */}
          <section
            id="participate"
            className="relative z-20 -mt-4 md:-mt-12 max-w-[820px] mx-auto px-4 sm:px-6 pb-6 scroll-mt-20"
          >
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={{ duration: 0.45, ease: EASE_OUT }}
              className="bg-white border border-stone-200/60 rounded-[24px] p-5 sm:p-8 shadow-[0_12px_32px_rgba(28,25,23,0.06)] space-y-4"
            >
              {/* Workspace Header: Mode switcher before login OR Progress bar after login */}
              {!cabinet ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-1.5 p-1.5 bg-[#F2EEE7] rounded-2xl">
                    {(
                      [
                        ['register', 'Участвовать', 'Участвовать по шагам'],
                        ['cabinet', 'Вход по PIN', 'Уже записался · вход по PIN'],
                      ] as const
                    ).map(([mode, shortLabel, fullLabel]) => {
                      const isActive = activeMode === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => setActiveMode(mode)}
                          className={`relative py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap z-10 ${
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
                          <span className="sm:hidden">{shortLabel}</span>
                          <span className="hidden sm:inline">{fullLabel}</span>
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
                      Выход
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

                  {cabinet.participant.botBlockedAt && !cabinet.participant.isExcluded && (
                    <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl space-y-2.5 text-xs text-red-900">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <div className="font-bold">
                            Бот {cabinet.participant.botBlockedChannel === 'max' ? 'MAX' : 'Telegram'} заблокирован — уведомления не доходят!
                          </div>
                          <p className="text-red-800 leading-relaxed">
                            Разблокируйте бота и укажите дату прибытия заказа (или отметьте, что он уже в ПВЗ). Если до окончания хранения подарков в вашем кругу останется 3 дня или меньше, а связи с вами не будет — система автоматически исключит вас из круга и перераспределит подарки между остальными участниками.
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {cabinet.settings.telegramBotUsername && (
                          <a
                            href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#229ED9] text-white font-semibold hover:opacity-90"
                          >
                            Открыть Telegram-бота
                          </a>
                        )}
                        {cabinet.settings.maxBotUsername && (
                          <a
                            href={`https://max.ru/${cabinet.settings.maxBotUsername}?start=${cabinet.participant.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#6D28D9] text-white font-semibold hover:opacity-90"
                          >
                            Открыть MAX-бота
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {cabinet.participant.emergencyPhoneRequested &&
                    !cabinet.participant.emergencyPhone &&
                    !cabinet.participant.isExcluded && (
                      <form
                        onSubmit={handleSaveEmergencyPhone}
                        className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl space-y-2.5 text-xs text-amber-950"
                      >
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <div className="font-bold">
                              Оставьте экстренный телефон для организатора
                            </div>
                            <p className="text-amber-900 leading-relaxed">
                              В вашем кругу скоро истекает срок хранения одного из подарков, поэтому запускается досрочная выдача. Поскольку ваш заказ ещё едет в ПВЗ, укажите номер телефона строго для связи с организатором (соседям он НЕ показывается).
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="tel"
                            required
                            value={emergencyPhoneInput}
                            onChange={(e) => setEmergencyPhoneInput(e.target.value)}
                            placeholder="+7 999 123-45-67"
                            className="flex-1 px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                          />
                          <button
                            type="submit"
                            disabled={emergencyPhoneSaving}
                            className="px-3.5 py-2 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 disabled:opacity-60"
                          >
                            {emergencyPhoneSaving ? 'Сохраняем...' : 'Сохранить'}
                          </button>
                        </div>
                        {emergencyPhoneMsg && (
                          <div
                            className={
                              emergencyPhoneMsg.ok
                                ? 'text-emerald-700 font-semibold'
                                : 'text-red-700 font-semibold'
                            }
                          >
                            {emergencyPhoneMsg.text}
                          </div>
                        )}
                      </form>
                    )}

                  {cabinet.participant.emergencyPhone && !cabinet.participant.isExcluded && (
                    <div className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-800 font-medium">
                      Экстренный телефон для организатора сохранён: {cabinet.participant.emergencyPhone}
                    </div>
                  )}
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
                      className="w-full py-3.5 text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] rounded-full transition-colors shadow-[0_8px_20px_rgba(217,38,56,0.28)]"
                    >
                      {lookupBusy ? 'Открываем...' : 'Войти и продолжить'}
                    </motion.button>

                    <div className="pt-2 border-t border-stone-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[#57534E]">Забыли PIN-код?</span>
                        <button
                          type="button"
                          onClick={handleRemindPin}
                          disabled={remindBusy}
                          className="text-xs font-bold text-[#D92638] hover:underline disabled:opacity-50"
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

                    {cabinet && !isAnyMessengerLinked && !isExcluded && (
                      <div className="p-4 sm:p-5 rounded-2xl bg-[#FFF1F2] border-2 border-[#E54B5E] text-xs text-[#181412] space-y-3 shadow-xs">
                        <div className="flex items-start gap-2.5">
                          <AlertTriangle className="w-5 h-5 text-[#D92638] shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <div className="text-sm font-extrabold text-[#9F1239]">
                              Привяжите бота, иначе вы не сможете играть!
                            </div>
                            <p className="leading-relaxed text-[#5E554F]">
                              Вы заполнили анкету, но ещё не подключили Telegram или MAX. Без
                              привязанного бота вы не попадёте в жеребьёвку и не получите код
                              выдачи подарка — нажмите кнопку ниже и нажмите{' '}
                              <strong className="text-[#181412]">«Запустить» (Start)</strong>.
                            </p>
                          </div>
                        </div>

                        {cabinet.notifications.length > 0 && (
                          <div className="space-y-1.5">
                            {cabinet.notifications.slice(0, 2).map((n) => (
                              <div
                                key={n.id}
                                className="p-3 bg-white/95 border border-[#FECDD3] rounded-xl space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-[#9F1239] inline-flex items-center gap-1.5">
                                    <Bell className="w-3.5 h-3.5 shrink-0" />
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
                                <p className="text-[#181412] whitespace-pre-line leading-relaxed">
                                  {n.body}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {cabinet.settings.telegramBotUsername && (
                            <a
                              href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#181412] hover:bg-black rounded-xl transition-colors"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Подключить Telegram
                            </a>
                          )}
                          {cabinet.settings.maxBotUsername && (
                            <a
                              href={`https://max.ru/${cabinet.settings.maxBotUsername}?start=${cabinet.participant.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#5B5CE6] hover:bg-[#4B4CD6] rounded-xl transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Подключить MAX
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              performLookup(cabinet.participant.nick, cabinet.participant.pinCode)
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#181412] bg-white border border-[#FECDD3] hover:bg-rose-50 rounded-xl transition-colors"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Я подключил — проверить
                          </button>
                          {!pushSubscribed && (
                            <button
                              type="button"
                              disabled={pushBusy}
                              onClick={() => void handleEnableBrowserPush()}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#9F1239] bg-white border border-[#FECDD3] hover:bg-rose-50 disabled:opacity-50 rounded-xl transition-colors"
                            >
                              <Bell className="w-3.5 h-3.5" />
                              {pushBusy ? 'Включаем...' : 'Включить Push в браузере'}
                            </button>
                          )}
                        </div>
                        {(pushSubscribed || pushNote) && (
                          <div className="text-[11px] font-semibold text-[#166544]">
                            {pushNote ||
                              'Push-уведомления в этом браузере включены (важные сообщения придут даже при закрытой вкладке).'}
                          </div>
                        )}
                      </div>
                    )}

                    {/* STEP CARD 1: Registration / Participant Profile */}
                    {(() => {
                      const open = isStepExpanded('step1');
                      return (
                        <motion.div
                          layout
                          transition={{ duration: 0.25, ease: EASE_OUT }}
                          className={`rounded-[16px] border overflow-hidden transition-colors ${
                            step1Phase === 'completed'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                              : 'bg-[#FFF1F2] border-[#FECDD3]'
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
                                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                              ) : (
                                <Gift className="w-4 h-4 text-[#BE123C] shrink-0" />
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
                                              className={`px-3.5 py-1.5 text-xs font-medium rounded-full border transition-colors whitespace-nowrap ${
                                                active
                                                  ? 'bg-[#D92638] text-white border-[#D92638]'
                                                  : 'bg-[#F7F6F2] text-[#57534E] border-stone-200 hover:border-stone-300 hover:text-[#1C1917]'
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
                                          закроется {AUTO_EXCLUDE_DEADLINE_LABEL}), проголосую за
                                          удобный день и в день выдачи отправлю код
                                          соседу. После Нового года анкеты удаляются.
                                        </span>
                                      </label>
                                    </div>

                                        <motion.button
                                          type="submit"
                                          disabled={regBusy}
                                          whileHover={{ y: -1 }}
                                          whileTap={{ scale: 0.985 }}
                                          className="w-full py-3.5 text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-50 rounded-full transition-colors shadow-[0_10px_24px_-8px_rgba(217,38,56,0.5)]"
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
                          className={`rounded-[16px] border overflow-hidden transition-colors ${
                            step2Phase === 'completed'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                              : step2Phase === 'active' || open
                                ? 'bg-[#FFF1F2] border-[#FECDD3]'
                                : 'bg-[#F7F6F2] border-stone-200/85'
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
                                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                              ) : step2Phase === 'active' ? (
                                <Bell className="w-4 h-4 text-[#BE123C] shrink-0" />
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

                                      <button
                                        type="button"
                                        disabled={pushBusy}
                                        onClick={() => void handleEnableBrowserPush()}
                                        className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl border transition-colors ${
                                          pushSubscribed && pushPermission === 'granted'
                                            ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#15803D]'
                                            : 'bg-[#F8F6F1] border-stone-200 text-[#181412] hover:bg-stone-100'
                                        }`}
                                      >
                                        <Bell className="w-3.5 h-3.5" />
                                        {pushSubscribed && pushPermission === 'granted'
                                          ? 'Push в браузере включены'
                                          : pushBusy
                                            ? 'Включаем Push...'
                                            : 'Push-уведомления в браузере'}
                                      </button>
                                    </div>

                                    {pushNote && (
                                      <p className="text-[11px] text-[#5E554F]">{pushNote}</p>
                                    )}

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
                          className={`rounded-[16px] border overflow-hidden transition-colors ${
                            step3Phase === 'completed'
                              ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                              : open
                                ? 'bg-[#FFF1F2] border-[#FECDD3]'
                                : 'bg-[#F7F6F2] border-stone-200/85'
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
                                <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                              ) : (
                                <CalendarClock className="w-4 h-4 text-[#BE123C] shrink-0" />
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
                        const recCircleWave = rec
                          ? (cabinet?.recipientWave ??
                            (rec.waveGroupId && cabinet?.wave?.waveGroupId === rec.waveGroupId
                              ? cabinet.wave
                              : null))
                          : null;
                        const isRecWaveWaitingArrivals = Boolean(
                          recCircleWave &&
                            (!recCircleWave.day1Date || !recCircleWave.day2Date),
                        );
                        const isRecWaveVotingOpen = Boolean(
                          recCircleWave &&
                            recCircleWave.day1Date &&
                            recCircleWave.day2Date &&
                            !recCircleWave.agreedDate,
                        );
                        const subStepHint = !cabinet || !isAnyMessengerLinked
                          ? 'Откроется после жеребьёвки 11 декабря'
                          : !rec
                            ? pairingCountdownText
                            : rec.giftStatus === 'pending' || rec.giftStatus === 'issue'
                              ? 'Оформите заказ на WB / Ozon'
                              : rec.giftStatus === 'ordered'
                                ? 'Отметьте прибытие заказа в ПВЗ'
                                : rec.giftStatus === 'arrived_pvz'
                                  ? isRescueOutgoingAllowed
                                    ? 'Досрочная выдача — отправьте код'
                                    : isRecWaveWaitingArrivals && recCircleWave
                                      ? `В ПВЗ ${recCircleWave.arrivedCount} из ${recCircleWave.totalMembers} · ждём круг`
                                      : isRecWaveVotingOpen && recCircleWave
                                        ? rec.waveVote
                                          ? `Сосед проголосовал (${recCircleWave.votedCount}/${recCircleWave.totalMembers})`
                                          : `Выбор дня круга (${recCircleWave.votedCount}/${recCircleWave.totalMembers})`
                                        : 'Ждём выбор дня от соседа'
                                  : rec.giftStatus === 'pickup_day_chosen'
                                    ? isSendCodeDayReached
                                      ? isRescueOutgoingAllowed
                                        ? 'Досрочная выдача — отправьте код'
                                        : 'Отправьте код выдачи сегодня'
                                      : `Откроется ${rec.pickupDayLabel}`
                                    : rec.giftStatus === 'code_sent'
                                      ? 'Код отправлен получателю'
                                      : `Выполнено (вручён ${rec.nick})`;

                        return (
                          <motion.div
                            layout
                            transition={{ duration: 0.25, ease: EASE_OUT }}
                            className={`rounded-[16px] border overflow-hidden transition-colors ${
                              step4Phase === 'completed'
                                ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                                : step4Phase === 'active' || open
                                  ? 'bg-[#FFF1F2] border-[#FECDD3]'
                                  : 'bg-[#F7F6F2] border-stone-200/85'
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
                                  <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                                ) : step4Phase === 'active' ? (
                                  <ShoppingBag className="w-4 h-4 text-[#BE123C] shrink-0" />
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
                                          {cabinet.recommendedGifts &&
                                            cabinet.recommendedGifts.length > 0 && (
                                              <div className="p-3.5 rounded-xl bg-gradient-to-br from-[#F8F6F1] to-white border border-stone-200/90 space-y-2.5">
                                                <div className="flex items-center justify-between gap-2">
                                                  <div className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#181412]">
                                                    <Sparkles className="w-3.5 h-3.5 text-[#D63348]" />
                                                    Идеи подарка под анкету {rec.nick}
                                                  </div>
                                                  <span className="text-[10px] text-[#7A716A]">
                                                    {cabinet.affiliateDisclosure ||
                                                      'Реклама · Партнёрская подборка'}
                                                  </span>
                                                </div>

                                                <div className="grid grid-cols-1 gap-2">
                                                  {cabinet.recommendedGifts.map((gift) => {
                                                    const safeHref = /^https?:\/\//i.test(
                                                      gift.affiliateUrl || '',
                                                    )
                                                      ? gift.affiliateUrl
                                                      : '#';
                                                    const thumbFallback = `/api/gift-thumb/${encodeURIComponent(gift.id)}.png`;
                                                    const safeImg =
                                                      gift.imageUrl &&
                                                      /^https?:\/\//i.test(gift.imageUrl)
                                                        ? gift.imageUrl
                                                        : thumbFallback;
                                                    return (
                                                      <a
                                                        key={gift.id}
                                                        href={safeHref}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        onClick={() => {
                                                          void fetch('/api/public/affiliate-click', {
                                                            method: 'POST',
                                                            headers: {
                                                              'Content-Type': 'application/json',
                                                            },
                                                            body: JSON.stringify({
                                                              offerId: gift.id,
                                                            }),
                                                            keepalive: true,
                                                          }).catch(() => {});
                                                        }}
                                                        className="group p-2.5 rounded-xl bg-white border border-stone-200 hover:border-[#D63348]/60 hover:shadow-xs transition-all flex items-center justify-between gap-3"
                                                      >
                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                          <img
                                                            src={safeImg}
                                                            alt=""
                                                            loading="lazy"
                                                            referrerPolicy="no-referrer"
                                                            className="w-11 h-11 rounded-lg object-cover border border-stone-200/80 shrink-0 bg-stone-50"
                                                            onError={(e) => {
                                                              const img = e.currentTarget;
                                                              if (img.dataset.fallbackTried === '1') {
                                                                img.style.display = 'none';
                                                                return;
                                                              }
                                                              img.dataset.fallbackTried = '1';
                                                              img.src = thumbFallback;
                                                            }}
                                                          />
                                                          <div className="min-w-0 space-y-1">
                                                            <div className="text-xs font-bold text-[#181412] group-hover:text-[#D63348] transition-colors line-clamp-2">
                                                              {gift.title}
                                                            </div>
                                                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#5E554F]">
                                                              <span
                                                                className={`font-bold ${
                                                                  gift.marketplace === 'ozon'
                                                                    ? 'text-[#005BFF]'
                                                                    : 'text-[#8B219B]'
                                                                }`}
                                                              >
                                                                {gift.marketplace === 'ozon'
                                                                  ? 'Ozon'
                                                                  : 'Wildberries'}
                                                              </span>
                                                              {!gift.isSearchFallback && (
                                                                <>
                                                                  <span className="font-extrabold text-[#181412]">
                                                                    {gift.priceSource === 'default'
                                                                      ? '~800–1000 ₽'
                                                                      : `${gift.priceRub} ₽`}
                                                                  </span>
                                                                  <span className="inline-flex items-center gap-0.5 text-amber-700 font-semibold">
                                                                    <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                                                                    {gift.rating.toFixed(1)}
                                                                    {gift.reviewsCount > 0 && (
                                                                      <span className="text-[#7A716A] font-normal">
                                                                        (
                                                                        {gift.reviewsCount.toLocaleString(
                                                                          'ru-RU',
                                                                        )}
                                                                        )
                                                                      </span>
                                                                    )}
                                                                  </span>
                                                                </>
                                                              )}
                                                              <span>· {gift.deliveryLabel}</span>
                                                            </div>
                                                            <div className="text-[11px] text-[#7A716A]">
                                                              {gift.matchReason}
                                                            </div>
                                                            {gift.legalText && (
                                                              <div className="text-[10px] text-[#9B9189] truncate">
                                                                {gift.legalText}
                                                              </div>
                                                            )}
                                                          </div>
                                                        </div>

                                                        <span className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#181412] group-hover:bg-[#D63348] text-white text-[11px] font-bold transition-colors whitespace-nowrap">
                                                          Открыть
                                                          <ExternalLink className="w-3 h-3" />
                                                        </span>
                                                      </a>
                                                    );
                                                  })}
                                                </div>
                                              </div>
                                            )}

                                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1 leading-relaxed">
                                            <div className="font-bold">
                                              Важно: закажите до {ORDER_DEADLINE_LABEL} и нажмите кнопку ниже!
                                            </div>
                                            <div>
                                              Пока вы не отметите заказ, получение вашего собственного
                                              подарка на Шаге 5 заблокировано. {AUTO_EXCLUDE_DEADLINE_LABEL}{' '}
                                              не заказавшие удаляются автоматически, а их подарки
                                              передаются другим соседям.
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

                                          {selectedMp && selectedPvz && (
                                            <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 space-y-2">
                                              <div className="text-[11px] font-semibold text-[#181412]">
                                                Когда примерно приедет в ПВЗ? (чтобы подарки в группе не залежались до возврата)
                                              </div>
                                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                                                {dynamicEtaOptions.map((opt) => (
                                                  <button
                                                    key={opt.key}
                                                    type="button"
                                                    onClick={() =>
                                                      setSelectedEta((prev) =>
                                                        prev === opt.label ? '' : opt.label,
                                                      )
                                                    }
                                                    className={`py-1.5 px-2.5 text-[11px] font-semibold rounded-lg border transition-colors ${
                                                      selectedEta === opt.label
                                                        ? 'border-[#181412] bg-[#181412] text-white'
                                                        : 'border-stone-200 bg-white text-[#181412] hover:bg-stone-50'
                                                    }`}
                                                  >
                                                    {opt.label}
                                                  </button>
                                                ))}
                                              </div>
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
                                                  ...(selectedEta ? { etaLabel: selectedEta } : {}),
                                                },
                                                'Отметили заказ и сообщили вашему получателю! Шаг 5 разблокирован.',
                                              )
                                            }
                                            className="w-full py-3.5 px-4 text-xs sm:text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-40 rounded-full transition-colors"
                                          >
                                            {actionBusy ? 'Сохраняем...' : 'Я заказал подарок!'}
                                          </motion.button>
                                        </div>
                                      ) : rec.giftStatus === 'ordered' ? (
                                        <div className="space-y-3">
                                          <div className="space-y-1.5 text-xs text-[#57534E]">
                                            <p>
                                              Заказ оформлен:{' '}
                                              <strong className="text-[#1C1917]">
                                                {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                                {rec.orderPvzAddress}
                                              </strong>
                                              {rec.orderEtaLabel ? (
                                                <>
                                                  {' '}
                                                  · примерно приедет:{' '}
                                                  <strong className="text-[#1C1917]">
                                                    {rec.orderEtaLabel}
                                                  </strong>
                                                </>
                                              ) : null}
                                              . Когда в приложении появится статус «Готов к выдаче»,
                                              нажмите:
                                            </p>
                                            <p className="text-[11px] text-amber-950 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2 leading-relaxed">
                                              Скриншот QR и цифры кода сейчас сохранять НЕ нужно — на WB и Ozon они меняются каждые сутки. Свежий код понадобится только утром в день выдачи.
                                            </p>
                                          </div>
                                          <motion.button
                                            type="button"
                                            whileTap={{ scale: 0.985 }}
                                            disabled={actionBusy}
                                            onClick={() =>
                                              callGiftApi(
                                                '/api/public/gift/arrived',
                                                {},
                                                'Подарок отмечен в ПВЗ! Как только все подарки волны приедут — откроется голосование за день.',
                                              )
                                            }
                                            className="w-full py-3.5 px-4 text-xs sm:text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-50 rounded-full transition-colors inline-flex items-center justify-center gap-2"
                                          >
                                            <Package className="w-4 h-4" />
                                            Подарок приехал в ПВЗ
                                          </motion.button>

                                          {!editingOrderedPvz ? (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const initMp = rec.orderMarketplace ?? 'wb';
                                                setSelectedMp(initMp);
                                                setSelectedPvz(rec.orderPvzAddress ?? '');
                                                setEditingOrderedPvz(true);
                                              }}
                                              className="w-full py-2.5 px-4 text-xs font-semibold text-[#57534E] bg-[#F8F6F1] hover:bg-stone-200/70 border border-stone-200 rounded-full transition-colors inline-flex items-center justify-center gap-1.5"
                                            >
                                              <MapPin className="w-3.5 h-3.5" />
                                              Изменить ПВЗ или маркетплейс
                                            </button>
                                          ) : (
                                            <div className="p-3.5 rounded-2xl bg-[#F8F6F1] border border-stone-200 space-y-3">
                                              <div className="text-xs font-semibold text-[#181412]">
                                                Выберите новый маркетплейс и ПВЗ (получателю сразу придёт уведомление):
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
                                                      const allowed = getAllowedPvzAddresses(mp, rec.district);
                                                      if (!allowed.includes(selectedPvz)) {
                                                        setSelectedPvz('');
                                                      }
                                                    }}
                                                    className={`py-2 px-3 text-xs font-bold rounded-xl border transition-colors ${
                                                      selectedMp === mp
                                                        ? 'border-[#181412] bg-[#181412] text-white'
                                                        : 'border-stone-200 bg-white text-[#181412]'
                                                    }`}
                                                  >
                                                    {label}
                                                  </button>
                                                ))}
                                              </div>
                                              {selectedMp && (
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                  {getAllowedPvzAddresses(selectedMp, rec.district).map((addr) => (
                                                    <button
                                                      key={addr}
                                                      type="button"
                                                      onClick={() => setSelectedPvz(addr)}
                                                      className={`py-2 px-3 text-xs font-semibold rounded-xl border text-left flex items-center gap-2 transition-colors ${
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
                                              <div className="flex items-center gap-2">
                                                <button
                                                  type="button"
                                                  disabled={actionBusy || !selectedMp || !selectedPvz}
                                                  onClick={() =>
                                                    callGiftApi(
                                                      '/api/public/gift/ordered',
                                                      {
                                                        marketplace: selectedMp,
                                                        pvzAddress: selectedPvz,
                                                      },
                                                      'Новый ПВЗ сохранён!',
                                                    )
                                                  }
                                                  className="flex-1 py-2.5 px-3 text-xs font-semibold text-white bg-[#181412] disabled:opacity-40 rounded-xl"
                                                >
                                                  {actionBusy ? 'Сохраняем...' : 'Сохранить новый ПВЗ'}
                                                </button>
                                                <button
                                                  type="button"
                                                  onClick={() => setEditingOrderedPvz(false)}
                                                  className="py-2.5 px-3 text-xs font-semibold text-[#5E554F] bg-white border border-stone-200 rounded-xl"
                                                >
                                                  Отмена
                                                </button>
                                              </div>
                                            </div>
                                          )}

                                          {(() => {
                                            const etaEndIso = inferOrderEtaEndDate(
                                              rec.orderEtaLabel,
                                              nowMs,
                                            );
                                            const isEtaOverdue = Boolean(
                                              etaEndIso &&
                                                etaEndIso < getKrasnoyarskTodayIso(nowMs),
                                            );
                                            return (
                                              <div
                                                className={`p-3 rounded-2xl border space-y-2 ${
                                                  isEtaOverdue
                                                    ? 'bg-amber-50/90 border-amber-300'
                                                    : 'bg-[#F8F6F1] border-stone-200/80'
                                                }`}
                                              >
                                                <div className="flex flex-wrap items-center justify-between gap-1.5">
                                                  <div className="text-[11px] font-semibold text-[#181412]">
                                                    Когда примерно приедет посылка?
                                                  </div>
                                                  {rec.orderEtaLabel && (
                                                    <span
                                                      className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${
                                                        isEtaOverdue
                                                          ? 'bg-amber-200/80 text-amber-950'
                                                          : 'bg-white border border-stone-200 text-[#5E554F]'
                                                      }`}
                                                    >
                                                      {rec.orderEtaLabel}
                                                    </span>
                                                  )}
                                                </div>
                                                {isEtaOverdue && (
                                                  <p className="text-[11px] text-amber-950 leading-snug">
                                                    Указанный срок ({rec.orderEtaLabel}) уже
                                                    прошёл. Если посылка приехала — нажмите кнопку
                                                    выше. Если задерживается — уточните новую дату:
                                                  </p>
                                                )}
                                                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                                                  {dynamicEtaOptions.map((opt) => (
                                                    <button
                                                      key={opt.key}
                                                      type="button"
                                                      disabled={actionBusy}
                                                      onClick={() =>
                                                        callGiftApi(
                                                          '/api/public/gift/eta',
                                                          { etaLabel: opt.label },
                                                          `Примерную дату сохранили: ${opt.label}`,
                                                        )
                                                      }
                                                      className={`py-1.5 px-2.5 text-[11px] font-semibold rounded-lg border transition-colors disabled:opacity-50 ${
                                                        rec.orderEtaLabel === opt.label
                                                          ? 'border-[#181412] bg-[#181412] text-white'
                                                          : 'border-stone-200 bg-white text-[#181412] hover:bg-stone-50'
                                                      }`}
                                                    >
                                                      {opt.label}
                                                    </button>
                                                  ))}
                                                </div>
                                                <div className="flex items-center gap-1.5 pt-0.5">
                                                  <input
                                                    type="text"
                                                    value={customEtaDraft}
                                                    onChange={(e) => setCustomEtaDraft(e.target.value)}
                                                    placeholder="Уточнить дату, напр. 22 дек"
                                                    className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-stone-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D92638]/30"
                                                  />
                                                  <button
                                                    type="button"
                                                    disabled={actionBusy || !customEtaDraft.trim()}
                                                    onClick={async () => {
                                                      const val = customEtaDraft.trim();
                                                      await callGiftApi(
                                                        '/api/public/gift/eta',
                                                        { etaLabel: val },
                                                        `Уточнённую дату сохранили: ${val}`,
                                                      );
                                                      setCustomEtaDraft('');
                                                    }}
                                                    className="px-3 py-1.5 text-[11px] font-semibold text-white bg-[#181412] hover:bg-stone-800 disabled:opacity-40 rounded-lg transition-colors"
                                                  >
                                                    Сохранить
                                                  </button>
                                                </div>
                                              </div>
                                            );
                                          })()}
                                        </div>
                                      ) : rec.giftStatus === 'arrived_pvz' ||
                                        rec.giftStatus === 'pickup_day_chosen' ? (
                                        <div className="space-y-3">
                                          {(() => {
                                            const effDeadline =
                                              rec.pvzStorageDeadlineDate ||
                                              computeEstimatedStorageDeadlineDate(
                                                rec.orderMarketplace,
                                                rec.pvzArrivedAt,
                                              );
                                            const daysLeft =
                                              getDaysLeftUntilKrasnoyarskDate(effDeadline);
                                            const isExact = rec.pvzStorageDeadlineSource === 'exact';
                                            const storageOptions = buildPvzStorageDeadlineOptions(
                                              rec.orderMarketplace,
                                              nowMs,
                                            );
                                            return (
                                              <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 space-y-2 text-xs">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <div className="font-semibold text-[#181412] tabular-nums">
                                                    Хранение в ПВЗ: до {formatShortRuDate(effDeadline)}
                                                    {daysLeft !== null
                                                      ? ` (осталось ${daysLeft} дн.)`
                                                      : ''}
                                                  </div>
                                                  <span className="text-[11px] text-[#5E554F]">
                                                    {isExact
                                                      ? 'подтверждено вами'
                                                      : `приблизительно (+${getDefaultStorageDays(rec.orderMarketplace)} дн.)`}
                                                  </span>
                                                </div>

                                                {(!isExact || showStoragePicker) && (
                                                  <div className="space-y-2 pt-1 border-t border-stone-200/70">
                                                    <div className="text-[11px] font-semibold text-[#181412]">
                                                      Крайний срок возврата в{' '}
                                                      {formatMarketplace(rec.orderMarketplace)} («Забрать до ...»):
                                                    </div>
                                                    <p className="text-[11px] text-[#5E554F] leading-snug">
                                                      Это <strong>НЕ желаемый день выдачи</strong>, а последняя дата хранения в заказе, после которой товар уедет обратно на склад. Не ставьте ближайшие дни «для скорости».
                                                    </p>
                                                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                                                      {storageOptions.map((opt) => (
                                                        <button
                                                          key={opt.dateIso}
                                                          type="button"
                                                          disabled={actionBusy}
                                                          onClick={async () => {
                                                            setShortDeadlineConfirm(null);
                                                            await callGiftApi(
                                                              '/api/public/gift/storage-deadline',
                                                              { storageDeadlineDate: opt.dateIso },
                                                              `Подтвердили дату «Забрать до ${opt.label}»!`,
                                                            );
                                                            setShowStoragePicker(false);
                                                          }}
                                                          className={`py-1.5 px-2 text-[11px] font-semibold rounded-lg border transition-colors tabular-nums ${
                                                            rec.pvzStorageDeadlineDate ===
                                                            opt.dateIso
                                                              ? 'border-[#181412] bg-[#181412] text-white'
                                                              : 'border-stone-200 bg-white text-[#181412] hover:bg-stone-50'
                                                          }`}
                                                        >
                                                          до {opt.label}
                                                        </button>
                                                      ))}
                                                    </div>
                                                    <div className="flex items-center gap-2">
                                                      <input
                                                        type="text"
                                                        value={storageDateDraft}
                                                        onChange={(e) => {
                                                          setStorageDateDraft(e.target.value);
                                                          setShortDeadlineConfirm(null);
                                                        }}
                                                        placeholder="Другая дата из заказа: 26.12 или 26 декабря"
                                                        className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-stone-200 rounded-lg"
                                                      />
                                                      <button
                                                        type="button"
                                                        disabled={
                                                          actionBusy || !storageDateDraft.trim()
                                                        }
                                                        onClick={async () => {
                                                          const parsed = parseUserStorageDateInput(
                                                            storageDateDraft.trim(),
                                                          );
                                                          const dLeft = parsed
                                                            ? getDaysLeftUntilKrasnoyarskDate(parsed)
                                                            : null;
                                                          if (parsed && dLeft !== null && dLeft <= 6) {
                                                            setShortDeadlineConfirm({
                                                              dateIso: parsed,
                                                              label: formatShortRuDate(parsed),
                                                              daysLeft: dLeft,
                                                            });
                                                            return;
                                                          }
                                                          await callGiftApi(
                                                            '/api/public/gift/storage-deadline',
                                                            {
                                                              storageDeadlineDate:
                                                                storageDateDraft.trim(),
                                                            },
                                                            'Дату хранения подтвердили!',
                                                          );
                                                          setStorageDateDraft('');
                                                          setShowStoragePicker(false);
                                                        }}
                                                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#181412] disabled:opacity-40 rounded-lg"
                                                      >
                                                        Сохранить
                                                      </button>
                                                    </div>
                                                    {shortDeadlineConfirm && (
                                                      <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 space-y-2 text-[11px] text-amber-950">
                                                        <div>
                                                          Вы ввели очень близкую дату — до{' '}
                                                          <strong>{shortDeadlineConfirm.label}</strong>{' '}
                                                          (осталось {shortDeadlineConfirm.daysLeft} дн.).
                                                          Убедитесь, что это именно крайний срок возврата в{' '}
                                                          {formatMarketplace(rec.orderMarketplace)}, а не желаемый день выдачи.
                                                        </div>
                                                        <div className="flex flex-wrap gap-2">
                                                          <button
                                                            type="button"
                                                            disabled={actionBusy}
                                                            onClick={async () => {
                                                              await callGiftApi(
                                                                '/api/public/gift/storage-deadline',
                                                                {
                                                                  storageDeadlineDate:
                                                                    shortDeadlineConfirm.dateIso,
                                                                  confirmShort: true,
                                                                },
                                                                `Подтвердили дату «Забрать до ${shortDeadlineConfirm.label}»!`,
                                                              );
                                                              setShortDeadlineConfirm(null);
                                                              setStorageDateDraft('');
                                                              setShowStoragePicker(false);
                                                            }}
                                                            className="px-2.5 py-1 font-semibold text-white bg-amber-800 rounded-md"
                                                          >
                                                            Да, в заказе именно эта дата
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              setShortDeadlineConfirm(null)
                                                            }
                                                            className="px-2.5 py-1 font-semibold text-amber-900 bg-white border border-amber-300 rounded-md"
                                                          >
                                                            Отмена
                                                          </button>
                                                        </div>
                                                      </div>
                                                    )}
                                                  </div>
                                                )}

                                                {isExact && !showStoragePicker && (
                                                  <button
                                                    type="button"
                                                    onClick={() => setShowStoragePicker(true)}
                                                    className="text-[11px] font-semibold text-[#5E554F] hover:text-[#181412] underline underline-offset-2"
                                                  >
                                                    Изменить дату «Забрать до»
                                                  </button>
                                                )}
                                                {!editingOrderedPvz ? (
                                                  <div className="pt-1 border-t border-stone-200/60 flex items-center justify-between gap-2 text-[11px]">
                                                    <span className="text-[#5E554F]">
                                                      ПВЗ: <strong className="text-[#181412]">{formatMarketplace(rec.orderMarketplace)} · {rec.orderPvzAddress}</strong>
                                                    </span>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setSelectedMp(rec.orderMarketplace ?? 'wb');
                                                        setSelectedPvz(rec.orderPvzAddress ?? '');
                                                        setEditingOrderedPvz(true);
                                                      }}
                                                      className="font-semibold text-[#D63348] hover:underline shrink-0"
                                                    >
                                                      Исправить ПВЗ
                                                    </button>
                                                  </div>
                                                ) : (
                                                  <div className="p-3 rounded-xl bg-white border border-stone-200 space-y-2.5">
                                                    <div className="text-[11px] font-semibold text-[#181412]">
                                                      Уточните правильный маркетплейс и ПВЗ (получателю придёт уведомление):
                                                    </div>
                                                    <div className="grid grid-cols-2 gap-1.5">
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
                                                            const allowed = getAllowedPvzAddresses(mp, rec.district);
                                                            if (!allowed.includes(selectedPvz)) {
                                                              setSelectedPvz('');
                                                            }
                                                          }}
                                                          className={`py-1.5 px-2.5 text-xs font-bold rounded-lg border transition-colors ${
                                                            selectedMp === mp
                                                              ? 'border-[#181412] bg-[#181412] text-white'
                                                              : 'border-stone-200 bg-[#F8F6F1] text-[#181412]'
                                                          }`}
                                                        >
                                                          {label}
                                                        </button>
                                                      ))}
                                                    </div>
                                                    {selectedMp && (
                                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                        {getAllowedPvzAddresses(selectedMp, rec.district).map((addr) => (
                                                          <button
                                                            key={addr}
                                                            type="button"
                                                            onClick={() => setSelectedPvz(addr)}
                                                            className={`py-1.5 px-2.5 text-[11px] font-semibold rounded-lg border text-left flex items-center gap-1.5 transition-colors ${
                                                              selectedPvz === addr
                                                                ? 'border-[#D63348] bg-[#D63348]/10 text-[#D63348]'
                                                                : 'border-stone-200 bg-white text-[#181412]'
                                                            }`}
                                                          >
                                                            <MapPin className="w-3 h-3 shrink-0" />
                                                            <span>{addr}</span>
                                                          </button>
                                                        ))}
                                                      </div>
                                                    )}
                                                    <div className="flex items-center gap-2">
                                                      <button
                                                        type="button"
                                                        disabled={actionBusy || !selectedMp || !selectedPvz}
                                                        onClick={async () => {
                                                          await callGiftApi(
                                                            '/api/public/gift/ordered',
                                                            {
                                                              marketplace: selectedMp,
                                                              pvzAddress: selectedPvz,
                                                            },
                                                            'Адрес ПВЗ обновлён!',
                                                          );
                                                          setEditingOrderedPvz(false);
                                                        }}
                                                        className="flex-1 py-2 px-3 text-xs font-semibold text-white bg-[#181412] disabled:opacity-40 rounded-lg"
                                                      >
                                                        {actionBusy ? 'Сохраняем...' : 'Сохранить ПВЗ'}
                                                      </button>
                                                      <button
                                                        type="button"
                                                        onClick={() => setEditingOrderedPvz(false)}
                                                        className="py-2 px-3 text-xs font-semibold text-[#5E554F] bg-[#F8F6F1] border border-stone-200 rounded-lg"
                                                      >
                                                        Отмена
                                                      </button>
                                                    </div>
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })()}

                                          {rec.giftStatus === 'arrived_pvz' &&
                                          !isRescueOutgoingAllowed ? (
                                            isRecWaveWaitingArrivals && recCircleWave ? (
                                              (() => {
                                                const remainingCount = Math.max(
                                                  0,
                                                  recCircleWave.totalMembers -
                                                    recCircleWave.arrivedCount,
                                                );
                                                const arrivedPct =
                                                  recCircleWave.totalMembers > 0
                                                    ? Math.min(
                                                        100,
                                                        Math.round(
                                                          (recCircleWave.arrivedCount /
                                                            recCircleWave.totalMembers) *
                                                            100,
                                                        ),
                                                      )
                                                    : 0;
                                                return (
                                                  <div className="space-y-3">
                                                    <div className="p-3.5 rounded-2xl bg-[#F8F6F1] border border-stone-200/90 space-y-3">
                                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2 text-xs font-bold text-[#181412]">
                                                          <PackageCheck className="w-4 h-4 text-[#166544] shrink-0" />
                                                          <span>
                                                            Ваш подарок для {rec.nick} уже в ПВЗ!
                                                          </span>
                                                        </div>
                                                        <span className="text-[11px] font-bold text-[#166544] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-0.5 rounded-full tabular-nums">
                                                          В ПВЗ {recCircleWave.arrivedCount} из{' '}
                                                          {recCircleWave.totalMembers}
                                                        </span>
                                                      </div>

                                                      <div className="space-y-1.5">
                                                        <div className="h-2 w-full rounded-full bg-stone-200/80 overflow-hidden">
                                                          <div
                                                            className="h-full rounded-full bg-[#166544] transition-all duration-300"
                                                            style={{ width: `${arrivedPct}%` }}
                                                          />
                                                        </div>
                                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                                          <div className="p-2.5 rounded-xl bg-white border border-stone-200/80">
                                                            <div className="text-[10.5px] font-semibold text-[#5E554F]">
                                                              Статус круга выдачи
                                                            </div>
                                                            <div className="font-bold text-[#181412] mt-0.5 tabular-nums">
                                                              {remainingCount === 1 &&
                                                              recCircleWave.totalMembers >= 3 ? (
                                                                <>
                                                                  Пришло{' '}
                                                                  {recCircleWave.arrivedCount} ·
                                                                  остался 1 подарок!
                                                                </>
                                                              ) : (
                                                                <>
                                                                  Пришло{' '}
                                                                  {recCircleWave.arrivedCount} ·
                                                                  осталось {remainingCount}
                                                                </>
                                                              )}
                                                            </div>
                                                          </div>
                                                          <div className="p-2.5 rounded-xl bg-white border border-stone-200/80">
                                                            <div className="text-[10.5px] font-semibold text-[#5E554F]">
                                                              Примерно ждём до
                                                            </div>
                                                            <div className="font-bold text-[#181412] mt-0.5">
                                                              {recCircleWave.latestEtaLabel ? (
                                                                <>
                                                                  до {recCircleWave.latestEtaLabel}
                                                                  {recCircleWave.unknownEtaCount &&
                                                                  recCircleWave.unknownEtaCount > 0 ? (
                                                                    <span className="font-medium text-[#5E554F]">
                                                                      {' '}
                                                                      (+
                                                                      {
                                                                        recCircleWave.unknownEtaCount
                                                                      }{' '}
                                                                      без даты)
                                                                    </span>
                                                                  ) : null}
                                                                </>
                                                              ) : recCircleWave.unknownEtaCount &&
                                                                recCircleWave.unknownEtaCount > 0 ? (
                                                                <span className="font-semibold text-[#5E554F]">
                                                                  Уточняем сроки доставки
                                                                </span>
                                                              ) : (
                                                                <span className="font-semibold text-[#5E554F]">
                                                                  Скоро приедут остальные
                                                                </span>
                                                              )}
                                                            </div>
                                                          </div>
                                                        </div>
                                                      </div>

                                                      <p className="text-xs text-[#5E554F] leading-relaxed">
                                                        <strong>Что дальше:</strong> сейчас ничего
                                                        отправлять и выбирать не нужно. Как только
                                                        все {recCircleWave.totalMembers} подарков
                                                        круга приедут в ПВЗ, откроется голосование
                                                        за общий день выдачи, и бот пришлёт
                                                        уведомление.
                                                      </p>
                                                    </div>

                                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-950 leading-relaxed">
                                                      <strong>
                                                        Важно: не делайте скриншот QR / штрих-кода и
                                                        не переписывайте цифры заранее!
                                                      </strong>{' '}
                                                      На WB и Ozon коды меняются каждые сутки —
                                                      старый скрин не сработает. Откроете приложение
                                                      и пришлёте свежий скриншот утром в день
                                                      выдачи.
                                                    </div>
                                                  </div>
                                                );
                                              })()
                                            ) : isRecWaveVotingOpen && recCircleWave ? (
                                              <div className="space-y-3">
                                                <div className="p-3.5 rounded-2xl bg-[#F8F6F1] border border-stone-200/90 space-y-2.5 text-xs">
                                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <div className="flex items-center gap-2 font-bold text-[#181412]">
                                                      <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0" />
                                                      <span>
                                                        Все подарки в ПВЗ — круг выбирает общий день
                                                      </span>
                                                    </div>
                                                    <span className="text-[11px] font-bold text-[#181412] bg-white border border-stone-200 px-2.5 py-0.5 rounded-full tabular-nums">
                                                      Проголосовали {recCircleWave.votedCount} из{' '}
                                                      {recCircleWave.totalMembers}
                                                    </span>
                                                  </div>
                                                  <p className="text-[#5E554F] leading-relaxed">
                                                    {rec.waveVote
                                                      ? `Ваш получатель (${rec.nick}) уже выбрал день! Ждём голоса остальных участников круга — сразу после этого бот зафиксирует общий день выдачи.`
                                                      : `Голосование за общий день уже открыто (${formatWaveDayLabel(
                                                          recCircleWave.day1Date ?? '',
                                                        )}, ${formatWaveDayLabel(
                                                          recCircleWave.day2Date ?? '',
                                                        )}${
                                                          recCircleWave.day3Date
                                                            ? `, ${formatWaveDayLabel(recCircleWave.day3Date)}`
                                                            : ''
                                                        }), но ${rec.nick} ещё не проголосовал(а).`}
                                                  </p>
                                                </div>

                                                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-950 leading-relaxed">
                                                  <strong>
                                                    Важно: не делайте скриншот QR / штрих-кода
                                                    заранее!
                                                  </strong>{' '}
                                                  Код меняется каждые сутки — свежий скрин нужно
                                                  будет прислать в выбранный день выдачи.
                                                </div>

                                                {!rec.waveVote && (
                                                  <button
                                                    type="button"
                                                    disabled={actionBusy}
                                                    onClick={() =>
                                                      callGiftApi(
                                                        '/api/public/gift/nudge-day',
                                                        {},
                                                        'Отправили вашему получателю напоминание проголосовать за день волны!',
                                                      )
                                                    }
                                                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#181412] bg-[#F8F6F1] hover:bg-stone-100 border border-stone-200 rounded-xl disabled:opacity-50"
                                                  >
                                                    <Bell className="w-3.5 h-3.5 text-[#D63348]" />
                                                    Напомнить соседу проголосовать за день
                                                  </button>
                                                )}
                                              </div>
                                            ) : (
                                              <div className="space-y-3">
                                                <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                                  <Clock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                                  <div className="space-y-1.5">
                                                    <div className="font-semibold text-[#181412]">
                                                      Подарок в ПВЗ ({formatMarketplace(rec.orderMarketplace)} · {rec.orderPvzAddress})
                                                    </div>
                                                    <p className="leading-relaxed">
                                                      <strong>Что дальше:</strong> ждём, пока сосед
                                                      выберет удобный день получения — сразу после
                                                      этого бот пришлёт уведомление.
                                                    </p>
                                                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-950 leading-relaxed">
                                                      <strong>
                                                        Важно: не делайте скриншот QR-кода и не
                                                        переписывайте цифры заранее!
                                                      </strong>{' '}
                                                      На WB и Ozon коды меняются каждые сутки —
                                                      вчерашний скриншот утром уже не сработает.
                                                      Откроете приложение в сам день выдачи с 08:00 до
                                                      20:00 после утреннего напоминания в 09:00!
                                                    </div>
                                                  </div>
                                                </div>
                                                <button
                                                  type="button"
                                                  disabled={actionBusy}
                                                  onClick={() =>
                                                    callGiftApi(
                                                      '/api/public/gift/nudge-day',
                                                      {},
                                                      'Отправили вашему получателю напоминание выбрать день!',
                                                    )
                                                  }
                                                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#181412] bg-[#F8F6F1] hover:bg-stone-100 border border-stone-200 rounded-xl disabled:opacity-50"
                                                >
                                                  <Bell className="w-3.5 h-3.5 text-[#D63348]" />
                                                  Напомнить соседу выбрать день
                                                </button>
                                              </div>
                                            )
                                          ) : rec.giftStatus === 'pickup_day_chosen' &&
                                            !isSendCodeDayReached ? (
                                            <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                              <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                              <div className="space-y-1.5">
                                                <div className="font-bold text-[#181412]">
                                                  Общий день выдачи: {rec.pickupDayLabel}
                                                </div>
                                                 <p className="leading-relaxed">
                                                  Приём скриншотов открыт с 08:00 до 20:00 (в 09:00
                                                  утра придёт напоминание в бот). Чем раньше все
                                                  участники сдадут коды, тем быстрее подарки
                                                  откроются одновременно (ПВЗ работают до 21:00).
                                                </p>
                                                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-950 leading-relaxed">
                                                  <strong>Не сохраняйте скриншот QR заранее:</strong> на WB и Ozon код действует 1 день. В нужное утро с 08:00 откроете приложение и возьмёте свежий код дня!
                                                </div>
                                              </div>
                                            </div>
                                          ) : (() => {
                                            const qrWindow = isQrSubmissionWindowOpen(nowMs);
                                            const isQrSubmitClosed = !cabinet.participant.isTest && !qrWindow.open;
                                            const qrTimeStr = `${String(qrWindow.hour).padStart(2, '0')}:${String(qrWindow.minute).padStart(2, '0')}`;
                                            return (
                                            <div className="space-y-3">
                                              {isRescueOutgoingAllowed ? (
                                                <div className="p-3 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] text-xs text-[#9F1239] space-y-1 leading-relaxed">
                                                  <div className="font-bold">
                                                    {rec.earlyRescueState === 'mutual_escrow' ||
                                                    cabinet.participant.earlyRescueState === 'mutual_escrow'
                                                      ? 'Взаимный обмен 1-на-1: отправьте свежий код сейчас'
                                                      : 'Досрочная выдача по сроку хранения в ПВЗ'}
                                                  </div>
                                                  <p>
                                                    {rec.earlyRescueState === 'mutual_escrow' ||
                                                    cabinet.participant.earlyRescueState === 'mutual_escrow'
                                                      ? 'Чтобы посылка не уехала обратно, включён взаимный сейф: как только вы и ваш Санта отправите коды (с 08:00 до 20:00), оба подарка откроются одновременно.'
                                                      : 'Срок хранения посылки в ПВЗ подходит к концу. Откройте приложение маркетплейса и отправьте свежий сегодняшний код (с 08:00 до 20:00), чтобы подарок успели забрать.'}
                                                  </p>
                                                </div>
                                              ) : (
                                                <div className="text-xs font-bold text-[#181412]">
                                                  День выдачи ({rec.pickupDayLabel}) наступил! Откройте {formatMarketplace(rec.orderMarketplace)} и отправьте свежий скриншот QR / штрих-кода (принимаем с 08:00 до 20:00):
                                                </div>
                                              )}
                                              {isQrSubmitClosed && (
                                                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1 leading-relaxed">
                                                  <div className="font-bold">
                                                    Приём скриншотов сейчас закрыт ({qrTimeStr} по Красноярску)
                                                  </div>
                                                  <p>
                                                    Отправлять скриншоты QR и штрих-кодов можно строго с 08:00 до 20:00 — ночные и вечерние коды к утру перестают действовать. Прикрепите свежий скриншот завтра утром с 08:00 (в 09:00 бот пришлёт напоминание).
                                                  </p>
                                                </div>
                                              )}
                                              <div className="text-[11px] text-amber-950 bg-amber-50 border border-amber-200/80 rounded-xl px-3 py-2">
                                                Обязательно прикрепите свежий сегодняшний скриншот (WB QR или штрих-код Ozon целиком, можно весь экран телефона — мы аккуратно впишем его в талон без обрезки). Просто цифры без скриншота не принимаются. Не берите вчерашний скрин: коды меняются каждый день.
                                              </div>

                                              {rec.freshCodeRequestedAt && (
                                                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-medium">
                                                  Ваш получатель запросил свежий код из дома —
                                                  пожалуйста, отправьте свежий скриншот QR / штрих-кода
                                                  (без скриншота код не принимается)!
                                                </div>
                                              )}

                                              {rec.waveCodeSubmittedAt &&
                                                cabinet.wave &&
                                                !cabinet.wave.unlocked &&
                                                !isRescueOutgoingAllowed && (
                                                  <div className="p-3 rounded-xl bg-[#F2FBF6] border border-[#CBEBD9] text-xs text-[#145339] space-y-1">
                                                    <div className="font-bold">
                                                      Код уже сохранён в сейф волны (сдано{' '}
                                                      {cabinet.wave.submittedCount} из{' '}
                                                      {cabinet.wave.totalMembers})
                                                    </div>
                                                    <p>
                                                      Как только остальные участники группы тоже
                                                      отправят коды, все подарки откроются
                                                      одновременно! При необходимости код можно
                                                      заменить ниже.
                                                    </p>
                                                  </div>
                                                )}

                                              {rec.waveCodeSubmittedAt &&
                                                isRescueOutgoingAllowed && (
                                                  <div className="p-3 rounded-xl bg-[#F2FBF6] border border-[#CBEBD9] text-xs text-[#145339] font-medium">
                                                    Ваш код уже сохранён! При необходимости его
                                                    можно обновить ниже.
                                                  </div>
                                                )}

                                              <div className="space-y-2">
                                                <div className="flex flex-wrap items-center gap-3">
                                                  <label
                                                    className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-3 text-xs font-bold text-[#181412] bg-[#FFF1F2] border border-[#FECDD3] rounded-xl transition-colors ${
                                                      isQrSubmitClosed
                                                        ? 'opacity-50 cursor-not-allowed'
                                                        : 'cursor-pointer hover:bg-rose-100/70'
                                                    }`}
                                                  >
                                                    <ImagePlus className="w-4 h-4 text-[#D63348] shrink-0" />
                                                    <span>
                                                      {qrPreview
                                                        ? 'Скриншот QR / штрих-кода прикреплён'
                                                        : 'Прикрепить скрин QR / штрих-кода *'}
                                                    </span>
                                                    <input
                                                      type="file"
                                                      accept="image/*,.heic,.heif"
                                                      disabled={isQrSubmitClosed}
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
                                                  /^data:image\/(heic|heif|tiff)/i.test(qrPreview) ? (
                                                    <div className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-xs text-emerald-900">
                                                      Фото формата iPhone (HEIC) прикреплено — сервер сконвертирует его автоматически при отправке.
                                                    </div>
                                                  ) : (
                                                    <img
                                                      src={qrPreview}
                                                      alt="Предпросмотр QR или штрих-кода"
                                                      className="max-h-72 w-auto max-w-full rounded-xl border border-stone-200 object-contain bg-white"
                                                    />
                                                  )
                                                )}
                                              </div>

                                              <input
                                                type="text"
                                                value={codeInput}
                                                disabled={isQrSubmitClosed}
                                                onChange={(e) => setCodeInput(e.target.value)}
                                                placeholder="Цифры кода — необязательно, только в дополнение к скрину"
                                                className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F8F6F1] border border-stone-200 rounded-xl disabled:opacity-50"
                                              />

                                              <motion.button
                                                type="button"
                                                whileTap={{ scale: 0.985 }}
                                                disabled={actionBusy || !qrPreview || isQrSubmitClosed}
                                                onClick={async () => {
                                                  await callGiftApi(
                                                    '/api/public/gift/send-code',
                                                    { codeText: codeInput, qrImage: qrPreview },
                                                    'Код отправлен!',
                                                  );
                                                  setCodeInput('');
                                                  setQrPreview(null);
                                                }}
                                                className="w-full py-3.5 px-4 text-xs sm:text-sm font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-40 rounded-full transition-colors"
                                              >
                                                {actionBusy
                                                  ? 'Отправляем...'
                                                  : isQrSubmitClosed
                                                    ? 'Приём открыт с 08:00 до 20:00'
                                                    : rec.waveCodeSubmittedAt
                                                      ? 'Обновить код'
                                                      : 'Отправить код выдачи'}
                                              </motion.button>
                                            </div>
                                            );
                                          })()}
                                        </div>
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

                                          {showResendForm && (() => {
                                            const qrWindow = isQrSubmissionWindowOpen(nowMs);
                                            const isQrSubmitClosed = !cabinet.participant.isTest && !qrWindow.open;
                                            return (
                                            <div className="p-3 bg-[#F8F6F1] border border-stone-200 rounded-xl space-y-2.5">
                                              {isQrSubmitClosed && (
                                                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950">
                                                  Приём скриншотов работает с 08:00 до 20:00 (по Красноярску). Отправьте свежий скриншот утром с 08:00.
                                                </div>
                                              )}
                                              <div className="flex flex-wrap items-center gap-2">
                                                <label
                                                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold bg-[#FFF1F2] border border-[#FECDD3] text-[#181412] rounded-lg ${
                                                    isQrSubmitClosed ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'
                                                  }`}
                                                >
                                                  <ImagePlus className="w-3.5 h-3.5 text-[#D63348]" />
                                                  <span>
                                                    {qrPreview ? 'Скрин QR / штрих-кода выбран' : 'Прикрепить скрин QR / штрих-кода *'}
                                                  </span>
                                                  <input
                                                    type="file"
                                                    accept="image/*,.heic,.heif"
                                                    disabled={isQrSubmitClosed}
                                                    onChange={handleQrFileSelect}
                                                    className="hidden"
                                                  />
                                                </label>
                                              </div>
                                              <input
                                                type="text"
                                                value={codeInput}
                                                disabled={isQrSubmitClosed}
                                                onChange={(e) => setCodeInput(e.target.value)}
                                                placeholder="Цифры кода — необязательно (в дополнение к скрину)..."
                                                className="w-full px-3 py-2 text-sm font-mono bg-white border border-stone-200 rounded-xl disabled:opacity-50"
                                              />
                                              <div>
                                                <button
                                                  type="button"
                                                  disabled={actionBusy || !qrPreview || isQrSubmitClosed}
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
                                                  {isQrSubmitClosed ? 'Приём с 08:00 до 20:00' : 'Отправить'}
                                                </button>
                                              </div>
                                            </div>
                                            );
                                          })()}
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
                                      ? cabinet.wave &&
                                        (!cabinet.wave.day1Date || !cabinet.wave.day2Date)
                                        ? `В ПВЗ ${cabinet.wave.arrivedCount} из ${cabinet.wave.totalMembers} · ждём круг`
                                        : 'Подарок в ПВЗ — выберите день'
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
                            className={`rounded-[16px] border overflow-hidden transition-colors ${
                              step5Phase === 'completed'
                                ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                                : step5Phase === 'active' || open
                                  ? 'bg-[#FFF1F2] border-[#FECDD3]'
                                  : 'bg-[#F7F6F2] border-stone-200/85'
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
                                  <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                                ) : isExcluded || hasUnorderedOutgoing ? (
                                  <Lock className="w-4 h-4 text-[#BE123C] shrink-0" />
                                ) : step5Phase === 'active' ? (
                                  <Gift className="w-4 h-4 text-[#BE123C] shrink-0" />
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
                                        Участие в игре закрыто
                                      </div>
                                      <p>
                                        Вы исключены из активного круга, так как подарок соседу не
                                        был заказан до срока ({AUTO_EXCLUDE_DEADLINE_LABEL}), а подарок,
                                        который должен был приехать к вам, передан другому соседу. Вопросы —{' '}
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
                                                ? `Ваш Санта уже оформил заказ для вас! Чтобы разблокировать получение, закажите подарок соседу до ${ORDER_DEADLINE_LABEL} и нажмите «Я заказал подарок!» на Шаге 4 (иначе после ${AUTO_EXCLUDE_DEADLINE_LABEL} участие закроется).`
                                                : `Сначала закажите подарок соседу (${rec?.nick}) до ${ORDER_DEADLINE_LABEL} и отметьте его на Шаге 4 (крайний срок — ${AUTO_EXCLUDE_DEADLINE_LABEL}). Без этого участие закроется.`}
                                          </p>
                                        </div>
                                      </div>
                                      <button
                                        type="button"
                                        onClick={() => setActiveCabinetStepOverride('step4')}
                                        className="w-full py-3 px-4 text-xs font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] rounded-full transition-colors"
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
                                    cabinet.participant.reorderedAt ? (
                                      <div className="p-3.5 rounded-2xl bg-sky-50 border border-sky-200 flex items-start gap-2.5 text-xs text-sky-900">
                                        <Package className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                                        <div className="space-y-1">
                                          <div className="font-bold text-sky-950">
                                            Подарок перезаказан!
                                            {cabinet.participant.orderEtaLabel &&
                                            cabinet.participant.orderEtaLabel !== 'Пока не точно'
                                              ? ` Ожидаемая доставка: ${cabinet.participant.orderEtaLabel}.`
                                              : ''}
                                          </div>
                                          <p className="leading-relaxed text-sky-800">
                                            Спокойно ждите уведомления — как только посылка приедет в
                                            ПВЗ (
                                            {formatMarketplace(cabinet.participant.orderMarketplace)}
                                            {cabinet.participant.orderPvzAddress
                                              ? ` · ${cabinet.participant.orderPvzAddress}`
                                              : ''}
                                            ), вы сможете запросить свежий скрин выдачи.
                                          </p>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex items-start gap-2.5 text-xs text-[#5E554F]">
                                        <Package className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                        <div>
                                          <div className="font-semibold text-[#181412]">
                                            Подарок едет с{' '}
                                            {formatMarketplace(cabinet.participant.orderMarketplace)}!
                                            {cabinet.participant.orderEtaLabel &&
                                            cabinet.participant.orderEtaLabel !== 'Пока не точно'
                                              ? ` (примерно приедет: ${cabinet.participant.orderEtaLabel})`
                                              : ''}
                                          </div>
                                          <p className="mt-0.5">
                                            Кнопки выбора дня откроются автоматически, как только
                                            Санта отметит прибытие заказа в ПВЗ.
                                          </p>
                                        </div>
                                      </div>
                                    )
                                  ) : (myStatus === 'arrived_pvz' || myStatus === 'pickup_day_chosen') &&
                                    cabinet.participant.earlyRescueState === 'pledge_required' ? (
                                    <div className="p-4 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] space-y-3 text-xs text-[#181412]">
                                      <div className="font-bold text-sm text-[#9F1239]">
                                        Срок хранения вашего подарка в ПВЗ подходит к концу!
                                      </div>
                                      <p className="leading-relaxed text-[#5E554F]">
                                        Ваш подарок в ПВЗ ({formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                        {cabinet.participant.orderPvzAddress}) скоро может уехать обратно. Чтобы
                                        выдать его вам досрочно без общей волны, подтвердите обязательство: как
                                        только ваш отправленный подарок для соседа доедет в ПВЗ, вы обязательно
                                        передадите свежий код выдачи.
                                      </p>
                                      <motion.button
                                        type="button"
                                        whileTap={{ scale: 0.985 }}
                                        disabled={actionBusy}
                                        onClick={() =>
                                          callGiftApi(
                                            '/api/public/gift/rescue-pledge',
                                            {},
                                            'Обязательство принято!',
                                          )
                                        }
                                        className="w-full py-3 px-4 text-xs font-bold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-50 rounded-full transition-colors"
                                      >
                                        {actionBusy
                                          ? 'Сохраняем...'
                                          : 'Обязуюсь отправить код — открыть мой подарок'}
                                      </motion.button>
                                    </div>
                                  ) : (myStatus === 'arrived_pvz' || myStatus === 'pickup_day_chosen') &&
                                    cabinet.participant.earlyRescueState === 'mutual_escrow' ? (
                                    <div className="p-4 rounded-2xl bg-[#FFF1F2] border border-[#FECDD3] space-y-3 text-xs text-[#181412]">
                                      <div className="font-bold text-sm text-[#9F1239]">
                                        Взаимный обмен 1-на-1 по сроку хранения в ПВЗ
                                      </div>
                                      <p className="leading-relaxed text-[#5E554F]">
                                        Чтобы подарок не вернулся на склад и обмен был честным с обеих сторон,
                                        ваш код и код от вашего отправленного подарка откроются одновременно,
                                        как только оба Санты отправят их в сейф.
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() => setActiveCabinetStepOverride('step4')}
                                        className="w-full py-3 px-4 text-xs font-bold text-white bg-[#D92638] hover:bg-[#B81D2D] rounded-full transition-colors"
                                      >
                                        Перейти к Шагу 4 и отправить код соседу
                                      </button>
                                    </div>
                                  ) : myStatus === 'arrived_pvz' ? (
                                    (() => {
                                      if (
                                        cabinet.wave &&
                                        (!cabinet.wave.day1Date || !cabinet.wave.day2Date)
                                      ) {
                                        const myWaveRemaining = Math.max(
                                          0,
                                          cabinet.wave.totalMembers - cabinet.wave.arrivedCount,
                                        );
                                        const myWavePct =
                                          cabinet.wave.totalMembers > 0
                                            ? Math.min(
                                                100,
                                                Math.round(
                                                  (cabinet.wave.arrivedCount /
                                                    cabinet.wave.totalMembers) *
                                                    100,
                                                ),
                                              )
                                            : 0;
                                        return (
                                          <div className="space-y-2.5 text-xs text-[#5E554F]">
                                            {cabinet.participant.earlyRescueState === 'active_owed' && (
                                              <div className="p-3 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] text-[#145339] leading-relaxed">
                                                <strong>Досрочная выдача активна:</strong> как только ваш Санта
                                                отправит свежий код, он сразу откроется здесь и в боте.
                                              </div>
                                            )}
                                            <div className="p-3.5 rounded-2xl bg-[#F8F6F1] border border-stone-200/90 space-y-2.5">
                                              <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="font-bold text-[#181412]">
                                                  Ваш подарок уже в ПВЗ{' '}
                                                  {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                                  · {cabinet.participant.orderPvzAddress}!
                                                </div>
                                                <span className="text-[11px] font-bold text-[#166544] bg-[#ECFDF5] border border-[#A7F3D0] px-2.5 py-0.5 rounded-full tabular-nums">
                                                  В ПВЗ {cabinet.wave.arrivedCount} из{' '}
                                                  {cabinet.wave.totalMembers}
                                                </span>
                                              </div>
                                              {(() => {
                                                const myEffIso =
                                                  cabinet.participant.pvzStorageDeadlineDate ||
                                                  computeEstimatedStorageDeadlineDate(
                                                    cabinet.participant.orderMarketplace,
                                                    cabinet.participant.pvzArrivedAt,
                                                  );
                                                const myDaysLeft =
                                                  getDaysLeftUntilKrasnoyarskDate(myEffIso);
                                                return (
                                                  <div className="text-[11px] font-semibold text-[#5E554F] tabular-nums">
                                                    Хранение в ПВЗ: до {formatShortRuDate(myEffIso)}
                                                    {myDaysLeft !== null
                                                      ? ` (осталось ${myDaysLeft} дн.)`
                                                      : ''}
                                                  </div>
                                                );
                                              })()}
                                              <div className="space-y-1.5">
                                                <div className="h-2 w-full rounded-full bg-stone-200/80 overflow-hidden">
                                                  <div
                                                    className="h-full rounded-full bg-[#166544] transition-all duration-300"
                                                    style={{ width: `${myWavePct}%` }}
                                                  />
                                                </div>
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                                  <div className="p-2.5 rounded-xl bg-white border border-stone-200/80">
                                                    <div className="text-[10.5px] font-semibold text-[#5E554F]">
                                                      Статус круга выдачи
                                                    </div>
                                                    <div className="font-bold text-[#181412] mt-0.5 tabular-nums">
                                                      {myWaveRemaining === 1 &&
                                                      cabinet.wave.totalMembers >= 3 ? (
                                                        <>
                                                          Пришло {cabinet.wave.arrivedCount} · остался
                                                          1 подарок!
                                                        </>
                                                      ) : (
                                                        <>
                                                          Пришло {cabinet.wave.arrivedCount} · осталось{' '}
                                                          {myWaveRemaining}
                                                        </>
                                                      )}
                                                    </div>
                                                  </div>
                                                  <div className="p-2.5 rounded-xl bg-white border border-stone-200/80">
                                                    <div className="text-[10.5px] font-semibold text-[#5E554F]">
                                                      Примерно ждём до
                                                    </div>
                                                    <div className="font-bold text-[#181412] mt-0.5">
                                                      {cabinet.wave.latestEtaLabel ? (
                                                        <>
                                                          до {cabinet.wave.latestEtaLabel}
                                                          {cabinet.wave.unknownEtaCount &&
                                                          cabinet.wave.unknownEtaCount > 0 ? (
                                                            <span className="font-medium text-[#5E554F]">
                                                              {' '}
                                                              (+{cabinet.wave.unknownEtaCount} без
                                                              даты)
                                                            </span>
                                                          ) : null}
                                                        </>
                                                      ) : cabinet.wave.unknownEtaCount &&
                                                        cabinet.wave.unknownEtaCount > 0 ? (
                                                        <span className="font-semibold text-[#5E554F]">
                                                          Уточняем сроки доставки
                                                        </span>
                                                      ) : (
                                                        <span className="font-semibold text-[#5E554F]">
                                                          Скоро приедут остальные
                                                        </span>
                                                      )}
                                                    </div>
                                                  </div>
                                                </div>
                                              </div>
                                              <p className="leading-relaxed">
                                                <strong>Что дальше:</strong> как только все{' '}
                                                {cabinet.wave.totalMembers} подарков круга доедут,
                                                здесь и в боте откроется голосование за общий день
                                                выдачи. Заранее ничего делать не нужно!
                                              </p>
                                            </div>
                                          </div>
                                        );
                                      }
                                      const hasOutgoingCheck = Boolean(
                                        rec && rec.orderMarketplace && rec.orderPvzAddress,
                                      );
                                        const isPrePickupReady =
                                          !hasOutgoingCheck ||
                                          Boolean(cabinet.participant.prePickupVerified) ||
                                          prePickupConfirmed;
                                        const renderPrePickupChecklist = () =>
                                          hasOutgoingCheck && rec ? (
                                            <div className="p-3.5 rounded-2xl bg-[#FFF7ED] border border-amber-200 space-y-2.5 text-xs">
                                              <div className="font-bold text-[#9A3412]">
                                                Перед выбором дня проверьте ваш отправленный заказ (для {rec.nick}):
                                              </div>
                                              <div className="space-y-1 text-[#181412] bg-white/80 border border-amber-200/70 rounded-xl p-2.5">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <span>
                                                    ПВЗ заказа:{' '}
                                                    <strong>
                                                      {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                                      {rec.orderPvzAddress}
                                                    </strong>
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      setSelectedMp(rec.orderMarketplace ?? 'wb');
                                                      setSelectedPvz(rec.orderPvzAddress ?? '');
                                                      setEditingStep5Pvz((v) => !v);
                                                    }}
                                                    className="text-[11px] font-semibold text-[#D63348] hover:underline shrink-0"
                                                  >
                                                    {editingStep5Pvz ? 'Скрыть' : 'Исправить ПВЗ'}
                                                  </button>
                                                </div>
                                                <div className="text-[11px] text-[#5E554F]">
                                                  В приложении {formatMarketplace(rec.orderMarketplace)} убедитесь, что адрес совпадает и товар <strong>уже оплачен</strong> (не «оплата при получении»).
                                                </div>
                                              </div>

                                              {editingStep5Pvz && (
                                                <div className="p-3 rounded-xl bg-white border border-stone-200 space-y-2">
                                                  <div className="grid grid-cols-2 gap-1.5">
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
                                                          const allowed = getAllowedPvzAddresses(mp, rec.district);
                                                          if (!allowed.includes(selectedPvz)) {
                                                            setSelectedPvz('');
                                                          }
                                                        }}
                                                        className={`py-1.5 px-2.5 text-xs font-bold rounded-lg border ${
                                                          selectedMp === mp
                                                            ? 'border-[#181412] bg-[#181412] text-white'
                                                            : 'border-stone-200 bg-[#F8F6F1] text-[#181412]'
                                                        }`}
                                                      >
                                                        {label}
                                                      </button>
                                                    ))}
                                                  </div>
                                                  {selectedMp && (
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                                      {getAllowedPvzAddresses(selectedMp, rec.district).map((addr) => (
                                                        <button
                                                          key={addr}
                                                          type="button"
                                                          onClick={() => setSelectedPvz(addr)}
                                                          className={`py-1.5 px-2.5 text-[11px] font-semibold rounded-lg border text-left flex items-center gap-1.5 ${
                                                            selectedPvz === addr
                                                              ? 'border-[#D63348] bg-[#D63348]/10 text-[#D63348]'
                                                              : 'border-stone-200 bg-white text-[#181412]'
                                                          }`}
                                                        >
                                                          <MapPin className="w-3 h-3 shrink-0" />
                                                          <span>{addr}</span>
                                                        </button>
                                                      ))}
                                                    </div>
                                                  )}
                                                  <div className="flex items-center gap-2">
                                                    <button
                                                      type="button"
                                                      disabled={actionBusy || !selectedMp || !selectedPvz}
                                                      onClick={async () => {
                                                        await callGiftApi(
                                                          '/api/public/gift/ordered',
                                                          {
                                                            marketplace: selectedMp,
                                                            pvzAddress: selectedPvz,
                                                          },
                                                          'Адрес ПВЗ обновлён!',
                                                        );
                                                        setEditingStep5Pvz(false);
                                                      }}
                                                      className="flex-1 py-2 px-3 text-xs font-semibold text-white bg-[#181412] disabled:opacity-40 rounded-lg"
                                                    >
                                                      {actionBusy ? 'Сохраняем...' : 'Сохранить ПВЗ'}
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => setEditingStep5Pvz(false)}
                                                      className="py-2 px-3 text-xs font-semibold text-[#5E554F] bg-[#F8F6F1] border border-stone-200 rounded-lg"
                                                    >
                                                      Отмена
                                                    </button>
                                                  </div>
                                                </div>
                                              )}

                                              {!cabinet.participant.prePickupVerified && (
                                                <label className="flex items-start gap-2.5 cursor-pointer select-none pt-0.5">
                                                  <input
                                                    type="checkbox"
                                                    checked={prePickupConfirmed}
                                                    onChange={(e) => setPrePickupConfirmed(e.target.checked)}
                                                    className="mt-0.5 accent-[#D92638]"
                                                  />
                                                  <span className="text-[11.5px] font-semibold text-[#181412] leading-snug">
                                                    Проверил(а) в приложении {formatMarketplace(rec.orderMarketplace)}: товар для {rec.nick} уже оплачен (не при получении) и ПВЗ указан верно
                                                  </span>
                                                </label>
                                              )}

                                              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                                {!isPrePickupReady && (
                                                  <span className="text-[11px] font-medium text-[#9A3412]">
                                                    Отметьте галочку выше, чтобы открыть выбор дня
                                                  </span>
                                                )}
                                                <button
                                                  type="button"
                                                  disabled={actionBusy}
                                                  onClick={() =>
                                                    callGiftApi(
                                                      '/api/public/issue',
                                                      {
                                                        issueNote: `Проверка перед выбором дня: заказ для ${rec.nick} (${formatMarketplace(rec.orderMarketplace)} · ${rec.orderPvzAddress}) не оплачен / нужна помощь`,
                                                      },
                                                      'Передали организатору @mondarink, он поможет с оплатой заказа до выдачи!',
                                                    )
                                                  }
                                                  className="text-[11px] font-medium text-[#9A3412] hover:underline ml-auto"
                                                >
                                                  Товар не оплачен / нужна помощь
                                                </button>
                                              </div>
                                            </div>
                                          ) : null;

                                        return cabinet.wave ? (
                                          <div className="space-y-3">
                                            <div className="text-xs text-[#181412] space-y-1">
                                              <div className="font-bold">
                                                Все подарки вашей волны приехали в ПВЗ! Выберите удобный день:
                                              </div>
                                              <p className="text-[#5E554F] leading-relaxed">
                                                Ваш подарок в ПВЗ:{' '}
                                                <strong>
                                                  {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                                  · {cabinet.participant.orderPvzAddress}
                                                </strong>
                                                . Побеждает большинство (проголосовало{' '}
                                                <strong className="tabular-nums">
                                                  {cabinet.wave.votedCount} из {cabinet.wave.totalMembers}
                                                </strong>
                                                ). Если большинство выберет другой день — просто отправьте код с телефона, а утром на следующий день запросите свежий код дома.
                                              </p>
                                            </div>

                                            {renderPrePickupChecklist()}

                                            <div
                                              className={`grid grid-cols-1 gap-2 ${
                                                cabinet.wave.day3Date
                                                  ? 'sm:grid-cols-2'
                                                  : 'sm:grid-cols-3'
                                              }`}
                                            >
                                              {(
                                                [
                                                  {
                                                    choice: 'day1' as const,
                                                    label: formatWaveDayLabel(
                                                      cabinet.wave.day1Date ?? '',
                                                    ),
                                                  },
                                                  {
                                                    choice: 'day2' as const,
                                                    label: formatWaveDayLabel(
                                                      cabinet.wave.day2Date ?? '',
                                                    ),
                                                  },
                                                  ...(cabinet.wave.day3Date
                                                    ? [
                                                        {
                                                          choice: 'day3' as const,
                                                          label: formatWaveDayLabel(
                                                            cabinet.wave.day3Date,
                                                          ),
                                                        },
                                                      ]
                                                    : []),
                                                  {
                                                    choice: 'any' as const,
                                                    label: cabinet.wave.day3Date
                                                      ? 'Любой из 3 дней'
                                                      : 'Любой из 2 дней',
                                                  },
                                                ] as const
                                              ).map((opt) => {
                                                const selected = cabinet.wave?.myVote === opt.choice;
                                                return (
                                                  <motion.button
                                                    key={opt.choice}
                                                    type="button"
                                                    whileTap={{ scale: 0.98 }}
                                                    disabled={actionBusy || (!selected && !isPrePickupReady)}
                                                    onClick={() =>
                                                      callGiftApi(
                                                        '/api/public/gift/wave-vote',
                                                        { vote: opt.choice, verifiedPvzAndPaid: true },
                                                        `Ваш выбор записан: ${opt.label}`,
                                                      )
                                                    }
                                                    className={`py-2.5 px-3 min-h-[40px] text-xs font-semibold rounded-full border transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                                                      selected
                                                        ? 'bg-[#D92638] text-white border-[#D92638]'
                                                        : 'bg-[#F7F6F2] text-[#1C1917] hover:bg-[#D92638] hover:text-white border-stone-200'
                                                    }`}
                                                  >
                                                    {selected ? `✓ ${opt.label}` : opt.label}
                                                  </motion.button>
                                                );
                                              })}
                                            </div>
                                          </div>
                                        ) : (
                                          <div className="space-y-3">
                                            <p className="text-xs text-[#181412] font-medium">
                                              Подарок приехал в ПВЗ{' '}
                                              <strong>
                                                {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                                · {cabinet.participant.orderPvzAddress}
                                              </strong>
                                              ! Выберите день, когда зайдёте за ним:
                                            </p>

                                            {renderPrePickupChecklist()}

                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                              {pickupDayOptions.map((opt) => (
                                                <motion.button
                                                  key={opt.offsetDays}
                                                  type="button"
                                                  whileTap={{ scale: 0.98 }}
                                                  disabled={actionBusy || !isPrePickupReady}
                                                  onClick={() =>
                                                    callGiftApi(
                                                      '/api/public/gift/choose-day',
                                                      { offsetDays: opt.offsetDays, verifiedPvzAndPaid: true },
                                                      `Записали выбранный день: ${opt.label}!`,
                                                    )
                                                  }
                                                  className="py-2.5 px-3 text-xs font-semibold text-[#1C1917] bg-[#F7F6F2] hover:bg-[#D92638] hover:text-white border border-stone-200 rounded-full transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                                                >
                                                  {opt.label}
                                                </motion.button>
                                              ))}
                                            </div>
                                          </div>
                                        );
                                      })()
                                  ) : myStatus === 'pickup_day_chosen' ? (
                                    <div className="space-y-3 text-xs text-[#5E554F]">
                                      <div className="flex items-start gap-2.5">
                                        <CalendarClock className="w-4 h-4 text-[#D63348] shrink-0 mt-0.5" />
                                        <div className="space-y-1">
                                          <div className="font-bold text-[#181412]">
                                            {cabinet.participant.freshCodeRequestedAt
                                              ? 'Запрос на свежий код отправлен Санте'
                                              : cabinet.participant.waveUnlockedAt
                                                ? 'Старый QR-код удалён в 22:00 после закрытия ПВЗ'
                                                : `День вашей волны: ${cabinet.participant.pickupDayLabel}`}
                                          </div>
                                          <p className="leading-relaxed">
                                            ПВЗ:{' '}
                                            {formatMarketplace(cabinet.participant.orderMarketplace)}{' '}
                                            · {cabinet.participant.orderPvzAddress}.{' '}
                                            {cabinet.participant.freshCodeRequestedAt
                                              ? 'Как только ваш Санта обновит скриншот QR-кода — он сразу появится здесь и в боте.'
                                              : cabinet.participant.waveUnlockedAt
                                                ? 'Вчерашний штрих-код уже не действует. Подскажите: вы успели забрать подарок или нужен свежий QR-код на сегодня?'
                                                : cabinet.wave
                                                  ? `Сдано кодов в группе: ${cabinet.wave.submittedCount} из ${cabinet.wave.totalMembers}. Чем быстрее все сдадут коды, тем раньше откроются подарки (ПВЗ до 21:00)!`
                                                  : 'Утром этого дня Санта пришлёт свежий код сюда и в бот.'}
                                          </p>
                                        </div>
                                      </div>

                                      {cabinet.participant.waveUnlockedAt && (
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
                                            ✅ Да, я уже забрал подарок!
                                          </motion.button>
                                          {!cabinet.participant.freshCodeRequestedAt && (
                                            <button
                                              type="button"
                                              disabled={actionBusy}
                                              onClick={() =>
                                                callGiftApi(
                                                  '/api/public/gift/bad-code',
                                                  {},
                                                  'Запрос на свежий код отправлен вашему Санте — ждите ответ перед выходом в ПВЗ!',
                                                )
                                              }
                                              className="px-4 py-2.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 hover:bg-stone-100 rounded-xl"
                                            >
                                              🔁 Нет, нужен свежий код на сегодня
                                            </button>
                                          )}
                                        </div>
                                      )}

                                      {!cabinet.participant.freshCodeRequestedAt &&
                                        !cabinet.participant.waveUnlockedAt &&
                                        cabinet.wave &&
                                        cabinet.wave.myVote &&
                                        cabinet.wave.agreedDate &&
                                        (() => {
                                          const w = cabinet.wave!;
                                          const votedDate =
                                            w.myVote === 'day1'
                                              ? w.day1Date
                                              : w.myVote === 'day2'
                                                ? w.day2Date
                                                : w.myVote === 'day3'
                                                  ? w.day3Date
                                                  : null;
                                          if (!votedDate || votedDate <= w.agreedDate!) return null;
                                          return (
                                            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 leading-relaxed">
                                              Большинство выбрало{' '}
                                              <strong>{cabinet.participant.pickupDayLabel}</strong>. Если
                                              не получается зайти в ПВЗ в этот день — ничего
                                              страшного: просто отправьте код своему получателю с
                                              телефона как можно раньше, а в ваш выбранный день ({formatWaveDayLabel(votedDate)}) с утра спокойно{' '}
                                              <strong>из дома</strong> нажмите кнопку «Нужен свежий
                                              код»!
                                            </div>
                                          );
                                        })()}
                                    </div>
                                  ) : myStatus === 'code_sent' ? (
                                    <div className="space-y-3">
                                      <div className="bg-white border border-stone-200 rounded-2xl overflow-hidden shadow-xs">
                                        {/* Coral Festive Header */}
                                        <div className="bg-[#D92638] px-4 py-3.5 text-white space-y-1">
                                          <span className="inline-block px-2.5 py-0.5 rounded-full bg-white/20 text-[10px] font-bold tracking-wide uppercase">
                                            ТАЛОН ВЫДАЧИ ·{' '}
                                            {cabinet.participant.pickupDayLabel || 'СЕГОДНЯ'}
                                          </span>
                                          <div className="text-lg font-extrabold leading-tight">
                                            Сегодня за подарком!
                                          </div>
                                          <div className="text-[11px] text-rose-100">
                                            Для {cabinet.participant.nick} · покажите на кассе ПВЗ
                                          </div>
                                        </div>

                                        <div className="p-4 space-y-3.5">
                                          {/* Code & QR/Barcode Main Block (Full-width uncropped for Ozon barcodes & full phone screenshots) */}
                                          <div className="space-y-2.5">
                                            {cabinet.participant.pickupQrImage && (
                                              <div className="p-2.5 bg-white border border-slate-200 rounded-2xl flex flex-col items-center justify-center gap-2">
                                                <button
                                                  type="button"
                                                  onClick={() => setRawQrModalOpen(true)}
                                                  className="w-full cursor-zoom-in rounded-xl overflow-hidden focus:outline-none focus:ring-2 focus:ring-[#D92638]"
                                                  title="Нажмите, чтобы открыть оригинал во весь экран"
                                                >
                                                  <img
                                                    src={cabinet.participant.pickupQrImage}
                                                    alt="QR или штрих-код выдачи подарка"
                                                    className="w-full max-h-[540px] rounded-xl object-contain"
                                                  />
                                                </button>
                                                <div className="flex flex-wrap items-center justify-between gap-2 w-full px-1">
                                                  <span className="text-[10px] text-slate-500">
                                                    Покажите этот QR / штрих-код на сканере ПВЗ
                                                  </span>
                                                  <button
                                                    type="button"
                                                    onClick={() => setRawQrModalOpen(true)}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-[#181412] bg-[#FAF8F4] hover:bg-stone-100 border border-stone-200 rounded-lg transition-colors"
                                                  >
                                                    <Maximize2 className="w-3.5 h-3.5 text-[#D92638]" />
                                                    Открыть оригинал во весь экран
                                                  </button>
                                                </div>
                                              </div>
                                            )}

                                            {cabinet.participant.pickupCodeText && (
                                              <div className="p-3.5 rounded-2xl bg-[#FAF8F4] border border-[#E7E2D8] flex flex-col justify-between gap-2">
                                                <div className="flex items-center justify-between gap-2">
                                                  <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                                                    Цифровой код в ПВЗ
                                                  </div>
                                                  <div
                                                    className={`inline-flex items-center px-2.5 py-0.5 rounded-lg text-[10px] font-bold ${
                                                      cabinet.participant.orderMarketplace === 'ozon'
                                                        ? 'bg-blue-50 text-blue-700'
                                                        : 'bg-purple-50 text-purple-700'
                                                    }`}
                                                  >
                                                    {formatMarketplace(
                                                      cabinet.participant.orderMarketplace,
                                                    )}{' '}
                                                    · на кассе
                                                  </div>
                                                </div>
                                                <div className="flex items-center justify-between gap-2">
                                                  <span className="text-2xl sm:text-3xl font-mono font-extrabold text-[#181412] tracking-wider tabular-nums break-all">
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
                                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#181412] bg-white hover:bg-stone-50 border border-stone-200 rounded-xl shrink-0"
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
                                              </div>
                                            )}
                                          </div>

                                          {/* Perforation Divider */}
                                          <div className="border-t-2 border-dashed border-stone-200" />

                                          {/* Address Block */}
                                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                                            <div className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                                              Куда идти (адрес ПВЗ)
                                            </div>
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span
                                                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold text-white ${
                                                  cabinet.participant.orderMarketplace === 'ozon'
                                                    ? 'bg-[#005BFF]'
                                                    : 'bg-[#8B1FA9]'
                                                }`}
                                              >
                                                {cabinet.participant.orderMarketplace === 'ozon'
                                                  ? 'OZON'
                                                  : 'WB'}
                                              </span>
                                              <span className="text-xs sm:text-sm font-extrabold text-[#181412]">
                                                {cabinet.participant.orderPvzAddress ||
                                                  'ПВЗ по заказу'}
                                              </span>
                                            </div>
                                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
                                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                                              Режим работы ПВЗ: 09:00–21:00
                                            </div>
                                          </div>

                                          {/* Only Today Warning */}
                                          <div className="p-3 rounded-xl bg-[#FFFBEB] border border-[#FCD34D] text-[11px] text-[#78350F] leading-relaxed">
                                            <div className="font-extrabold text-[#92400E]">
                                              Важно: код действует только сегодня!
                                            </div>
                                            На WB и Ozon код меняется каждые сутки. Если пойдёте
                                            завтра — спокойно дома нажмите «Нужен свежий код».
                                          </div>

                                          {/* Linked Card Payment Hint */}
                                          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-[11px] text-sky-900 leading-relaxed">
                                            <div className="font-extrabold text-sky-950">
                                              Если скажут «товар не оплачен» — не отказывайтесь!
                                            </div>
                                            Попросите сотрудника ПВЗ: «Спишите с привязанной карты»
                                            — деньги на карте есть.
                                          </div>
                                        </div>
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
                                              'Запрос на свежий код отправлен вашему Санте — ждите ответ перед выходом в ПВЗ!',
                                            )
                                          }
                                          className="px-4 py-2.5 text-xs font-semibold text-[#181412] bg-[#F8F6F1] border border-stone-200 hover:bg-stone-100 rounded-xl"
                                        >
                                          Нужен свежий код (запросить дома)
                                        </button>

                                        {!confirmFakeReport ? (
                                          <button
                                            type="button"
                                            disabled={actionBusy}
                                            onClick={() => setConfirmFakeReport(true)}
                                            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-xl"
                                          >
                                            <AlertTriangle className="w-3.5 h-3.5" />
                                            Код не работает / фейк
                                          </button>
                                        ) : (
                                          <div className="flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={actionBusy}
                                              onClick={async () => {
                                                await callGiftApi(
                                                  '/api/public/gift/report-fake',
                                                  {},
                                                  'Жалоба отправлена организатору — мы уже разбираемся.',
                                                );
                                                setConfirmFakeReport(false);
                                              }}
                                              className="px-3.5 py-2.5 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-xl"
                                            >
                                              Подтвердить жалобу
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmFakeReport(false)}
                                              className="px-2.5 py-2.5 text-xs text-[#5E554F] hover:text-[#181412]"
                                            >
                                              Отмена
                                            </button>
                                          </div>
                                        )}
                                      </div>
                                    </div>
                                  ) : myStatus === 'picked_up' ? (
                                    <div className="space-y-3 text-xs">
                                      <div className="font-semibold text-[#166544]">
                                        Вы уже получили свой подарок! С наступающим Новым годом!
                                      </div>
                                      {cabinet.participant.district === 'svetly' && (
                                        <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 text-[#5E554F] leading-relaxed">
                                          🎄 Делитесь новогодним настроением! Загляните в наш общий чат
                                          микрорайона «Светлый» и напишите пару слов соседям (можно с
                                          фото), что именно попалось и что понравилось — вашему Тайному
                                          Санте и всему двору будет очень приятно!
                                        </div>
                                      )}
                                      {cabinet.participant.santaThanksSent ? (
                                        <div className="p-3 rounded-xl bg-[#F2FBF6] border border-[#CBEBD9] text-[#145339] font-medium">
                                          💌 Ваши тёплые слова уже переданы вашему Тайному Санте!
                                        </div>
                                      ) : (
                                        <div className="p-3.5 rounded-xl bg-[#FFF8F6] border border-[#F5D6CE] space-y-2.5">
                                          <div className="font-semibold text-[#181412]">
                                            💌 Передать тёплое «Спасибо» вашему Тайному Санте
                                          </div>
                                          <div className="flex flex-wrap gap-1.5">
                                            {[
                                              'Спасибо за чудесный подарок! Очень приятно!',
                                              'Всё супер, подарок очень понравился! С наступающим!',
                                            ].map((preset) => (
                                              <button
                                                key={preset}
                                                type="button"
                                                disabled={actionBusy}
                                                onClick={() =>
                                                  callGiftApi(
                                                    '/api/public/gift/thanks',
                                                    { message: preset },
                                                    'Передали ваши тёплые слова Тайному Санте!',
                                                  )
                                                }
                                                className="px-2.5 py-1.5 text-[11px] font-medium text-[#181412] bg-white hover:bg-[#181412] hover:text-white border border-stone-200 rounded-lg transition-colors text-left"
                                              >
                                                {preset}
                                              </button>
                                            ))}
                                          </div>
                                          <div className="flex flex-col sm:flex-row gap-2">
                                            <input
                                              type="text"
                                              value={thanksDraft}
                                              onChange={(e) => setThanksDraft(e.target.value)}
                                              maxLength={400}
                                              placeholder="Или напишите пару слов от себя..."
                                              className="flex-1 px-3 py-2 text-xs bg-white border border-stone-200 rounded-xl text-[#181412] placeholder:text-stone-400 focus:outline-none focus:border-[#D92638]"
                                            />
                                            <button
                                              type="button"
                                              disabled={actionBusy || thanksDraft.trim().length < 3}
                                              onClick={async () => {
                                                await callGiftApi(
                                                  '/api/public/gift/thanks',
                                                  { message: thanksDraft.trim() },
                                                  'Передали ваши тёплые слова Тайному Санте!',
                                                );
                                                setThanksDraft('');
                                              }}
                                              className="px-4 py-2 text-xs font-semibold text-white bg-[#D92638] hover:bg-[#B81D2D] disabled:opacity-40 rounded-xl whitespace-nowrap"
                                            >
                                              Отправить Санте
                                            </button>
                                          </div>
                                        </div>
                                      )}

                                      {!cabinet.participant.issueNote && (
                                        <div className="p-3.5 rounded-xl bg-[#FAF8F4] border border-stone-200 space-y-2">
                                          <div className="font-extrabold text-[#181412] flex items-center gap-1.5">
                                            <Sparkles className="w-3.5 h-3.5 text-[#D92638] shrink-0" />
                                            Понравился сюрприз в ПВЗ? Попробуйте Cuddle — открытки, которые обнимают 💛
                                          </div>
                                          <p className="text-[11px] text-[#5E554F] leading-relaxed">
                                            Мой второй сервис: напишем тёплую открытку от руки,
                                            запечатаем сургучом и отправим через <strong>Ozon</strong>{' '}
                                            в любой город РФ (можно анонимно, цены от 79 ₽) — у близкого
                                            человека неожиданно появится оплаченный заказ в ПВЗ! По
                                            Красноярску — курьером на следующий день, или цифровая
                                            открытка в TG/MAX за 5 минут.
                                          </p>
                                          <a
                                            href="https://cuddle.su"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-[#181412] bg-white hover:bg-[#181412] hover:text-white border border-stone-300 rounded-lg transition-colors"
                                          >
                                            <Mail className="w-3.5 h-3.5" />
                                            Посмотреть открытки на cuddle.su
                                            <ExternalLink className="w-3 h-3" />
                                          </a>
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                                      Статус уточняется организатором @mondarink — скоро обновим
                                      информацию.
                                    </div>
                                  )}

                                  {cabinet &&
                                    !cabinet.participant.isExcluded &&
                                    !hasUnorderedOutgoing &&
                                    cabinet.wave?.circle &&
                                    myStatus !== 'picked_up' && (
                                      <div className="mt-4 pt-4 border-t border-stone-200/80 space-y-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                          <div className="font-bold text-[#181412]">
                                            {cabinet.wave.waveLabel || 'Ваш круг выдачи'} · статус группы
                                          </div>
                                          <div className="text-[11px] font-semibold text-[#5E554F] tabular-nums">
                                            В ПВЗ: {cabinet.wave.arrivedCount} из{' '}
                                            {cabinet.wave.totalMembers}
                                          </div>
                                        </div>
                                        {cabinet.wave.arrivedCount < cabinet.wave.totalMembers && (
                                          <div className="p-3 rounded-xl bg-[#F8F6F1] border border-stone-200/80 text-[11.5px] text-[#5E554F] leading-relaxed">
                                            {cabinet.wave.arrivedCount ===
                                              cabinet.wave.totalMembers - 1 &&
                                            cabinet.wave.totalMembers >= 3 ? (
                                              <strong className="text-[#181412]">
                                                Остался последний подарок в кругу!{' '}
                                              </strong>
                                            ) : (
                                              <>
                                                Ещё в пути:{' '}
                                                <strong className="text-[#181412] tabular-nums">
                                                  {cabinet.wave.totalMembers -
                                                    cabinet.wave.arrivedCount}
                                                </strong>{' '}
                                                из{' '}
                                                <span className="tabular-nums">
                                                  {cabinet.wave.totalMembers}
                                                </span>
                                                .{' '}
                                              </>
                                            )}
                                            {cabinet.wave.latestEtaLabel ? (
                                              <>
                                                Ожидаем прибытие примерно до{' '}
                                                <strong className="text-[#181412]">
                                                  {cabinet.wave.latestEtaLabel}
                                                </strong>
                                                {cabinet.wave.unknownEtaCount &&
                                                cabinet.wave.unknownEtaCount > 0
                                                  ? ` (ещё ${cabinet.wave.unknownEtaCount} без точной даты)`
                                                  : ''}
                                                .
                                              </>
                                            ) : cabinet.wave.unknownEtaCount &&
                                              cabinet.wave.unknownEtaCount > 0 ? (
                                              <>Примерные даты доставки уточняются.</>
                                            ) : null}
                                          </div>
                                        )}
                                        <div className="p-3.5 rounded-2xl bg-white border border-stone-200/90 space-y-2">
                                          <PublicWaveCircleGraph
                                            wave={cabinet.wave}
                                            meNick={cabinet.participant.nick}
                                          />
                                          <div className="text-center text-[10.5px] text-[#5E554F]">
                                            На схеме показан только ваш ник — остальные соседи скрыты.
                                          </div>
                                        </div>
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

          {/* COLLAPSIBLE HOW THE GAME WORKS (BELOW REGISTRATION FOR FASTER SIGN-UP) */}
          <section id="steps" className="max-w-[820px] mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#1C1917]">
                  Как проходит игра
                </h2>
                <p className="text-xs sm:text-sm text-[#57534E] mt-0.5">
                  Сейчас открыт текущий шаг — нажмите на любой другой этап, чтобы развернуть
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              {overviewSteps.map((item, idx) => {
                const Icon = item.icon;
                const isOpen = openOverviewStepIndex === idx;
                const isCurrentActive = idx === activeOverviewStepIndex;
                const isPastStep = idx < activeOverviewStepIndex;
                return (
                  <motion.div
                    key={item.num}
                    layout
                    transition={{ duration: 0.22, ease: EASE_OUT }}
                    className={`rounded-[16px] border overflow-hidden transition-colors ${
                      isCurrentActive
                        ? 'bg-[#FFF1F2] border-[#FECDD3] shadow-[0_8px_24px_rgba(190,18,60,0.08)]'
                        : isPastStep
                          ? 'bg-[#ECFDF5] border-[#A7F3D0]'
                          : isOpen
                            ? 'bg-white border-stone-300 shadow-[0_12px_32px_rgba(28,25,23,0.06)]'
                            : 'bg-white border-stone-200/80 hover:border-stone-300 shadow-[0_4px_16px_rgba(28,25,23,0.03)]'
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
                            isCurrentActive
                              ? 'text-[#BE123C]'
                              : isPastStep
                                ? 'text-[#15803D]'
                                : 'text-[#57534E]'
                          }`}
                        >
                          {item.num}
                        </span>
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isCurrentActive
                              ? 'text-[#BE123C]'
                              : isPastStep
                                ? 'text-[#15803D]'
                                : 'text-[#57534E]'
                          }`}
                        />
                        <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-sm font-bold text-[#1C1917]">
                            {item.title}
                          </span>
                          <span
                            className={`text-xs tabular-nums ${
                              isCurrentActive ? 'text-[#BE123C] font-semibold' : 'text-[#57534E]'
                            }`}
                          >
                            · {item.when}
                            {isCurrentActive ? ' · Действующий шаг' : ''}
                          </span>
                        </div>
                      </div>

                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#57534E] shrink-0">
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
                          <div className="space-y-1 max-w-2xl">
                            <div className="text-xs font-bold text-[#1C1917]">{item.short}</div>
                            <p className="text-xs sm:text-sm text-[#57534E] leading-relaxed">
                              {item.detail}
                            </p>
                          </div>
                          {item.targetMode && (
                            <button
                              type="button"
                              onClick={() => openTab(item.targetMode!)}
                              className="px-4 py-2 text-xs font-semibold text-[#1C1917] bg-[#F7F6F2] hover:bg-stone-200/70 border border-stone-200 rounded-full transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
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

          {/* FAQ */}
          <section id="ideas" className="max-w-[820px] mx-auto px-4 sm:px-6 py-4 space-y-4 pb-14 scroll-mt-20">
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold tracking-tight text-[#1C1917]">
                Частые вопросы
              </h2>
            </div>

            <motion.div
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={{ duration: 0.42, ease: EASE_OUT }}
              className="divide-y divide-stone-200/70 bg-white border border-stone-200/60 rounded-[24px] shadow-[0_12px_32px_rgba(28,25,23,0.06)] overflow-hidden"
            >
              {faqItems.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left font-bold text-sm text-[#1C1917] hover:bg-[#F7F6F2]/80 transition-colors"
                    >
                      <span>{item.q}</span>
                      <motion.span
                        animate={{ rotate: isOpen ? 45 : 0 }}
                        transition={{ duration: 0.2 }}
                        className={`inline-flex shrink-0 ${
                          isOpen ? 'text-[#D92638]' : 'text-[#57534E]'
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
                          className="px-5 pb-4 text-xs sm:text-sm text-[#57534E] leading-relaxed"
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

        <footer className="relative z-10 bg-white/90 border-t border-stone-200/75 py-6">
          <div className="max-w-[820px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
            <div className="flex items-center gap-2">
              <HeartHandshake className="w-4 h-4 text-[#D92638]" />
              <span className="font-bold text-[#1C1917]">
                Тайный Санта ·{' '}
                {activeDistrict === 'svetly'
                  ? 'Светлый, «Чижи» и Подзолкова 21'
                  : activeDistrictMeta.name}{' '}
                · Красноярск
              </span>
            </div>
            <button
              type="button"
              onClick={onGoToAdmin}
              className="inline-flex items-center gap-1.5 font-semibold text-[#57534E] hover:text-[#1C1917]"
            >
              <Lock className="w-3.5 h-3.5" />
              Вход для организатора
            </button>
          </div>
        </footer>

        {rawQrModalOpen && cabinet?.participant.pickupQrImage && (
          <div
            className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-between p-4 sm:p-6"
            onClick={() => setRawQrModalOpen(false)}
          >
            <div
              className="w-full max-w-2xl flex items-center justify-between gap-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-rose-300 uppercase tracking-wide">
                  Оригинал скриншота от Санты
                </div>
                <div className="text-sm font-bold truncate">
                  {cabinet.participant.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                  {cabinet.participant.orderPvzAddress || 'ПВЗ по заказу'}
                  {cabinet.participant.pickupCodeText
                    ? ` · Код: ${cabinet.participant.pickupCodeText}`
                    : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRawQrModalOpen(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#181412] bg-white hover:bg-stone-100 rounded-xl shrink-0"
              >
                <X className="w-4 h-4" />
                Закрыть
              </button>
            </div>

            <div
              className="flex-1 w-full flex items-center justify-center my-3 overflow-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={cabinet.participant.pickupQrImage}
                alt="Оригинал скриншота QR или штрих-кода"
                className="max-h-[82vh] max-w-full w-auto object-contain rounded-xl bg-white p-1.5 shadow-2xl"
              />
            </div>

            <div className="text-[11px] text-stone-300 text-center">
              Прибавьте яркость экрана и покажите штрих-код / QR на сканере ПВЗ
            </div>
          </div>
        )}
      </div>
    </MotionConfig>
  );
}
