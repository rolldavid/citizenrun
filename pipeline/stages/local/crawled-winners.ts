// Stage 9's half of `keepWinnerFirstDays`: a crawled page that begins to name the winner the app
// already shows changes neither the person nor the first day. Loaded only when there is such a page.
import { BOfficeSchema, BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { BResult } from '@citizenrun/shared';
import type { z } from 'zod';
import type { WinnerHoldEntry } from '../../lib/data-files.ts';
import type { RunContext, StageId, StageResult } from '../../lib/runner.ts';
import { applyWinnerHolds } from '../derive/winner-holds.ts';
import type { HoldersOutput } from '../people/holders.ts';
import { loadStateElections } from '../shared/elections-io.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { isUnreadable, loadStageRows } from '../shared/stage-io.ts';
import { resolveTermStarts } from '../shared/term-starts.ts';
import type { TermStartTemplate } from '../shared/term-starts.ts';
import { startedVotesByOffice } from './later-vote.ts';
import { keepWinnerFirstDays } from './winner-first-day.ts';
import type { ShownBefore } from './winner-first-day.ts';

type Checks = StageResult['checks'][number][];

/** What the run before wrote; nothing, and a warning in the run's result, when it cannot be read. */
export async function rowsBefore<T>(
  ctx: RunContext,
  checks: Checks,
  stage: StageId,
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<readonly T[]> {
  try {
    return (await loadStageRows(ctx, stage, state, name, schema)) ?? [];
  } catch (error) {
    if (!isUnreadable(error)) throw error;
    ctx.log.warn('people.winners_unreadable', { stage, state, file: name });
    checks.push({
      name: 'rows_before',
      passed: false,
      detail: `${stage}/${name} is damaged: read as absent`,
    });
    return [];
  }
}

/** The current holders a stage wrote in the run before. */
export async function shownBefore(
  ctx: RunContext,
  checks: Checks,
  state: string,
  ...stages: readonly StageId[]
): Promise<ShownBefore> {
  const all = await Promise.all(
    stages.map(async (stage) => ({
      officeholders: await rowsBefore(
        ctx,
        checks,
        stage,
        state,
        'officeholders',
        BOfficeholderSchema,
      ),
      people: await rowsBefore(ctx, checks, stage, state, 'people', BPersonSchema),
    })),
  );
  return {
    officeholders: all.flatMap((shown) => shown.officeholders),
    people: all.flatMap((shown) => shown.people),
  };
}

/** Keeps the key and the cited first day of the winners a crawled page names on local offices. */
export async function keepCrawledWinners(
  ctx: RunContext,
  checks: Checks,
  input: {
    readonly state: string;
    readonly built: HoldersOutput;
    readonly officeRefs: readonly OfficeRefRow[];
    readonly results: readonly BResult[];
    readonly template: TermStartTemplate | null;
    readonly winnerHolds: readonly WinnerHoldEntry[];
  },
): Promise<HoldersOutput> {
  const { state, built, officeRefs } = input;
  const statewide = new Set(
    officeRefs.flatMap((ref) => (ref.jurisdiction_key === `state:${state}` ? [ref.slug] : [])),
  );
  const crawled = new Set(
    built.officeholders.flatMap((row) =>
      row.until === null && row.person_key.startsWith('roster:') && !statewide.has(row.office_key)
        ? [row.office_key]
        : [],
    ),
  );
  const offices = [
    ...(await rowsBefore(ctx, checks, 's04-expand', state, 'offices', BOfficeSchema)),
    ...(await rowsBefore(ctx, checks, 's02-known', state, 'offices', BOfficeSchema)),
  ].filter((office) => crawled.has(office.slug));
  const voted = await shownBefore(ctx, checks, state, 's10-derive');
  const listed = await shownBefore(ctx, checks, state, 's09-people', 's09-local');
  const checkedOn = new Map(
    built.officeholders.map((row) => [
      row.source_key,
      row.field_meta['person']?.checked_at.slice(0, 10) ?? ctx.today,
    ]),
  );
  const kept = keepWinnerFirstDays({
    officeholders: built.officeholders,
    people: built.people,
    offices,
    votesOf: startedVotesByOffice({
      state,
      today: ctx.today,
      offices,
      results: applyWinnerHolds({
        state,
        today: ctx.today,
        offices,
        results: input.results,
        holds: input.winnerHolds,
      }).results,
      elections: await loadStateElections(ctx, state),
      termStarts: resolveTermStarts(offices, officeRefs, input.template),
    }),
    // The crawl keeps no day of a page's names.
    daysOf: (row) => [{ day: checkedOn.get(row.source_key) ?? ctx.today, kind: 'read' }],
    listed,
    voted,
    checkedAt: ctx.now.toISOString(),
  });
  if (Object.keys(kept.counts).length === 0) return built;
  const keyOf = (key: string): string => kept.newKeys.get(key) ?? key;
  return {
    ...built,
    people: kept.people,
    officeholders: kept.officeholders,
    aliases: built.aliases.map((alias) => {
      const key = keyOf(alias.person_key);
      return key === alias.person_key
        ? alias
        : { ...alias, person_key: key, source_key: `${key}|${alias.alias}` };
    }),
    candidates: built.candidates.map((candidate) => ({
      ...candidate,
      personKey: keyOf(candidate.personKey),
    })),
    counts: { ...built.counts, ...kept.counts },
  };
}
