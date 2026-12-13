import { useState } from 'react';
import {
  Check,
  Copy,
  Gift,
  KeyRound,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type { EventSettings, HelperMember, Participant } from '../types';
import { CHAT_ANNOUNCEMENT_TEXT, CHAT_REMINDER_DEC20_TEXT } from '../lib/botCode';
import {
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getHouseName,
  PREOBRAZ_HOUSES,
  YARD_HOUSES,
} from '../lib/houses';
import giftPackageImg from '../assets/images/gift_mandarin_package_1795869015081.jpg';

interface OverviewPlaybookProps {
  settings: EventSettings;
  participants: Participant[];
  onUpdateSettings: (patch: Partial<EventSettings>) => Promise<void>;
  onNavigate: (tab: 'participants' | 'pairing' | 'pickup' | 'bot' | 'neighbor') => void;
}

function generateAccessCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `org-${suffix}`;
}

export function OverviewPlaybook({
  settings,
  participants,
  onUpdateSettings,
  onNavigate,
}: OverviewPlaybookProps) {
  const [copiedKey, setCopiedKey] = useState<'announce' | 'reminder' | null>(null);
  const [copiedHelperId, setCopiedHelperId] = useState<string | null>(null);
  const [messageTab, setMessageTab] = useState<'announce' | 'reminder'>('announce');
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(settings.pickupLocation);
  const [hoursDraft, setHoursDraft] = useState(settings.pickupHours);
  const [newHelperNick, setNewHelperNick] = useState('');
  const [newHelperBuilding, setNewHelperBuilding] = useState(1);
  const [newHelperRole, setNewHelperRole] = useState('Соорганизатор');
  const [newHelperCanAdmin, setNewHelperCanAdmin] = useState(false);
  const [newHelperAdminCode, setNewHelperAdminCode] = useState(() => generateAccessCode());
  const [helperError, setHelperError] = useState<string | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  const mainParticipants = participants.filter((p) => !p.isReserveSanta);
  const excludedCount = mainParticipants.filter((p) => p.isExcluded).length;
  const linkedCount = mainParticipants.filter(
    (p) => p.telegramConnected || p.maxConnected,
  ).length;
  const issuesCount = mainParticipants.filter((p) => p.giftStatus === 'issue').length;

  const handleCopy = async (text: string, key: 'announce' | 'reminder') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore
    }
  };

  const handleCopyHelperCode = async (helperId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedHelperId(helperId);
      setTimeout(() => setCopiedHelperId(null), 2000);
    } catch {
      // Ignore
    }
  };

  const handleToggleChecklist = async (id: string) => {
    const next = settings.checklist.map((item) =>
      item.id === id ? { ...item, done: !item.done } : item,
    );
    await onUpdateSettings({ checklist: next });
  };

  const handleSaveLocation = async () => {
    await onUpdateSettings({
      pickupLocation: locationDraft.trim() || settings.pickupLocation,
      pickupHours: hoursDraft.trim() || settings.pickupHours,
    });
    setEditingLocation(false);
  };

  const handleAddHelper = async (e: React.FormEvent) => {
    e.preventDefault();
    setHelperError(null);
    const clean = newHelperNick.trim();
    if (!clean) return;
    const codeTrimmed = newHelperAdminCode.trim();
    if (newHelperCanAdmin && codeTrimmed.length < 6) {
      setHelperError('Личный код доступа в админку должен быть не короче 6 символов.');
      return;
    }

    const nextHelper: HelperMember = {
      id: `h-${Date.now()}`,
      nick: clean,
      building: newHelperBuilding,
      role: newHelperRole.trim() || 'Помощник',
      canAccessAdmin: newHelperCanAdmin,
      adminCode: newHelperCanAdmin ? codeTrimmed : null,
    };
    try {
      await onUpdateSettings({ helpers: [...settings.helpers, nextHelper] });
      setNewHelperNick('');
      setNewHelperCanAdmin(false);
      setNewHelperAdminCode(generateAccessCode());
    } catch (err) {
      setHelperError(err instanceof Error ? err.message : 'Не удалось добавить помощника.');
    }
  };

  const handleToggleHelperAdminAccess = async (helper: HelperMember) => {
    setHelperError(null);
    const enable = !helper.canAccessAdmin;
    const nextCode =
      enable && helper.adminCode && helper.adminCode.trim().length >= 6
        ? helper.adminCode.trim()
        : enable
          ? generateAccessCode()
          : null;
    try {
      await onUpdateSettings({
        helpers: settings.helpers.map((h) =>
          h.id === helper.id
            ? { ...h, canAccessAdmin: enable, adminCode: nextCode }
            : h,
        ),
      });
    } catch (err) {
      setHelperError(err instanceof Error ? err.message : 'Не удалось обновить доступ.');
    }
  };

  const handleRemoveHelper = async (id: string) => {
    setHelperError(null);
    await onUpdateSettings({
      helpers: settings.helpers.filter((h) => h.id !== id),
    });
  };

  const svetlyCount = mainParticipants.filter((p) => p.district === 'svetly').length;
  const preobrazCount = mainParticipants.filter((p) => p.district === 'preobrazhensky').length;
  const activeMain = mainParticipants.filter((p) => !p.isExcluded);
  const orderedCount = mainParticipants.filter(
    (p) => p.giftStatus !== 'pending' && !(p.giftStatus === 'issue' && !p.orderMarketplace),
  ).length;
  const arrivedCount = activeMain.filter((p) =>
    ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up'].includes(p.giftStatus),
  ).length;
  const pickedUpCount = activeMain.filter((p) => p.giftStatus === 'picked_up').length;
  const anyPaired = DISTRICT_IDS.some((d) => Boolean(settings.districts?.[d]?.pairedAt));

  const waveStats = (() => {
    const byId = new Map(participants.map((p) => [p.id, p]));
    const activeWaves = new Map<string, Participant[]>();
    for (const p of mainParticipants) {
      if (p.isTest || p.isExcluded || !p.waveGroupId) continue;
      const list = activeWaves.get(p.waveGroupId) ?? [];
      list.push(p);
      activeWaves.set(p.waveGroupId, list);
    }
    let fullyOrdered = 0;
    let fullyArrived = 0;
    for (const members of activeWaves.values()) {
      const okOrdered =
        members.length > 0 &&
        members.every((m) => {
          const t = m.assignedRecipientId ? byId.get(m.assignedRecipientId) : undefined;
          return (
            !t ||
            Boolean(t.coveredByReserveId) ||
            (t.giftStatus !== 'pending' && !(t.giftStatus === 'issue' && !t.orderMarketplace))
          );
        });
      if (okOrdered) fullyOrdered += 1;

      const okArrived =
        members.length > 0 &&
        members.every((m) =>
          ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up'].includes(m.giftStatus),
        );
      if (okArrived) fullyArrived += 1;
    }
    return { total: activeWaves.size, fullyOrdered, fullyArrived };
  })();

  const toggleDistrictRegistration = async (d: DistrictId) => {
    const cur = settings.districts?.[d] ?? {
      registrationOpen: true,
      pairedAt: null,
      pvzAnnouncedAt: null,
      autoExcludedAt: null,
    };
    await onUpdateSettings({
      districts: {
        ...settings.districts,
        [d]: {
          ...cur,
          registrationOpen: !cur.registrationOpen,
        },
      },
    });
  };

  const timeline = [
    {
      dates: 'Сейчас — 10 дек',
      title: 'Анкета + привязка ТГ/MAX',
      detail: 'Запись по своему району на santa.cuddle.su и обязательная привязка Telegram или MAX.',
      active: !anyPaired,
    },
    {
      dates: '11 дек',
      title: 'Жеребьёвка',
      detail: 'Отдельные круги для Светлого и Преображенского. Анкета соседа приходит в ТГ/MAX.',
      active: anyPaired && orderedCount === 0,
    },
    {
      dates: '11–15 дек',
      title: 'Заказ + авто-защита',
      detail: 'Заказ 11–15 дек на ПВЗ своего района без личных покупок. 15 дек в 23:59 не заказавшие исключаются с переносом подарков.',
      active: anyPaired && orderedCount < mainParticipants.length,
    },
    {
      dates: 'До 27 дек',
      title: 'Группы и общий обмен кодами',
      detail: 'Голосование за 1 из 2 дней, быстрая сдача кодов в течение дня и одновременное открытие (ПВЗ до 21:00).',
      active: anyPaired && orderedCount > 0,
    },
    {
      dates: '28+ дек',
      title: 'Очистка базы',
      detail: 'Полное удаление анкет и ников из системы после завершения раздачи.',
      active: false,
    },
  ];

  const activeMessageText =
    messageTab === 'announce' ? CHAT_ANNOUNCEMENT_TEXT : CHAT_REMINDER_DEC20_TEXT;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Участников в базе</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {mainParticipants.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums text-right">
              Светлый: {svetlyCount} · Преобр.: {preobrazCount}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Привязка Telegram / MAX</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {linkedCount} / {mainParticipants.length}
            </span>
            <span className="text-xs text-slate-500">бота подключили</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Заказы на WB / Ozon</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {anyPaired ? `${orderedCount} / ${mainParticipants.length}` : 'До 11 дек'}
            </span>
            <span className="text-xs text-slate-500">
              {anyPaired ? 'оформили подарки' : 'ждём жеребьёвку'}
            </span>
          </div>
          {anyPaired && waveStats.total > 0 && (
            <div className="mt-1.5 text-xs font-semibold text-emerald-700 tabular-nums">
              Волн купили полностью: {waveStats.fullyOrdered} из {waveStats.total}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Подарки в ПВЗ</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {anyPaired ? `${arrivedCount} / ${activeMain.length}` : 'До 11 дек'}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {anyPaired ? `забрали: ${pickedUpCount}` : 'ждём жеребьёвку'}
            </span>
          </div>
          {anyPaired && waveStats.total > 0 && (
            <div className="mt-1.5 text-xs font-semibold text-amber-700 tabular-nums">
              Волн полностью в ПВЗ: {waveStats.fullyArrived} из {waveStats.total}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Исключения и проблемы</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`text-2xl font-bold tabular-nums ${
                issuesCount > 0 ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {issuesCount}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              исключено: {excludedCount}
            </span>
          </div>
        </div>
      </section>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-6">
          {/* Calendar Roadmap */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  График «Тайного Санты» на декабрь
                </h2>
                <p className="text-sm text-slate-500 mt-0.5">
                  Бюджет: {settings.budget} · Без квартир, ФИО и телефонов
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {DISTRICT_IDS.map((d) => {
                  const isOpen = settings.districts?.[d]?.registrationOpen ?? true;
                  const shortName = getDistrictMeta(d).shortName;
                  return (
                    <button
                      key={d}
                      onClick={() => toggleDistrictRegistration(d)}
                      className={`px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                        isOpen
                          ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                          : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                      }`}
                    >
                      {shortName}: {isOpen ? 'открыта' : 'закрыта'}
                    </button>
                  );
                })}
                <button
                  onClick={() => onNavigate('pairing')}
                  className="px-4 py-2 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 rounded-lg transition-colors whitespace-nowrap"
                >
                  Перейти к жеребьёвке
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              {timeline.map((step) => (
                <div
                  key={step.dates}
                  className={`p-3.5 rounded-lg border transition-colors ${
                    step.active
                      ? 'border-orange-300 bg-orange-50/50'
                      : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div className="text-xs font-mono font-medium text-orange-700 tabular-nums">
                    {step.dates}
                  </div>
                  <div className="mt-1 text-sm font-semibold text-slate-900">{step.title}</div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">{step.detail}</p>
                </div>
              ))}
            </div>
          </section>

          {/* How buying, wrapping & pickup work */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="grid grid-cols-1 md:grid-cols-12 items-stretch">
              <div className="md:col-span-5 bg-slate-100 relative min-h-[220px]">
                {!imageFailed ? (
                  <img
                    src={giftPackageImg}
                    alt="Подарок Тайного Санты для соседа"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-orange-50 to-slate-100">
                    <Gift className="w-8 h-8 text-orange-600 mb-2" />
                    <div className="text-sm font-semibold text-slate-800">
                      Заказ WB / Ozon + код в боте
                    </div>
                  </div>
                )}
              </div>

              <div className="md:col-span-7 p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Как устроен обмен в двух районах через WB / Ozon
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Микрорайон Светлый + Чижи (12 домов, включая Подзолкова 15б к1–к4 и 21) и Преображенский (25 домов).
                    Внутри района участники делятся на мини-круги (волны по 3–4 человека) с общим сейфом кодов.
                  </p>
                </div>

                <div className="space-y-3 text-sm text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900">1. Заказ и авто-перенос (11–15 декабря): </span>
                    Санта заказывает подарок на ПВЗ своего района (где нет его личных покупок) и жмёт «Я заказал подарок». Пока кнопка не нажата — получение закрыто, а 15 декабря (23:59) система исключает тех, кто не заказал, и переносит купленные подарки.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900">2. Группы, выбор дня и одновременные коды: </span>
                    когда подарки мини-группы приезжают в ПВЗ, участники голосуют за 1 из 2 дней (побеждает большинство). В день выдачи каждый сдаёт свой код (чем быстрее, тем лучше; ПВЗ открыты до 21:00, ночной сброс в 22:00), и как только сдадут все — коды открываются одновременно! Кто не успел забрать — запрашивает свежий код дома на следующее утро.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900">3. Двойное подтверждение: </span>
                    получатель жмёт «Я забрал подарок», а если забудет — Санта сам закрывает статус
                    кнопкой «Заказ уже забрали».
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Ready-to-copy message for the neighborhood chat */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Готовые сообщения в чат</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Скопируйте и закрепите в общем чате на 605 участников
                </p>
              </div>

              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  onClick={() => setMessageTab('announce')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    messageTab === 'announce'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Анонс старта
                </button>
                <button
                  onClick={() => setMessageTab('reminder')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    messageTab === 'reminder'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Напоминание про заказ
                </button>
              </div>
            </div>

            <pre className="whitespace-pre-wrap font-sans text-sm text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-4 leading-relaxed">
              {activeMessageText}
            </pre>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-500">
                Рекомендуется закрепить анонс в чате со ссылкой на santa.cuddle.su.
              </span>
              <button
                onClick={() => handleCopy(activeMessageText, messageTab)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copiedKey === messageTab ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Скопировано</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Скопировать текст</span>
                  </>
                )}
              </button>
            </div>
          </section>
        </div>

        {/* Right 4 cols */}
        <div className="lg:col-span-4 space-y-6">
          {/* Organizer Checklist */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-bold text-slate-900">Чек-лист организатора</h2>
            <p className="text-xs text-slate-500 mt-0.5 mb-4">
              План действий для @mondarink прямо сейчас
            </p>

            <div className="space-y-2.5">
              {settings.checklist.map((item) => (
                <label
                  key={item.id}
                  className="flex items-start gap-3 p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer transition-colors"
                >
                  <input
                    type="checkbox"
                    checked={item.done}
                    onChange={() => handleToggleChecklist(item.id)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm leading-snug ${
                        item.done ? 'line-through text-slate-400' : 'text-slate-800 font-medium'
                      }`}
                    >
                      {item.label}
                    </div>
                    <div className="text-xs text-slate-500 font-mono mt-0.5 tabular-nums">
                      {item.deadline}
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </section>

          {/* Pickup Point */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-600" />
                <h2 className="text-base font-bold text-slate-900">Пункт выдачи</h2>
              </div>
              <button
                onClick={() => {
                  setLocationDraft(settings.pickupLocation);
                  setHoursDraft(settings.pickupHours);
                  setEditingLocation(!editingLocation);
                }}
                className="text-xs font-medium text-orange-600 hover:text-orange-700"
              >
                {editingLocation ? 'Отмена' : 'Изменить'}
              </button>
            </div>

            {editingLocation ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Место выдачи (ПВЗ рядом с домом)
                  </label>
                  <input
                    type="text"
                    value={locationDraft}
                    onChange={(e) => setLocationDraft(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Часы приёма и выдачи
                  </label>
                  <input
                    type="text"
                    value={hoursDraft}
                    onChange={(e) => setHoursDraft(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <button
                  onClick={handleSaveLocation}
                  className="w-full px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
                >
                  Сохранить адрес пункта
                </button>
              </div>
            ) : (
              <div className="space-y-2 text-sm">
                <div className="font-medium text-slate-900">{settings.pickupLocation}</div>
                <div className="text-xs text-slate-500">
                  График ПВЗ: {settings.pickupHours} · Доставка до 27 дек
                </div>
              </div>
            )}
          </section>

          {/* Helpers Team */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <Users className="w-4 h-4 text-orange-600" />
              <h2 className="text-base font-bold text-slate-900">Команда и помощники</h2>
            </div>
            <p className="text-xs text-slate-500 mb-3 leading-relaxed">
              Список команды двора. Чтобы девушка-соорганизатор могла заходить сюда в{' '}
              <span className="font-mono">/admin</span>, включите ей{' '}
              <strong className="text-slate-700">«Доступ в админку»</strong> и передайте её личный
              код входа.
            </p>

            {helperError && (
              <div className="mb-3 p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {helperError}
              </div>
            )}

            <div className="divide-y divide-slate-100">
              {settings.helpers.map((h) => (
                <div key={h.id} className="py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {h.nick}
                        </span>
                        {h.canAccessAdmin && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                            Вход в админку
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {getHouseName(h.building)} · {h.role}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleHelperAdminAccess(h)}
                        title={
                          h.canAccessAdmin
                            ? 'Закрыть доступ в админку'
                            : 'Выдать личный код входа в админку'
                        }
                        className={`px-2 py-1 text-[11px] font-semibold rounded border transition-colors ${
                          h.canAccessAdmin
                            ? 'text-slate-600 bg-slate-50 hover:bg-slate-100 border-slate-200'
                            : 'text-orange-700 bg-orange-50 hover:bg-orange-100 border-orange-200'
                        }`}
                      >
                        {h.canAccessAdmin ? 'Закрыть вход' : 'Дать вход'}
                      </button>
                      {settings.helpers.length > 1 && (
                        <button
                          onClick={() => handleRemoveHelper(h.id)}
                          aria-label={`Удалить помощника ${h.nick}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {h.canAccessAdmin && h.adminCode && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-50/60 border border-emerald-200/80 rounded-lg text-xs">
                      <span className="inline-flex items-center gap-1.5 text-emerald-900 min-w-0">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Код входа в /admin:</span>
                        <span className="font-mono font-bold select-all truncate">
                          {h.adminCode}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyHelperCode(h.id, h.adminCode!)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 shrink-0"
                      >
                        {copiedHelperId === h.id ? (
                          <>
                            <Check className="w-3 h-3" />
                            Скопировано
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Копировать
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form onSubmit={handleAddHelper} className="mt-4 pt-3 border-t border-slate-100 space-y-2.5">
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Имя или @ник"
                  value={newHelperNick}
                  onChange={(e) => setNewHelperNick(e.target.value)}
                  className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <select
                  value={newHelperBuilding}
                  onChange={(e) => setNewHelperBuilding(Number(e.target.value))}
                  className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <optgroup label="Светлый">
                    {YARD_HOUSES.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.shortName}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Преображенский">
                    {PREOBRAZ_HOUSES.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Роль (Соорганизатор / ПВЗ)"
                  value={newHelperRole}
                  onChange={(e) => setNewHelperRole(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить
                </button>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={newHelperCanAdmin}
                  onChange={(e) => setNewHelperCanAdmin(e.target.checked)}
                  className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <span>Дать вход в админку (/admin)</span>
              </label>

              {newHelperCanAdmin && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newHelperAdminCode}
                    onChange={(e) => setNewHelperAdminCode(e.target.value)}
                    placeholder="Пароль для входа (мин. 6 симв.)"
                    className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-300 bg-emerald-50/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setNewHelperAdminCode(generateAccessCode())}
                    title="Сгенерировать новый код"
                    className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg bg-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </form>
          </section>

          {/* Privacy Pledge */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">Приватность соседей</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  В анкете нет квартир, ФИО и телефонов — только ник, дом на Подзолкова и подъезд.
                  После 27 декабря база очищается одной кнопкой.
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
