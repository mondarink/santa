import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Megaphone,
  PackageCheck,
  QrCode,
  Search,
} from 'lucide-react';
import type { EventSettings, GiftStatus, Participant } from '../types';
import {
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
} from '../lib/houses';
import {
  ParticipantContactButtons,
  ParticipantContactModal,
} from './ParticipantContactModal';

interface PickupDeskViewProps {
  settings: EventSettings;
  participants: Participant[];
  adminToken: string;
  onAnnouncePvz: (district: DistrictId, note?: string) => Promise<void>;
  onUpdateGiftStatus: (
    id: string,
    payload: {
      giftStatus?: GiftStatus;
      issueNote?: string | null;
      coveredByReserveId?: string | null;
    },
  ) => Promise<void>;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
  onUpdateSettings: (patch: Partial<EventSettings>) => Promise<void>;
  onRunAutoExclude: (district?: DistrictId) => Promise<{
    excludedCount: number;
    transferredCount: number;
    reassignedCount: number;
  }>;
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
  adminToken,
  onAnnouncePvz,
  onUpdateGiftStatus,
  onToggleExcluded,
  onUpdateSettings,
  onRunAutoExclude,
  onNavigateToPairing,
}: PickupDeskViewProps) {
  const [activeDistrict, setActiveDistrict] = useState<DistrictId>('svetly');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<DeskFilter>('all');
  const [issueDraftId, setIssueDraftId] = useState<string | null>(null);
  const [issueText, setIssueText] = useState('');
  const [pvzNote, setPvzNote] = useState('');
  const [announcing, setAnnouncing] = useState(false);
  const [contactTarget, setContactTarget] = useState<Participant | null>(null);

  const districtMeta = getDistrictMeta(activeDistrict);
  const districtState = settings.districts?.[activeDistrict];
  const districtPairedAt = districtState?.pairedAt ?? null;
  const districtPvzAnnouncedAt = districtState?.pvzAnnouncedAt ?? null;
  const districtAutoExcludedAt = districtState?.autoExcludedAt ?? null;

  const initialKrasnoyarsk = useMemo(() => {
    const raw = settings.autoExcludeDeadlineIso || '2026-12-15T23:59:00+07:00';
    const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(raw);
    return {
      date: match?.[1] ?? '2026-12-15',
      time: match?.[2] ?? '23:59',
    };
  }, [settings.autoExcludeDeadlineIso]);

  const [deadlineDate, setDeadlineDate] = useState(initialKrasnoyarsk.date);
  const [deadlineTime, setDeadlineTime] = useState(initialKrasnoyarsk.time);
  const [savingAutomation, setSavingAutomation] = useState(false);
  const [runningAutoSweep, setRunningAutoSweep] = useState(false);
  const [confirmSweep, setConfirmSweep] = useState(false);
  const [sweepReport, setSweepReport] = useState<string | null>(null);

  const mainParticipants = useMemo(
    () => participants.filter((p) => !p.isReserveSanta && p.district === activeDistrict),
    [participants, activeDistrict],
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
    const activeMain = mainParticipants.filter((p) => !p.isExcluded);
    const pending = activeMain.filter((p) => p.giftStatus === 'pending').length;
    const inProgress = activeMain.filter((p) =>
      ['ordered', 'arrived_pvz', 'pickup_day_chosen', 'code_sent', 'ready_for_pickup'].includes(
        p.giftStatus,
      ),
    ).length;
    const pickedUp = activeMain.filter((p) => p.giftStatus === 'picked_up').length;
    const issue = mainParticipants.filter((p) => p.giftStatus === 'issue').length;
    const unorderedSantas = activeMain.filter((santa) => {
      if (!santa.assignedRecipientId) return false;
      const target = byId.get(santa.assignedRecipientId);
      return Boolean(
        target &&
          !target.coveredByReserveId &&
          (target.giftStatus === 'pending' ||
            (target.giftStatus === 'issue' && !target.orderMarketplace)),
      );
    }).length;
    return {
      all: mainParticipants.length,
      pending,
      inProgress,
      pickedUp,
      issue,
      unorderedSantas,
      notOrderedLinked: activeMain.filter((santa) => {
        if (!santa.assignedRecipientId || !(santa.telegramConnected || santa.maxConnected)) {
          return false;
        }
        const target = byId.get(santa.assignedRecipientId);
        return Boolean(
          target &&
            !target.coveredByReserveId &&
            (target.giftStatus === 'pending' ||
              (target.giftStatus === 'issue' && !target.orderMarketplace)),
        );
      }).length,
    };
  }, [mainParticipants, byId]);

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
      await onAnnouncePvz(activeDistrict, pvzNote.trim() || undefined);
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

  const districtSelector = (
    <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-2">
      {DISTRICT_IDS.map((d) => {
        const meta = getDistrictMeta(d);
        const count = participants.filter((p) => p.district === d && !p.isReserveSanta).length;
        const isPaired = Boolean(settings.districts?.[d]?.pairedAt);
        return (
          <button
            key={d}
            type="button"
            onClick={() => {
              setActiveDistrict(d);
              setSweepReport(null);
              setConfirmSweep(false);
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
              {count} чел. · {isPaired ? 'жеребьёвка была' : 'ждёт'}
            </span>
          </button>
        );
      })}
    </div>
  );

  if (!districtPairedAt) {
    return (
      <div className="space-y-6">
        {districtSelector}
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <PackageCheck className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <h3 className="text-base font-bold text-slate-900">
            Контроль заказов («{districtMeta.shortName}») откроется после жеребьёвки
          </h3>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
            Сначала проведите жеребьёвку для района «{districtMeta.shortName}», чтобы участники
            увидели своих получателей и смогли оформить заказы.
          </p>
          <button
            onClick={onNavigateToPairing}
            className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
          >
            Перейти к жеребьёвке
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {districtSelector}

      {/* Reminder Card for Santas who haven't ordered yet */}
      <section className="bg-white border border-orange-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-orange-700">
              <Megaphone className="w-4 h-4" />
              Контроль сроков заказа · {districtMeta.shortName} (11–15 декабря)
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Напомнить Сантам оформить заказ на Wildberries или Ozon
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Кнопка отправит напоминание в Telegram/MAX{' '}
              {counts.pending > 0
                ? `тем ${counts.pending} Сантам района «${districtMeta.shortName}», кто ещё не отметил заказ (привязано ботов: ${counts.notOrderedLinked})`
                : `всем участникам района «${districtMeta.shortName}»`}{' '}
              с памяткой про ПВЗ без личных покупок: WB — {getDistrictPvzSummary('wb', activeDistrict)} · Ozon —{' '}
              {getDistrictPvzSummary('ozon', activeDistrict)}.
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
              : districtPvzAnnouncedAt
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
          {districtPvzAnnouncedAt && (
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
              <CheckCircle2 className="w-4 h-4" />
              Напоминание уже отправлялось
            </span>
          )}
        </div>
      </section>

      {/* Automated Deadline Exclusion & Gift Transfer */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold text-slate-900">
              <Bot className="w-4 h-4 text-orange-600" />
              Автоматическое исключение и перенос подарков (без ручной возни)
            </div>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Если Санта <strong className="text-slate-800">Х</strong> не заказал подарок соседу{' '}
              <strong className="text-slate-800">Б</strong> к заданному времени, система сама:
              1) исключит <strong className="text-slate-800">Х</strong> из круга, 2) остановит заказ от{' '}
              <strong className="text-slate-800">А</strong> для <strong className="text-slate-800">Х</strong>,
              3) перенесёт уже оформленный подарок от <strong className="text-slate-800">А</strong>{' '}
              (или задачу заказа) напрямую соседу <strong className="text-slate-800">Б</strong> и
              разошлёт всем уведомления в Telegram/MAX.
            </p>
          </div>

          <div className="text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 shrink-0 tabular-nums">
            Сейчас без отметки заказа: <span className="text-red-700">{counts.unorderedSantas}</span> чел.
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={settings.autoExcludeEnabled}
              onChange={(e) =>
                void onUpdateSettings({ autoExcludeEnabled: e.target.checked })
              }
              className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
            />
            <span>Авто-исключение включено</span>
          </label>

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Крайний срок (Красноярск):</span>
            <input
              type="date"
              value={deadlineDate}
              onChange={(e) => setDeadlineDate(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono"
            />
            <input
              type="time"
              value={deadlineTime}
              onChange={(e) => setDeadlineTime(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono"
            />
            <button
              type="button"
              disabled={savingAutomation}
              onClick={async () => {
                if (!deadlineDate || !deadlineTime) return;
                setSavingAutomation(true);
                setSweepReport(null);
                try {
                  await onUpdateSettings({
                    autoExcludeDeadlineIso: `${deadlineDate}T${deadlineTime}:00+07:00`,
                  });
                  setSweepReport('Дата авто-исключения сохранена.');
                } finally {
                  setSavingAutomation(false);
                }
              }}
              className="px-3 py-1.5 font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              {savingAutomation ? 'Сохранение...' : 'Сохранить срок'}
            </button>
          </div>

          <div className="ml-auto flex items-center gap-2">
            {!confirmSweep ? (
              <button
                type="button"
                disabled={runningAutoSweep || counts.unorderedSantas === 0}
                onClick={() => setConfirmSweep(true)}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg transition-colors"
              >
                Исключить не заказавших и перенести подарки сейчас
              </button>
            ) : (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5">
                <span className="text-xs font-semibold text-red-900">
                  Исключить {counts.unorderedSantas} чел. и перенести подарки?
                </span>
                <button
                  type="button"
                  disabled={runningAutoSweep}
                  onClick={async () => {
                    setRunningAutoSweep(true);
                    setSweepReport(null);
                    try {
                      const r = await onRunAutoExclude(activeDistrict);
                      setSweepReport(
                        `Готово (${districtMeta.shortName})! Исключено: ${r.excludedCount}, перенесено оформленных подарков: ${r.transferredCount}, переключено дарителей: ${r.reassignedCount}.`,
                      );
                    } finally {
                      setRunningAutoSweep(false);
                      setConfirmSweep(false);
                    }
                  }}
                  className="px-2.5 py-1 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded"
                >
                  {runningAutoSweep ? 'Выполняем...' : 'Да, выполнить'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmSweep(false)}
                  className="px-2 py-1 text-xs text-slate-600"
                >
                  Отмена
                </button>
              </div>
            )}
          </div>
        </div>

        {(sweepReport || districtAutoExcludedAt) && (
          <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <span>
              {sweepReport ||
                `Авто-исключение (${districtMeta.shortName}) выполнено: ${new Date(districtAutoExcludedAt!).toLocaleString('ru-RU', { timeZone: 'Asia/Krasnoyarsk' })} (КРСК)`}
            </span>
            {districtAutoExcludedAt && (
              <button
                type="button"
                onClick={() =>
                  void onUpdateSettings({
                    districts: {
                      ...settings.districts,
                      [activeDistrict]: {
                        ...settings.districts[activeDistrict],
                        autoExcludedAt: null,
                      },
                    },
                  })
                }
                className="font-semibold underline underline-offset-2 text-emerald-900"
              >
                Разрешить повторный авто-запуск
              </button>
            )}
          </div>
        )}
      </section>

      {/* Search & Status filter */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Статусы заказов WB / Ozon, коды выдачи и проблемы
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Отслеживание этапов от заказа до получения подарка и авто-перенос при пропуске срока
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

      {/* Orders & Codes List */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Mobile Cards */}
        <div className="md:hidden divide-y divide-slate-200">
          {filtered.map((recipient) => {
            const santa = santaForRecipient.get(recipient.id);
            const reserveCover = recipient.coveredByReserveId
              ? byId.get(recipient.coveredByReserveId)
              : undefined;
            const badge = STATUS_BADGE_MAP[recipient.giftStatus];

            return (
              <div key={recipient.id} className="p-4 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-slate-900">{recipient.nick}</div>
                    <div className="text-slate-500 tabular-nums">
                      {getHouseName(recipient.building)} · Подъезд {recipient.entrance}
                    </div>
                    <ParticipantContactButtons
                      participant={recipient}
                      onOpenContact={setContactTarget}
                      compact
                    />
                  </div>
                  <span className={`${badge.className} text-right shrink-0`}>{badge.label}</span>
                </div>

                <div className="bg-slate-50 border border-slate-200/80 rounded-lg p-2.5 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-slate-500">Дарит: </span>
                    {reserveCover ? (
                      <span className="font-semibold text-orange-700">
                        Резерв: {reserveCover.nick} (вместо {santa?.nick ?? '—'})
                      </span>
                    ) : santa ? (
                      <>
                        <span className="font-medium text-slate-900">
                          {santa.nick} ({getHouseName(santa.building)})
                          {santa.isExcluded && (
                            <span className="text-red-700 font-semibold"> (исключён)</span>
                          )}
                        </span>
                        <ParticipantContactButtons
                          participant={santa}
                          onOpenContact={setContactTarget}
                          compact
                        />
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                  <div>
                    <span className="text-slate-500">Заказ: </span>
                    {recipient.orderMarketplace ? (
                      <span className="font-medium text-slate-900">
                        {recipient.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                        {recipient.orderPvzAddress}
                      </span>
                    ) : (
                      <span className="text-slate-400">Ещё не оформлен</span>
                    )}
                  </div>
                  {recipient.pickupDayLabel && (
                    <div>
                      <span className="text-slate-500">Выдача: </span>
                      <span className="font-medium text-slate-900">{recipient.pickupDayLabel}</span>
                      {(recipient.pickupCodeText || recipient.hasPickupQrImage) && (
                        <span className="ml-1.5 font-mono font-bold text-emerald-700">
                          · {recipient.pickupCodeText ?? 'QR-скрин'}
                        </span>
                      )}
                    </div>
                  )}
                  {recipient.giftStatus === 'issue' && recipient.issueNote && (
                    <div className="text-red-700">Проблема: {recipient.issueNote}</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {santa && !santa.isExcluded && recipient.giftStatus !== 'picked_up' && (
                    <button
                      type="button"
                      onClick={() => onToggleExcluded(santa.id, true)}
                      className="px-2.5 py-1.5 font-semibold text-red-700 bg-red-50 rounded-lg"
                    >
                      {recipient.giftStatus === 'pending' ||
                      (recipient.giftStatus === 'issue' && !recipient.orderMarketplace)
                        ? 'Исключить Санту'
                        : 'Исключить (сорвал код)'}
                    </button>
                  )}

                  {recipient.giftStatus === 'issue' ? (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateGiftStatus(recipient.id, {
                          giftStatus: 'picked_up',
                          issueNote: null,
                        })
                      }
                      className="px-2.5 py-1.5 font-semibold text-emerald-700 bg-emerald-50 rounded-lg"
                    >
                      Вопрос решён
                    </button>
                  ) : (
                    <>
                      {recipient.giftStatus !== 'picked_up' && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateGiftStatus(recipient.id, {
                              giftStatus: 'picked_up',
                              issueNote: null,
                            })
                          }
                          className="px-2.5 py-1.5 font-medium text-emerald-700 bg-emerald-50 rounded-lg"
                        >
                          Получен
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIssueDraftId(recipient.id);
                          setIssueText('');
                        }}
                        className="px-2.5 py-1.5 font-medium text-red-700 bg-white border border-red-200 rounded-lg"
                      >
                        Проблема
                      </button>
                    </>
                  )}
                </div>

                {issueDraftId === recipient.id && (
                  <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <input
                      type="text"
                      value={issueText}
                      onChange={(e) => setIssueText(e.target.value)}
                      placeholder="Причина (не заказал, не подошёл код)..."
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIssueDraftId(null)}
                        className="px-2 py-1 text-xs text-slate-600"
                      >
                        Отмена
                      </button>
                      <button
                        type="button"
                        onClick={() => handleReportIssue(recipient.id)}
                        className="px-2.5 py-1 text-xs font-semibold text-white bg-red-600 rounded"
                      >
                        Зафиксировать
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-500">
                <th className="py-3 px-4">Получатель</th>
                <th className="py-3 px-4">Кто дарит (Санта)</th>
                <th className="py-3 px-4">Маркетплейс и ПВЗ</th>
                <th className="py-3 px-4">День и код выдачи</th>
                <th className="py-3 px-4">Статус</th>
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
                    <td className="py-3 px-4 align-top space-y-1">
                      <div className="font-semibold text-slate-900">{recipient.nick}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {getHouseName(recipient.building)} · Подъезд {recipient.entrance}
                      </div>
                      <ParticipantContactButtons
                        participant={recipient}
                        onOpenContact={setContactTarget}
                        compact
                      />
                    </td>
                    <td className="py-3 px-4 align-top text-xs text-slate-700">
                      {reserveCover ? (
                        <div className="space-y-1">
                          <span className="font-semibold text-orange-700">
                            Резерв: {reserveCover.nick}
                          </span>
                          <div className="text-slate-500">Вместо {santa?.nick ?? '—'}</div>
                        </div>
                      ) : santa ? (
                        <div className="space-y-1">
                          <div className="font-medium text-slate-900">
                            {santa.nick}{' '}
                            {santa.isExcluded && (
                              <span className="text-red-700 font-semibold">(исключён)</span>
                            )}
                          </div>
                          <div className="text-slate-500 tabular-nums">
                            {getHouseName(santa.building)}
                          </div>
                          <ParticipantContactButtons
                            participant={santa}
                            onOpenContact={setContactTarget}
                            compact
                          />
                          {!santa.isExcluded && recipient.giftStatus !== 'picked_up' && (
                            <div>
                              <button
                                type="button"
                                onClick={() => onToggleExcluded(santa.id, true)}
                                className="text-[11px] font-semibold text-red-700 hover:underline"
                              >
                                {recipient.giftStatus === 'pending' ||
                                (recipient.giftStatus === 'issue' && !recipient.orderMarketplace)
                                  ? 'Исключить Санту (не заказал)'
                                  : 'Исключить Санту (нет кода / срыв)'}
                              </button>
                            </div>
                          )}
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

      <ParticipantContactModal
        participant={contactTarget}
        adminToken={adminToken}
        onClose={() => setContactTarget(null)}
      />
    </div>
  );
}
