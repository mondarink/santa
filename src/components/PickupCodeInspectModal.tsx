import { useEffect, useState } from 'react';
import { Check, Copy, QrCode, X } from 'lucide-react';
import type { Participant } from '../types';

interface PickupCodeInspectModalProps {
  recipient: Participant | null;
  santa?: Participant | null;
  adminToken: string;
  onClose: () => void;
}

interface PickupQrPayload {
  recipientId: string;
  nick: string;
  giftStatus: string;
  marketplace: 'wb' | 'ozon' | string | null;
  pvzAddress: string | null;
  codeText: string | null;
  qrImage: string | null;
  submittedAt: string | null;
  unlockedAt: string | null;
}

export function PickupCodeInspectModal({
  recipient,
  santa,
  adminToken,
  onClose,
}: PickupCodeInspectModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<PickupQrPayload | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!recipient) {
      setPayload(null);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setPayload(null);

    fetch(`/api/admin/participants/${encodeURIComponent(recipient.id)}/pickup-qr`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Не удалось загрузить код и скриншот.');
        }
        if (!cancelled) {
          setPayload(data as PickupQrPayload);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Ошибка загрузки.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [recipient, adminToken]);

  if (!recipient) return null;

  const codeText = payload?.codeText ?? recipient.pickupCodeText;
  const qrImage = payload?.qrImage ?? null;
  const mpLabel =
    (payload?.marketplace ?? recipient.orderMarketplace) === 'ozon'
      ? 'Ozon'
      : (payload?.marketplace ?? recipient.orderMarketplace) === 'wb'
        ? 'Wildberries'
        : null;
  const pvzAddress = payload?.pvzAddress ?? recipient.orderPvzAddress;

  const isUnlocked = Boolean(
    recipient.waveUnlockedAt ||
      recipient.giftStatus === 'code_sent' ||
      recipient.giftStatus === 'picked_up',
  );
  const stateLabel =
    recipient.giftStatus === 'picked_up'
      ? 'Подарок получен'
      : isUnlocked
        ? 'Код открыт получателю'
        : 'Код в сейфе (ждёт открытия)';

  const handleCopyCode = async () => {
    if (!codeText) return;
    try {
      await navigator.clipboard.writeText(codeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-4 sm:p-6 space-y-4 shadow-xl max-h-[92vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-900">
              <QrCode className="w-4 h-4 text-orange-600 shrink-0" />
              <span className="truncate">
                {santa ? `${santa.nick} → ${recipient.nick}` : `Для ${recipient.nick}`}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {mpLabel && pvzAddress ? `${mpLabel} · ${pvzAddress} · ` : ''}
              <span className={isUnlocked ? 'text-emerald-700 font-semibold' : 'text-orange-700 font-semibold'}>
                {stateLabel}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
            aria-label="Закрыть окно"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {codeText && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium text-slate-500">Код выдачи (цифры)</div>
              <div className="mt-0.5 text-xl font-mono font-bold text-slate-900 tracking-wide tabular-nums select-all">
                {codeText}
              </div>
            </div>
            <button
              type="button"
              onClick={handleCopyCode}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Скопировано
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Копировать
                </>
              )}
            </button>
          </div>
        )}

        {loading && (
          <div className="py-10 text-center text-xs text-slate-500">
            Загружаем скриншот от Санты...
          </div>
        )}

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {error}
          </div>
        )}

        {!loading && !error && qrImage && (
          <div className="space-y-1.5">
            <div className="text-xs font-semibold text-slate-700">
              Скриншот QR / штрих-кода, который прислал Санта:
            </div>
            <div className="p-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center">
              <img
                src={qrImage}
                alt={`QR / скриншот выдачи для ${recipient.nick}`}
                className="max-h-[60vh] w-auto max-w-full rounded-lg object-contain bg-white"
              />
            </div>
          </div>
        )}

        {!loading && !error && !qrImage && !codeText && (
          <div className="py-8 text-center text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl">
            Санта ещё не загрузил код или скриншот выдачи.
          </div>
        )}

        {!loading && !error && !qrImage && codeText && (
          <div className="text-xs text-slate-500">
            Санта отправил только цифры кода без скриншота QR.
          </div>
        )}
      </div>
    </div>
  );
}
