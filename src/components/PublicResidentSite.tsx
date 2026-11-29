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
  KeyRound,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react';
import type { MessengerChannel, NeighborLookupResponse, PublicStatsResponse } from '../types';
import { getHouseName, getMaxEntrances, YARD_HOUSES } from '../lib/houses';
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
    q: 'Как заказать подарок на WB или Ozon и не перепутать его со своими личными вещами?',
    a: '1. Заказывайте строго на один из разрешенных пунктов выдачи в нашем микрорайоне, где у вас нет личных заказов: Подзолкова 3в, Подзолкова 5б, Подзолкова 5а или Подзолкова 3и (чтобы не забрать его вместе со своими вещами). 2. Выбирайте товары со сроком доставки 1–3 дня (склад в РФ), чтобы они гарантированно успели приехать до 27 декабря. Товары из-за рубежа с доставкой по месяцу заказывать нельзя!',
  },
  {
    q: 'Какой порядок участия по шагам?',
    a: '1. Записываетесь на сайте и подключаете бота до 10 декабря. 2. 11 декабря получаете имя соседа и его пожелания. 3. Покупаете подарок и заказываете на соседний ПВЗ (3в, 5а или 3и). 4. 25–27 декабря бот подскажет, когда и как передать или забрать подарок.',
  },
  {
    q: 'А вдруг мой Санта забудет про подарок?',
    a: 'Никто не останется с пустыми руками: у нас есть добрые резервные Санты из числа соседей. Просто нажмите в боте или на сайте «Не получил подарок», и мы всё решим.',
  },
];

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

  return (
    <div className="min-h-screen bg-[#FAF6F0] text-[#221D1A] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FAF6F0]/90 backdrop-blur-md border-b border-stone-200/70">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <a
            href="/"
            className="inline-flex items-center gap-2 text-lg font-extrabold tracking-tight text-[#221D1A] whitespace-nowrap shrink-0"
          >
            <Gift className="w-5 h-5 text-[#D93B4E]" />
            <span>Тайный Санта</span>
          </a>

          <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-[#6B625B]">
            <a href="#how" className="hover:text-[#221D1A] transition-colors whitespace-nowrap">
              Как играем
            </a>
            <button
              onClick={() => openTab('register')}
              className="hover:text-[#221D1A] transition-colors whitespace-nowrap"
            >
              Записаться
            </button>
            <button
              onClick={() => openTab('cabinet')}
              className="hover:text-[#221D1A] transition-colors whitespace-nowrap"
            >
              Мой код
            </button>
            <a href="#ideas" className="hover:text-[#221D1A] transition-colors whitespace-nowrap">
              Что дарить
            </a>
          </nav>

          <button
            onClick={() => openTab('register')}
            className="px-4 py-2 text-xs font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-xl transition-colors shadow-[0_8px_20px_-6px_rgba(217,59,78,0.5)] whitespace-nowrap shrink-0"
          >
            Я участвую!
          </button>
        </div>
      </header>

      <main className="flex-1">
        {/* Cozy Neighbor Hero */}
        <section className="max-w-5xl mx-auto px-4 sm:px-6 pt-8 pb-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-5">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-[#D93B4E]/10 border border-[#D93B4E]/20 rounded-full text-xs font-bold text-[#D93B4E]">
                <Clock className="w-3.5 h-3.5 animate-pulse" />
                <span>
                  До жеребьёвки 11 декабря осталось:{' '}
                  <strong className="font-mono text-sm">
                    {Math.max(
                      0,
                      Math.ceil(
                        (new Date('2026-12-11T00:00:00').getTime() - Date.now()) /
                          (1000 * 60 * 60 * 24),
                      ),
                    )}{' '}
                    дн.
                  </strong>
                </span>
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
                Дарим друг другу маленькие тёплые подарки до{' '}
                <strong className="text-[#221D1A]">500 ₽</strong> среди соседей микрорайона
                Светлого. Заносим и забираем по-соседски — в нашем{' '}
                <strong className="text-[#CB11AB]">ПВЗ Wildberries</strong>.
              </p>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[#5C534D]">
                <span>
                  <strong className="text-[#221D1A] tabular-nums">
                    {stats.totalMainParticipants}
                  </strong>{' '}
                  соседей уже с нами
                </span>
                <span>·</span>
                <span>
                  Жеребьёвка <strong className="text-[#221D1A]">11 декабря</strong>
                </span>
                <span>·</span>
                <span>
                  Забираем <strong className="text-[#D93B4E]">25–27 декабря</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  onClick={() => openTab('register')}
                  className="px-6 py-3.5 text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] rounded-2xl transition-colors shadow-[0_14px_30px_-8px_rgba(217,59,78,0.5)] whitespace-nowrap"
                >
                  Записаться за 1 минуту
                </button>
                <button
                  onClick={() => openTab('cabinet')}
                  className="px-5 py-3.5 text-sm font-semibold text-[#221D1A] bg-white hover:bg-stone-50 border border-stone-200 rounded-2xl transition-colors whitespace-nowrap"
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
                      alt="Упакованный подарок с мандарином"
                      referrerPolicy="no-referrer"
                      onError={() => setImageFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center bg-gradient-to-br from-orange-50 to-amber-50">
                      <Gift className="w-10 h-10 text-[#D93B4E] mb-3" />
                      <div className="text-base font-bold text-[#221D1A]">
                        Подарок до 500 ₽ с тёплой открыткой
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
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              {
                date: 'До 10 дек',
                title: '1. Запишитесь здесь',
                text: 'Укажите имя, что любите, и нажмите кнопку бота.',
              },
              {
                date: '11 дек',
                title: '2. Узнайте кому дарить',
                text: 'Бот пришлёт пожелания соседа и код для бирки.',
              },
              {
                date: '20–24 дек',
                title: '3. Занесите в ПВЗ ВБ',
                text: 'Оставьте подписанный пакет у соседа на стойке.',
              },
              {
                date: '25–27 дек',
                title: '4. Заберите сюрприз',
                text: 'Бот позовёт в ПВЗ и напомнит ваш код получения.',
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

        {/* Single Centered Card: Join or Open Cabinet */}
        <section id="participate" className="max-w-3xl mx-auto px-4 sm:px-6 py-6 scroll-mt-20">
          <div className="bg-white border border-stone-200/80 rounded-3xl p-5 sm:p-8 shadow-[0_20px_50px_-15px_rgba(60,40,20,0.08)]">
            {/* Friendly Mode Switch */}
            <div className="grid grid-cols-2 gap-2 p-1.5 bg-[#FAF6F0] rounded-2xl mb-6">
              <button
                type="button"
                onClick={() => setActiveMode('register')}
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors ${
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
                className={`py-2.5 px-3 text-xs sm:text-sm font-bold rounded-xl transition-colors ${
                  activeMode === 'cabinet'
                    ? 'bg-white text-[#221D1A] shadow-xs'
                    : 'text-[#6B625B] hover:text-[#221D1A]'
                }`}
              >
                Я уже в игре (мой код)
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
                          Отлично, {regSuccess.nick}! Вы в списке Санты
                        </div>

                        <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl px-3.5 py-2.5">
                          <div className="text-xs sm:text-sm text-[#5C534D]">
                            Ваш PIN-код (запомните, пригодится для входа):{' '}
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
                          <strong>Важно:</strong> запишите эти 4 цифры или сделайте скриншот! Если не
                          подключить Telegram или MAX, восстановить забытый PIN самостоятельно нельзя
                          — придётся писать организатору @mondarink.
                        </div>

                        <div className="p-3.5 bg-white border border-emerald-200 rounded-xl space-y-2.5">
                          <div className="text-xs sm:text-sm font-bold text-[#221D1A]">
                            Последний штрих — откройте бота и нажмите «Запустить», чтобы 11 декабря
                            пришло сообщение:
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
                              className="px-3.5 py-2.5 text-xs font-semibold text-[#221D1A] bg-[#FAF6F0] hover:bg-stone-200/70 rounded-xl"
                            >
                              Открыть мой кабинет
                            </button>
                          </div>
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
                        Куда прислать соседа и код подарка?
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
                          Обещаю подготовить подарок примерно на 500 ₽ и помню, что после Нового
                          года все заявки удалят
                        </span>
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={regBusy}
                      className="w-full py-3.5 text-sm font-bold text-white bg-[#D93B4E] hover:bg-[#C22E40] disabled:opacity-50 rounded-2xl transition-colors shadow-[0_12px_28px_-8px_rgba(217,59,78,0.5)]"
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
                        <span className="font-mono font-bold text-[#221D1A]">
                          {cabinet.participant.pinCode}
                        </span>
                      </div>
                    </div>
                    <button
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
                      Введите имя (или @ник) из заявки и 4 цифры PIN-кода, чтобы посмотреть соседа,
                      код выдачи или подключить бота.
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
                      {lookupBusy ? 'Открываем...' : 'Войти'}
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
                        сверху и нажмите кнопку). Если бот не был подключён, восстановить PIN
                        самостоятельно нельзя — напишите организатору @mondarink.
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
                    {/* Messenger connection block */}
                    <div
                      className={`p-4 rounded-2xl border space-y-3 ${
                        isAnyMessengerLinked
                          ? 'bg-emerald-50/70 border-emerald-200'
                          : 'bg-amber-50/80 border-amber-200'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs flex items-center gap-1.5">
                          <Bell className="w-4 h-4 text-[#D93B4E]" />
                          {cabinet.participant.telegramConnected ? (
                            <span className="text-emerald-800 font-semibold">
                              Telegram подключён — все новости придут туда
                            </span>
                          ) : cabinet.participant.maxConnected ? (
                            <span className="text-emerald-800 font-semibold">
                              MAX подключён — все новости придут туда
                            </span>
                          ) : (
                            <span className="text-amber-900 font-semibold">
                              Бот пока не подключён — нажмите кнопку ниже
                            </span>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            performLookup(cabinet.participant.nick, cabinet.participant.pinCode)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#221D1A] bg-white border border-stone-200 rounded-lg hover:bg-stone-50"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Обновить
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {cabinet.settings.telegramBotUsername ? (
                          <a
                            href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#221D1A] hover:bg-black rounded-xl"
                          >
                            <Send className="w-3.5 h-3.5" />
                            {cabinet.participant.telegramConnected
                              ? 'Открыть Telegram'
                              : 'Подключить Telegram'}
                          </a>
                        ) : (
                          <span className="px-3 py-1.5 text-xs bg-white/80 border border-stone-200 rounded-xl text-[#6B625B]">
                            Telegram-бот скоро подключится
                          </span>
                        )}

                        {cabinet.settings.maxBotUsername ? (
                          <a
                            href={`https://max.ru/${cabinet.settings.maxBotUsername}?start=${cabinet.participant.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5B5CE6] hover:bg-[#4B4CD6] rounded-xl"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            {cabinet.participant.maxConnected ? 'Открыть MAX' : 'Подключить MAX'}
                          </a>
                        ) : cabinet.participant.preferredMessenger === 'max' ? (
                          <span className="px-3 py-1.5 text-xs bg-white/80 border border-stone-200 rounded-xl text-[#6B625B]">
                            MAX-бот скоро подключится
                          </span>
                        ) : null}
                      </div>

                      {cabinet.participant.telegramConnected && cabinet.participant.maxConnected && (
                        <div className="flex items-center gap-2 text-[11px] text-[#6B625B]">
                          <span>Куда слать уведомления:</span>
                          <button
                            type="button"
                            onClick={() => handleSwitchMessenger('telegram')}
                            className={`px-2 py-0.5 rounded font-semibold ${
                              cabinet.participant.preferredMessenger === 'telegram'
                                ? 'bg-[#221D1A] text-white'
                                : 'bg-white text-[#6B625B]'
                            }`}
                          >
                            Telegram
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSwitchMessenger('max')}
                            className={`px-2 py-0.5 rounded font-semibold ${
                              cabinet.participant.preferredMessenger === 'max'
                                ? 'bg-[#5B5CE6] text-white'
                                : 'bg-white text-[#6B625B]'
                            }`}
                          >
                            MAX
                          </button>
                        </div>
                      )}
                    </div>

                    {cabinet.participant.isReserveSanta ? (
                      <div className="p-4 border border-stone-200 rounded-2xl text-sm text-[#5C534D]">
                        Вы записаны как <strong className="text-[#221D1A]">запасной Санта</strong>.
                        Если 25–27 декабря кто-то останется без подарка, вам напишет организатор и
                        сообщение появится здесь и в боте.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                        {/* Box 1: Your OWN pickup code */}
                        <div className="p-4 border border-stone-200 bg-[#FAF6F0] rounded-2xl flex flex-col justify-between space-y-3">
                          <div>
                            <div className="text-xs font-bold text-[#221D1A]">
                              1. Ваш личный код (чтобы ЗАБРАТЬ подарок)
                            </div>
                            <p className="text-[11px] text-[#6B625B] mt-0.5">
                              Его нужно назвать в ПВЗ ВБ 25–27 декабря, чтобы вам выдали подарок.
                            </p>
                          </div>

                          {cabinet.participant.pickupCode ? (
                            <div className="p-3 bg-white border border-stone-200 rounded-xl flex items-center justify-between gap-2">
                              <span className="text-2xl font-mono font-extrabold text-[#221D1A] tabular-nums">
                                {cabinet.participant.pickupCode}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  copyValue(cabinet.participant.pickupCode || '', 'mycode')
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#221D1A] bg-[#FAF6F0] hover:bg-stone-200/70 rounded-lg"
                              >
                                {copiedKey === 'mycode' ? (
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                                {copiedKey === 'mycode' ? 'Скопировано' : 'Копировать'}
                              </button>
                            </div>
                          ) : (
                            <div className="p-3 bg-white/80 border-2 border-dashed border-stone-300 rounded-xl text-center">
                              <div className="text-xl font-mono font-bold text-stone-400 tracking-wider tabular-nums">
                                SNT-____
                              </div>
                              <div className="text-[11px] text-[#6B625B] mt-1">
                                Пока пусто — код появится здесь <strong>11 декабря</strong> после
                                жеребьёвки
                              </div>
                            </div>
                          )}

                          <div className="text-[11px] text-[#6B625B] flex items-start gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-[#CB11AB] shrink-0 mt-0.5" />
                            <span>
                              {cabinet.settings.pickupLocation} ({cabinet.settings.pickupHours})
                            </span>
                          </div>
                        </div>

                        {/* Box 2: Who you gift to + code for the gift box */}
                        <div className="p-4 border border-[#D93B4E]/25 bg-[#D93B4E]/5 rounded-2xl flex flex-col justify-between space-y-3">
                          <div>
                            <div className="text-xs font-bold text-[#D93B4E]">
                              2. Кому вы ДАРИТЕ и код на коробку
                            </div>
                            <p className="text-[11px] text-[#6B625B] mt-0.5">
                              Имя и этот код нужно написать на пакете и принести в ПВЗ ВБ 20–24 дек.
                            </p>
                          </div>

                          {cabinet.recipient ? (
                            <div className="space-y-2">
                              <div className="p-3 bg-white border border-[#D93B4E]/20 rounded-xl space-y-1">
                                <div className="text-base font-bold text-[#221D1A]">
                                  {cabinet.recipient.nick}
                                </div>
                                <div className="text-xs text-[#6B625B]">
                                  {getHouseName(cabinet.recipient.building)} · Подъезд{' '}
                                  {cabinet.recipient.entrance}
                                </div>
                                <div className="text-xs text-[#221D1A] pt-1">
                                  <strong>Любит:</strong> {cabinet.recipient.interests}
                                </div>
                                <div className="text-xs text-[#221D1A]">
                                  <strong>Пожелания:</strong> {cabinet.recipient.wishes}
                                </div>
                              </div>

                              <div className="p-2.5 bg-white border border-[#D93B4E]/30 rounded-xl text-xs text-[#221D1A]">
                                <div className="text-[11px] text-[#6B625B]">
                                  Напишите крупно на коробке/пакете:
                                </div>
                                <div className="font-mono font-bold text-sm mt-0.5">
                                  {cabinet.recipient.nick} · {cabinet.recipient.pickupCode}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="p-3 bg-white/80 border-2 border-dashed border-[#D93B4E]/30 rounded-xl text-center space-y-1">
                              <div className="text-xs font-bold text-stone-500">
                                Имя соседа: ждём 11 декабря
                              </div>
                              <div className="text-xl font-mono font-bold text-stone-400 tracking-wider tabular-nums">
                                SNT-____
                              </div>
                              <div className="text-[11px] text-[#6B625B]">
                                Сразу после жеребьёвки сюда придёт анкета соседа, что он любит и код
                                для коробки
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Web Fallback Client Inbox */}
                    <div className="border border-stone-200 rounded-2xl p-4 space-y-2.5 bg-[#FAF6F0]/40">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-[#221D1A]">
                          <Mail className="w-4 h-4 text-[#D93B4E]" />
                          Сообщения от Санты (дублируются прямо сюда)
                        </div>
                        <span className="text-[11px] text-[#6B625B]">
                          Если в ТГ/MAX не дошло — всё тут
                        </span>
                      </div>

                      {cabinet.notifications.length === 0 ? (
                        <div className="p-3 bg-white border border-stone-200/80 rounded-xl text-xs text-[#6B625B]">
                          Пока сообщений нет. Когда пройдёт жеребьёвка 11 декабря или откроется
                          выдача подарков 25 декабря, уведомление придёт и в мессенджер, и в это
                          окошко.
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
                          Если 25–27 декабря подарок не найдётся в ПВЗ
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
                              Не получил подарок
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

        {/* Warm Gift Ideas & FAQ */}
        <section id="ideas" className="max-w-5xl mx-auto px-4 sm:px-6 py-4 space-y-6">
          <div className="bg-white border border-stone-200/80 rounded-3xl p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <h3 className="text-sm font-bold text-[#221D1A]">Что положить в подарок (до 500 ₽)</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                Вкусный чай или кофе, какао, тёплые носки, аромасвеча, специи для глинтвейна, мёд,
                сладости, книга или что-то сделанное своими руками с маленькой открыткой.
              </p>
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#221D1A]">О чём лучше помнить</h3>
              <p className="mt-1.5 text-xs sm:text-sm text-[#6B625B] leading-relaxed">
                Пожалуйста, без алкоголя, скоропортящихся продуктов и хрупкого стекла без надёжной
                коробки. На бирке пишем только имя получателя и код, своё имя оставляем в тайне.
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
            <span>·</span>
            <span>Организатор @mondarink · ПВЗ ВБ</span>
          </div>
          <button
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
