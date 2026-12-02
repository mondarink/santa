import { useMemo, useState } from 'react';
import { Check, Copy, Eye, Shuffle, X } from 'lucide-react';
import type { EventSettings, Participant } from '../types';
import {
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
} from '../lib/houses';

interface PairingViewProps {
  settings: EventSettings;
  participants: Participant[];
  onRunPairing: (district: DistrictId) => Promise<void>;
}

export function PairingView({ settings, participants, onRunPairing }: PairingViewProps) {
  const [activeDistrict, setActiveDistrict] = useState<DistrictId>('svetly');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSantaId, setSelectedSantaId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const districtMeta = getDistrictMeta(activeDistrict);
  const districtPairedAt = settings.districts?.[activeDistrict]?.pairedAt ?? null;

  const districtParticipants = useMemo(
    () => participants.filter((p) => p.district === activeDistrict),
    [participants, activeDistrict],
  );

  const mainParticipants = useMemo(
    () => districtParticipants.filter((p) => !p.isReserveSanta && !p.isExcluded),
    [districtParticipants],
  );
  const orderedCount = useMemo(
    () => mainParticipants.filter((p) => p.giftStatus !== 'pending').length,
    [mainParticipants],
  );
  const byId = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );

  const pairedList = useMemo(
    () => mainParticipants.filter((p) => p.assignedRecipientId && byId.has(p.assignedRecipientId)),
    [mainParticipants, byId],
  );

  const linkedMainCount = useMemo(
    () => mainParticipants.filter((p) => p.telegramConnected || p.maxConnected).length,
    [mainParticipants],
  );

  const selectedSanta = selectedSantaId ? byId.get(selectedSantaId) : undefined;
  const selectedRecipient =
    selectedSanta?.assignedRecipientId ? byId.get(selectedSanta.assignedRecipientId) : undefined;

  const handlePair = async () => {
    setError(null);
    setRunning(true);
    try {
      await onRunPairing(activeDistrict);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка жеребьёвки');
    } finally {
      setRunning(false);
    }
  };

  const copyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="space-y-6">
      {/* District Selector */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2">
        {DISTRICT_IDS.map((d) => {
          const meta = getDistrictMeta(d);
          const count = participants.filter(
            (p) => p.district === d && !p.isReserveSanta && !p.isExcluded,
          ).length;
          const isPaired = Boolean(settings.districts?.[d]?.pairedAt);
          return (
            <button
              key={d}
              type="button"
              onClick={() => {
                setActiveDistrict(d);
                setSelectedSantaId(null);
                setError(null);
              }}
              className={`flex-1 min-w-[200px] flex items-center justify-between gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors ${
                activeDistrict === d
                  ? 'bg-orange-600 text-white'
                  : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <span>{meta.name}</span>
              <span
                className={`font-mono tabular-nums ${
                  activeDistrict === d ? 'text-orange-100' : 'text-slate-500'
                }`}
              >
                {count} чел. · {isPaired ? 'пары есть' : 'ждёт'}
              </span>
            </button>
          );
        })}
      </div>

      {/* Pairing Control Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Жеребьёвка: {districtMeta.name} (/pair)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Круг строится строго внутри района «{districtMeta.shortName}» ({districtMeta.subtitle}),
            не затрагивая другой район. Алгоритм исключает выпадение себе и сразу отправляет анкеты
            в Telegram и MAX.
          </p>
        </div>

        <button
          onClick={handlePair}
          disabled={running || mainParticipants.length < 3}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Shuffle className="w-4 h-4" />
          <span>
            {running
              ? 'Распределение...'
              : districtPairedAt
                ? `Перемешать «${districtMeta.shortName}» заново`
                : `Запустить для «${districtMeta.shortName}»`}
          </span>
        </button>
      </section>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Summary metrics */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Готово к кругу</div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            {mainParticipants.length} чел.
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Получат в Telegram / MAX</div>
          <div className="mt-1 text-xl font-bold text-emerald-700 tabular-nums">
            {linkedMainCount} из {mainParticipants.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Оформлено заказов</div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            {orderedCount} из {mainParticipants.length}
          </div>
        </div>
      </section>

      {/* Pairings Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {pairedList.length === 0 ? (
          <div className="p-12 text-center">
            <Shuffle className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-900">Жеребьёвка ещё не проведена</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Нажмите «Запустить жеребьёвку (/pair)» выше, чтобы распределить{' '}
              {mainParticipants.length} участников и отправить анкеты получателей в Telegram и MAX.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {pairedList.map((santa) => {
                const rec = santa.assignedRecipientId
                  ? byId.get(santa.assignedRecipientId)!
                  : null;
                if (!rec) return null;

                return (
                  <div key={santa.id} className="p-4 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-xs space-y-0.5">
                        <div>
                          <span className="text-slate-500">Санта: </span>
                          <span className="font-bold text-slate-900">{santa.nick}</span>
                          <span className="text-slate-500">
                            {' '}
                            ({getHouseName(santa.building)}, п.{santa.entrance})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Дарит: </span>
                          <span className="font-bold text-slate-900">{rec.nick}</span>
                          <span className="text-slate-500">
                            {' '}
                            ({getHouseName(rec.building)}, п.{rec.entrance})
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedSantaId(santa.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Детали
                      </button>
                    </div>

                    <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 break-words whitespace-pre-wrap">
                      <span className="font-semibold text-slate-600">Пожелания: </span>
                      {rec.wishes}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span
                        className={
                          santa.telegramConnected || santa.maxConnected
                            ? 'text-emerald-700 font-medium'
                            : 'text-amber-700'
                        }
                      >
                        {santa.telegramConnected
                          ? 'Telegram подключён'
                          : santa.maxConnected
                            ? 'MAX подключён'
                            : 'Бот не привязан'}
                      </span>
                      <span className="text-slate-600">
                        {rec.orderMarketplace
                          ? `${rec.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} · ${rec.orderPvzAddress}`
                          : 'Заказ не оформлен'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                    <th className="py-3 px-4">Санта (даритель)</th>
                    <th className="py-3 px-4">Получатель</th>
                    <th className="py-3 px-4">Канал Санты</th>
                    <th className="py-3 px-4">Заказ и ПВЗ</th>
                    <th className="py-3 px-4">Пожелания получателя</th>
                    <th className="py-3 px-4 text-right">Карточка</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {pairedList.map((santa) => {
                    const rec = santa.assignedRecipientId
                      ? byId.get(santa.assignedRecipientId)!
                      : null;
                    if (!rec) return null;

                    return (
                      <tr key={santa.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900">{santa.nick}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            {getHouseName(santa.building)} · Под. {santa.entrance}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900">{rec.nick}</div>
                          <div className="text-xs text-slate-500 tabular-nums">
                            {getHouseName(rec.building)} · Под. {rec.entrance}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top text-xs whitespace-nowrap">
                          {santa.telegramConnected ? (
                            <span className="text-emerald-700 font-medium">Telegram подключён</span>
                          ) : santa.maxConnected ? (
                            <span className="text-emerald-700 font-medium">MAX подключён</span>
                          ) : (
                            <span className="text-amber-700">Не привязан</span>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-xs whitespace-nowrap">
                          {rec.orderMarketplace ? (
                            <div>
                              <span className="font-semibold text-slate-900">
                                {rec.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'}
                              </span>
                              <div className="text-slate-500">{rec.orderPvzAddress}</div>
                            </div>
                          ) : (
                            <span className="text-slate-400">Ещё не заказан</span>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-xs text-slate-600 max-w-sm whitespace-pre-wrap break-words">
                          {rec.wishes}
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <button
                            onClick={() => setSelectedSantaId(santa.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Карточка
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Santa Message & Delivery Card Modal */}
      {selectedSanta && selectedRecipient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Карточка пары для {selectedSanta.nick}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Сообщение отправляется в Telegram или MAX после нажатия /pair
                </p>
              </div>
              <button
                onClick={() => setSelectedSantaId(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Закрыть окно"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Сообщение Санте ({selectedSanta.nick})
                </span>
                <button
                  onClick={() =>
                    copyText(
                      `Тайный Санта! Вы дарите подарок соседу ${selectedRecipient.nick} (${getHouseName(selectedRecipient.building)}, подъезд ${selectedRecipient.entrance}).\nИнтересы: ${selectedRecipient.interests}\nПожелания: ${selectedRecipient.wishes}\nЗакажите подарок (800–1000 ₽) до 21 декабря (доставка до 27 дек) на WB (${getDistrictPvzSummary('wb', selectedRecipient.district)}) или Ozon (${getDistrictPvzSummary('ozon', selectedRecipient.district)}) — выбирайте ПВЗ без ваших личных покупок, чтобы сотрудник не выдал всё сразу, и отметьте «Я заказал подарок» в боте или на santa.cuddle.su (без этого ваш подарок не откроется, а 24 дек в 20:00 не заказавшие исключаются с переносом подарков).`,
                      'santa-msg',
                    )
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-orange-600 hover:text-orange-700"
                >
                  {copiedId === 'santa-msg' ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Скопировано
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Копировать
                    </>
                  )}
                </button>
              </div>
              <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1.5 leading-relaxed">
                <p>
                  Вы дарите подарок соседу <strong>{selectedRecipient.nick}</strong> (
                  {getHouseName(selectedRecipient.building)}, подъезд {selectedRecipient.entrance}).
                </p>
                <p>
                  <strong>Интересы:</strong> {selectedRecipient.interests}
                </p>
                <p>
                  <strong>Пожелания:</strong> {selectedRecipient.wishes}
                </p>
                <p>
                  <strong>Способ вручения ({getDistrictMeta(selectedRecipient.district).shortName}):</strong> заказ до 21 дек на WB ({getDistrictPvzSummary('wb', selectedRecipient.district)})
                  или Ozon ({getDistrictPvzSummary('ozon', selectedRecipient.district)}) + отметка «Я заказал» и код выдачи в выбранный день.
                </p>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-1">
              <div>
                <strong>Текущий статус заказа:</strong>{' '}
                {selectedRecipient.orderMarketplace
                  ? `${selectedRecipient.orderMarketplace === 'ozon' ? 'Ozon' : 'Wildberries'} · ${selectedRecipient.orderPvzAddress}`
                  : 'Ещё не оформлен'}
              </div>
              {selectedRecipient.pickupDayLabel && (
                <div>
                  <strong>Выбранный день получения:</strong> {selectedRecipient.pickupDayLabel}
                </div>
              )}
              {selectedRecipient.pickupCodeText && (
                <div>
                  <strong>Переданный код выдачи:</strong>{' '}
                  <span className="font-mono font-semibold">{selectedRecipient.pickupCodeText}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
