import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Megaphone,
  PackageCheck,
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

export function PickupDeskView({
  settings,
  participants,
  onAnnouncePvz,
  onUpdateGiftStatus,
  onNavigateToPairing,
}: PickupDeskViewProps) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'issue' | 'ready_for_pickup'>('all');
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
    return {
      all: mainParticipants.length,
      ready_for_pickup: mainParticipants.filter((p) => p.giftStatus === 'ready_for_pickup').length,
      issue: mainParticipants.filter((p) => p.giftStatus === 'issue').length,
      linked: mainParticipants.filter((p) => p.telegramConnected || p.maxConnected).length,
    };
  }, [mainParticipants]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return mainParticipants.filter((p) => {
      if (statusFilter !== 'all' && p.giftStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        p.nick.toLowerCase().includes(q) ||
        getHouseName(p.building).toLowerCase().includes(q) ||
        (p.pickupCode ?? '').toLowerCase().includes(q)
      );
    });
  }, [mainParticipants, statusFilter, query]);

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
      issueNote: issueText.trim() || 'Подарок не найден в ПВЗ ВБ / не сдан вовремя',
    });
    setIssueDraftId(null);
    setIssueText('');
  };

  if (!settings.pairedAt) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <PackageCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
        <h3 className="text-base font-bold text-slate-900">
          Выдача в ПВЗ ВБ откроется после жеребьёвки
        </h3>
        <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
          Сначала проведите жеребьёвку (/pair), чтобы у каждого участника появился код выдачи
          SNT-XXXX.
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
      {/* 1-click Mass PVZ Announcement Card */}
      <section className="bg-white border border-orange-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-orange-700">
              <Megaphone className="w-4 h-4" />
              День выдачи подарков (25 декабря)
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Массовая рассылка в Telegram и MAX: «Подарки уже в ПВЗ ВБ!»
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Не нужно отмечать каждую коробку вручную в ПВЗ. Нажмите кнопку в день старта выдачи
              — бот сразу отправит каждому из {mainParticipants.length} участников (привязано{' '}
              {counts.linked}) сообщение в Telegram/MAX с его личным кодом{' '}
              <span className="font-mono font-semibold">SNT-XXXX</span> и адресом ПВЗ ВБ.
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
                ? 'Повторить рассылку о ПВЗ ВБ'
                : 'Разослать всем: подарки в ПВЗ ВБ'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
          <input
            type="text"
            value={pvzNote}
            onChange={(e) => setPvzNote(e.target.value)}
            placeholder="Необязательная приписка (например: ориентир — стойка справа от входа)"
            className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
          />
          {settings.pvzAnnouncedAt && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
              <CheckCircle2 className="w-4 h-4" />
              Рассылка уже отправлена
            </span>
          )}
        </div>
      </section>

      {/* Search & Issues filter */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Справочник кодов ПВЗ ВБ и разбор проблем
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Быстрая проверка кода на стойке ПВЗ и назначение резервных Сант по жалобам
            </p>
          </div>
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск по коду (4821), @нику или дому..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          {(
            [
              ['all', `Все участники (${counts.all})`],
              ['issue', `Проблемы / жалобы (${counts.issue})`],
              ['ready_for_pickup', `Рассылка ушла (${counts.ready_for_pickup})`],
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

      {/* Codes & Issues Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">Код выдачи</th>
                <th className="py-3 px-4">Получатель (чья коробка)</th>
                <th className="py-3 px-4">Кто дарит (Санта)</th>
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

                return (
                  <tr key={recipient.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 align-top font-mono text-sm font-bold text-orange-700 tabular-nums whitespace-nowrap">
                      {recipient.pickupCode ?? '—'}
                    </td>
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
                    <td className="py-3 px-4 align-top text-xs">
                      {recipient.giftStatus === 'pending' && (
                        <span className="text-slate-600">Ждёт рассылки ПВЗ</span>
                      )}
                      {recipient.giftStatus === 'ready_for_pickup' && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Код отправлен в ТГ/MAX
                        </span>
                      )}
                      {recipient.giftStatus === 'picked_up' && (
                        <span className="text-slate-600 font-medium">Выдан получателю</span>
                      )}
                      {recipient.giftStatus === 'issue' && (
                        <div className="space-y-1.5">
                          <span className="inline-flex items-center gap-1 text-red-700 font-semibold">
                            <AlertCircle className="w-3.5 h-3.5" />
                            Проблема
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
                          <button
                            onClick={() => {
                              setIssueDraftId(recipient.id);
                              setIssueText('');
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            Отметить проблему
                          </button>
                        )}
                      </div>

                      {issueDraftId === recipient.id && (
                        <div className="mt-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-left space-y-2 max-w-xs ml-auto">
                          <input
                            type="text"
                            value={issueText}
                            onChange={(e) => setIssueText(e.target.value)}
                            placeholder="Причина (не дошёл, порвана бирка)..."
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
          Они не участвуют в основном круге, а держат по 1 универсальному подарку на 500 ₽, чтобы
          подстраховать соседа, если его Санта заболеет или не принесёт коробку.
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
