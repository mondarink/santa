import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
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
    a: 'Никто не останется без подарка: если код обновился, есть кнопка «Код не подошёл — нужен новый», а если что-то пойдёт не так, нажмите «Нужна помощь / не получил подарок» — организатор @mondarink подключит запасного Санту.',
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

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#221D1A] flex flex-col">
      {/* Top Bar (strict 3-zone contract) */}
      <header className="sticky top-0 z-30 bg-[#FAF6F0]/90 backdrop-blur-md border-b border-stone-200/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-[#221D1A] whitespace-nowrap shrink-0"
          >
            <Gift className="w-5 h-5 text-[#D93B4E]" />
            <span>Тайный Санта</span>
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#6B625B]">
            <a
              href="#how"
              className="hover:text-[#221D1A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Как играем
            </a>
            <button
              type="button"
              onClick={() => openTab('register')}
              className="hover:text-[#221D1A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Записаться
            </button>
            <button
              type="button"
              onClick={() => openTab('cabinet')}
              className="hover:text-[#221D1A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Мой кабинет
            </button>
            <a
              href="#ideas"
              className="hover:text-[#221D1A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Правила и идеи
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
        <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 pb-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#D93B4E]">
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span>До жеребьёвки 11 декабря:</span>
                <span className="font-mono font-bold tabular-nums">{daysUntilPairing} дн.</span>
              </div>

              <h1
                className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#221D1A] leading-[1.08]"
                style={{ textWrap: 'balance' }}
              >
                Новогодний Тайный Санта
                <br />
                <span className="text-[#D93B4E]">для нашего двора</span>
              </h1>

              <p className="text-base sm:text-lg text-[#5C534D] leading-relaxed max-w-xl">
                Дарим друг другу тёплые подарки до{' '}
                <strong className="text-[#221D1A]">500 ₽</strong> среди соседей микрорайона
                Светлого. Заказываем на <strong className="text-[#CB11AB]">Wildberries</strong> или{' '}
                <strong className="text-[#005BFF]">Ozon</strong> на удобный ПВЗ рядом с домом, а код
                выдачи передаём через бота — заранее подарок никуда нести не нужно.
              </p>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-[#5C534D]">
                <span>
                  <strong className="text-[#221D1A] tabular-nums">
                    {stats.totalMainParticipants}
                  </strong>{' '}
                  соседей уже в игре
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Жеребьёвка <strong className="text-[#221D1A]">11 декабря</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Получаем до <strong className="text-[#D93B4E]">27 декабря</strong>
                </span>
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
                  className="px-5 py-3.5 text-sm font-semibold text-[#221D1A] bg-white hover:bg-stone-50 border border-stone-200 rounded-2xl transition-colors whitespace-nowrap shrink-0"
                >
                  Я уже записался
                </button>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="bg-white rounded-3xl overflow-hidden border border-stone-200/80 shadow-[0_20px_50px_-15px_rgba(60,40,20,0.1)]">
                <div className="relative h-60 sm:h-68 bg-stone-100">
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
                      <div className="text-base font-bold text-[#221D1A]">
                        Подарок до 500 ₽ с WB или Ozon
                      </div>
                    </div>
                  )}
                </div>
                <div className="px-5 py-3.5 flex items-center justify-between gap-2 text-xs text-[#6B625B]">
                  <span className="font-semibold text-[#221D1A]">Без квартир и телефонов</span>
                  <span>Только имя, дом и подъезд</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Simple 4 Steps */}
        <section id="how" className="max-w-5xl mx-auto px-4 sm:px-6 py-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                date: 'Шаг 1 · До 10 дек',
                title: 'Запись и привязка бота',
                text: 'Заполните анкету и подключите Telegram или MAX — без этого следующие шаги не откроются.',
              },
              {
                date: 'Шаг 2 · 11 дек',
                title: 'Узнайте, кому дарите',
                text: 'Бот пришлёт имя соседа, дом, подъезд и его пожелания к подарку до 500 ₽.',
              },
              {
                date: 'Шаг 3 · 12–24 дек',
                title: 'Закажите на WB / Ozon',
                text: 'Быстрая доставка (до 27 дек, не из-за границы!) на ПВЗ 3в, 5а, 5б или 3и, где нет ваших покупок.',
              },
              {
                date: 'Шаг 4 · В день похода',
                title: 'Передайте код выдачи',
                text: 'Сосед выбирает день получения, а утром этого дня вы шлёте ему свежий код или фото QR.',
              },
            ].map((step) => (
              <div
                key={step.date}
                className="bg-white border border-stone-200/80 rounded-2xl p-4 sm:p-5"
              >
                <div className="text-xs font-bold text-[#D93B4E] tabular-nums">{step.date}</div>
                <div className="mt-1 text-sm font-bold text-[#221D1A]">{step.title}</div>
                <p className="mt-1 text-xs text-[#6B625B] leading-relaxed">{step.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Main Interactive Card: Register or Neighbor Cabinet */}
        <section id="participate" className="max-w-3xl mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
          <div className="bg-white border border-stone-200/80 rounded-3xl p-5 sm:p-8 shadow-[0_20px_50px_-15px_rgba(60,40,20,0.08)]">
            <div className="grid grid-cols-2 gap-2 p-1.5 bg-[#FAF6F0] rounded-2xl mb-6">
              <button
                type="button"
                onClick={() => setActiveMode('register')}
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap ${
                  activeMode === 'register'
                    ? 'bg-white text-[#221D1A] shadow-xs'
                    : 'text-[#6B625B] hover:text-[#221D1A]'
                }`}
              >
                Хочу участвовать
              </button>
              <button
                type="button"
                onClick={() => setActiveMode('cabinet')}
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors whitespace-nowrap ${
                  activeMode === 'cabinet'
                    ? 'bg-white text-[#221D1A] shadow-xs'
                    : 'text-[#6B625B] hover:text-[#221D1A]'
                }`}
              >
                Мой кабинет (шаги 1–4)
              </button>
            </div>

            {activeMode === 'register' ? (
              <div>
                {!stats.registrationOpen ? (
                  <div className="p-5 bg-[#FAF6F0] rounded-2xl text-sm text-[#5C534D] text-center space-y-3">
                    <p>Набор участников на этот Новый год уже закрыт.</p>
                    <button
                      type="button"
                      onClick={() => setActiveMode('cabinet')}
                      className="px-4 py-2 text-xs font-bold text-white bg-[#221D1A] rounded-xl"
                    >
                      Войти по имени и PIN
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleRegister} className="space-y-4">
                    {regSuccess && (
                      <div className="p-4 sm:p-5 bg-emerald-50 border border-emerald-200 rounded-2xl space-y-3">
                        <div className="flex items-center gap-2 text-base font-bold text-emerald-900">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                          Отлично, {regSuccess.nick}! Заявка сохранена
                        </div>

                        <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5">
                          <div className="text-xs sm:text-sm text-[#5C534D]">
                            Ваш PIN-код для входа на сайт:{' '}
                            <strong className="font-mono text-base text-[#221D1A] tabular-nums">
                              {regSuccess.pinCode}
                            </strong>
                          </div>
                          <button
                            type="button"
                            onClick={() => copyValue(regSuccess.pinCode, 'pin')}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0"
                          >
                            {copiedKey === 'pin' ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {copiedKey === 'pin' ? 'Скопировано' : 'Копировать'}
                          </button>
                        </div>

                        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950 leading-relaxed">
                          <strong>Обязательный Шаг 1:</strong> откройте бота и нажмите «Запустить»
                          (Start) — иначе дальнейшие шаги не откроются! Заодно запишите свой PIN{' '}
                          <span className="font-mono font-bold">{regSuccess.pinCode}</span>.
                        </div>

                        <div className="flex flex-wrap gap-2">
                          {regSuccess.telegramBotUsername && (
                            <a
                              href={`https://t.me/${regSuccess.telegramBotUsername}?start=${regSuccess.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-[#221D1A] hover:bg-black rounded-xl transition-colors"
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
                            className="px-3.5 py-2.5 text-xs font-semibold text-[#221D1A] bg-white border border-stone-200 hover:bg-stone-50 rounded-xl"
                          >
                            Перейти в мой кабинет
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
                        <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                          Как вас подписать?
                        </label>
                        <input
                          type="text"
                          required
                          value={nick}
                          onChange={(e) => setNick(e.target.value)}
                          placeholder="Анна И. или @ivan"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                        />
                        <p className="text-[11px] text-[#6B625B] mt-1">
                          Можно просто имя, ник не обязателен
                        </p>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                          Ваш дом
                        </label>
                        <select
                          value={building}
                          onChange={(e) => handleBuildingChange(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl"
                        >
                          {YARD_HOUSES.map((h) => (
                            <option key={h.id} value={h.id}>
                              {h.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                          Подъезд
                        </label>
                        <select
                          value={entrance}
                          onChange={(e) => setEntrance(Number(e.target.value))}
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl"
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
                      <label className="block text-xs font-semibold text-[#221D1A] mb-1.5">
                        Какой мессенджер удобнее для уведомлений и кодов?
                      </label>
                      <div className="grid grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => setPreferredMessenger('telegram')}
                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                            preferredMessenger === 'telegram'
                              ? 'border-[#221D1A] bg-[#221D1A] text-white'
                              : 'border-stone-300 bg-[#FAF6F0]/70 text-[#5C534D] hover:text-[#221D1A]'
                          }`}
                        >
                          <Send className="w-3.5 h-3.5" />
                          В Telegram
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreferredMessenger('max')}
                          className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl border transition-colors ${
                            preferredMessenger === 'max'
                              ? 'border-[#5B5CE6] bg-[#5B5CE6] text-white'
                              : 'border-stone-300 bg-[#FAF6F0]/70 text-[#5C534D] hover:text-[#221D1A]'
                          }`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          В MAX
                        </button>
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                        Что вы любите? (подсказка вашему Санте)
                      </label>
                      <input
                        type="text"
                        required
                        value={interests}
                        onChange={(e) => setInterests(e.target.value)}
                        placeholder="Чай с бергамотом, тёплые носки, свечи, мёд, настолки..."
                        className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                        Пожелания или на что есть аллергия
                      </label>
                      <textarea
                        rows={2}
                        required
                        value={wishes}
                        onChange={(e) => setWishes(e.target.value)}
                        placeholder="Например: буду рада всему, только без орехов и горького шоколада"
                        className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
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
            ) : (
              <div className="space-y-5">
                {cabinet && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-100">
                    <div>
                      <div className="text-sm sm:text-base font-bold text-[#221D1A]">
                        {cabinet.participant.nick} · {getHouseName(cabinet.participant.building)},
                        подъезд {cabinet.participant.entrance}
                      </div>
                      <div className="text-xs text-[#6B625B]">
                        Ваш PIN для входа на сайт:{' '}
                        <span className="font-mono font-bold text-[#221D1A] tabular-nums">
                          {cabinet.participant.pinCode}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleLogoutCabinet}
                      className="text-xs font-semibold text-[#6B625B] hover:text-[#221D1A]"
                    >
                      Сменить участника
                    </button>
                  </div>
                )}

                {!cabinet ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      performLookup(loginNick, loginPin);
                    }}
                    className="space-y-4"
                  >
                    <p className="text-xs sm:text-sm text-[#5C534D]">
                      Введите имя (или @ник) из заявки и 4 цифры PIN-кода, чтобы открыть шаги
                      игры, подключить бота или передать код выдачи WB/Ozon.
                    </p>

                    {lookupError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                        {lookupError}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#221D1A] mb-1">
                          Имя или @ник
                        </label>
                        <input
                          type="text"
                          required
                          value={loginNick}
                          onChange={(e) => setLoginNick(e.target.value)}
                          placeholder="Анна И. или @ivan"
                          className="w-full px-3.5 py-2.5 text-sm bg-[#FAF6F0]/70 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#221D1A] mb-1">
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
                            className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-[#FAF6F0]/70 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D93B4E]"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={lookupBusy}
                      className="w-full py-3 text-sm font-bold text-white bg-[#221D1A] hover:bg-black rounded-2xl transition-colors"
                    >
                      {lookupBusy ? 'Открываем...' : 'Войти в кабинет'}
                    </button>

                    <div className="p-3.5 bg-[#FAF6F0] border border-stone-200/80 rounded-2xl space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#221D1A]">
                          Забыли PIN-код?
                        </span>
                        <button
                          type="button"
                          onClick={handleRemindPin}
                          disabled={remindBusy}
                          className="text-xs font-bold text-[#D93B4E] hover:underline disabled:opacity-50"
                        >
                          {remindBusy ? 'Отправляем...' : 'Напомнить в Telegram / MAX'}
                        </button>
                      </div>
                      <p className="text-[11px] text-[#6B625B] leading-relaxed">
                        Если вы подключали бота — он сразу пришлёт ваш PIN в личку (введите имя
                        сверху и нажмите кнопку). Если бот не был подключён, напишите
                        организатору @mondarink.
                      </p>
                      {remindStatus && (
                        <div
                          className={`p-2.5 rounded-xl text-xs ${
                            remindStatus.ok
                              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                              : 'bg-amber-50 border border-amber-200 text-amber-900'
                          }`}
                        >
                          {remindStatus.text}
                        </div>
                      )}
                    </div>
                  </form>
                ) : (
                  <div className="space-y-4">
                    {actionMsg && (
                      <div
                        className={`p-3 rounded-xl text-xs font-medium border ${
                          actionMsg.ok
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-red-50 border-red-200 text-red-800'
                        }`}
                      >
                        {actionMsg.text}
                      </div>
                    )}

                    {/* STEP 1: Mandatory Bot Link (Always Active) */}
                    <div
                      className={`p-4 sm:p-5 rounded-2xl border space-y-3 ${
                        isAnyMessengerLinked
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-amber-50 border-amber-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold text-[#221D1A]">
                          <Bell className="w-4 h-4 text-[#D93B4E] shrink-0" />
                          <span>Шаг 1. Подключите Telegram или MAX</span>
                          <span className="text-xs font-semibold text-emerald-700">
                            {isAnyMessengerLinked ? '· Выполнено' : '· Активно сейчас'}
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            performLookup(cabinet.participant.nick, cabinet.participant.pinCode)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#221D1A] bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Проверить подключение
                        </button>
                      </div>

                      <p className="text-xs text-[#5C534D] leading-relaxed">
                        {isAnyMessengerLinked
                          ? `Отлично! У вас подключён ${
                              cabinet.participant.telegramConnected && cabinet.participant.maxConnected
                                ? 'Telegram и MAX'
                                : cabinet.participant.telegramConnected
                                  ? 'Telegram'
                                  : 'MAX'
                            }. Следующие шаги открыты.`
                          : 'Сначала нажмите на кнопку Telegram или MAX ниже и запустите бота («Start»). Пока бот не подключён, Шаги 2, 3 и 4 закрыты.'}
                      </p>

                      <div className="flex flex-wrap gap-2">
                        {cabinet.settings.telegramBotUsername ? (
                          <a
                            href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#221D1A] hover:bg-black rounded-xl"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {cabinet.participant.telegramConnected
                              ? 'Открыть Telegram'
                              : 'Подключить Telegram'}
                          </a>
                        ) : (
                          <span className="px-3 py-2 text-xs bg-white/80 border border-stone-200 rounded-xl text-[#6B625B]">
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
                            {cabinet.participant.maxConnected ? 'Открыть MAX' : 'Подключить MAX'}
                          </a>
                        )}
                      </div>

                      {cabinet.participant.telegramConnected && cabinet.participant.maxConnected && (
                        <div className="flex items-center gap-2 text-xs text-[#6B625B] pt-1">
                          <span>Основной канал уведомлений:</span>
                          <button
                            type="button"
                            onClick={() => handleSwitchMessenger('telegram')}
                            className={`px-2.5 py-1 rounded-lg font-semibold ${
                              cabinet.participant.preferredMessenger === 'telegram'
                                ? 'bg-[#221D1A] text-white'
                                : 'bg-white border border-stone-200 text-[#6B625B]'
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
                                : 'bg-white border border-stone-200 text-[#6B625B]'
                            }`}
                          >
                            MAX
                          </button>
                        </div>
                      )}
                    </div>

                    {/* STEP 2: Pairing (Locked until Step 1 done, then waits for Dec 11) */}
                    <div
                      className={`p-4 sm:p-5 rounded-2xl border space-y-2.5 transition-opacity ${
                        !isAnyMessengerLinked
                          ? 'bg-stone-50 border-stone-200 opacity-60'
                          : isPaired || rec
                            ? 'bg-white border-stone-200'
                            : 'bg-[#FAF6F0]/70 border-stone-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold text-[#221D1A]">
                          {!isAnyMessengerLinked || (!isPaired && !rec) ? (
                            <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          )}
                          <span>Шаг 2. Жеребьёвка (11 декабря)</span>
                        </div>
                        <span className="text-xs text-[#6B625B]">
                          {!isAnyMessengerLinked
                            ? 'Закрыто — сначала Шаг 1'
                            : rec
                              ? 'Пара найдена'
                              : isPaired
                                ? 'Резерв'
                                : 'Ждём 11 декабря'}
                        </span>
                      </div>

                      {!isAnyMessengerLinked ? (
                        <p className="text-xs text-[#6B625B]">
                          Шаг пока неактивен. Выполните Шаг 1 (подключите Telegram или MAX), чтобы
                          получить анкету соседа.
                        </p>
                      ) : rec ? (
                        <div className="p-3.5 bg-[#FAF6F0] border border-stone-200 rounded-xl space-y-1">
                          <div className="text-xs text-[#6B625B]">Вы дарите подарок соседу:</div>
                          <div className="text-base font-bold text-[#221D1A]">
                            {rec.nick} · {getHouseName(rec.building)}, подъезд {rec.entrance}
                          </div>
                          <div className="text-xs text-[#221D1A] pt-1">
                            <strong>Любит:</strong> {rec.interests}
                          </div>
                          <div className="text-xs text-[#221D1A]">
                            <strong>Пожелания:</strong> {rec.wishes}
                          </div>
                        </div>
                      ) : cabinet.participant.isReserveSanta ? (
                        <p className="text-xs text-[#5C534D]">
                          Вы записаны как <strong>запасной Санта</strong>. Если кто-то из соседей не
                          сможет получить подарок, организатор назначит вам соседа и пришлёт его
                          анкету сюда и в бота.
                        </p>
                      ) : (
                        <p className="text-xs text-[#5C534D]">
                          Бот подключён! 11 декабря мы проведём случайную жеребьёвку — анкета
                          вашего соседа сразу появится здесь и придёт в мессенджер.
                        </p>
                      )}
                    </div>

                    {/* STEP 3: Outgoing Gift (Santa Side — Locked until Step 1 & Step 2 complete) */}
                    {(!cabinet.participant.isReserveSanta || rec) && (
                      <div
                        className={`p-4 sm:p-5 rounded-2xl border space-y-3 ${
                          !isAnyMessengerLinked || !rec
                            ? 'bg-stone-50 border-stone-200 opacity-60'
                            : 'bg-white border-[#D93B4E]/30'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-bold text-[#221D1A]">
                            {!isAnyMessengerLinked || !rec ? (
                              <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                            ) : (
                              <ShoppingBag className="w-4 h-4 text-[#D93B4E] shrink-0" />
                            )}
                            <span>Шаг 3. Заказ и код для вашего получателя</span>
                          </div>
                          <span className="text-xs text-[#6B625B]">
                            {!isAnyMessengerLinked
                              ? 'Сначала Шаг 1'
                              : !rec
                                ? 'Ждём 11 декабря'
                                : rec.giftStatus === 'picked_up'
                                  ? 'Вручён'
                                  : 'В работе'}
                          </span>
                        </div>

                        {!isAnyMessengerLinked || !rec ? (
                          <p className="text-xs text-[#6B625B]">
                            Этот шаг откроется автоматически после подключения бота и жеребьёвки 11
                            декабря.
                          </p>
                        ) : rec.giftStatus === 'pending' || rec.giftStatus === 'issue' ? (
                          <div className="space-y-3">
                            <div className="p-3.5 bg-[#FAF6F0] border border-stone-200 rounded-xl text-xs text-[#5C534D] space-y-1.5 leading-relaxed">
                              <div>
                                <strong className="text-[#221D1A]">1. Выбирайте быструю доставку:</strong>{' '}
                                со склада по России (1–5 дней, чтобы приехало до 27 декабря). Товары
                                из-за границы заказывать нельзя!
                              </div>
                              <div>
                                <strong className="text-[#221D1A]">2. Выбирайте ПВЗ без своих заказов:</strong>{' '}
                                только один из 4 адресов ниже, где вы НЕ ждёте свои личные посылки —
                                чтобы сотрудник случайно не выдал ваши вещи вместе с подарком.
                              </div>
                            </div>

                            <div className="space-y-2">
                              <div className="text-xs font-semibold text-[#221D1A]">
                                Где оформили заказ (~500 ₽)?
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                {(
                                  [
                                    ['wb', 'Wildberries (WB)'],
                                    ['ozon', 'Ozon'],
                                  ] as const
                                ).map(([mp, label]) => (
                                  <button
                                    key={mp}
                                    type="button"
                                    onClick={() => setSelectedMp(mp)}
                                    className={`py-2.5 px-3 text-xs font-bold rounded-xl border transition-colors ${
                                      selectedMp === mp
                                        ? 'border-[#221D1A] bg-[#221D1A] text-white'
                                        : 'border-stone-300 bg-[#FAF6F0]/60 text-[#221D1A]'
                                    }`}
                                  >
                                    {label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="space-y-2">
                              <div className="text-xs font-semibold text-[#221D1A]">
                                На какой из 4 разрешённых ПВЗ (без ваших заказов)?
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
                                        : 'border-stone-300 bg-white text-[#221D1A]'
                                    }`}
                                  >
                                    <MapPin className="w-3.5 h-3.5 shrink-0" />
                                    <span>{addr}</span>
                                  </button>
                                ))}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={actionBusy || !selectedMp || !selectedPvz}
                              onClick={() =>
                                callGiftApi(
                                  '/api/public/gift/ordered',
                                  { marketplace: selectedMp, pvzAddress: selectedPvz },
                                  'Отлично! Отметили заказ и сообщили вашему получателю.',
                                )
                              }
                              className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] disabled:opacity-40 rounded-xl transition-colors"
                            >
                              {actionBusy ? 'Сохраняем...' : 'Я заказал подарок!'}
                            </button>
                          </div>
                        ) : rec.giftStatus === 'ordered' ? (
                          <div className="space-y-3">
                            <div className="p-3 bg-[#FAF6F0] border border-stone-200 rounded-xl text-xs text-[#5C534D]">
                              Заказ отмечен:{' '}
                              <strong className="text-[#221D1A]">
                                {formatMarketplace(rec.orderMarketplace)} · {rec.orderPvzAddress}
                              </strong>
                              . Как только в приложении заказ приедет в ПВЗ, нажмите кнопку ниже:
                            </div>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() =>
                                callGiftApi(
                                  '/api/public/gift/arrived',
                                  {},
                                  'Сообщили получателю, что подарок приехал в ПВЗ! Ждём, когда он выберет день.',
                                )
                              }
                              className="w-full py-3 px-4 text-xs sm:text-sm font-bold text-white bg-[#221D1A] hover:bg-black disabled:opacity-50 rounded-xl transition-colors inline-flex items-center justify-center gap-2"
                            >
                              <Package className="w-4 h-4" />
                              Подарок приехал в ПВЗ
                            </button>
                          </div>
                        ) : rec.giftStatus === 'arrived_pvz' ? (
                          <div className="p-3.5 bg-[#FAF6F0] border border-stone-200 rounded-xl text-xs text-[#5C534D] space-y-1">
                            <div className="font-bold text-[#221D1A]">
                              Подарок в ПВЗ ({formatMarketplace(rec.orderMarketplace)} ·{' '}
                              {rec.orderPvzAddress})
                            </div>
                            <p>
                              Мы уже спросили у получателя, в какой день он пойдёт в ПВЗ. Отправка
                              кода откроется, как только он выберет день.
                            </p>
                          </div>
                        ) : rec.giftStatus === 'pickup_day_chosen' ? (
                          <div className="space-y-3">
                            <div className="p-3 bg-[#FAF6F0] border border-stone-200 rounded-xl text-xs text-[#5C534D]">
                              Получатель выбрал день:{' '}
                              <strong className="text-[#221D1A]">
                                {rec.pickupDayLabel || rec.pickupTargetDate}
                              </strong>{' '}
                              ({formatMarketplace(rec.orderMarketplace)} · {rec.orderPvzAddress}).
                            </div>

                            {!isSendCodeDayReached ? (
                              <div className="p-3.5 bg-stone-50 border border-stone-200 rounded-xl flex items-start gap-2.5 text-xs text-[#6B625B]">
                                <Lock className="w-4 h-4 text-stone-400 shrink-0 mt-0.5" />
                                <span>
                                  Кнопка отправки кода пока закрыта: код WB/Ozon действует один день,
                                  поэтому он понадобится только в выбранный день (
                                  <strong>{rec.pickupDayLabel}</strong>). Утром этого дня мы пришлём
                                  вам напоминание и откроем форму здесь!
                                </span>
                              </div>
                            ) : (
                              <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-3">
                                <div className="text-xs font-bold text-[#221D1A]">
                                  Выбранный день наступил! Отправьте свежий код выдачи (цифры и/или
                                  скриншот QR-кода):
                                </div>

                                <input
                                  type="text"
                                  value={codeInput}
                                  onChange={(e) => setCodeInput(e.target.value)}
                                  placeholder="Цифры кода выдачи (например, 48192)"
                                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-stone-300 rounded-xl"
                                />

                                <div className="flex flex-wrap items-center gap-3">
                                  <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#221D1A] bg-white border border-stone-300 rounded-xl cursor-pointer hover:bg-stone-50">
                                    <ImagePlus className="w-4 h-4 text-[#D93B4E]" />
                                    <span>
                                      {qrPreview ? 'Скриншот QR прикреплён' : 'Прикрепить фото QR'}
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
                            )}
                          </div>
                        ) : rec.giftStatus === 'code_sent' ? (
                          <div className="space-y-3">
                            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-950">
                              Код передан получателю ({rec.pickupCodeText || 'QR-код'},{' '}
                              {formatMarketplace(rec.orderMarketplace)} · {rec.orderPvzAddress}).
                              Если сосед забудет нажать «Забрал», а вы в приложении видите «Получено»
                              — отметьте сами кнопкой ниже:
                            </div>

                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() =>
                                  callGiftApi(
                                    '/api/public/gift/picked-up',
                                    { role: 'santa' },
                                    'Отметили подарок как вручённый! С наступающим Новым годом!',
                                  )
                                }
                                className="px-4 py-2.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl"
                              >
                                Заказ уже забрали (в WB/Ozon)
                              </button>
                              <button
                                type="button"
                                onClick={() => setShowResendForm(!showResendForm)}
                                className="px-4 py-2.5 text-xs font-semibold text-[#221D1A] bg-[#FAF6F0] border border-stone-300 rounded-xl"
                              >
                                {showResendForm ? 'Скрыть форму' : 'Отправить новый код'}
                              </button>
                            </div>

                            {showResendForm && (
                              <div className="p-3 bg-[#FAF6F0] border border-stone-200 rounded-xl space-y-2.5">
                                <input
                                  type="text"
                                  value={codeInput}
                                  onChange={(e) => setCodeInput(e.target.value)}
                                  placeholder="Новый код выдачи..."
                                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-stone-300 rounded-xl"
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-stone-300 rounded-lg cursor-pointer">
                                    <ImagePlus className="w-3.5 h-3.5 text-[#D93B4E]" />
                                    <span>{qrPreview ? 'Фото QR выбрано' : 'Фото QR'}</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      onChange={handleQrFileSelect}
                                      className="hidden"
                                    />
                                  </label>
                                  <button
                                    type="button"
                                    disabled={actionBusy || (!codeInput.trim() && !qrPreview)}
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
                          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-900">
                            Подарок вручён получателю! Спасибо, что порадовали соседа.
                          </div>
                        )}
                      </div>
                    )}

                    {/* STEP 4: Incoming Gift (Recipient Side — Locked until Step 1 & Step 2 complete) */}
                    {!cabinet.participant.isReserveSanta && (
                      <div
                        className={`p-4 sm:p-5 rounded-2xl border space-y-3 ${
                          !isAnyMessengerLinked || !isPaired
                            ? 'bg-stone-50 border-stone-200 opacity-60'
                            : 'bg-[#FAF6F0] border-stone-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-bold text-[#221D1A]">
                            {!isAnyMessengerLinked || !isPaired ? (
                              <Lock className="w-4 h-4 text-stone-400 shrink-0" />
                            ) : (
                              <Gift className="w-4 h-4 text-[#D93B4E] shrink-0" />
                            )}
                            <span>Шаг 4. Ваш подарок от Тайного Санты</span>
                          </div>
                          <span className="text-xs text-[#6B625B]">
                            {!isAnyMessengerLinked
                              ? 'Сначала Шаг 1'
                              : !isPaired
                                ? 'Ждём 11 декабря'
                                : cabinet.participant.giftStatus === 'picked_up'
                                  ? 'Получен'
                                  : 'Ждём'}
                          </span>
                        </div>

                        {!isAnyMessengerLinked || !isPaired ? (
                          <p className="text-xs text-[#6B625B]">
                            Здесь появится статус вашего подарка и код получения WB/Ozon после Шага
                            1 и жеребьёвки 11 декабря.
                          </p>
                        ) : cabinet.participant.giftStatus === 'pending' ? (
                          <p className="text-xs text-[#5C534D]">
                            Ваш Тайный Санта уже получил анкету и выбирает подарок! Кнопки выбора
                            дня откроются здесь, когда заказ приедет в ПВЗ.
                          </p>
                        ) : cabinet.participant.giftStatus === 'ordered' ? (
                          <p className="text-xs text-[#5C534D]">
                            Тайный Санта уже оформил заказ на{' '}
                            <strong>{formatMarketplace(cabinet.participant.orderMarketplace)}</strong>
                            ! Ждём прибытия в ПВЗ — сразу позовём выбрать удобный день.
                          </p>
                        ) : cabinet.participant.giftStatus === 'arrived_pvz' ? (
                          <div className="space-y-3">
                            <p className="text-xs text-[#221D1A] font-medium">
                              Подарок приехал в ПВЗ{' '}
                              <strong>
                                {formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                {cabinet.participant.orderPvzAddress}
                              </strong>
                              ! Выберите, в какой день вы пойдёте за ним:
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
                                  className="py-2.5 px-3 text-xs font-bold text-[#221D1A] bg-white hover:bg-[#D93B4E] hover:text-white border border-stone-300 rounded-xl transition-colors"
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : cabinet.participant.giftStatus === 'pickup_day_chosen' ? (
                          <div className="p-3.5 bg-white border border-stone-200 rounded-xl text-xs text-[#5C534D] space-y-1">
                            <div>
                              Вы выбрали день получения:{' '}
                              <strong className="text-[#221D1A]">
                                {cabinet.participant.pickupDayLabel}
                              </strong>{' '}
                              ({formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                              {cabinet.participant.orderPvzAddress}).
                            </div>
                            <p>Утром этого дня Санта пришлёт сюда и в бот свежий код выдачи!</p>
                          </div>
                        ) : cabinet.participant.giftStatus === 'code_sent' ? (
                          <div className="space-y-3">
                            <div className="p-4 bg-white border border-emerald-300 rounded-xl space-y-3">
                              <div className="text-xs font-bold text-emerald-900">
                                Пора за подарком! ПВЗ:{' '}
                                {formatMarketplace(cabinet.participant.orderMarketplace)} ·{' '}
                                {cabinet.participant.orderPvzAddress}
                              </div>

                              {cabinet.participant.pickupCodeText && (
                                <div className="flex items-center justify-between gap-2 p-3 bg-[#FAF6F0] rounded-xl">
                                  <span className="text-2xl font-mono font-extrabold text-[#221D1A] tabular-nums">
                                    {cabinet.participant.pickupCodeText}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      copyValue(cabinet.participant.pickupCodeText || '', 'reccode')
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-[#221D1A] bg-white border border-stone-200 rounded-lg"
                                  >
                                    {copiedKey === 'reccode' ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                    {copiedKey === 'reccode' ? 'Скопировано' : 'Копировать'}
                                  </button>
                                </div>
                              )}

                              {cabinet.participant.pickupQrImage && (
                                <div className="space-y-1">
                                  <div className="text-[11px] text-[#6B625B]">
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
                                className="px-4 py-2.5 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl"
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
                                className="px-4 py-2.5 text-xs font-semibold text-[#221D1A] bg-white border border-stone-300 hover:bg-stone-50 rounded-xl"
                              >
                                Код не подошёл / нужен новый
                              </button>
                            </div>
                          </div>
                        ) : cabinet.participant.giftStatus === 'picked_up' ? (
                          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-900">
                            Вы уже получили свой подарок! С наступающим Новым годом!
                          </div>
                        ) : (
                          <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900">
                            Обращение передано организатору @mondarink — скоро подключим запасного
                            Санту!
                          </div>
                        )}
                      </div>
                    )}

                    {/* Web Fallback Client Inbox */}
                    <div className="border border-stone-200 rounded-2xl p-4 space-y-2.5 bg-[#FAF6F0]/40">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#221D1A]">
                          <Mail className="w-4 h-4 text-[#D93B4E]" />
                          Сообщения от Санты (дублируются сюда)
                        </div>
                        <span className="text-[11px] text-[#6B625B]">
                          История уведомлений
                        </span>
                      </div>

                      {cabinet.notifications.length === 0 ? (
                        <div className="p-3 bg-white border border-stone-200/80 rounded-xl text-xs text-[#6B625B]">
                          Пока сообщений нет. Когда пройдёт жеребьёвка 11 декабря или обновится
                          статус заказа, все письма появятся и в мессенджере, и здесь.
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {cabinet.notifications.map((n) => (
                            <div
                              key={n.id}
                              className="p-3 bg-white border border-stone-200/80 rounded-xl space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-[#221D1A]">{n.title}</span>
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
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Issue Button */}
                    {!cabinet.participant.isReserveSanta && (
                      <form
                        onSubmit={handleReportIssue}
                        className="border border-stone-200 rounded-2xl p-4 space-y-2.5"
                      >
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#221D1A]">
                          <AlertCircle className="w-4 h-4 text-[#D93B4E]" />
                          Если нужна помощь или подарок не пришёл вовремя
                        </div>
                        {issueDone ? (
                          <div className="text-xs font-semibold text-emerald-700">
                            Передали организатору — скоро подхватит запасной Санта!
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={issueNote}
                              onChange={(e) => setIssueNote(e.target.value)}
                              placeholder="Напишите пару слов (необязательно)..."
                              className="flex-1 px-3 py-2 text-xs bg-[#FAF6F0]/70 border border-stone-300 rounded-xl"
                            />
                            <button
                              type="submit"
                              disabled={issueBusy}
                              className="px-4 py-2 text-xs font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-xl whitespace-nowrap"
                            >
                              Нужна помощь / не получил
                            </button>
                          </div>
                        )}
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Warm Gift Ideas, Marketplace Rules & FAQ */}
        <section id="ideas" className="max-w-5xl mx-auto px-4 sm:px-6 py-4 space-y-6">
          <div className="bg-white border border-stone-200/80 rounded-3xl p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-bold text-[#221D1A]">Что заказать в подарок (до 500 ₽)</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                Вкусный чай или кофе, какао, тёплые носки, аромасвеча, специи для глинтвейна, мёд,
                сладости, интересная кружка или настольная игра — всё, что легко найти на WB или Ozon
                с доставкой за 1–4 дня.
              </p>
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#221D1A]">4 главных правила заказа на WB / Ozon</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                1. Только ПВЗ 3в, 5а, 5б или 3и, где нет ваших личных покупок. 2. Только быстрая
                доставка по РФ до 27 декабря (не из-за границы!). 3. Код отправляем в выбранный
                соседом день. 4. Без алкоголя и скоропортящихся продуктов.
              </p>
            </div>
          </div>

          <div className="max-w-3xl mx-auto space-y-2.5 pb-8">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="bg-white border border-stone-200/80 rounded-2xl overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-5 py-3.5 flex items-center justify-between gap-4 text-left font-bold text-sm text-[#221D1A] hover:bg-stone-50/70 transition-colors"
                  >
                    <span>{item.q}</span>
                    <Plus
                      className={`w-4 h-4 shrink-0 text-[#6B625B] transition-transform duration-200 ${
                        isOpen ? 'rotate-45 text-[#D93B4E]' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-xs sm:text-sm text-[#6B625B] leading-relaxed border-t border-stone-100 pt-3">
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
            <span className="font-bold text-[#221D1A]">Тайный Санта · микрорайон Светлый</span>
            <span aria-hidden="true">·</span>
            <span>Организатор @mondarink · WB и Ozon</span>
          </div>
          <button
            type="button"
            onClick={onGoToAdmin}
            className="inline-flex items-center gap-1.5 font-semibold text-[#6B625B] hover:text-[#221D1A]"
          >
            <Lock className="w-3.5 h-3.5" />
            Вход для организатора
          </button>
        </div>
      </footer>
    </div>
  );
}
