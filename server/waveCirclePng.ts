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

const SVG_W = 420;
const SVG_H = 416;
const CENTER_X = 210;
const CENTER_Y = 204;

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
    strokeWidth: 2.3,
    pillFill: '#FFF1F2',
    pillStroke: '#FDA4AF',
    pillText: '#BE123C',
  },
  ordered: {
    stroke: '#0284C7',
    dashed: false,
    strokeWidth: 2.4,
    pillFill: '#F0F9FF',
    pillStroke: '#7DD3FC',
    pillText: '#0369A1',
  },
  pvz: {
    stroke: '#D97706',
    dashed: false,
    strokeWidth: 2.5,
    pillFill: '#FFFBEB',
    pillStroke: '#FCD34D',
    pillText: '#92400E',
  },
  urgent: {
    stroke: '#DC2626',
    dashed: false,
    strokeWidth: 2.8,
    pillFill: '#FEF2F2',
    pillStroke: '#F87171',
    pillText: '#B91C1C',
  },
  done: {
    stroke: '#16A34A',
    dashed: false,
    strokeWidth: 2.5,
    pillFill: '#ECFDF5',
    pillStroke: '#6EE7B7',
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
      { x: CENTER_X, y: 102 },
      { x: CENTER_X, y: 310 },
    ];
  }
  if (count === 3) {
    return [
      { x: CENTER_X, y: 94 },
      { x: 336, y: 304 },
      { x: 84, y: 304 },
    ];
  }
  if (count === 4) {
    return [
      { x: 84, y: 104 },
      { x: 336, y: 104 },
      { x: 336, y: 304 },
      { x: 84, y: 304 },
    ];
  }

  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / count;
    pts.push({
      x: CENTER_X + 126 * Math.cos(angle),
      y: CENTER_Y + 104 * Math.sin(angle),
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

  const isHorizontalBottom = count === 3 && Math.abs(from.y - to.y) < 10;
  const bow =
    count === 4
      ? 18
      : count === 3
        ? isHorizontalBottom
          ? 20
          : 44
        : count === 2
          ? 68
          : 16;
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

  const hw = count === 4 ? 56 : count >= 5 ? 54 : 60;
  const hh = count >= 4 ? 23 : 24;
  const startExit = exitDistanceForRect(sux, suy, hw, hh);
  const endExit = exitDistanceForRect(eux, euy, hw, hh) + 2;

  const sx = from.x + sux * startExit;
  const sy = from.y + suy * startExit;
  const tipX = to.x - eux * endExit;
  const tipY = to.y - euy * endExit;

  // Stop the stroke slightly inside the arrowhead base so the tip is crisp
  const arrowLen = 9.5;
  const arrowHalfW = 4.3;
  const ex = tipX - eux * (arrowLen - 2);
  const ey = tipY - euy * (arrowLen - 2);
  const baseX = tipX - eux * arrowLen;
  const baseY = tipY - euy * arrowLen;
  const perpX = -euy;
  const perpY = eux;
  const p1x = baseX + perpX * arrowHalfW;
  const p1y = baseY + perpY * arrowHalfW;
  const p2x = baseX - perpX * arrowHalfW;
  const p2y = baseY - perpY * arrowHalfW;

  const labelX = 0.25 * sx + 0.5 * ctrlX + 0.25 * tipX;
  const labelY = 0.25 * sy + 0.5 * ctrlY + 0.25 * tipY;

  return {
    pathD: `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`,
    arrowPoints: `${tipX.toFixed(1)},${tipY.toFixed(1)} ${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)}`,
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
  const hubY = nodes.length === 3 ? CENTER_Y + 22 : CENTER_Y;
  const hubR = nodes.length === 3 ? 38 : 42;
  const fontFamily = 'Noto Sans, DejaVu Sans, Liberation Sans, Arial, sans-serif';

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
      `<path d="${geom.pathD}" fill="none" stroke="${style.stroke}" stroke-width="${style.strokeWidth}"${dashAttr} stroke-linecap="round" opacity="0.92" />` +
        `<polygon points="${geom.arrowPoints}" fill="${style.stroke}" opacity="0.95" />`,
    );

    const shortLabel = truncateText(edge.shortLabel, 18);
    const pillW = Math.max(46, Math.round(shortLabel.length * 5.2 + 14));
    const pillH = 17;
    const pillX = geom.labelX - pillW / 2;
    const pillY = geom.labelY - pillH / 2;
    edgePills.push(
      `<g>
        <rect x="${(pillX - 2).toFixed(1)}" y="${(pillY - 2).toFixed(1)}" width="${pillW + 4}" height="${pillH + 4}" rx="10" fill="#FFFFFF" opacity="0.94" />
        <rect x="${pillX.toFixed(1)}" y="${pillY.toFixed(1)}" width="${pillW}" height="${pillH}" rx="8.5" fill="${style.pillFill}" stroke="${style.pillStroke}" stroke-width="1" />
        <text x="${geom.labelX.toFixed(1)}" y="${(geom.labelY + 3.2).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.6" font-weight="700" fill="${style.pillText}">${escapeXml(shortLabel)}</text>
      </g>`,
    );
  }

  const nodeCards = nodes
    .map((node, idx) => {
      const pt = positions[idx];
      if (!pt) return '';
      const cardW = nodes.length === 4 ? 108 : nodes.length >= 5 ? 104 : 116;
      const cardH = nodes.length >= 4 ? 44 : 46;
      const x = pt.x - cardW / 2;
      const y = pt.y - cardH / 2;

      const isUrgent = node.incomingKind === 'urgent' && !node.isMe;
      const fill = node.isMe ? '#FFF5F5' : '#FFFFFF';
      const stroke = node.isMe
        ? '#E11D48'
        : node.outgoingMissing || isUrgent
          ? '#FDA4AF'
          : '#CBD5E1';
      const strokeWidth = node.isMe ? '1.8' : '1.15';

      const displayTitle = node.isMe
        ? truncateText(params.meNick || node.label, 12)
        : truncateText(node.label, 14);

      let subText = node.isMe ? 'Вы в кругу' : 'участник круга';
      let subColor = node.isMe ? '#BE123C' : '#64748B';
      let subWeight = node.isMe ? '700' : '500';
      if (node.outgoingMissing) {
        subText = node.isMe ? 'Не заказали →' : 'Не заказал →';
        subColor = '#DC2626';
        subWeight = '700';
      } else if (node.outgoingCodeSubmitted) {
        subText = node.isMe ? 'Сдали код →' : 'Сдал код →';
        subColor = '#15803D';
        subWeight = '700';
      } else if (node.incomingKind === 'urgent' && node.incomingDaysLeft !== null) {
        subText = `Срочно (${node.incomingDaysLeft}д)`;
        subColor = '#B91C1C';
        subWeight = '700';
      }

      const avatarBg = node.isMe ? '#E11D48' : '#F1F5F9';
      const avatarTextFill = node.isMe ? '#FFFFFF' : '#475569';
      const avatarText = node.isMe ? 'Я' : String(idx + 1);

      return `<g>
        <rect x="${(x + 0.5).toFixed(1)}" y="${(y + 1.5).toFixed(1)}" width="${cardW}" height="${cardH}" rx="13" fill="#0F172A" opacity="0.05" />
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cardW}" height="${cardH}" rx="13" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" />
        <circle cx="${(x + 17).toFixed(1)}" cy="${(y + 23).toFixed(1)}" r="10.5" fill="${avatarBg}" />
        <text x="${(x + 17).toFixed(1)}" y="${(y + 26.5).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="9.5" font-weight="700" fill="${avatarTextFill}">${escapeXml(avatarText)}</text>
        <text x="${(x + 33).toFixed(1)}" y="${(y + 19.5).toFixed(1)}" font-family="${fontFamily}" font-size="10.5" font-weight="700" fill="#181412">${escapeXml(displayTitle)}</text>
        <text x="${(x + 33).toFixed(1)}" y="${(y + 33.5).toFixed(1)}" font-family="${fontFamily}" font-size="8.6" font-weight="${subWeight}" fill="${subColor}">${escapeXml(subText)}</text>
      </g>`;
    })
    .join('\n');

  const allArrived = arrivedCount === total;
  const waveTitle = truncateText(circle.waveLabel || params.wave.waveLabel || 'Ваш круг', 18);
  const statusPillText = allArrived
    ? `Все в ПВЗ · ${arrivedCount}/${total}`
    : `В ПВЗ: ${arrivedCount} из ${total}`;
  const statusPillW = Math.max(88, Math.round(statusPillText.length * 5.6 + 18));
  const statusPillFill = allArrived ? '#ECFDF5' : '#FFF7ED';
  const statusPillStroke = allArrived ? '#A7F3D0' : '#FED7AA';
  const statusPillTextColor = allArrived ? '#15803D' : '#9A3412';

  const etaLine =
    !allArrived && params.wave.latestEtaLabel
      ? `<text x="${CENTER_X}" y="${(hubY + 22).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.5" font-weight="700" fill="#0284C7">${escapeXml(
          `Ждём ~до ${params.wave.latestEtaLabel}`,
        )}</text>`
      : allArrived
        ? `<text x="${CENTER_X}" y="${(hubY + 22).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.5" font-weight="700" fill="#15803D">Все на месте!</text>`
        : '';
  const pickedText = pickedUpCount > 0 ? ` · Забр: ${pickedUpCount}` : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SVG_W} ${SVG_H}" width="${SVG_W}" height="${SVG_H}">
  <defs>
    <radialGradient id="glowLeft" cx="25%" cy="30%" r="55%">
      <stop offset="0%" stop-color="#FFE4E6" stop-opacity="0.45" />
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="glowRight" cx="78%" cy="72%" r="55%">
      <stop offset="0%" stop-color="#E0F2FE" stop-opacity="0.45" />
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0" />
    </radialGradient>
  </defs>

  <!-- Outer winter canvas -->
  <rect x="0" y="0" width="${SVG_W}" height="${SVG_H}" fill="#F6F3EC" />

  <!-- Elevated white card -->
  <rect x="13" y="15" width="394" height="390" rx="22" fill="#0F172A" opacity="0.04" />
  <rect x="12" y="12" width="396" height="390" rx="22" fill="#FFFFFF" stroke="#E7E2D8" stroke-width="1.2" />

  <!-- Subtle festive glows clipped conceptually inside center -->
  <ellipse cx="145" cy="180" rx="130" ry="110" fill="url(#glowLeft)" />
  <ellipse cx="275" cy="245" rx="130" ry="110" fill="url(#glowRight)" />

  <!-- Card Header -->
  <text x="28" y="38" font-family="${fontFamily}" font-size="14" font-weight="800" fill="#181412">Тайный Санта · ${escapeXml(waveTitle)}</text>
  <text x="28" y="53" font-family="${fontFamily}" font-size="9.5" font-weight="500" fill="#64748B">Движение подарков в вашем кругу</text>

  <rect x="${392 - statusPillW}" y="25" width="${statusPillW}" height="24" rx="12" fill="${statusPillFill}" stroke="${statusPillStroke}" stroke-width="1" />
  <text x="${392 - statusPillW / 2}" y="40.5" text-anchor="middle" font-family="${fontFamily}" font-size="9.5" font-weight="700" fill="${statusPillTextColor}">${escapeXml(statusPillText)}</text>

  <line x1="28" y1="64" x2="392" y2="64" stroke="#F1EDE4" stroke-width="1" />

  <!-- Subtle orbit circle + minimal stars -->
  <circle cx="${CENTER_X}" cy="${CENTER_Y}" r="108" fill="none" stroke="#E7E2D8" stroke-width="1.1" stroke-dasharray="3 5" />
  <circle cx="56" cy="162" r="2" fill="#FDE68A" />
  <circle cx="364" cy="158" r="2" fill="#BAE6FD" />
  <circle cx="52" cy="248" r="1.8" fill="#FECDD3" />
  <circle cx="368" cy="248" r="1.8" fill="#FDE68A" />

  <!-- Arrows -->
  ${edgePaths.join('\n  ')}

  <!-- Center Hub -->
  <circle cx="${CENTER_X}" cy="${hubY}" r="${hubR}" fill="#FAF8F4" stroke="#E7E2D8" stroke-width="1.2" />
  <text x="${CENTER_X}" y="${(hubY - 11).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="10.2" font-weight="800" fill="#181412">В ПВЗ: ${arrivedCount}/${total}</text>
  <text x="${CENTER_X}" y="${(hubY + 1.5).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8.6" font-weight="500" fill="#64748B">Заказ: ${orderedCount}/${total}${escapeXml(pickedText)}</text>
  <line x1="${CENTER_X - 22}" y1="${(hubY + 9).toFixed(1)}" x2="${CENTER_X + 22}" y2="${(hubY + 9).toFixed(1)}" stroke="#E7E2D8" stroke-width="0.9" />
  ${etaLine || `<text x="${CENTER_X}" y="${(hubY + 21).toFixed(1)}" text-anchor="middle" font-family="${fontFamily}" font-size="8" font-weight="600" fill="#64748B">Ждём доставку</text>`}

  <!-- Edge Pills -->
  ${edgePills.join('\n  ')}

  <!-- Participant Cards -->
  ${nodeCards}

  <!-- Legend Strip -->
  <rect x="26" y="348" width="368" height="24" rx="10" fill="#F8F6F1" />
  <g transform="translate(14, 360)">
    <line x1="40" y1="0" x2="56" y2="0" stroke="#E11D48" stroke-width="2.2" stroke-dasharray="4 3" />
    <text x="61" y="3" font-family="${fontFamily}" font-size="9" font-weight="600" fill="#475569">Не заказан</text>
    <line x1="126" y1="0" x2="142" y2="0" stroke="#0284C7" stroke-width="2.4" />
    <text x="147" y="3" font-family="${fontFamily}" font-size="9" font-weight="600" fill="#475569">Едет</text>
    <line x1="184" y1="0" x2="200" y2="0" stroke="#D97706" stroke-width="2.4" />
    <text x="205" y="3" font-family="${fontFamily}" font-size="9" font-weight="600" fill="#475569">В ПВЗ</text>
    <line x1="246" y1="0" x2="262" y2="0" stroke="#16A34A" stroke-width="2.4" />
    <text x="267" y="3" font-family="${fontFamily}" font-size="9" font-weight="600" fill="#475569">Код / Получен</text>
  </g>

  <!-- Privacy Footer -->
  <text x="${CENTER_X}" y="388" text-anchor="middle" font-family="${fontFamily}" font-size="8.4" font-weight="500" fill="#94A3B8">Показан только ваш ник — имена остальных соседей скрыты для интриги</text>
</svg>`;
}

export function renderAnonymizedWaveCirclePngBuffer(params: {
  meNick: string;
  wave: WaveStatusSummary;
}): Buffer | null {
  const svg = buildAnonymizedWaveCircleSvg(params);
  if (!svg) return null;
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 840 },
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
