// One measure's bill-status file from GovInfo (`govinfo-billstatus-bill`; PIPE-records-congress
// step 7): the single-bill file in place of its type's zip, for a measure the same-day run meets
// before the nightly run has read it. A conditional request from the newest stored copy; the file
// is parsed exactly as the zip's entries are (`parseBillStatus`), so a sponsor's name, party and
// state are never copied out.
import { congressMeasureKey } from '@citizenrun/shared/record';
import type { CongressMeasureType } from '@citizenrun/shared/record';
import type { RunContext } from '../lib/runner.ts';
import { DatasetUnavailableError } from './dataset.ts';
import {
  BillStatusShapeError,
  billStatusFileName,
  emptyBillStatusCounts,
  parseBillStatus,
} from './govinfo.ts';
import type { BillStatus, BillStatusCounts } from './govinfo.ts';
import { ensureNewestEdition } from './voteview-edition.ts';

export const SOURCE_ID = 'govinfo-billstatus-bill';

/** H.R. 1 of the 119th, the largest status file seen, is about 2 MB. */
const BILL_MAX_BYTES = 20_000_000;

/** `https://www.govinfo.gov/bulkdata/BILLSTATUS/<congress>/<type>/BILLSTATUS-<congress><type><number>.xml`. */
export function billStatusFileUrl(
  congress: number,
  type: CongressMeasureType,
  number: number,
): string {
  return `https://www.govinfo.gov/bulkdata/BILLSTATUS/${String(congress)}/${type}/${billStatusFileName(congress, type, number)}`;
}

export type BillStatusRead =
  | {
      readonly kind: 'ok';
      readonly status: BillStatus;
      /** The stored copy's edition under `datasets/govinfo-billstatus-bill/`. */
      readonly edition: string;
      /** False when GovInfo answered 304 and the stored copy was read. */
      readonly fresh: boolean;
      readonly counts: BillStatusCounts;
    }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'shape_error'; readonly path: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

/**
 * The measure's status file (class `dataset`), conditional on the newest stored copy, stored at
 * `datasets/govinfo-billstatus-bill/<edition>/BILLSTATUS-<congress><type><number>.xml` and parsed.
 * A 404 is `not_found` (GovInfo has not published the measure yet); a file without a required
 * path, or for another measure, is `shape_error`; any other failure is `unavailable`. Nothing is
 * thrown for an answer, so one measure never stops the run.
 */
export async function readBillStatus(
  ctx: RunContext,
  congress: number,
  type: CongressMeasureType,
  number: number,
): Promise<BillStatusRead> {
  const measureKey = congressMeasureKey(congress, type, number);
  let got;
  try {
    got = await ensureNewestEdition(ctx, {
      dataset: SOURCE_ID,
      file: billStatusFileName(congress, type, number),
      url: billStatusFileUrl(congress, type, number),
      maxBytes: BILL_MAX_BYTES,
    });
  } catch (error) {
    if (error instanceof DatasetUnavailableError) {
      return { kind: 'unavailable', reason: error.message };
    }
    throw error;
  }
  if (got.kind === 'not_found') {
    return { kind: 'not_found' };
  }
  const bytes = await ctx.bucket.getBytes(got.key);
  if (bytes === null) {
    return { kind: 'unavailable', reason: 'not_stored' };
  }
  const counts = emptyBillStatusCounts();
  try {
    const status = parseBillStatus(Buffer.from(bytes).toString('utf8'), measureKey, counts);
    return { kind: 'ok', status, edition: got.edition, fresh: got.fresh, counts };
  } catch (error) {
    if (error instanceof BillStatusShapeError) {
      return { kind: 'shape_error', path: error.path };
    }
    throw error;
  }
}
