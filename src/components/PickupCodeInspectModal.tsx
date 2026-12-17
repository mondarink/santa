import { useEffect, useState, type ChangeEvent } from 'react';
import { Check, Copy, ImagePlus, Maximize2, QrCode, Send, X } from 'lucide-react';
import type { AdminStateResponse, Participant } from '../types';

interface PickupCodeInspectModalProps {
  recipient: Participant | null;
  santa?: Participant | null;
  adminToken: string;
  onClose: () => void;
  onUploaded?: (next: AdminStateResponse) => void;
}

interface PickupQrPayload {
  recipientId: string;
  nick: string;
  giftStatus: string;
  marketplace: 'wb' | 'ozon' | string | null;
  pvzAddress: string | null;
  codeText: string | null;
  qrImage: string | null;
  cardImage?: string | null;
  submittedAt: string | null;
  unlockedAt: string | null;
}

async function compressAdminQrImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Файл не похож на изображение.'));
      img.onload = () => {
        const maxWidth = 1080;
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function PickupCodeInspectModal({
  recipient,
  santa,
  adminToken,
  onClose,
  onUploaded,
}: PickupCodeInspectModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [payload, setPayload] = useState<PickupQrPayload | null>(null);
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'raw' | 'card'>('raw');
  const [fullscreen, setFullscreen] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploadCodeText, setUploadCodeText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  useEffect(() => {
    if (!recipient) {
      setPayload(null);
      setError(null);
      setLoading(false);
      setViewMode('raw');
      setFullscreen(false);
      setUploadPreview(null);
      setUploadCodeText('');
      setUploadMsg(null);
      setUploadErr(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    setPayload(null);
    setViewMode('raw');
    setFullscreen(false);
    setUploadPreview(null);
    setUploadCodeText('');
    setUploadMsg(null);
    setUploadErr(null);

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
  const cardImage = payload?.cardImage ?? null;
  const activePreviewImage = viewMode === 'card' && cardImage ? cardImage : qrImage || cardImage;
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
      : recipient.freshCodeRequestedAt
        ? 'Запрошен свежий код'
        : isUnlocked
          ? 'Код открыт получателю'
          : qrImage || codeText
            ? 'Код в сейфе (ждёт открытия)'
            : 'Ожидает скрин QR от Санты';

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

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadErr(null);
    setUploadMsg(null);
    try {
      const compressed = await compressAdminQrImage(file);
      setUploadPreview(compressed);
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Не удалось обработать картинку.');
    }
  };

  const handleAdminUpload = async () => {
    if (!uploadPreview || uploading) return;
    setUploading(true);
    setUploadErr(null);
    setUploadMsg(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/upload-qr`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            qrImage: uploadPreview,
            codeText: uploadCodeText.trim() || null,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Не удалось загрузить скриншот.');
      }
      // Refresh payload from server so both normalized qrImage and rendered cardImage are shown
      const refreshRes = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/pickup-qr`,
        { headers: { Authorization: `Bearer ${adminToken}` } },
      );
      if (refreshRes.ok) {
        const refreshed = await refreshRes.json();
        setPayload(refreshed as PickupQrPayload);
      } else {
        setPayload((prev) => ({
          recipientId: recipient.id,
          nick: recipient.nick,
          giftStatus: data.mode === 'escrow_pending' ? 'pickup_day_chosen' : 'code_sent',
          marketplace: prev?.marketplace ?? recipient.orderMarketplace ?? null,
          pvzAddress: prev?.pvzAddress ?? recipient.orderPvzAddress ?? null,
          codeText: uploadCodeText.trim() || null,
          qrImage: uploadPreview,
          cardImage: null,
          submittedAt: new Date().toISOString(),
          unlockedAt: data.mode === 'escrow_pending' ? null : new Date().toISOString(),
        }));
      }
      setUploadPreview(null);
      setUploadCodeText('');
      setUploadMsg(
        data.mode === 'escrow_pending'
          ? `Скриншот сохранён в сейф (${data.submittedCount}/${data.totalCount}).`
          : 'Скриншот загружен и сразу отправлен получателю!',
      );
      if (data.state && onUploaded) {
        onUploaded(data.state as AdminStateResponse);
      }
    } catch (err) {
      setUploadErr(err instanceof Error ? err.message : 'Ошибка загрузки.');
    } finally {
      setUploading(false);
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
                {santa ? `Скрин для ${recipient.nick} (от ${santa.nick})` : `Скрин для ${recipient.nick}`}
              </span>
            </div>
            <div className="text-xs text-slate-500">
              {mpLabel && pvzAddress ? `${mpLabel} · ${pvzAddress} · ` : ''}
              <span className={isUnlocked ? 'text-emerald-700 font-semibold' : 'text-orange-700 font-semibold'}>
                {stateLabel}
              </span>
              {santa ? ` · загрузил(а) Санта ${santa.nick}` : ''}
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
          <div className="py-8 text-center text-xs text-slate-500">
            Загружаем скриншот от Санты...
          </div>
        )}

        {error && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {error}
          </div>
        )}

        {!loading && !error && activePreviewImage && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {qrImage && cardImage ? (
                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => setViewMode('raw')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      viewMode === 'raw' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Оригинал от Санты
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('card')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      viewMode === 'card' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    Талон в боте
                  </button>
                </div>
              ) : (
                <div className="text-xs font-semibold text-slate-700">
                  {viewMode === 'card' || !qrImage
                    ? 'Итоговый талон (цифры без скриншота):'
                    : 'Скриншот QR / штрих-кода от Санты:'}
                </div>
              )}

              <button
                type="button"
                onClick={() => setFullscreen(true)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5 text-orange-600" />
                Во весь экран
              </button>
            </div>

            <div className="p-2 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-center">
              <img
                src={activePreviewImage}
                alt={`QR / скриншот выдачи для ${recipient.nick}`}
                onClick={() => setFullscreen(true)}
                className="max-h-[45vh] w-auto max-w-full rounded-lg object-contain bg-white cursor-zoom-in"
              />
            </div>
          </div>
        )}

        {fullscreen && activePreviewImage && (
          <div
            className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-between p-4"
            onClick={() => setFullscreen(false)}
          >
            <div
              className="w-full max-w-3xl flex items-center justify-between text-white gap-3"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-xs sm:text-sm font-bold truncate">
                {santa ? `Санта ${santa.nick} → ${recipient.nick}` : recipient.nick} ·{' '}
                {viewMode === 'card' ? 'Талон в боте' : 'Оригинал от Санты'}
              </span>
              <button
                type="button"
                onClick={() => setFullscreen(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-slate-900 bg-white rounded-lg"
              >
                <X className="w-4 h-4" />
                Закрыть
              </button>
            </div>
            <div
              className="flex-1 w-full flex items-center justify-center overflow-auto my-2"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={activePreviewImage}
                alt={`Скриншот для ${recipient.nick}`}
                className="max-h-[85vh] max-w-full w-auto object-contain rounded-lg bg-white p-1"
              />
            </div>
          </div>
        )}

        {!loading && !error && !qrImage && !codeText && (
          <div className="py-5 text-center text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl">
            Санта ещё не загрузил свежий скриншот. Если он прислал картинку вам в личку — загрузите её ниже:
          </div>
        )}

        {!loading && !error && !qrImage && codeText && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
            Санта отправил только цифры кода без скриншота QR/штрих-кода. Лучше попросить скриншот или загрузить его ниже.
          </div>
        )}

        {recipient.giftStatus !== 'picked_up' && (
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <div className="text-xs font-bold text-slate-900">
              Загрузить / заменить скриншот вручную (за {santa?.nick || 'Санту'})
            </div>

            {uploadMsg && (
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
                {uploadMsg}
              </div>
            )}
            {uploadErr && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
                {uploadErr}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer transition-colors">
                <ImagePlus className="w-4 h-4 text-orange-600" />
                <span>{uploadPreview ? 'Выбрать другое фото' : 'Выбрать скриншот QR'}</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </label>
              {uploadPreview && (
                <button
                  type="button"
                  onClick={() => setUploadPreview(null)}
                  className="text-xs text-red-600 hover:underline"
                >
                  Убрать
                </button>
              )}
            </div>

            {uploadPreview && (
              <div className="space-y-2">
                <img
                  src={uploadPreview}
                  alt="Предпросмотр загружаемого QR"
                  className="max-h-48 w-auto max-w-full rounded-lg border border-slate-200 object-contain bg-white"
                />
                <input
                  type="text"
                  value={uploadCodeText}
                  onChange={(e) => setUploadCodeText(e.target.value)}
                  placeholder="Цифры кода (необязательно)"
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleAdminUpload()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-bold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  {uploading ? 'Отправляем...' : `Сохранить и отправить для ${recipient.nick}`}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
