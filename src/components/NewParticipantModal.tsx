import { useState } from 'react';
import { X } from 'lucide-react';
import type { MessengerChannel } from '../types';
import { getMaxEntrances, YARD_HOUSES } from '../lib/houses';

interface NewParticipantModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    nick: string;
    building: number;
    entrance: number;
    interests: string;
    wishes: string;
    isReserveSanta: boolean;
    preferredMessenger: MessengerChannel;
    consentGiven: boolean;
  }) => Promise<void>;
}

export function NewParticipantModal({ open, onClose, onSubmit }: NewParticipantModalProps) {
  const [nick, setNick] = useState('');
  const [building, setBuilding] = useState(1);
  const [entrance, setEntrance] = useState(1);
  const [interests, setInterests] = useState('');
  const [wishes, setWishes] = useState('');
  const [preferredMessenger, setPreferredMessenger] = useState<MessengerChannel>('telegram');
  const [isReserveSanta, setIsReserveSanta] = useState(false);
  const [consentGiven, setConsentGiven] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const maxEntrances = getMaxEntrances(building);

  const handleBuildingChange = (nextBuilding: number) => {
    setBuilding(nextBuilding);
    const nextMax = getMaxEntrances(nextBuilding);
    if (entrance > nextMax) {
      setEntrance(1);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await onSubmit({
        nick,
        building,
        entrance,
        interests,
        wishes,
        isReserveSanta,
        preferredMessenger,
        consentGiven,
      });
      setNick('');
      setInterests('');
      setWishes('');
      setIsReserveSanta(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка добавления анкеты');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6 shadow-xl">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Новая анкета участника</h3>
            <p className="text-xs text-slate-500">Только ник, дом, подъезд, мессенджер и пожелания</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Закрыть"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Имя или @ник</label>
              <input
                type="text"
                required
                value={nick}
                onChange={(e) => setNick(e.target.value)}
                placeholder="Анна Ивановна или @nick"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Дом</label>
              <select
                value={building}
                onChange={(e) => handleBuildingChange(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                {YARD_HOUSES.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Подъезд</label>
              <select
                value={entrance}
                onChange={(e) => setEntrance(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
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
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Куда слать уведомления
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['telegram', 'Telegram'],
                  ['max', 'MAX (max.ru)'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPreferredMessenger(val)}
                  className={`py-2 px-3 text-xs font-semibold rounded-lg border transition-colors ${
                    preferredMessenger === val
                      ? 'border-orange-500 bg-orange-50 text-orange-800'
                      : 'border-slate-300 bg-white text-slate-600'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Интересы</label>
            <input
              type="text"
              required
              value={interests}
              onChange={(e) => setInterests(e.target.value)}
              placeholder="Чай, кофе, книги, свечи..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Пожелания</label>
            <textarea
              rows={2}
              required
              value={wishes}
              onChange={(e) => setWishes(e.target.value)}
              placeholder="Что хочется или на что аллергия"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={isReserveSanta}
              onChange={(e) => setIsReserveSanta(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-orange-600"
            />
            <span>Записать как резервного Санту (на подстраховку)</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={consentGiven}
              onChange={(e) => setConsentGiven(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-orange-600"
            />
            <span>Согласие на участие и удаление данных после 28 декабря</span>
          </label>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Отмена
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
            >
              {saving ? 'Сохранение...' : 'Добавить участника'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
