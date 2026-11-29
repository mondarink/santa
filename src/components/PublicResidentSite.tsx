import { useEffect, useState } from 'react';
import {
  AlertCircle,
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
  ALLOWED_PVZ_ADDRESSES,
  getHouseName,
  getKrasnoyarskTodayIso,
  getMaxEntrances,
  getPickupDayOptions,
  YARD_HOUSES,
} from '../lib/houses';
import giftPackageImg from '../assets/images/gift_mandarin_package_1795869015081.jpg';

interface PublicResidentSiteProps {
  stats: PublicStatsResponse;
  onRefreshStats: () => Promise<void>;
  onGoToAdmin: () => void;
}

const FAQ_ITEMS = [
  {
    q: 'А если у меня нет ника в Telegram?',
    a: 'Ничего страшного! Просто напишите ваше имя (например, «Валентина Ивановна» или «Саша 5а»). А если пользуетесь MAX, выберите его вместо Telegram.',
  },
  {
    q: 'Почему нужно обязательно подключить Telegram или MAX на Шаге 1?',
    a: 'Потому что весь обмен кодом выдачи WB/Ozon проходит через бота: когда ваш подарок приедет, мы спросим, в какой день вы пойдёте в ПВЗ, а утром нужного дня напомним вашему Санте прислать свежий код.',
  },
  {
    q: 'Как правильно заказать подарок на WB или Ozon?',
    a: '1. Выбирайте только один из 4 ПВЗ, где у вас НЕТ ваших личных заказов: ул. Подзолкова 3в, 5а, 5б или 3и (чтобы сотрудник случайно не выдал ваши покупки вместе с подарком). 2. Выбирайте быструю доставку по России (1–5 дней, чтобы заказ точно приехал до 27 декабря). Товары из-за рубежа с долгой доставкой заказывать нельзя!',
  },
  {
    q: 'Нужно ли нести подарок куда-то лично или подписывать пакет?',
    a: 'Нет! Ничего никуда заносить и подписывать не нужно. Вы просто оформляете заказ на WB или Ozon, а в день, когда сосед пойдёт в ПВЗ, отправляете ему цифровой код или скриншот QR-кода прямо через бота или этот сайт.',
  },
  {
    q: 'А вдруг мой Санта забудет про подарок или код не сработает?',
    a: 'Никто не останется без подарка: если код обновился, есть кнопка «Код не подошёл — нужен новый», а если что-то пойдёт не так, откройте форму «Нужна помощь» — организатор @mondarink подключит запасного Санту.',
  },
];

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

type StepKey = 'step1' | 'step2' | 'step3' | 'step4';
type StepPhase = 'completed' | 'active' | 'future';

export function PublicResidentSite({
  stats,
  onRefreshStats,
  onGoToAdmin,
}: PublicResidentSiteProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [activeMode, setActiveMode] = useState<'register' | 'cabinet'>('register');

  // Registration state
  const [nick, setNick] = useState('');
  const [building, setBuilding] = useState(1);
  const [entrance, setEntrance] = useState(1);
  const [preferredMessenger, setPreferredMessenger] = useState<MessengerChannel>('telegram');
  const [interests, setInterests] = useState('');
  const [wishes, setWishes] = useState('');
  const [isReserveSanta, setIsReserveSanta] = useState(false);
  const [consentGiven, setConsentGiven] = useState(false);
  const [regError, setRegError] = useState<string | null>(null);
  const [regBusy, setRegBusy] = useState(false);
  const [regSuccess, setRegSuccess] = useState<{
    nick: string;
    pinCode: string;
    preferredMessenger: MessengerChannel;
    linkToken: string;
    telegramBotUsername: string | null;
    maxBotUsername: string | null;
  } | null>(null);

  // Neighbor cabinet lookup state
  const [loginNick, setLoginNick] = useState('');
  const [loginPin, setLoginPin] = useState('');
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [cabinet, setCabinet] = useState<NeighborLookupResponse | null>(null);
  const [remindBusy, setRemindBusy] = useState(false);
  const [remindStatus, setRemindStatus] = useState<{ ok: boolean; text: string } | null>(null);

  // Collapsible states for completed steps & secondary drawers
  const [stepOverrides, setStepOverrides] = useState<Partial<Record<StepKey, boolean>>>({});
  const [inboxExpanded, setInboxExpanded] = useState(false);
  const [issueDrawerOpen, setIssueDrawerOpen] = useState(false);

  // Interactive step 3 & step 4 controls
  const [selectedMp, setSelectedMp] = useState<MarketplaceType | null>(null);
  const [selectedPvz, setSelectedPvz] = useState<string>('');
  const [codeInput, setCodeInput] = useState('');
  const [qrPreview, setQrPreview] = useState<string | null>(null);
  const [showResendForm, setShowResendForm] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [issueNote, setIssueNote] = useState('');
  const [issueBusy, setIssueBusy] = useState(false);
  const [issueDone, setIssueDone] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const maxEntrances = getMaxEntrances(building);

  const handleBuildingChange = (nextBuilding: number) => {
    setBuilding(nextBuilding);
    const nextMax = getMaxEntrances(nextBuilding);
    if (entrance > nextMax) {
      setEntrance(1);
    }
  };

  const openTab = (mode: 'register' | 'cabinet') => {
    setActiveMode(mode);
    const el = document.getElementById('participate');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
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
      setLoginNick(targetNick);
      setLoginPin(targetPin);
      setIssueDone(false);
      localStorage.setItem(
        'santa_neighbor_session',
        JSON.stringify({ nick: targetNick, pinCode: targetPin }),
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
    setRemindStatus(null);
    setActionMsg(null);
    setStepOverrides({});
    setInboxExpanded(false);
    setIssueDrawerOpen(false);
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
          nick,
          building,
          entrance,
          preferredMessenger,
          interests,
          wishes,
          isReserveSanta,
          consentGiven,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось сохранить заявку.');
      }
      setRegSuccess({
        nick: data.nick,
        pinCode: data.pinCode,
        preferredMessenger: data.preferredMessenger,
        linkToken: data.linkToken,
        telegramBotUsername: data.telegramBotUsername,
        maxBotUsername: data.maxBotUsername,
      });
      setNick('');
      setInterests('');
      setWishes('');
      setIsReserveSanta(false);
      setConsentGiven(false);
      setStepOverrides({});
      await onRefreshStats();
      await performLookup(data.nick, data.pinCode);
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

  const handleReportIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cabinet) return;
    setIssueBusy(true);
    try {
      const res = await fetch('/api/public/report-issue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nick: cabinet.participant.nick,
          pinCode: cabinet.participant.pinCode,
          issueNote,
        }),
      });
      if (res.ok) {
        setIssueDone(true);
        setIssueNote('');
        await performLookup(cabinet.participant.nick, cabinet.participant.pinCode);
      }
    } finally {
      setIssueBusy(false);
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
    Math.ceil((new Date('2026-12-11T00:00:00+07:00').getTime() - Date.now()) / 86400_000),
  );

  const rec = cabinet?.recipient ?? null;
  const isSendCodeDayReached =
    !rec?.pickupTargetDate || rec.pickupTargetDate <= todayKrasnoyarskIso;

  // Determine step phases for progressive disclosure
  const step1Phase: StepPhase = isAnyMessengerLinked ? 'completed' : 'active';

  const step2Phase: StepPhase = !isAnyMessengerLinked
    ? 'future'
    : rec || isPaired
      ? 'completed'
      : 'future';

  const step3Visible = !cabinet?.participant.isReserveSanta || Boolean(rec);
  const step3Phase: StepPhase =
    !isAnyMessengerLinked || !rec
      ? 'future'
      : rec.giftStatus === 'picked_up'
        ? 'completed'
        : 'active';

  const step4Visible = !cabinet?.participant.isReserveSanta;
  const myStatus = cabinet?.participant.giftStatus ?? 'pending';
  const step4Phase: StepPhase =
    !isAnyMessengerLinked || !isPaired
      ? 'future'
      : myStatus === 'picked_up'
        ? 'completed'
        : myStatus === 'arrived_pvz' || myStatus === 'code_sent' || myStatus === 'issue'
          ? 'active'
          : 'future';

  const isStepExpanded = (key: StepKey, phase: StepPhase): boolean => {
    if (typeof stepOverrides[key] === 'boolean') {
      return stepOverrides[key]!;
    }
    // Completed steps stay hidden (collapsed) by default, active & future-focus stay readable
    return phase !== 'completed';
  };

  const toggleStep = (key: StepKey, phase: StepPhase) => {
    const current = isStepExpanded(key, phase);
    setStepOverrides((prev) => ({ ...prev, [key]: !current }));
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
    <div className="min-h-screen bg-[#FAF8F5] text-[#1E1916] flex flex-col">
      {/* Top Bar: strict 3-zone contract */}
      <header className="sticky top-0 z-30 bg-[#FAF8F5]/90 backdrop-blur-md border-b border-stone-200/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-[#1E1916] whitespace-nowrap shrink-0"
          >
            <Gift className="w-5 h-5 text-[#D93B4E]" />
            <span>Тайный Санта</span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#6B625B]">
            <a
              href="#how"
              className="hover:text-[#1E1916] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Как играем
            </a>
            <button
              type="button"
              onClick={() => openTab('register')}
              className="hover:text-[#1E1916] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Записаться
            </button>
            <button
              type="button"
              onClick={() => openTab('cabinet')}
              className="hover:text-[#1E1916] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Мой кабинет
            </button>
            <a
              href="#ideas"
              className="hover:text-[#1E1916] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Вопросы
            </a>
          </nav>

          <button
            type="button"
            onClick={() => openTab('register')}
            className="px-4 py-2 text-xs font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            Я участвую!
          </button>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero */}
        <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-10 pb-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#6B625B]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#D93B4E]">
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  Микрорайон Светлый
                </span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  До жеребьёвки {daysUntilPairing === 0 ? 'сегодня' : `${daysUntilPairing} дн.`}
                </span>
              </div>

              <h1
                className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1E1916] leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                Новогодний Тайный Санта
                <br />
                <span className="text-[#D93B4E]">для нашего двора</span>
              </h1>

              <p className="text-base sm:text-lg text-[#5C534D] leading-relaxed max-w-xl">
                Дарим друг другу подарки до <strong className="text-[#1E1916]">500 ₽</strong>.
                Заказываем на <strong className="text-[#CB11AB]">Wildberries</strong> или{' '}
                <strong className="text-[#005BFF]">Ozon</strong> в ближайший ПВЗ, а код выдачи
                передаём через бота в день получения.
              </p>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-[#6B625B]">
                <span>
                  <strong className="text-[#1E1916] tabular-nums">
                    {stats.totalMainParticipants}
                  </strong>{' '}
                  соседей уже в игре
                </span>
                <span aria-hidden="true">·</span>
                <span>Жеребьёвка 11 декабря</span>
                <span aria-hidden="true">·</span>
                <span>Подарки до 27 декабря</span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => openTab('register')}
                  className="px-6 py-3.5 text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-2xl transition-colors whitespace-nowrap shrink-0"
                >
                  Записаться за 1 минуту
                </button>
                <button
                  type="button"
                  onClick={() => openTab('cabinet')}
                  className="px-5 py-3.5 text-sm font-semibold text-[#1E1916] bg-white hover:bg-stone-50 border border-stone-200/80 rounded-2xl transition-colors whitespace-nowrap shrink-0"
                >
                  Мой кабинет
                </button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="h-full bg-white rounded-3xl overflow-hidden border border-stone-200/70 flex flex-col">
                <div className="relative flex-1 min-h-[240px] bg-stone-100">
                  {!imageFailed ? (
                    <img
                      src={giftPackageImg}
                      alt="Новогодний подарок до 500 рублей с мандарином"
                      referrerPolicy="no-referrer"
                      onError={() => setImageFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-orange-50 to-amber-50">
                      <Gift className="w-10 h-10 text-[#D93B4E] mb-3" />
                      <div className="text-base font-bold text-[#1E1916]">
                        Подарок до 500 ₽ с WB или Ozon
                      </div>
                    </div>
                  )}
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between gap-2 text-xs text-[#6B625B] border-t border-stone-100">
                  <span className="font-semibold text-[#1E1916]">Без квартир и телефонов</span>
                  <span>Только имя, дом и подъезд</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Clean 4-Step Overview Strip */}
        <section id="how" className="max-w-5xl mx-auto px-4 sm:px-6 py-4">
          <div className="bg-white border border-stone-200/70 rounded-3xl p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-0 lg:divide-x divide-stone-200/70">
            {[
              {
                num: '01',
                when: 'Сейчас · до 10 дек',
                title: 'Запись и бот',
                text: 'Заполните анкету и подключите Telegram или MAX.',
              },
              {
                num: '02',
                when: '11 декабря',
                title: 'Жеребьёвка',
                text: 'Бот пришлёт имя соседа и его пожелания до 500 ₽.',
              },
              {
                num: '03',
                when: '12–24 декабря',
                title: 'Заказ WB / Ozon',
                text: 'Быстрая доставка по РФ на ПВЗ 3в, 5а, 5б или 3и.',
              },
              {
                num: '04',
                when: 'В выбранный день',
                title: 'Передача кода',
                text: 'Сосед выбирает день, утром вы шлёте код или QR.',
              },
            ].map((item, idx) => (
              <div
                key={item.num}
                className={idx === 0 ? 'lg:pr-5' : idx === 3 ? 'lg:pl-5' : 'lg:px-5'}
              >
                <div className="flex items-center gap-2 text-xs text-[#6B625B] tabular-nums">
                  <span className="font-mono font-bold text-[#D93B4E]">{item.num}</span>
                  <span aria-hidden="true">·</span>
                  <span>{item.when}</span>
                </div>
                <div className="mt-1.5 text-sm font-bold text-[#1E1916]">{item.title}</div>
                <p className="mt-1 text-xs text-[#6B625B] leading-relaxed">{item.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Main Workspace: Registration or Progressive Cabinet */}
        <section id="participate" className="max-w-3xl mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
          <div className="bg-white border border-stone-200/70 rounded-3xl p-5 sm:p-8 shadow-[0_18px_40px_-18px_rgba(40,30,20,0.08)]">
            {/* Segmented Mode Switcher */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#F3EFEA] rounded-2xl mb-6">
              <button
                type="button"
                onClick={() => setActiveMode('register')}
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap ${
                  activeMode === 'register'
                    ? 'bg-white text-[#1E1916] shadow-xs'
                    : 'text-[#6B625B] hover:text-[#1E1916]'
                }`}
              >
                Хочу участвовать
              </button>
              <button
                type="button"
                onClick={() => setActiveMode('cabinet')}
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap ${
                  activeMode === 'cabinet'
                    ? 'bg-white text-[#1E1916] shadow-xs'
                    : 'text-[#6B625B] hover:text-[#1E1916]'
                }`}
              >
                Мой кабинет
              </button>
            </div>

            {activeMode === 'register' ? (
              <div>
                {!stats.registrationOpen ? (
                  <div className="py-8 px-5 bg-[#FAF8F5] rounded-2xl text-sm text-[#5C534D] text-center space-y-3">
                    <p>Набор участников на этот Новый год уже закрыт.</p>
                    <button
                      type="button"
                      onClick={() => setActiveMode('cabinet')}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#1E1916] rounded-xl"
                    >
                      Войти по имени и PIN
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleRegister} className="space-y-4">
                    {regSuccess && (
                      <div className="p-4 sm:p-5 bg-[#F2FBF6] border border-[#CBEBD9] rounded-2xl space-y-3">
                        <div className="flex items-center gap-2 text-base font-bold text-[#145339]">
                          <CheckCircle2 className="w-5 h-5 text-[#1B6B4A] shrink-0" />
                          Готово, {regSuccess.nick}! Заявка сохранена
                        </div>

                        <div className="flex items-center justify-between gap-2 bg-white border border-stone-200/80 rounded-xl px-3.5 py-2.5">
                          <div className="text-xs sm:text-sm text-[#5C534D]">
                            Ваш PIN для входа на сайт:{' '}
                            <strong className="font-mono text-base text-[#1E1916] tabular-nums">
                              {regSuccess.pinCode}
                            </strong>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyValue(regSuccess.pinCode, 'pin')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B6B4A] shrink-0"
                          >
                            {copiedKey === 'pin' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedKey === 'pin' ? 'Скопировано' : 'Копировать'}
                          </button>
                        </div>

                        <p className="text-xs text-[#145339] leading-relaxed">
                          <strong>Следующий шаг:</strong> откройте бота и нажмите «Запустить»
                          (Start), чтобы открылись следующие этапы игры.
                        </p>

                        <div className="flex flex-wrap gap-2">
                          {regSuccess.telegramBotUsername && (
                            <a
                              href={`https://t.me/${regSuccess.telegramBotUsername}?start=${regSuccess.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#1E1916] hover:bg-black rounded-xl transition-colors"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Открыть Telegram-бота
                            </a>
                          )}
                          {regSuccess.maxBotUsername && (
                            <a
                              href={`https://max.ru/${regSuccess.maxBotUsername}?start=${regSuccess.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#5B5CE6] hover:bg-[#4B4CD6] rounded-xl transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Открыть MAX-бота
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => setActiveMode('cabinet')}
                            className="px-3.5 py-2.5 text-xs font-semibold text-[#1E1916] bg-white border border-stone-200 hover:bg-stone-50 rounded-xl"
                          >
                            Открыть кабинет
                          </button>
                        </div>
                      </div>
                    )}

                    {regError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                        {regError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                          Как вас подписать?
                        </label>
                        <input
                          type="text"
                          required
                          value={nick}
                          onChange={(e) => setNick(e.target.value)}
                          placeholder="Анна И. или @ivan"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                        />
                        <p className="text-[11px] text-[#6B625B] mt-1">
                          Можно просто имя
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                          Ваш дом
                        </label>
                        <select
                          value={building}
                          onChange={(e) => handleBuildingChange(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl"
                        >
                          {YARD_HOUSES.map((h) => (
                            <option key={h.id} value={h.id}>
                              {h.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                          Подъезд
                        </label>
                        <select
                          value={entrance}
                          onChange={(e) => setEntrance(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl"
                        >
                          {Array.from({ length: maxEntrances }, (_, idx) => idx + 1).map((ent) => (
                            <option key={ent} value={ent}>
                              Подъезд {ent}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#1E1916] mb-1.5">
                        Куда присылать уведомления и код?
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setPreferredMessenger('telegram')}
                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                            preferredMessenger === 'telegram'
                              ? 'border-[#1E1916] bg-[#1E1916] text-white'
                              : 'border-stone-200 bg-[#FAF8F5] text-[#5C534D] hover:text-[#1E1916]'
                          }`}
                        >
                          <Send className="w-3.5 h-3.5" />
                          Telegram
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreferredMessenger('max')}
                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                            preferredMessenger === 'max'
                              ? 'border-[#5B5CE6] bg-[#5B5CE6] text-white'
                              : 'border-stone-200 bg-[#FAF8F5] text-[#5C534D] hover:text-[#1E1916]'
                          }`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          MAX
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                        Что вы любите? (подсказка вашему Санте)
                      </label>
                      <input
                        type="text"
                        required
                        value={interests}
                        onChange={(e) => setInterests(e.target.value)}
                        placeholder="Чай с бергамотом, тёплые носки, свечи, мёд, настолки..."
                        className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                        Пожелания или на что есть аллергия
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={wishes}
                        onChange={(e) => setWishes(e.target.value)}
                        placeholder="Например: буду рада всему, только без орехов и горького шоколада"
                        className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                      />
                    </div>

                    <div className="space-y-2.5 pt-1">
                      <label className="flex items-start gap-2.5 text-xs text-[#5C534D] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={isReserveSanta}
                          onChange={(e) => setIsReserveSanta(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-stone-300 text-[#D93B4E]"
                        />
                        <span>
                          Хочу быть запасным Сантой (если кто-то из соседей заболеет или не успеет,
                          смогу выручить)
                        </span>
                      </label>

                      <label className="flex items-start gap-2.5 text-xs text-[#5C534D] cursor-pointer">
                        <input
                          type="checkbox"
                          required
                          checked={consentGiven}
                          onChange={(e) => setConsentGiven(e.target.checked)}
                          className="mt-0.5 h-4 w-4 rounded border-stone-300 text-[#D93B4E]"
                        />
                        <span>
                          Обещаю заказать подарок примерно на 500 ₽ с быстрой доставкой на WB/Ozon
                          и помню, что после Нового года все заявки удалят
                        </span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={regBusy}
                      className="w-full py-3.5 text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] disabled:opacity-50 rounded-2xl transition-colors"
                    >
                      {regBusy ? 'Записываем...' : 'Готово, я в игре!'}
                    </button>
                  </form>
                )}
              </div>
            ) : !cabinet ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  performLookup(loginNick, loginPin);
                }}
                className="space-y-4"
              >
                <p className="text-xs sm:text-sm text-[#5C534D]">
                  Введите имя (или @ник) из заявки и 4 цифры PIN-кода, чтобы открыть личный кабинет
                  с шагами игры.
                </p>

                {lookupError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                    {lookupError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1916] mb-1">
                      Имя или @ник
                    </label>
                    <input
                      type="text"
                      required
                      value={loginNick}
                      onChange={(e) => setLoginNick(e.target.value)}
                      placeholder="Анна И. или @ivan"
                      className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#1E1916] mb-1">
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
                        className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-[#FAF8F5] border border-stone-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={lookupBusy}
                  className="w-full py-3 text-sm font-bold text-white bg-[#1E1916] hover:bg-black rounded-2xl transition-colors"
                >
                  {lookupBusy ? 'Открываем...' : 'Войти в кабинет'}
                </button>

                <div className="pt-2 border-t border-stone-100 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-[#6B625B]">Забыли PIN-код?</span>
                    <button
                      type="button"
                      onClick={handleRemindPin}
                      disabled={remindBusy}
                      className="text-xs font-bold text-[#D93B4E] hover:underline disabled:opacity-50"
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
              </form>
            ) : (
              /* LOGGED-IN NEIGHBOR CABINET: COLLAPSIBLE COMPLETED STEPS + FUTURE FOCUS */
              <div className="space-y-4">
                {/* Identity Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
                  <div>
                    <div className="text-sm sm:text-base font-bold text-[#1E1916]">
                      {cabinet.participant.nick} · {getHouseName(cabinet.participant.building)},
                      подъезд {cabinet.participant.entrance}
                    </div>
                    <div className="text-xs text-[#6B625B] tabular-nums">
                      PIN для входа:{' '}
                      <span className="font-mono font-bold text-[#1E1916]">
                        {cabinet.participant.pinCode}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogoutCabinet}
                    className="text-xs font-semibold text-[#6B625B] hover:text-[#1E1916]"
                  >
                    Сменить участника
                  </button>
                </div>

                {actionMsg && (
                  <div
                    className={`p-3 rounded-xl text-xs font-medium border ${
                      actionMsg.ok
                        ? 'bg-[#F2FBF6] border-[#CBEBD9] text-[#145339]'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {actionMsg.text}
                  </div>
                )}

                {/* STEP 1: Link Messenger (Collapses cleanly when done) */}
                {(() => {
                  const open = isStepExpanded('step1', step1Phase);
                  return (
                    <div
                      className={`rounded-2xl border transition-colors ${
                        step1Phase === 'completed'
                          ? 'bg-[#FAF8F5] border-stone-200/80'
                          : 'bg-white border-[#D93B4E]/40 shadow-[0_8px_24px_-12px_rgba(217,59,78,0.2)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleStep('step1', step1Phase)}
                        aria-expanded={open}
                        className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {step1Phase === 'completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-[#1B6B4A] shrink-0" />
                          ) : (
                            <Bell className="w-4 h-4 text-[#D93B4E] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-sm font-bold text-[#1E1916]">
                                Шаг 1. Подключить бота
                              </span>
                              <span className="text-xs text-[#6B625B]">
                                {step1Phase === 'completed'
                                  ? `· Выполнено (${linkedMessengerText})`
                                  : '· Активно сейчас'}
                              </span>
                            </div>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#6B625B] shrink-0">
                          <span className="hidden sm:inline">
                            {open ? 'Свернуть' : 'Открыть'}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 transition-transform duration-200 ${
                              open ? 'rotate-180' : ''
                            }`}
                          />
                        </span>
                      </button>

                      {open && (
                        <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-stone-100 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-[#5C534D] leading-relaxed">
                              {isAnyMessengerLinked
                                ? `Подключён ${linkedMessengerText}. Все уведомления о жеребьёвке и кодах выдачи придут туда.`
                                : 'Нажмите кнопку Telegram или MAX и нажмите «Start» («Запустить»). После этого откроются следующие шаги.'}
                            </p>
                            <button
                              type="button"
                              onClick={() =>
                                performLookup(cabinet.participant.nick, cabinet.participant.pinCode)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1E1916] bg-[#FAF8F5] border border-stone-200 rounded-lg hover:bg-stone-100 shrink-0"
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
                                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#1E1916] hover:bg-black rounded-xl"
                              >
                                <Send className="w-3.5 h-3.5" />
                                {cabinet.participant.telegramConnected
                                  ? 'Открыть Telegram'
                                  : 'Подключить Telegram'}
                              </a>
                            ) : (
                              <span className="px-3 py-2 text-xs bg-[#FAF8F5] border border-stone-200 rounded-xl text-[#6B625B]">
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
                              <div className="flex items-center gap-2 text-xs text-[#6B625B] pt-1">
                                <span>Основной канал:</span>
                                <button
                                  type="button"
                                  onClick={() => handleSwitchMessenger('telegram')}
                                  className={`px-2.5 py-1 rounded-lg font-semibold ${
                                    cabinet.participant.preferredMessenger === 'telegram'
                                      ? 'bg-[#1E1916] text-white'
                                      : 'bg-[#FAF8F5] border border-stone-200 text-[#6B625B]'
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
                                      : 'bg-[#FAF8F5] border border-stone-200 text-[#6B625B]'
                                  }`}
                                >
                                  MAX
                                </button>
                              </div>
                            )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* STEP 2: Pairing (Collapsed when complete, Future-focused when locked) */}
                {(() => {
                  const open = isStepExpanded('step2', step2Phase);
                  return (
                    <div
                      className={`rounded-2xl border transition-colors ${
                        step2Phase === 'completed'
                          ? 'bg-[#FAF8F5] border-stone-200/80'
                          : 'bg-[#FAF8F5]/70 border-stone-200/80'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleStep('step2', step2Phase)}
                        aria-expanded={open}
                        className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {step2Phase === 'completed' ? (
                            <CheckCircle2 className="w-4 h-4 text-[#1B6B4A] shrink-0" />
                          ) : (
                            <CalendarClock className="w-4 h-4 text-[#6B625B] shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="text-sm font-bold text-[#1E1916]">
                                Шаг 2. Жеребьёвка
                              </span>
                              <span className="text-xs text-[#6B625B] tabular-nums">
                                {step2Phase === 'completed'
                                  ? rec
                                    ? `· Выполнено (дарите ${rec.nick})`
                                    : '· Выполнено (вы в резерве)'
                                  : !isAnyMessengerLinked
                                    ? '· Откроется после Шага 1'
                                    : `· ${pairingCountdownText}`}
                              </span>
                            </div>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#6B625B] shrink-0">
                          <span className="hidden sm:inline">
                            {open ? 'Свернуть' : 'Открыть'}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 transition-transform duration-200 ${
                              open ? 'rotate-180' : ''
                            }`}
                          />
                        </span>
                      </button>

                      {open && (
                        <div className="px-4 sm:px-5 pb-4 pt-2 border-t border-stone-200/60">
                          {!isAnyMessengerLinked ? (
                            <div className="flex items-start gap-2.5 text-xs text-[#6B625B]">
                              <Lock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                              <div>
                                <div className="font-semibold text-[#1E1916]">
                                  Откроется после подключения бота (Шаг 1)
                                </div>
                                <p className="mt-0.5">
                                  Жеребьёвка пройдёт 11 декабря — анкета соседа придёт прямо в ваш
                                  мессенджер и откроется здесь.
                                </p>
                              </div>
                            </div>
                          ) : rec ? (
                            <div className="space-y-1.5">
                              <div className="text-xs text-[#6B625B]">Вы дарите подарок соседу:</div>
                              <div className="text-base font-bold text-[#1E1916]">
                                {rec.nick} · {getHouseName(rec.building)}, подъезд {rec.entrance}
                              </div>
                              <div className="text-xs text-[#1E1916]">
                                <strong>Любит:</strong> {rec.interests}
                              </div>
                              <div className="text-xs text-[#1E1916]">
                                <strong>Пожелания:</strong> {rec.wishes}
                              </div>
                            </div>
                          ) : cabinet.participant.isReserveSanta ? (
                            <p className="text-xs text-[#5C534D]">
                              Вы записаны как <strong>запасной Санта</strong>. Если кому-то из
                              соседей понадобится подстраховка, организатор назначит вам получателя
                              и пришлёт анкету сюда и в бот.
                            </p>
                          ) : (
                            <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                              <CalendarClock className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                              <div>
                                <div className="font-bold text-[#1E1916] tabular-nums">
                                  {pairingCountdownText}
                                </div>
                                <p className="mt-0.5">
                                  Бот уже подключён! 11 декабря система случайным образом подберёт
                                  вам соседа и пришлёт уведомление.
                                </p>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* STEP 3: Santa Ordering & Code Transfer */}
                {step3Visible &&
                  (() => {
                    const open = isStepExpanded('step3', step3Phase);
                    const subStepHint = !isAnyMessengerLinked
                      ? 'Откроется после Шага 1 и жеребьёвки'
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
                      <div
                        className={`rounded-2xl border transition-colors ${
                          step3Phase === 'completed'
                            ? 'bg-[#FAF8F5] border-stone-200/80'
                            : step3Phase === 'active'
                              ? 'bg-white border-[#D93B4E]/40 shadow-[0_8px_24px_-12px_rgba(217,59,78,0.2)]'
                              : 'bg-[#FAF8F5]/70 border-stone-200/80'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleStep('step3', step3Phase)}
                          aria-expanded={open}
                          className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {step3Phase === 'completed' ? (
                              <CheckCircle2 className="w-4 h-4 text-[#1B6B4A] shrink-0" />
                            ) : step3Phase === 'active' ? (
                              <ShoppingBag className="w-4 h-4 text-[#D93B4E] shrink-0" />
                            ) : (
                              <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-bold text-[#1E1916]">
                                  Шаг 3. Заказ и код для соседа
                                </span>
                                <span className="text-xs text-[#6B625B] tabular-nums">
                                  · {subStepHint}
                                </span>
                              </div>
                            </div>
                          </div>

                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#6B625B] shrink-0">
                            <span className="hidden sm:inline">
                              {open ? 'Свернуть' : 'Открыть'}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                open ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </button>

                        {open && (
                          <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-stone-100 space-y-3">
                            {!isAnyMessengerLinked || !rec ? (
                              <div className="flex items-start gap-2.5 text-xs text-[#6B625B]">
                                <CalendarClock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-semibold text-[#1E1916]">
                                    {!isAnyMessengerLinked
                                      ? 'Откроется после Шага 1 и жеребьёвки 11 декабря'
                                      : `${pairingCountdownText} — сразу после жеребьёвки`}
                                  </div>
                                  <p className="mt-0.5">
                                    После 11 декабря вы увидите пожелания соседа и сможете выбрать
                                    WB или Ozon и один из 4 ближайших ПВЗ (3в, 5а, 5б, 3и).
                                  </p>
                                </div>
                              </div>
                            ) : (
                              <>
                                {/* Compact recipient reminder inside active step so Step 2 can stay collapsed */}
                                <div className="p-3 bg-[#FAF8F5] rounded-xl text-xs text-[#5C534D] space-y-0.5">
                                  <div className="font-bold text-[#1E1916]">
                                    Для {rec.nick} ({getHouseName(rec.building)}, под.{' '}
                                    {rec.entrance})
                                  </div>
                                  <div>
                                    <strong>Любит:</strong> {rec.interests}
                                  </div>
                                  <div>
                                    <strong>Пожелания:</strong> {rec.wishes}
                                  </div>
                                </div>

                                {rec.giftStatus === 'pending' || rec.giftStatus === 'issue' ? (
                                  <div className="space-y-3">
                                    <div className="text-xs text-[#5C534D] leading-relaxed space-y-1">
                                      <div>
                                        • Заказывайте <strong>быструю доставку по РФ</strong> до 27
                                        декабря (не из-за границы!).
                                      </div>
                                      <div>
                                        • Выбирайте ПВЗ, где у вас{' '}
                                        <strong>нет личных заказов</strong>.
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
                                          onClick={() => setSelectedMp(mp)}
                                          className={`py-2.5 px-3 text-xs font-bold rounded-xl border transition-colors ${
                                            selectedMp === mp
                                              ? 'border-[#1E1916] bg-[#1E1916] text-white'
                                              : 'border-stone-200 bg-[#FAF8F5] text-[#1E1916]'
                                          }`}
                                        >
                                          {label}
                                        </button>
                                      ))}
                                    </div>

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                      {ALLOWED_PVZ_ADDRESSES.map((addr) => (
                                        <button
                                          key={addr}
                                          type="button"
                                          onClick={() => setSelectedPvz(addr)}
                                          className={`py-2.5 px-3 text-xs font-semibold rounded-xl border text-left flex items-center gap-2 transition-colors ${
                                            selectedPvz === addr
                                              ? 'border-[#D93B4E] bg-[#D93B4E]/10 text-[#D93B4E]'
                                              : 'border-stone-200 bg-white text-[#1E1916]'
                                          }`}
                                        >
                                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                                          <span>{addr}</span>
                                        </button>
                                      ))}
                                    </div>

                                    <button
                                      type="button"
                                      disabled={actionBusy || !selectedMp || !selectedPvz}
                                      onClick={() =>
                                        callGiftApi(
                                          '/api/public/gift/ordered',
                                          { marketplace: selectedMp, pvzAddress: selectedPvz },
                                          'Отметили заказ и сообщили вашему получателю!',
                                        )
                                      }
                                      className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] disabled:opacity-40 rounded-xl transition-colors"
                                    >
                                      {actionBusy ? 'Сохраняем...' : 'Я заказал подарок!'}
                                    </button>
                                  </div>
                                ) : rec.giftStatus === 'ordered' ? (
                                  <div className="space-y-3">
                                    <div className="text-xs text-[#5C534D]">
                                      Заказ оформлен:{' '}
                                      <strong className="text-[#1E1916]">
                                        {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                        {rec.orderPvzAddress}
                                      </strong>
                                      . Когда в приложении появится статус «Готов к выдаче»,
                                      нажмите:
                                    </div>
                                    <button
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() =>
                                        callGiftApi(
                                          '/api/public/gift/arrived',
                                          {},
                                          'Сообщили получателю! Ждём, когда он выберет день.',
                                        )
                                      }
                                      className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#1E1916] hover:bg-black disabled:opacity-50 rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                                    >
                                      <Package className="w-4 h-4" />
                                      Подарок приехал в ПВЗ
                                    </button>
                                  </div>
                                ) : rec.giftStatus === 'arrived_pvz' ? (
                                  <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                                    <Clock className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                                    <div>
                                      <div className="font-semibold text-[#1E1916]">
                                        Форма отправки кода откроется, когда сосед выберет день
                                      </div>
                                      <p className="mt-0.5">
                                        Подарок уже в ПВЗ ({formatMarketplace(rec.orderMarketplace)}{' '}
                                        · {rec.orderPvzAddress}). Мы уже спросили у соседа, когда
                                        он пойдёт забирать.
                                      </p>
                                    </div>
                                  </div>
                                ) : rec.giftStatus === 'pickup_day_chosen' ? (
                                  !isSendCodeDayReached ? (
                                    <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                                      <CalendarClock className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                                      <div>
                                        <div className="font-bold text-[#1E1916]">
                                          Откроется в выбранный день: {rec.pickupDayLabel}
                                        </div>
                                        <p className="mt-0.5">
                                          Код WB/Ozon действует один день, поэтому утром выбранного
                                          дня мы пришлём вам напоминание и откроем поле отправки
                                          кода.
                                        </p>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="space-y-3">
                                      <div className="text-xs font-bold text-[#1E1916]">
                                        Выбранный день ({rec.pickupDayLabel}) наступил! Отправьте
                                        код выдачи (цифры и/или скриншот QR):
                                      </div>

                                      <input
                                        type="text"
                                        value={codeInput}
                                        onChange={(e) => setCodeInput(e.target.value)}
                                        placeholder="Цифры кода выдачи (например, 48192)"
                                        className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#FAF8F5] border border-stone-200 rounded-xl"
                                      />

                                      <div className="flex flex-wrap items-center gap-3">
                                        <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#1E1916] bg-[#FAF8F5] border border-stone-200 rounded-xl cursor-pointer hover:bg-stone-100">
                                          <ImagePlus className="w-4 h-4 text-[#D93B4E]" />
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

                                      <button
                                        type="button"
                                        disabled={actionBusy || (!codeInput.trim() && !qrPreview)}
                                        onClick={async () => {
                                          await callGiftApi(
                                            '/api/public/gift/send-code',
                                            { codeText: codeInput, qrImage: qrPreview },
                                            'Код выдачи отправлен получателю!',
                                          );
                                          setCodeInput('');
                                          setQrPreview(null);
                                        }}
                                        className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] disabled:opacity-40 rounded-xl transition-colors"
                                      >
                                        {actionBusy ? 'Отправляем...' : 'Отправить код получателю'}
                                      </button>
                                    </div>
                                  )
                                ) : rec.giftStatus === 'code_sent' ? (
                                  <div className="space-y-3">
                                    <div className="p-3 bg-[#F2FBF6] border border-[#CBEBD9] rounded-xl text-xs text-[#145339]">
                                      Код передан ({rec.pickupCodeText || 'QR-код'},{' '}
                                      {formatMarketplace(rec.orderMarketplace)} ·{' '}
                                      {rec.orderPvzAddress}). Если увидите в приложении «Получено»
                                      — нажмите кнопку ниже:
                                    </div>

                                    <div className="flex flex-wrap gap-2">
                                      <button
                                        type="button"
                                        disabled={actionBusy}
                                        onClick={() =>
                                          callGiftApi(
                                            '/api/public/gift/picked-up',
                                            { role: 'santa' },
                                            'Подарок отмечен как вручённый! С наступающим!',
                                          )
                                        }
                                        className="px-4 py-2.5 text-xs font-bold text-white bg-[#1B6B4A] hover:bg-[#145339] rounded-xl"
                                      >
                                        Заказ уже забрали (в WB/Ozon)
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setShowResendForm(!showResendForm)}
                                        className="px-4 py-2.5 text-xs font-semibold text-[#1E1916] bg-[#FAF8F5] border border-stone-200 rounded-xl"
                                      >
                                        {showResendForm ? 'Скрыть' : 'Отправить новый код'}
                                      </button>
                                    </div>

                                    {showResendForm && (
                                      <div className="p-3 bg-[#FAF8F5] border border-stone-200 rounded-xl space-y-2.5">
                                        <input
                                          type="text"
                                          value={codeInput}
                                          onChange={(e) => setCodeInput(e.target.value)}
                                          placeholder="Новый код выдачи..."
                                          className="w-full px-3 py-2 text-sm font-mono bg-white border border-stone-200 rounded-xl"
                                        />
                                        <div className="flex flex-wrap items-center gap-2">
                                          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-stone-200 rounded-lg cursor-pointer">
                                            <ImagePlus className="w-3.5 h-3.5 text-[#D93B4E]" />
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
                                            className="px-4 py-1.5 text-xs font-bold text-white bg-[#D93B4E] rounded-lg disabled:opacity-40"
                                          >
                                            Отправить
                                          </button>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <div className="text-xs font-semibold text-[#1B6B4A]">
                                    Подарок вручён получателю! Спасибо, что порадовали соседа.
                                  </div>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                {/* STEP 4: Incoming Gift (Recipient Side) */}
                {step4Visible &&
                  (() => {
                    const open = isStepExpanded('step4', step4Phase);
                    const step4Hint = !isAnyMessengerLinked
                      ? 'Откроется после Шага 1 и жеребьёвки'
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
                                    : 'Подключаем запасного Санту';

                    return (
                      <div
                        className={`rounded-2xl border transition-colors ${
                          step4Phase === 'completed'
                            ? 'bg-[#FAF8F5] border-stone-200/80'
                            : step4Phase === 'active'
                              ? 'bg-white border-[#D93B4E]/40 shadow-[0_8px_24px_-12px_rgba(217,59,78,0.2)]'
                              : 'bg-[#FAF8F5]/70 border-stone-200/80'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleStep('step4', step4Phase)}
                          aria-expanded={open}
                          className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {step4Phase === 'completed' ? (
                              <CheckCircle2 className="w-4 h-4 text-[#1B6B4A] shrink-0" />
                            ) : step4Phase === 'active' ? (
                              <Gift className="w-4 h-4 text-[#D93B4E] shrink-0" />
                            ) : (
                              <CalendarClock className="w-4 h-4 text-stone-400 shrink-0" />
                            )}
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="text-sm font-bold text-[#1E1916]">
                                  Шаг 4. Ваш подарок от Санты
                                </span>
                                <span className="text-xs text-[#6B625B] tabular-nums">
                                  · {step4Hint}
                                </span>
                              </div>
                            </div>
                          </div>

                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#6B625B] shrink-0">
                            <span className="hidden sm:inline">
                              {open ? 'Свернуть' : 'Открыть'}
                            </span>
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                open ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </button>

                        {open && (
                          <div className="px-4 sm:px-5 pb-5 pt-3 border-t border-stone-100 space-y-3">
                            {!isAnyMessengerLinked || !isPaired ? (
                              <div className="flex items-start gap-2.5 text-xs text-[#6B625B]">
                                <CalendarClock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-semibold text-[#1E1916]">
                                    {!isAnyMessengerLinked
                                      ? 'Откроется после Шага 1 и жеребьёвки 11 декабря'
                                      : `${pairingCountdownText} — после жеребьёвки`}
                                  </div>
                                  <p className="mt-0.5">
                                    Когда ваш Санта оформит заказ и он приедет в ПВЗ, вы выберете
                                    удобный день и получите код выдачи прямо сюда и в бота.
                                  </p>
                                </div>
                              </div>
                            ) : myStatus === 'pending' ? (
                              <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                                <Clock className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-semibold text-[#1E1916]">
                                    Выбор дня откроется, когда заказ приедет в ПВЗ
                                  </div>
                                  <p className="mt-0.5">
                                    Ваш Тайный Санта уже получил анкету и выбирает подарок!
                                  </p>
                                </div>
                              </div>
                            ) : myStatus === 'ordered' ? (
                              <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                                <Package className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-semibold text-[#1E1916]">
                                    Подарок едет с{' '}
                                    {formatMarketplace(cabinet.participant.orderMarketplace)}!
                                  </div>
                                  <p className="mt-0.5">
                                    Кнопки выбора дня откроются автоматически, как только Санта
                                    отметит прибытие заказа в ПВЗ.
                                  </p>
                                </div>
                              </div>
                            ) : myStatus === 'arrived_pvz' ? (
                              <div className="space-y-3">
                                <p className="text-xs text-[#1E1916] font-medium">
                                  Подарок приехал в ПВЗ{' '}
                                  <strong>
                                    {formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                    {cabinet.participant.orderPvzAddress}
                                  </strong>
                                  ! Выберите день, когда зайдёте за ним:
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                  {pickupDayOptions.map((opt) => (
                                    <button
                                      key={opt.offsetDays}
                                      type="button"
                                      disabled={actionBusy}
                                      onClick={() =>
                                        callGiftApi(
                                          '/api/public/gift/choose-day',
                                          { offsetDays: opt.offsetDays },
                                          `Записали выбранный день: ${opt.label}!`,
                                        )
                                      }
                                      className="py-2.5 px-3 text-xs font-bold text-[#1E1916] bg-[#FAF8F5] hover:bg-[#D93B4E] hover:text-white border border-stone-200 rounded-xl transition-colors"
                                    >
                                      {opt.label}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : myStatus === 'pickup_day_chosen' ? (
                              <div className="flex items-start gap-2.5 text-xs text-[#5C534D]">
                                <CalendarClock className="w-4 h-4 text-[#D93B4E] shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-bold text-[#1E1916]">
                                    Код выдачи откроется утром:{' '}
                                    {cabinet.participant.pickupDayLabel}
                                  </div>
                                  <p className="mt-0.5">
                                    ПВЗ: {formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                    {cabinet.participant.orderPvzAddress}. Утром этого дня Санта
                                    пришлёт свежий код сюда и в бот.
                                  </p>
                                </div>
                              </div>
                            ) : myStatus === 'code_sent' ? (
                              <div className="space-y-3">
                                <div className="p-4 bg-[#F2FBF6] border border-[#CBEBD9] rounded-xl space-y-3">
                                  <div className="text-xs font-bold text-[#145339]">
                                    Пора за подарком! ПВЗ:{' '}
                                    {formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                    {cabinet.participant.orderPvzAddress}
                                  </div>

                                  {cabinet.participant.pickupCodeText && (
                                    <div className="flex items-center justify-between gap-2 p-3 bg-white border border-stone-200/80 rounded-xl">
                                      <span className="text-2xl font-mono font-extrabold text-[#1E1916] tabular-nums">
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
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#1E1916] bg-[#FAF8F5] border border-stone-200 rounded-lg"
                                      >
                                        {copiedKey === 'reccode' ? (
                                          <Check className="w-3.5 h-3.5 text-[#1B6B4A]" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                        {copiedKey === 'reccode' ? 'Скопировано' : 'Копировать'}
                                      </button>
                                    </div>
                                  )}

                                  {cabinet.participant.pickupQrImage && (
                                    <div className="space-y-1">
                                      <div className="text-[11px] text-[#5C534D]">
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
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() =>
                                      callGiftApi(
                                        '/api/public/gift/picked-up',
                                        { role: 'recipient' },
                                        'Ура! Подарок получен! С наступающим Новым годом!',
                                      )
                                    }
                                    className="px-4 py-2.5 text-xs font-bold text-white bg-[#1B6B4A] hover:bg-[#145339] rounded-xl"
                                  >
                                    Я забрал подарок!
                                  </button>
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
                                    className="px-4 py-2.5 text-xs font-semibold text-[#1E1916] bg-[#FAF8F5] border border-stone-200 hover:bg-stone-100 rounded-xl"
                                  >
                                    Код не подошёл / нужен новый
                                  </button>
                                </div>
                              </div>
                            ) : myStatus === 'picked_up' ? (
                              <div className="text-xs font-semibold text-[#1B6B4A]">
                                Вы уже получили свой подарок! С наступающим Новым годом!
                              </div>
                            ) : (
                              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                                Обращение передано организатору @mondarink — скоро подключим
                                запасного Санту!
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                {/* Secondary Drawers: Messages History & Help (collapsed by default to stay airy) */}
                <div className="pt-2 border-t border-stone-100 space-y-2">
                  <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5]/60">
                    <button
                      type="button"
                      onClick={() => setInboxExpanded(!inboxExpanded)}
                      aria-expanded={inboxExpanded}
                      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
                    >
                      <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E1916]">
                        <Mail className="w-4 h-4 text-[#D93B4E]" />
                        <span>Сообщения от Санты</span>
                        <span className="text-[#6B625B] font-normal tabular-nums">
                          · {cabinet.notifications.length}
                        </span>
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 text-[#6B625B] transition-transform duration-200 ${
                          inboxExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {inboxExpanded && (
                      <div className="px-4 pb-4 pt-1 space-y-2 max-h-60 overflow-y-auto">
                        {cabinet.notifications.length === 0 ? (
                          <div className="text-xs text-[#6B625B]">
                            Пока сообщений нет. Письма появятся здесь и в боте после жеребьёвки 11
                            декабря.
                          </div>
                        ) : (
                          cabinet.notifications.map((n) => (
                            <div
                              key={n.id}
                              className="p-3 bg-white border border-stone-200/70 rounded-xl space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#1E1916]">{n.title}</span>
                                <span className="text-[10px] text-[#6B625B] tabular-nums shrink-0">
                                  {new Date(n.createdAt).toLocaleString('ru-RU', {
                                    day: '2-digit',
                                    month: '2-digit',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                              <p className="text-xs text-[#5C534D] whitespace-pre-line leading-relaxed">
                                {n.body}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  {!cabinet.participant.isReserveSanta && (
                    <div className="rounded-2xl border border-stone-200/70 bg-[#FAF8F5]/60">
                      <button
                        type="button"
                        onClick={() => setIssueDrawerOpen(!issueDrawerOpen)}
                        aria-expanded={issueDrawerOpen}
                        className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left"
                      >
                        <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#6B625B]">
                          <AlertCircle className="w-4 h-4 text-[#D93B4E]" />
                          <span>Нужна помощь или не пришёл подарок?</span>
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-[#6B625B] transition-transform duration-200 ${
                            issueDrawerOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {issueDrawerOpen && (
                        <form onSubmit={handleReportIssue} className="px-4 pb-4 pt-1 space-y-2.5">
                          {issueDone ? (
                            <div className="text-xs font-semibold text-[#1B6B4A]">
                              Передали организатору @mondarink — скоро подхватит запасной Санта!
                            </div>
                          ) : (
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="text"
                                value={issueNote}
                                onChange={(e) => setIssueNote(e.target.value)}
                                placeholder="Опишите ситуацию (необязательно)..."
                                className="flex-1 px-3 py-2 text-xs bg-white border border-stone-200 rounded-xl"
                              />
                              <button
                                type="submit"
                                disabled={issueBusy}
                                className="px-4 py-2 text-xs font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-xl whitespace-nowrap"
                              >
                                Нужна помощь
                              </button>
                            </div>
                          )}
                        </form>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Gift Ideas, 4 Rules & Clean FAQ */}
        <section id="ideas" className="max-w-5xl mx-auto px-4 sm:px-6 py-4 space-y-6 pb-10">
          <div className="bg-white border border-stone-200/70 rounded-3xl p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-bold text-[#1E1916]">Что заказать в подарок (до 500 ₽)</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                Вкусный чай или кофе, какао, тёплые носки, аромасвеча, специи для глинтвейна, мёд,
                сладости, интересная кружка или настольная игра — всё, что легко найти на WB или Ozon
                с доставкой за 1–4 дня.
              </p>
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1E1916]">4 правила заказа на WB / Ozon</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                1. Только ПВЗ 3в, 5а, 5б или 3и, где нет ваших личных покупок. 2. Только быстрая
                доставка по РФ до 27 декабря (не из-за границы!). 3. Код отправляем в выбранный
                соседом день. 4. Без алкоголя и скоропортящихся продуктов.
              </p>
            </div>
          </div>

          <div className="max-w-3xl mx-auto divide-y divide-stone-200/70 bg-white border border-stone-200/70 rounded-3xl overflow-hidden">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left font-bold text-sm text-[#1E1916] hover:bg-[#FAF8F5]/80 transition-colors"
                  >
                    <span>{item.q}</span>
                    <Plus
                      className={`w-4 h-4 shrink-0 text-[#6B625B] transition-transform duration-200 ${
                        isOpen ? 'rotate-45 text-[#D93B4E]' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="bg-white/80 border-t border-stone-200/70 py-6">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#6B625B]">
          <div className="flex items-center gap-2">
            <HeartHandshake className="w-4 h-4 text-[#D93B4E]" />
            <span className="font-bold text-[#1E1916]">Тайный Санта · микрорайон Светлый</span>
            <span aria-hidden="true">·</span>
            <span>Организатор @mondarink · WB и Ozon</span>
          </div>
          <button
            type="button"
            onClick={onGoToAdmin}
            className="inline-flex items-center gap-1.5 font-semibold text-[#6B625B] hover:text-[#1E1916]"
          >
            <Lock className="w-3.5 h-3.5" />
            Вход для организатора
          </button>
        </div>
      </footer>
    </div>
  );
}
