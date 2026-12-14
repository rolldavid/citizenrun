// What the crawl of one state reads: the earlier stages' outputs and the previous page index.
import { BFilingTrackSchema, BJurisdictionSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BElection, BFilingTrack, BJurisdiction, BOffice } from '@citizenrun/shared';
import type { z } from 'zod';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { loadStateElections } from '../stages/shared/elections-io.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { readTemplateOutput } from '../templates/output.ts';
import type { TemplateOutput } from '../templates/output.ts';
import { readPageIndex } from './page-index.ts';
import { appendAll } from '../lib/arrays.ts';

export type CrawlInputs = {
  readonly state: string;
  readonly jurisdictions: ReadonlyMap<string, BJurisdiction>; // s01-base, s02-coops and s04-expand `jurisdictions` of the state
  readonly offices: readonly BOffice[]; // s02-known, s02-coops and s04-expand `offices`
  readonly officeRefs: readonly OfficeRefRow[]; // the same stages' `office_refs`
  readonly elections: readonly BElection[]; // s02-known and s04-expand
  readonly tracks: readonly BFilingTrack[]; // s05-deadlines `filing_tracks`
  readonly template: TemplateOutput | null; // s03-templates
  readonly previousIndex: ReadonlyMap<string, PageIndexRow>; // by url
};

const JURISDICTION_STAGES: readonly StageId[] = ['s01-base', 's02-coops', 's04-expand'];
const OFFICE_STAGES: readonly StageId[] = ['s02-known', 's02-coops', 's04-expand'];

async function rowsOf<T>(
  ctx: RunContext,
  stages: readonly StageId[],
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (const stage of stages) {
    appendAll(out, (await loadStageRows(ctx, stage, state, name, schema)) ?? []);
  }
  return out;
}

/** Keeps the first row of each key. */
function uniqueBy<T>(rows: readonly T[], key: (row: T) => string): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const k = key(row);
    if (seen.has(k)) {
      return false;
    }
    seen.add(k);
    return true;
  });
}

/** Every input of the state's crawl; a missing stage output reads as an empty list. */
export async function readCrawlInputs(ctx: RunContext, state: string): Promise<CrawlInputs> {
  const jurisdictions = new Map<string, BJurisdiction>();
  for (const row of await rowsOf(
    ctx,
    JURISDICTION_STAGES,
    state,
    'jurisdictions',
    BJurisdictionSchema,
  )) {
    if (!jurisdictions.has(row.source_key)) {
      jurisdictions.set(row.source_key, row);
    }
  }
  const offices = uniqueBy(
    await rowsOf(ctx, OFFICE_STAGES, state, 'offices', BOfficeSchema),
    (office) => office.slug,
  );
  const officeRefs = uniqueBy(
    await rowsOf(ctx, OFFICE_STAGES, state, OFFICE_REFS_FILE, OfficeRefRowSchema),
    (ref) => ref.slug,
  );
  const elections = await loadStateElections(ctx, state);
  const tracks =
    (await loadStageRows(ctx, 's05-deadlines', state, 'filing_tracks', BFilingTrackSchema)) ?? [];
  return {
    state,
    jurisdictions,
    offices,
    officeRefs,
    elections,
    tracks,
    template: await readTemplateOutput(ctx, state),
    previousIndex: await readPageIndex(ctx.bucket, state),
  };
}
