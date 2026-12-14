import {
  applyExcludedRecordState,
  applyTransferredGiftState,
  clearParticipantIssueNote,
  getActiveAffiliateOffers,
  getAllParticipantRows,
  getParticipantRowById,
  getSettings,
  insertBroadcast,
  reassignSantaRecipient,
  resetGiftStateToPending,
  saveSettings,
  setParticipantExcluded,
  setParticipantWaveGroupId,
  type ParticipantRow,
} from './db.ts';
import {
  AUTO_EXCLUDE_DEADLINE_LABEL,
  DISTRICT_IDS,
  type DistrictId,
  getDistrictMeta,
  getDistrictPvzSummary,
  getHouseName,
  normalizeDistrictId,
  ORDER_DEADLINE_LABEL,
} from '../src/lib/houses.ts';
import {
  evaluateWaveReadiness,
  formatDrawAssignmentTexts,
  formatGiftStatusRussian,
  formatMarketplaceLabel,
  notifyAdminTelegram,
  notifyParticipant,
} from './messengers.ts';
import { matchGiftOffersForRecipient } from './gifts.ts';

export interface SpliceResult {
  excludedCount: number;
  transferredCount: number;
  reassignedCount: number;
  excludedNicks: string[];
  transfers: Array<{ fromSantaNick: string; skippedNick: string; toRecipientNick: string; hadGift: boolean }>;
}

function hasActiveGiftPayload(row: ParticipantRow): boolean {
  return (
    row.gift_status !== 'pending' &&
    row.gift_status !== 'picked_up' &&
    !(row.gift_status === 'issue' && !row.order_marketplace)
  );
}

function needsGift(
  row: ParticipantRow,
  excludingSet: Set<string>,
  santaByRecipientId: Map<string, string>,
): boolean {
  if (row.is_excluded || excludingSet.has(row.id) || row.is_reserve_santa || row.covered_by_reserve_id) {
    return false;
  }
  if (row.gift_status === 'pending' || (row.gift_status === 'issue' && !row.order_marketplace)) {
    return true;
  }
  const currentSantaId = santaByRecipientId.get(row.id);
  return Boolean(currentSantaId && excludingSet.has(currentSantaId) && row.gift_status !== 'picked_up');
}

export async function excludeAndSpliceBatch(
  rawTargetIds: string[],
  mode: 'manual' | 'auto',
): Promise<SpliceResult> {
  const allRows = await getAllParticipantRows();
  const byId = new Map(allRows.map((r) => [r.id, r]));

  const targetSet = new Set(
    rawTargetIds.filter((id) => {
      const r = byId.get(id);
      return Boolean(r && !r.is_excluded && !r.is_reserve_santa);
    }),
  );

  if (targetSet.size === 0) {
    return {
      excludedCount: 0,
      transferredCount: 0,
      reassignedCount: 0,
      excludedNicks: [],
      transfers: [],
    };
  }

  const santaByRecipientId = new Map<string, string>();
  for (const r of allRows) {
    if (r.assigned_recipient_id && !r.is_excluded && !r.is_reserve_santa) {
      santaByRecipientId.set(r.assigned_recipient_id, r.id);
    }
  }

  const claimedRecipientIds = new Set<string>();
  const giftTransferredTo = new Map<string, string>();
  const handledChainHeads = new Set<string>();
  const pendingNotifications: Array<() => Promise<unknown>> = [];
  const transfers: SpliceResult['transfers'] = [];
  const survivingWaveIds = new Set<string>();
  let transferredCount = 0;
  let reassignedCount = 0;

  const parseWaveIndex = (waveId: string | null): number => {
    if (!waveId) return Number.MAX_SAFE_INTEGER;
    const match = /-(\d+)$/.exec(waveId);
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  };

  type PathSegment = {
    nodes: ParticipantRow[];
    start: ParticipantRow;
    end: ParticipantRow;
    head: ParticipantRow;
    waveId: string | null;
    len: number;
  };

  const groupSmallSegments = (smallSegments: PathSegment[]): PathSegment[][] => {
    const twos = smallSegments.filter((s) => s.len === 2);
    const ones = smallSegments.filter((s) => s.len === 1);
    const groups: PathSegment[][] = [];
    while (twos.length > 0 || ones.length > 0) {
      const total = twos.length * 2 + ones.length;
      if (total <= 5) {
        groups.push([...twos, ...ones]);
        break;
      }
      if (total === 6 && twos.length === 3 && ones.length === 0) {
        groups.push([twos.shift()!, twos.shift()!, twos.shift()!]);
        break;
      }
      if (twos.length >= 1 && ones.length >= 1) {
        groups.push([twos.shift()!, ones.shift()!]);
      } else if (twos.length >= 2) {
        groups.push([twos.shift()!, twos.shift()!]);
      } else {
        groups.push([ones.shift()!, ones.shift()!, ones.shift()!]);
      }
    }
    return groups;
  };

  for (const isTestGroup of [false, true]) {
    for (const district of DISTRICT_IDS) {
      const districtRows = allRows.filter(
        (r) =>
          Boolean(r.is_test) === isTestGroup &&
          normalizeDistrictId(r.district, Number(r.building)) === district,
      );
      const districtTargetIds = new Set(
        [...targetSet].filter((id) => {
          const row = byId.get(id);
          return (
            row &&
            Boolean(row.is_test) === isTestGroup &&
            normalizeDistrictId(row.district, Number(row.building)) === district
          );
        }),
      );
      if (districtTargetIds.size === 0) continue;

      const survivingRows = districtRows.filter(
        (r) => !r.is_excluded && !r.is_reserve_santa && !districtTargetIds.has(r.id),
      );
      const survivingById = new Map(survivingRows.map((r) => [r.id, r]));

      // Build surviving directed graph (each node has out-degree <= 1 and in-degree <= 1)
      const nextSurvivingId = new Map<string, string>();
      const prevSurvivingId = new Map<string, string>();
      for (const u of survivingRows) {
        if (u.assigned_recipient_id && survivingById.has(u.assigned_recipient_id)) {
          nextSurvivingId.set(u.id, u.assigned_recipient_id);
          if (!prevSurvivingId.has(u.assigned_recipient_id)) {
            prevSurvivingId.set(u.assigned_recipient_id, u.id);
          }
        }
      }

      const segments: PathSegment[] = [];
      const extraOpenSantas: Array<{ santaA: ParticipantRow; head: ParticipantRow }> = [];
      const visitedInChains = new Set<string>();

      for (const s of survivingRows) {
        if (prevSurvivingId.has(s.id) || visitedInChains.has(s.id)) continue;
        const nodes: ParticipantRow[] = [];
        let curr: ParticipantRow | undefined = s;
        while (curr && !visitedInChains.has(curr.id)) {
          visitedInChains.add(curr.id);
          nodes.push(curr);
          const nxtId = nextSurvivingId.get(curr.id);
          curr = nxtId ? survivingById.get(nxtId) : undefined;
        }
        if (nodes.length === 0) continue;

        const start = nodes[0];
        const end = nodes[nodes.length - 1];
        const headId = end.assigned_recipient_id;
        const head = headId && districtTargetIds.has(headId) ? byId.get(headId) : undefined;
        if (!head) continue;

        // Mark all excluded nodes along head -> ... as handled so reserve-Santa sweep skips them
        const chainVisited = new Set<string>([end.id]);
        let excl: ParticipantRow | undefined = head;
        while (excl && districtTargetIds.has(excl.id) && !chainVisited.has(excl.id)) {
          chainVisited.add(excl.id);
          handledChainHeads.add(excl.id);
          const nextRow: ParticipantRow | undefined = excl.assigned_recipient_id
            ? byId.get(excl.assigned_recipient_id)
            : undefined;
          excl =
            nextRow &&
            Boolean(nextRow.is_test) === isTestGroup &&
            normalizeDistrictId(nextRow.district, Number(nextRow.building)) === district
              ? nextRow
              : undefined;
        }

        if (needsGift(start, districtTargetIds, santaByRecipientId)) {
          segments.push({
            nodes,
            start,
            end,
            head,
            waveId: nodes.find((n) => n.wave_group_id)?.wave_group_id ?? null,
            len: nodes.length,
          });
        } else {
          extraOpenSantas.push({ santaA: end, head });
        }
      }

      // Catch any outer Santa missed by chain starts (defensive)
      for (const r of survivingRows) {
        if (
          !visitedInChains.has(r.id) &&
          r.assigned_recipient_id &&
          districtTargetIds.has(r.assigned_recipient_id)
        ) {
          const head = byId.get(r.assigned_recipient_id);
          if (head) {
            handledChainHeads.add(head.id);
            extraOpenSantas.push({ santaA: r, head });
          }
        }
      }

      segments.sort((a, b) => parseWaveIndex(a.waveId) - parseWaveIndex(b.waveId));

      const largeSegments = segments.filter((s) => s.len >= 3);
      const smallSegments = segments.filter((s) => s.len < 3);

      // If undersized remnants sum to 1 or 2 (no other small remnant to merge with), absorb into a modified 3-person wave if present
      const smallTotal = smallSegments.reduce((acc, s) => acc + s.len, 0);
      if ((smallTotal === 1 || smallTotal === 2) && largeSegments.length > 0) {
        let absorbIdx = largeSegments.findIndex(
          (s) =>
            s.len === 3 &&
            !s.nodes.some((m) => Boolean(m.wave_vote_started_at) || Boolean(m.wave_agreed_date) || Boolean(m.wave_unlocked_at)),
        );
        if (absorbIdx < 0) {
          absorbIdx = largeSegments.findIndex((s) => s.len === 3);
        }
        if (absorbIdx >= 0) {
          smallSegments.unshift(largeSegments.splice(absorbIdx, 1)[0]);
        }
      }

      const cycleGroups: PathSegment[][] = [
        ...largeSegments.map((s) => [s]),
        ...groupSmallSegments(smallSegments),
      ];

      const plannedPairs: Array<{
        santaA: ParticipantRow;
        head: ParticipantRow;
        recipientB: ParticipantRow | undefined;
      }> = [];

      for (const group of cycleGroups) {
        // Rare case: single 1-person survivor left alone (only 1 wave lost 2 people and no other wave changed)
        if (group.length === 1 && group[0].len === 1) {
          const solo = group[0];
          // Try splicing solo into an unstarted untouched wave (3-4 members) if solo already ordered a gift
          let splicedIntoUntouched = false;
          if (hasActiveGiftPayload(solo.head)) {
            const candidateAnchor = survivingRows.find((m) => {
              if (!m.wave_group_id || !nextSurvivingId.has(m.id)) return false;
              if (m.wave_vote_started_at || m.wave_agreed_date || m.wave_unlocked_at) return false;
              const waveSize = survivingRows.filter((w) => w.wave_group_id === m.wave_group_id).length;
              if (waveSize < 3 || waveSize >= 5) return false;
              const t = survivingById.get(nextSurvivingId.get(m.id)!);
              return Boolean(
                t &&
                  t.id !== solo.start.id &&
                  !claimedRecipientIds.has(t.id) &&
                  (t.gift_status === 'ordered' || t.gift_status === 'arrived_pvz'),
              );
            });
            if (candidateAnchor) {
              const targetT = survivingById.get(nextSurvivingId.get(candidateAnchor.id)!)!;
              claimedRecipientIds.add(solo.start.id);
              claimedRecipientIds.add(targetT.id);
              plannedPairs.push({ santaA: candidateAnchor, head: targetT, recipientB: solo.start });
              plannedPairs.push({ santaA: solo.end, head: solo.head, recipientB: targetT });
              if (candidateAnchor.wave_group_id) {
                await setParticipantWaveGroupId(solo.start.id, candidateAnchor.wave_group_id);
                solo.start.wave_group_id = candidateAnchor.wave_group_id;
                survivingWaveIds.add(candidateAnchor.wave_group_id);
              }
              splicedIntoUntouched = true;
            }
          }
          if (!splicedIntoUntouched) {
            extraOpenSantas.push({ santaA: solo.end, head: solo.head });
          }
          continue;
        }

        // Connect segments inside `group` in a closed cycle: P_0.end -> P_1.start -> ... -> P_0.start
        const targetWaveId = group.find((seg) => seg.waveId)?.waveId ?? null;
        for (let i = 0; i < group.length; i += 1) {
          const currSeg = group[i];
          const nextSeg = group[(i + 1) % group.length];
          claimedRecipientIds.add(nextSeg.start.id);
          plannedPairs.push({
            santaA: currSeg.end,
            head: currSeg.head,
            recipientB: nextSeg.start,
          });
        }

        if (targetWaveId) {
          survivingWaveIds.add(targetWaveId);
          for (const seg of group) {
            for (const m of seg.nodes) {
              if (m.wave_group_id !== targetWaveId) {
                await setParticipantWaveGroupId(m.id, targetWaveId);
                m.wave_group_id = targetWaveId;
              }
            }
          }
        }
      }

      // Handle any extra outer Santas (reserve overlaps or broken links)
      for (const { santaA, head } of extraOpenSantas) {
        const recipientB =
          (santaA.wave_group_id
            ? districtRows.find(
                (r) =>
                  r.id !== santaA.id &&
                  r.wave_group_id === santaA.wave_group_id &&
                  needsGift(r, districtTargetIds, santaByRecipientId) &&
                  !claimedRecipientIds.has(r.id),
              )
            : undefined) ??
          districtRows.find(
            (r) =>
              r.id !== santaA.id &&
              needsGift(r, districtTargetIds, santaByRecipientId) &&
              !claimedRecipientIds.has(r.id),
          );
        if (recipientB) {
          claimedRecipientIds.add(recipientB.id);
        }
        plannedPairs.push({ santaA, head, recipientB });
      }

      // Resolve any tail self-loop (where the only remaining recipient needing a gift is santaA itself) by swapping with another pair
      for (const bad of plannedPairs) {
        if (bad.recipientB) continue;
        if (!needsGift(bad.santaA, districtTargetIds, santaByRecipientId) || claimedRecipientIds.has(bad.santaA.id)) {
          continue;
        }
        const donor = plannedPairs.find(
          (other) =>
            other !== bad &&
            other.recipientB &&
            other.recipientB.id !== bad.santaA.id &&
            other.santaA.id !== bad.santaA.id,
        );
        if (donor && donor.recipientB) {
          bad.recipientB = donor.recipientB;
          donor.recipientB = bad.santaA;
          claimedRecipientIds.add(bad.santaA.id);
        }
      }

      for (const { santaA, head, recipientB } of plannedPairs) {
        const activeGiftOnHead = hasActiveGiftPayload(head);

        if (recipientB) {
          await reassignSantaRecipient(santaA.id, recipientB.id);
      reassignedCount += 1;

      const bHouse = getHouseName(Number(recipientB.building));

      if (activeGiftOnHead) {
        const nextStatus =
          head.gift_status === 'pickup_day_chosen' || head.gift_status === 'code_sent'
            ? 'arrived_pvz'
            : head.gift_status;

        await applyTransferredGiftState({
          recipientId: recipientB.id,
          giftStatus: nextStatus,
          orderMarketplace: head.order_marketplace,
          orderPvzAddress: head.order_pvz_address,
          coveredByReserveId: null,
        });

        giftTransferredTo.set(head.id, recipientB.nick);
        transferredCount += 1;
        transfers.push({
          fromSantaNick: santaA.nick,
          skippedNick: head.nick,
          toRecipientNick: recipientB.nick,
          hadGift: true,
        });

        const mpLabel = formatMarketplaceLabel(head.order_marketplace);
        const pvz = head.order_pvz_address || 'ПВЗ по заказу';
        const statusLabel = formatGiftStatusRussian(nextStatus);

        const headExcluded = targetSet.has(head.id);

        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: santaA.id,
            title: `🔄 Подарок перенесён соседу ${recipientB!.nick}`,
            body:
              (headExcluded
                ? `Ваш прежний получатель ${head.nick} исключён из-за отсутствия заказа.\n\n`
                : `Чтобы не оставлять участника без пары после исключения должников в соседней волне, система обновила состав вашей волны.\n\n`) +
              `✅ Оформленный заказ (${mpLabel} · ${pvz}) НЕ пропал — система перенесла его соседу:\n` +
              `• Получатель: ${recipientB!.nick} (${bHouse}, подъезд ${recipientB!.entrance})\n\n` +
              `Перезаказывать ничего не нужно — статус и код выдачи пойдут для ${recipientB!.nick}.`,
            buttons:
              nextStatus === 'ordered'
                ? [
                    [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
                    [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
                  ]
                : [[{ text: '🎁 Кому я дарю', action: 'santa_target' }]],
          }),
        );

        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: recipientB!.id,
            title: headExcluded
              ? '🎁 Вам автоматически перенесён подарок!'
              : '🔄 Волны объединены — ваш подарок закреплён за новым Сантой!',
            body:
              (headExcluded
                ? `Ваш прежний Санта не оформил заказ и был исключён — но система сразу перенаправила вам уже заказанный подарок от соседа!\n\n`
                : `После пересборки неполных волн к вашему кругу присоединился новый участник, и ваш подарок теперь закреплён за другим Сантой (уже в пути, перезаказывать ничего не нужно).\n\n`) +
              `• Доставка: ${mpLabel} · ${pvz}\n` +
              `• Статус: ${statusLabel}\n\n` +
              (nextStatus === 'arrived_pvz'
                ? 'Подарок уже в ПВЗ — выберите удобный день получения:'
                : 'Как только заказ прибудет в ПВЗ, вы выберете день и получите код выдачи.'),
            buttons:
              nextStatus === 'arrived_pvz'
                ? [
                    [{ text: '📅 Сегодня', action: 'rec_day:0' }],
                    [{ text: '📅 Завтра', action: 'rec_day:1' }],
                    [{ text: '📅 Послезавтра', action: 'rec_day:2' }],
                  ]
                : [[{ text: '🎀 Мой подарок', action: 'santa_my_gift' }]],
          }),
        );
      } else {
        if (recipientB.gift_status !== 'pending') {
          await resetGiftStateToPending(recipientB.id);
        }
        transfers.push({
          fromSantaNick: santaA.nick,
          skippedNick: head.nick,
          toRecipientNick: recipientB.nick,
          hadGift: false,
        });

        const wbSummary = getDistrictPvzSummary('wb', district);
        const ozonSummary = getDistrictPvzSummary('ozon', district);
        const [activeOffers, currentSettings] = await Promise.all([
          getActiveAffiliateOffers(),
          getSettings(),
        ]);
        const recs = matchGiftOffersForRecipient(
          { id: recipientB.id, nick: recipientB.nick, interests: recipientB.interests, wishes: recipientB.wishes },
          activeOffers,
          { limit: 3, affiliateSettings: currentSettings.affiliate },
        );
        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: santaA.id,
            title: `🔄 Новый получатель: ${recipientB!.nick}`,
            body:
              `━━━━━━━━━━━━━━\n` +
              `⛔ СТОП: ${head.nick} исключён — покупать ему подарок НЕ нужно!\n` +
              `━━━━━━━━━━━━━━\n\n` +
              `✅ Ваш новый получатель (${getDistrictMeta(district).shortName}):\n` +
              `• Сосед: ${recipientB!.nick} (${bHouse}, подъезд ${recipientB!.entrance})\n` +
              `• Интересы: ${recipientB!.interests}\n` +
              `• Пожелания: ${recipientB!.wishes}\n\n` +
              `Закажите подарок (800–1000 ₽) на WB (${wbSummary}) или Ozon (${ozonSummary}) туда, где нет ваших личных заказов, и отметьте кнопкой ниже:` +
              (recs.length > 0 ? `\n\n👇 Подходящие варианты подарка — в подборке ниже:` : ''),
            buttons: [
              [
                { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
                { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
              ],
            ],
            recommendations: recs,
          }),
        );

        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: recipientB!.id,
            title: '🎄 Вам автоматически назначен новый Санта!',
            body:
              'Ваш прежний Санта был исключён за неактивность, и система сразу передала вашу анкету другому соседу из двора.\n\n' +
              'Ожидайте уведомления о заказе!',
          }),
        );
      }
    } else {
      // No uncovered recipient remaining (e.g. tiny 2-person cycle)
      await reassignSantaRecipient(santaA.id, null);
      if (activeGiftOnHead) {
        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: santaA.id,
            title: `⛔ Получатель ${head.nick} исключён`,
            body:
              `Участник ${head.nick} исключён за неактивность, и свободных получателей без подарка в круге не осталось.\n` +
              `Напишите @mondarink, чтобы перенаправить или отменить заказ (${formatMarketplaceLabel(head.order_marketplace)}).`,
          }),
        );
        pendingNotifications.push(() =>
          notifyAdminTelegram(
            `⚠️ ${head.nick} исключён, у его дарителя ${santaA.nick} уже оформлен заказ, но свободного получателя не нашлось — проверьте вручную.`,
          ),
        );
      } else {
        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: santaA.id,
            title: `⛔ Стоп по заказу для ${head.nick}`,
            body:
              `Участник ${head.nick} исключён из игры за отсутствие заказа. Пожалуйста, НЕ оформляйте ему подарок!`,
          }),
        );
      }
    }
  }

      // Handle rare case: excluded node was covered by a Reserve Santa directly (scoped per district)
      for (const xId of districtTargetIds) {
        const x = byId.get(xId)!;
        if (!x.covered_by_reserve_id || handledChainHeads.has(xId) || !hasActiveGiftPayload(x)) continue;
        let curr: ParticipantRow | undefined = x.assigned_recipient_id
          ? byId.get(x.assigned_recipient_id)
          : undefined;
        const seen = new Set<string>([x.id]);
        while (curr && districtTargetIds.has(curr.id) && !seen.has(curr.id)) {
          seen.add(curr.id);
          const nextRow = curr.assigned_recipient_id ? byId.get(curr.assigned_recipient_id) : undefined;
          curr =
            nextRow &&
            Boolean(nextRow.is_test) === isTestGroup &&
            normalizeDistrictId(nextRow.district, Number(nextRow.building)) === district
              ? nextRow
              : undefined;
        }
        const targetB =
          curr &&
          Boolean(curr.is_test) === isTestGroup &&
          normalizeDistrictId(curr.district, Number(curr.building)) === district &&
          needsGift(curr, districtTargetIds, santaByRecipientId) &&
          !claimedRecipientIds.has(curr.id)
            ? curr
            : districtRows.find(
                (r) => needsGift(r, districtTargetIds, santaByRecipientId) && !claimedRecipientIds.has(r.id),
              );

        if (targetB) {
          claimedRecipientIds.add(targetB.id);
          const nextStatus =
            x.gift_status === 'pickup_day_chosen' || x.gift_status === 'code_sent'
              ? 'arrived_pvz'
              : x.gift_status;
          await applyTransferredGiftState({
            recipientId: targetB.id,
            giftStatus: nextStatus,
            orderMarketplace: x.order_marketplace,
            orderPvzAddress: x.order_pvz_address,
            coveredByReserveId: x.covered_by_reserve_id,
          });
          giftTransferredTo.set(x.id, targetB.nick);
          transferredCount += 1;
        }
      }
    }
  }

  // Finally mark all targets excluded, detached, and notify them
  const excludedNicks: string[] = [];
  for (const xId of targetSet) {
    const x = byId.get(xId)!;
    excludedNicks.push(x.nick);
    if (x.assigned_recipient_id && !claimedRecipientIds.has(x.assigned_recipient_id)) {
      const orphan = byId.get(x.assigned_recipient_id);
      if (
        orphan &&
        !orphan.is_excluded &&
        !targetSet.has(orphan.id) &&
        !orphan.covered_by_reserve_id &&
        orphan.gift_status !== 'pending' &&
        orphan.gift_status !== 'picked_up'
      ) {
        await resetGiftStateToPending(orphan.id);
      }
    }
    const movedToNick = giftTransferredTo.get(xId);
    const hadOrderedForTarget = Boolean(
      x.assigned_recipient_id && byId.get(x.assigned_recipient_id)?.order_marketplace,
    );
    const issueNote = movedToNick
      ? `${mode === 'auto' ? 'Авто-исключён' : 'Исключён'}: подарок перенесён → ${movedToNick}`
      : hadOrderedForTarget
        ? `${mode === 'auto' ? 'Авто-исключён' : 'Исключён'} (не передал код выдачи)`
        : `${mode === 'auto' ? 'Авто-исключён' : 'Исключён'} (не заказал подарок)`;

    await applyExcludedRecordState({
      id: xId,
      giftStatus: 'issue',
      issueNote,
      clearIncomingGift: Boolean(movedToNick) || !hasActiveGiftPayload(x),
    });

    pendingNotifications.push(() =>
      notifyParticipant({
        participantId: xId,
        title: '⛔ Участие в «Тайном Санте» аннулировано',
        body:
          `━━━━━━━━━━━━━━\n` +
          (mode === 'auto'
            ? `Истёк срок подтверждения заказа (${AUTO_EXCLUDE_DEADLINE_LABEL}), а кнопка «Я заказал» так и не была нажата.\n`
            : `Организатор исключил вас из игры, так как заказ соседу не был отмечен до ${ORDER_DEADLINE_LABEL}.\n`) +
          `━━━━━━━━━━━━━━\n\n` +
          (movedToNick
            ? 'Подарок, который должен был приехать к вам, автоматически передан другому участнику, получение для вас закрыто.'
            : 'Ваш даритель получил уведомление не заказывать подарок, получение для вас закрыто.') +
          '\n\n💡 Если вы всё-таки успели оформить товар для соседа на WB/Ozon — просто отмените заказ в приложении маркетплейса или не забирайте посылку, деньги вернутся на карту автоматически.\n\nЕсли произошла ошибка — напишите @mondarink.',
      }),
    );
  }

  // Re-evaluate surviving and merged waves after exclusion
  for (const xId of targetSet) {
    const wId = byId.get(xId)?.wave_group_id;
    if (wId) survivingWaveIds.add(wId);
  }
  for (const wId of survivingWaveIds) {
    await evaluateWaveReadiness(wId);
  }

  // Heal unstarted waves: if a solo survivor (wave_group_id = null) was spliced into an unstarted wave (<5 members), adopt them
  const postRows = await getAllParticipantRows();
  const postActive = postRows.filter((r) => !r.is_excluded && !r.is_reserve_santa);
  const postById = new Map(postActive.map((r) => [r.id, r]));
  const waveMembersMap = new Map<string, ParticipantRow[]>();
  for (const r of postActive) {
    if (!r.wave_group_id) continue;
    const list = waveMembersMap.get(r.wave_group_id) ?? [];
    list.push(r);
    waveMembersMap.set(r.wave_group_id, list);
  }
  for (const [wId, members] of waveMembersMap.entries()) {
    if (!survivingWaveIds.has(wId) || members.length === 0 || members.length >= 5) continue;
    const hasStarted = members.some(
      (m) => Boolean(m.wave_vote_started_at) || Boolean(m.wave_agreed_date) || Boolean(m.wave_unlocked_at),
    );
    if (hasStarted) continue;
    for (const m of members) {
      const target = m.assigned_recipient_id ? postById.get(m.assigned_recipient_id) : undefined;
      if (
        target &&
        !target.wave_group_id &&
        !target.wave_unlocked_at &&
        target.gift_status !== 'code_sent' &&
        target.gift_status !== 'picked_up' &&
        members.length < 5
      ) {
        await setParticipantWaveGroupId(target.id, wId);
        target.wave_group_id = wId;
        members.push(target);
      }
    }
  }
  for (const wId of survivingWaveIds) {
    await evaluateWaveReadiness(wId);
  }

  // Execute notifications in parallel batches safely
  for (let i = 0; i < pendingNotifications.length; i += 8) {
    await Promise.allSettled(pendingNotifications.slice(i, i + 8).map((fn) => fn()));
  }

  return {
    excludedCount: targetSet.size,
    transferredCount,
    reassignedCount,
    excludedNicks,
    transfers,
  };
}

export async function excludeAndSpliceParticipant(
  participantId: string,
  excluded: boolean,
): Promise<SpliceResult> {
  if (excluded) {
    return excludeAndSpliceBatch([participantId], 'manual');
  }

  const existing = await getParticipantRowById(participantId);
  if (existing) {
    await setParticipantExcluded(existing.id, false);
    if (existing.gift_status === 'issue' && !existing.order_marketplace) {
      await clearParticipantIssueNote(existing.id);
    }
    await notifyParticipant({
      participantId: existing.id,
      title: 'Участие в «Тайном Санте» восстановлено',
      body: 'Организатор снял ограничение с вашей анкеты. Проверьте статус на santa.cuddle.su или в боте.',
    });
  }
  return {
    excludedCount: 0,
    transferredCount: 0,
    reassignedCount: 0,
    excludedNicks: [],
    transfers: [],
  };
}

let sweepInProgress = false;

export async function runAutoExcludeSweep(options: {
  triggeredBy: 'auto' | 'manual';
  district?: DistrictId;
}): Promise<SpliceResult> {
  if (sweepInProgress) {
    return {
      excludedCount: 0,
      transferredCount: 0,
      reassignedCount: 0,
      excludedNicks: [],
      transfers: [],
    };
  }
  sweepInProgress = true;
  try {
    const settings = await getSettings();
    const targetDistricts = options.district
      ? [options.district].filter((d) => Boolean(settings.districts?.[d]?.pairedAt))
      : DISTRICT_IDS.filter(
          (d) =>
            Boolean(settings.districts?.[d]?.pairedAt) &&
            (options.triggeredBy === 'manual' || !settings.districts?.[d]?.autoExcludedAt),
        );

    if (targetDistricts.length === 0) {
      return {
        excludedCount: 0,
        transferredCount: 0,
        reassignedCount: 0,
        excludedNicks: [],
        transfers: [],
      };
    }

    const rows = await getAllParticipantRows();
    const byId = new Map(rows.map((r) => [r.id, r]));

    const combined: SpliceResult = {
      excludedCount: 0,
      transferredCount: 0,
      reassignedCount: 0,
      excludedNicks: [],
      transfers: [],
    };

    for (const d of targetDistricts) {
      const districtRows = rows.filter(
        (r) => !r.is_test && normalizeDistrictId(r.district, Number(r.building)) === d,
      );
      const slackerIds = districtRows
        .filter((p) => {
          if (p.is_reserve_santa || p.is_excluded || !p.assigned_recipient_id) return false;
          const target = byId.get(p.assigned_recipient_id);
          return Boolean(
            target &&
              normalizeDistrictId(target.district, Number(target.building)) === d &&
              !target.covered_by_reserve_id &&
              (target.gift_status === 'pending' ||
                (target.gift_status === 'issue' && !target.order_marketplace)),
          );
        })
        .map((p) => p.id);

      const res = await excludeAndSpliceBatch(
        slackerIds,
        options.triggeredBy === 'auto' ? 'auto' : 'manual',
      );

      if (!settings.districts[d]) {
        settings.districts[d] = {
          registrationOpen: true,
          pairedAt: null,
          pvzAnnouncedAt: null,
          autoExcludedAt: null,
        };
      }
      settings.districts[d].autoExcludedAt = new Date().toISOString();

      combined.excludedCount += res.excludedCount;
      combined.transferredCount += res.transferredCount;
      combined.reassignedCount += res.reassignedCount;
      combined.excludedNicks.push(...res.excludedNicks);
      combined.transfers.push(...res.transfers);

      const dName = getDistrictMeta(d).shortName;
      if (res.excludedCount > 0) {
        await insertBroadcast({
          id: `br-auto-${d}-${Date.now()}`,
          audience: 'not_ordered',
          templateTitle:
            options.triggeredBy === 'auto'
              ? `Авто-исключение и перенос (${dName})`
              : `Исключение не заказавших (${dName})`,
          message: `Район ${dName}. Исключено: ${res.excludedNicks.join(', ')}. Перенесено заказов: ${res.transferredCount}, переключено дарителей: ${res.reassignedCount}.`,
          recipientCount: res.excludedCount,
          telegramSentCount: res.excludedCount,
          maxSentCount: 0,
          sentAt: new Date().toISOString(),
        });

        await notifyAdminTelegram(
          `🤖 ${options.triggeredBy === 'auto' ? 'Авто-исключение по сроку заказа' : 'Исключение не заказавших'} (${dName}) выполнено!\n` +
            `• Исключено не заказавших: ${res.excludedCount} (${res.excludedNicks.join(', ')})\n` +
            `• Перенесено готовых подарков: ${res.transferredCount}\n` +
            `• Переключено дарителей: ${res.reassignedCount}`,
        );
      } else if (options.triggeredBy === 'auto') {
        await notifyAdminTelegram(
          `🤖 Авто-проверка срока заказов (${dName}) выполнена: все активные Санты уже заказали подарки! 🎄`,
        );
      }
    }

    settings.autoExcludedAt = settings.districts.svetly?.autoExcludedAt ?? new Date().toISOString();
    await saveSettings(settings);

    return combined;
  } finally {
    sweepInProgress = false;
  }
}

let autoLoopStarted = false;

export function startAutoExcludeLoop(): void {
  if (autoLoopStarted) return;
  autoLoopStarted = true;

  const checkDeadline = async () => {
    try {
      const settings = await getSettings();
      if (!settings.autoExcludeEnabled) return;
      const dueDistricts = DISTRICT_IDS.filter(
        (d) => settings.districts?.[d]?.pairedAt && !settings.districts?.[d]?.autoExcludedAt,
      );
      if (dueDistricts.length === 0) return;

      const deadlineMs = Date.parse(settings.autoExcludeDeadlineIso);
      if (!Number.isFinite(deadlineMs)) return;
      if (Date.now() >= deadlineMs) {
        console.log('[AutoExclude] Deadline reached, running automatic splice & gift transfer...');
        await runAutoExcludeSweep({ triggeredBy: 'auto' });
      }
    } catch (err) {
      console.error('[AutoExclude] Loop error:', err);
    }
  };

  setTimeout(() => void checkDeadline(), 20_000);
  setInterval(() => void checkDeadline(), 60_000);
}

export async function insertUnassignedParticipantIntoWave(participantId: string): Promise<{
  ok: boolean;
  error?: string;
  santaNick?: string;
  recipientNick?: string;
  waveGroupId?: string;
}> {
  const target = await getParticipantRowById(participantId);
  if (!target) {
    return { ok: false, error: 'Участник не найден.' };
  }
  if (target.is_reserve_santa) {
    return { ok: false, error: 'Резервных Сант не нужно встраивать в общий круг.' };
  }
  if (target.is_excluded) {
    return { ok: false, error: 'Сначала верните участника из исключённых.' };
  }
  if (target.assigned_recipient_id) {
    return { ok: false, error: 'Этот участник уже распределён.' };
  }

  const district = normalizeDistrictId(target.district, Number(target.building));
  const isTest = Boolean(target.is_test);
  const allRows = await getAllParticipantRows();
  const pool = allRows.filter(
    (r) =>
      !r.is_excluded &&
      !r.is_reserve_santa &&
      Boolean(r.is_test) === isTest &&
      normalizeDistrictId(r.district, Number(r.building)) === district,
  );
  const byId = new Map(pool.map((r) => [r.id, r]));

  const waveSizes = new Map<string, number>();
  for (const r of pool) {
    if (r.wave_group_id) {
      waveSizes.set(r.wave_group_id, (waveSizes.get(r.wave_group_id) ?? 0) + 1);
    }
  }

  const candidates = pool
    .map((santa) => {
      if (santa.id === target.id || !santa.assigned_recipient_id || !santa.wave_group_id) {
        return null;
      }
      const oldRecipient = byId.get(santa.assigned_recipient_id);
      if (!oldRecipient || oldRecipient.id === target.id || oldRecipient.id === santa.id) {
        return null;
      }
      if (oldRecipient.gift_status !== 'pending' || oldRecipient.covered_by_reserve_id) {
        return null;
      }
      return {
        santa,
        oldRecipient,
        waveSize: waveSizes.get(santa.wave_group_id) ?? 99,
      };
    })
    .filter((c): c is NonNullable<typeof c> => Boolean(c));

  if (candidates.length === 0) {
    return {
      ok: false,
      error: `В районе «${getDistrictMeta(district).shortName}» не найдено ни одной пары без оформленного заказа (или круг ещё не запущен).`,
    };
  }

  candidates.sort((a, b) => {
    if (a.waveSize !== b.waveSize) return a.waveSize - b.waveSize;
    const aPend = a.santa.gift_status === 'pending' ? 0 : 1;
    const bPend = b.santa.gift_status === 'pending' ? 0 : 1;
    return aPend - bPend;
  });

  const chosen = candidates[0];
  const { santa, oldRecipient } = chosen;
  const waveGroupId = santa.wave_group_id!;

  await reassignSantaRecipient(santa.id, target.id);
  await reassignSantaRecipient(target.id, oldRecipient.id);
  await setParticipantWaveGroupId(target.id, waveGroupId);
  await resetGiftStateToPending(target.id);

  const settings = await getSettings();
  const activeOffers = await getActiveAffiliateOffers();

  const recsForTarget = matchGiftOffersForRecipient(
    {
      id: oldRecipient.id,
      nick: oldRecipient.nick,
      interests: oldRecipient.interests,
      wishes: oldRecipient.wishes,
    },
    activeOffers,
    { limit: 3, affiliateSettings: settings.affiliate },
  );
  const msgForTarget = formatDrawAssignmentTexts({
    recipientNick: oldRecipient.nick,
    building: Number(oldRecipient.building),
    entrance: Number(oldRecipient.entrance),
    district,
    interests: oldRecipient.interests,
    wishes: oldRecipient.wishes,
    recommendationsCount: recsForTarget.length,
  });
  await notifyParticipant({
    participantId: target.id,
    title: msgForTarget.title,
    body: msgForTarget.body,
    telegramHtml: msgForTarget.telegramHtml,
    buttons: [
      [
        { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
        { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
      ],
      [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
    ],
    recommendations: recsForTarget,
  });

  const recsForSanta = matchGiftOffersForRecipient(
    {
      id: target.id,
      nick: target.nick,
      interests: target.interests,
      wishes: target.wishes,
    },
    activeOffers,
    { limit: 3, affiliateSettings: settings.affiliate },
  );
  const msgForSanta = formatDrawAssignmentTexts({
    recipientNick: target.nick,
    building: Number(target.building),
    entrance: Number(target.entrance),
    district,
    interests: target.interests,
    wishes: target.wishes,
    recommendationsCount: recsForSanta.length,
  });
  const safeOldNick = oldRecipient.nick
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  await notifyParticipant({
    participantId: santa.id,
    title: `🎄 Небольшое изменение: ваш получатель обновился`,
    body:
      `Один из соседей успел зарегистрироваться уже после завершения жеребьёвки, и нам нужно было аккуратно вклинить его в уже сформированный круг, чтобы никто не остался без пары.\n\n` +
      `Так как вы ещё не успели оформить заказ для ${oldRecipient.nick}, система переназначила вас Сантой для этого нового участника (а ${oldRecipient.nick} передан ему — без подарка никто не останется!). Извините за небольшую замену и спасибо за понимание! 🤍\n\n` +
      msgForSanta.body,
    telegramHtml:
      `🎄 <b>Небольшое изменение до вашего заказа</b>\n\n` +
      `Один из соседей зарегистрировался уже после окончания жеребьёвки, и нам пришлось аккуратно вклинить его в круг, чтобы никто не остался в стороне.\n\n` +
      `Так как вы ещё не успели заказать подарок для <b>${safeOldNick}</b>, система переназначила вас Сантой для нового участника (а <b>${safeOldNick}</b> перешёл к нему — без подарка никто не останется). Спасибо большое за понимание! 🤍\n\n` +
      msgForSanta.telegramHtml,
    buttons: [
      [
        { text: '🛒 Заказал на WB', action: 'santa_mp:wb' },
        { text: '🛒 Заказал на Ozon', action: 'santa_mp:ozon' },
      ],
      [{ text: '🎀 Мой подарок', action: 'santa_my_gift' }],
    ],
    recommendations: recsForSanta,
  });

  return {
    ok: true,
    santaNick: santa.nick,
    recipientNick: oldRecipient.nick,
    waveGroupId,
  };
}

