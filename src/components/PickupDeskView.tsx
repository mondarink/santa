import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Megaphone,
  PackageCheck,
  QrCode,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { EventSettings, GiftStatus, Participant } from '../types';
import { getHouseName } from '../lib/houses';

interface PickupDeskViewProps {
  settings: EventSettings;
  participants: Participant[];
  onAnnouncePvz: (note?: string) => Promise<void>;
  onUpdateGiftStatus: (
    id: string,
    payload: {
      giftStatus?: GiftStatus;
      issueNote?: string | null;
      coveredByReserveId?: string | null;
    },
  ) => Promise<void>;
  onNavigateToPairing: () => void;
}

type DeskFilter = 'all' | 'pending' | 'in_progress' | 'picked_up' | 'issue';

const STATUS_BADGE_MAP: Record<GiftStatus, { label: string; className: string }> = {
  pending: { label: 'Ещё не заказан', className: 'text-slate-600' },
  ordered: { label: 'Заказан на ВБ / Ozon', className: 'text-sky-700 font-medium' },
  arrived_pvz: { label: 'Приехал в ПВЗ', className: 'text-amber-700 font-semibold' },
  pickup_day_chosen: { label: 'День выбран (ждёт код)', className: 'text-orange-700 font-semibold' },
  code_sent: { label: 'Код отправлен', className: 'text-emerald-700 font-semibold' },
  picked_up: { label: 'Получен', className: 'text-slate-700 font-medium' },
  issue: { label: 'Проблема / жалоба', className: 'text-red-700 font-semibold' },
  ready_for_pickup: { label: 'Готов к выдаче', className: 'text-emerald-700 font-medium' },
};

export function PickupDeskView({
  settings,
  participants,
  onAnnouncePvz,
  onUpdateGiftStatus,
  onNavigateToPairing,
}: PickupDeskViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<DeskFilter>('all');
  const [issueDraftId, setIssueDraftId] = useState<string | null>(null);
  const [issueText, setIssueText] = useState('');
  const [pvzNote, setPvzNote] = useState('');
  const [announcing, setAnnouncing] = useState(false);

  const mainParticipants = useMemo(
    () => participants.filter((p) => !p.isReserveSanta),
    [participants],
  );
  const reserveSantas = useMemo(
    () => participants.filter((p) => p.isReserveSanta),
    [participants],
  );
  const byId = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );

  const santaForRecipient = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of mainParticipants) {
      if (p.assignedRecipientId) {
        map.set(p.assignedRecipientId, p);
      }
    }
    return map;
  }, [mainParticipants]);

  const counts = useMemo(() => {
    const pending = mainParticipants.filter((p) => p.giftStatus === 'pending').length;
    const inProgress = mainParticipants.filter((p) =>
      ['ordered', 'arrived_pvz', 'pickup_day_chosen', 'code_sent', 'ready_for_pickup'].includes(
        p.giftStatus,
      ),
    ).length;
    const pickedUp = mainParticipants.filter((p) => p.giftStatus === 'picked_up').length;
    const issue = mainParticipants.filter((p) => p.giftStatus === 'issue').length;
    return {
      all: mainParticipants.length,
      pending,
      inProgress,
      pickedUp,
      issue,
      notOrderedLinked: mainParticipants.filter((p) => {
        const santa = santaForRecipient.get(p.id);
        return (
          p.giftStatus === 'pending' &&
          santa &&
          (santa.telegramConnected || santa.maxConnected)
        );
      }).length,
    };
  }, [mainParticipants, santaForRecipient]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mainParticipants.filter((p) => {
      if (statusFilter === 'pending' && p.giftStatus !== 'pending') return false;
      if (
        statusFilter === 'in_progress' &&
        !['ordered', 'arrived_pvz', 'pickup_day_chosen', 'code_sent', 'ready_for_pickup'].includes(
          p.giftStatus,
        )
      ) {
        return false;
      }
      if (statusFilter === 'picked_up' && p.giftStatus !== 'picked_up') return false;
      if (statusFilter === 'issue' && p.giftStatus !== 'issue') return false;

      if (!q) return true;
      const santa = santaForRecipient.get(p.id);
      return (
        p.nick.toLowerCase().includes(q) ||
        getHouseName(p.building).toLowerCase().includes(q) ||
        (p.orderPvzAddress ?? '').toLowerCase().includes(q) ||
        (p.pickupCodeText ?? '').toLowerCase().includes(q) ||
        (santa?.nick ?? '').toLowerCase().includes(q)
      );
    });
  }, [mainParticipants, statusFilter, query, santaForRecipient]);

  const handleMassAnnounce = async () => {
    setAnnouncing(true);
    try {
      await onAnnouncePvz(pvzNote.trim() || undefined);
      setPvzNote('');
    } finally {
      setAnnouncing(false);
    }
  };

  const handleReportIssue = async (id: string) => {
    await onUpdateGiftStatus(id, {
      giftStatus: 'issue',
      issueNote: issueText.trim() || 'Заказ не оформлен или не подошёл код выдачи',
    });
    setIssueDraftId(null);
    setIssueText('');
  };

  if (!settings.pairedAt) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <PackageCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-900">
          Контроль заказов WB / Ozon откроется после жеребьёвки
        </h3>
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Сначала проведите жеребьёвку (/pair), чтобы участники увидели своих получателей и смогли
          оформить заказы на выбранный ПВЗ.
        </p>
        <button
          onClick={onNavigateToPairing}
          className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
        >
          Перейти к жеребьёвке
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Reminder Card for Santas who haven't ordered yet */}
      <section className="bg-white border border-orange-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-orange-700">
              <Megaphone className="w-4 h-4" />
              Контроль сроков заказа (до 24 декабря)
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Напомнить Сантам оформить заказ на Wildberries или Ozon
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Заранее ничего относить в ПВЗ не нужно. Кнопка отправит напоминание в Telegram/MAX{' '}
              {counts.pending > 0
                ? `тем ${counts.pending} Сантам, кто ещё не отметил заказ (привязано ботов: ${counts.notOrderedLinked})`
                : 'всем участникам'}{' '}
              с памяткой про быструю доставку (до 27 дек, без зарубежных товаров) и 4 доступных ПВЗ:
              Подзолкова 3в, 5а, 5б и 3и.
            </p>
          </div>

          <button
            onClick={handleMassAnnounce}
            disabled={announcing}
            className="inline-flex items-center justify-center gap-2 px-5 py-3 text-xs font-bold text-white bg-[#E54B5E] hover:bg-[#D43B4E] disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap shrink-0"
          >
            <Megaphone className="w-4 h-4" />
            {announcing
              ? 'Отправка в ТГ и MAX...'
              : settings.pvzAnnouncedAt
                ? 'Повторить напоминание о заказе'
                : 'Напомнить не заказавшим в ТГ и MAX'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
          <input
            type="text"
            value={pvzNote}
            onChange={(e) => setPvzNote(e.target.value)}
            placeholder="Необязательная приписка (например: проверьте, что заказ успеет до 27 декабря)"
            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
          {settings.pvzAnnouncedAt && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
              <CheckCircle2 className="w-4 h-4" />
              Напоминание уже отправлялось
            </span>
          )}
        </div>
      </section>

      {/* Search & Status filter */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Статусы заказов WB / Ozon, коды выдачи и проблемы
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Отслеживание этапов от заказа до получения подарка и подключение резервных Сант
            </p>
          </div>
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по @нику, дому, ПВЗ или коду..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              ['all', `Все (${counts.all})`],
              ['pending', `Не заказали (${counts.pending})`],
              ['in_progress', `В процессе (${counts.inProgress})`],
              ['picked_up', `Получены (${counts.pickedUp})`],
              ['issue', `Проблемы (${counts.issue})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                statusFilter === key
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Orders & Codes Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">Получатель</th>
                <th className="py-3 px-4">Кто дарит (Санта)</th>
                <th className="py-3 px-4">Маркетплейс и ПВЗ</th>
                <th className="py-3 px-4">День и код выдачи</th>
                <th className="py-3 px-4">Статус и резерв</th>
                <th className="py-3 px-4 text-right">Действие</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {filtered.map((recipient) => {
                const santa = santaForRecipient.get(recipient.id);
                const reserveCover = recipient.coveredByReserveId
                  ? byId.get(recipient.coveredByReserveId)
                  : undefined;
                const badge = STATUS_BADGE_MAP[recipient.giftStatus];

                return (
                  <tr key={recipient.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 align-top">
                      <div className="font-semibold text-slate-900">{recipient.nick}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {getHouseName(recipient.building)} · Подъезд {recipient.entrance}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top text-xs text-slate-700">
                      {reserveCover ? (
                        <div>
                          <span className="font-semibold text-orange-700">
                            Резерв: {reserveCover.nick}
                          </span>
                          <div className="text-slate-500">Вместо {santa?.nick ?? '—'}</div>
                        </div>
                      ) : santa ? (
                        <div>
                          <div className="font-medium text-slate-900">{santa.nick}</div>
                          <div className="text-slate-500 tabular-nums">
                            {getHouseName(santa.building)}
                          </div>
                        </div>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-xs text-slate-700 whitespace-nowrap">
                      {recipient.orderMarketplace ? (
                        <div>
                          <span className="font-semibold text-slate-900">
                            {recipient.orderMarketplace === 'ozon' ? 'Ozon' : 'Wildberries'}
                          </span>
                          <div className="text-slate-500">{recipient.orderPvzAddress}</div>
                        </div>
                      ) : (
                        <span className="text-slate-400">Ещё не оформлен</span>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-xs text-slate-700 whitespace-nowrap">
                      {recipient.pickupDayLabel ? (
                        <div>
                          <div className="font-medium text-slate-900">
                            {recipient.pickupDayLabel}
                          </div>
                          {recipient.pickupCodeText || recipient.hasPickupQrImage ? (
                            <div className="mt-0.5 inline-flex items-center gap-1.5 font-mono text-emerald-700 font-semibold tabular-nums">
                              {recipient.pickupCodeText ?? 'QR-скрин'}
                              {recipient.hasPickupQrImage && (
                                <QrCode className="w-3.5 h-3.5 text-emerald-700" />
                              )}
                            </div>
                          ) : (
                            <div className="text-slate-500">Ждёт код от Санты</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-xs">
                      {recipient.giftStatus === 'issue' ? (
                        <div className="space-y-1.5">
                          <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                            <AlertCircle className="w-3.5 h-3.5" />
                            {badge.label}
                          </span>
                          {recipient.issueNote && (
                            <div className="text-slate-600 max-w-xs">{recipient.issueNote}</div>
                          )}
                          {reserveSantas.length > 0 && (
                            <select
                              value={recipient.coveredByReserveId ?? ''}
                              onChange={(e) =>
                                onUpdateGiftStatus(recipient.id, {
                                  coveredByReserveId: e.target.value || null,
                                })
                              }
                              className="block w-full max-w-[210px] px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                            >
                              <option value="">Назначить резерв...</option>
                              {reserveSantas.map((r) => (
                                <option key={r.id} value={r.id}>
                                  {r.nick} ({getHouseName(r.building)})
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ) : (
                        <span className={badge.className}>{badge.label}</span>
                      )}
                    </td>
                    <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        {recipient.giftStatus === 'issue' ? (
                          <button
                            onClick={() =>
                              onUpdateGiftStatus(recipient.id, {
                                giftStatus: 'picked_up',
                                issueNote: null,
                              })
                            }
                            className="px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors"
                          >
                            Вопрос решён
                          </button>
                        ) : (
                          <>
                            {recipient.giftStatus !== 'picked_up' && (
                              <button
                                onClick={() =>
                                  onUpdateGiftStatus(recipient.id, {
                                    giftStatus: 'picked_up',
                                    issueNote: null,
                                  })
                                }
                                className="px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors"
                              >
                                Отметить полученным
                              </button>
                            )}
                            <button
                              onClick={() => {
                                setIssueDraftId(recipient.id);
                                setIssueText('');
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                            >
                              Проблема
                            </button>
                          </>
                        )}
                      </div>

                      {issueDraftId === recipient.id && (
                        <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-left space-y-2 max-w-xs ml-auto">
                          <input
                            type="text"
                            value={issueText}
                            onChange={(e) => setIssueText(e.target.value)}
                            placeholder="Причина (не заказал, не подошёл код)..."
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              onClick={() => setIssueDraftId(null)}
                              className="px-2 py-1 text-xs text-slate-600"
                            >
                              Отмена
                            </button>
                            <button
                              onClick={() => handleReportIssue(recipient.id)}
                              className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 rounded"
                            >
                              Зафиксировать
                            </button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Reserve Santas Pool */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <ShieldAlert className="w-4 h-4 text-orange-600" />
          <h3 className="text-sm font-bold text-slate-900">
            Пул резервных Сант ({reserveSantas.length} чел.)
          </h3>
        </div>
        <p className="text-xs text-slate-600 mb-3">
          Резервные Санты подстраховывают соседа, если его основной Санта заболел, не успел
          оформить заказ на WB/Ozon или возникла проблема с кодом выдачи. При назначении резерва
          бот сразу присылает ему анкету соседа и кнопки заказа.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {reserveSantas.map((r) => {
            const assignedIssues = mainParticipants.filter(
              (m) => m.coveredByReserveId === r.id,
            ).length;
            return (
              <div
                key={r.id}
                className="p-3.5 border border-slate-200 rounded-lg bg-slate-50/50"
              >
                <div className="font-semibold text-sm text-slate-900">{r.nick}</div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {getHouseName(r.building)} · Подстраховок: {assignedIssues}
                </div>
                <div className="text-xs text-slate-600 mt-1.5">{r.wishes}</div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
