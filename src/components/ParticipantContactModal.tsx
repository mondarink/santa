import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
import type { MessengerChannel, Participant } from '../types';

export interface TelegramLinkInfo {
  url: string | null;
  label: string;
  isExactUsername: boolean;
  isIdFallback: boolean;
  isNickGuess: boolean;
}

export function getTelegramLinkInfo(p: Participant): TelegramLinkInfo {
  const realUname = p.telegramUsername?.trim().replace(/^@/, '') || '';
  if (realUname && /^[a-zA-Z0-9_]{3,64}$/.test(realUname)) {
    return {
      url: `https://t.me/${encodeURIComponent(realUname)}`,
      label: `@${realUname}`,
      isExactUsername: true,
      isIdFallback: false,
      isNickGuess: false,
    };
  }

  const nickClean = p.nick.trim().replace(/^@/, '');
  const nickLooksLikeTgHandle =
    p.nick.trim().startsWith('@') && /^[a-zA-Z0-9_]{4,32}$/.test(nickClean);

  if (p.telegramConnected && nickLooksLikeTgHandle) {
    return {
      url: `https://t.me/${encodeURIComponent(nickClean)}`,
      label: `@${nickClean}`,
      isExactUsername: false,
      isIdFallback: false,
      isNickGuess: true,
    };
  }

  if (p.telegramConnected && p.telegramChatId && /^-?\d+$/.test(p.telegramChatId)) {
    return {
      url: `tg://user?id=${p.telegramChatId}`,
      label: `ID ${p.telegramChatId}`,
      isExactUsername: false,
      isIdFallback: true,
      isNickGuess: false,
    };
  }

  if (nickLooksLikeTgHandle) {
    return {
      url: `https://t.me/${encodeURIComponent(nickClean)}`,
      label: `@${nickClean}`,
      isExactUsername: false,
      isIdFallback: false,
      isNickGuess: true,
    };
  }

  return {
    url: null,
    label: '',
    isExactUsername: false,
    isIdFallback: false,
    isNickGuess: false,
  };
}

interface ParticipantContactButtonsProps {
  participant: Participant;
  onOpenContact: (participant: Participant) => void;
  compact?: boolean;
}

export function ParticipantContactButtons({
  participant,
  onOpenContact,
  compact = false,
}: ParticipantContactButtonsProps) {
  const tgInfo = getTelegramLinkInfo(participant);
  const hasBot = participant.telegramConnected || participant.maxConnected;

  return (
    <div className="inline-flex flex-wrap items-center gap-1">
      {tgInfo.url && (
        <a
          href={tgInfo.url}
          target="_blank"
          rel="noopener noreferrer"
          title={
            tgInfo.isExactUsername
              ? `Открыть Telegram ${tgInfo.label}`
              : tgInfo.isIdFallback
                ? 'Открыть профиль Telegram по ID (если нет @username, может потребоваться карточка в ваш ТГ)'
                : `Открыть Telegram по нику анкеты ${tgInfo.label}`
          }
          className={`inline-flex items-center gap-1 rounded-md border font-semibold transition-colors whitespace-nowrap ${
            compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-xs'
          } ${
            tgInfo.isExactUsername || participant.telegramConnected
              ? 'border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100'
              : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
          }`}
        >
          <ExternalLink className="w-3 h-3 shrink-0" />
          <span>ТГ</span>
        </a>
      )}

      {hasBot ? (
        <button
          type="button"
          onClick={() => onOpenContact(participant)}
          title={
            participant.maxConnected && !participant.telegramConnected
              ? 'Написать участнику через MAX-бота (и посмотреть профиль MAX)'
              : 'Написать участнику через бота (Telegram / MAX)'
          }
          className={`inline-flex items-center gap-1 rounded-md border font-semibold transition-colors whitespace-nowrap ${
            compact ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-1 text-xs'
          } ${
            participant.maxConnected && !participant.telegramConnected
              ? 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
              : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
          }`}
        >
          <MessageSquare className="w-3 h-3 shrink-0" />
          <span>{participant.maxConnected && !participant.telegramConnected ? 'MAX' : 'Бот'}</span>
        </button>
      ) : (
        !tgInfo.url && (
          <span className="text-[11px] text-slate-400 whitespace-nowrap">нет бота</span>
        )
      )}

      {participant.botBlockedAt && (
        <span
          title={
            participant.botBlockedReason
              ? `Бот ${participant.botBlockedChannel === 'max' ? 'MAX' : 'Telegram'} заблокирован: ${participant.botBlockedReason}`
              : `Бот ${participant.botBlockedChannel === 'max' ? 'MAX' : 'Telegram'} заблокирован`
          }
          className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-red-200 bg-red-50 text-red-700 text-[10px] font-bold whitespace-nowrap"
        >
          Бот заблокирован
        </span>
      )}

      {participant.emergencyPhone && (
        <a
          href={`tel:${participant.emergencyPhone.replace(/[^\d+]/g, '')}`}
          title="Экстренный телефон для организатора"
          className="inline-flex items-center px-1.5 py-0.5 rounded-md border border-amber-200 bg-amber-50 text-amber-800 text-[10px] font-semibold whitespace-nowrap hover:bg-amber-100"
        >
          Экстр. тел.: {participant.emergencyPhone}
        </a>
      )}
    </div>
  );
}

interface ParticipantContactModalProps {
  participant: Participant | null;
  adminToken: string;
  onClose: () => void;
}

const QUICK_PRESETS = [
  {
    label: 'Связаться с @mondarink',
    text: 'Здравствуйте! С вами хочет связаться организатор Тайного Санты (@mondarink). Напишите мне, пожалуйста, в личку или в дворовый чат.',
  },
  {
    label: 'Напомнить про заказ',
    text: 'Напоминание от организатора: не забудьте оформить подарок для вашего подопечного и нажать «Я заказал» в боте.',
  },
  {
    label: 'Срочно про код выдачи',
    text: 'Здравствуйте! У вашего получателя не подошёл старый код. Откройте, пожалуйста, «Кому я дарю» → «Отправить код» в боте и пришлите свежий сегодняшний скриншот QR / штрих-кода.',
  },
];

export function ParticipantContactModal({
  participant,
  adminToken,
  onClose,
}: ParticipantContactModalProps) {
  const [channel, setChannel] = useState<MessengerChannel>('telegram');
  const [text, setText] = useState(QUICK_PRESETS[0].text);
  const [sending, setSending] = useState(false);
  const [sendingCard, setSendingCard] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!participant) return;
    if (participant.preferredMessenger === 'max' && participant.maxConnected) {
      setChannel('max');
    } else if (participant.telegramConnected) {
      setChannel('telegram');
    } else if (participant.maxConnected) {
      setChannel('max');
    }
    setText(QUICK_PRESETS[0].text);
    setStatusMsg(null);
  }, [participant]);

  if (!participant) return null;

  const tgInfo = getTelegramLinkInfo(participant);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/admin/participants/${participant.id}/message`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ channel, text: text.trim() }),
      });
      const data = (await res.json()) as { ok?: boolean; channel?: string; error?: string };
      if (!res.ok || !data.ok) {
        setStatusMsg({
          ok: false,
          text: data.error || 'Не удалось доставить сообщение.',
        });
      } else {
        setStatusMsg({
          ok: true,
          text: `Сообщение отправлено через ${data.channel === 'max' ? 'MAX' : 'Telegram'}-бота.`,
        });
      }
    } catch {
      setStatusMsg({ ok: false, text: 'Ошибка сети при отправке.' });
    } finally {
      setSending(false);
    }
  };

  const handleSendTgCard = async () => {
    setSendingCard(true);
    setStatusMsg(null);
    try {
      const res = await fetch(`/api/admin/participants/${participant.id}/tg-card`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setStatusMsg({
          ok: false,
          text: data.error || 'Не удалось отправить карточку в ваш Telegram.',
        });
      } else {
        setStatusMsg({
          ok: true,
          text: 'Карточка с кликабельной ссылкой на профиль отправлена в ваш Telegram-чат организатора.',
        });
      }
    } catch {
      setStatusMsg({ ok: false, text: 'Ошибка сети при отправке карточки.' });
    } finally {
      setSendingCard(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 truncate">
              Связь с участником {participant.nick}
            </h3>
            <p className="text-xs text-slate-500">
              {participant.telegramConnected && participant.maxConnected
                ? 'Подключены Telegram и MAX'
                : participant.telegramConnected
                  ? 'Подключён Telegram-бот'
                  : participant.maxConnected
                    ? 'Подключён MAX-бот'
                    : 'Бот пока не привязан'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть окно"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Direct Profile Links */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
              <div className="font-semibold text-slate-800 flex items-center justify-between">
                <span>Telegram</span>
                {participant.telegramUsername && (
                  <span className="font-mono text-sky-700">@{participant.telegramUsername}</span>
                )}
              </div>
              {tgInfo.url ? (
                <div className="space-y-1.5">
                  <a
                    href={tgInfo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Открыть в Telegram ({tgInfo.label})
                  </a>
                  {participant.telegramConnected && (
                    <button
                      type="button"
                      onClick={handleSendTgCard}
                      disabled={sendingCard}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-sky-800 bg-sky-100/80 hover:bg-sky-100 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      {sendingCard ? 'Отправка...' : 'Прислать ссылку в мой ТГ'}
                    </button>
                  )}
                </div>
              ) : (
                <p className="text-slate-500">
                  Telegram не подключён и @ник не похож на username.
                </p>
              )}
            </div>

            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
              <div className="font-semibold text-slate-800 flex items-center justify-between">
                <span>Мессенджер MAX</span>
                {participant.maxConnected && (
                  <span className="text-[11px] text-emerald-700 font-semibold">Подключён</span>
                )}
              </div>
              {participant.maxDisplayName ? (
                <div className="text-slate-800 font-medium">
                  Имя в MAX: <span className="font-semibold">{participant.maxDisplayName}</span>
                </div>
              ) : null}
              <p className="text-[11px] text-slate-500 leading-relaxed">
                MAX не выдаёт ботам публичную ссылку <span className="font-mono">max.ru/u/...</span>{' '}
                на личку — написать напрямую можно ниже через MAX-бота или найти по имени в общем
                чате.
              </p>
            </div>
          </div>

          {/* Direct Message Form via Bot */}
          {(participant.telegramConnected || participant.maxConnected) && (
            <form onSubmit={handleSendMessage} className="space-y-3 border-t border-slate-200 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-800">
                  Написать через бота от имени организатора
                </label>
                {participant.telegramConnected && participant.maxConnected && (
                  <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setChannel('telegram')}
                      className={`px-2.5 py-1 rounded-md font-medium ${
                        channel === 'telegram'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      Telegram
                    </button>
                    <button
                      type="button"
                      onClick={() => setChannel('max')}
                      className={`px-2.5 py-1 rounded-md font-medium ${
                        channel === 'max'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600'
                      }`}
                    >
                      MAX
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {QUICK_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setText(preset.text)}
                    className="px-2 py-1 text-[11px] font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <textarea
                rows={3}
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={1000}
                placeholder="Текст сообщения участнику..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
              />

              {statusMsg && (
                <div
                  className={`p-2.5 rounded-lg text-xs flex items-center gap-1.5 ${
                    statusMsg.ok
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}
                >
                  {statusMsg.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                  <span>{statusMsg.text}</span>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Закрыть
                </button>
                <button
                  type="submit"
                  disabled={sending || !text.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-xl transition-colors disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sending
                    ? 'Отправка...'
                    : `Отправить в ${channel === 'max' ? 'MAX' : 'Telegram'}`}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
