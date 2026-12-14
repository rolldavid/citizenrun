// Colorado TRACER's yearly files. While the host's terms refuse automated collection (D-989) the
// recipe makes no request of any kind: the files arrive as the owner's saves, one owner item per
// year and kind, and the loader stores each as its dataset edition. When the Authorization Request
// is granted, the switch turns on and the same reader checks each file the recipe downloads.
import { bucketKeys } from '../../../lib/bucket.ts';
import { UNTRUSTED_FILE_MAX_BYTES } from '../../../lib/fetch/untrusted.ts';
import {
  CO_TRACER_AUTOMATION_GRANTED,
  CO_TRACER_KINDS,
  CO_TRACER_STATE,
  coTracerDataset,
  coTracerFileName,
  coTracerFileUrl,
  readCoTracerZip,
} from '../../../sources/co-tracer-bulk.ts';
import type { CollectContext, CollectOutcome, CollectRecipe, CollectedFile } from '../../types.ts';
import { outcomeOf } from './transport.ts';

export const CO_TRACER_RECIPE_ID = 'co-tracer-bulk';
export const CO_TRACER_SOURCE_ID = 'co-tracer-bulk';

export type CoTracerOptions = {
  /** The automation switch; CO_TRACER_AUTOMATION_GRANTED by default. */
  readonly granted?: boolean;
  /** The years to download when granted; the current year and the three before by default. */
  readonly years?: readonly number[];
};

/** With the switch on: downloads each year and kind to its edition and checks it. */
async function downloadAll(ctx: CollectContext, years: readonly number[]): Promise<CollectOutcome> {
  const files: CollectedFile[] = [];
  for (const year of years) {
    for (const kind of CO_TRACER_KINDS) {
      const url = coTracerFileUrl(year, kind);
      const name = coTracerFileName(year, kind);
      const key = bucketKeys.dataset(coTracerDataset(kind), String(year), name);
      const hold = `${key}.part-${ctx.run.runId}`;
      const result = await ctx.fetcher.download(
        { url, class: 'dataset', state: CO_TRACER_STATE, maxBytes: UNTRUSTED_FILE_MAX_BYTES },
        hold,
      );
      if (result.kind !== 'ok') {
        const outcome = outcomeOf(result, url);
        if (outcome.result === 'challenge' || outcome.result === 'disallowed') {
          return outcome;
        }
        ctx.run.log.warn('co_tracer.gap', { year, kind, result: outcome.result });
        continue;
      }
      const bytes = await ctx.run.bucket.getBytes(hold);
      await ctx.run.bucket.delete([hold]);
      const read = bytes === null ? null : readCoTracerZip(bytes, name);
      if (bytes === null || read === null || !read.ok) {
        ctx.run.log.warn('co_tracer.refused', {
          year,
          kind,
          reason: read === null ? 'missing' : read.ok ? null : read.reason,
        });
        continue;
      }
      const written = await ctx.run.bucket.putBytes(key, bytes, 'application/zip');
      files.push({
        key,
        sha256: written.sha256,
        bytes: written.bytes,
        contentType: 'application/zip',
        url,
        finalUrl: result.finalUrl,
        fetchedAt: ctx.run.now.toISOString(),
        via: 'http',
        capture: null,
      });
    }
  }
  return files.length === 0
    ? { result: 'error', reason: 'no_file' }
    : { result: 'saved', files, rows: null };
}

export function coTracerBulkRecipe(opts: CoTracerOptions = {}): CollectRecipe {
  return {
    id: CO_TRACER_RECIPE_ID,
    sourceId: CO_TRACER_SOURCE_ID,
    state: CO_TRACER_STATE,
    kind: 'download',
    hosts: ['tracer.sos.colorado.gov'],
    sink: 'dataset',
    run(ctx) {
      if (!(opts.granted ?? CO_TRACER_AUTOMATION_GRANTED)) {
        // D-989: no request to the host; the owner's saves are the only copies.
        return Promise.resolve({ result: 'disallowed', reason: 'terms_forbid' });
      }
      const year = Number(ctx.run.today.slice(0, 4));
      return downloadAll(ctx, opts.years ?? [year - 3, year - 2, year - 1, year]);
    },
  };
}
