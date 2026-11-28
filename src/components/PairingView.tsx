import { useMemo, useState } from 'react';
import { Check, Copy, Eye, Shuffle, X } from 'lucide-react';
import type { EventSettings, Participant } from '../types';
import { getHouseName } from '../lib/houses';

interface PairingViewProps {
  settings: EventSettings;
  participants: Participant[];
  onRunPairing: () => Promise<void>;
}

export function PairingView({ settings, participants, onRunPairing }: PairingViewProps) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSantaId, setSelectedSantaId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const mainParticipants = useMemo(
    () => participants.filter((p) => !p.isReserveSanta),
    [participants],
  );
  const reserveParticipants = useMemo(
    () => participants.filter((p) => p.isReserveSanta),
    [participants],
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
      await onRunPairing();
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
      {/* Pairing Control Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Случайная жеребьёвка по всему двору (/pair)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Алгоритм перемешивает всех участников по 7 домам ул. Подзолкова (без привязки к
            одному дому), исключает выпадение себе и повторы, отделяет {reserveParticipants.length}{' '}
            резервных Сант и сразу рассылает пары тем, кто подключил Telegram или MAX.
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
              : settings.pairedAt
                ? 'Перемешать пары заново'
                : 'Запустить жеребьёвку (/pair)'}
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
          <div className="text-xs text-slate-500">Резервных Сант в запасе</div>
          <div className="mt-1 text-xl font-bold text-slate-900 tabular-nums">
            {reserveParticipants.length} чел.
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
              {mainParticipants.length} участников и сгенерировать коды выдачи формата SNT-XXXX.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                  <th className="py-3 px-4">Санта (даритель)</th>
                  <th className="py-3 px-4">Получатель</th>
                  <th className="py-3 px-4">Канал Санты</th>
                  <th className="py-3 px-4">Код на бирку</th>
                  <th className="py-3 px-4">Пожелания получателя</th>
                  <th className="py-3 px-4 text-right">Сообщения и бирка</th>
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
                      <td className="py-3 px-4 align-top font-mono text-xs font-semibold text-orange-700 tabular-nums whitespace-nowrap">
                        {rec.pickupCode}
                      </td>
                      <td className="py-3 px-4 align-top text-xs text-slate-600 max-w-xs truncate">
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
        )}
      </section>

      {/* Santa Message & Gift Tag Modal */}
      {selectedSanta && selectedRecipient && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Уведомление и бирка для {selectedSanta.nick}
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

            {/* Message to Santa */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Сообщение Санте ({selectedSanta.nick})
                </span>
                <button
                  onClick={() =>
                    copyText(
                      `Тайный Санта! Вы дарите подарок соседу ${selectedRecipient.nick} (${getHouseName(selectedRecipient.building)}, подъезд ${selectedRecipient.entrance}).\nИнтересы: ${selectedRecipient.interests}\nПожелания: ${selectedRecipient.wishes}\nНа бирке напишите: ${selectedRecipient.nick} и код ${selectedRecipient.pickupCode}\nСдать подарок: 20–24 декабря (${settings.pickupLocation}).\nВаш личный код для получения своего подарка 25–27 дек: ${selectedSanta.pickupCode}`,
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
                  <strong>Бирка на подарок:</strong>{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {selectedRecipient.nick} · {selectedRecipient.pickupCode}
                  </span>
                </p>
                <p>
                  <strong>Сдача:</strong> 20–24 декабря · {settings.pickupLocation}
                </p>
              </div>
            </div>

            {/* Gift Tag Preview */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">
                Образец бумажной бирки на коробку
              </div>
              <div className="border-2 border-dashed border-slate-300 rounded-xl p-5 bg-orange-50/30 flex items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">Тайный Санта · Получатель</div>
                  <div className="text-lg font-bold text-slate-900 mt-0.5">
                    {selectedRecipient.nick}
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    {getHouseName(selectedRecipient.building)} · Забрать 25–27 дек
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs text-slate-500">Код выдачи</div>
                  <div className="text-xl font-mono font-bold text-orange-700 tabular-nums mt-0.5">
                    {selectedRecipient.pickupCode}
                  </div>
                </div>
              </div>
            </div>

            {/* Recipient Personal Code */}
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
              Личный код {selectedSanta.nick} для получения собственного подарка 25–27 декабря:{' '}
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {selectedSanta.pickupCode}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
