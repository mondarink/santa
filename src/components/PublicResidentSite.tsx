import { useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Gift,
  KeyRound,
  Lock,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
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
    q: 'Почему не нужно указывать номер квартиры, ФИО и телефон?',
    a: 'Чтобы сохранить анонимность и безопасность. Для участия в нашем дворе (ул. Подзолкова 3а, 3б, 3в, 5, 5а, 5б, 5в) достаточно ника, дома и подъезда. После 27 декабря вся база анкет удаляется.',
  },
  {
    q: 'Зачем обязательно привязывать Telegram или MAX после анкеты?',
    a: 'Все личные уведомления приходят только в Telegram или MAX: 11 декабря туда придёт ваш получатель и его пожелания, 20–24 декабря — напоминание о сдаче, а 25 декабря — общий сигнал с вашим кодом, что подарки уже в ПВЗ ВБ.',
  },
  {
    q: 'Как сдать подарок в ПВЗ ВБ, чтобы его не перепутали с заказами Wildberries?',
    a: 'Напишите крупно на коробке или пакете: «Тайный Санта», @ник_получателя и его код (например SNT-4821). Передайте пакет сотруднику нашего ПВЗ ВБ со словами «Это для Тайного Санты». Свой ник писать не нужно.',
  },
  {
    q: 'Что дарить на 500 ₽, а что точно приносить нельзя?',
    a: 'Подойдут листовой чай, дрип-кофе, тёплые носки, свеча, набор специй для глинтвейна, книга, компактная настолка или хендмейд с открыткой. Запрещены: алкоголь, скоропортящиеся продукты и опасные/хрупкие предметы без надёжной коробки.',
  },
  {
    q: 'Что делать, если я не получил(а) подарок 25–27 декабря?',
    a: 'Откройте «Мой подарок» ниже и нажмите кнопку «Не получил подарок». Организатор @mondarink сразу подключит резервных Сант нашего двора — без подарка никто не останется.',
  },
];

export function PublicResidentSite({
  stats,
  onRefreshStats,
  onGoToAdmin,
}: PublicResidentSiteProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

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

  const performLookup = async (targetNick: string, targetPin: string) => {
    setLookupError(null);
    setLookupBusy(true);
    try {
      const res = await fetch('/api/public/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nick: targetNick, pinCode: targetPin }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось войти в кабинет.');
      }
      setCabinet(data as NeighborLookupResponse);
      setLoginNick(targetNick);
      setLoginPin(targetPin);
      setIssueDone(false);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Ошибка входа.');
    } finally {
      setLookupBusy(false);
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
        throw new Error(data.error || 'Не удалось отправить анкету.');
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
    <div className="min-h-screen bg-[#F2F1EC] text-[#1C1917] flex flex-col">
      {/* Top Bar Contract: 3 zones matching cuddle.su warmth */}
      <header className="sticky top-0 z-30 bg-[#F2F1EC]/90 backdrop-blur-md border-b border-black/5">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="/"
            className="text-lg font-extrabold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
          >
            Тайный Санта
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E]">
            <a href="#steps" className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0">
              Как это работает
            </a>
            <a href="#rules" className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0">
              Что дарить
            </a>
            <a href="#cabinet" className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0">
              Мой подарок
            </a>
            <button
              onClick={onGoToAdmin}
              className="hover:text-[#1C1917] transition-colors whitespace-nowrap shrink-0"
            >
              Админка
            </button>
          </nav>

          <a
            href="#register"
            className="px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-xl transition-colors shadow-[0_8px_20px_-6px_rgba(229,75,94,0.55)] whitespace-nowrap shrink-0"
          >
            Участвовать
          </a>
        </div>
      </header>

      <main className="flex-1">
        {/* Hero Split in cuddle.su editorial card style */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 pb-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            {/* Left Hero Column */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-6">
              <div>
                <h1
                  className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#1C1917] leading-[1.08]"
                  style={{ textWrap: 'balance' }}
                >
                  Тайный Санта,
                  <br />
                  <span className="text-[#E54B5E]">который объединяет двор</span>
                </h1>
              </div>

              <div className="bg-white/95 rounded-3xl overflow-hidden border border-black/5 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.08)] flex-1 flex flex-col">
                <div className="relative flex-1 min-h-[240px] bg-stone-100">
                  {!imageFailed ? (
                    <img
                      src={giftPackageImg}
                      alt="Новогодний подарок Тайного Санты в крафтовой бумаге с биркой"
                      referrerPolicy="no-referrer"
                      onError={() => setImageFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
                      <Gift className="w-10 h-10 text-[#E54B5E] mb-3" />
                      <div className="text-base font-bold text-[#1C1917]">
                        Подарок до 500 ₽ + бирка с кодом
                      </div>
                    </div>
                  )}
                </div>
                <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E]">
                  <span className="font-semibold text-[#1C1917]">
                    Подзолкова 3а–5в · без квартир и телефонов
                  </span>
                  <span className="font-mono tabular-nums">Бюджет {stats.budget}</span>
                </div>
              </div>
            </div>

            {/* Right Hero Column — stacked cuddle.su cards */}
            <div className="lg:col-span-6 flex flex-col justify-between gap-4">
              <div className="bg-white/95 backdrop-blur-md rounded-3xl p-6 border border-black/5 shadow-[0_12px_35px_-12px_rgba(0,0,0,0.06)]">
                <h2 className="text-lg font-bold text-[#1C1917] leading-snug">
                  Сделайте новогодний <span className="text-[#E54B5E]">сюрприз</span> соседу
                </h2>
                <p className="mt-1.5 text-sm text-[#57534E] leading-relaxed">
                  Заполните анкету за 1 минуту и привяжите уведомления в{' '}
                  <strong className="text-[#1C1917]">Telegram</strong> или{' '}
                  <strong className="text-[#1C1917]">MAX</strong> — всё остальное сделает система.
                </p>
              </div>

              <div className="bg-white/95 backdrop-blur-md rounded-3xl p-6 border border-black/5 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.08)] space-y-2.5">
                <p className="text-sm text-[#57534E] leading-relaxed">
                  <strong className="text-[#E54B5E] font-bold">11 декабря</strong> случайным
                  образом выберем вам соседа из наших домов на ул. Подзолкова и пришлём в
                  Telegram/MAX его пожелания. Вы приносите подписанный подарок в наш{' '}
                  <strong className="text-[#CB11AB] font-extrabold">ПВЗ ВБ</strong> во дворе.
                </p>
                <p className="text-xs text-[#57534E] leading-relaxed">
                  <strong className="text-[#1C1917]">Уведомления только в мессенджер:</strong>{' '}
                  когда наступит день выдачи, всем придёт сообщение в Telegram или MAX с вашим
                  личным кодом <span className="font-mono">SNT-XXXX</span>.
                </p>
              </div>

              <div className="bg-white/95 backdrop-blur-md rounded-3xl p-6 border border-black/5 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.08)]">
                <div className="text-xs font-bold text-[#57534E] mb-3">Как передадим подарки</div>
                <ul className="space-y-2 text-sm text-[#57534E]">
                  <li>
                    <strong className="text-[#CB11AB] font-extrabold">ПВЗ ВБ во дворе</strong> —
                    приём коробок 20–24 декабря, общая выдача по кодам 25–27 декабря.
                  </li>
                  <li>
                    <strong className="text-[#1C1917]">Подпись на бирке</strong> — только{' '}
                    <span className="font-mono text-xs bg-[#F2F1EC] px-1.5 py-0.5 rounded">
                      @ник · SNT-XXXX
                    </span>
                    , без вашего имени.
                  </li>
                  <li>
                    <strong className="text-[#1C1917]">Резервные Санты</strong> — подстрахуют, если
                    чей-то подарок не дойдёт.
                  </li>
                </ul>
                <div className="mt-4 pt-3 border-t border-black/5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E]">
                  <span>Бюджет подарка — до 500 ₽</span>
                  <span className="font-mono tabular-nums">
                    Уже с нами: {stats.totalMainParticipants} соседей
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <a
                  href="#register"
                  className="flex-1 text-center px-6 py-3.5 text-sm font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-2xl transition-colors shadow-[0_20px_40px_-10px_rgba(229,75,94,0.55)] whitespace-nowrap"
                >
                  Участвовать в Тайном Санте
                </a>
                <a
                  href="#cabinet"
                  className="px-5 py-3.5 text-sm font-semibold text-[#1C1917] bg-white hover:bg-stone-50 border border-black/10 rounded-2xl transition-colors whitespace-nowrap"
                >
                  Мой код и привязка
                </a>
              </div>
            </div>
          </div>

          {/* 4-column Live Metrics Strip */}
          <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white/95 border border-black/5 rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-[#57534E]">Соседей в игре</div>
              <div className="mt-1 text-2xl font-extrabold text-[#1C1917] tabular-nums">
                {stats.totalMainParticipants}
              </div>
            </div>
            <div className="bg-white/95 border border-black/5 rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-[#57534E]">Запись открыта</div>
              <div className="mt-1 text-2xl font-extrabold text-[#1C1917] tabular-nums">
                {stats.registrationOpen ? 'До 10 дек' : 'Закрыта'}
              </div>
            </div>
            <div className="bg-white/95 border border-black/5 rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-[#57534E]">Сдача в ПВЗ ВБ</div>
              <div className="mt-1 text-2xl font-extrabold text-[#1C1917] tabular-nums">
                20–24 дек
              </div>
            </div>
            <div className="bg-white/95 border border-black/5 rounded-2xl p-4 sm:p-5">
              <div className="text-xs text-[#57534E]">Выдача по коду</div>
              <div className="mt-1 text-2xl font-extrabold text-[#E54B5E] tabular-nums">
                25–27 дек
              </div>
            </div>
          </div>
        </section>

        {/* Step by step guide */}
        <section id="steps" className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <div className="mb-6">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-[#1C1917]">
              Как это работает
            </h2>
            <p className="text-sm text-[#57534E] mt-1">
              4 понятных шага: анкета, привязка Telegram/MAX и подарок в ПВЗ ВБ
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                num: '01 · До 10 дек',
                title: 'Анкета + привязка бота',
                text: 'Заполните ник, дом, подъезд, пожелания и сразу подключите бота в Telegram или MAX — уведомления придут туда.',
              },
              {
                num: '02 · 11 декабря',
                title: 'Узнайте соседа в ТГ/MAX',
                text: 'В мессенджер придёт ник получателя из нашего двора, его пожелания и код SNT-XXXX для бирки.',
              },
              {
                num: '03 · 20–24 дек',
                title: 'Принесите в ПВЗ ВБ',
                text: `Купите подарок до 500 ₽, подпишите @ник и код получателя, передайте в ${stats.pickupLocation}.`,
              },
              {
                num: '04 · 25–27 дек',
                title: 'Рассылка и выдача',
                text: 'В день выдачи придёт сообщение в Telegram/MAX с вашим кодом. Скажите «Тайный Санта» и код на стойке ПВЗ.',
              },
            ].map((step) => (
              <div
                key={step.num}
                className="bg-white/95 border border-black/5 rounded-3xl p-6 shadow-[0_10px_30px_-15px_rgba(0,0,0,0.05)]"
              >
                <div className="text-xs font-mono font-bold text-[#E54B5E] tabular-nums">
                  {step.num}
                </div>
                <h3 className="mt-2 text-base font-bold text-[#1C1917]">{step.title}</h3>
                <p className="mt-1.5 text-sm text-[#57534E] leading-relaxed">{step.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* What to buy & rules */}
        <section id="rules" className="max-w-6xl mx-auto px-4 sm:px-6 py-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-white/95 border border-black/5 rounded-3xl p-6 sm:p-7 space-y-3">
              <h3 className="text-lg font-bold text-[#1C1917]">
                Что подарить в пределах 500 ₽
              </h3>
              <ul className="space-y-2 text-sm text-[#57534E]">
                <li>· Листовой чай, дрип-кофе или какао с зефиром</li>
                <li>· Тёплые носки, аромасвеча или соль для ванны</li>
                <li>· Набор специй для глинтвейна + открытка от соседа</li>
                <li>· Автоскребок, компактная настолка или книга</li>
                <li>· Домашнее печенье, мёд или хендмейд с тёплым пожеланием</li>
              </ul>
            </div>

            <div className="bg-white/95 border border-black/5 rounded-3xl p-6 sm:p-7 space-y-3">
              <h3 className="text-lg font-bold text-[#1C1917]">
                Ограничения и безопасность
              </h3>
              <ul className="space-y-2 text-sm text-[#57534E]">
                <li>· Без алкоголя и табачных изделий</li>
                <li>· Без скоропортящихся продуктов (торты, молочка, нарезки)</li>
                <li>· Без опасных или хрупких вещей без надёжной коробки</li>
                <li>· На бирке пишем только @ник_получателя и код SNT-XXXX</li>
                <li>· После 27 декабря все анкеты полностью удаляются из базы</li>
              </ul>
            </div>
          </div>
        </section>

        {/* Registration & Neighbor Cabinet Split */}
        <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Registration Form */}
            <div
              id="register"
              className="lg:col-span-6 bg-white/95 border border-black/5 rounded-3xl p-6 sm:p-8 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.07)]"
            >
              <h2 className="text-xl font-extrabold text-[#1C1917]">Шаг 1. Анкета участника</h2>
              <p className="text-xs text-[#57534E] mt-1 mb-5">
                Без квартир, ФИО и телефонов · Уведомления приходят в Telegram или MAX
              </p>

              {!stats.registrationOpen ? (
                <div className="p-5 bg-[#F2F1EC] rounded-2xl text-sm text-[#57534E]">
                  Приём новых анкет завершён. Войдите в личный кабинет справа по своему нику и
                  PIN-коду.
                </div>
              ) : (
                <form onSubmit={handleRegister} className="space-y-4">
                  {regSuccess && (
                    <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl space-y-3">
                      <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
                        <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        Анкета принята: {regSuccess.nick}
                      </div>
                      <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-xl px-3 py-2">
                        <div className="text-xs text-[#57534E]">
                          Ваш PIN от кабинета:{' '}
                          <span className="font-mono font-bold text-base text-[#1C1917] tabular-nums">
                            {regSuccess.pinCode}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyValue(regSuccess.pinCode, 'pin')}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700"
                        >
                          {copiedKey === 'pin' ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === 'pin' ? 'Скопировано' : 'Копировать'}
                        </button>
                      </div>

                      <div className="p-3 bg-white border border-emerald-200 rounded-xl space-y-2">
                        <div className="text-xs font-bold text-[#1C1917]">
                          Шаг 2 (обязательно): привяжите{' '}
                          {regSuccess.preferredMessenger === 'max' ? 'MAX' : 'Telegram'}, чтобы
                          получать уведомления
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {regSuccess.telegramBotUsername && (
                            <a
                              href={`https://t.me/${regSuccess.telegramBotUsername}?start=${regSuccess.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1C1917] hover:bg-black rounded-xl transition-colors"
                            >
                              <Send className="w-3.5 h-3.5" />
                              Привязать Telegram
                            </a>
                          )}
                          {regSuccess.maxBotUsername && (
                            <a
                              href={`https://max.ru/${regSuccess.maxBotUsername}?start=${regSuccess.linkToken}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#5B5CE6] hover:bg-[#4B4CD6] rounded-xl transition-colors"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              Привязать MAX
                            </a>
                          )}
                        </div>
                        <div className="text-[11px] text-[#57534E]">
                          Код привязки:{' '}
                          <span className="font-mono font-semibold text-[#1C1917]">
                            {regSuccess.linkToken}
                          </span>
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
                      <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                        Ник в чате (ТГ или MAX)
                      </label>
                      <input
                        type="text"
                        required
                        value={nick}
                        onChange={(e) => setNick(e.target.value)}
                        placeholder="@vash_nik"
                        className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E54B5E]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                        Ваш дом
                      </label>
                      <select
                        value={building}
                        onChange={(e) => handleBuildingChange(Number(e.target.value))}
                        className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl"
                      >
                        {YARD_HOUSES.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                        Подъезд
                      </label>
                      <select
                        value={entrance}
                        onChange={(e) => setEntrance(Number(e.target.value))}
                        className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl"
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
                    <label className="block text-xs font-semibold text-[#1C1917] mb-1.5">
                      Куда присылать уведомления (обязательно выберите мессенджер)
                    </label>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => setPreferredMessenger('telegram')}
                        className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold rounded-xl border transition-colors ${
                          preferredMessenger === 'telegram'
                            ? 'border-[#1C1917] bg-[#1C1917] text-white'
                            : 'border-stone-300 bg-[#F2F1EC]/50 text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        <Send className="w-3.5 h-3.5" />
                        Telegram
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreferredMessenger('max')}
                        className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-bold rounded-xl border transition-colors ${
                          preferredMessenger === 'max'
                            ? 'border-[#5B5CE6] bg-[#5B5CE6] text-white'
                            : 'border-stone-300 bg-[#F2F1EC]/50 text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        MAX (max.ru)
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                      Ваши интересы
                    </label>
                    <input
                      type="text"
                      required
                      value={interests}
                      onChange={(e) => setInterests(e.target.value)}
                      placeholder="Например: зелёный чай, книги, настолки, уют"
                      className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E54B5E]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                      Пожелания и ограничения (аллергии)
                    </label>
                    <textarea
                      rows={2}
                      required
                      value={wishes}
                      onChange={(e) => setWishes(e.target.value)}
                      placeholder="Например: буду рад кофе или свече. Без мёда и орехов."
                      className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E54B5E]"
                    />
                  </div>

                  <div className="space-y-2 pt-1">
                    <label className="flex items-start gap-2.5 text-xs text-[#57534E] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isReserveSanta}
                        onChange={(e) => setIsReserveSanta(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-stone-300 text-[#E54B5E]"
                      />
                      <span>Готов(а) помочь как резервный Санта (подстраховать соседа)</span>
                    </label>

                    <label className="flex items-start gap-2.5 text-xs text-[#57534E] cursor-pointer">
                      <input
                        type="checkbox"
                        required
                        checked={consentGiven}
                        onChange={(e) => setConsentGiven(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-stone-300 text-[#E54B5E]"
                      />
                      <span>
                        Согласен(на) с бюджетом 500 ₽, правилами без алкоголя/скоропорта и на
                        удаление анкеты после раздачи
                      </span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={regBusy}
                    className="w-full py-3 text-sm font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-2xl transition-colors shadow-[0_12px_28px_-8px_rgba(229,75,94,0.5)]"
                  >
                    {regBusy ? 'Регистрация...' : 'Участвовать в «Тайном Санте»'}
                  </button>
                </form>
              )}
            </div>

            {/* Personal Neighbor Cabinet */}
            <div
              id="cabinet"
              className="lg:col-span-6 bg-white/95 border border-black/5 rounded-3xl p-6 sm:p-8 shadow-[0_20px_50px_-15px_rgba(0,0,0,0.07)] space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-extrabold text-[#1C1917]">
                    Кабинет соседа: привязка бота и код
                  </h2>
                  <p className="text-xs text-[#57534E] mt-1">
                    Здесь привязываются уведомления в Telegram или MAX и отображается ваш код выдачи
                  </p>
                </div>
                {cabinet && (
                  <button
                    onClick={() => setCabinet(null)}
                    className="text-xs font-semibold text-[#57534E] hover:text-[#1C1917]"
                  >
                    Выйти
                  </button>
                )}
              </div>

              {!cabinet ? (
                <div className="space-y-4">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      performLookup(loginNick, loginPin);
                    }}
                    className="space-y-3"
                  >
                    {lookupError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700">
                        {lookupError}
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                          Ник в чате
                        </label>
                        <input
                          type="text"
                          required
                          value={loginNick}
                          onChange={(e) => setLoginNick(e.target.value)}
                          placeholder="@olga_3a"
                          className="w-full px-3 py-2.5 text-sm bg-[#F2F1EC]/50 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E54B5E]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#1C1917] mb-1">
                          Личный PIN-код (4 цифры)
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            required
                            maxLength={6}
                            value={loginPin}
                            onChange={(e) => setLoginPin(e.target.value)}
                            placeholder="1111"
                            className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-[#F2F1EC]/50 border border-stone-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E54B5E]"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={lookupBusy}
                      className="w-full py-3 text-sm font-bold text-white bg-[#1C1917] hover:bg-black rounded-2xl transition-colors"
                    >
                      {lookupBusy ? 'Проверка...' : 'Войти в кабинет'}
                    </button>
                  </form>

                  <div className="p-3.5 bg-[#F2F1EC] rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E]">
                    <span>
                      Демо-вход: <strong className="font-mono text-[#1C1917]">@olga_3a</strong> (PIN{' '}
                      <strong className="font-mono text-[#1C1917]">1111</strong>)
                    </span>
                    <button
                      type="button"
                      onClick={() => performLookup('@olga_3a', '1111')}
                      className="font-bold text-[#E54B5E] hover:underline"
                    >
                      Открыть демо-кабинет
                    </button>
                  </div>
                </div>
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
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-[#1C1917]">
                          {cabinet.participant.nick} · {getHouseName(cabinet.participant.building)},
                          под. {cabinet.participant.entrance}
                        </div>
                        <div className="text-xs mt-1 flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5 text-[#E54B5E]" />
                          {cabinet.participant.telegramConnected && cabinet.participant.maxConnected ? (
                            <span className="text-emerald-800 font-semibold">
                              Подключены оба: Telegram и MAX (основной —{' '}
                              {cabinet.participant.preferredMessenger === 'max' ? 'MAX' : 'Telegram'})
                            </span>
                          ) : cabinet.participant.telegramConnected ? (
                            <span className="text-emerald-800 font-semibold">
                              Уведомления привязаны к Telegram
                            </span>
                          ) : cabinet.participant.maxConnected ? (
                            <span className="text-emerald-800 font-semibold">
                              Уведомления привязаны к MAX
                            </span>
                          ) : (
                            <span className="text-amber-900 font-semibold">
                              Мессенджер не привязан! Подключите Telegram или MAX ниже
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          performLookup(cabinet.participant.nick, cabinet.participant.pinCode)
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#1C1917] bg-white border border-black/10 rounded-lg hover:bg-stone-50"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Обновить статус
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {cabinet.settings.telegramBotUsername ? (
                        <a
                          href={`https://t.me/${cabinet.settings.telegramBotUsername}?start=${cabinet.participant.linkToken}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1C1917] hover:bg-black rounded-xl"
                        >
                          <Send className="w-3.5 h-3.5" />
                          {cabinet.participant.telegramConnected
                            ? 'Открыть бота Telegram'
                            : 'Подключить Telegram'}
                        </a>
                      ) : (
                        <span className="px-3 py-1.5 text-xs bg-white/80 border border-black/10 rounded-xl text-[#57534E]">
                          Telegram-бот: ожидается токен на сервере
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
                          {cabinet.participant.maxConnected
                            ? 'Открыть бота MAX'
                            : 'Подключить MAX'}
                        </a>
                      ) : (
                        <span className="px-3 py-1.5 text-xs bg-white/80 border border-black/10 rounded-xl text-[#57534E]">
                          MAX-бот: ожидается токен на сервере
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#57534E]">
                      <span>
                        Код привязки для бота:{' '}
                        <strong className="font-mono text-[#1C1917]">
                          {cabinet.participant.linkToken}
                        </strong>
                      </span>
                      <div className="flex items-center gap-2">
                        <span>Приоритет:</span>
                        <button
                          type="button"
                          onClick={() => handleSwitchMessenger('telegram')}
                          className={`px-2 py-0.5 rounded font-semibold ${
                            cabinet.participant.preferredMessenger === 'telegram'
                              ? 'bg-[#1C1917] text-white'
                              : 'bg-white text-[#57534E]'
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
                              : 'bg-white text-[#57534E]'
                          }`}
                        >
                          MAX
                        </button>
                      </div>
                    </div>
                  </div>

                  {cabinet.participant.isReserveSanta ? (
                    <div className="p-4 border border-black/10 rounded-2xl text-sm text-[#57534E]">
                      Вы записаны как <strong className="text-[#1C1917]">Резервный Санта</strong>.
                      Уведомление придёт в ваш Telegram/MAX 25–27 декабря, если понадобится
                      подстраховать соседа.
                    </div>
                  ) : !cabinet.recipient ? (
                    <div className="p-4 border border-black/10 rounded-2xl text-sm text-[#57534E]">
                      Жеребьёвка пройдёт 11 декабря — после неё ваш получатель и код выдачи придут
                      в привязанный мессенджер (и появятся здесь).
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-4 border border-[#E54B5E]/25 bg-[#E54B5E]/5 rounded-2xl space-y-1.5">
                        <div className="text-xs font-bold text-[#E54B5E]">
                          Кому вы дарите подарок
                        </div>
                        <div className="text-base font-bold text-[#1C1917]">
                          {cabinet.recipient.nick}
                        </div>
                        <div className="text-xs text-[#57534E]">
                          {getHouseName(cabinet.recipient.building)} · Подъезд{' '}
                          {cabinet.recipient.entrance}
                        </div>
                        <div className="text-xs text-[#1C1917] pt-1">
                          <strong>Интересы:</strong> {cabinet.recipient.interests}
                        </div>
                        <div className="text-xs text-[#1C1917]">
                          <strong>Пожелания:</strong> {cabinet.recipient.wishes}
                        </div>
                        <div className="pt-2 border-t border-[#E54B5E]/20 text-xs text-[#1C1917]">
                          На бирке:{' '}
                          <span className="font-mono font-bold">
                            {cabinet.recipient.nick} · {cabinet.recipient.pickupCode}
                          </span>
                        </div>
                      </div>

                      <div className="p-4 border border-black/10 bg-[#F2F1EC]/70 rounded-2xl space-y-1.5">
                        <div className="text-xs font-semibold text-[#57534E]">
                          Ваш код для получения (25–27 дек)
                        </div>
                        <div className="text-2xl font-mono font-extrabold text-[#1C1917] tabular-nums">
                          {cabinet.participant.pickupCode}
                        </div>
                        <div className="text-xs text-[#57534E] flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-[#CB11AB] shrink-0 mt-0.5" />
                          <span>{cabinet.settings.pickupLocation}</span>
                        </div>
                        <div className="pt-1 text-xs font-semibold text-[#1C1917]">
                          Статус:{' '}
                          {cabinet.participant.giftStatus === 'pending' &&
                            (cabinet.settings.pvzAnnouncedAt
                              ? 'Выдача открыта — забирайте в ПВЗ ВБ'
                              : 'Ждём 25 дек и общую рассылку в ТГ/MAX')}
                          {cabinet.participant.giftStatus === 'ready_for_pickup' &&
                            'Выдача открыта — забирайте по коду в ПВЗ ВБ!'}
                          {cabinet.participant.giftStatus === 'picked_up' && 'Подарок получен'}
                          {cabinet.participant.giftStatus === 'issue' &&
                            'Обращение в работе у организатора'}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Issue Button */}
                  {!cabinet.participant.isReserveSanta && (
                    <form
                      onSubmit={handleReportIssue}
                      className="border border-black/10 rounded-2xl p-4 space-y-2.5"
                    >
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                        <AlertCircle className="w-4 h-4 text-[#E54B5E]" />
                        Не получили подарок 25–27 декабря или есть проблема?
                      </div>
                      {issueDone ? (
                        <div className="text-xs font-semibold text-emerald-700">
                          Сигнал отправлен организатору @mondarink — подключим резервного Санту.
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={issueNote}
                            onChange={(e) => setIssueNote(e.target.value)}
                            placeholder="Кратко опишите проблему..."
                            className="flex-1 px-3 py-2 text-xs bg-[#F2F1EC]/50 border border-stone-300 rounded-xl"
                          />
                          <button
                            type="submit"
                            disabled={issueBusy}
                            className="px-4 py-2 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-xl whitespace-nowrap"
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
          </div>
        </section>

        {/* FAQ Accordion matching cuddle.su .c-faq */}
        <section className="max-w-4xl mx-auto px-4 sm:px-6 py-10">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#1C1917] text-center mb-6">
            Частые вопросы
          </h2>
          <div className="space-y-3">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={item.q}
                  className="bg-white/95 border border-black/5 rounded-2xl overflow-hidden"
                >
                  <button
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-6 py-4 flex items-center justify-between gap-4 text-left font-bold text-sm sm:text-base text-[#1C1917] hover:bg-stone-50/70 transition-colors"
                  >
                    <span>{item.q}</span>
                    <Plus
                      className={`w-4 h-4 shrink-0 text-[#57534E] transition-transform duration-200 ${
                        isOpen ? 'rotate-45 text-[#E54B5E]' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-6 pb-5 text-sm text-[#57534E] leading-relaxed border-t border-black/5 pt-3">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </main>

      <footer className="bg-white/80 border-t border-black/5 py-8">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span className="font-bold text-[#1C1917]">Тайный Санта</span>
            <span>·</span>
            <span>Ул. Подзолкова 3а–5в · Уведомления только в Telegram и MAX</span>
          </div>
          <button
            onClick={onGoToAdmin}
            className="inline-flex items-center gap-1.5 font-semibold text-[#57534E] hover:text-[#1C1917]"
          >
            <Lock className="w-3.5 h-3.5" />
            Вход для организатора (/admin)
          </button>
        </div>
      </footer>
    </div>
  );
}
