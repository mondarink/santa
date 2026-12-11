import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import type { AdminStateResponse, GiftStatus, Participant } from '../types';
import {
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getHouseName,
  getHousesByDistrict,
  PREOBRAZ_HOUSES,
  YARD_HOUSES,
} from '../lib/houses';
import {
  ParticipantContactButtons,
  ParticipantContactModal,
} from './ParticipantContactModal';

interface ParticipantsViewProps {
  participants: Participant[];
  adminToken: string;
  onStateUpdated?: (next: AdminStateResponse) => void;
  onOpenNewModal: () => void;
  onDeleteParticipant: (id: string) => Promise<void>;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
  onSeedDemo: () => Promise<void>;
  onWipeAll: (keepRegistrationOpen?: boolean, district?: DistrictId | 'all') => Promise<void>;
}

const STATUS_LABEL: Record<GiftStatus, string> = {
  pending: 'Ожидает заказа',
  ordered: 'Заказан на ВБ / Ozon',
  arrived_pvz: 'Приехал в ПВЗ',
  pickup_day_chosen: 'День выбран (ждёт код)',
  code_sent: 'Код отправлен',
  picked_up: 'Получен',
  issue: 'Проблема / жалоба',
  ready_for_pickup: 'Готов к выдаче',
};

const STATUS_TEXT_CLASS: Record<GiftStatus, string> = {
  pending: 'text-slate-600',
  ordered: 'text-sky-700 font-medium',
  arrived_pvz: 'text-amber-700 font-medium',
  pickup_day_chosen: 'text-orange-700 font-medium',
  code_sent: 'text-emerald-700 font-semibold',
  picked_up: 'text-slate-600',
  issue: 'text-red-700 font-semibold',
  ready_for_pickup: 'text-emerald-700 font-medium',
};

export function ParticipantsView({
  participants,
  adminToken,
  onStateUpdated,
  onOpenNewModal,
  onDeleteParticipant,
  onToggleExcluded,
  onSeedDemo,
  onWipeAll,
}: ParticipantsViewProps) {
  const [search, setSearch] = useState('');
  const [districtFilter, setDistrictFilter] = useState<'all' | DistrictId>('all');
  const [buildingFilter, setBuildingFilter] = useState<number | 'all'>('all');
  const [roleFilter, setRoleFilter] = useState<
    'all' | 'main' | 'reserve' | 'unlinked' | 'not_ordered' | 'excluded'
  >('all');
  const [confirmWipeMode, setConfirmWipeMode] = useState<'open' | 'close' | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncingProfiles, setSyncingProfiles] = useState(false);
  const [syncReport, setSyncReport] = useState<string | null>(null);
  const [contactTarget, setContactTarget] = useState<Participant | null>(null);
  const [unlinkedNoticeText, setUnlinkedNoticeText] = useState(
    'Вы заполнили анкету «Тайного Санты», но ещё не привязали бота Telegram или MAX. Нажмите «Подключить» на сайте прямо сейчас — иначе вы не сможете участвовать в жеребьёвке и получить подарок!',
  );
  const [unlinkedNoticeBusy, setUnlinkedNoticeBusy] = useState(false);
  const [unlinkedNoticeStatus, setUnlinkedNoticeStatus] = useState<string | null>(null);
  const [insertingId, setInsertingId] = useState<string | null>(null);

  const pairedByDistrict = useMemo(
    () => ({
      svetly: participants.some((p) => !p.isTest && p.district === 'svetly' && Boolean(p.assignedRecipientId)),
      preobrazhensky: participants.some(
        (p) => !p.isTest && p.district === 'preobrazhensky' && Boolean(p.assignedRecipientId),
      ),
    }),
    [participants],
  );

  const handleInsertIntoWave = async (p: Participant) => {
    setInsertingId(p.id);
    setSyncReport(null);
    try {
      const res = await fetch(`/api/admin/participants/${encodeURIComponent(p.id)}/insert-into-wave`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setSyncReport(data.error || 'Не удалось встроить участника в круг.');
        return;
      }
      if (data.state && onStateUpdated) {
        onStateUpdated(data.state as AdminStateResponse);
      }
      setSyncReport(
        `Участник ${p.nick} встроен в круг без сброса чужих заказов: ${data.result?.santaNick} → ${p.nick} → ${data.result?.recipientNick}. Уведомления отправлены.`,
      );
    } catch {
      setSyncReport('Ошибка соединения при встраивании участника.');
    } finally {
      setInsertingId(null);
    }
  };

  const unlinkedActiveCount = useMemo(
    () =>
      participants.filter(
        (p) =>
          !p.telegramConnected &&
          !p.maxConnected &&
          !p.isExcluded &&
          (districtFilter === 'all' || p.district === districtFilter),
      ).length,
    [participants, districtFilter],
  );

  const byId = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );

  const districtCounts = useMemo(
    () => ({
      svetly: participants.filter((p) => p.district === 'svetly').length,
      preobrazhensky: participants.filter((p) => p.district === 'preobrazhensky').length,
    }),
    [participants],
  );

  const hasUnorderedOutgoing = (p: Participant): boolean => {
    if (p.isReserveSanta || p.isExcluded || !p.assignedRecipientId) return false;
    const target = byId.get(p.assignedRecipientId);
    return Boolean(
      target &&
        !target.coveredByReserveId &&
        (target.giftStatus === 'pending' ||
          (target.giftStatus === 'issue' && !target.orderMarketplace)),
    );
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return participants.filter((p) => {
      if (districtFilter !== 'all' && p.district !== districtFilter) return false;
      if (buildingFilter !== 'all' && p.building !== buildingFilter) return false;
      if (roleFilter === 'main' && (p.isReserveSanta || p.isExcluded)) return false;
      if (roleFilter === 'reserve' && !p.isReserveSanta) return false;
      if (roleFilter === 'unlinked' && (p.telegramConnected || p.maxConnected)) return false;
      if (roleFilter === 'not_ordered' && !hasUnorderedOutgoing(p)) return false;
      if (roleFilter === 'excluded' && !p.isExcluded) return false;
      if (!q) return true;
      return (
        p.nick.toLowerCase().includes(q) ||
        (p.telegramUsername ?? '').toLowerCase().includes(q) ||
        (p.maxDisplayName ?? '').toLowerCase().includes(q) ||
        getDistrictMeta(p.district).shortName.toLowerCase().includes(q) ||
        getHouseName(p.building).toLowerCase().includes(q) ||
        p.interests.toLowerCase().includes(q) ||
        p.wishes.toLowerCase().includes(q) ||
        (p.orderPvzAddress ?? '').toLowerCase().includes(q) ||
        (p.pickupCodeText ?? '').toLowerCase().includes(q)
      );
    });
  }, [participants, search, districtFilter, buildingFilter, roleFilter, byId]);

  const handleSyncProfiles = async () => {
    setSyncingProfiles(true);
    setSyncReport(null);
    try {
      const res = await fetch('/api/admin/sync-messenger-profiles', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        checkedCount?: number;
        updatedCount?: number;
        state?: AdminStateResponse;
      };
      if (res.ok && data.state) {
        onStateUpdated?.(data.state);
        setSyncReport(
          `Проверено в ТГ: ${data.checkedCount ?? 0}, обновлено @ников: ${data.updatedCount ?? 0}`,
        );
      }
    } finally {
      setSyncingProfiles(false);
    }
  };

  const handleExportCsv = async () => {
    const res = await fetch('/api/admin/export/csv', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'santa-cuddle-export.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const wipeTargetCount =
    districtFilter === 'all' ? participants.length : districtCounts[districtFilter];

  const handleWipe = async (keepRegistrationOpen: boolean) => {
    setBusy(true);
    try {
      await onWipeAll(keepRegistrationOpen, districtFilter);
      setConfirmWipeMode(null);
    } finally {
      setBusy(false);
    }
  };

  const handleSeed = async () => {
    setBusy(true);
    try {
      await onSeedDemo();
    } finally {
      setBusy(false);
    }
  };

  const handleSendUnlinkedSiteNotice = async () => {
    if (!unlinkedNoticeText.trim() || unlinkedActiveCount === 0) return;
    setUnlinkedNoticeBusy(true);
    setUnlinkedNoticeStatus(null);
    try {
      const res = await fetch('/api/admin/broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          audience: 'unlinked',
          district: districtFilter,
          templateTitle: 'Срочно: привяжите бота, иначе не сможете играть',
          message: unlinkedNoticeText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUnlinkedNoticeStatus(data.error || 'Не удалось отправить уведомление на сайт.');
        return;
      }
      onStateUpdated?.(data as AdminStateResponse);
      setUnlinkedNoticeStatus(
        'Уведомление сохранено в кабинеты на сайте для всех участников без бота — оно сразу покажется при открытии santa.cuddle.su.',
      );
    } catch {
      setUnlinkedNoticeStatus('Ошибка соединения при отправке уведомления.');
    } finally {
      setUnlinkedNoticeBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Поиск по @нику, дому, ПВЗ или коду..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleSyncProfiles}
              disabled={syncingProfiles}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncingProfiles ? 'animate-spin' : ''}`} />
              {syncingProfiles ? 'Проверка ТГ...' : 'Подтянуть @ники ТГ'}
            </button>

            <button
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Экспорт CSV (/export)
            </button>

            <button
              onClick={onOpenNewModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Добавить анкету
            </button>
          </div>
        </div>

        {syncReport && (
          <div className="text-xs text-sky-800 bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
            {syncReport}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            <button
              onClick={() => {
                setDistrictFilter('all');
                setBuildingFilter('all');
              }}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                districtFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Все районы ({participants.length})
            </button>
            {DISTRICT_IDS.map((d) => (
              <button
                key={d}
                onClick={() => {
                  setDistrictFilter(d);
                  setBuildingFilter('all');
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  districtFilter === d
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {getDistrictMeta(d).shortName} ({districtCounts[d]})
              </button>
            ))}
          </div>

          {districtFilter === 'svetly' ? (
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
              <button
                onClick={() => setBuildingFilter('all')}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  buildingFilter === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Все {YARD_HOUSES.length} домов
              </button>
              {getHousesByDistrict('svetly').map((h) => (
                <button
                  key={h.id}
                  onClick={() => setBuildingFilter(h.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    buildingFilter === h.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {h.shortName}
                </button>
              ))}
            </div>
          ) : (
            <select
              value={buildingFilter === 'all' ? 'all' : String(buildingFilter)}
              onChange={(e) =>
                setBuildingFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-700"
            >
              <option value="all">
                {districtFilter === 'preobrazhensky' ? 'Все 25 домов Преображенского' : 'Все дома'}
              </option>
              {districtFilter === 'all' ? (
                <>
                  <optgroup label="Микрорайон Светлый">
                    {YARD_HOUSES.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Преображенский">
                    {PREOBRAZ_HOUSES.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </optgroup>
                </>
              ) : (
                PREOBRAZ_HOUSES.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))
              )}
            </select>
          )}

          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                ['all', 'Все'],
                ['main', 'Активные'],
                ['not_ordered', 'Не заказали'],
                ['excluded', 'Исключённые'],
                ['reserve', 'Резерв'],
                ['unlinked', 'Без бота'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setRoleFilter(val)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  roleFilter === val
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {roleFilter === 'unlinked' && unlinkedActiveCount > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-4 space-y-3">
          <div className="flex items-start gap-2.5">
            <Bell className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs">
              <div className="font-bold text-amber-950">
                Уведомление на сайте для участников без бота ({unlinkedActiveCount} чел.)
              </div>
              <p className="text-amber-900 leading-relaxed">
                Сообщение сохранится прямо в верхней части их кабинета на{' '}
                <span className="font-mono">santa.cuddle.su</span>, а тем, кто разрешил Push в
                браузере, сразу придёт системное Push-уведомление на телефон или компьютер:
              </p>
            </div>
          </div>

          <textarea
            rows={2}
            value={unlinkedNoticeText}
            onChange={(e) => setUnlinkedNoticeText(e.target.value)}
            maxLength={600}
            className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            {unlinkedNoticeStatus ? (
              <span className="text-xs font-semibold text-emerald-800">{unlinkedNoticeStatus}</span>
            ) : (
              <span className="text-[11px] text-amber-800">
                Отобразится в верхней части их личного кабинета на сайте
              </span>
            )}
            <button
              type="button"
              disabled={unlinkedNoticeBusy || !unlinkedNoticeText.trim()}
              onClick={() => void handleSendUnlinkedSiteNotice()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              {unlinkedNoticeBusy
                ? 'Отправляем...'
                : `Отправить на сайт (${unlinkedActiveCount} чел.)`}
            </button>
          </div>
        </div>
      )}

      {/* Participants Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center">
            <UserCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-900">Анкеты не найдены</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              {participants.length === 0
                ? 'База участников очищена или пока пуста. Вы можете добавить первую анкету вручную или загрузить демонстрационный набор на 7 домов ул. Подзолкова.'
                : 'Попробуйте сбросить фильтры поиска или выбрать другой дом.'}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                onClick={onOpenNewModal}
                className="px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
              >
                Добавить анкету
              </button>
              {participants.length === 0 && (
                <button
                  onClick={handleSeed}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Загрузить демо-двор (21 чел.)
                </button>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-200">
              {filtered.map((p) => {
                const linked = p.telegramConnected || p.maxConnected;
                const recipient = p.assignedRecipientId
                  ? byId.get(p.assignedRecipientId)
                  : undefined;
                const missingOutgoingOrder = hasUnorderedOutgoing(p);

                return (
                  <div
                    key={p.id}
                    className={`p-4 space-y-3 ${p.isExcluded ? 'bg-red-50/40' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-sm text-slate-900 break-words flex flex-wrap items-center gap-x-1.5">
                          <span>{p.nick}</span>
                          {p.isExcluded && (
                            <span className="text-[11px] font-bold text-red-700">· Исключён</span>
                          )}
                          {p.isReserveSanta && (
                            <span className="text-[11px] font-semibold text-orange-700">
                              · Резерв
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                          <span className="font-semibold text-slate-800">
                            {getDistrictMeta(p.district).shortName}
                          </span>{' '}
                          · {getHouseName(p.building)}, подъезд {p.entrance}
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-xs font-mono font-semibold text-slate-800 tabular-nums">
                          PIN {p.pinCode}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            linked ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {p.telegramConnected && p.maxConnected
                            ? 'ТГ + MAX'
                            : p.telegramConnected
                              ? 'Telegram'
                              : p.maxConnected
                                ? 'MAX'
                                : p.preferredMessenger === 'max'
                                  ? 'Ждёт MAX'
                                  : 'Ждёт ТГ'}
                        </div>
                        {p.telegramUsername && (
                          <div className="text-[11px] font-mono text-sky-700">
                            @{p.telegramUsername}
                          </div>
                        )}
                        {p.maxDisplayName && (
                          <div className="text-[11px] text-indigo-700 truncate max-w-[140px]">
                            {p.maxDisplayName}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-3 space-y-1.5 text-xs">
                      <div className="text-slate-800 break-words whitespace-pre-wrap">
                        <span className="font-semibold text-slate-600">Интересы: </span>
                        {p.interests}
                      </div>
                      <div className="text-slate-700 break-words whitespace-pre-wrap">
                        <span className="font-semibold text-slate-600">Пожелания: </span>
                        {p.wishes}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="bg-white border border-slate-200/80 rounded-lg p-2.5">
                        <div className="text-[11px] text-slate-500">Входящий подарок</div>
                        <div className="mt-0.5 font-medium text-slate-800 break-words">
                          {p.isExcluded ? (
                            <span className="text-red-700">Исключён</span>
                          ) : p.isReserveSanta ? (
                            <span className="text-slate-500">Резерв</span>
                          ) : (
                            <span className={STATUS_TEXT_CLASS[p.giftStatus]}>
                              {STATUS_LABEL[p.giftStatus]}
                            </span>
                          )}
                        </div>
                        {p.orderMarketplace && (
                          <div className="text-[11px] text-slate-500 mt-0.5 break-words">
                            {p.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} · {p.orderPvzAddress}
                          </div>
                        )}
                      </div>

                      <div className="bg-white border border-slate-200/80 rounded-lg p-2.5">
                        <div className="text-[11px] text-slate-500">Кому дарит</div>
                        {recipient ? (
                          <>
                            <div className="mt-0.5 font-medium text-slate-900 break-words">
                              {recipient.nick}
                            </div>
                            <div
                              className={`text-[11px] mt-0.5 tabular-nums ${
                                missingOutgoingOrder
                                  ? 'text-red-700 font-semibold'
                                  : 'text-slate-500'
                              }`}
                            >
                              {getHouseName(recipient.building)} ·{' '}
                              {recipient.orderMarketplace
                                ? recipient.orderMarketplace === 'ozon'
                                  ? 'Ozon'
                                  : 'WB'
                                : 'не заказал!'}
                            </div>
                          </>
                        ) : (
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-slate-400">
                            <span>{p.isReserveSanta ? 'В резерве' : 'Не распределён'}</span>
                            {!p.isReserveSanta && !p.isExcluded && pairedByDistrict[p.district] && (
                              <button
                                type="button"
                                disabled={insertingId === p.id}
                                onClick={() => handleInsertIntoWave(p)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded transition-colors disabled:opacity-50"
                              >
                                {insertingId === p.id ? 'Встраиваем...' : 'Встроить в круг'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <ParticipantContactButtons
                        participant={p}
                        onOpenContact={setContactTarget}
                      />

                      <div className="flex items-center gap-2">
                        {!p.isReserveSanta && (
                          <button
                            type="button"
                            onClick={() => onToggleExcluded(p.id, !p.isExcluded)}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors ${
                              p.isExcluded
                                ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                                : 'text-red-700 bg-white border-red-200 hover:bg-red-50'
                            }`}
                          >
                            <UserX className="w-3.5 h-3.5" />
                            {p.isExcluded ? 'Вернуть' : 'Исключить'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDeleteParticipant(p.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-600 bg-slate-50 border border-slate-200 hover:text-red-600 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Удалить
                        </button>
                      </div>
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
                    <th className="py-3 px-4">Участник и дом</th>
                    <th className="py-3 px-4">Интересы и пожелания</th>
                    <th className="py-3 px-4">PIN и мессенджер</th>
                    <th className="py-3 px-4">Заказ и ПВЗ (для соседа)</th>
                    <th className="py-3 px-4">Кому дарит</th>
                    <th className="py-3 px-4">Статус</th>
                    <th className="py-3 px-4 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filtered.map((p) => {
                    const linked = p.telegramConnected || p.maxConnected;
                    const recipient = p.assignedRecipientId
                      ? byId.get(p.assignedRecipientId)
                      : undefined;
                    const missingOutgoingOrder = hasUnorderedOutgoing(p);
                    return (
                      <tr
                        key={p.id}
                        className={`hover:bg-slate-50/70 transition-colors ${
                          p.isExcluded ? 'bg-red-50/40' : ''
                        }`}
                      >
                        <td className="py-3 px-4 align-top">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                            <span>{p.nick}</span>
                            {p.isExcluded && (
                              <span className="text-[11px] font-bold text-red-700">· Исключён</span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                            <span className="font-medium text-slate-700">
                              {getDistrictMeta(p.district).shortName}
                            </span>{' '}
                            · {getHouseName(p.building)} · Подъезд {p.entrance}
                            {p.isReserveSanta && (
                              <span className="text-orange-700 font-semibold"> · Резерв</span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top max-w-sm">
                          <div className="text-xs font-medium text-slate-800 whitespace-pre-wrap break-words">
                            {p.interests}
                          </div>
                          <div className="text-xs text-slate-500 mt-1 whitespace-pre-wrap break-words">
                            {p.wishes}
                          </div>
                        </td>
                        <td className="py-3 px-4 align-top text-xs whitespace-nowrap space-y-1">
                          <div className="font-mono text-slate-800 tabular-nums">PIN {p.pinCode}</div>
                          {linked ? (
                            <div className="text-emerald-700 font-medium">
                              {p.telegramConnected && p.maxConnected
                                ? 'ТГ + MAX подключены'
                                : p.telegramConnected
                                  ? 'Telegram подключён'
                                  : 'MAX подключён'}
                            </div>
                          ) : (
                            <div className="text-amber-700 font-medium">
                              {p.preferredMessenger === 'max' ? 'Ждёт MAX' : 'Ждёт Telegram'} (не
                              привязан)
                            </div>
                          )}
                          {p.telegramUsername && (
                            <div className="text-[11px] font-mono text-sky-700">
                              ТГ: @{p.telegramUsername}
                            </div>
                          )}
                          {p.maxDisplayName && (
                            <div className="text-[11px] text-indigo-700">
                              MAX: {p.maxDisplayName}
                            </div>
                          )}
                          <ParticipantContactButtons
                            participant={p}
                            onOpenContact={setContactTarget}
                            compact
                          />
                        </td>
                        <td className="py-3 px-4 align-top text-xs text-slate-700 whitespace-nowrap">
                          {p.isReserveSanta ? (
                            <span className="text-slate-400">—</span>
                          ) : p.orderMarketplace ? (
                            <div>
                              <div className="font-semibold text-slate-900">
                                {p.orderMarketplace === 'ozon' ? 'Ozon' : 'Wildberries'}
                              </div>
                              <div className="text-slate-500">{p.orderPvzAddress}</div>
                              {p.pickupDayLabel && (
                                <div className="text-orange-700 mt-0.5">{p.pickupDayLabel}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">Ещё не заказан (входящий)</span>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-xs text-slate-700 whitespace-nowrap">
                          {recipient ? (
                            <div>
                              <div className="font-medium text-slate-900">{recipient.nick}</div>
                              <div
                                className={`tabular-nums ${
                                  missingOutgoingOrder
                                    ? 'text-red-700 font-semibold'
                                    : 'text-slate-500'
                                }`}
                              >
                                {getHouseName(recipient.building)} ·{' '}
                                {recipient.orderMarketplace
                                  ? `${recipient.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'}`
                                  : 'не заказал!'}
                              </div>
                            </div>
                          ) : (
                            <div className="flex flex-col items-start gap-1">
                              <span className="text-slate-400">
                                {p.isReserveSanta ? 'В резерве' : 'Не распределён'}
                              </span>
                              {!p.isReserveSanta && !p.isExcluded && pairedByDistrict[p.district] && (
                                <button
                                  type="button"
                                  disabled={insertingId === p.id}
                                  onClick={() => handleInsertIntoWave(p)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded transition-colors disabled:opacity-50"
                                >
                                  {insertingId === p.id ? 'Встраиваем...' : 'Встроить в круг'}
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-xs whitespace-nowrap">
                          {p.isExcluded ? (
                            <span className="text-red-700 font-semibold">Исключён из игры</span>
                          ) : p.isReserveSanta ? (
                            <span className="text-slate-500">Готов к подстраховке</span>
                          ) : (
                            <span className={STATUS_TEXT_CLASS[p.giftStatus]}>
                              {STATUS_LABEL[p.giftStatus]}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 align-top text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {!p.isReserveSanta && (
                              <button
                                type="button"
                                onClick={() => onToggleExcluded(p.id, !p.isExcluded)}
                                title={
                                  p.isExcluded
                                    ? 'Вернуть участника в игру'
                                    : 'Исключить из игры (если не купил подарок)'
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded transition-colors ${
                                  p.isExcluded
                                    ? 'text-emerald-700 bg-emerald-50 hover:bg-emerald-100'
                                    : 'text-red-700 hover:bg-red-50'
                                }`}
                              >
                                <UserX className="w-3.5 h-3.5" />
                                {p.isExcluded ? 'Вернуть' : 'Исключить'}
                              </button>
                            )}
                            <button
                              onClick={() => onDeleteParticipant(p.id)}
                              aria-label={`Удалить анкету ${p.nick}`}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Data hygiene / post-event deletion control */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-slate-500 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Удаление данных после раздачи (28+ декабря)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              По правилам игры после завершения выдачи подарков организатор удаляет все анкеты,
              связки пар и историю уведомлений из базы данных.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!confirmWipeMode ? (
            <>
              <button
                onClick={handleSeed}
                disabled={busy}
                className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                Сбросить к демо-базе
              </button>
              <button
                onClick={() => setConfirmWipeMode('open')}
                disabled={wipeTargetCount === 0}
                className="px-3.5 py-2 text-xs font-semibold text-orange-700 bg-orange-50 hover:bg-orange-100 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {districtFilter === 'all'
                  ? 'Очистить всё и начать набор'
                  : `Очистить «${getDistrictMeta(districtFilter).shortName}» и открыть`}
              </button>
              <button
                onClick={() => setConfirmWipeMode('close')}
                disabled={wipeTargetCount === 0}
                className="px-3.5 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors disabled:opacity-40 whitespace-nowrap"
              >
                {districtFilter === 'all'
                  ? 'Удалить всё и закрыть запись'
                  : `Удалить «${getDistrictMeta(districtFilter).shortName}» и закрыть`}
              </button>
            </>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-red-700">
                {districtFilter === 'all'
                  ? confirmWipeMode === 'open'
                    ? `Удалить ВСЕ ${wipeTargetCount} анкет обоих районов и оставить запись открытой?`
                    : `Удалить ВСЕ ${wipeTargetCount} анкет обоих районов и закрыть запись?`
                  : confirmWipeMode === 'open'
                    ? `Удалить ${wipeTargetCount} анкет района «${getDistrictMeta(districtFilter).shortName}» и оставить запись открытой?`
                    : `Удалить ${wipeTargetCount} анкет района «${getDistrictMeta(districtFilter).shortName}» и закрыть запись?`}
              </span>
              <button
                onClick={() => handleWipe(confirmWipeMode === 'open')}
                disabled={busy}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors"
              >
                Да, очистить
              </button>
              <button
                onClick={() => setConfirmWipeMode(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                Отмена
              </button>
            </div>
          )}
        </div>
      </div>

      <ParticipantContactModal
        participant={contactTarget}
        adminToken={adminToken}
        onClose={() => setContactTarget(null)}
      />
    </div>
  );
}
