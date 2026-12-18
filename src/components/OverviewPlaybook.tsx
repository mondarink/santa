import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  Copy,
  Gift,
  KeyRound,
  MapPin,
  PackageCheck,
  Plus,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { EventSettings, HelperMember, Participant } from '../types';
import {
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getHouseName,
  PREOBRAZ_HOUSES,
  YARD_HOUSES,
} from '../lib/houses';
import {
  ParticipantContactButtons,
  ParticipantContactModal,
} from './ParticipantContactModal';

interface OverviewPlaybookProps {
  settings: EventSettings;
  participants: Participant[];
  adminToken: string;
  onUpdateSettings: (patch: Partial<EventSettings>) => Promise<void>;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
  onNavigate: (tab: 'participants' | 'pairing' | 'pickup' | 'bot' | 'neighbor') => void;
}

function generateAccessCode(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `org-${suffix}`;
}

export function OverviewPlaybook({
  settings,
  participants,
  adminToken,
  onUpdateSettings,
  onToggleExcluded,
  onNavigate,
}: OverviewPlaybookProps) {
  const [copiedHelperId, setCopiedHelperId] = useState<string | null>(null);
  const [editingLocation, setEditingLocation] = useState(false);
  const [locationDraft, setLocationDraft] = useState(settings.pickupLocation);
  const [hoursDraft, setHoursDraft] = useState(settings.pickupHours);
  const [newHelperNick, setNewHelperNick] = useState('');
  const [newHelperBuilding, setNewHelperBuilding] = useState(1);
  const [newHelperRole, setNewHelperRole] = useState('Соорганизатор');
  const [newHelperCanAdmin, setNewHelperCanAdmin] = useState(false);
  const [newHelperAdminCode, setNewHelperAdminCode] = useState(() => generateAccessCode());
  const [helperError, setHelperError] = useState<string | null>(null);

  const [issuesModalOpen, setIssuesModalOpen] = useState(false);
  const [issuesModalTab, setIssuesModalTab] = useState<'issues' | 'fresh' | 'excluded'>('issues');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [contactTarget, setContactTarget] = useState<Participant | null>(null);

  const mainParticipants = useMemo(
    () => participants.filter((p) => !p.isReserveSanta),
    [participants],
  );
  const byId = useMemo(
    () => new Map(participants.map((p) => [p.id, p])),
    [participants],
  );
  const santaByRecipientId = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of participants) {
      if (p.assignedRecipientId && !p.isExcluded) {
        map.set(p.assignedRecipientId, p);
      }
    }
    return map;
  }, [participants]);

  const issueParticipants = useMemo(
    () => mainParticipants.filter((p) => p.giftStatus === 'issue'),
    [mainParticipants],
  );
  const freshRequestParticipants = useMemo(
    () =>
      mainParticipants.filter(
        (p) =>
          !p.isExcluded &&
          Boolean(p.freshCodeRequestedAt) &&
          p.giftStatus !== 'picked_up' &&
          p.giftStatus !== 'code_sent',
      ),
    [mainParticipants],
  );
  const excludedParticipants = useMemo(
    () => mainParticipants.filter((p) => p.isExcluded),
    [mainParticipants],
  );

  const issuesCount = issueParticipants.length;
  const freshCount = freshRequestParticipants.length;
  const excludedCount = excludedParticipants.length;
  const linkedCount = mainParticipants.filter(
    (p) => p.telegramConnected || p.maxConnected,
  ).length;

  const openIssuesModal = () => {
    if (issuesCount > 0) {
      setIssuesModalTab('issues');
    } else if (freshCount > 0) {
      setIssuesModalTab('fresh');
    } else {
      setIssuesModalTab('excluded');
    }
    setIssuesModalOpen(true);
  };

  const handleCopyHelperCode = async (helperId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedHelperId(helperId);
      setTimeout(() => setCopiedHelperId(null), 2000);
    } catch {
      // Ignore
    }
  };

  const handleSaveLocation = async () => {
    await onUpdateSettings({
      pickupLocation: locationDraft.trim() || settings.pickupLocation,
      pickupHours: hoursDraft.trim() || settings.pickupHours,
    });
    setEditingLocation(false);
  };

  const handleAddHelper = async (e: React.FormEvent) => {
    e.preventDefault();
    setHelperError(null);
    const clean = newHelperNick.trim();
    if (!clean) return;
    const codeTrimmed = newHelperAdminCode.trim();
    if (newHelperCanAdmin && codeTrimmed.length < 6) {
      setHelperError('Личный код доступа в админку должен быть не короче 6 символов.');
      return;
    }

    const nextHelper: HelperMember = {
      id: `h-${Date.now()}`,
      nick: clean,
      building: newHelperBuilding,
      role: newHelperRole.trim() || 'Помощник',
      canAccessAdmin: newHelperCanAdmin,
      adminCode: newHelperCanAdmin ? codeTrimmed : null,
    };
    try {
      await onUpdateSettings({ helpers: [...settings.helpers, nextHelper] });
      setNewHelperNick('');
      setNewHelperCanAdmin(false);
      setNewHelperAdminCode(generateAccessCode());
    } catch (err) {
      setHelperError(err instanceof Error ? err.message : 'Не удалось добавить помощника.');
    }
  };

  const handleToggleHelperAdminAccess = async (helper: HelperMember) => {
    setHelperError(null);
    const enable = !helper.canAccessAdmin;
    const nextCode =
      enable && helper.adminCode && helper.adminCode.trim().length >= 6
        ? helper.adminCode.trim()
        : enable
          ? generateAccessCode()
          : null;
    try {
      await onUpdateSettings({
        helpers: settings.helpers.map((h) =>
          h.id === helper.id
            ? { ...h, canAccessAdmin: enable, adminCode: nextCode }
            : h,
        ),
      });
    } catch (err) {
      setHelperError(err instanceof Error ? err.message : 'Не удалось обновить доступ.');
    }
  };

  const handleRemoveHelper = async (id: string) => {
    setHelperError(null);
    await onUpdateSettings({
      helpers: settings.helpers.filter((h) => h.id !== id),
    });
  };

  const handleRestoreExcluded = async (id: string) => {
    setRestoringId(id);
    try {
      await onToggleExcluded(id, false);
    } finally {
      setRestoringId(null);
    }
  };

  const svetlyCount = mainParticipants.filter((p) => p.district === 'svetly').length;
  const preobrazCount = mainParticipants.filter((p) => p.district === 'preobrazhensky').length;
  const activeMain = mainParticipants.filter((p) => !p.isExcluded);
  const orderedCount = mainParticipants.filter(
    (p) => p.giftStatus !== 'pending' && !(p.giftStatus === 'issue' && !p.orderMarketplace),
  ).length;
  const arrivedCount = activeMain.filter((p) =>
    ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'ready_for_pickup', 'picked_up'].includes(
      p.giftStatus,
    ),
  ).length;
  const pickedUpCount = activeMain.filter((p) => p.giftStatus === 'picked_up').length;
  const canPickUpNowCount = activeMain.filter(
    (p) => p.giftStatus === 'code_sent' || p.giftStatus === 'ready_for_pickup',
  ).length;
  const waitingCodeInPvzList = activeMain.filter(
    (p) => p.giftStatus === 'arrived_pvz' || p.giftStatus === 'pickup_day_chosen',
  );
  const waitingCodeInPvzCount = waitingCodeInPvzList.length;
  const inSafeWaitingUnlockCount = waitingCodeInPvzList.filter((p) =>
    Boolean(p.waveCodeSubmittedAt),
  ).length;
  const waitingPhotoOrDayCount = waitingCodeInPvzCount - inSafeWaitingUnlockCount;
  const inTransitCount = activeMain.filter((p) => p.giftStatus === 'ordered').length;
  const notOrderedCount = activeMain.filter(
    (p) => p.giftStatus === 'pending' || (p.giftStatus === 'issue' && !p.orderMarketplace),
  ).length;
  const issueWithOrderCount = activeMain.filter(
    (p) => p.giftStatus === 'issue' && Boolean(p.orderMarketplace),
  ).length;

  const pickedPct =
    activeMain.length > 0 ? Math.round((pickedUpCount / activeMain.length) * 100) : 0;
  const canPickUpOrDoneCount = pickedUpCount + canPickUpNowCount;
  const canPickUpOrDonePct =
    activeMain.length > 0 ? Math.round((canPickUpOrDoneCount / activeMain.length) * 100) : 0;

  const svetlyPickedUp = activeMain.filter(
    (p) => p.district === 'svetly' && p.giftStatus === 'picked_up',
  ).length;
  const preobrazPickedUp = activeMain.filter(
    (p) => p.district === 'preobrazhensky' && p.giftStatus === 'picked_up',
  ).length;
  const svetlyCanPickUp = activeMain.filter(
    (p) =>
      p.district === 'svetly' &&
      (p.giftStatus === 'code_sent' || p.giftStatus === 'ready_for_pickup'),
  ).length;
  const preobrazCanPickUp = activeMain.filter(
    (p) =>
      p.district === 'preobrazhensky' &&
      (p.giftStatus === 'code_sent' || p.giftStatus === 'ready_for_pickup'),
  ).length;

  const anyPaired = DISTRICT_IDS.some((d) => Boolean(settings.districts?.[d]?.pairedAt));

  const waveStats = (() => {
    const activeWaves = new Map<string, Participant[]>();
    for (const p of mainParticipants) {
      if (p.isTest || p.isExcluded || !p.waveGroupId) continue;
      const list = activeWaves.get(p.waveGroupId) ?? [];
      list.push(p);
      activeWaves.set(p.waveGroupId, list);
    }
    let fullyOrdered = 0;
    let fullyArrived = 0;
    let fullyUnlocked = 0;
    let fullyPickedUp = 0;
    for (const members of activeWaves.values()) {
      const okOrdered =
        members.length > 0 &&
        members.every((m) => {
          const t = m.assignedRecipientId ? byId.get(m.assignedRecipientId) : undefined;
          return (
            !t ||
            Boolean(t.coveredByReserveId) ||
            (t.giftStatus !== 'pending' && !(t.giftStatus === 'issue' && !t.orderMarketplace))
          );
        });
      if (okOrdered) fullyOrdered += 1;

      const okArrived =
        members.length > 0 &&
        members.every((m) =>
          ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'ready_for_pickup', 'picked_up'].includes(
            m.giftStatus,
          ),
        );
      if (okArrived) fullyArrived += 1;

      const okUnlocked =
        members.length > 0 &&
        members.every(
          (m) =>
            Boolean(m.waveUnlockedAt) ||
            m.giftStatus === 'code_sent' ||
            m.giftStatus === 'ready_for_pickup' ||
            m.giftStatus === 'picked_up',
        );
      if (okUnlocked) fullyUnlocked += 1;

      const okPickedUp =
        members.length > 0 && members.every((m) => m.giftStatus === 'picked_up');
      if (okPickedUp) fullyPickedUp += 1;
    }
    return { total: activeWaves.size, fullyOrdered, fullyArrived, fullyUnlocked, fullyPickedUp };
  })();

  const toggleDistrictRegistration = async (d: DistrictId) => {
    const cur = settings.districts?.[d] ?? {
      registrationOpen: true,
      pairedAt: null,
      pvzAnnouncedAt: null,
      autoExcludedAt: null,
    };
    await onUpdateSettings({
      districts: {
        ...settings.districts,
        [d]: {
          ...cur,
          registrationOpen: !cur.registrationOpen,
        },
      },
    });
  };

  const hasAttentionItems = issuesCount > 0 || freshCount > 0 || excludedCount > 0;

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Участников в базе</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {mainParticipants.length}
            </span>
            <span className="text-xs text-slate-500 tabular-nums text-right">
              Светлый: {svetlyCount} · Преобр.: {preobrazCount}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Привязка Telegram / MAX</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {linkedCount} / {mainParticipants.length}
            </span>
            <span className="text-xs text-slate-500">бота подключили</span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Заказы на WB / Ozon</div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {anyPaired ? `${orderedCount} / ${mainParticipants.length}` : 'Ждём пары'}
            </span>
            <span className="text-xs text-slate-500">
              {anyPaired ? 'оформили подарки' : 'без жеребьёвки'}
            </span>
          </div>
          {anyPaired && waveStats.total > 0 && (
            <div className="mt-1.5 text-xs font-semibold text-emerald-700 tabular-nums">
              Кругов купили все: {waveStats.fullyOrdered} из {waveStats.total}
            </div>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500">Подарки в ПВЗ</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold text-slate-900 tabular-nums">
              {anyPaired ? `${arrivedCount} / ${activeMain.length}` : 'Ждём пары'}
            </span>
            <span className="text-xs text-slate-500 tabular-nums">
              {anyPaired ? `забрали: ${pickedUpCount}` : ''}
            </span>
          </div>
          {anyPaired && waveStats.total > 0 && (
            <div className="mt-1.5 text-xs font-semibold text-amber-700 tabular-nums">
              Кругов полностью в ПВЗ: {waveStats.fullyArrived} из {waveStats.total}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={openIssuesModal}
          className={`text-left rounded-xl p-5 border transition-colors group cursor-pointer ${
            issuesCount > 0
              ? 'bg-red-50/40 border-red-200 hover:border-red-400 hover:bg-red-50/70'
              : freshCount > 0
                ? 'bg-amber-50/40 border-amber-200 hover:border-amber-400 hover:bg-amber-50/70'
                : 'bg-white border-slate-200 hover:border-slate-400 hover:bg-slate-50/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600">Исключения и проблемы</span>
            <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-transform group-hover:translate-x-0.5 shrink-0" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-bold tabular-nums ${
                issuesCount > 0 ? 'text-red-600' : 'text-slate-900'
              }`}
            >
              {issuesCount}
            </span>
            <span className="text-xs text-slate-500 tabular-nums text-right">
              исключено: {excludedCount}
              {freshCount > 0 ? ` · свеж.код: ${freshCount}` : ''}
            </span>
          </div>
          <div className="mt-1.5 text-xs font-semibold text-orange-700 group-hover:underline">
            {hasAttentionItems ? 'Нажмите, чтобы посмотреть детали' : 'Список пуст — открыть'}
          </div>
        </button>
      </section>

      {/* Gift Pickup Funnel & Live Counters */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-emerald-600" />
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Счётчик выдачи подарков
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {anyPaired
                ? `Забрали ${pickedUpCount} из ${activeMain.length} (${pickedPct}%) · Уже можно забирать или забрали: ${canPickUpOrDoneCount} (${canPickUpOrDonePct}%)`
                : 'Появится прогресс сразу после жеребьёвки и заказов'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('pickup')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              Заказы и коды
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Stacked Progress Bar */}
        {activeMain.length > 0 && (
          <div
            className="h-3 w-full rounded-full overflow-hidden bg-slate-100 flex"
            aria-label="Распределение подарков по этапам"
          >
            {pickedUpCount > 0 && (
              <div
                style={{ width: `${(pickedUpCount / activeMain.length) * 100}%` }}
                className="bg-emerald-500 transition-all"
                title={`Уже забрали: ${pickedUpCount}`}
              />
            )}
            {canPickUpNowCount > 0 && (
              <div
                style={{ width: `${(canPickUpNowCount / activeMain.length) * 100}%` }}
                className="bg-sky-500 transition-all"
                title={`Можно забирать (код открыт): ${canPickUpNowCount}`}
              />
            )}
            {waitingCodeInPvzCount > 0 && (
              <div
                style={{ width: `${(waitingCodeInPvzCount / activeMain.length) * 100}%` }}
                className="bg-amber-400 transition-all"
                title={`В ПВЗ — ждёт код / круг: ${waitingCodeInPvzCount}`}
              />
            )}
            {inTransitCount > 0 && (
              <div
                style={{ width: `${(inTransitCount / activeMain.length) * 100}%` }}
                className="bg-indigo-400 transition-all"
                title={`Едет в ПВЗ: ${inTransitCount}`}
              />
            )}
            {issueWithOrderCount > 0 && (
              <div
                style={{ width: `${(issueWithOrderCount / activeMain.length) * 100}%` }}
                className="bg-rose-500 transition-all"
                title={`Проблема с выдачей: ${issueWithOrderCount}`}
              />
            )}
          </div>
        )}

        {/* 5-Stage Breakdown Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <button
            type="button"
            onClick={() => onNavigate('pickup')}
            className="text-left p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/45 hover:bg-emerald-50/80 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-emerald-900">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
                Уже забрали
              </span>
              <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                {pickedPct}%
              </span>
            </div>
            <div className="mt-1.5 text-2xl font-bold text-emerald-800 tabular-nums">
              {pickedUpCount}
            </div>
            <div className="mt-1 text-[11px] text-emerald-800/80 tabular-nums">
              Светлый: {svetlyPickedUp} · Преобр.: {preobrazPickedUp}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('pickup')}
            className="text-left p-3.5 rounded-xl border border-sky-200 bg-sky-50/45 hover:bg-sky-50/80 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-sky-900">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-sky-500 shrink-0" />
                Можно забирать
              </span>
              <QrCode className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-sky-800 tabular-nums">
              {canPickUpNowCount}
            </div>
            <div className="mt-1 text-[11px] text-sky-900/80 tabular-nums">
              Код открыт · Св.: {svetlyCanPickUp} · Пр.: {preobrazCanPickUp}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('pairing')}
            className="text-left p-3.5 rounded-xl border border-amber-200 bg-amber-50/45 hover:bg-amber-50/80 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-amber-950">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                В ПВЗ (ждёт код)
              </span>
              <Gift className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-amber-800 tabular-nums">
              {waitingCodeInPvzCount}
            </div>
            <div className="mt-1 text-[11px] text-amber-900/85 tabular-nums">
              В сейфе: {inSafeWaitingUnlockCount} · Ждут скрин/день: {waitingPhotoOrDayCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('pickup')}
            className="text-left p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50/75 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-indigo-950">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-indigo-400 shrink-0" />
                Едет в ПВЗ
              </span>
              <Truck className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            </div>
            <div className="mt-1.5 text-2xl font-bold text-indigo-900 tabular-nums">
              {inTransitCount}
            </div>
            <div className="mt-1 text-[11px] text-indigo-900/80 tabular-nums">
              Всего доехало в ПВЗ: {arrivedCount}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('participants')}
            className="text-left p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 hover:bg-slate-100/80 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-slate-400 shrink-0" />
                Не заказано
              </span>
              {issueWithOrderCount > 0 && (
                <span className="text-[11px] font-semibold text-rose-600 tabular-nums">
                  проблем: {issueWithOrderCount}
                </span>
              )}
            </div>
            <div className="mt-1.5 text-2xl font-bold text-slate-800 tabular-nums">
              {notOrderedCount}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
              Осталось получить: {Math.max(0, activeMain.length - pickedUpCount)}
            </div>
          </button>
        </div>

        {/* Wave Progress Footer */}
        {anyPaired && waveStats.total > 0 && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span>
                Кругов всего: <strong className="text-slate-900">{waveStats.total}</strong>
              </span>
              <span>
                Все в ПВЗ: <strong className="text-amber-700">{waveStats.fullyArrived}</strong>
              </span>
              <span>
                Коды открыты: <strong className="text-sky-700">{waveStats.fullyUnlocked}</strong>
              </span>
              <span>
                Все забрали: <strong className="text-emerald-700">{waveStats.fullyPickedUp}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('pairing')}
              className="text-xs font-semibold text-orange-700 hover:underline"
            >
              Подробнее по кругам →
            </button>
          </div>
        )}
      </section>

      {/* Registration & Quick Actions Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3.5">
        <div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Регистрация и быстрый переход
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Бюджет: {settings.budget} · Без квартир, ФИО и телефонов
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {DISTRICT_IDS.map((d) => {
            const isOpen = settings.districts?.[d]?.registrationOpen ?? true;
            const shortName = getDistrictMeta(d).shortName;
            return (
              <button
                key={d}
                type="button"
                onClick={() => toggleDistrictRegistration(d)}
                className={`px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  isOpen
                    ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200'
                    : 'text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                {shortName}: {isOpen ? 'открыта' : 'закрыта'}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onNavigate('pairing')}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors whitespace-nowrap"
          >
            Перейти к жеребьёвке
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('pickup')}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Заказы и коды
          </button>
        </div>
      </section>

      {/* Main Settings & Team Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Team & Helpers */}
        <div className="lg:col-span-7">
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-2">
              <Users className="w-4 h-4 text-orange-600" />
              <h2 className="text-base font-bold text-slate-900">Команда и помощники</h2>
            </div>
            <p className="text-xs text-slate-500 mb-3 leading-relaxed">
              Список команды двора. Чтобы соорганизатор мог заходить в{' '}
              <span className="font-mono">/admin</span>, включите{' '}
              <strong className="text-slate-700">«Дать вход»</strong> и передайте его личный код.
            </p>

            {helperError && (
              <div className="mb-3 p-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {helperError}
              </div>
            )}

            <div className="divide-y divide-slate-100">
              {settings.helpers.map((h) => (
                <div key={h.id} className="py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {h.nick}
                        </span>
                        {h.canAccessAdmin && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded">
                            Вход в админку
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500">
                        {getHouseName(h.building)} · {h.role}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleHelperAdminAccess(h)}
                        title={
                          h.canAccessAdmin
                            ? 'Закрыть доступ в админку'
                            : 'Выдать личный код входа в админку'
                        }
                        className={`px-2 py-1 text-[11px] font-semibold rounded border transition-colors ${
                          h.canAccessAdmin
                            ? 'text-slate-600 bg-slate-50 hover:bg-slate-100 border-slate-200'
                            : 'text-orange-700 bg-orange-50 hover:bg-orange-100 border-orange-200'
                        }`}
                      >
                        {h.canAccessAdmin ? 'Закрыть вход' : 'Дать вход'}
                      </button>
                      {settings.helpers.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveHelper(h.id)}
                          aria-label={`Удалить помощника ${h.nick}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {h.canAccessAdmin && h.adminCode && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-emerald-50/60 border border-emerald-200/80 rounded-lg text-xs">
                      <span className="inline-flex items-center gap-1.5 text-emerald-900 min-w-0">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>Код входа в /admin:</span>
                        <span className="font-mono font-bold select-all truncate">
                          {h.adminCode}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyHelperCode(h.id, h.adminCode!)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 shrink-0"
                      >
                        {copiedHelperId === h.id ? (
                          <>
                            <Check className="w-3 h-3" />
                            Скопировано
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Копировать
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddHelper}
              className="mt-4 pt-3 border-t border-slate-100 space-y-2.5"
            >
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Имя или @ник"
                  value={newHelperNick}
                  onChange={(e) => setNewHelperNick(e.target.value)}
                  className="col-span-2 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <select
                  value={newHelperBuilding}
                  onChange={(e) => setNewHelperBuilding(Number(e.target.value))}
                  className="px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                >
                  <optgroup label="Светлый">
                    {YARD_HOUSES.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.shortName}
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
                </select>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Роль (Соорганизатор / ПВЗ)"
                  value={newHelperRole}
                  onChange={(e) => setNewHelperRole(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить
                </button>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={newHelperCanAdmin}
                  onChange={(e) => setNewHelperCanAdmin(e.target.checked)}
                  className="rounded border-slate-300 text-orange-600 focus:ring-orange-500"
                />
                <span>Дать вход в админку (/admin)</span>
              </label>

              {newHelperCanAdmin && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={newHelperAdminCode}
                    onChange={(e) => setNewHelperAdminCode(e.target.value)}
                    placeholder="Пароль для входа (мин. 6 симв.)"
                    className="flex-1 px-2.5 py-1.5 text-xs font-mono border border-emerald-300 bg-emerald-50/40 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => setNewHelperAdminCode(generateAccessCode())}
                    title="Сгенерировать новый код"
                    className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg bg-white"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </form>
          </section>
        </div>

        {/* Right: Pickup Point + Privacy */}
        <div className="lg:col-span-5 space-y-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-orange-600" />
                <h2 className="text-base font-bold text-slate-900">Пункт выдачи</h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLocationDraft(settings.pickupLocation);
                  setHoursDraft(settings.pickupHours);
                  setEditingLocation(!editingLocation);
                }}
                className="text-xs font-medium text-orange-600 hover:text-orange-700"
              >
                {editingLocation ? 'Отмена' : 'Изменить'}
              </button>
            </div>

            {editingLocation ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Место выдачи (ПВЗ рядом с домом)
                  </label>
                  <input
                    type="text"
                    value={locationDraft}
                    onChange={(e) => setLocationDraft(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Часы приёма и выдачи
                  </label>
                  <input
                    type="text"
                    value={hoursDraft}
                    onChange={(e) => setHoursDraft(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveLocation}
                  className="w-full px-4 py-2 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg transition-colors"
                >
                  Сохранить адрес пункта
                </button>
              </div>
            ) : (
              <div className="space-y-2 text-sm">
                <div className="font-medium text-slate-900">{settings.pickupLocation}</div>
                <div className="text-xs text-slate-500">
                  График ПВЗ: {settings.pickupHours}
                </div>
              </div>
            )}
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">Приватность соседей</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  В анкете нет квартир, ФИО и телефонов — только ник, дом на Подзолкова и подъезд.
                  После завершения обмена база очищается одной кнопкой.
                </p>
              </div>
            </div>
          </section>
        </div>
      </div>

      {/* Issues & Exclusions Drilldown Modal */}
      {issuesModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-3 sm:p-4"
          onClick={() => setIssuesModalOpen(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full shadow-xl max-h-[88vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    Проблемы, свежие коды и исключения
                  </h3>
                  <p className="text-xs text-slate-500 tabular-nums">
                    Проблем: {issuesCount} · Запросов свежего кода: {freshCount} · Исключено:{' '}
                    {excludedCount}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIssuesModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Закрыть окно"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sub-tabs */}
            <div className="px-5 pt-3 pb-2 border-b border-slate-100 flex flex-wrap items-center gap-1.5 bg-slate-50/70">
              {(
                [
                  { id: 'issues' as const, label: `Проблемы (${issuesCount})` },
                  { id: 'fresh' as const, label: `Свежий код (${freshCount})` },
                  { id: 'excluded' as const, label: `Исключённые (${excludedCount})` },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setIssuesModalTab(tab.id)}
                  className={`px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg transition-colors tabular-nums whitespace-nowrap ${
                    issuesModalTab === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              {issuesModalTab === 'issues' && (
                <>
                  {issueParticipants.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-500">
                      Открытых проблем и уточнений по подаркам сейчас нет.
                    </div>
                  ) : (
                    issueParticipants.map((p) => {
                      const santa = santaByRecipientId.get(p.id);
                      return (
                        <div
                          key={p.id}
                          className="p-4 rounded-xl border border-red-200 bg-red-50/35 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-bold text-slate-900">
                                Получатель: {p.nick}{' '}
                                <span className="text-xs font-normal text-slate-500 tabular-nums">
                                  ({getHouseName(p.building)}, п.{p.entrance})
                                </span>
                              </div>
                              {santa && (
                                <div className="text-xs text-slate-600 mt-0.5">
                                  Санта: <span className="font-semibold">{santa.nick}</span> (
                                  {getHouseName(santa.building)}, п.{santa.entrance})
                                </div>
                              )}
                              {p.orderMarketplace && (
                                <div className="text-xs text-slate-600 mt-0.5">
                                  ПВЗ:{' '}
                                  <span className="font-medium">
                                    {p.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                                    {p.orderPvzAddress}
                                  </span>
                                </div>
                              )}
                            </div>

                            <span className="text-xs font-semibold text-red-700">
                              Требует уточнения
                            </span>
                          </div>

                          <div className="p-2.5 rounded-lg bg-white border border-red-200/80 text-xs text-slate-800">
                            <span className="font-semibold text-red-800">Причина / заметка: </span>
                            {p.issueNote?.trim()
                              ? p.issueNote
                              : 'Причина не указана — проверьте переписку с участником или Сантой.'}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[11px] text-slate-500">Получатель:</span>
                              <ParticipantContactButtons
                                participant={p}
                                onOpenContact={setContactTarget}
                                compact
                              />
                              {santa && (
                                <>
                                  <span className="text-[11px] text-slate-500 ml-1">Санта:</span>
                                  <ParticipantContactButtons
                                    participant={santa}
                                    onOpenContact={setContactTarget}
                                    compact
                                  />
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                setIssuesModalOpen(false);
                                onNavigate('pickup');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
                            >
                              В «Заказы и коды»
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {issuesModalTab === 'fresh' && (
                <>
                  {freshRequestParticipants.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-500">
                      Незакрытых запросов на свежий QR-код сейчас нет.
                    </div>
                  ) : (
                    freshRequestParticipants.map((p) => {
                      const santa = santaByRecipientId.get(p.id);
                      return (
                        <div
                          key={p.id}
                          className="p-4 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <div className="text-sm font-bold text-slate-900">
                                {p.nick} ждёт свежий QR-код
                              </div>
                              {santa && (
                                <div className="text-xs text-slate-700 mt-0.5">
                                  Санта (должен прислать код):{' '}
                                  <span className="font-semibold">{santa.nick}</span>
                                </div>
                              )}
                              {p.orderMarketplace && (
                                <div className="text-xs text-slate-600 mt-0.5">
                                  ПВЗ: {p.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                                  {p.orderPvzAddress}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap items-center gap-2">
                              {santa && (
                                <>
                                  <span className="text-[11px] text-slate-500">Санта:</span>
                                  <ParticipantContactButtons
                                    participant={santa}
                                    onOpenContact={setContactTarget}
                                    compact
                                  />
                                </>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setIssuesModalOpen(false);
                                onNavigate('pairing');
                              }}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 rounded-lg"
                            >
                              Открыть в «Жеребьёвке»
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {issuesModalTab === 'excluded' && (
                <>
                  {excludedParticipants.length === 0 ? (
                    <div className="py-10 text-center text-sm text-slate-500">
                      Исключённых участников нет.
                    </div>
                  ) : (
                    excludedParticipants.map((p) => (
                      <div
                        key={p.id}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold text-slate-900">
                              {p.nick}{' '}
                              <span className="text-xs font-normal text-slate-500 tabular-nums">
                                ({getHouseName(p.building)}, п.{p.entrance})
                              </span>
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {getDistrictMeta(p.district).shortName}
                              {p.issueNote ? ` · ${p.issueNote}` : ''}
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={restoringId === p.id}
                            onClick={() => void handleRestoreExcluded(p.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg disabled:opacity-50"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            {restoringId === p.id ? 'Возврат...' : 'Вернуть в игру'}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <ParticipantContactButtons
                            participant={p}
                            onOpenContact={setContactTarget}
                            compact
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setIssuesModalOpen(false);
                              onNavigate('participants');
                            }}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-slate-950"
                          >
                            Открыть в «Участниках»
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <ParticipantContactModal
        participant={contactTarget}
        adminToken={adminToken}
        onClose={() => setContactTarget(null)}
      />
    </div>
  );
}
