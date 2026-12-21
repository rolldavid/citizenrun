import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleLoadStatusSchema,
  FailedGateSchema,
  SHRINK_TABLES,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { JobContext } from '../../context.ts';
import { putObject } from '../../lib/bucket-ops.ts';

type LoadRow = {
  kind: string;
  latest: string;
  status: string;
  failed_gate: string | null;
  active: string | null;
  loaded_ms: number | null;
  counts: Record<string, { rows?: number } | null> | null;
};

// In one snapshot, distinguish the last attempt (even a rejection) from the edition
// still serving. Never send gate details, source names, row keys or individual records.
export async function writeLoadStatus(ctx: JobContext): Promise<void> {
  const rows = await ctx.db.execute<LoadRow>(
    sql`
   select k.kind, attempt.version as latest, attempt.status,
          jsonb_path_query_first(attempt.stats, '$.gates[*] ? (@.passed == false).name') #>> '{}' as failed_gate,
          serving.version as active, (extract(epoch from serving.loaded_at)*1000)::float8 as loaded_ms,
          case when k.kind = 'full' then serving.stats->'counts' end as counts
   from (values ('full'), ('filings'), ('records'), ('money')) as k(kind)
   join lateral (
     select version, status, stats from data_bundles
     where kind = k.kind and version not like 'sample-%'
     order by created_at desc, version desc limit 1
   ) as attempt on true
   left join lateral (
     select version, loaded_at, stats from data_bundles
     where kind = k.kind and version not like 'sample-%' and status = 'loaded' and loaded_at is not null
     order by loaded_at desc, version desc limit 1
   ) as serving on true
   order by k.kind`,
    'objects',
  );
  const status = buildLoadStatus(rows, ctx.now());
  await putObject(
    ctx.storage.data,
    BUNDLE_LOAD_STATUS_KEY,
    new TextEncoder().encode(JSON.stringify(status)),
    { contentType: 'application/json' },
    ctx.signal,
  );
}

export function buildLoadStatus(rows: readonly LoadRow[], at: Date) {
  return BundleLoadStatusSchema.parse({
    checked_at: at.toISOString(),
    loads: rows.map((row) => {
      const gate = FailedGateSchema.safeParse(row.failed_gate);
      const counts: Record<string, number> = {};
      for (const name of SHRINK_TABLES) {
        const n = row.counts?.[name]?.rows;
        if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) counts[name] = n;
      }
      return {
        kind: row.kind,
        latest: row.latest,
        status: row.status,
        failed_gate: gate.success ? gate.data : null,
        active:
          row.active === null || row.loaded_ms === null
            ? null
            : {
                version: row.active,
                loaded_at: new Date(row.loaded_ms).toISOString(),
                rows: counts,
              },
      };
    }),
  });
}
