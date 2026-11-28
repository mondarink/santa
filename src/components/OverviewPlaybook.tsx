import { useState } from 'react';
import {
  Check,
  Copy,
  Gift,
  MapPin,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type { EventSettings, HelperMember, Participant } from '../types';
import { CHAT_ANNOUNCEMENT_TEXT, CHAT_REMINDER_DEC20_TEXT } from '../lib/botCode';
import { getHouseName, YARD_HOUSES } from '../lib/houses';
import giftPackageImg from '../assets/images/gift_mandarin_package_1795869015081.jpg';

interface OverviewPlaybookProps {
  settings: EventSettings;
  participants: Participant[];
  onUpdateSettings: (patch: Partial<EventSettings>) => Promise<void>;
  onNavigate: (tab: 'participants' | 'pairing' | 'pickup' | 'bot' | 'neighbor') => void;
}

export function OverviewPlaybook({
  settings,
  participants,
  onUpdateSettings,
  onNavigate,
}: OverviewPlaybookProps) {
  const [copiedKey, setCopiedKey] = useState<'announce' | 'reminder' | null>(null);
  const [messageTab, setMessageTab] = useState<'announce' | 'reminder'>('announce');
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(settings.pickupLocation);
  const [hoursDraft, setHoursDraft] = useState(settings.pickupHours);
  const [newHelperNick, setNewHelperNick] = useState('');
  const [newHelperBuilding, setNewHelperBuilding] = useState(1);
  const [newHelperRole, setNewHelperRole] = useState('Дежурный / резерв');
  const [imageFailed, setImageFailed] = useState(false);

  const mainParticipants = participants.filter((p) => !p.isReserveSanta);
  const reserveSantas = participants.filter((p) => p.isReserveSanta);
  const linkedCount = participants.filter(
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
    const clean = newHelperNick.trim();
    if (!clean) return;
    const formatted = clean.startsWith('@') ? clean : `@${clean}`;
    const nextHelper: HelperMember = {
      id: `h-${Date.now()}`,
      nick: formatted,
      building: newHelperBuilding,
      role: newHelperRole.trim() || 'Помощник',
    };
    await onUpdateSettings({ helpers: [...settings.helpers, nextHelper] });
    setNewHelperNick('');
  };

  const handleRemoveHelper = async (id: string) => {
    await onUpdateSettings({
      helpers: settings.helpers.filter((h) => h.id !== id),
    });
  };

  const timeline = [
    {
      dates: 'Сейчас — 10 дек',
      title: 'Анкета + привязка ТГ/MAX',
      detail: 'Анонс в чате на 605 чел., привязка ботов Telegram/MAX с сайта santa.cuddle.su.',
      active: !settings.pairedAt,
    },
    {
      dates: '11 дек',
      title: 'Жеребьёвка',
      detail: 'Случайный обмен по всем 7 домам ул. Подзолкова. Анкета и код приходят в ТГ/MAX.',
      active: Boolean(settings.pairedAt) && !settings.pvzAnnouncedAt,
    },
    {
      dates: '20–24 дек',
      title: 'Сдача в ПВЗ ВБ',
      detail: 'Соседи приносят пакеты с биркой (@ник + SNT-XXXX) на полку в ПВЗ ВБ.',
      active: false,
    },
    {
      dates: '25–27 дек',
      title: 'Рассылка и выдача',
      detail: 'Одна общая рассылка «Подарки в ПВЗ» в ТГ/MAX с кодами. Резерв закрывает сбои.',
      active: Boolean(settings.pvzAnnouncedAt),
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
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Участников в базе</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {mainParticipants.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              7 домов Подзолкова
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Привязка Telegram / MAX</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {linkedCount} / {participants.length}
            </span>
            <span className="text-xs text-slate-500">бота подключили</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Статус выдачи ПВЗ ВБ</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900">
              {settings.pvzAnnouncedAt ? 'Открыта' : settings.pairedAt ? 'Ждём 25 дек' : 'До 11 дек'}
            </span>
            <span className="text-xs text-slate-500">
              {settings.pvzAnnouncedAt ? 'рассылка ушла' : 'общая рассылка'}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Резерв и проблемы</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span
              className={`text-2xl font-bold tabular-nums ${
                issuesCount > 0 ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {issuesCount}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              резервных Сант: {reserveSantas.length}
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
                <button
                  onClick={() => onUpdateSettings({ registrationOpen: !settings.registrationOpen })}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    settings.registrationOpen
                      ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                      : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  {settings.registrationOpen ? 'Запись открыта · Закрыть' : 'Запись закрыта · Открыть'}
                </button>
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
                    alt="Пример упаковки подарка для Тайного Санты с биркой"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-br from-orange-50 to-slate-100">
                    <Gift className="w-8 h-8 text-orange-600 mb-2" />
                    <div className="text-sm font-semibold text-slate-800">
                      Коробка + бирка с кодом
                    </div>
                  </div>
                )}
              </div>

              <div className="md:col-span-7 p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Как устроены уведомления и ПВЗ ВБ
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    7 домов (Подзолкова 3а, 3б, 3в, 5, 5а, 5б, 5в), без привязки к одному дому —
                    полный случайный круг по двору.
                  </p>
                </div>

                <div className="space-y-3 text-sm text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900">1. Уведомления только в ТГ или MAX: </span>
                    при записи на сайте сосед выбирает Telegram или MAX и в 1 клик привязывает бота.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900">2. Без ручного учёта каждой коробки: </span>
                    отмечать 200+ коробок вручную в ПВЗ не нужно — 25 декабря вы нажимаете одну
                    кнопку во вкладке «Выдача в ПВЗ», и всем в ТГ/MAX уходит сигнал с их личным
                    кодом <span className="font-mono text-xs">SNT-XXXX</span>.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900">3. Бирка на коробке: </span>
                    <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                      @ник_получателя · SNT-XXXX
                    </span>
                    . На стойке ПВЗ ВБ говорят «Тайный Санта» и показывают код.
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
                  Напоминание 20 дек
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
                    Место выдачи (ПВЗ ВБ)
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
                  График: {settings.pickupHours} · Приём 20–24 дек · Выдача 25–27 дек
                </div>
              </div>
            )}
          </section>

          {/* Helpers Team */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-3">
              <Users className="w-4 h-4 text-orange-600" />
              <h2 className="text-base font-bold text-slate-900">Команда и помощники</h2>
            </div>
            <p className="text-xs text-slate-500 mb-3">
              Друг из ПВЗ ВБ и 2–3 резервных Санты для подстраховки
            </p>

            <div className="divide-y divide-slate-100">
              {settings.helpers.map((h) => (
                <div key={h.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 truncate">{h.nick}</div>
                    <div className="text-xs text-slate-500">
                      {getHouseName(h.building)} · {h.role}
                    </div>
                  </div>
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
              ))}
            </div>

            <form onSubmit={handleAddHelper} className="mt-4 pt-3 border-t border-slate-100 space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="@ник"
                  value={newHelperNick}
                  onChange={(e) => setNewHelperNick(e.target.value)}
                  className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <select
                  value={newHelperBuilding}
                  onChange={(e) => setNewHelperBuilding(Number(e.target.value))}
                  className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  {YARD_HOUSES.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.shortName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Роль (ПВЗ ВБ / резерв)"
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
