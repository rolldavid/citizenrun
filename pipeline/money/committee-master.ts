// One federal donor entity covers every loaded cycle. Its designation comes from the
// current committee master or, if absent, the newest available master (12b, entities).
import type { BMoneyReceipt, CmRow } from './types.ts';

export function committeeMaster(
  cm: ReadonlyMap<string, CmRow>,
  currentCycle: number,
): (id: string) => CmRow | null {
  const selected = new Map<string, CmRow>();
  for (const row of cm.values()) {
    const previous = selected.get(row.committeeId);
    if (
      previous === undefined ||
      (previous.cycle !== currentCycle &&
        (row.cycle === currentCycle || row.cycle > previous.cycle))
    ) {
      selected.set(row.committeeId, row);
    }
  }
  return (id) => selected.get(id) ?? null;
}

/**
 * Direct giving requires compatibility with both the transaction cycle and the entity
 * the reader will see. A historical 24K/24Z or reconciled SB23 cannot independently
 * establish a transfer. Only the campaign's linked 18G does that (12b, direct step 5).
 * Apply after netting and independent 18J evidence checks, before people and totals.
 */
export function selectGivingRows(
  raw: readonly BMoneyReceipt[],
  bulk: readonly BMoneyReceipt[],
  cm: ReadonlyMap<string, CmRow>,
  masterOf: (id: string) => CmRow | null,
): { rows: BMoneyReceipt[]; dropped: Record<string, number> } {
  const rows: BMoneyReceipt[] = [];
  const dropped = { direct_jfc_raw: 0, direct_jfc_bulk: 0 };
  for (const [source, receipts] of [
    ['direct_jfc_raw', raw],
    ['direct_jfc_bulk', bulk],
  ] as const) {
    for (const row of receipts) {
      const id = row.committee_id;
      if (
        row.channel === 'direct' &&
        id !== null &&
        (masterOf(id)?.designation === 'J' ||
          cm.get(`${String(row.cycle)}|${id}`)?.designation === 'J')
      ) {
        dropped[source] += 1;
        continue;
      }
      rows.push(row);
    }
  }
  return { rows, dropped };
}
