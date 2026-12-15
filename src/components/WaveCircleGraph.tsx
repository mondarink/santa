import { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ShieldAlert, UserX } from 'lucide-react';
import type { AdminStateResponse, GiftStatus, Participant } from '../types';
import {
  computeEstimatedStorageDeadlineDate,
  formatShortRuDate,
  getDaysLeftUntilKrasnoyarskDate,
  getHouseName,
} from '../lib/houses';
import { ParticipantContactButtons } from './ParticipantContactModal';

const STATUS_RU: Record<GiftStatus, string> = {
  pending: 'Не заказан',
  ordered: 'Едет в ПВЗ',
  arrived_pvz: 'В ПВЗ',
  pickup_day_chosen: 'Ждёт код',
  code_sent: 'Код открыт',
  picked_up: 'Получен',
  issue: 'Проблема',
  ready_for_pickup: 'К выдаче',
};

type EdgeVisualKind = 'missing' | 'ordered' | 'pvz' | 'urgent' | 'done';

interface EdgeVisual {
  kind: EdgeVisualKind;
  stroke: string;
  dashed: boolean;
  strokeWidth: number;
  shortLabel: string;
  detailLabel: string;
  labelTone: string;
  daysLeft: number | null;
  deadlineIso: string | null;
}

function isOrderedLike(p: Participant): boolean {
  return p.giftStatus !== 'pending' && !(p.giftStatus === 'issue' && !p.orderMarketplace);
}

function getGiftEdgeVisual(recipient: Participant): EdgeVisual {
  if (recipient.coveredByReserveId) {
    return {
      kind: 'done',
      stroke: '#16A34A',
      dashed: false,
      strokeWidth: 2.2,
      shortLabel: 'Резерв',
      detailLabel: 'Закрыто резервным Сантой',
      labelTone: 'text-emerald-700 border-emerald-200 bg-emerald-50/95',
      daysLeft: null,
      deadlineIso: null,
    };
  }

  if (!isOrderedLike(recipient)) {
    return {
      kind: 'missing',
      stroke: '#E11D48',
      dashed: true,
      strokeWidth: 2.2,
      shortLabel: 'Не заказан',
      detailLabel: recipient.giftStatus === 'issue' ? 'Проблема с заказом' : 'Подарок ещё не заказан',
      labelTone: 'text-red-700 border-red-200 bg-red-50/95',
      daysLeft: null,
      deadlineIso: null,
    };
  }

  if (recipient.giftStatus === 'ordered') {
    return {
      kind: 'ordered',
      stroke: '#0284C7',
      dashed: false,
      strokeWidth: 2.2,
      shortLabel: 'Едет',
      detailLabel: recipient.orderEtaLabel
        ? `Едет в ПВЗ (${recipient.orderEtaLabel})`
        : 'Едет в ПВЗ',
      labelTone: 'text-sky-700 border-sky-200 bg-sky-50/95',
      daysLeft: null,
      deadlineIso: null,
    };
  }

  if (recipient.giftStatus === 'picked_up') {
    return {
      kind: 'done',
      stroke: '#16A34A',
      dashed: false,
      strokeWidth: 2.4,
      shortLabel: 'Получен',
      detailLabel: 'Подарок получен',
      labelTone: 'text-emerald-700 border-emerald-200 bg-emerald-50/95',
      daysLeft: null,
      deadlineIso: null,
    };
  }

  if (recipient.giftStatus === 'code_sent') {
    const effIso =
      recipient.pvzStorageDeadlineDate ||
      computeEstimatedStorageDeadlineDate(recipient.orderMarketplace, recipient.pvzArrivedAt);
    const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
    const srcLabel = recipient.pvzStorageDeadlineSource === 'exact' ? 'подтверждено' : 'приблизительно';
    return {
      kind: 'done',
      stroke: '#16A34A',
      dashed: false,
      strokeWidth: 2.4,
      shortLabel: 'Код открыт',
      detailLabel: `Код открыт · до ${formatShortRuDate(effIso)} (${srcLabel})`,
      labelTone: 'text-emerald-700 border-emerald-200 bg-emerald-50/95',
      daysLeft,
      deadlineIso: effIso,
    };
  }

  // arrived_pvz | pickup_day_chosen
  const effIso =
    recipient.pvzStorageDeadlineDate ||
    computeEstimatedStorageDeadlineDate(recipient.orderMarketplace, recipient.pvzArrivedAt);
  const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
  const isUrgent = daysLeft !== null && daysLeft <= 2 && !recipient.earlyRescueState;
  const daysSuffix = daysLeft !== null ? ` · ${daysLeft}д` : '';
  const srcLabel = recipient.pvzStorageDeadlineSource === 'exact' ? 'подтверждено' : 'приблизительно';

  if (isUrgent) {
    return {
      kind: 'urgent',
      stroke: '#DC2626',
      dashed: false,
      strokeWidth: 2.8,
      shortLabel: `ПВЗ${daysSuffix}`,
      detailLabel: `Срочно в ПВЗ до ${formatShortRuDate(effIso)} (ост. ${daysLeft} дн. · ${srcLabel})`,
      labelTone: 'text-red-700 border-red-300 bg-red-50/95 font-bold',
      daysLeft,
      deadlineIso: effIso,
    };
  }

  return {
    kind: 'pvz',
    stroke: '#D97706',
    dashed: false,
    strokeWidth: 2.3,
    shortLabel: `В ПВЗ${daysSuffix}`,
    detailLabel: `В ПВЗ до ${formatShortRuDate(effIso)}${daysLeft !== null ? ` (ост. ${daysLeft} дн.)` : ''} · ${srcLabel}`,
    labelTone: 'text-amber-800 border-amber-200 bg-amber-50/95',
    daysLeft,
    deadlineIso: effIso,
  };
}

interface Point {
  x: number;
  y: number;
}

const SVG_W = 360;
const SVG_H = 320;
const CENTER_X = 180;
const CENTER_Y = 160;

function computeNodePositions(count: number): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: CENTER_X, y: CENTER_Y }];
  if (count === 2) {
    return [
      { x: 180, y: 52 },
      { x: 180, y: 268 },
    ];
  }
  if (count === 3) {
    return [
      { x: 180, y: 48 },
      { x: 286, y: 264 },
      { x: 74, y: 264 },
    ];
  }
  if (count === 4) {
    return [
      { x: 74, y: 50 },
      { x: 286, y: 50 },
      { x: 286, y: 270 },
      { x: 74, y: 270 },
    ];
  }

  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    pts.push({
      x: CENTER_X + 114 * Math.cos(angle),
      y: CENTER_Y + 112 * Math.sin(angle),
    });
  }
  return pts;
}

function exitDistanceForRect(ux: number, uy: number, hw: number, hh: number): number {
  const tx = Math.abs(ux) > 1e-4 ? hw / Math.abs(ux) : 9999;
  const ty = Math.abs(uy) > 1e-4 ? hh / Math.abs(uy) : 9999;
  return Math.min(tx, ty) + 5;
}

function buildCurvedEdge(from: Point, to: Point, count: number) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const midX = (from.x + to.x) / 2;
  const midY = (from.y + to.y) / 2;

  // Normal pointing outward from diagram center so edges bow gently into a circle
  let nx = -dy / len;
  let ny = dx / len;
  const outX = midX - CENTER_X;
  const outY = midY - CENTER_Y;
  if (nx * outX + ny * outY < 0) {
    nx = -nx;
    ny = -ny;
  }

  const bow = count === 4 ? 14 : count === 3 ? 16 : count === 2 ? 48 : 12;
  const ctrlX = midX + nx * bow;
  const ctrlY = midY + ny * bow;

  const sDx = ctrlX - from.x;
  const sDy = ctrlY - from.y;
  const sLen = Math.hypot(sDx, sDy) || 1;
  const sux = sDx / sLen;
  const suy = sDy / sLen;

  const eDx = to.x - ctrlX;
  const eDy = to.y - ctrlY;
  const eLen = Math.hypot(eDx, eDy) || 1;
  const eux = eDx / eLen;
  const euy = eDy / eLen;

  const hw = 58;
  const hh = 28;
  const startExit = exitDistanceForRect(sux, suy, hw, hh);
  const endExit = exitDistanceForRect(eux, euy, hw, hh) + 3;

  const sx = from.x + sux * startExit;
  const sy = from.y + suy * startExit;
  const ex = to.x - eux * endExit;
  const ey = to.y - euy * endExit;

  const labelX = 0.25 * sx + 0.5 * ctrlX + 0.25 * ex;
  const labelY = 0.25 * sy + 0.5 * ctrlY + 0.25 * ey;

  return {
    pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    labelX,
    labelY,
  };
}

export interface WaveCircleGraphProps {
  waveIndex: number;
  waveId: string;
  members: Participant[];
  orderedWaveCount: number;
  arrivedCount: number;
  pickedUpCount: number;
  byId: Map<string, Participant>;
  adminToken: string;
  onStateUpdated: (next: AdminStateResponse) => void;
  onToggleExcluded: (id: string, excluded: boolean) => Promise<void>;
  onOpenContact: (participant: Participant) => void;
  selectedMemberId?: string | null;
  onSelectMember?: (memberId: string) => void;
}

export function WaveCircleGraph({
  waveIndex,
  waveId,
  members,
  orderedWaveCount,
  arrivedCount,
  pickedUpCount,
  byId,
  adminToken,
  onStateUpdated,
  onToggleExcluded,
  onOpenContact,
  selectedMemberId: controlledSelectedId,
  onSelectMember,
}: WaveCircleGraphProps) {
  const defaultSelectedId = useMemo(() => {
    // Auto-focus first member with missing outgoing order or urgent PVZ deadline
    const missingSanta = members.find((m) => {
      const target = m.assignedRecipientId ? byId.get(m.assignedRecipientId) : undefined;
      return target && !target.coveredByReserveId && !isOrderedLike(target);
    });
    if (missingSanta) return missingSanta.id;

    const urgentIncoming = members.find((m) => {
      if (!['arrived_pvz', 'pickup_day_chosen'].includes(m.giftStatus) || m.earlyRescueState) {
        return false;
      }
      const effIso =
        m.pvzStorageDeadlineDate ||
        computeEstimatedStorageDeadlineDate(m.orderMarketplace, m.pvzArrivedAt);
      const daysLeft = getDaysLeftUntilKrasnoyarskDate(effIso);
      return daysLeft !== null && daysLeft <= 3;
    });
    if (urgentIncoming) return urgentIncoming.id;

    return members[0]?.id ?? '';
  }, [members, byId]);

  const [internalSelectedId, setInternalSelectedId] = useState<string>(defaultSelectedId);
  const [rescuing, setRescuing] = useState(false);
  const [rescueError, setRescueError] = useState<string | null>(null);
  const [rescueNotice, setRescueNotice] = useState<string | null>(null);

  const activeSelectedId =
    controlledSelectedId && members.some((m) => m.id === controlledSelectedId)
      ? controlledSelectedId
      : members.some((m) => m.id === internalSelectedId)
        ? internalSelectedId
        : defaultSelectedId;

  const handleSelect = (id: string) => {
    setInternalSelectedId(id);
    onSelectMember?.(id);
    setRescueError(null);
    setRescueNotice(null);
  };

  const positions = useMemo(() => computeNodePositions(members.length), [members.length]);
  const safeMarkerPrefix = useMemo(
    () => `wm-${waveId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [waveId],
  );

  // Reverse lookup: who is Santa for each member inside this wave
  const santaByRecipientId = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const m of members) {
      if (m.assignedRecipientId) {
        map.set(m.assignedRecipientId, m);
      }
    }
    return map;
  }, [members]);

  const edges = useMemo(() => {
    return members.map((santa, idx) => {
      const nextIdx = (idx + 1) % members.length;
      const recipientFromCycle = members[nextIdx];
      const recipient =
        (santa.assignedRecipientId ? byId.get(santa.assignedRecipientId) : undefined) ??
        recipientFromCycle;

      const matchedIdx = members.findIndex((m) => m.id === recipient?.id);
      const toIdx = matchedIdx >= 0 ? matchedIdx : nextIdx;

      const fromPt = positions[idx];
      const toPt = positions[toIdx];
      const geom =
        fromPt && toPt && idx !== toIdx
          ? buildCurvedEdge(fromPt, toPt, members.length)
          : null;
      const visual = recipient ? getGiftEdgeVisual(recipient) : null;

      return {
        santa,
        recipient,
        geom,
        visual,
      };
    });
  }, [members, positions, byId]);

  const selectedMember = members.find((m) => m.id === activeSelectedId) ?? members[0];
  const selectedOutgoingTarget = selectedMember?.assignedRecipientId
    ? byId.get(selectedMember.assignedRecipientId)
    : undefined;
  const selectedIncomingSanta = selectedMember
    ? santaByRecipientId.get(selectedMember.id)
    : undefined;

  const selectedOutgoingVisual = selectedOutgoingTarget
    ? getGiftEdgeVisual(selectedOutgoingTarget)
    : null;
  const selectedIncomingVisual = selectedMember ? getGiftEdgeVisual(selectedMember) : null;

  const canEarlyRescue = Boolean(
    selectedMember &&
      ['arrived_pvz', 'pickup_day_chosen'].includes(selectedMember.giftStatus) &&
      !selectedMember.earlyRescueState,
  );

  const handleEarlyRescue = async (recipient: Participant) => {
    setRescuing(true);
    setRescueError(null);
    setRescueNotice(null);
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
        setRescueError(data.error || 'Не удалось запустить досрочную выдачу.');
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
      setRescueNotice(`${recipient.nick}: ${modeText}.`);
    } catch {
      setRescueError('Ошибка соединения при запуске досрочной выдачи.');
    } finally {
      setRescuing(false);
    }
  };

  if (members.length === 0) return null;

  return (
    <div className="p-3.5 sm:p-5 bg-white border-b border-slate-200 space-y-4">
      {/* Circle Diagram + Legend */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>Стрелки показывают, кто кому заказал подарок. Нажмите на участника для деталей.</span>
        </div>

        <div className="relative w-full max-w-[370px] sm:max-w-[430px] mx-auto aspect-[360/320] select-none">
          <svg
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            className="w-full h-full overflow-visible"
            aria-label={`Схема круга волны #${waveIndex}`}
          >
            <defs>
              {(
                [
                  { kind: 'missing', color: '#E11D48' },
                  { kind: 'ordered', color: '#0284C7' },
                  { kind: 'pvz', color: '#D97706' },
                  { kind: 'urgent', color: '#DC2626' },
                  { kind: 'done', color: '#16A34A' },
                ] as const
              ).map((m) => (
                <marker
                  key={m.kind}
                  id={`${safeMarkerPrefix}-${m.kind}`}
                  viewBox="0 0 10 10"
                  refX="8.5"
                  refY="5"
                  markerWidth="6.5"
                  markerHeight="6.5"
                  orient="auto-start-reverse"
                >
                  <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={m.color} />
                </marker>
              ))}
            </defs>

            {/* Subtle structural orbit ring */}
            <circle
              cx={CENTER_X}
              cy={CENTER_Y}
              r={104}
              fill="none"
              stroke="#E2E8F0"
              strokeWidth="1"
              strokeDasharray="3 5"
            />

            {/* Directional gift arrows */}
            {edges.map((edge) => {
              if (!edge.geom || !edge.visual) return null;
              const isHighlighted =
                edge.santa.id === activeSelectedId || edge.recipient?.id === activeSelectedId;
              return (
                <path
                  key={`${edge.santa.id}->${edge.recipient?.id ?? 'none'}`}
                  d={edge.geom.pathD}
                  fill="none"
                  stroke={edge.visual.stroke}
                  strokeWidth={isHighlighted ? edge.visual.strokeWidth + 0.8 : edge.visual.strokeWidth}
                  strokeDasharray={edge.visual.dashed ? '5 4' : undefined}
                  strokeLinecap="round"
                  markerEnd={`url(#${safeMarkerPrefix}-${edge.visual.kind})`}
                  opacity={isHighlighted ? 1 : 0.82}
                />
              );
            })}
          </svg>

          {/* Center hub summary */}
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-2"
            style={{
              top: members.length === 3 ? '55%' : '50%',
            }}
          >
            <div className="text-[11px] font-bold text-slate-900 tabular-nums">
              Волна #{waveIndex}
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums mt-0.5 leading-tight">
              Заказ: {orderedWaveCount}/{members.length}
              <br />
              В ПВЗ: {arrivedCount}/{members.length}
              {pickedUpCount > 0 ? ` · Забр: ${pickedUpCount}` : ''}
            </div>
          </div>

          {/* Edge midpoint status labels */}
          {edges.map((edge) => {
            if (!edge.geom || !edge.visual) return null;
            return (
              <div
                key={`lbl-${edge.santa.id}`}
                style={{
                  left: `${(edge.geom.labelX / SVG_W) * 100}%`,
                  top: `${(edge.geom.labelY / SVG_H) * 100}%`,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none px-1.5 py-0.5 rounded border text-[9.5px] sm:text-[10px] font-semibold leading-none whitespace-nowrap shadow-xs tabular-nums ${edge.visual.labelTone}`}
              >
                {edge.visual.shortLabel}
              </div>
            );
          })}

          {/* Interactive participant node cards */}
          {members.map((member, idx) => {
            const pt = positions[idx];
            if (!pt) return null;
            const isSelected = member.id === activeSelectedId;
            const incomingVisual = getGiftEdgeVisual(member);
            const outgoingTarget = member.assignedRecipientId
              ? byId.get(member.assignedRecipientId)
              : undefined;
            const outgoingMissing = Boolean(
              outgoingTarget && !outgoingTarget.coveredByReserveId && !isOrderedLike(outgoingTarget),
            );
            const codeSubmitted = Boolean(
              member.waveCodeSubmittedAt ||
                member.giftStatus === 'code_sent' ||
                member.giftStatus === 'picked_up',
            );

            return (
              <button
                key={member.id}
                type="button"
                onClick={() => handleSelect(member.id)}
                style={{
                  left: `${(pt.x / SVG_W) * 100}%`,
                  top: `${(pt.y / SVG_H) * 100}%`,
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 w-[32%] min-w-[96px] max-w-[122px] min-h-[48px] px-2 py-1.5 rounded-xl bg-white border text-left transition-all cursor-pointer ${
                  isSelected
                    ? 'border-orange-500 ring-2 ring-orange-500/30 shadow-sm z-10'
                    : outgoingMissing || incomingVisual.kind === 'urgent'
                      ? 'border-red-300 hover:border-red-400 shadow-xs'
                      : 'border-slate-200 hover:border-slate-300 shadow-xs'
                }`}
              >
                <div className="text-[11px] sm:text-xs font-bold text-slate-900 truncate leading-tight">
                  {member.nick}
                </div>
                <div
                  className={`text-[10px] font-semibold truncate mt-0.5 tabular-nums leading-tight ${
                    incomingVisual.kind === 'missing' || incomingVisual.kind === 'urgent'
                      ? 'text-red-700'
                      : incomingVisual.kind === 'pvz'
                        ? 'text-amber-700'
                        : incomingVisual.kind === 'ordered'
                          ? 'text-sky-700'
                          : 'text-emerald-700'
                  }`}
                >
                  Вх: {incomingVisual.shortLabel}
                </div>
                <div className="text-[9.5px] truncate mt-0.5 leading-tight">
                  {outgoingMissing ? (
                    <span className="font-bold text-red-600">Не заказал →</span>
                  ) : codeSubmitted ? (
                    <span className="font-semibold text-emerald-700">Код сдан ✓</span>
                  ) : (
                    <span className="text-slate-400">
                      {getHouseName(member.building).replace('Подзолкова ', '')} · п.{member.entrance}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Clean SVG line legend */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600 pt-1">
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="20"
                y2="4"
                stroke="#E11D48"
                strokeWidth="2"
                strokeDasharray="4 3"
              />
            </svg>
            Не заказан
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#0284C7" strokeWidth="2.2" />
            </svg>
            Едет
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#D97706" strokeWidth="2.2" />
            </svg>
            В ПВЗ
          </span>
          <span className="inline-flex items-center gap-1.5">
            <svg width="20" height="8" aria-hidden="true">
              <line x1="0" y1="4" x2="20" y2="4" stroke="#16A34A" strokeWidth="2.2" />
            </svg>
            Код / Получен
          </span>
        </div>
      </div>

      {/* Selected Node Inspector Card */}
      {selectedMember && (
        <div className="bg-slate-50/80 border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="text-sm font-bold text-slate-900">{selectedMember.nick}</span>
                <span className="text-xs text-slate-500 tabular-nums">
                  {getHouseName(selectedMember.building)} · Под. {selectedMember.entrance}
                </span>
              </div>
              <div className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                Голос:{' '}
                <span className="font-semibold text-slate-800">
                  {selectedMember.waveVote === 'day1'
                    ? 'День 1'
                    : selectedMember.waveVote === 'day2'
                      ? 'День 2'
                      : selectedMember.waveVote === 'any'
                        ? 'Любой день'
                        : 'Нет ответа'}
                </span>
                {' · '}
                Сейф:{' '}
                <span className="font-semibold text-slate-800">
                  {selectedMember.giftStatus === 'picked_up'
                    ? 'Получен'
                    : selectedMember.freshCodeRequestedAt
                      ? 'Запрошен свежий код'
                      : selectedMember.waveUnlockedAt || selectedMember.giftStatus === 'code_sent'
                        ? `Открыт (${selectedMember.pickupCodeText ?? 'QR'})`
                        : selectedMember.waveCodeSubmittedAt
                          ? `В сейфе (${selectedMember.pickupCodeText ?? 'QR'})`
                          : 'Ожидается'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onToggleExcluded(selectedMember.id, true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <UserX className="w-3.5 h-3.5" />
              Исключить
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* Outgoing gift */}
            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  Кому дарит:{' '}
                  <strong className="text-slate-900">{selectedOutgoingTarget?.nick ?? '—'}</strong>
                </span>
              </div>
              {selectedOutgoingVisual && (
                <div
                  className={`text-xs font-semibold tabular-nums ${
                    selectedOutgoingVisual.kind === 'missing' ||
                    selectedOutgoingVisual.kind === 'urgent'
                      ? 'text-red-700'
                      : selectedOutgoingVisual.kind === 'pvz'
                        ? 'text-amber-700'
                        : selectedOutgoingVisual.kind === 'ordered'
                          ? 'text-sky-700'
                          : 'text-emerald-700'
                  }`}
                >
                  {selectedOutgoingVisual.detailLabel}
                </div>
              )}
              {selectedOutgoingTarget?.orderMarketplace && (
                <div className="text-[11px] text-slate-500 truncate">
                  {selectedOutgoingTarget.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                  {selectedOutgoingTarget.orderPvzAddress}
                </div>
              )}
            </div>

            {/* Incoming gift */}
            <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                <ArrowLeft className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  От кого ждёт:{' '}
                  <strong className="text-slate-900">
                    {selectedIncomingSanta?.nick ?? 'Резерв / уточняется'}
                  </strong>
                </span>
              </div>
              <div
                className={`text-xs font-semibold tabular-nums ${
                  selectedIncomingVisual?.kind === 'missing' ||
                  selectedIncomingVisual?.kind === 'urgent'
                    ? 'text-red-700'
                    : selectedIncomingVisual?.kind === 'pvz'
                      ? 'text-amber-700'
                      : selectedIncomingVisual?.kind === 'ordered'
                        ? 'text-sky-700'
                        : 'text-emerald-700'
                }`}
              >
                {selectedIncomingVisual?.detailLabel ??
                  (STATUS_RU[selectedMember.giftStatus] || selectedMember.giftStatus)}
              </div>
              {selectedMember.orderMarketplace && (
                <div className="text-[11px] text-slate-500 truncate">
                  {selectedMember.orderMarketplace === 'ozon' ? 'Ozon' : 'WB'} ·{' '}
                  {selectedMember.orderPvzAddress}
                </div>
              )}
              {selectedMember.earlyRescueState && (
                <div className="text-[11px] font-semibold text-orange-700">
                  {selectedMember.earlyRescueState === 'mutual_escrow'
                    ? 'Взаимный сейф 1-на-1'
                    : selectedMember.earlyRescueState === 'pledge_required'
                      ? 'Ждёт обязательство'
                      : selectedMember.earlyRescueState === 'active_owed'
                        ? 'Выдан досрочно (должен код)'
                        : 'Досрочный закрыт'}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
            <ParticipantContactButtons
              participant={selectedMember}
              onOpenContact={onOpenContact}
            />

            {canEarlyRescue && (() => {
              const isNearExpiry =
                selectedIncomingVisual?.daysLeft !== null &&
                selectedIncomingVisual?.daysLeft !== undefined &&
                selectedIncomingVisual.daysLeft <= 5;
              return (
                <button
                  type="button"
                  disabled={rescuing}
                  onClick={() => handleEarlyRescue(selectedMember)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    isNearExpiry
                      ? 'text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100'
                      : 'text-slate-600 bg-white border border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {rescuing
                    ? 'Запуск...'
                    : isNearExpiry
                      ? 'Выдать досрочно'
                      : 'Досрочно (вручную)'}
                </button>
              );
            })()}
          </div>

          {rescueError && (
            <div className="text-xs font-medium text-red-700">{rescueError}</div>
          )}
          {rescueNotice && (
            <div className="text-xs font-medium text-emerald-700">{rescueNotice}</div>
          )}
        </div>
      )}
    </div>
  );
}
