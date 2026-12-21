import type { RunContext } from '../lib/runner.ts';
import { DatasetUnavailableError } from '../sources/dataset.ts';
import type { DatasetUse } from '../sources/dataset.ts';
import { BILLS_DATASET, archiveId, readBillsArchive } from '../sources/govinfo-archives.ts';
import type { BillRequest } from '../sources/govinfo-archives.ts';
import { BillTextUnavailable, loadBillText } from '../sources/govinfo-text.ts';
import type { BillText } from '../sources/govinfo-text.ts';

// Nightly runs can select tens of thousands of versions. Reserve at least 50 minutes
// of the three hours for rolls, the executive stage, the build and publication after text.
// The deadline is measured from the start of ingest. It cannot extend the workflow.
export const TEXT_STOP_MINUTES = 130;
const MIN_ARCHIVE_GROUP = 8;
export const MAX_DIRECT_TEXTS = 160;
type Receive = (request: BillRequest, text: BillText) => Promise<void>;
type Missing = (request: BillRequest, reason: 'deferred' | 'missing') => void;

export function orderedTexts(requests: readonly BillRequest[]): BillRequest[] {
  return [...requests].sort(
    (a, b) =>
      b.congress - a.congress ||
      b.session - a.session ||
      (b.versionDate ?? '').localeCompare(a.versionDate ?? '') ||
      a.versionKey.localeCompare(b.versionKey),
  );
}

/** Keep the newest half and rotate the rest by day. A missing historical
 * document cannot permanently crowd the next one out of the retry budget. */
export function individualBatch(requests: readonly BillRequest[], today: string): BillRequest[] {
  if (requests.length <= MAX_DIRECT_TEXTS) return [...requests];
  const half = MAX_DIRECT_TEXTS / 2;
  const older = requests.slice(half);
  const day = Math.floor(Date.parse(today + 'T00:00:00Z') / 86_400_000);
  const offset = (day * half) % older.length;
  return [
    ...requests.slice(0, half),
    ...older.slice(offset, offset + half),
    ...older.slice(0, Math.max(0, offset + half - older.length)),
  ];
}

/** All keyed versions and selections survive even when the host refuses a request
 * or time runs out. The next ingest reuses completed texts and retries the rest. */
export async function collectBillTexts(
  ctx: RunContext,
  requests: readonly BillRequest[],
  datasets: Record<string, DatasetUse>,
  receive: Receive,
  missing: Missing,
  expired: () => boolean,
): Promise<void> {
  const ordered = orderedTexts(requests);
  const pending = new Map(ordered.map((r) => [r.versionKey, r]));
  const groups = new Map<string, BillRequest[]>();
  for (const request of ordered) {
    const id = archiveId(request);
    const group = groups.get(id) ?? [];
    group.push(request);
    groups.set(id, group);
  }
  const accepted: Receive = async (request, text) => {
    await receive(request, text);
    pending.delete(request.versionKey);
  };
  let archives = 0,
    archived = 0,
    direct = 0,
    unavailable = 0,
    held = false;
  for (const [id, group] of groups) {
    if (expired()) break;
    if (group.length < MIN_ARCHIVE_GROUP) continue;
    let result;
    try {
      result = await readBillsArchive(ctx, group, accepted, expired);
    } catch (error) {
      if (
        !(error instanceof DatasetUnavailableError) ||
        error.dataset !== BILLS_DATASET ||
        ['not_stored', 'part_missing', 'not_modified_without_file'].includes(error.reason)
      )
        throw error;
      held = true;
      ctx.log.warn('records.text_archive_unavailable', { id, reason: error.reason });
      break;
    }
    if (result === null) continue;
    archives++;
    archived += result.matched;
    datasets[`${BILLS_DATASET}:${id}`] = result.edition;
    ctx.log.info('records.text_archive', {
      id,
      selected: group.length,
      matched: result.matched,
      remaining: pending.size,
    });
  }
  for (const request of individualBatch([...pending.values()], ctx.today)) {
    if (held || expired()) break;
    direct++;
    let text;
    try {
      text = await loadBillText(ctx, request);
    } catch (error) {
      if (!(error instanceof BillTextUnavailable)) throw error;
      unavailable++;
      missing(request, 'missing');
      pending.delete(request.versionKey);
      if (error.status !== 404 && error.status !== 200) held = true;
      continue;
    }
    await accepted(request, text);
  }
  for (const request of pending.values()) missing(request, 'deferred');
  ctx.log.info('records.text_progress', {
    selected: requests.length,
    archives,
    archived,
    direct,
    unavailable,
    deferred: pending.size,
    held,
  });
}
