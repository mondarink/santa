import { useMemo, useState } from 'react';
import type { Participant, WaveCircleEdgeKind, WaveStatusSummary } from '../types';
import {
  computeEstimatedStorageDeadlineDate,
  formatShortRuDate,
  getDaysLeftUntilKrasnoyarskDate,
  getHouseName,
} from '../lib/houses';

export type EdgeVisualKind = 'missing' | 'ordered' | 'pvz' | 'urgent' | 'done';

export interface EdgeVisual {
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

export function isOrderedLike(p: Participant): boolean {
  return p.giftStatus !== 'pending' && !(p.giftStatus === 'issue' && !p.orderMarketplace);
}

export function getGiftEdgeVisual(recipient: Participant): EdgeVisual {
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

  if (recipient.giftStatus === 'issue' || !isOrderedLike(recipient)) {
    return {
      kind: 'missing',
      stroke: '#E11D48',
      dashed: true,
      strokeWidth: 2.2,
      shortLabel:
        recipient.giftStatus === 'issue' && recipient.orderMarketplace
          ? 'Уточнение'
          : 'Не заказан',
      detailLabel:
        recipient.giftStatus === 'issue'
          ? recipient.issueNote || 'Проблема / уточнение по заказу'
          : 'Подарок ещё не заказан',
      labelTone: 'text-red-700 border-red-200 bg-red-50/95',
      daysLeft: null,
      deadlineIso: null,
    };
  }

  if (
    recipient.giftStatus === 'ordered' ||
    (Boolean(recipient.reorderedAt) &&
      !recipient.pvzArrivedAt &&
      recipient.giftStatus !== 'picked_up')
  ) {
    const isReorder = Boolean(recipient.reorderedAt);
    return {
      kind: 'ordered',
      stroke: '#0284C7',
      dashed: false,
      strokeWidth: 2.2,
      shortLabel: isReorder ? 'Перезаказ' : 'Едет',
      detailLabel: isReorder
        ? recipient.orderEtaLabel
          ? `Перезаказ в пути · приедет ${recipient.orderEtaLabel}`
          : 'Перезаказ в пути'
        : recipient.orderEtaLabel
          ? `Едет в ПВЗ · приедет ${recipient.orderEtaLabel}`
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
      detailLabel: `Срочно в ПВЗ · до ${formatShortRuDate(effIso)} (ост. ${daysLeft} дн. · ${srcLabel})`,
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
    detailLabel: `В ПВЗ · до ${formatShortRuDate(effIso)}${daysLeft !== null ? ` (ост. ${daysLeft} дн.)` : ''} · ${srcLabel}`,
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
const SVG_H = 310;
const CENTER_X = 180;
const CENTER_Y = 155;

function computeNodePositions(count: number): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: CENTER_X, y: CENTER_Y }];
  if (count === 2) {
    return [
      { x: 180, y: 50 },
      { x: 180, y: 260 },
    ];
  }
  if (count === 3) {
    return [
      { x: 180, y: 46 },
      { x: 286, y: 256 },
      { x: 74, y: 256 },
    ];
  }
  if (count === 4) {
    return [
      { x: 74, y: 48 },
      { x: 286, y: 48 },
      { x: 286, y: 262 },
      { x: 74, y: 262 },
    ];
  }

  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    pts.push({
      x: CENTER_X + 114 * Math.cos(angle),
      y: CENTER_Y + 108 * Math.sin(angle),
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
  const hh = 26;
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
  selectedMemberId: controlledSelectedId,
  onSelectMember,
}: WaveCircleGraphProps) {
  const [internalSelectedId, setInternalSelectedId] = useState<string>('');

  const activeSelectedId =
    controlledSelectedId && members.some((m) => m.id === controlledSelectedId)
      ? controlledSelectedId
      : members.some((m) => m.id === internalSelectedId)
        ? internalSelectedId
        : '';

  const handleSelect = (id: string) => {
    setInternalSelectedId(id);
    onSelectMember?.(id);
  };

  const positions = useMemo(() => computeNodePositions(members.length), [members.length]);
  const safeMarkerPrefix = useMemo(
    () => `wm-${waveId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [waveId],
  );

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

  if (members.length === 0) return null;

  return (
    <div className="space-y-2.5">
      <div className="relative w-full max-w-[360px] mx-auto aspect-[360/310] select-none">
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

          {/* Subtle orbit ring */}
          <circle
            cx={CENTER_X}
            cy={CENTER_Y}
            r={100}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="1"
            strokeDasharray="3 5"
          />

          {/* Directional gift arrows */}
          {edges.map((edge) => {
            if (!edge.geom || !edge.visual) return null;
            const isHighlighted = activeSelectedId !== '' && edge.santa.id === activeSelectedId;
            const isDimmed = activeSelectedId !== '' && !isHighlighted;
            return (
              <path
                key={`${edge.santa.id}->${edge.recipient?.id ?? 'none'}`}
                d={edge.geom.pathD}
                fill="none"
                stroke={edge.visual.stroke}
                strokeWidth={isHighlighted ? edge.visual.strokeWidth + 1.2 : edge.visual.strokeWidth}
                strokeDasharray={edge.visual.dashed ? '5 4' : undefined}
                strokeLinecap="round"
                markerEnd={`url(#${safeMarkerPrefix}-${edge.visual.kind})`}
                opacity={isDimmed ? 0.35 : 0.95}
              />
            );
          })}
        </svg>

        {/* Center hub summary */}
        <div
          className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-2"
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

        {/* Clickable edge midpoint status labels */}
        {edges.map((edge) => {
          if (!edge.geom || !edge.visual) return null;
          const isHighlighted = edge.santa.id === activeSelectedId;
          return (
            <button
              key={`lbl-${edge.santa.id}`}
              type="button"
              onClick={() => handleSelect(edge.santa.id)}
              style={{
                left: `${(edge.geom.labelX / SVG_W) * 100}%`,
                top: `${(edge.geom.labelY / SVG_H) * 100}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border text-[9.5px] sm:text-[10px] font-semibold leading-none whitespace-nowrap shadow-xs tabular-nums transition-transform cursor-pointer ${edge.visual.labelTone} ${
                isHighlighted ? 'ring-2 ring-orange-400/50 scale-105 z-10' : ''
              }`}
            >
              {edge.visual.shortLabel}
            </button>
          );
        })}

        {/* Interactive participant node cards */}
        {members.map((member, idx) => {
          const pt = positions[idx];
          if (!pt) return null;
          const isSelected = member.id === activeSelectedId;
          const outgoingTarget = member.assignedRecipientId
            ? byId.get(member.assignedRecipientId)
            : undefined;
          const outgoingMissing = Boolean(
            outgoingTarget && !outgoingTarget.coveredByReserveId && !isOrderedLike(outgoingTarget),
          );
          const outgoingCodeSubmitted = Boolean(
            outgoingTarget &&
              (outgoingTarget.waveCodeSubmittedAt ||
                outgoingTarget.giftStatus === 'code_sent' ||
                (outgoingTarget.giftStatus === 'picked_up' &&
                  Boolean(
                    outgoingTarget.waveUnlockedAt ||
                      outgoingTarget.pickupCodeText ||
                      outgoingTarget.hasPickupQrImage,
                  ))),
          );
          const incomingVisual = getGiftEdgeVisual(member);
          const shortHouse = getHouseName(member.building).replace('Подзолкова ', '');

          return (
            <button
              key={member.id}
              type="button"
              onClick={() => handleSelect(member.id)}
              style={{
                left: `${(pt.x / SVG_W) * 100}%`,
                top: `${(pt.y / SVG_H) * 100}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 w-[32%] min-w-[94px] max-w-[118px] min-h-[46px] px-2 py-1.5 rounded-xl bg-white border text-left transition-colors cursor-pointer ${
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
              <div className="text-[9.5px] text-slate-500 truncate mt-0.5 tabular-nums leading-tight">
                {shortHouse} · п.{member.entrance}
              </div>
              {(outgoingMissing || outgoingCodeSubmitted || incomingVisual.kind === 'urgent') && (
                <div className="text-[9.5px] truncate mt-0.5 leading-tight tabular-nums">
                  {outgoingMissing ? (
                    <span className="font-bold text-red-600">Не заказал →</span>
                  ) : outgoingCodeSubmitted ? (
                    <span className="font-semibold text-emerald-700">Сдал код →</span>
                  ) : (
                    <span className="font-bold text-red-700">
                      Срочно ({incomingVisual.daysLeft}д)
                    </span>
                  )}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Clean SVG line legend */}
      <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-[11px] text-slate-600">
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="18"
              y2="4"
              stroke="#E11D48"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          </svg>
          Не заказан
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#0284C7" strokeWidth="2.2" />
          </svg>
          Едет
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#D97706" strokeWidth="2.2" />
          </svg>
          В ПВЗ
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#16A34A" strokeWidth="2.2" />
          </svg>
          Код / Получен
        </span>
      </div>
    </div>
  );
}

const PUBLIC_EDGE_STYLES: Record<
  WaveCircleEdgeKind,
  { stroke: string; dashed: boolean; strokeWidth: number; labelTone: string }
> = {
  missing: {
    stroke: '#E11D48',
    dashed: true,
    strokeWidth: 2.2,
    labelTone: 'text-red-700 border-red-200 bg-red-50/95',
  },
  ordered: {
    stroke: '#0284C7',
    dashed: false,
    strokeWidth: 2.2,
    labelTone: 'text-sky-700 border-sky-200 bg-sky-50/95',
  },
  pvz: {
    stroke: '#D97706',
    dashed: false,
    strokeWidth: 2.3,
    labelTone: 'text-amber-800 border-amber-200 bg-amber-50/95',
  },
  urgent: {
    stroke: '#DC2626',
    dashed: false,
    strokeWidth: 2.8,
    labelTone: 'text-red-700 border-red-300 bg-red-50/95 font-bold',
  },
  done: {
    stroke: '#16A34A',
    dashed: false,
    strokeWidth: 2.4,
    labelTone: 'text-emerald-700 border-emerald-200 bg-emerald-50/95',
  },
};

export interface PublicWaveCircleGraphProps {
  wave: WaveStatusSummary;
  meNick: string;
}

export function PublicWaveCircleGraph({ wave, meNick }: PublicWaveCircleGraphProps) {
  const [selectedSlot, setSelectedSlot] = useState<number>(0);
  const circle = wave.circle;
  const nodes = circle?.nodes ?? [];
  const edges = circle?.edges ?? [];

  const positions = useMemo(() => computeNodePositions(nodes.length), [nodes.length]);
  const safeMarkerPrefix = useMemo(
    () => `pw-${wave.waveGroupId.replace(/[^a-zA-Z0-9_-]/g, '')}`,
    [wave.waveGroupId],
  );

  const computedEdges = useMemo(() => {
    return edges.map((edge) => {
      const fromPt = positions[edge.fromSlot];
      const toPt = positions[edge.toSlot];
      const geom =
        fromPt && toPt && edge.fromSlot !== edge.toSlot
          ? buildCurvedEdge(fromPt, toPt, nodes.length)
          : null;
      const style = PUBLIC_EDGE_STYLES[edge.kind] ?? PUBLIC_EDGE_STYLES.ordered;
      return { edge, geom, style };
    });
  }, [edges, positions, nodes.length]);

  if (!circle || nodes.length < 2) return null;

  const activeEdge = edges.find((e) => e.fromSlot === selectedSlot) ?? edges[0];
  const orderedCount = wave.orderedCount ?? wave.arrivedCount;
  const pickedUpCount = wave.pickedUpCount ?? 0;

  return (
    <div className="space-y-2.5">
      <div className="relative w-full max-w-[360px] mx-auto aspect-[360/310] select-none">
        <svg
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          className="w-full h-full overflow-visible"
          aria-label={`Схема ${circle.waveLabel}`}
        >
          <defs>
            {(Object.entries(PUBLIC_EDGE_STYLES) as Array<
              [WaveCircleEdgeKind, (typeof PUBLIC_EDGE_STYLES)[WaveCircleEdgeKind]]
            >).map(([kind, style]) => (
              <marker
                key={kind}
                id={`${safeMarkerPrefix}-${kind}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="6.5"
                markerHeight="6.5"
                orient="auto-start-reverse"
              >
                <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={style.stroke} />
              </marker>
            ))}
          </defs>

          <circle
            cx={CENTER_X}
            cy={CENTER_Y}
            r={100}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="1"
            strokeDasharray="3 5"
          />

          {computedEdges.map(({ edge, geom, style }) => {
            if (!geom) return null;
            const isHighlighted = edge.fromSlot === selectedSlot;
            return (
              <path
                key={`e-${edge.fromSlot}-${edge.toSlot}`}
                d={geom.pathD}
                fill="none"
                stroke={style.stroke}
                strokeWidth={isHighlighted ? style.strokeWidth + 1 : style.strokeWidth}
                strokeDasharray={style.dashed ? '5 4' : undefined}
                strokeLinecap="round"
                markerEnd={`url(#${safeMarkerPrefix}-${edge.kind})`}
                opacity={isHighlighted ? 1 : 0.72}
              />
            );
          })}
        </svg>

        <div
          className={`absolute left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-2 ${
            nodes.length === 3 ? 'top-[55%]' : 'top-1/2'
          }`}
        >
          <div className="text-[11px] font-bold text-[#181412] tabular-nums">
            {circle.waveLabel}
          </div>
          <div className="text-[10px] text-[#5E554F] tabular-nums mt-0.5 leading-tight">
            Заказ: {orderedCount}/{wave.totalMembers}
            <br />
            В ПВЗ: {wave.arrivedCount}/{wave.totalMembers}
            {pickedUpCount > 0 ? ` · Забр: ${pickedUpCount}` : ''}
          </div>
        </div>

        {computedEdges.map(({ edge, geom, style }) => {
          if (!geom) return null;
          const isHighlighted = edge.fromSlot === selectedSlot;
          return (
            <button
              key={`lbl-${edge.fromSlot}`}
              type="button"
              onClick={() => setSelectedSlot(edge.fromSlot)}
              style={{
                left: `${(geom.labelX / SVG_W) * 100}%`,
                top: `${(geom.labelY / SVG_H) * 100}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded border text-[9.5px] sm:text-[10px] font-semibold leading-none whitespace-nowrap shadow-xs tabular-nums transition-transform cursor-pointer ${style.labelTone} ${
                isHighlighted ? 'ring-2 ring-orange-400/50 scale-105 z-10' : ''
              }`}
            >
              {edge.shortLabel}
            </button>
          );
        })}

        {nodes.map((node, idx) => {
          const pt = positions[idx];
          if (!pt) return null;
          const isSelected = node.slot === selectedSlot;

          return (
            <button
              key={`n-${node.slot}`}
              type="button"
              onClick={() => setSelectedSlot(node.slot)}
              style={{
                left: `${(pt.x / SVG_W) * 100}%`,
                top: `${(pt.y / SVG_H) * 100}%`,
              }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 w-[32%] min-w-[94px] max-w-[118px] min-h-[44px] px-2 py-1.5 rounded-xl border text-left transition-colors cursor-pointer ${
                node.isMe
                  ? isSelected
                    ? 'bg-[#FFF7ED] border-[#EA580C] ring-2 ring-[#EA580C]/30 shadow-sm z-10'
                    : 'bg-[#FFF7ED] border-[#FB923C] shadow-xs'
                  : isSelected
                    ? 'bg-white border-stone-400 ring-2 ring-stone-300/60 shadow-sm z-10'
                    : node.outgoingMissing || node.incomingKind === 'urgent'
                      ? 'bg-white border-red-300 shadow-xs'
                      : 'bg-white border-stone-200 hover:border-stone-300 shadow-xs'
              }`}
            >
              <div className="text-[11px] font-bold text-[#181412] truncate leading-tight">
                {node.isMe ? `Вы · ${meNick}` : node.label}
              </div>
              <div className="text-[9.5px] truncate mt-0.5 leading-tight tabular-nums">
                {node.outgoingMissing ? (
                  <span className="font-bold text-red-600">
                    {node.isMe ? 'Не заказали →' : 'Не заказал →'}
                  </span>
                ) : node.outgoingCodeSubmitted ? (
                  <span className="font-semibold text-emerald-700">
                    {node.isMe ? 'Сдали код →' : 'Сдал код →'}
                  </span>
                ) : node.incomingKind === 'urgent' && node.incomingDaysLeft !== null ? (
                  <span className="font-bold text-red-700">
                    Срочно ({node.incomingDaysLeft}д)
                  </span>
                ) : (
                  <span className={node.isMe ? 'text-[#9A3412]' : 'text-[#5E554F]'}>
                    {node.isMe ? 'ваш профиль' : 'участник круга'}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {activeEdge && (
        <div className="text-center text-[11px] text-[#5E554F]">
          <span className="font-semibold text-[#181412]">
            {nodes[activeEdge.fromSlot]?.isMe ? `Вы` : nodes[activeEdge.fromSlot]?.label} →{' '}
            {nodes[activeEdge.toSlot]?.isMe ? `Вы` : nodes[activeEdge.toSlot]?.label}:
          </span>{' '}
          {activeEdge.detailLabel}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-center gap-x-3.5 gap-y-1 text-[11px] text-[#5E554F]">
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="18"
              y2="4"
              stroke="#E11D48"
              strokeWidth="2"
              strokeDasharray="4 3"
            />
          </svg>
          Не заказан
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#0284C7" strokeWidth="2.2" />
          </svg>
          Едет
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#D97706" strokeWidth="2.2" />
          </svg>
          В ПВЗ
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="18" height="8" aria-hidden="true">
            <line x1="0" y1="4" x2="18" y2="4" stroke="#16A34A" strokeWidth="2.2" />
          </svg>
          Код / Получен
        </span>
      </div>
    </div>
  );
}
