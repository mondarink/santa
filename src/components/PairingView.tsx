import { useMemo, useState } from 'react';
import { Check, Copy, Eye, RefreshCw, Shuffle, Unlock, UserX, X } from 'lucide-react';
import type { AdminStateResponse, EventSettings, GiftStatus, Participant } from '../types';
import {
  computeEstimatedStorageDeadlineDate,
  DISTRICT_IDS,
  type DistrictId,
  formatShortRuDate,
  formatWaveDayLabel,
  getDaysLeftUntilKrasnoyarskDate,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
  inferOrderEtaEndDate,
} from '../lib/houses';
import {
  ParticipantContactButtons,
  ParticipantContactModal,
} from './ParticipantContactModal';
import { WaveCircleGraph } from './WaveCircleGraph';

interface PairingViewProps {
  settings: EventSettings;
  participants: Participant[];
  adminToken: string;
  onRunPairing: (district: DistrictId) => Promise<void>;
  onStateUpdated: (next: AdminStateResponse) => void;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
}

const WAVE_MEMBER_STATUS_RU: Record<GiftStatus, string> = {
  pending: 'Не заказан',
  ordered: 'Едет в ПВЗ',
  arrived_pvz: 'В ПВЗ',
  pickup_day_chosen: 'Ждёт код',
  code_sent: 'Код открыт',
  picked_up: 'Получен',
  issue: 'Проблема',
  ready_for_pickup: 'К выдаче',
};

export function PairingView({
  settings,
  participants,
  adminToken,
  onRunPairing,
  onStateUpdated,
  onToggleExcluded,
}: PairingViewProps) {
  const [activeDistrict, setActiveDistrict] = useState<DistrictId>('svetly');
  const [running, setRunning] = useState(false);
  const [waveActionBusy, setWaveActionBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waveNotice, setWaveNotice] = useState<string | null>(null);
  const [selectedSantaId, setSelectedSantaId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [contactTarget, setContactTarget] = useState<Participant | null>(null);
  const [waveFilter, setWaveFilter] = useState<'all' | 'urgent' | 'complete' | 'incomplete'>('all');
  const [selectedNodeByWave, setSelectedNodeByWave] = useState<Record<string, string>>({});

  const districtMeta = getDistrictMeta(activeDistrict);
  const districtPairedAt = settings.districts?.[activeDistrict]?.pairedAt ?? null;

  const districtParticipants = useMemo(
    () => participants.filter((p) => p.district === activeDistrict && !p.isTest),
    [participants, activeDistrict],
  );

  const mainParticipants = useMemo(
    () => districtParticipants.filter((p) => !p.isReserveSanta && !p.isExcluded),
    [districtParticipants],
  );
  const isRowOrdered = (m: Participant) =>
    m.giftStatus !== 'pending' && !(m.giftStatus === 'issue' && !m.orderMarketplace);
  const orderedCount = useMemo(
    () => mainParticipants.filter(isRowOrdered).length,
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

  const waves = useMemo(() => {
    const groups = new Map<string, Participant[]>();
    for (const p of mainParticipants) {
      if (!p.waveGroupId) continue;
      const list = groups.get(p.waveGroupId) ?? [];
      list.push(p);
      groups.set(p.waveGroupId, list);
    }
    const sortedEntries = Array.from(groups.entries()).sort((a, b) => {
      const na = Number(a[0].match(/-(\d+)$/)?.[1] ?? 0);
      const nb = Number(b[0].match(/-(\d+)$/)?.[1] ?? 0);
      return na - nb;
    });
    return sortedEntries.map(([waveId, rawMembers], index) => {
      const mById = new Map(rawMembers.map((m) => [m.id, m]));
      const ordered: Participant[] = [];
      const seen = new Set<string>();
      let cur: Participant | undefined = rawMembers[0];
      while (cur && !seen.has(cur.id)) {
        ordered.push(cur);
        seen.add(cur.id);
        cur = cur.assignedRecipientId ? mById.get(cur.assignedRecipientId) : undefined;
      }
      for (const m of rawMembers) {
        if (!seen.has(m.id)) ordered.push(m);
      }
      const arrivedCount = ordered.filter((m) =>
        ['arrived_pvz', 'pickup_day_chosen', 'code_sent', 'picked_up'].includes(m.giftStatus),
      ).length;
      const orderedWaveCount = ordered.filter((m) => {
        const target = m.assignedRecipientId ? byId.get(m.assignedRecipientId) : undefined;
        return !target || Boolean(target.coveredByReserveId) || isRowOrdered(target);
      }).length;
      const allOrdered = ordered.length > 0 && orderedWaveCount === ordered.length;
      const votedCount = ordered.filter((m) => Boolean(m.waveVote)).length;
      const submittedCount = ordered.filter(
        (m) =>
          Boolean(m.waveCodeSubmittedAt) ||
          m.giftStatus === 'code_sent' ||
          m.giftStatus === 'picked_up',
      ).length;
      const pickedUpCount = ordered.filter((m) => m.giftStatus === 'picked_up').length;
      const allUnlocked =
        ordered.length > 0 &&
        ordered.every(
          (m) => Boolean(m.waveUnlockedAt) || m.giftStatus === 'code_sent' || m.giftStatus === 'picked_up',
        );
      const day1Date = ordered.find((m) => m.waveDay1Date)?.waveDay1Date ?? null;
      const day2Date = ordered.find((m) => m.waveDay2Date)?.waveDay2Date ?? null;
      const agreedDate = ordered.find((m) => m.waveAgreedDate)?.waveAgreedDate ?? null;
      const voteStartedAt = ordered.find((m) => m.waveVoteStartedAt)?.waveVoteStartedAt ?? null;

      let stageLabel = 'Ожидаем заказы';
      if (pickedUpCount === ordered.length) {
        stageLabel = 'Все подарки получены';
      } else if (allUnlocked) {
        stageLabel = `Коды открыты (${pickedUpCount}/${ordered.length} забрали)`;
      } else if (submittedCount > 0) {
        stageLabel = `Сбор кодов в сейф (${submittedCount}/${ordered.length})`;
      } else if (agreedDate) {
        stageLabel = `День: ${formatWaveDayLabel(agreedDate)}`;
      } else if (voteStartedAt) {
        stageLabel = `Голосование (${votedCount}/${ordered.length})`;
      } else if (arrivedCount > 0) {
        stageLabel = allOrdered
          ? `Все заказали · в ПВЗ: ${arrivedCount}/${ordered.length}`
          : `Заказано: ${orderedWaveCount}/${ordered.length} · в ПВЗ: ${arrivedCount}/${ordered.length}`;
      } else if (allOrdered) {
        stageLabel = `Все заказали (${orderedWaveCount}/${ordered.length})`;
      } else if (orderedWaveCount > 0) {
        stageLabel = `Заказано: ${orderedWaveCount}/${ordered.length}`;
      }

      type MinPvzDeadlineInfo = { nick: string; dateIso: string; daysLeft: number };
      type MaxOrderedEtaInfo = { nick: string; dateIso: string; etaLabel: string };

      const arrivedCandidates: MinPvzDeadlineInfo[] = [];
      const etaCandidates: MaxOrderedEtaInfo[] = [];

      for (const m of ordered) {
        if (
          ['arrived_pvz', 'pickup_day_chosen'].includes(m.giftStatus) &&
          !m.earlyRescueState
        ) {
          const effIso =
            m.pvzStorageDeadlineDate ||
            computeEstimatedStorageDeadlineDate(m.orderMarketplace, m.pvzArrivedAt);
          const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
          if (daysLeft !== null) {
            arrivedCandidates.push({ nick: m.nick, dateIso: effIso, daysLeft });
          }
        }
        if (m.giftStatus === 'ordered' && m.orderEtaLabel) {
          const etaEndIso = inferOrderEtaEndDate(m.orderEtaLabel);
          if (etaEndIso) {
            etaCandidates.push({ nick: m.nick, dateIso: etaEndIso, etaLabel: m.orderEtaLabel });
          }
        }
      }

      const urgentPvzCount = arrivedCandidates.filter((c) => c.daysLeft <= 2).length;
      const minPvzDeadline: MinPvzDeadlineInfo | null =
        arrivedCandidates.length > 0
          ? arrivedCandidates.reduce((best, cur) => (cur.dateIso < best.dateIso ? cur : best))
          : null;
      const maxOrderedEta: MaxOrderedEtaInfo | null =
        etaCandidates.length > 0
          ? etaCandidates.reduce((best, cur) => (cur.dateIso > best.dateIso ? cur : best))
          : null;

      const hasStorageConflict = Boolean(
        minPvzDeadline &&
          maxOrderedEta &&
          (maxOrderedEta.dateIso > minPvzDeadline.dateIso ||
            (() => {
              const dMin = Date.parse(`${minPvzDeadline.dateIso}T12:00:00Z`);
              const dMax = Date.parse(`${maxOrderedEta.dateIso}T12:00:00Z`);
              return (
                minPvzDeadline.daysLeft <= 5 &&
                Number.isFinite(dMin) &&
                Number.isFinite(dMax) &&
                (dMin - dMax) / 86400_000 <= 2
              );
            })()),
      );

      return {
        index: index + 1,
        waveId,
        members: ordered,
        arrivedCount,
        orderedWaveCount,
        allOrdered,
        votedCount,
        submittedCount,
        pickedUpCount,
        allUnlocked,
        day1Date,
        day2Date,
        agreedDate,
        voteStartedAt,
        stageLabel,
        minPvzDeadline,
        maxOrderedEta,
        urgentPvzCount,
        hasStorageConflict,
      };
    });
  }, [mainParticipants, byId]);

  const fullyOrderedWavesCount = useMemo(
    () => waves.filter((w) => w.allOrdered).length,
    [waves],
  );
  const urgentWavesCount = useMemo(
    () => waves.filter((w) => w.hasStorageConflict || w.urgentPvzCount > 0).length,
    [waves],
  );
  const filteredWaves = useMemo(() => {
    if (waveFilter === 'urgent') {
      return waves.filter((w) => w.hasStorageConflict || w.urgentPvzCount > 0);
    }
    if (waveFilter === 'complete') return waves.filter((w) => w.allOrdered);
    if (waveFilter === 'incomplete') return waves.filter((w) => !w.allOrdered);
    return waves;
  }, [waves, waveFilter]);

  const linkedMainCount = useMemo(
    () => mainParticipants.filter((p) => p.telegramConnected || p.maxConnected).length,
    [mainParticipants],
  );

  const selectedSanta = selectedSantaId ? byId.get(selectedSantaId) : undefined;
  const selectedRecipient =
    selectedSanta?.assignedRecipientId ? byId.get(selectedSanta.assignedRecipientId) : undefined;

  const handlePair = async () => {
    setError(null);
    setWaveNotice(null);
    setRunning(true);
    try {
      await onRunPairing(activeDistrict);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка жеребьёвки');
    } finally {
      setRunning(false);
    }
  };

  const runWaveAction = async (
    waveId: string,
    action: 'force-today' | 'force-unlock' | 'reset-codes',
    doneText: string,
  ) => {
    setWaveActionBusy(`${waveId}:${action}`);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(`/api/admin/waves/${encodeURIComponent(waveId)}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось обновить волну.');
        return;
      }
      onStateUpdated(data as AdminStateResponse);
      setWaveNotice(doneText);
    } catch {
      setError('Ошибка соединения при обновлении волны.');
    } finally {
      setWaveActionBusy(null);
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
            (p) => !p.isTest && p.district === d && !p.isReserveSanta && !p.isExcluded,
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
                setWaveNotice(null);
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
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            Жеребьёвка и круги: {districtMeta.name} (/pair)
          </h2>
          <p className="text-sm text-slate-600 mt-1 max-w-2xl">
            Участники района «{districtMeta.shortName}» автоматически делятся на мини-круги (по 3–4
            человека) для безопасной одновременной выдачи кодов. Алгоритм исключает выпадение себе и
            рассылает анкеты в Telegram и MAX.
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

      {waveNotice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-medium text-emerald-900">
          {waveNotice}
        </div>
      )}

      {/* Summary metrics */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">Готово к кругам</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
            {mainParticipants.length} чел.
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">Волн (кругов)</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
            {waves.length}
          </div>
          {waves.length > 0 && (
            <div className="mt-0.5 text-[11px] sm:text-xs font-semibold text-emerald-700 tabular-nums">
              Купили все: {fullyOrderedWavesCount}/{waves.length}
            </div>
          )}
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">ТГ / MAX подключён</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-emerald-700 tabular-nums">
            {linkedMainCount} из {mainParticipants.length}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">Оформлено заказов</div>
          <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900 tabular-nums">
            {orderedCount} из {mainParticipants.length}
          </div>
        </div>
      </section>

      {/* Waves / Circles Inspector */}
      {waves.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Круги и волны выдачи ({waves.length}) · Полностью купили:{' '}
                <span className="text-emerald-700 tabular-nums">
                  {fullyOrderedWavesCount} из {waves.length}
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                Состояние каждого 3–4-местного круга: кто кому дарит, голоса за день, сейф кодов и
                связь в ТГ / MAX
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all' as const, label: `Все (${waves.length})` },
                  ...(urgentWavesCount > 0
                    ? [{ id: 'urgent' as const, label: `Срочный ПВЗ (${urgentWavesCount})` }]
                    : []),
                  { id: 'complete' as const, label: `Купили все (${fullyOrderedWavesCount})` },
                  {
                    id: 'incomplete' as const,
                    label: `Ещё заказывают (${waves.length - fullyOrderedWavesCount})`,
                  },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWaveFilter(tab.id)}
                  className={`px-3 py-2 min-h-[40px] rounded-lg text-xs font-semibold transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                    waveFilter === tab.id
                      ? tab.id === 'urgent'
                        ? 'bg-red-700 text-white'
                        : 'bg-slate-900 text-white'
                      : tab.id === 'urgent'
                        ? 'bg-red-50 border border-red-200 text-red-800 hover:bg-red-100'
                        : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4">
            {filteredWaves.map((wave) => (
              <div
                key={wave.waveId}
                className="bg-white border border-slate-200 rounded-xl overflow-hidden"
              >
                {/* Wave header */}
                <div className="p-4 sm:px-5 bg-slate-50/70 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        Волна #{wave.index} ({wave.members.length} чел.)
                      </span>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          wave.allOrdered ? 'text-emerald-700' : 'text-orange-700'
                        }`}
                      >
                        · {wave.stageLabel}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400">{wave.waveId}</span>
                    </div>
                    <div className="text-xs text-slate-700 font-medium">
                      Круг: {wave.members.map((m) => m.nick).join(' → ')} → {wave.members[0]?.nick}
                    </div>
                    {wave.day1Date && wave.day2Date && (
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        Варианты голосования: День 1 ({formatWaveDayLabel(wave.day1Date)}) · День 2 (
                        {formatWaveDayLabel(wave.day2Date)})
                        {wave.agreedDate && (
                          <span className="ml-2 font-semibold text-emerald-700">
                            · Итог: {formatWaveDayLabel(wave.agreedDate)}
                          </span>
                        )}
                      </div>
                    )}
                    {(wave.hasStorageConflict || wave.urgentPvzCount > 0) && wave.minPvzDeadline && (
                      <div className="text-[11px] font-semibold text-red-700 tabular-nums">
                        {wave.hasStorageConflict && wave.maxOrderedEta
                          ? `Конфликт сроков: посылка ${wave.minPvzDeadline.nick} хранится до ${formatShortRuDate(wave.minPvzDeadline.dateIso)} (ост. ${wave.minPvzDeadline.daysLeft} дн.), а заказ ${wave.maxOrderedEta.nick} приедет ${wave.maxOrderedEta.etaLabel}`
                          : `Критичный срок ПВЗ (${wave.urgentPvzCount} шт.): у ${wave.minPvzDeadline.nick} хранится до ${formatShortRuDate(wave.minPvzDeadline.dateIso)} (ост. ${wave.minPvzDeadline.daysLeft} дн.)`}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={waveActionBusy !== null}
                      onClick={() =>
                        runWaveAction(
                          wave.waveId,
                          'force-today',
                          `Для волны #${wave.index} назначен день выдачи: сегодня (разослано утреннее уведомление).`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Назначить сегодня
                    </button>
                    <button
                      type="button"
                      disabled={
                        waveActionBusy !== null || wave.submittedCount === 0 || wave.allUnlocked
                      }
                      onClick={() =>
                        runWaveAction(
                          wave.waveId,
                          'force-unlock',
                          `Сданные коды в волне #${wave.index} открыты получателям.`,
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      Открыть коды
                    </button>
                    <button
                      type="button"
                      disabled={waveActionBusy !== null || wave.submittedCount === 0}
                      onClick={() =>
                        runWaveAction(
                          wave.waveId,
                          'reset-codes',
                          `Сейф кодов волны #${wave.index} очищен.`,
                        )
                      }
                      className="px-3 py-2 min-h-[40px] text-xs font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-40"
                    >
                      Сбросить сейф
                    </button>
                  </div>
                </div>

                {/* Interactive Graphical Circle + Node Inspector */}
                <WaveCircleGraph
                  waveIndex={wave.index}
                  waveId={wave.waveId}
                  members={wave.members}
                  orderedWaveCount={wave.orderedWaveCount}
                  arrivedCount={wave.arrivedCount}
                  pickedUpCount={wave.pickedUpCount}
                  byId={byId}
                  adminToken={adminToken}
                  onStateUpdated={onStateUpdated}
                  onToggleExcluded={onToggleExcluded}
                  onOpenContact={setContactTarget}
                  selectedMemberId={selectedNodeByWave[wave.waveId] ?? null}
                  onSelectMember={(memberId) =>
                    setSelectedNodeByWave((prev) => ({ ...prev, [wave.waveId]: memberId }))
                  }
                />

                {/* Mobile Wave Members List (zero horizontal overflow) */}
                <div className="md:hidden divide-y divide-slate-200">
                  {wave.members.map((member) => {
                    const target = member.assignedRecipientId
                      ? byId.get(member.assignedRecipientId)
                      : undefined;
                    const myCodeReady = Boolean(
                      member.waveCodeSubmittedAt ||
                        member.giftStatus === 'code_sent' ||
                        member.giftStatus === 'picked_up',
                    );
                    const effPvzIso = ['arrived_pvz', 'pickup_day_chosen', 'code_sent'].includes(
                      member.giftStatus,
                    )
                      ? member.pvzStorageDeadlineDate ||
                        computeEstimatedStorageDeadlineDate(
                          member.orderMarketplace,
                          member.pvzArrivedAt,
                        )
                      : null;
                    const daysLeft = effPvzIso ? getDaysLeftUntilKrasnoyarskDate(effPvzIso) : null;
                    const pvzTone =
                      daysLeft !== null && daysLeft <= 2
                        ? 'text-red-700 font-bold'
                        : daysLeft !== null && daysLeft <= 5
                          ? 'text-amber-700 font-semibold'
                          : 'text-slate-500';
                    const isFocused = selectedNodeByWave[wave.waveId] === member.id;

                    return (
                      <div
                        key={member.id}
                        className={`p-3.5 space-y-2.5 ${isFocused ? 'bg-orange-50/40' : 'bg-white'}`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedNodeByWave((prev) => ({
                              ...prev,
                              [wave.waveId]: member.id,
                            }))
                          }
                          className="w-full flex items-start justify-between gap-2 text-left"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-900 truncate">
                              {member.nick}
                            </div>
                            <div className="text-[11px] text-slate-500 tabular-nums">
                              {getHouseName(member.building)} · Под. {member.entrance}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-orange-700 whitespace-nowrap shrink-0">
                            {isFocused ? 'Выбран в круге' : 'Показать в круге'}
                          </span>
                        </button>

                        <div className="grid grid-cols-1 gap-1.5 text-xs bg-slate-50/80 border border-slate-200/80 rounded-lg p-2.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-slate-500 shrink-0">Дарит соседу:</span>
                            {target ? (
                              <span className="font-semibold text-right text-slate-900">
                                → {target.nick}{' '}
                                <span
                                  className={
                                    !isRowOrdered(target) ? 'text-red-700 font-bold' : 'text-slate-500 font-normal'
                                  }
                                >
                                  ({WAVE_MEMBER_STATUS_RU[target.giftStatus] || target.giftStatus}
                                  {target.waveCodeSubmittedAt ? ', код сдан' : ''})
                                </span>
                              </span>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </div>

                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-slate-500 shrink-0">Входящий подарок:</span>
                            <span
                              className={`font-semibold text-right ${
                                !isRowOrdered(member) ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {WAVE_MEMBER_STATUS_RU[member.giftStatus] || member.giftStatus}
                              {member.orderMarketplace
                                ? ` · ${member.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'}`
                                : ''}
                            </span>
                          </div>

                          {member.orderPvzAddress && (
                            <div className="text-[11px] text-slate-500 text-right truncate">
                              {member.orderPvzAddress}
                            </div>
                          )}

                          {member.orderEtaLabel && member.giftStatus === 'ordered' && (
                            <div className="text-[11px] font-medium text-amber-700 text-right">
                              Приедет: {member.orderEtaLabel}
                            </div>
                          )}

                          {effPvzIso && (
                            <div className={`text-[11px] text-right tabular-nums ${pvzTone}`}>
                              Хранится до {formatShortRuDate(effPvzIso)}
                              {daysLeft !== null ? ` (${daysLeft} дн.)` : ''} ·{' '}
                              {member.pvzStorageDeadlineSource === 'exact'
                                ? 'подтверждено'
                                : 'приблизительно'}
                            </div>
                          )}

                          {member.earlyRescueState && (
                            <div className="text-[11px] font-semibold text-orange-700 text-right">
                              {member.earlyRescueState === 'mutual_escrow'
                                ? 'Взаимный сейф 1-на-1'
                                : member.earlyRescueState === 'pledge_required'
                                  ? 'Ждёт обязательство'
                                  : member.earlyRescueState === 'active_owed'
                                    ? 'Выдан досрочно (должен код)'
                                    : 'Досрочный закрыт'}
                            </div>
                          )}

                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[11px] tabular-nums">
                            <span className="text-slate-600">
                              Голос:{' '}
                              <strong className="text-slate-900">
                                {member.waveVote === 'day1'
                                  ? 'День 1'
                                  : member.waveVote === 'day2'
                                    ? 'День 2'
                                    : member.waveVote === 'any'
                                      ? 'Любой'
                                      : 'Нет'}
                              </strong>
                            </span>
                            <span className="text-slate-600">
                              Сейф:{' '}
                              <strong
                                className={
                                  member.giftStatus === 'picked_up' ||
                                  member.waveUnlockedAt ||
                                  member.giftStatus === 'code_sent'
                                    ? 'text-emerald-700'
                                    : myCodeReady
                                      ? 'text-orange-700'
                                      : 'text-slate-500'
                                }
                              >
                                {member.giftStatus === 'picked_up'
                                  ? 'Получен'
                                  : member.freshCodeRequestedAt
                                    ? 'Свежий код'
                                    : member.waveUnlockedAt || member.giftStatus === 'code_sent'
                                      ? `Открыт (${member.pickupCodeText ?? 'QR'})`
                                      : myCodeReady
                                        ? `В сейфе (${member.pickupCodeText ?? 'QR'})`
                                        : 'Ожидается'}
                              </strong>
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <ParticipantContactButtons
                            participant={member}
                            onOpenContact={setContactTarget}
                          />
                          <button
                            type="button"
                            onClick={() => onToggleExcluded(member.id, true)}
                            className="inline-flex items-center gap-1 px-3 py-2 min-h-[40px] text-xs font-semibold text-red-700 bg-red-50/70 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <UserX className="w-3.5 h-3.5" />
                            Исключить
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Members Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-white text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 px-4">Участник и связь</th>
                        <th className="py-2.5 px-4">Дарит соседу</th>
                        <th className="py-2.5 px-4">Входящий подарок</th>
                        <th className="py-2.5 px-4">Голос за день</th>
                        <th className="py-2.5 px-4">Сейф / код</th>
                        <th className="py-2.5 px-4 text-right">Действие</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {wave.members.map((member) => {
                        const target = member.assignedRecipientId
                          ? byId.get(member.assignedRecipientId)
                          : undefined;
                        const myCodeReady = Boolean(
                          member.waveCodeSubmittedAt ||
                            member.giftStatus === 'code_sent' ||
                            member.giftStatus === 'picked_up',
                        );
                        return (
                          <tr
                            key={member.id}
                            onClick={() =>
                              setSelectedNodeByWave((prev) => ({
                                ...prev,
                                [wave.waveId]: member.id,
                              }))
                            }
                            className={`cursor-pointer transition-colors ${
                              selectedNodeByWave[wave.waveId] === member.id
                                ? 'bg-orange-50/50'
                                : 'hover:bg-slate-50/70'
                            }`}
                          >
                            <td className="py-2.5 px-4 align-top space-y-1">
                              <div className="font-semibold text-slate-900">{member.nick}</div>
                              <div className="text-[11px] text-slate-500 tabular-nums">
                                {getHouseName(member.building)} · Под. {member.entrance}
                              </div>
                              <div onClick={(e) => e.stopPropagation()}>
                                <ParticipantContactButtons
                                  participant={member}
                                  onOpenContact={setContactTarget}
                                  compact
                                />
                              </div>
                            </td>

                            <td className="py-2.5 px-4 align-top">
                              {target ? (
                                <div>
                                  <div className="font-medium text-slate-900">→ {target.nick}</div>
                                  <div
                                    className={`text-[11px] ${
                                      !isRowOrdered(target)
                                        ? 'text-red-700 font-semibold'
                                        : 'text-slate-500'
                                    }`}
                                  >
                                    {WAVE_MEMBER_STATUS_RU[target.giftStatus] || target.giftStatus}
                                    {target.waveCodeSubmittedAt ? ' (код сдан)' : ''}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>

                            <td className="py-2.5 px-4 align-top">
                              <div
                                className={`font-medium ${
                                  !isRowOrdered(member) ? 'text-red-700' : 'text-slate-800'
                                }`}
                              >
                                {WAVE_MEMBER_STATUS_RU[member.giftStatus] || member.giftStatus}
                              </div>
                              {member.orderMarketplace && (
                                <div className="text-[11px] text-slate-500">
                                  {member.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                                  {member.orderPvzAddress}
                                </div>
                              )}
                              {member.orderEtaLabel && member.giftStatus === 'ordered' && (
                                <div className="text-[11px] font-medium text-amber-700 mt-0.5">
                                  Приедет: {member.orderEtaLabel}
                                </div>
                              )}
                              {['arrived_pvz', 'pickup_day_chosen', 'code_sent'].includes(
                                member.giftStatus,
                              ) &&
                                (() => {
                                  const effIso =
                                    member.pvzStorageDeadlineDate ||
                                    computeEstimatedStorageDeadlineDate(
                                      member.orderMarketplace,
                                      member.pvzArrivedAt,
                                    );
                                  const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
                                  const isExact = member.pvzStorageDeadlineSource === 'exact';
                                  const tone =
                                    daysLeft !== null && daysLeft <= 2
                                      ? 'text-red-700 font-bold'
                                      : daysLeft !== null && daysLeft <= 5
                                        ? 'text-amber-700 font-semibold'
                                        : 'text-slate-500';
                                  return (
                                    <div className={`text-[11px] mt-0.5 tabular-nums ${tone}`}>
                                      До {formatShortRuDate(effIso)}
                                      {daysLeft !== null ? ` (${daysLeft} дн.)` : ''} ·{' '}
                                      {isExact ? 'подтверждено' : 'приблизительно'}
                                    </div>
                                  );
                                })()}
                              {member.earlyRescueState && (
                                <div className="text-[11px] font-semibold text-orange-700 mt-0.5">
                                  {member.earlyRescueState === 'mutual_escrow'
                                    ? 'Взаимный сейф 1-на-1'
                                    : member.earlyRescueState === 'pledge_required'
                                      ? 'Ждёт обязательство'
                                      : member.earlyRescueState === 'active_owed'
                                        ? 'Выдан досрочно (должен код)'
                                        : 'Досрочный закрыт'}
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-4 align-top whitespace-nowrap">
                              {member.waveVote === 'day1' ? (
                                <span className="font-semibold text-slate-900">День 1</span>
                              ) : member.waveVote === 'day2' ? (
                                <span className="font-semibold text-slate-900">День 2</span>
                              ) : member.waveVote === 'any' ? (
                                <span className="text-emerald-700 font-medium">Любой день</span>
                              ) : (
                                <span className="text-slate-400">Нет ответа</span>
                              )}
                            </td>

                            <td className="py-2.5 px-4 align-top whitespace-nowrap">
                              {member.giftStatus === 'picked_up' ? (
                                <span className="font-semibold text-emerald-700">Получен</span>
                              ) : member.freshCodeRequestedAt ? (
                                <span className="font-semibold text-amber-700">
                                  Запрошен свежий код
                                </span>
                              ) : member.waveUnlockedAt || member.giftStatus === 'code_sent' ? (
                                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                                  Открыт: {member.pickupCodeText ?? 'QR'}
                                </span>
                              ) : myCodeReady ? (
                                <span className="font-mono text-orange-700 font-medium tabular-nums">
                                  В сейфе ({member.pickupCodeText ?? 'QR'})
                                </span>
                              ) : (
                                <span className="text-slate-400">Ожидается</span>
                              )}
                            </td>

                            <td
                              className="py-2.5 px-4 align-top text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => onToggleExcluded(member.id, true)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50 rounded transition-colors"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                Исключить
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Full Pairings Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {pairedList.length === 0 ? (
          <div className="p-12 text-center">
            <Shuffle className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <h3 className="text-sm font-bold text-slate-900">Жеребьёвка ещё не проведена</h3>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              Нажмите «Запустить для «{districtMeta.shortName}»» выше, чтобы распределить{' '}
              {mainParticipants.length} участников на круги выдачи и отправить анкеты получателей
              в Telegram и MAX.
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
                      <ParticipantContactButtons
                        participant={santa}
                        onOpenContact={setContactTarget}
                        compact
                      />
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
                    <th className="py-3 px-4">Связь с Сантой</th>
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
                        <td className="py-3 px-4 align-top text-xs whitespace-nowrap space-y-1">
                          <div>
                            {santa.telegramConnected ? (
                              <span className="text-emerald-700 font-medium">Telegram подключён</span>
                            ) : santa.maxConnected ? (
                              <span className="text-emerald-700 font-medium">MAX подключён</span>
                            ) : (
                              <span className="text-amber-700">Не привязан</span>
                            )}
                          </div>
                          <ParticipantContactButtons
                            participant={santa}
                            onOpenContact={setContactTarget}
                            compact
                          />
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
                      `Тайный Санта! Вы дарите подарок соседу ${selectedRecipient.nick} (${getHouseName(selectedRecipient.building)}, подъезд ${selectedRecipient.entrance}).\nИнтересы: ${selectedRecipient.interests}\nПожелания: ${selectedRecipient.wishes}\nЗакажите подарок (800–1000 ₽) с 11 до 15 декабря (доставка до 27 дек) на WB (${getDistrictPvzSummary('wb', selectedRecipient.district)}) или Ozon (${getDistrictPvzSummary('ozon', selectedRecipient.district)}) — выбирайте ПВЗ без ваших личных покупок и отметьте «Я заказал подарок».`,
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
                  <strong>Способ вручения ({getDistrictMeta(selectedRecipient.district).shortName}):</strong>{' '}
                  заказ 11–15 дек на WB ({getDistrictPvzSummary('wb', selectedRecipient.district)})
                  или Ozon ({getDistrictPvzSummary('ozon', selectedRecipient.district)}) + отметка «Я
                  заказал» и одновременная выдача кодов в выбранный волной день.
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

      <ParticipantContactModal
        participant={contactTarget}
        adminToken={adminToken}
        onClose={() => setContactTarget(null)}
      />
    </div>
  );
}
