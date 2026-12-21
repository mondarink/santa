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
  scoreBuildingsProximity,
  scorePvzProximityToBuilding,
} from '../src/lib/houses.ts';
import {
  buildWavePartitions,
  evaluateWaveReadiness,
  formatDrawAssignmentTexts,
  formatGiftStatusRussian,
  formatMarketplaceLabel,
  notifyAdminTelegram,
  notifyParticipant,
} from './messengers.ts';
import {
  evaluateTransferProfileCompatibility,
  extractForbiddenTerms,
  matchGiftOffersForRecipient,
} from './gifts.ts';

export interface SpliceResult {
  excludedCount: number;
  transferredCount: number;
  reassignedCount: number;
  excludedNicks: string[];
  transfers: Array<{ fromSantaNick: string; skippedNick: string; toRecipientNick: string; hadGift: boolean }>;
  waveChangesSummary?: string[];
  finalWavesSummary?: string[];
  allergenAlertsSummary?: string[];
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
  options?: { suppressAdminReport?: boolean; reason?: 'default' | 'bot_blocked_storage' },
): Promise<SpliceResult> {
  const isBlockedStorageReason = options?.reason === 'bot_blocked_storage';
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
  const waveChangesSummary: string[] = [];
  const allergenAlertsSummary: string[] = [];
  const finalWavesSummary: string[] = [];
  let transferredCount = 0;
  let reassignedCount = 0;

  const parseWaveIndex = (waveId: string | null): number => {
    if (!waveId) return Number.MAX_SAFE_INTEGER;
    const match = /-(\d+)$/.exec(waveId);
    return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
  };
  const formatWaveShort = (waveId: string): string => {
    const n = parseWaveIndex(waveId);
    return Number.isFinite(n) && n < Number.MAX_SAFE_INTEGER ? `Волна #${n}` : waveId;
  };

  type PathSegment = {
    nodes: ParticipantRow[];
    start: ParticipantRow;
    end: ParticipantRow;
    head: ParticipantRow;
    waveId: string | null;
    len: number;
  };

  const scoreTransferCandidate = (
    head: ParticipantRow,
    recipientB: ParticipantRow,
  ): number => {
    if (!hasActiveGiftPayload(head)) {
      return 100;
    }
    const compat = evaluateTransferProfileCompatibility(
      { interests: head.interests, wishes: head.wishes },
      { interests: recipientB.interests, wishes: recipientB.wishes },
    );
    const pvzScore = scorePvzProximityToBuilding(head.order_pvz_address, Number(recipientB.building));
    return compat.score + pvzScore;
  };

  const scoreSegmentEdge = (currSeg: PathSegment, nextSeg: PathSegment): number =>
    scoreTransferCandidate(currSeg.head, nextSeg.start);

  const bestCyclePermutation = (
    group: PathSegment[],
    edgeMatrix: number[][],
    indexMap: Map<PathSegment, number>,
  ): { order: PathSegment[]; score: number } => {
    if (group.length <= 1) {
      const idx = indexMap.get(group[0])!;
      return { order: group, score: edgeMatrix[idx][idx] };
    }
    if (group.length === 2) {
      const i0 = indexMap.get(group[0])!;
      const i1 = indexMap.get(group[1])!;
      return { order: group, score: edgeMatrix[i0][i1] + edgeMatrix[i1][i0] };
    }
    // Fix group[0] at position 0 and permute remaining (for group.length <= 6, max 5! = 120)
    const first = group[0];
    const rest = group.slice(1);
    let bestScore = -Infinity;
    let bestOrder = group;

    const permute = (current: PathSegment[], remaining: PathSegment[]) => {
      if (remaining.length === 0) {
        let total = 0;
        for (let k = 0; k < current.length; k += 1) {
          const a = indexMap.get(current[k])!;
          const b = indexMap.get(current[(k + 1) % current.length])!;
          total += edgeMatrix[a][b];
        }
        if (total > bestScore) {
          bestScore = total;
          bestOrder = [...current];
        }
        return;
      }
      for (let i = 0; i < remaining.length; i += 1) {
        current.push(remaining[i]);
        const nextRem = remaining.slice(0, i).concat(remaining.slice(i + 1));
        permute(current, nextRem);
        current.pop();
      }
    };

    permute([first], rest);
    return { order: bestOrder, score: bestScore };
  };

  const groupSmallSegmentsGreedy = (smallSegments: PathSegment[]): PathSegment[][] => {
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

  const optimizeSmallSegmentsGrouping = (smallSegments: PathSegment[]): PathSegment[][] => {
    if (smallSegments.length === 0) return [];
    const totalLen = smallSegments.reduce((acc, s) => acc + s.len, 0);
    const indexMap = new Map(smallSegments.map((s, idx) => [s, idx]));
    const edgeMatrix = smallSegments.map((a) =>
      smallSegments.map((b) => scoreSegmentEdge(a, b)),
    );

    if (totalLen <= 5) {
      return [bestCyclePermutation(smallSegments, edgeMatrix, indexMap).order];
    }

    // Exact partition + cycle orientation search for up to 7 small segments (guarantees zero 2-person waves & optimal allergen+PVZ score)
    if (smallSegments.length <= 7) {
      let bestTotalScore = -Infinity;
      let bestPartition: PathSegment[][] | null = null;

      const search = (remainingIndices: number[], remTotalLen: number, accGroups: PathSegment[][], accScore: number) => {
        if (remainingIndices.length === 0) {
          if (accScore > bestTotalScore) {
            bestTotalScore = accScore;
            bestPartition = accGroups;
          }
          return;
        }

        const anchorIdx = remainingIndices[0];
        const pool = remainingIndices.slice(1);
        const anchorSeg = smallSegments[anchorIdx];

        const pickGroup = (startPos: number, chosen: PathSegment[], chosenSum: number) => {
          const leftTotal = remTotalLen - chosenSum;
          if (chosenSum >= 3 && (leftTotal === 0 || leftTotal >= 3)) {
            const { order, score } = bestCyclePermutation(chosen, edgeMatrix, indexMap);
            const chosenSet = new Set(chosen.map((c) => indexMap.get(c)!));
            const nextRem = remainingIndices.filter((idx) => !chosenSet.has(idx));
            search(nextRem, leftTotal, [...accGroups, order], accScore + score);
          }
          if (chosenSum >= 5 && !(remTotalLen === 6 && chosenSum === 6)) {
            return;
          }
          for (let pos = startPos; pos < pool.length; pos += 1) {
            const cand = smallSegments[pool[pos]];
            const nextSum = chosenSum + cand.len;
            if (nextSum <= 6) {
              chosen.push(cand);
              pickGroup(pos + 1, chosen, nextSum);
              chosen.pop();
            }
          }
        };

        pickGroup(0, [anchorSeg], anchorSeg.len);
      };

      search(
        smallSegments.map((_, i) => i),
        totalLen,
        [],
        0,
      );

      if (bestPartition) {
        return bestPartition;
      }
    }

    // Fallback for >7 segments: greedy partition + cycle permutation per group
    return groupSmallSegmentsGreedy(smallSegments).map(
      (grp) => bestCyclePermutation(grp, edgeMatrix, indexMap).order,
    );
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

      const rawLargeSegments = segments.filter((s) => s.len >= 3);
      const smallSegments = segments.filter((s) => s.len < 3);

      // If closing a >=3 wave onto itself causes a hard allergen/dislike conflict and another segment is available, allow cross-swapping
      const largeSegments: PathSegment[] = [];
      for (const seg of rawLargeSegments) {
        const selfReport = hasActiveGiftPayload(seg.head)
          ? evaluateTransferProfileCompatibility(
              { interests: seg.head.interests, wishes: seg.head.wishes },
              { interests: seg.start.interests, wishes: seg.start.wishes },
            )
          : null;
        if (selfReport?.hardAllergenOrDislikeConflict && segments.length >= 2) {
          smallSegments.push(seg);
        } else {
          largeSegments.push(seg);
        }
      }

      // If undersized remnants sum to 1 or 2 (no other small remnant to merge with), absorb into the best-matching modified 3-person wave if present
      const smallTotal = smallSegments.reduce((acc, s) => acc + s.len, 0);
      if ((smallTotal === 1 || smallTotal === 2) && largeSegments.length > 0) {
        let bestAbsorbIdx = -1;
        let bestAbsorbScore = -Infinity;
        for (let idx = 0; idx < largeSegments.length; idx += 1) {
          const candidate = largeSegments[idx];
          if (candidate.len !== 3) continue;
          const started = candidate.nodes.some(
            (m) =>
              Boolean(m.wave_vote_started_at) ||
              Boolean(m.wave_agreed_date) ||
              Boolean(m.wave_unlocked_at),
          );
          const candidateGroup = [candidate, ...smallSegments];
          const localMap = new Map(candidateGroup.map((s, i) => [s, i]));
          const localMatrix = candidateGroup.map((a) =>
            candidateGroup.map((b) => scoreSegmentEdge(a, b)),
          );
          const { score } = bestCyclePermutation(candidateGroup, localMatrix, localMap);
          const adjusted = score - (started ? 2000 : 0);
          if (adjusted > bestAbsorbScore) {
            bestAbsorbScore = adjusted;
            bestAbsorbIdx = idx;
          }
        }
        if (bestAbsorbIdx >= 0) {
          smallSegments.unshift(largeSegments.splice(bestAbsorbIdx, 1)[0]);
        }
      }

      const cycleGroups: PathSegment[][] = [
        ...largeSegments.map((s) => [s]),
        ...optimizeSmallSegmentsGrouping(smallSegments),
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
          // Try splicing solo into the safest & closest unstarted untouched wave (3-4 members) if solo already ordered a gift
          let splicedIntoUntouched = false;
          if (hasActiveGiftPayload(solo.head)) {
            let bestAnchor: ParticipantRow | undefined;
            let bestAnchorScore = -Infinity;
            for (const m of survivingRows) {
              if (!m.wave_group_id || !nextSurvivingId.has(m.id)) continue;
              if (m.wave_vote_started_at || m.wave_agreed_date || m.wave_unlocked_at) continue;
              const waveSize = survivingRows.filter((w) => w.wave_group_id === m.wave_group_id).length;
              if (waveSize < 3 || waveSize >= 5) continue;
              const t = survivingById.get(nextSurvivingId.get(m.id)!);
              if (
                !t ||
                t.id === solo.start.id ||
                claimedRecipientIds.has(t.id) ||
                (t.gift_status !== 'ordered' && t.gift_status !== 'arrived_pvz')
              ) {
                continue;
              }
              const s1 = scoreTransferCandidate(t, solo.start);
              const s2 = scoreTransferCandidate(solo.head, t);
              if (s1 + s2 > bestAnchorScore) {
                bestAnchorScore = s1 + s2;
                bestAnchor = m;
              }
            }
            if (bestAnchor) {
              const targetT = survivingById.get(nextSurvivingId.get(bestAnchor.id)!)!;
              claimedRecipientIds.add(solo.start.id);
              claimedRecipientIds.add(targetT.id);
              plannedPairs.push({ santaA: bestAnchor, head: targetT, recipientB: solo.start });
              plannedPairs.push({ santaA: solo.end, head: solo.head, recipientB: targetT });
              if (bestAnchor.wave_group_id) {
                await setParticipantWaveGroupId(solo.start.id, bestAnchor.wave_group_id);
                solo.start.wave_group_id = bestAnchor.wave_group_id;
                survivingWaveIds.add(bestAnchor.wave_group_id);
                waveChangesSummary.push(
                  `${formatWaveShort(bestAnchor.wave_group_id)} приняла участника ${solo.start.nick} (без пары после расформирования)`,
                );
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
          const sourceWaveIds = Array.from(
            new Set(group.map((seg) => seg.waveId).filter((id): id is string => Boolean(id))),
          );
          const totalGroupMembers = group.reduce((acc, seg) => acc + seg.len, 0);
          const targetLabel = formatWaveShort(targetWaveId);
          if (sourceWaveIds.length > 1) {
            const mergedLabels = sourceWaveIds.map((wId) => formatWaveShort(wId)).join(' + ');
            waveChangesSummary.push(`${mergedLabels} → объединены в ${targetLabel} (${totalGroupMembers} чел.)`);
          } else {
            waveChangesSummary.push(`${targetLabel} пересобрана (${totalGroupMembers} чел.)`);
          }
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

      // Handle any extra outer Santas (reserve overlaps or broken links), scored by allergens + interests + closest PVZ
      for (const { santaA, head } of extraOpenSantas) {
        const candidates = districtRows.filter(
          (r) =>
            r.id !== santaA.id &&
            needsGift(r, districtTargetIds, santaByRecipientId) &&
            !claimedRecipientIds.has(r.id),
        );
        candidates.sort((a, b) => {
          const aScore =
            scoreTransferCandidate(head, a) +
            (santaA.wave_group_id && a.wave_group_id === santaA.wave_group_id ? 100 : 0);
          const bScore =
            scoreTransferCandidate(head, b) +
            (santaA.wave_group_id && b.wave_group_id === santaA.wave_group_id ? 100 : 0);
          return bScore - aScore;
        });
        const recipientB = candidates[0];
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
          pvzArrivedAt: head.pvz_arrived_at,
          pvzStorageDeadlineDate: head.pvz_storage_deadline_date,
          pvzStorageDeadlineSource: head.pvz_storage_deadline_source,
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
        const transferCompat = evaluateTransferProfileCompatibility(
          { interests: head.interests, wishes: head.wishes },
          { interests: recipientB.interests, wishes: recipientB.wishes },
        );
        const recipientForbidden = extractForbiddenTerms(recipientB.interests, recipientB.wishes);

        const deadlineSuffix = head.pvz_storage_deadline_date
          ? ` (хранение до ${head.pvz_storage_deadline_date.slice(8, 10)}.${head.pvz_storage_deadline_date.slice(5, 7)})`
          : '';

        pendingNotifications.push(() =>
          notifyParticipant({
            participantId: santaA.id,
            title: isBlockedStorageReason
              ? `🔄 Заказ перенесён другому соседу — ${recipientB!.nick}`
              : `🔄 Важно по заказу: новый получатель — ${recipientB!.nick}`,
            body:
              `Спасибо, что вовремя подготовили и заказали подарок — мы очень ценим вашу заботу!\n\n` +
              (headExcluded
                ? isBlockedStorageReason
                  ? `С вашим прежним получателем не удалось связаться (бот заблокирован, дата прибытия заказа не подтверждена), а до конца хранения в ПВЗ осталось мало времени. Чтобы ваш заказ не уехал обратно, мы автоматически передали его другому соседу из двора.\n\n`
                  : `По правилам игры ваш прежний получатель (${head.nick}) не оформил подарок для своего соседа до срока и выбыл. Чтобы ваш заказ не пропал, а добросовестный участник, которого подвёл другой Санта, не остался без подарка, мы перенесли заказ новому получателю.\n\n`
                : `После исключения неактивных участников в соседней волне один из добросовестных соседей остался без пары, и волны объединили, чтобы никто не остался без подарка. При пересборке круга ваш заказ закрепили за новым получателем.\n\n`) +
              `Проверьте, пожалуйста, подойдёт ли уже заказанный подарок новому получателю:\n` +
              `• Новый получатель: ${recipientB!.nick} (${bHouse}, подъезд ${recipientB!.entrance})\n` +
              `• Интересы: ${recipientB!.interests || '—'}\n` +
              (recipientB!.wishes ? `• Пожелания: ${recipientB!.wishes}\n` : '') +
              `• Заказ (${mpLabel} · ${pvz}${deadlineSuffix}) остаётся без изменений — ничего отменять не нужно!\n\n` +
              `🎄 Ваш собственный подарок от вашего Санты тоже в силе и приедет как положено. Подтвердите кнопкой ниже:`,
            buttons: isBlockedStorageReason
              ? [
                  [{ text: '✅ Подарок подойдёт', action: 'santa_transfer_ok' }],
                  [{ text: '⚠️ Не подойдёт — нужен организатор', action: 'santa_transfer_bad' }],
                  [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
                ]
              : nextStatus === 'ordered'
                ? [
                    [{ text: '📦 Подарок приехал в ПВЗ', action: 'santa_arrived' }],
                    [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
                  ]
                : [
                    [{ text: '✅ Подарок подойдёт', action: 'santa_transfer_ok' }],
                    [{ text: '⚠️ Не подойдёт — нужен организатор', action: 'santa_transfer_bad' }],
                    [{ text: '🎁 Кому я дарю', action: 'santa_target' }],
                  ],
          }),
        );

        if (transferCompat.hardAllergenOrDislikeConflict) {
          allergenAlertsSummary.push(
            `⚠️ ${santaA.nick} (подарок покупался для ${head.nick}) → ${recipientB!.nick} (${bHouse}, ${mpLabel} · ${pvz}): ограничения [${recipientForbidden.rawExclusions.join(', ')}] совпадают с анкетой ${head.nick}`,
          );
        } else if (recipientForbidden.rawExclusions.length > 0) {
          allergenAlertsSummary.push(
            `ℹ️ ${santaA.nick} (покупал для ${head.nick}) → ${recipientB!.nick} (${bHouse}, ${mpLabel} · ${pvz}): у получателя отмечены ограничения [${recipientForbidden.rawExclusions.join(', ')}]`,
          );
        }

        pendingNotifications.push(async () => {
          const freshRecB = await getParticipantRowById(recipientB!.id);
          const inWaveNow = Boolean(freshRecB?.wave_group_id);
          return notifyParticipant({
            participantId: recipientB!.id,
            title: headExcluded
              ? '🎁 Для вас уже готов подарок от нового Санты!'
              : '🔄 Волны объединены — ваш подарок закреплён за новым Сантой!',
            body:
              (headExcluded
                ? isBlockedStorageReason
                  ? `С вашим прежним Сантой не удалось связаться, поэтому, чтобы вы не остались без сюрприза, система сразу закрепила за вами уже подготовленный подарок от другого соседа!\n\n`
                  : `Ваш прежний Санта не оформил заказ и был исключён — но система сразу перенаправила вам уже заказанный подарок от соседа!\n\n`
                : `После пересборки неполных волн к вашему кругу присоединился новый участник, и ваш подарок теперь закреплён за другим Сантой (уже в пути, перезаказывать ничего не нужно).\n\n`) +
              `• Доставка: ${mpLabel} · ${pvz}${deadlineSuffix}\n` +
              `• Статус: ${statusLabel}\n\n` +
              (nextStatus === 'arrived_pvz'
                ? inWaveNow
                  ? 'Подарок уже в ПВЗ — скоро откроем выбор дня выдачи!'
                  : 'Подарок уже в ПВЗ — выберите удобный день получения:'
                : 'Как только заказ прибудет в ПВЗ, вы выберете день и получите код выдачи.'),
            buttons:
              nextStatus === 'arrived_pvz' && !inWaveNow
                ? [
                    [{ text: '📅 Сегодня', action: 'rec_day:0' }],
                    [{ text: '📅 Завтра', action: 'rec_day:1' }],
                    [{ text: '📅 Послезавтра', action: 'rec_day:2' }],
                  ]
                : [[{ text: '🎀 Мой подарок', action: 'santa_my_gift' }]],
          });
        });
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
            pvzArrivedAt: x.pvz_arrived_at,
            pvzStorageDeadlineDate: x.pvz_storage_deadline_date,
            pvzStorageDeadlineSource: x.pvz_storage_deadline_source,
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
    const issueNote = isBlockedStorageReason
      ? `Авто-исключён (бот заблокирован, заказ без даты приезда, осталось ≤3 дн. хранения)${movedToNick ? ` · перенос → ${movedToNick}` : ''}`
      : movedToNick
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
          (isBlockedStorageReason
            ? `Бот оказался заблокирован, а дата прибытия заказа не была подтверждена до критического срока хранения подарков в вашем круге (≤ 3 дн.).\n`
            : mode === 'auto'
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

  // Build readable summary of resulting circles for admin Telegram report
  const finalSortedWaveIds = Array.from(survivingWaveIds).sort(
    (a, b) => parseWaveIndex(a) - parseWaveIndex(b),
  );
  for (const wId of finalSortedWaveIds) {
    const members = waveMembersMap.get(wId) ?? [];
    const waveNum = parseWaveIndex(wId);
    const waveLabel = Number.isFinite(waveNum) && waveNum < Number.MAX_SAFE_INTEGER ? `Волна #${waveNum}` : wId;
    if (members.length === 0) {
      finalWavesSummary.push(`• ${waveLabel}: расформирована`);
      continue;
    }
    const mById = new Map(members.map((m) => [m.id, m]));
    const ordered: ParticipantRow[] = [];
    const seen = new Set<string>();
    let cur: ParticipantRow | undefined = members[0];
    while (cur && !seen.has(cur.id)) {
      ordered.push(cur);
      seen.add(cur.id);
      cur = cur.assigned_recipient_id ? mById.get(cur.assigned_recipient_id) : undefined;
    }
    for (const m of members) {
      if (!seen.has(m.id)) ordered.push(m);
    }
    const chainStr =
      ordered.length >= 2
        ? `${ordered.map((m) => m.nick).join(' → ')} → ${ordered[0].nick}`
        : ordered.map((m) => m.nick).join(', ');
    finalWavesSummary.push(`• ${waveLabel} (${ordered.length} чел.): ${chainStr}`);
  }

  if (mode === 'manual' && !options?.suppressAdminReport) {
    const transferLines = transfers.map(
      (t) =>
        `• ${t.fromSantaNick} → ${t.toRecipientNick} (вместо ${t.skippedNick}${t.hadGift ? ', готовый заказ перенесён' : ', новый получатель до заказа'})`,
    );
    const adminParts = [
      `👤 Исключение и пересборка круга (вручную):`,
      `• Исключено: ${excludedNicks.join(', ')}`,
      ...(waveChangesSummary.length > 0 ? [`\n🔄 Изменения волн:\n${waveChangesSummary.map((l) => `• ${l}`).join('\n')}`] : []),
      ...(finalWavesSummary.length > 0 ? [`\n⭕ Итоговые круги:\n${finalWavesSummary.join('\n')}`] : []),
      ...(transferLines.length > 0 ? [`\n🎁 Переносы:\n${transferLines.join('\n')}`] : []),
      ...(allergenAlertsSummary.length > 0 ? [`\n⚠️ Аллергии/ограничения:\n${allergenAlertsSummary.join('\n')}`] : []),
    ];
    pendingNotifications.push(() => notifyAdminTelegram(adminParts.join('\n')));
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
    waveChangesSummary,
    finalWavesSummary,
    allergenAlertsSummary,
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
        { suppressAdminReport: true },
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
        const waveChangesBlock =
          res.waveChangesSummary && res.waveChangesSummary.length > 0
            ? `\n\n🔄 Волны:\n${res.waveChangesSummary.map((l) => `• ${l}`).join('\n')}`
            : '';
        const finalWavesBlock =
          res.finalWavesSummary && res.finalWavesSummary.length > 0
            ? `\n\n⭕ Итоговые круги:\n${res.finalWavesSummary.join('\n')}`
            : '';
        const transfersBlock =
          res.transfers.length > 0
            ? `\n\n🎁 Переносы:\n${res.transfers
                .map(
                  (t) =>
                    `• ${t.fromSantaNick} → ${t.toRecipientNick} (вместо ${t.skippedNick}${t.hadGift ? ', заказ перенесён' : ''})`,
                )
                .join('\n')}`
            : '';
        const allergensBlock =
          res.allergenAlertsSummary && res.allergenAlertsSummary.length > 0
            ? `\n\n⚠️ Аллергии и ограничения при переносе:\n${res.allergenAlertsSummary.join('\n')}`
            : '';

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
            `• Переключено дарителей: ${res.reassignedCount}` +
            waveChangesBlock +
            finalWavesBlock +
            transfersBlock +
            allergensBlock,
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

export function buildSmartWavePartitions<
  T extends { id: string; building: number; entrance: number; interests: string; wishes: string },
>(participants: T[]): T[][] {
  if (participants.length <= 5) {
    return buildWavePartitions(participants);
  }

  const pairSafetyCache = new Map<string, number>();
  const pairSafety = (a: T, b: T): number => {
    const key = `${a.id}|${b.id}`;
    const cached = pairSafetyCache.get(key);
    if (cached !== undefined) return cached;
    const compat = evaluateTransferProfileCompatibility(
      { interests: a.interests, wishes: a.wishes },
      { interests: b.interests, wishes: b.wishes },
    );
    const val = compat.hardAllergenOrDislikeConflict
      ? -4000
      : Math.round(scoreBuildingsProximity(Number(a.building), Number(b.building)) * 0.25) +
        Math.min(120, Math.max(-200, compat.score));
    pairSafetyCache.set(key, val);
    return val;
  };

  const scoreChunks = (chunks: T[][]): number => {
    let total = 0;
    for (const chunk of chunks) {
      for (let i = 0; i < chunk.length; i += 1) {
        const santa = chunk[i];
        const rec = chunk[(i + 1) % chunk.length];
        if (Number(santa.building) === Number(rec.building) && Number(santa.entrance) === Number(rec.entrance)) {
          total -= 150;
        }
        for (let j = 0; j < chunk.length; j += 1) {
          if (i === j) continue;
          total += pairSafety(chunk[i], chunk[j]);
        }
      }
    }
    return total;
  };

  let bestChunks = buildWavePartitions(participants);
  let bestScore = -Infinity;

  const trials = Math.min(140, Math.max(40, participants.length * 3));
  for (let t = 0; t < trials; t += 1) {
    const copy = [...participants];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    const chunks = buildWavePartitions(copy);
    const score = scoreChunks(chunks);
    if (score > bestScore) {
      bestScore = score;
      bestChunks = chunks;
    }
  }

  return bestChunks;
}

