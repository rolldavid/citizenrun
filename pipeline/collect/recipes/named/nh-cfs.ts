// New Hampshire's receipts and expenditures by filing year (D-1005 item 1): one export call per
// year and code, each stored as its dataset edition. A year the endpoint answers with a server
// error is a gap for that year, retried on the next weekly run; nothing is estimated for it.
import { UNTRUSTED_FILE_MAX_BYTES } from '../../../lib/fetch/untrusted.ts';
import {
  NH_CFS_CODES,
  NH_CFS_EXPORT_URL,
  NH_CFS_PAGE_URL,
  NH_CFS_STATE,
  nhCfsHoldKey,
  nhCfsRequestBody,
  nhCfsYears,
  storeNhCfsEdition,
} from '../../../sources/nh-cfs.ts';
import type { NhCfsCode } from '../../../sources/nh-cfs.ts';
import type { CollectContext, CollectOutcome, CollectRecipe, CollectedFile } from '../../types.ts';
import { endpointTransport, isTransport, outcomeOf, registerModeOf } from './transport.ts';
import type { EndpointTransport, ModeOf } from './transport.ts';

export const NH_CFS_RECIPE_ID = 'nh-cfs-export';
export const NH_CFS_SOURCE_ID = 'nh-cfs';

/** One year and code: stored, a gap, or the result that stops the run's calls. */
export type NhCfsYearOutcome =
  | { readonly result: 'saved' | 'unchanged'; readonly file: CollectedFile }
  | { readonly result: 'error'; readonly reason: string }
  | { readonly result: 'stop'; readonly outcome: CollectOutcome };

/** Calls the export for one filing year and code and stores the answer as its edition. */
export async function collectNhCfsYear(
  ctx: CollectContext,
  transport: EndpointTransport,
  year: number,
  code: NhCfsCode,
): Promise<NhCfsYearOutcome> {
  const answer = await transport.call({
    url: NH_CFS_EXPORT_URL,
    method: 'POST',
    json: nhCfsRequestBody(year, code),
    maxBytes: UNTRUSTED_FILE_MAX_BYTES,
    state: NH_CFS_STATE,
    holdKey: nhCfsHoldKey(year, code, ctx.run.runId),
  });
  if (answer.kind !== 'read') {
    const outcome = outcomeOf(answer, NH_CFS_EXPORT_URL);
    if (outcome.result === 'challenge' || outcome.result === 'disallowed') {
      return { result: 'stop', outcome };
    }
    const reason = 'reason' in outcome ? outcome.reason : 'error';
    ctx.run.log.warn('nh_cfs.gap', { year, series: code, reason });
    return { result: 'error', reason };
  }
  const stored = await storeNhCfsEdition(ctx.run, {
    year,
    code,
    bytes: answer.bytes,
    finalUrl: answer.finalUrl,
    via: transport.via,
  });
  if (stored.result === 'error') {
    return stored;
  }
  if (transport.via === 'http') {
    // The browser path writes its own manifest row for each page request.
    ctx.manifest.add({
      source_id: NH_CFS_SOURCE_ID,
      url: NH_CFS_EXPORT_URL,
      final_url: answer.finalUrl,
      fetched_at: stored.file.fetchedAt,
      via: 'http',
      user_agent: ctx.fetcher.userAgent,
      status: answer.status,
      sha256: stored.file.sha256,
      bytes: stored.file.bytes,
      content_type: stored.file.contentType,
      key: stored.file.key,
      capture: null,
      run_id: ctx.run.runId,
    });
  }
  return stored;
}

/** Every filing year from 2016 and both codes; a challenge or a refusal stops the run's calls. */
export async function runNhCfs(ctx: CollectContext, modeOf: ModeOf): Promise<CollectOutcome> {
  const transport = await endpointTransport(ctx, {
    endpoint: NH_CFS_EXPORT_URL,
    appPage: NH_CFS_PAGE_URL,
    state: NH_CFS_STATE,
    modeOf,
  });
  if (!isTransport(transport)) {
    return transport;
  }
  const files: CollectedFile[] = [];
  let unchanged = 0;
  const gaps = new Set<string>();
  for (const year of nhCfsYears(ctx.run.today)) {
    for (const code of NH_CFS_CODES) {
      const outcome = await collectNhCfsYear(ctx, transport, year, code);
      switch (outcome.result) {
        case 'stop':
          return outcome.outcome;
        case 'error':
          gaps.add(outcome.reason);
          break;
        case 'saved':
          files.push(outcome.file);
          break;
        case 'unchanged':
          unchanged += 1;
          files.push(outcome.file);
          break;
      }
    }
  }
  if (files.length === 0) {
    return { result: 'error', reason: [...gaps].sort().join(',') || 'no_year' };
  }
  return { result: unchanged === files.length ? 'unchanged' : 'saved', files, rows: null };
}

/** The recipe, with the mode resolver a test may replace. */
export function nhCfsRecipe(modeOf?: ModeOf): CollectRecipe {
  return {
    id: NH_CFS_RECIPE_ID,
    sourceId: NH_CFS_SOURCE_ID,
    state: NH_CFS_STATE,
    kind: 'json',
    hosts: ['cfs.sos.nh.gov', 'cfsapi.sos.nh.gov'],
    sink: 'dataset',
    run: (ctx) => runNhCfs(ctx, modeOf ?? registerModeOf(ctx.run.bucket)),
  };
}
