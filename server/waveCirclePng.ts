import { Resvg } from '@resvg/resvg-js';
import type {
  WaveCircleEdgeKind,
  WaveCircleSummary,
  WaveStatusSummary,
} from '../src/types.ts';

interface Point {
  x: number;
  y: number;
}

const SVG_W = 360;
const SVG_H = 352;
const CENTER_X = 180;
const CENTER_Y = 158;

const EDGE_PALETTE: Record<
  WaveCircleEdgeKind,
  {
    stroke: string;
    dashed: boolean;
    strokeWidth: number;
    pillFill: string;
    pillStroke: string;
    pillText: string;
  }
> = {
  missing: {
    stroke: '#E11D48',
    dashed: true,
    strokeWidth: 2.2,
    pillFill: '#FFF1F2',
    pillStroke: '#FECDD3',
    pillText: '#BE123C',
  },
  ordered: {
    stroke: '#0284C7',
    dashed: false,
    strokeWidth: 2.2,
    pillFill: '#F0F9FF',
    pillStroke: '#BAE6FD',
    pillText: '#0369A1',
  },
  pvz: {
    stroke: '#D97706',
    dashed: false,
    strokeWidth: 2.3,
    pillFill: '#FFFBEB',
    pillStroke: '#FDE68A',
    pillText: '#92400E',
  },
  urgent: {
    stroke: '#DC2626',
    dashed: false,
    strokeWidth: 2.7,
    pillFill: '#FEF2F2',
    pillStroke: '#FCA5A5',
    pillText: '#B91C1C',
  },
  done: {
    stroke: '#16A34A',
    dashed: false,
    strokeWidth: 2.4,
    pillFill: '#ECFDF5',
    pillStroke: '#A7F3D0',
    pillText: '#15803D',
  },
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function computeNodePositions(count: number): Point[] {
  if (count <= 0) return [];
  if (count === 1) return [{ x: CENTER_X, y: CENTER_Y }];
  if (count === 2) {
    return [
      { x: 180, y: 52 },
      { x: 180, y: 264 },
    ];
  }
  if (count === 3) {
    return [
      { x: 180, y: 48 },
      { x: 286, y: 256 },
      { x: 74, y: 256 },
    ];
  }
  if (count === 4) {
    return [
      { x: 74, y: 50 },
      { x: 286, y: 50 },
      { x: 286, y: 262 },
      { x: 74, y: 262 },
    ];
  }

  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    pts.push({
      x: CENTER_X + 112 * Math.cos(angle),
      y: CENTER_Y + 106 * Math.sin(angle),
    });
  }
  return pts;
}

function exitDistanceForRect(ux: number, uy: number, hw: number, hh: number): number {
  const tx = Math.abs(ux) > 1e-4 ? hw / Math.abs(ux) : 9999;
  const ty = Math.abs(uy) > 1e-4 ? hh / Math.abs(uy) : 9999;
  return Math.min(tx, ty) + 4;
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

  const hw = 54;
  const hh = 24;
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

export function buildAnonymizedWaveCircleSvg(params: {
  meNick: string;
  wave: WaveStatusSummary;
}): string | null {
  const circle: WaveCircleSummary | null | undefined = params.wave.circle;
  if (!circle || circle.nodes.length < 2) return null;

  const nodes = circle.nodes;
  const positions = computeNodePositions(nodes.length);
  const orderedCount = params.wave.orderedCount ?? params.wave.arrivedCount;
  const total = params.wave.totalMembers;
  const arrivedCount = params.wave.arrivedCount;
  const pickedUpCount = params.wave.pickedUpCount ?? 0;
  const hubY = nodes.length === 3 ? CENTER_Y + 14 : CENTER_Y - 2;
  const fontFamily = 'Noto Sans, DejaVu Sans, Liberation Sans, Arial, sans-serif';

  const markerDefs = (Object.entries(EDGE_PALETTE) as Array<
    [WaveCircleEdgeKind, (typeof EDGE_PALETTE)[WaveCircleEdgeKind]]
  >)
    .map(
      ([kind, style]) => `
    <marker id="wm-${kind}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
      <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${style.stroke}" />
    </marker>`,
    )
    .join('');

  const edgePaths: string[] = [];
  const edgePills: string[] = [];

  for (const edge of circle.edges) {
    const fromPt = positions[edge.fromSlot];
    const toPt = positions[edge.toSlot];
    if (!fromPt || !toPt || edge.fromSlot === edge.toSlot) continue;
    const geom = buildCurvedEdge(fromPt, toPt, nodes.length);
    const style = EDGE_PALETTE[edge.kind] ?? EDGE_PALETTE.ordered;
    const dashAttr = style.dashed ? ' stroke-dasharray="5 4"' : '';

    edgePaths.push(
      `<path d="${geom.pathD}" fill="none" stroke="${style.stroke}" stroke-width="${style.strokeWidth}"${dashAttr} stroke-linecap="round" marker-end="url(#wm-${edge.kind})" opacity="0.95" />`,
    );

    const shortLabel = truncateText(edge.shortLabel, 18);
    const pillW = Math.max(44, Math.round(shortLabel.length * 5.2 + 12));
    const pillH = 15;
    const pillX = geom.labelX - pillW / 2;
    const pillY = geom.labelY - pillH / 2;
    edgePills.push(
      `<g>
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="4" fill="${style.pillFill}" stroke="${style.pillStroke}" stroke-width="0.9" />
        <text x="${geom.labelX.toFixed(1)}" y="${(geom.labelY + 3).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.5" font-weight="700" fill="${style.pillText}">${escapeXml(shortLabel)}</text>
      </g>`,
    );
  }

  const nodeCards = nodes
    .map((node, idx) => {
      const pt = positions[idx];
      if (!pt) return '';
      const cardW = 104;
      const cardH = 44;
      const x = pt.x - cardW / 2;
      const y = pt.y - cardH / 2;

      const isUrgent = node.incomingKind === 'urgent' && !node.isMe;
      const fill = node.isMe ? '#FFF7ED' : '#FFFFFF';
      const stroke = node.isMe
        ? '#EA580C'
        : node.outgoingMissing || isUrgent
          ? '#FCA5A5'
          : '#CBD5E1';
      const strokeWidth = node.isMe ? '1.8' : '1.1';

      const displayTitle = node.isMe
        ? `Вы · ${truncateText(params.meNick || node.label, 10)}`
        : truncateText(node.label, 14);

      let subText = node.isMe ? 'ваш круг' : 'сосед в круге';
      let subColor = node.isMe ? '#9A3412' : '#64748B';
      let subWeight = '500';
      if (node.outgoingMissing) {
        subText = node.isMe ? 'Не заказали →' : 'Не заказал →';
        subColor = '#DC2626';
        subWeight = '700';
      } else if (node.outgoingCodeSubmitted) {
        subText = node.isMe ? 'Сдали код →' : 'Сдал код →';
        subColor = '#15803D';
        subWeight = '600';
      } else if (node.incomingKind === 'urgent' && node.incomingDaysLeft !== null) {
        subText = `Срочно (${node.incomingDaysLeft}д)`;
        subColor = '#B91C1C';
        subWeight = '700';
      }

      return `<g>
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cardW}" height="${cardH}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
        <text x="${(x + 8).toFixed(1)}" y="${(y + 18).toFixed(1)}" font-family="${fontFamily}" font-size="10.5" font-weight="700" fill="#0F172A">${escapeXml(displayTitle)}</text>
        <text x="${(x + 8).toFixed(1)}" y="${(y + 32).toFixed(1)}" font-family="${fontFamily}" font-size="8.8" font-weight="${subWeight}" fill="${subColor}">${escapeXml(subText)}</text>
      </g>`;
    })
    .join('\n');

  const etaLine =
    arrivedCount < total && params.wave.latestEtaLabel
      ? `<text x="${CENTER_X}" y="${(hubY + 28).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.5" font-weight="600" fill="#0284C7">${escapeXml(
          `Ждём ~до ${params.wave.latestEtaLabel}`,
        )}</text>`
      : arrivedCount === total
        ? `<text x="${CENTER_X}" y="${(hubY + 28).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.5" font-weight="700" fill="#16A34A">Все в ПВЗ!</text>`
        : '';

  const pickedLine = pickedUpCount > 0 ? ` · Забр: ${pickedUpCount}` : '';
  const waveTitle = truncateText(circle.waveLabel || params.wave.waveLabel || 'Ваш круг', 18);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_W} ${SVG_H}" width="${SVG_W}" height="${SVG_H}">
  <defs>${markerDefs}</defs>
  <rect x="0" y="0" width="${SVG_W}" height="${SVG_H}" fill="#FFFFFF" />
  <circle cx="${CENTER_X}" cy="${CENTER_Y}" r="100" fill="none" stroke="#E2E8F0" stroke-width="1" stroke-dasharray="3 5" />
  ${edgePaths.join('\n  ')}
  <g>
    <text x="${CENTER_X}" y="${(hubY - 6).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="11" font-weight="700" fill="#0F172A">${escapeXml(waveTitle)}</text>
    <text x="${CENTER_X}" y="${(hubY + 6).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="9.2" font-weight="500" fill="#64748B">Заказ: ${orderedCount}/${total}</text>
    <text x="${CENTER_X}" y="${(hubY + 17).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="9.2" font-weight="600" fill="#334155">В ПВЗ: ${arrivedCount}/${total}${escapeXml(pickedLine)}</text>
    ${etaLine}
  </g>
  ${edgePills.join('\n  ')}
  ${nodeCards}
  <g transform="translate(0, 316)">
    <line x1="28" y1="0" x2="44" y2="0" stroke="#E11D48" stroke-width="2" stroke-dasharray="4 3" />
    <text x="48" y="3" font-family="${fontFamily}" font-size="9" font-weight="500" fill="#475569">Не заказан</text>
    <line x1="114" y1="0" x2="130" y2="0" stroke="#0284C7" stroke-width="2.2" />
    <text x="134" y="3" font-family="${fontFamily}" font-size="9" font-weight="500" fill="#475569">Едет</text>
    <line x1="170" y1="0" x2="186" y2="0" stroke="#D97706" stroke-width="2.2" />
    <text x="190" y="3" font-family="${fontFamily}" font-size="9" font-weight="500" fill="#475569">В ПВЗ</text>
    <line x1="234" y1="0" x2="250" y2="0" stroke="#16A34A" stroke-width="2.2" />
    <text x="254" y="3" font-family="${fontFamily}" font-size="9" font-weight="500" fill="#475569">Код / Получен</text>
  </g>
  <text x="${CENTER_X}" y="338" text-anchor="middle" font-family="${fontFamily}" font-size="8.2" font-weight="500" fill="#94A3B8">Показан только ваш ник — остальные участники скрыты</text>
</svg>`;
}

export function renderAnonymizedWaveCirclePngBuffer(params: {
  meNick: string;
  wave: WaveStatusSummary;
}): Buffer | null {
  const svg = buildAnonymizedWaveCircleSvg(params);
  if (!svg) return null;
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 760 },
    font: {
      loadSystemFonts: true,
      defaultFontFamily: 'Noto Sans',
    },
  });
  const rendered = resvg.render();
  return Buffer.from(rendered.asPng());
}

export function renderAnonymizedWaveCirclePngDataUrl(params: {
  meNick: string;
  wave: WaveStatusSummary;
}): string | null {
  const pngBuffer = renderAnonymizedWaveCirclePngBuffer(params);
  if (!pngBuffer || pngBuffer.length === 0) return null;
  return `data:image/png;base64,${pngBuffer.toString('base64')}`;
}
