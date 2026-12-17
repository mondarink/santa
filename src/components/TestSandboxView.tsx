import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Clock,
  ExternalLink,
  FlaskConical,
  KeyRound,
  Link2,
  Package,
  Play,
  Plus,
  RefreshCw,
  ShoppingBag,
  Shuffle,
  Trash2,
  Unlink,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { AdminStateResponse, Participant, WaveVoteChoice } from '../types';
import {
  DISTRICT_IDS,
  type DistrictId,
  formatWaveDayLabel,
  getDistrictMeta,
  getHouseName,
} from '../lib/houses';

interface TestNotificationRow {
  id: string;
  participantId: string;
  participantNick: string;
  channel: 'telegram' | 'max';
  title: string;
  body: string;
  deliveryStatus: string;
  createdAt: string;
}

interface TestSandboxViewProps {
  participants: Participant[];
  adminToken: string;
  telegramBotEnabled: boolean;
  telegramBotUsername: string | null;
  maxBotEnabled: boolean;
  maxBotUsername: string | null;
  adminTelegramConfigured: boolean;
  onStateUpdated: (next: AdminStateResponse) => void;
}

const GIFT_STATUS_RU: Record<string, string> = {
  pending: 'Ожидает заказа',
  ordered: 'Заказан',
  arrived_pvz: 'Приехал в ПВЗ',
  pickup_day_chosen: 'День зафиксирован',
  code_sent: 'Код открыт',
  picked_up: 'Получен',
  issue: 'Проблема / жалоба',
  ready_for_pickup: 'Готов к выдаче',
};

const DELIVERY_STATUS_RU: Record<string, string> = {
  sent: 'доставлено в мессенджер',
  sent_telegram: 'доставлено в TG',
  sent_max: 'доставлено в MAX',
  queued_or_mock: 'только в логе (бот не привязан / без токена)',
  skipped_no_token: 'бот не настроен (.env)',
  failed: 'ошибка отправки',
};

export function TestSandboxView({
  participants,
  adminToken,
  telegramBotEnabled,
  telegramBotUsername,
  maxBotEnabled,
  maxBotUsername,
  adminTelegramConfigured,
  onStateUpdated,
}: TestSandboxViewProps) {
  const [seedDistrict, setSeedDistrict] = useState<DistrictId>('svetly');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [notifications, setNotifications] = useState<TestNotificationRow[]>([]);
  const [loadingNotifs, setLoadingNotifs] = useState(false);
  const [codeInputs, setCodeInputs] = useState<Record<string, string>>({});
  const [manualChatOpen, setManualChatOpen] = useState<Record<string, boolean>>({});
  const [manualTgChat, setManualTgChat] = useState<Record<string, string>>({});
  const [manualMaxChat, setManualMaxChat] = useState<Record<string, string>>({});

  const testParticipants = useMemo(
    () => participants.filter((p) => Boolean(p.isTest)),
    [participants],
  );
  const realLinkedParticipants = useMemo(
    () =>
      participants.filter(
        (p) => !p.isTest && (p.telegramConnected || p.maxConnected),
      ),
    [participants],
  );
  const allById = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );

  const testWaves = useMemo(() => {
    const groups = new Map<string, Participant[]>();
    for (const p of testParticipants) {
      if (!p.waveGroupId) continue;
      const list = groups.get(p.waveGroupId) ?? [];
      list.push(p);
      groups.set(p.waveGroupId, list);
    }
    return Array.from(groups.entries()).map(([waveId, members]) => {
      const byId = new Map(members.map((m) => [m.id, m]));
      const ordered: Participant[] = [];
      const seen = new Set<string>();
      let cur: Participant | undefined = members.find((m) => !m.isExcluded) ?? members[0];
      while (cur && !seen.has(cur.id)) {
        ordered.push(cur);
        seen.add(cur.id);
        cur = cur.assignedRecipientId ? byId.get(cur.assignedRecipientId) : undefined;
      }
      for (const m of members) {
        if (!seen.has(m.id)) ordered.push(m);
      }
      const active = ordered.filter((m) => !m.isExcluded);
      const arrivedCount = active.filter((m) =>
        ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up'].includes(m.giftStatus),
      ).length;
      const submittedCount = active.filter(
        (m) =>
          Boolean(m.waveCodeSubmittedAt) ||
          m.giftStatus === 'code_sent' ||
          m.giftStatus === 'picked_up',
      ).length;
      const unlocked =
        active.length > 0 &&
        active.every(
          (m) => Boolean(m.waveUnlockedAt) || m.giftStatus === 'code_sent' || m.giftStatus === 'picked_up',
        );
      const agreedDate = ordered.find((m) => m.waveAgreedDate)?.waveAgreedDate ?? null;
      const day1Date = ordered.find((m) => m.waveDay1Date)?.waveDay1Date ?? null;
      const day2Date = ordered.find((m) => m.waveDay2Date)?.waveDay2Date ?? null;
      const day3Date = ordered.find((m) => m.waveDay3Date)?.waveDay3Date ?? null;
      return {
        waveId,
        members: ordered,
        activeCount: active.length,
        arrivedCount,
        submittedCount,
        unlocked,
        agreedDate,
        day1Date,
        day2Date,
        day3Date,
      };
    });
  }, [testParticipants]);

  const fetchNotifications = useCallback(async () => {
    setLoadingNotifs(true);
    try {
      const res = await fetch('/api/admin/test/notifications', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { notifications?: TestNotificationRow[] };
        setNotifications(data.notifications ?? []);
      }
    } finally {
      setLoadingNotifs(false);
    }
  }, [adminToken]);

  useEffect(() => {
    void fetchNotifications();
  }, [fetchNotifications]);

  const postTestEndpoint = async (
    key: string,
    url: string,
    body: Record<string, unknown>,
    successMsg?: string,
  ) => {
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeedback({ ok: false, text: data.error || 'Не удалось выполнить действие.' });
        return;
      }
      if (data.state) {
        onStateUpdated(data.state as AdminStateResponse);
      } else if (data.participants && data.settings) {
        onStateUpdated(data as AdminStateResponse);
      }
      if (Array.isArray(data.notifications)) {
        setNotifications(data.notifications as TestNotificationRow[]);
      } else {
        await fetchNotifications();
      }
      if (successMsg) {
        setFeedback({ ok: true, text: successMsg });
      } else if (Array.isArray(data.result?.summary) && data.result.summary.length > 0) {
        setFeedback({ ok: true, text: `Выполнено: ${data.result.summary.join('; ')}` });
      } else if (typeof data.result?.actionsTriggered === 'number') {
        setFeedback({
          ok: true,
          text:
            data.result.actionsTriggered > 0
              ? `Сработало уведомлений: ${data.result.actionsTriggered}`
              : 'Для этой фазы сейчас нет новых условий (либо уже выполнена).',
        });
      } else if (data.result?.mode === 'escrow_pending') {
        setFeedback({
          ok: true,
          text: `Код сохранён в сейф (${data.result.submittedCount} из ${data.result.totalCount}). Остальные увидят коды после последнего участника.`,
        });
      } else if (data.result?.mode === 'wave_unlocked') {
        setFeedback({
          ok: true,
          text: `Все ${data.result.totalCount} кода сданы — подарки открыты всем одновременно!`,
        });
      }
    } catch {
      setFeedback({ ok: false, text: 'Ошибка соединения с сервером.' });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Seed Controls */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-orange-700">
              <FlaskConical className="w-4 h-4" />
              Изолированная тестовая песочница (is_test)
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Проверка кругов, привязка реальных чатов ТГ / MAX и симуляция времени
            </h2>
            <p className="text-xs text-slate-600 max-w-3xl leading-relaxed">
              Тестовые анкеты не попадают в публичный счётчик, экспорт CSV и реальные рассылки. Вы
              можете привязать к ним 3 разных аккаунта по ссылкам, либо привязать все 3 роли к
              одному вашему Telegram/MAX — сообщения придут с префиксом{' '}
              <span className="font-mono font-semibold">[🧪 Имя]</span>, а кнопки в боте сработают
              строго для нужной роли.
            </p>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <span
              className={`px-2.5 py-1.5 rounded-lg border font-medium ${
                telegramBotEnabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-amber-50 border-amber-200 text-amber-800'
              }`}
            >
              ТГ-бот: {telegramBotEnabled ? `@${telegramBotUsername || 'активен'}` : 'выкл.'}
            </span>
            <span
              className={`px-2.5 py-1.5 rounded-lg border font-medium ${
                maxBotEnabled
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-slate-50 border-slate-200 text-slate-600'
              }`}
            >
              MAX-бот: {maxBotEnabled ? maxBotUsername || 'активен' : 'выкл.'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <select
            value={seedDistrict}
            onChange={(e) => setSeedDistrict(e.target.value as DistrictId)}
            className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800"
          >
            {DISTRICT_IDS.map((d) => (
              <option key={d} value={d}>
                Район: {getDistrictMeta(d).shortName}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              postTestEndpoint(
                'seed-trio',
                '/api/admin/test/seed-trio',
                { district: seedDistrict },
                'Создана тестовая тройка (Аня, Артём, Полина).',
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Создать тройку (Аня / Артём / Полина)
          </button>

          <button
            type="button"
            disabled={busyKey !== null}
            onClick={() =>
              postTestEndpoint(
                'seed-one',
                '/api/admin/test/seed-trio',
                { district: seedDistrict, addOne: true },
                'Добавлен +1 тестовый участник.',
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            +1 участник (проверить четвёрку)
          </button>

          <button
            type="button"
            disabled={busyKey !== null || testParticipants.filter((p) => !p.isExcluded).length < 3}
            onClick={() =>
              postTestEndpoint(
                'pair',
                '/api/admin/test/pair',
                {},
                'Тестовая волна сформирована, анкеты разосланы в привязанные чаты!',
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#166544] hover:bg-[#145339] disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Shuffle className="w-3.5 h-3.5" />
            Запустить тестовую жеребьёвку
          </button>

          <button
            type="button"
            disabled={busyKey !== null || testParticipants.length === 0}
            onClick={() =>
              postTestEndpoint(
                'wipe',
                '/api/admin/test/wipe',
                {},
                'Все тестовые анкеты и тестовые связки удалены.',
              )
            }
            className="ml-auto inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Очистить все тесты
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <span className="font-semibold text-slate-700">
            Прислать себе в TG (@mondarink) превью жеребьёвки 11 дек с реф-ссылками:
          </span>
          {(
            [
              ['coffee', '☕ Кофе'],
              ['car_brush', '🚗 Щётка для авто'],
              ['surprise', '🎁 Сюрприз'],
              ['all', '📦 Все 3 сразу'],
            ] as const
          ).map(([sc, label]) => (
            <button
              key={sc}
              type="button"
              disabled={busyKey !== null}
              onClick={() =>
                postTestEndpoint(
                  `preview-${sc}`,
                  '/api/admin/test/send-draw-preview',
                  { scenario: sc, targetUsername: 'mondarink' },
                  `Тестовое уведомление (${label}) отправлено в Telegram @mondarink!`,
                )
              }
              className="px-2.5 py-1.5 font-semibold text-slate-800 bg-[#F8F6F1] hover:bg-stone-200 border border-stone-200 disabled:opacity-40 rounded-lg transition-colors"
            >
              {label}
            </button>
          ))}
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-lg text-xs border ${
              feedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </section>

      {/* Active Test Waves Summary & Time Simulator */}
      {testWaves.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Тестовые круги и симулятор времени / планировщика
              </h3>
              <p className="text-xs text-slate-500">
                Проверить таймауты голосования (6ч / 12ч), утренние и дневные дожимы, ночной сброс в 22:00,
                вечер 19:30 (до 21:00), 4-й день доставки и эскалацию свежего кода.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {testWaves.map((w, idx) => (
              <div
                key={w.waveId}
                className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">
                      Тестовый круг #{idx + 1} ({w.members.length} чел.)
                    </span>
                    <span className="font-mono text-slate-500">{w.waveId}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 tabular-nums text-slate-700">
                    <span>
                      В ПВЗ: <strong>{w.arrivedCount}/{w.activeCount}</strong>
                    </span>
                    <span>
                      Сейф: <strong>{w.submittedCount}/{w.activeCount}</strong>
                    </span>
                    <span>
                      День:{' '}
                      <strong>
                        {w.agreedDate
                          ? formatWaveDayLabel(w.agreedDate)
                          : w.day1Date && w.day2Date
                            ? `выбор (${formatWaveDayLabel(w.day1Date)} / ${formatWaveDayLabel(w.day2Date)}${w.day3Date ? ` / ${formatWaveDayLabel(w.day3Date)}` : ''})`
                            : 'ждём ПВЗ'}
                      </strong>
                    </span>
                    <span className={w.unlocked ? 'text-emerald-700 font-bold' : 'text-slate-600'}>
                      {w.unlocked ? 'Коды открыты' : 'Сейф закрыт'}
                    </span>
                  </div>
                </div>

                <div className="text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg px-3 py-2">
                  Цепочка:{' '}
                  {w.members.map((m) => `${m.nick}${m.isExcluded ? ' (исключён)' : ''}`).join(' → ')}
                  {w.members.length > 1 ? ` → ${w.members[0].nick}` : ''}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['tick_vote6h', 'Голосование +6ч'],
                      ['tick_vote12h', 'Авто-голос +12ч'],
                      ['tick_0900', '09:00 Утро (сдать коды)'],
                      ['tick_1200', '12:00 Напоминание'],
                      ['tick_1330', '13:45 Дожим к 14:00'],
                      ['tick_1700', '17:00 Вечерний дожим'],
                      ['tick_1930_nudge', '19:00 Срочный дожим'],
                      ['tick_2200', '20:00/22:00 Ночной сброс'],
                      ['tick_1930', '19:30 ПВЗ до 21:00'],
                      ['tick_4d', '4 дня доставка'],
                      ['tick_fresh2h', '2ч SLA свежего кода'],
                    ] as const
                  ).map(([phase, label]) => (
                    <button
                      key={phase}
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        postTestEndpoint(
                          `tick-${w.waveId}-${phase}`,
                          '/api/admin/test/act',
                          { action: 'tick', waveId: w.waveId, simulatePhase: phase },
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 bg-white hover:bg-orange-50 hover:border-orange-300 border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <Clock className="w-3 h-3 text-orange-600" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Test Participants Cards */}
      <section className="space-y-3">
        {testParticipants.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <FlaskConical className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-bold text-slate-900">Тестовых анкет пока нет</div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Нажмите «Создать тройку (Аня / Артём / Полина)» сверху, привяжите свой Telegram или
              MAX и прогоните все сценарии с реальными уведомлениями.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {testParticipants.map((p) => {
              const target = p.assignedRecipientId ? allById.get(p.assignedRecipientId) : undefined;
              const manualOpen = Boolean(manualChatOpen[p.id]);
              return (
                <div
                  key={p.id}
                  className={`bg-white border rounded-xl p-4 space-y-3 ${
                    p.isExcluded ? 'border-red-200 bg-red-50/30' : 'border-slate-200'
                  }`}
                >
                  {/* Card Top */}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-slate-900">{p.nick}</span>
                        <span className="text-xs font-mono text-slate-500 tabular-nums">
                          PIN {p.pinCode}
                        </span>
                        {p.isExcluded && (
                          <span className="text-xs font-bold text-red-700">· Исключён</span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {getDistrictMeta(p.district).shortName} · {getHouseName(p.building)} ·{' '}
                        {target ? `Дарит → ${target.nick}` : 'Пока без пары'}
                      </div>
                    </div>

                    <div className="text-right text-xs shrink-0">
                      <div className="font-semibold text-slate-800">
                        {GIFT_STATUS_RU[p.giftStatus] || p.giftStatus}
                      </div>
                      {p.orderMarketplace && (
                        <div className="text-[11px] text-slate-500">
                          {p.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} · {p.orderPvzAddress}
                        </div>
                      )}
                      {p.pickupDayLabel && (
                        <div className="text-[11px] text-orange-700 font-medium">
                          День: {p.pickupDayLabel}
                        </div>
                      )}
                      {p.waveVote && (
                        <div className="text-[11px] text-slate-600">
                          Голос:{' '}
                          {p.waveVote === 'day1'
                            ? 'День 1'
                            : p.waveVote === 'day2'
                              ? 'День 2'
                              : p.waveVote === 'day3'
                                ? 'День 3'
                                : 'Любой'}
                        </div>
                      )}
                      {p.pickupCodeText && (
                        <div className="text-[11px] font-mono font-semibold text-emerald-700 tabular-nums">
                          {p.waveUnlockedAt || p.giftStatus === 'code_sent' || p.giftStatus === 'picked_up'
                            ? `Код: ${p.pickupCodeText}`
                            : `В сейфе: ${p.pickupCodeText}`}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Binding Section */}
                  <div className="p-3 bg-slate-50 border border-slate-200/80 rounded-lg space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                        <Link2 className="w-3.5 h-3.5 text-slate-500" />
                        <span>
                          {p.telegramConnected && p.maxConnected
                            ? 'Привязаны ТГ и MAX'
                            : p.telegramConnected
                              ? `Telegram (${p.telegramUsername ? `@${p.telegramUsername}` : p.telegramChatId || 'OK'})`
                              : p.maxConnected
                                ? `MAX (${p.maxDisplayName || 'OK'})`
                                : 'Чат не привязан'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {adminTelegramConfigured && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              postTestEndpoint(
                                `bind-adm-${p.id}`,
                                '/api/admin/test/bind',
                                { participantId: p.id, bindAdminTelegram: true },
                                `Тест-роль ${p.nick} привязана к вашему Telegram организатора.`,
                              )
                            }
                            className="px-2 py-1 text-[11px] font-semibold text-sky-800 bg-sky-100 hover:bg-sky-200 rounded transition-colors"
                          >
                            Мой ТГ (админ)
                          </button>
                        )}

                        {telegramBotUsername && (
                          <a
                            href={`https://t.me/${telegramBotUsername}?start=${p.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Ссылка ТГ
                          </a>
                        )}

                        {maxBotUsername && (
                          <a
                            href={`https://max.ru/${maxBotUsername}?start=${p.linkToken}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-indigo-700 bg-white border border-indigo-200 hover:bg-indigo-50 rounded"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Ссылка MAX
                          </a>
                        )}

                        <button
                          type="button"
                          onClick={() =>
                            setManualChatOpen((prev) => ({ ...prev, [p.id]: !manualOpen }))
                          }
                          className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                        >
                          ID вручную
                        </button>

                        {(p.telegramConnected || p.maxConnected) && (
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() =>
                              postTestEndpoint(
                                `unbind-${p.id}`,
                                '/api/admin/test/bind',
                                { participantId: p.id, unbind: true },
                                `Чат отвязан от ${p.nick}.`,
                              )
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 rounded"
                          >
                            <Unlink className="w-3 h-3" />
                            Отвязать
                          </button>
                        )}
                      </div>
                    </div>

                    {realLinkedParticipants.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-slate-500">
                          Или взять ТГ/MAX у живого участника:
                        </span>
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            const srcId = e.target.value;
                            if (!srcId) return;
                            void postTestEndpoint(
                              `copy-${p.id}`,
                              '/api/admin/test/bind',
                              { participantId: p.id, copyFromParticipantId: srcId },
                              `Контакт скопирован в ${p.nick}.`,
                            );
                            e.target.value = '';
                          }}
                          className="px-2 py-1 text-[11px] border border-slate-200 rounded bg-white text-slate-700"
                        >
                          <option value="">Выбрать привязанный аккаунт...</option>
                          {realLinkedParticipants.map((rp) => (
                            <option key={rp.id} value={rp.id}>
                              {rp.nick} ({rp.telegramConnected ? 'ТГ' : ''}
                              {rp.telegramConnected && rp.maxConnected ? '+' : ''}
                              {rp.maxConnected ? 'MAX' : ''})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {manualOpen && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 pt-1">
                        <input
                          type="text"
                          value={manualTgChat[p.id] ?? p.telegramChatId ?? ''}
                          onChange={(e) =>
                            setManualTgChat((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          placeholder="TG chat_id (цифры)"
                          className="px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                        />
                        <input
                          type="text"
                          value={manualMaxChat[p.id] ?? ''}
                          onChange={(e) =>
                            setManualMaxChat((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          placeholder="MAX chat_id (цифры)"
                          className="px-2 py-1 text-[11px] font-mono border border-slate-300 rounded bg-white"
                        />
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            postTestEndpoint(
                              `bind-man-${p.id}`,
                              '/api/admin/test/bind',
                              {
                                participantId: p.id,
                                telegramChatId: manualTgChat[p.id],
                                maxChatId: manualMaxChat[p.id],
                              },
                              `ID чатов для ${p.nick} обновлены.`,
                            )
                          }
                          className="px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-800 hover:bg-slate-900 rounded"
                        >
                          Сохранить ID
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Step Actions Simulator */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={busyKey !== null || !target}
                        onClick={() =>
                          postTestEndpoint(
                            `ord-wb-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'ordered', marketplace: 'wb' },
                            `${p.nick} отметил заказ на WB (для ${target?.nick ?? ''}).`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg disabled:opacity-40"
                      >
                        <ShoppingBag className="w-3 h-3" />
                        Заказал WB
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null || !target}
                        onClick={() =>
                          postTestEndpoint(
                            `ord-oz-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'ordered', marketplace: 'ozon' },
                            `${p.nick} отметил заказ на Ozon (для ${target?.nick ?? ''}).`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg disabled:opacity-40"
                      >
                        <ShoppingBag className="w-3 h-3" />
                        Заказал Ozon
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null || !target}
                        onClick={() =>
                          postTestEndpoint(
                            `arr-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'arrived_pvz' },
                            `${p.nick}: подарок для ${target?.nick ?? ''} приехал в ПВЗ.`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 rounded-lg disabled:opacity-40"
                      >
                        <Package className="w-3 h-3" />
                        Приехал в ПВЗ
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null || !target}
                        onClick={() =>
                          postTestEndpoint(
                            `bd-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: target?.id, action: 'backdate_ordered_5d' },
                            `Заказ для ${target?.nick ?? ''} помечен как «5 дней назад» (для теста 4д тика).`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600 rounded-lg disabled:opacity-40"
                      >
                        <Clock className="w-3 h-3" />
                        Заказ 5д назад
                      </button>
                    </div>

                    {/* Voting + Code + Post-code */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ['day1', 'День 1'],
                          ['day2', 'День 2'],
                          ['day3', 'День 3'],
                          ['any', 'Любой'],
                        ] as Array<[WaveVoteChoice, string]>
                      ).map(([voteVal, label]) => (
                        <button
                          key={voteVal}
                          type="button"
                          disabled={busyKey !== null || !p.waveDay1Date}
                          onClick={() =>
                            postTestEndpoint(
                              `vote-${p.id}-${voteVal}`,
                              '/api/admin/test/act',
                              { participantId: p.id, action: 'wave_vote', vote: voteVal },
                              `${p.nick}: голос «${label}» сохранён.`,
                            )
                          }
                          className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors disabled:opacity-40 ${
                            p.waveVote === voteVal
                              ? 'bg-orange-600 border-orange-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {label}
                        </button>
                      ))}

                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={codeInputs[p.id] ?? ''}
                          onChange={(e) =>
                            setCodeInputs((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                          placeholder="Код (авто)"
                          className="w-24 px-2 py-1 text-[11px] font-mono border border-slate-300 rounded-lg"
                        />
                        <button
                          type="button"
                          disabled={busyKey !== null || !target}
                          onClick={() =>
                            postTestEndpoint(`code-${p.id}`, '/api/admin/test/act', {
                              participantId: p.id,
                              action: 'send_code',
                              codeText: codeInputs[p.id] || undefined,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#E54B5E] hover:bg-[#D43B4E] rounded-lg disabled:opacity-40"
                        >
                          <KeyRound className="w-3 h-3" />
                          Сдать код
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          postTestEndpoint(
                            `picked-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'picked_up' },
                            `${p.nick} подтвердил получение подарка.`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-40"
                      >
                        <UserCheck className="w-3 h-3" />
                        Забрал подарок
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          postTestEndpoint(
                            `fresh-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'fresh_code' },
                            `${p.nick} запросил свежий код у Санты (из дома).`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-40"
                      >
                        <Play className="w-3 h-3" />
                        Свежий код
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          postTestEndpoint(
                            `fake-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'fake_code' },
                            `Отправлен алерт организатору: фейковый/нерабочий код для ${p.nick}.`,
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg disabled:opacity-40"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        Жалоба: фейк
                      </button>

                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          postTestEndpoint(
                            `excl-${p.id}`,
                            '/api/admin/test/act',
                            { participantId: p.id, action: 'exclude' },
                            `${p.nick}: статус исключения обновлён.`,
                          )
                        }
                        className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-200 rounded-lg disabled:opacity-40"
                      >
                        <UserX className="w-3 h-3" />
                        {p.isExcluded ? 'Вернуть' : 'Исключить'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live Test Notifications Feed */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-orange-600" />
            <h3 className="text-sm font-bold text-slate-900">
              Лента уведомлений тестовых участников ({notifications.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void fetchNotifications()}
            disabled={loadingNotifs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingNotifs ? 'animate-spin' : ''}`} />
            Обновить ленту
          </button>
        </div>

        {notifications.length === 0 ? (
          <p className="text-xs text-slate-500">
            Пока уведомлений нет. После запуска тестовой жеребьёвки и шагов выше здесь появятся все
            письма и статус реальной доставки в Telegram/MAX.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 max-h-[420px] overflow-y-auto pr-1">
            {notifications.map((n) => (
              <div key={n.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-900">{n.participantNick}</span>
                    <span className="font-mono text-[11px] text-slate-500 uppercase">
                      {n.channel}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        n.deliveryStatus.startsWith('sent')
                          ? 'text-emerald-700'
                          : n.deliveryStatus === 'failed'
                            ? 'text-red-700'
                            : 'text-slate-500'
                      }`}
                    >
                      · {DELIVERY_STATUS_RU[n.deliveryStatus] || n.deliveryStatus}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {new Date(n.createdAt).toLocaleString('ru-RU', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
                <div className="text-xs font-semibold text-slate-800">{n.title}</div>
                <div className="text-xs text-slate-600 whitespace-pre-line leading-relaxed">
                  {n.body}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
