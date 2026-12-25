import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Shuffle,
  Unlock,
  UserX,
  X,
} from 'lucide-react';
import type { AdminStateResponse, EventSettings, Participant } from '../types';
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
  getKrasnoyarskTodayIso,
  inferOrderEtaEndDate,
} from '../lib/houses';
import {
  ParticipantContactButtons,
  ParticipantContactModal,
} from './ParticipantContactModal';
import { PickupCodeInspectModal } from './PickupCodeInspectModal';
import { getGiftEdgeVisual, isOrderedLike, WaveCircleGraph } from './WaveCircleGraph';

interface PairingViewProps {
  settings: EventSettings;
  participants: Participant[];
  adminToken: string;
  onRunPairing: (district: DistrictId) => Promise<void>;
  onStateUpdated: (next: AdminStateResponse) => void;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
}

function formatShortHouse(building: Participant['building'], entrance: number): string {
  return `${getHouseName(building).replace('Подзолкова ', '')} · п.${entrance}`;
}

function getSafeStateText(recipient: Participant): { label: string; tone: string } {
  const codeReady = Boolean(
    recipient.waveCodeSubmittedAt ||
      recipient.giftStatus === 'code_sent' ||
      recipient.giftStatus === 'picked_up',
  );
  const codeTag =
    recipient.pickupCodeText && recipient.hasPickupQrImage
      ? `${recipient.pickupCodeText} + QR`
      : recipient.pickupCodeText ?? (recipient.hasPickupQrImage ? 'QR-скрин' : null);

  if (recipient.giftStatus === 'picked_up') {
    if (!codeTag && !recipient.waveCodeSubmittedAt && !recipient.waveUnlockedAt) {
      return {
        label: 'Получен без кода',
        tone: 'text-amber-700 font-semibold',
      };
    }
    return {
      label: codeTag ? `Получен (${codeTag})` : 'Получен',
      tone: 'text-emerald-700 font-semibold',
    };
  }
  if (recipient.freshCodeRequestedAt) {
    return { label: 'Запрошен свежий код', tone: 'text-amber-700 font-semibold' };
  }
  if (recipient.waveUnlockedAt || recipient.giftStatus === 'code_sent') {
    return {
      label: `Открыт (${codeTag ?? 'QR'})`,
      tone: 'text-emerald-700 font-semibold font-mono',
    };
  }
  if (codeReady) {
    return {
      label: `В сейфе (${codeTag ?? 'QR'})`,
      tone: 'text-orange-700 font-medium font-mono',
    };
  }
  return { label: 'Ожидается', tone: 'text-slate-500' };
}

function getVoteText(
  vote: Participant['waveVote'],
  day1Date?: string | null,
  day2Date?: string | null,
  day3Date?: string | null,
): string {
  if (vote === 'day1') return day1Date ? formatWaveDayLabel(day1Date) : 'День 1';
  if (vote === 'day2') return day2Date ? formatWaveDayLabel(day2Date) : 'День 2';
  if (vote === 'day3') return day3Date ? formatWaveDayLabel(day3Date) : 'День 3';
  if (vote === 'any') return 'Любой день';
  return 'Нет ответа';
}

function getEarlyRescueLabel(state: Participant['earlyRescueState']): string | null {
  if (!state) return null;
  if (state === 'mutual_escrow') return 'Взаимный сейф 1-на-1';
  if (state === 'pledge_required') return 'Ждёт обязательство';
  if (state === 'active_owed') return 'Выдан досрочно (должен код)';
  return 'Досрочный закрыт';
}

type QuickNudgeTemplate = {
  key: string;
  label: string;
  title: string;
  body: string;
};

function buildQuickNudgeTemplates(
  role: 'santa' | 'recipient',
  santa: Participant,
  rec: Participant,
): QuickNudgeTemplate[] {
  const mpLabel = rec.orderMarketplace === 'ozon' ? 'Ozon' : 'Wildberries';
  const pvzText = rec.orderPvzAddress ? `${mpLabel} · ${rec.orderPvzAddress}` : mpLabel;
  const deadlineIso = rec.pvzStorageDeadlineDate;
  const daysLeft = deadlineIso ? getDaysLeftUntilKrasnoyarskDate(deadlineIso) : null;
  const deadlineHint = deadlineIso
    ? ` (хранение до ${formatShortRuDate(deadlineIso)}${daysLeft !== null ? `, ост. ${daysLeft} дн.` : ''})`
    : '';
  const etaHint = rec.orderEtaLabel ? ` (ожидалась ${rec.orderEtaLabel})` : '';

  if (role === 'santa') {
    return [
      {
        key: 'santa_send_code',
        label: 'Скрин QR/кода',
        title: `🔑 Нужен свежий скрин выдачи для ${rec.nick}`,
        body:
          `Привет! Подарок для ${rec.nick} уже в ПВЗ (${pvzText})${deadlineHint}.\n\n` +
          `Пожалуйста, откройте ${mpLabel} и отправьте свежий сегодняшний скриншот QR / штрих-кода кнопкой ниже — чтобы посылка не уехала обратно!`,
      },
      {
        key: 'santa_owed_code',
        label: 'Долг по коду',
        title: `🔔 Напоминание: нужен код для ${rec.nick}`,
        body:
          `Вы уже забрали свой подарок досрочно. Пожалуйста, отправьте свежий сегодняшний скриншот QR / штрих-кода для ${rec.nick} (${pvzText})${deadlineHint}, чтобы закрыть обмен в вашем кругу!`,
      },
      {
        key: 'santa_eta_delay',
        label: 'Посылка в пути?',
        title: `📦 Проверка доставки подарка для ${rec.nick}`,
        body:
          `Привет! Подскажите, пожалуйста, приехала ли уже посылка для ${rec.nick} на ${pvzText}${etaHint}?\n\n` +
          `Если заказ уже в ПВЗ — нажмите «📦 Подарок приехал в ПВЗ» ниже. Если задерживается, просто ответьте в чат организатору.`,
      },
      {
        key: 'santa_reorder_remind',
        label: 'Про перезаказ',
        title: `🔄 Напоминание по перезаказу для ${rec.nick}`,
        body:
          `Как только перезаказанный подарок для ${rec.nick} (${pvzText}${etaHint}) приедет в ПВЗ — нажмите кнопку «📦 Подарок приехал в ПВЗ» ниже, и затем отправьте свежий скрин (он откроется получателю сразу).`,
      },
      {
        key: 'santa_phone',
        label: 'Экстр. телефон',
        title: '📱 Оставьте номер для экстренной связи',
        body:
          `Чтобы обмен в вашем кругу прошёл без задержек, оставьте, пожалуйста, ваш номер телефона строго для организатора (соседям он НЕ показывается). Нажмите кнопку ниже:`,
      },
    ];
  }

  return [
    {
      key: 'rec_pickup_urgent',
      label: 'Заберите подарок',
      title: '⏳ Не забудьте забрать подарок из ПВЗ!',
      body:
        `Ваш подарок ждёт вас в ПВЗ (${pvzText})${deadlineHint}.\n\n` +
        `Если в ПВЗ скажут «товар не оплачен» — не отказывайтесь! Попросите сотрудника: «Спишите с привязанной карты». После получения нажмите «✅ Я забрал подарок!»`,
    },
    {
      key: 'rec_mark_picked_up',
      label: 'Отметьте получение',
      title: '✅ Вы уже забрали подарок?',
      body:
        `Мы отправляли вам код выдачи для ПВЗ (${pvzText}). Если вы уже получили подарок — пожалуйста, нажмите кнопку «✅ Я забрал подарок!» ниже, чтобы закрыть ваш круг.`,
    },
    {
      key: 'rec_pledge',
      label: 'Подтвердить обязательство',
      title: '🔐 Подтвердите обязательство для выдачи кода',
      body:
        `Чтобы открыть ваш срочный подарок в ПВЗ (${pvzText})${deadlineHint} без ожидания волны, нажмите кнопку ниже — вы подтвердите, что обязательно выдадите код вашему получателю по приезду его посылки.`,
    },
    {
      key: 'rec_reorder_wait',
      label: 'Перезаказ в пути',
      title: '🔄 Ваш перезаказанный подарок в пути',
      body:
        `Ваш новый заказ едет на ${pvzText}${etaHint}. Спокойно ждите уведомления — как только посылка приедет, Санта сразу отправит свежий скрин выдачи, и он откроется вам без ожидания круга.`,
    },
  ];
}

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
  const [rescuingId, setRescuingId] = useState<string | null>(null);
  const [revertingId, setRevertingId] = useState<string | null>(null);
  const [markingPickedId, setMarkingPickedId] = useState<string | null>(null);
  const [requestingFreshId, setRequestingFreshId] = useState<string | null>(null);
  const [reorderingId, setReorderingId] = useState<string | null>(null);
  const [reorderTarget, setReorderTarget] = useState<{
    recipient: Participant;
    santa?: Participant;
  } | null>(null);
  const [reorderEtaDays, setReorderEtaDays] = useState<number>(1);
  const [nudgeTarget, setNudgeTarget] = useState<{
    santa: Participant;
    recipient: Participant;
  } | null>(null);
  const [nudgeRole, setNudgeRole] = useState<'santa' | 'recipient'>('santa');
  const [nudgeTemplateKey, setNudgeTemplateKey] = useState<string>('santa_send_code');
  const [nudgeTitle, setNudgeTitle] = useState<string>('');
  const [nudgeBody, setNudgeBody] = useState<string>('');
  const [nudgeSending, setNudgeSending] = useState(false);
  const [etaTarget, setEtaTarget] = useState<{
    santa: Participant;
    recipient: Participant;
  } | null>(null);
  const [etaDateIso, setEtaDateIso] = useState<string>('');
  const [etaCustomLabel, setEtaCustomLabel] = useState<string>('');
  const [etaNotifyRecipient, setEtaNotifyRecipient] = useState(true);
  const [etaNotifySanta, setEtaNotifySanta] = useState(false);
  const [etaSaving, setEtaSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waveNotice, setWaveNotice] = useState<string | null>(null);
  const [selectedSantaId, setSelectedSantaId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [contactTarget, setContactTarget] = useState<Participant | null>(null);
  const [inspectCodeTarget, setInspectCodeTarget] = useState<{
    recipient: Participant;
    santa: Participant;
  } | null>(null);
  const [waveFilter, setWaveFilter] = useState<
    'all' | 'urgent' | 'all_pvz' | 'exchanged' | 'picked_up' | 'in_transit' | 'incomplete'
  >('all');
  const [waveSort, setWaveSort] = useState<
    'number_asc' | 'progress_desc' | 'urgent_first' | 'lagging_first' | 'number_desc'
  >('number_asc');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedNodeByWave, setSelectedNodeByWave] = useState<Record<string, string>>({});
  const [showFullTable, setShowFullTable] = useState(false);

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
  const orderedCount = useMemo(
    () => mainParticipants.filter(isOrderedLike).length,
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
        return !target || Boolean(target.coveredByReserveId) || isOrderedLike(target);
      }).length;
      const allOrdered = ordered.length > 0 && orderedWaveCount === ordered.length;
      const votedCount = ordered.filter((m) => Boolean(m.waveVote)).length;
      const submittedCount = ordered.filter(
        (m) =>
          Boolean(m.waveCodeSubmittedAt) ||
          m.giftStatus === 'code_sent' ||
          (m.giftStatus === 'picked_up' &&
            Boolean(m.waveUnlockedAt || m.pickupCodeText || m.hasPickupQrImage)),
      ).length;
      const pickedUpCount = ordered.filter((m) => m.giftStatus === 'picked_up').length;
      const allUnlocked =
        ordered.length > 0 &&
        ordered.every(
          (m) => Boolean(m.waveUnlockedAt) || m.giftStatus === 'code_sent' || m.giftStatus === 'picked_up',
        );
      const day1Date = ordered.find((m) => m.waveDay1Date)?.waveDay1Date ?? null;
      const day2Date = ordered.find((m) => m.waveDay2Date)?.waveDay2Date ?? null;
      const day3Date = ordered.find((m) => m.waveDay3Date)?.waveDay3Date ?? null;
      const agreedDate = ordered.find((m) => m.waveAgreedDate)?.waveAgreedDate ?? null;
      const voteStartedAt = ordered.find((m) => m.waveVoteStartedAt)?.waveVoteStartedAt ?? null;
      const freshRequestCount = ordered.filter(
        (m) => Boolean(m.freshCodeRequestedAt) && m.giftStatus !== 'picked_up' && m.giftStatus !== 'code_sent',
      ).length;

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

      const allArrived = ordered.length > 0 && arrivedCount === ordered.length;
      const allCodesInSafe = ordered.length > 0 && submittedCount === ordered.length;
      const allPickedUp = ordered.length > 0 && pickedUpCount === ordered.length;
      const hasIssue = ordered.some((m) => m.giftStatus === 'issue');
      const progressTier = allPickedUp
        ? 600
        : allUnlocked
          ? 500
          : allCodesInSafe
            ? 400
            : allArrived
              ? 300
              : allOrdered
                ? 200
                : 100;
      const progressRank =
        progressTier + pickedUpCount * 10 + submittedCount * 4 + arrivedCount * 2 + orderedWaveCount;
      const urgentRank =
        (hasIssue || freshRequestCount > 0 ? 1000 : 0) +
        (hasStorageConflict ? 500 : 0) +
        urgentPvzCount * 100;

      return {
        index: index + 1,
        waveId,
        members: ordered,
        arrivedCount,
        orderedWaveCount,
        allOrdered,
        allArrived,
        allCodesInSafe,
        allPickedUp,
        hasIssue,
        progressRank,
        urgentRank,
        votedCount,
        submittedCount,
        pickedUpCount,
        allUnlocked,
        day1Date,
        day2Date,
        day3Date,
        agreedDate,
        voteStartedAt,
        freshRequestCount,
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
    () =>
      waves.filter(
        (w) => w.hasStorageConflict || w.urgentPvzCount > 0 || w.freshRequestCount > 0 || w.hasIssue,
      ).length,
    [waves],
  );
  const allPvzWavesCount = useMemo(
    () => waves.filter((w) => w.allArrived && !w.allPickedUp).length,
    [waves],
  );
  const exchangedWavesCount = useMemo(
    () => waves.filter((w) => w.allUnlocked || w.allCodesInSafe).length,
    [waves],
  );
  const pickedUpWavesCount = useMemo(
    () => waves.filter((w) => w.allPickedUp).length,
    [waves],
  );
  const inTransitWavesCount = useMemo(
    () => waves.filter((w) => w.allOrdered && !w.allArrived).length,
    [waves],
  );

  const filteredWaves = useMemo(() => {
    let list = waves;
    if (waveFilter === 'urgent') {
      list = list.filter(
        (w) => w.hasStorageConflict || w.urgentPvzCount > 0 || w.freshRequestCount > 0 || w.hasIssue,
      );
    } else if (waveFilter === 'all_pvz') {
      list = list.filter((w) => w.allArrived && !w.allPickedUp);
    } else if (waveFilter === 'exchanged') {
      list = list.filter((w) => w.allUnlocked || w.allCodesInSafe);
    } else if (waveFilter === 'picked_up') {
      list = list.filter((w) => w.allPickedUp);
    } else if (waveFilter === 'in_transit') {
      list = list.filter((w) => w.allOrdered && !w.allArrived);
    } else if (waveFilter === 'incomplete') {
      list = list.filter((w) => !w.allOrdered);
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter((w) => {
        if (`волна #${w.index}`.includes(q) || `волна ${w.index}`.includes(q)) return true;
        return w.members.some((m) => {
          const house = getHouseName(m.building).toLowerCase();
          const pvz = (m.orderPvzAddress ?? '').toLowerCase();
          return (
            m.nick.toLowerCase().includes(q) ||
            house.includes(q) ||
            pvz.includes(q)
          );
        });
      });
    }

    const sorted = [...list];
    if (waveSort === 'progress_desc') {
      sorted.sort((a, b) => b.progressRank - a.progressRank || a.index - b.index);
    } else if (waveSort === 'urgent_first') {
      sorted.sort((a, b) => b.urgentRank - a.urgentRank || a.index - b.index);
    } else if (waveSort === 'lagging_first') {
      sorted.sort((a, b) => a.progressRank - b.progressRank || a.index - b.index);
    } else if (waveSort === 'number_desc') {
      sorted.sort((a, b) => b.index - a.index);
    } else {
      sorted.sort((a, b) => a.index - b.index);
    }
    return sorted;
  }, [waves, waveFilter, waveSort, searchQuery]);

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
    action: 'force-today' | 'force-unlock' | 'reset-codes' | 'restart-vote',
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

  const handleEarlyRescue = async (recipient: Participant) => {
    setRescuingId(recipient.id);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/rescue-early`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось запустить досрочную выдачу.');
        return;
      }
      onStateUpdated(data.state as AdminStateResponse);
      const modeText =
        data.mode === 'mutual_escrow'
          ? 'включён взаимный сейф 1-на-1'
          : data.mode === 'pledge_required'
            ? 'запрошено обязательство и код выдачи'
            : data.mode === 'unlocked'
              ? 'код открыт получателю'
              : 'досрочная выдача запущена';
      setWaveNotice(`${recipient.nick}: ${modeText}.`);
    } catch {
      setError('Ошибка соединения при запуске досрочной выдачи.');
    } finally {
      setRescuingId(null);
    }
  };

  const handleRevertPickedUp = async (recipient: Participant) => {
    setRevertingId(recipient.id);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            giftStatus: 'arrived_pvz',
            issueNote: null,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось вернуть статус «В ПВЗ».');
        return;
      }
      onStateUpdated(data as AdminStateResponse);
      setWaveNotice(
        `Подарок для ${recipient.nick} возвращён в статус «В ПВЗ» — теперь можно обновить голосование или продолжить выдачу.`,
      );
    } catch {
      setError('Ошибка соединения при сбросе статуса получения.');
    } finally {
      setRevertingId(null);
    }
  };

  const handleMarkPickedUp = async (recipient: Participant) => {
    setMarkingPickedId(recipient.id);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/status`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            giftStatus: 'picked_up',
            issueNote: null,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось отметить подарок как полученный.');
        return;
      }
      onStateUpdated(data as AdminStateResponse);
      setWaveNotice(
        `Подарок для ${recipient.nick} отмечен как полученный (можно откатить кнопкой «Вернуть в ПВЗ»).`,
      );
    } catch {
      setError('Ошибка соединения при отметке получения.');
    } finally {
      setMarkingPickedId(null);
    }
  };

  const handleRequestFreshCode = async (recipient: Participant, santa?: Participant) => {
    setRequestingFreshId(recipient.id);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/request-fresh-code`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось запросить свежий код у Санты.');
        return;
      }
      onStateUpdated(data as AdminStateResponse);
      setWaveNotice(
        `Запрос свежего скриншота QR отправлен Санте ${santa?.nick || ''} (для ${recipient.nick}). Если Санта не ответит сегодня — завтра в 09:00 и 14:00 бот напомнит повторно.`,
      );
    } catch {
      setError('Ошибка соединения при запросе свежего кода.');
    } finally {
      setRequestingFreshId(null);
    }
  };

  const handleReorder = async (
    recipient: Participant,
    etaDays: number,
    santa?: Participant,
  ) => {
    setReorderingId(recipient.id);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(recipient.id)}/reorder`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({ etaDays }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось оформить перезаказ.');
        return;
      }
      onStateUpdated(data.state as AdminStateResponse);
      setReorderTarget(null);
      const etaText =
        etaDays === 1
          ? 'завтра'
          : etaDays === 2
            ? 'послезавтра'
            : `через ${etaDays} дн.`;
      setWaveNotice(
        `Перезаказ для ${recipient.nick} оформлен (приедет ${etaText}). ${recipient.nick} и Санта ${santa?.nick || ''} уведомлены; коды остальных участников круга не затронуты.`,
      );
    } catch {
      setError('Ошибка соединения при оформлении перезаказа.');
    } finally {
      setReorderingId(null);
    }
  };

  const openQuickNudgeModal = (santa: Participant, rec: Participant) => {
    const defaultRole: 'santa' | 'recipient' =
      rec.giftStatus === 'code_sent'
        ? 'recipient'
        : rec.earlyRescueState === 'pledge_required'
          ? 'recipient'
          : 'santa';
    const templates = buildQuickNudgeTemplates(defaultRole, santa, rec);
    let preferredKey = templates[0].key;
    if (defaultRole === 'santa') {
      if (rec.reorderedAt && rec.giftStatus === 'ordered') {
        preferredKey = 'santa_reorder_remind';
      } else if (rec.giftStatus === 'ordered' || rec.giftStatus === 'pending') {
        preferredKey = 'santa_eta_delay';
      } else if (santa.earlyRescueState === 'active_owed') {
        preferredKey = 'santa_owed_code';
      } else {
        preferredKey = 'santa_send_code';
      }
    } else if (rec.earlyRescueState === 'pledge_required') {
      preferredKey = 'rec_pledge';
    } else if (rec.giftStatus === 'code_sent') {
      preferredKey = 'rec_pickup_urgent';
    }
    const chosen = templates.find((t) => t.key === preferredKey) ?? templates[0];
    setNudgeTarget({ santa, recipient: rec });
    setNudgeRole(defaultRole);
    setNudgeTemplateKey(chosen.key);
    setNudgeTitle(chosen.title);
    setNudgeBody(chosen.body);
  };

  const switchNudgeRole = (role: 'santa' | 'recipient') => {
    if (!nudgeTarget) return;
    const templates = buildQuickNudgeTemplates(role, nudgeTarget.santa, nudgeTarget.recipient);
    const first = templates[0];
    setNudgeRole(role);
    setNudgeTemplateKey(first.key);
    setNudgeTitle(first.title);
    setNudgeBody(first.body);
  };

  const applyNudgeTemplate = (tpl: QuickNudgeTemplate) => {
    setNudgeTemplateKey(tpl.key);
    setNudgeTitle(tpl.title);
    setNudgeBody(tpl.body);
  };

  const handleSendQuickNudge = async () => {
    if (!nudgeTarget) return;
    const targetPerson = nudgeRole === 'santa' ? nudgeTarget.santa : nudgeTarget.recipient;
    setNudgeSending(true);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(targetPerson.id)}/quick-nudge`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            templateKey: nudgeTemplateKey,
            title: nudgeTitle,
            body: nudgeBody,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось отправить уведомление.');
        return;
      }
      const channels = [
        data.deliveredTelegram ? 'TG' : null,
        data.deliveredMax ? 'MAX' : null,
        data.deliveredPush > 0 ? 'Push' : null,
      ].filter(Boolean);
      setNudgeTarget(null);
      setWaveNotice(
        channels.length > 0
          ? `Уведомление отправлено ${targetPerson.nick} (${channels.join(' + ')}).`
          : `Уведомление сохранено для ${targetPerson.nick} (в личный кабинет; бот не привязан или заблокирован).`,
      );
    } catch {
      setError('Ошибка соединения при отправке уведомления.');
    } finally {
      setNudgeSending(false);
    }
  };

  const addDaysIso = (baseIso: string, days: number): string => {
    const t = Date.parse(`${baseIso}T00:00:00Z`);
    if (!Number.isFinite(t)) return baseIso;
    return new Date(t + days * 86400000).toISOString().slice(0, 10);
  };

  const openEtaModal = (santa: Participant, rec: Participant) => {
    const todayIso = getKrasnoyarskTodayIso();
    const inferred = inferOrderEtaEndDate(rec.orderEtaLabel);
    const defaultIso = inferred && inferred >= todayIso ? inferred : addDaysIso(todayIso, 2);
    setEtaTarget({ santa, recipient: rec });
    setEtaDateIso(defaultIso);
    setEtaCustomLabel(formatShortRuDate(defaultIso));
    setEtaNotifyRecipient(true);
    setEtaNotifySanta(false);
  };

  const handleSaveEta = async () => {
    if (!etaTarget) return;
    const label = etaCustomLabel.trim() || (etaDateIso ? formatShortRuDate(etaDateIso) : '');
    if (!label) {
      setError('Укажите новую дату доставки.');
      return;
    }
    setEtaSaving(true);
    setError(null);
    setWaveNotice(null);
    try {
      const res = await fetch(
        `/api/admin/participants/${encodeURIComponent(etaTarget.recipient.id)}/order-eta`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify({
            etaLabel: label,
            notifyRecipient: etaNotifyRecipient,
            notifySanta: etaNotifySanta,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Не удалось обновить дату доставки.');
        return;
      }
      onStateUpdated(data.state as AdminStateResponse);
      const recName = etaTarget.recipient.nick;
      setEtaTarget(null);
      setWaveNotice(
        `Срок доставки для ${recName} обновлён: ${data.etaLabel}` +
          (etaNotifyRecipient
            ? data.recipientNotified
              ? ' (получатель уведомлён в бот).'
              : ' (сохранено в ЛК получателя).'
            : '.'),
      );
    } catch {
      setError('Ошибка соединения при обновлении даты доставки.');
    } finally {
      setEtaSaving(false);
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
    <div className="space-y-5">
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
                setSearchQuery('');
              }}
              className={`flex-1 min-w-[200px] min-h-[42px] flex items-center justify-between gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-3.5">
        <div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900">
            Круги выдачи: {districtMeta.name}
          </h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 max-w-2xl">
            Круги по 3–4 соседа для одновременной выдачи кодов с рассылкой анкет в Telegram и MAX.
          </p>
        </div>

        <button
          onClick={handlePair}
          disabled={running || mainParticipants.length < 3}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] text-sm font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Shuffle className="w-4 h-4" />
          <span>
            {running
              ? 'Распределение...'
              : districtPairedAt
                ? `Перемешать «${districtMeta.shortName}»`
                : `Запустить для «${districtMeta.shortName}»`}
          </span>
        </button>
      </section>

      {error && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-xs sm:text-sm text-red-700">
          {error}
        </div>
      )}

      {waveNotice && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs sm:text-sm font-medium text-emerald-900">
          {waveNotice}
        </div>
      )}

      {/* Summary metrics */}
      <section className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3.5">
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

      {/* Waves / Circles */}
      {waves.length > 0 && (
        <section className="space-y-4">
          <div className="space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 tabular-nums">
                Круги и волны ({waves.length}) · В ПВЗ у всех:{' '}
                <span className="text-amber-700">{allPvzWavesCount}</span> · Обменялись кодами:{' '}
                <span className="text-emerald-700">{exchangedWavesCount}</span>
              </h3>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                {/* Live Search */}
                <div className="relative min-w-[210px]">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Найти участника, дом, ПВЗ..."
                    className="w-full min-h-[40px] pl-9 pr-8 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-orange-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
                      aria-label="Очистить поиск"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Sort Select */}
                <select
                  value={waveSort}
                  onChange={(e) => setWaveSort(e.target.value as typeof waveSort)}
                  aria-label="Сортировка кругов"
                  className="min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-orange-500"
                >
                  <option value="number_asc">Сортировка: по номеру (1 → {waves.length})</option>
                  <option value="progress_desc">Сначала готовые (получены → коды → ПВЗ)</option>
                  <option value="urgent_first">Сначала срочные / вопросы</option>
                  <option value="lagging_first">Сначала отстающие (не заказали → едут)</option>
                  <option value="number_desc">Сортировка: сначала новые ({waves.length} → 1)</option>
                </select>
              </div>
            </div>

            {/* Segmented Filter Tabs */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all' as const, label: `Все (${waves.length})` },
                  ...(urgentWavesCount > 0
                    ? [{ id: 'urgent' as const, label: `Срочные / вопросы (${urgentWavesCount})` }]
                    : []),
                  { id: 'all_pvz' as const, label: `У всех в ПВЗ (${allPvzWavesCount})` },
                  { id: 'exchanged' as const, label: `Обменялись кодами (${exchangedWavesCount})` },
                  { id: 'picked_up' as const, label: `Все получили (${pickedUpWavesCount})` },
                  { id: 'in_transit' as const, label: `Едут в ПВЗ (${inTransitWavesCount})` },
                  {
                    id: 'incomplete' as const,
                    label: `Не заказали (${waves.length - fullyOrderedWavesCount})`,
                  },
                ]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWaveFilter(tab.id)}
                  className={`px-3 py-2 min-h-[38px] rounded-lg text-xs font-semibold transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                    waveFilter === tab.id
                      ? tab.id === 'urgent'
                        ? 'bg-red-700 text-white'
                        : tab.id === 'exchanged' || tab.id === 'picked_up'
                          ? 'bg-emerald-700 text-white'
                          : tab.id === 'all_pvz'
                            ? 'bg-amber-600 text-white'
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

          {filteredWaves.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-2">
              <div className="text-sm font-semibold text-slate-900">
                По выбранному фильтру круги не найдены
              </div>
              <button
                type="button"
                onClick={() => {
                  setWaveFilter('all');
                  setSearchQuery('');
                }}
                className="px-4 py-2 min-h-[40px] text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Показать все круги
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {filteredWaves.map((wave, waveIdx) => {
                const isTintedWave = waveIdx % 2 === 0;
                return (
                <div
                  key={wave.waveId}
                  className={`rounded-2xl border-2 overflow-hidden shadow-xs ${
                    isTintedWave
                      ? 'bg-[#FAF2E6] border-amber-300/90'
                      : 'bg-white border-slate-300'
                  }`}
                >
                  {/* Clean Wave Header */}
                  <div
                    className={`p-4 sm:px-5 border-b flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      isTintedWave
                        ? 'bg-[#F1E2CC] border-amber-300/80'
                        : 'bg-slate-100 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-sm font-bold text-slate-900 tabular-nums">
                          Волна #{wave.index}
                        </span>
                        <span className="text-xs text-slate-500 tabular-nums">
                          {wave.members.length} чел.
                        </span>
                        <span
                          className={`text-xs font-semibold tabular-nums ${
                            wave.allOrdered ? 'text-emerald-700' : 'text-orange-700'
                          }`}
                        >
                          · {wave.stageLabel}
                        </span>
                        {wave.freshRequestCount > 0 && (
                          <span className="px-2 py-0.5 text-[11px] font-bold text-amber-800 bg-amber-100 border border-amber-300 rounded-md tabular-nums">
                            Нужен свежий код: {wave.freshRequestCount}
                          </span>
                        )}
                      </div>

                      {wave.day1Date && wave.day2Date && (
                        <div className="text-xs text-slate-500 tabular-nums">
                          Голосование: {formatWaveDayLabel(wave.day1Date)} /{' '}
                          {formatWaveDayLabel(wave.day2Date)}
                          {wave.day3Date ? ` / ${formatWaveDayLabel(wave.day3Date)}` : ''}
                          {wave.agreedDate && (
                            <span className="ml-2 font-semibold text-emerald-700">
                              · Выбран: {formatWaveDayLabel(wave.agreedDate)}
                            </span>
                          )}
                        </div>
                      )}

                      {(wave.hasStorageConflict || wave.urgentPvzCount > 0) &&
                        wave.minPvzDeadline && (
                          <div className="text-xs font-semibold text-red-700 tabular-nums">
                            {wave.hasStorageConflict && wave.maxOrderedEta
                              ? `Конфликт сроков: посылка ${wave.minPvzDeadline.nick} хранится до ${formatShortRuDate(wave.minPvzDeadline.dateIso)} (ост. ${wave.minPvzDeadline.daysLeft} дн.), а заказ ${wave.maxOrderedEta.nick} приедет ${wave.maxOrderedEta.etaLabel}`
                              : `Срочный ПВЗ: посылка ${wave.minPvzDeadline.nick} хранится до ${formatShortRuDate(wave.minPvzDeadline.dateIso)} (ост. ${wave.minPvzDeadline.daysLeft} дн.)`}
                          </div>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {!wave.allUnlocked &&
                        wave.pickedUpCount < wave.members.length &&
                        (wave.voteStartedAt ||
                          wave.agreedDate ||
                          wave.arrivedCount === wave.members.length) && (
                          <button
                            type="button"
                            disabled={waveActionBusy !== null}
                            onClick={() =>
                              runWaveAction(
                                wave.waveId,
                                'restart-vote',
                                `Участникам волны #${wave.index} отправлен обновлённый выбор дня: Сегодня / Завтра / Послезавтра.`,
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-orange-800 bg-orange-50 border border-orange-300 hover:bg-orange-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            {wave.voteStartedAt || wave.agreedDate
                              ? 'Обновить выбор (с Сегодня)'
                              : 'Запустить выбор дня'}
                          </button>
                        )}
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
                      {wave.submittedCount > 0 && (
                        <button
                          type="button"
                          disabled={waveActionBusy !== null}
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
                      )}
                    </div>
                  </div>

                  {/* Unified Body: Circle Left + Santa→Recipient Gift Cards Right */}
                  <div className="grid grid-cols-1 lg:grid-cols-[360px_1fr] gap-4 sm:gap-5 p-3.5 sm:p-5 items-start">
                    <div className="lg:sticky lg:top-4">
                      <WaveCircleGraph
                        waveIndex={wave.index}
                        waveId={wave.waveId}
                        members={wave.members}
                        orderedWaveCount={wave.orderedWaveCount}
                        arrivedCount={wave.arrivedCount}
                        pickedUpCount={wave.pickedUpCount}
                        byId={byId}
                        selectedMemberId={selectedNodeByWave[wave.waveId] ?? null}
                        onSelectMember={(memberId) =>
                          setSelectedNodeByWave((prev) => ({
                            ...prev,
                            [wave.waveId]: prev[wave.waveId] === memberId ? '' : memberId,
                          }))
                        }
                      />
                    </div>

                    {/* 3-4 Santa -> Recipient Gift Cards (all details of each gift in ONE place) */}
                    <div className="space-y-2.5">
                      {wave.members.map((santa) => {
                        const rec = santa.assignedRecipientId
                          ? byId.get(santa.assignedRecipientId)
                          : undefined;
                        if (!rec) return null;

                        const visual = getGiftEdgeVisual(rec);
                        const isSelected = selectedNodeByWave[wave.waveId] === santa.id;
                        const safe = getSafeStateText(rec);
                        const earlyLabel = getEarlyRescueLabel(rec.earlyRescueState);
                        const canEarlyRescue =
                          ['arrived_pvz', 'pickup_day_chosen'].includes(rec.giftStatus) &&
                          !rec.earlyRescueState;
                        const isNearExpiry =
                          visual.daysLeft !== null && visual.daysLeft <= 5;

                        const statusColorClass =
                          visual.kind === 'missing' || visual.kind === 'urgent'
                            ? 'text-red-700'
                            : visual.kind === 'pvz'
                              ? 'text-amber-700'
                              : visual.kind === 'ordered'
                                ? 'text-sky-700'
                                : 'text-emerald-700';

                        return (
                          <div
                            key={santa.id}
                            onClick={() =>
                              setSelectedNodeByWave((prev) => ({
                                ...prev,
                                [wave.waveId]: santa.id,
                              }))
                            }
                            className={`rounded-xl border p-3.5 space-y-2 transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-orange-500 bg-orange-50/70 ring-1 ring-orange-500/20'
                                : visual.kind === 'missing' || visual.kind === 'urgent'
                                  ? 'border-red-200 bg-red-50/60 hover:border-red-300'
                                  : isTintedWave
                                    ? 'border-amber-200/90 bg-white hover:border-amber-300'
                                    : 'border-slate-200 bg-slate-50/75 hover:border-slate-300'
                            }`}
                          >
                            {/* Line 1: Santa -> Recipient + Wishes Button */}
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm leading-snug">
                                <span className="text-[11px] font-medium text-slate-500">Санта</span>
                                <span className="font-bold text-slate-900">{santa.nick}</span>
                                <span className="text-[11px] text-slate-500 tabular-nums">
                                  ({formatShortHouse(santa.building, santa.entrance)})
                                </span>
                                <ArrowRight className="w-3.5 h-3.5 text-slate-400 inline shrink-0 self-center" />
                                <span className="text-[11px] font-medium text-slate-500">для</span>
                                <span className="font-bold text-slate-900">{rec.nick}</span>
                                <span className="text-[11px] text-slate-500 tabular-nums">
                                  ({formatShortHouse(rec.building, rec.entrance)})
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedSantaId(santa.id);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Анкета
                              </button>
                            </div>

                            {/* Line 2: Status, Dates, PVZ, Recipient Vote & Safe */}
                            <div className="space-y-1 text-xs">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className={`font-semibold tabular-nums ${statusColorClass}`}>
                                  {visual.detailLabel}
                                </span>
                                {rec.reorderedAt &&
                                  (rec.giftStatus === 'ordered' ||
                                    rec.giftStatus === 'arrived_pvz') && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-sky-800 bg-sky-50 border border-sky-200 rounded-md whitespace-nowrap">
                                      <RotateCcw className="w-2.5 h-2.5" />
                                      Перезаказ: {santa.nick} → {rec.nick}
                                    </span>
                                  )}
                              </div>

                              {rec.orderMarketplace && (
                                <div className="text-slate-600">
                                  ПВЗ ({rec.nick}):{' '}
                                  <span className="font-medium text-slate-800">
                                    {rec.orderMarketplace === 'ozon' ? 'Ozon' : 'Wildberries'} ·{' '}
                                    {rec.orderPvzAddress}
                                  </span>
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500 tabular-nums">
                                <span>
                                  Голос {rec.nick}:{' '}
                                  <strong className="text-slate-800">
                                    {getVoteText(
                                      rec.waveVote,
                                      wave.day1Date,
                                      wave.day2Date,
                                      wave.day3Date,
                                    )}
                                  </strong>
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Сейф: <span className={safe.tone}>{safe.label}</span>
                                </span>
                                {(rec.hasPickupQrImage ||
                                  rec.pickupCodeText ||
                                  ((rec.freshCodeRequestedAt ||
                                    rec.giftStatus === 'arrived_pvz' ||
                                    rec.giftStatus === 'pickup_day_chosen' ||
                                    rec.giftStatus === 'code_sent') &&
                                    rec.giftStatus !== 'picked_up')) && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setInspectCodeTarget({ recipient: rec, santa });
                                    }}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border rounded-md transition-colors whitespace-nowrap ${
                                      rec.giftStatus === 'picked_up'
                                        ? 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                                        : 'text-orange-800 bg-orange-50 hover:bg-orange-100 border-orange-200'
                                    }`}
                                  >
                                    <QrCode className="w-3 h-3" />
                                    {rec.hasPickupQrImage
                                      ? `Скрин для ${rec.nick}`
                                      : rec.pickupCodeText
                                        ? `Код для ${rec.nick}`
                                        : 'Загрузить QR'}
                                  </button>
                                )}
                                {earlyLabel && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-semibold text-orange-700">
                                      {earlyLabel}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>

                            {/* Line 3: Santa Contact + Early Rescue + Exclude */}
                            <div
                              className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] text-slate-500">Санта:</span>
                                <ParticipantContactButtons
                                  participant={santa}
                                  onOpenContact={setContactTarget}
                                  compact
                                />
                              </div>

                              <div className="flex flex-wrap items-center gap-1.5">
                                {rec.giftStatus === 'picked_up' && (
                                  <button
                                    type="button"
                                    disabled={revertingId === rec.id}
                                    onClick={() => void handleRevertPickedUp(rec)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    {revertingId === rec.id ? 'Возврат...' : 'Вернуть в ПВЗ'}
                                  </button>
                                )}

                                {(rec.giftStatus === 'code_sent' ||
                                  rec.giftStatus === 'arrived_pvz' ||
                                  rec.giftStatus === 'pickup_day_chosen') &&
                                  !(Boolean(rec.reorderedAt) && !rec.pvzArrivedAt) && (
                                    <button
                                      type="button"
                                      disabled={markingPickedId === rec.id}
                                      onClick={() => void handleMarkPickedUp(rec)}
                                      title={`Отметить, что ${rec.nick} уже забрал(а) подарок`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      {markingPickedId === rec.id
                                        ? 'Сохраняем...'
                                        : 'Отметить полученным'}
                                    </button>
                                  )}

                                {(rec.giftStatus === 'arrived_pvz' ||
                                  rec.giftStatus === 'pickup_day_chosen' ||
                                  rec.giftStatus === 'code_sent' ||
                                  rec.giftStatus === 'issue' ||
                                  Boolean(rec.freshCodeRequestedAt) ||
                                  Boolean(rec.waveCodeSubmittedAt) ||
                                  Boolean(rec.hasPickupQrImage) ||
                                  Boolean(rec.pickupCodeText)) &&
                                  rec.giftStatus !== 'picked_up' && (
                                    <button
                                      type="button"
                                      disabled={requestingFreshId === rec.id}
                                      onClick={() => void handleRequestFreshCode(rec, santa)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                    >
                                      <RefreshCw className="w-3.5 h-3.5" />
                                      {requestingFreshId === rec.id
                                        ? 'Запрос...'
                                        : rec.freshCodeRequestedAt
                                          ? 'Повторить запрос кода'
                                          : 'Запросить свежий код'}
                                    </button>
                                  )}

                                {rec.giftStatus !== 'picked_up' &&
                                  rec.giftStatus !== 'pending' &&
                                  rec.giftStatus !== 'ordered' && (
                                    <button
                                      type="button"
                                      disabled={reorderingId === rec.id}
                                      onClick={() => {
                                        setReorderEtaDays(1);
                                        setReorderTarget({ recipient: rec, santa });
                                      }}
                                      title={`Перезаказ: Санта ${santa.nick} → получатель ${rec.nick}`}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-300 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                      {reorderingId === rec.id
                                        ? 'Перезаказ...'
                                        : `Перезаказ (${rec.nick})`}
                                    </button>
                                  )}

                                {canEarlyRescue && (
                                  <button
                                    type="button"
                                    disabled={rescuingId === rec.id}
                                    onClick={() => handleEarlyRescue(rec)}
                                    className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                                      isNearExpiry
                                        ? 'text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100'
                                        : 'text-slate-600 bg-white border border-slate-200 hover:bg-slate-50'
                                    }`}
                                  >
                                    <ShieldAlert className="w-3.5 h-3.5" />
                                    {rescuingId === rec.id
                                      ? 'Запуск...'
                                      : isNearExpiry
                                        ? 'Выдать досрочно'
                                        : 'Досрочно'}
                                  </button>
                                )}

                                {(rec.giftStatus === 'ordered' ||
                                  (Boolean(rec.reorderedAt) &&
                                    !rec.pvzArrivedAt &&
                                    rec.giftStatus !== 'picked_up')) && (
                                  <button
                                    type="button"
                                    onClick={() => openEtaModal(santa, rec)}
                                    title={`Изменить дату доставки для ${rec.nick} и уведомить`}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                  >
                                    <CalendarClock className="w-3.5 h-3.5" />
                                    Дата доставки
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() => openQuickNudgeModal(santa, rec)}
                                  title={`Отправить готовое уведомление Санте (${santa.nick}) или получателю (${rec.nick})`}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-indigo-800 bg-indigo-50 border border-indigo-200 hover:bg-indigo-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                >
                                  <Send className="w-3.5 h-3.5" />
                                  Напомнить
                                </button>

                                <button
                                  type="button"
                                  onClick={() => onToggleExcluded(santa.id, true)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-[11px] font-semibold text-red-700 bg-red-50/70 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  Искл. {santa.nick}
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Full Pairings Table (collapsed by default when waves exist to eliminate duplication) */}
      {pairedList.length === 0 ? (
        <section className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <Shuffle className="w-8 h-8 text-slate-300 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-slate-900">Жеребьёвка ещё не проведена</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Нажмите «Запустить для «{districtMeta.shortName}»» выше, чтобы распределить{' '}
            {mainParticipants.length} участников на круги выдачи и отправить анкеты получателей в
            Telegram и MAX.
          </p>
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {waves.length > 0 && (
            <button
              type="button"
              onClick={() => setShowFullTable((v) => !v)}
              className="w-full px-4 sm:px-5 py-3.5 min-h-[44px] flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <span className="tabular-nums">
                Общая таблица всех пар и пожеланий ({pairedList.length})
              </span>
              {showFullTable ? (
                <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
              )}
            </button>
          )}

          {(waves.length === 0 || showFullTable) && (
            <>
              <div className="md:hidden divide-y divide-slate-200 border-t border-slate-200">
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
                          Анкета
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

              <div className="hidden md:block overflow-x-auto border-t border-slate-200">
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
                              Анкета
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
      )}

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
              {(selectedRecipient.pickupCodeText || selectedRecipient.hasPickupQrImage) && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div>
                    <strong>Переданный код выдачи:</strong>{' '}
                    <span className="font-mono font-semibold">
                      {selectedRecipient.pickupCodeText || 'QR-скриншот'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setInspectCodeTarget({
                        recipient: selectedRecipient,
                        santa: selectedSanta,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-orange-800 bg-orange-50 hover:bg-orange-100 border border-orange-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    {selectedRecipient.hasPickupQrImage ? 'Посмотреть скрин QR' : 'Открыть код'}
                  </button>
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

      <PickupCodeInspectModal
        recipient={inspectCodeTarget?.recipient ?? null}
        santa={inspectCodeTarget?.santa ?? null}
        adminToken={adminToken}
        onClose={() => setInspectCodeTarget(null)}
        onUploaded={(nextState) => onStateUpdated(nextState)}
      />

      {reorderTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          onClick={() => {
            if (!reorderingId) setReorderTarget(null);
          }}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <RotateCcw className="w-4 h-4 text-sky-600" />
                  Перезаказ подарка
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Коды остальных участников круга останутся открытыми.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(reorderingId)}
                onClick={() => setReorderTarget(null)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs text-slate-700">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Кто перезаказывает (Санта):</span>
                <strong className="text-slate-900 text-right">
                  {reorderTarget.santa
                    ? `${reorderTarget.santa.nick} (${formatShortHouse(reorderTarget.santa.building, reorderTarget.santa.entrance)})`
                    : 'Не назначен'}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Кому перезаказ (Получатель):</span>
                <strong className="text-slate-900 text-right">
                  {reorderTarget.recipient.nick} (
                  {formatShortHouse(
                    reorderTarget.recipient.building,
                    reorderTarget.recipient.entrance,
                  )}
                  )
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">ПВЗ (сохранится):</span>
                <span className="font-semibold text-slate-800 text-right">
                  {reorderTarget.recipient.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                  {reorderTarget.recipient.orderPvzAddress || 'текущий'}
                </span>
              </div>
            </div>

            <div className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-1 leading-relaxed">
              <div className="font-semibold text-sky-950">После нажатия уйдут сообщения:</div>
              <ul className="list-disc pl-4 space-y-0.5 text-sky-800">
                <li>
                  <strong>Санте ({reorderTarget.santa?.nick || '—'}):</strong> пошаговая инструкция
                  и кнопка «Подарок приехал в ПВЗ».
                </li>
                <li>
                  <strong>Получателю ({reorderTarget.recipient.nick}):</strong> уведомление о
                  перезаказе и новой дате доставки.
                </li>
                <li>
                  <strong>Админу в Telegram:</strong> дубль, кто и кому перезаказал.
                </li>
              </ul>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-700">Когда приедет новый заказ?</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  { days: 1, label: 'Завтра' },
                  { days: 2, label: 'Послезавтра' },
                  { days: 3, label: '+3 дня' },
                  { days: 4, label: '+4 дня' },
                ].map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    onClick={() => setReorderEtaDays(opt.days)}
                    className={`px-3 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                      reorderEtaDays === opt.days
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={Boolean(reorderingId)}
                onClick={() => setReorderTarget(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
              >
                Отмена
              </button>
              <button
                type="button"
                disabled={Boolean(reorderingId)}
                onClick={() =>
                  void handleReorder(
                    reorderTarget.recipient,
                    reorderEtaDays,
                    reorderTarget.santa,
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {reorderingId
                  ? 'Сохраняем...'
                  : `Перезаказать для ${reorderTarget.recipient.nick}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {nudgeTarget && (() => {
        const templates = buildQuickNudgeTemplates(
          nudgeRole,
          nudgeTarget.santa,
          nudgeTarget.recipient,
        );
        const activePerson = nudgeRole === 'santa' ? nudgeTarget.santa : nudgeTarget.recipient;
        const channels = [
          activePerson.telegramConnected ? 'TG' : null,
          activePerson.maxConnected ? 'MAX' : null,
        ].filter(Boolean);
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            onClick={() => {
              if (!nudgeSending) setNudgeTarget(null);
            }}
          >
            <div
              className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Send className="w-4 h-4 text-indigo-600" />
                    Готовое уведомление в бот
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Пара: <strong>{nudgeTarget.santa.nick}</strong> →{' '}
                    <strong>{nudgeTarget.recipient.nick}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  disabled={nudgeSending}
                  onClick={() => setNudgeTarget(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => switchNudgeRole('santa')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors ${
                    nudgeRole === 'santa'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-[10px] opacity-80">Санте (кто дарит)</div>
                  <div className="truncate">{nudgeTarget.santa.nick}</div>
                </button>
                <button
                  type="button"
                  onClick={() => switchNudgeRole('recipient')}
                  className={`px-3 py-2 text-xs font-semibold rounded-lg border text-left transition-colors ${
                    nudgeRole === 'recipient'
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-[10px] opacity-80">Получателю (кто ждёт)</div>
                  <div className="truncate">{nudgeTarget.recipient.nick}</div>
                </button>
              </div>

              <div className="text-xs flex flex-wrap items-center gap-2 text-slate-600">
                <span>Куда уйдёт:</span>
                {channels.length > 0 ? (
                  <span className="font-semibold text-emerald-700">{channels.join(' + ')}</span>
                ) : (
                  <span className="font-semibold text-red-700">бот не привязан (только ЛК)</span>
                )}
                {activePerson.botBlockedAt && (
                  <span className="text-red-700 font-semibold">· бот заблокирован!</span>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">Выберите шаблон:</div>
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => (
                    <button
                      key={tpl.key}
                      type="button"
                      onClick={() => applyNudgeTemplate(tpl)}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
                        nudgeTemplateKey === tpl.key
                          ? 'bg-indigo-50 text-indigo-800 border-indigo-400'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {tpl.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Заголовок</span>
                  <input
                    type="text"
                    value={nudgeTitle}
                    onChange={(e) => setNudgeTitle(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Текст (можно подправить)
                  </span>
                  <textarea
                    rows={4}
                    value={nudgeBody}
                    onChange={(e) => setNudgeBody(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-400 leading-relaxed"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={nudgeSending}
                  onClick={() => setNudgeTarget(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={nudgeSending || !nudgeBody.trim()}
                  onClick={() => void handleSendQuickNudge()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  {nudgeSending ? 'Отправка...' : `Отправить ${activePerson.nick}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {etaTarget && (() => {
        const todayIso = getKrasnoyarskTodayIso();
        const presets = [
          { days: 1, label: 'Завтра' },
          { days: 2, label: 'Послезавтра' },
          { days: 3, label: '+3 дня' },
          { days: 4, label: '+4 дня' },
          { days: 5, label: '+5 дней' },
        ];
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            onClick={() => {
              if (!etaSaving) setEtaTarget(null);
            }}
          >
            <div
              className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl p-5 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-sky-600" />
                    Изменить дату доставки
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    <strong>{etaTarget.santa.nick}</strong> →{' '}
                    <strong>{etaTarget.recipient.nick}</strong>
                    {etaTarget.recipient.orderEtaLabel
                      ? ` · было: ${etaTarget.recipient.orderEtaLabel}`
                      : ''}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={etaSaving}
                  onClick={() => setEtaTarget(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                  aria-label="Закрыть"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">Быстрый выбор даты:</div>
                <div className="flex flex-wrap gap-1.5">
                  {presets.map((p) => {
                    const iso = addDaysIso(todayIso, p.days);
                    const active = etaDateIso === iso;
                    return (
                      <button
                        key={p.days}
                        type="button"
                        onClick={() => {
                          setEtaDateIso(iso);
                          setEtaCustomLabel(formatShortRuDate(iso));
                        }}
                        className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors ${
                          active
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {p.label} ({formatShortRuDate(iso)})
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">Точная дата</span>
                  <input
                    type="date"
                    value={etaDateIso}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEtaDateIso(val);
                      if (val) setEtaCustomLabel(formatShortRuDate(val));
                    }}
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-semibold text-slate-600">
                    Как показывать (можно править)
                  </span>
                  <input
                    type="text"
                    value={etaCustomLabel}
                    onChange={(e) => setEtaCustomLabel(e.target.value)}
                    placeholder="Например: 27 дек"
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500/30 focus:border-sky-400"
                  />
                </label>
              </div>

              <div className="space-y-2 text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl p-3">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={etaNotifyRecipient}
                    onChange={(e) => setEtaNotifyRecipient(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>
                    Уведомить получателя (<strong>{etaTarget.recipient.nick}</strong>) о новом
                    сроке
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={etaNotifySanta}
                    onChange={(e) => setEtaNotifySanta(e.target.checked)}
                    className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                  />
                  <span>
                    Уведомить Санту (<strong>{etaTarget.santa.nick}</strong>)
                  </span>
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  disabled={etaSaving}
                  onClick={() => setEtaTarget(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg disabled:opacity-50"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  disabled={etaSaving || (!etaCustomLabel.trim() && !etaDateIso)}
                  onClick={() => void handleSaveEta()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50"
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  {etaSaving ? 'Сохраняем...' : 'Сохранить дату'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
