// The county officers of merged city-counties on the nights around the first day of a new term,
// through stages 9b and 10: the captured units, the offices their state templates give them, the
// lists as their readers write them, and the certified votes of 3 November 2026.
import { join } from 'node:path';
import type { BOffice } from '@citizenrun/shared';
import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import type { StateRules } from '@citizenrun/rules';
import { gaRules } from '@citizenrun/rules/states/ga';
import { kyRules } from '@citizenrun/rules/states/ky';
import { beforeAll, describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { readStageRows, runStage } from '../../lib/runner.ts';
import { gaMerged, gaSheriff } from '../../sources/state-local-rosters/ga-sheriffs.ts';
import {
  KY_KACO_PAGE_URL,
  parseKyKacoOfficialsHtml,
} from '../../sources/state-local-rosters/ky-kaco-officials.ts';
import type { DirectoryRow } from '../../sources/state-local-rosters/types.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { DEPS, result } from '../derive/zz-derive.fixtures.ts';
import { loadPilotUnits, officesOf, runPilotExpansion } from '../pilots/harness.ts';
import type { PilotRun } from '../pilots/harness.ts';
import { LOCAL_REQUEST_BUDGET, ListedHolderRowSchema, makeS09Local } from '../s09-local.ts';
import { makeS10Derive } from '../s10-derive.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { OFFICE_REFS_FILE } from '../shared/office-ref.ts';
import { repoRoot } from '../shared/repo.ts';
import { discovery } from './zz-local.fixtures.ts';

const VOTE = '2026-11-03';

/** The captured merged governments of a state and the offices of its whole template. */
async function expanded(state: 'GA' | 'KY', rules: StateRules): Promise<PilotRun> {
  const code = state.toLowerCase();
  return runPilotExpansion({
    templatePath: join(repoRoot(), 'data', 'templates', code),
    rules,
    units: await loadPilotUnits(
      join(repoRoot(), 'pipeline/stages/pilots/__fixtures__', code, 'counties/consolidated'),
    ),
    today: '2026-01-15',
    now: new Date('2026-01-15T12:00:00.000Z'),
  });
}

/**
 * One merged government over several nights. `votes` gives the candidates of 3 November 2026 by
 * office title, the winner first; an office without an entry has no result on file. `termStart`
 * stands in for the first day the template cites, null for a template that cites none.
 */
async function government(input: {
  readonly state: 'GA' | 'KY';
  readonly run: PilotRun;
  readonly unit: string;
  readonly directory: string;
  readonly votes: Readonly<Record<string, readonly string[]>>;
  readonly termStart?: TermStartRule | null;
}) {
  const { state, run, unit } = input;
  const bucket = createMemoryBucket();
  const offices = officesOf(run, unit);
  const byTitle = new Map(offices.map((office) => [office.title, office]));
  const officeOf = (title: string): BOffice => {
    const office = byTitle.get(title);
    if (office === undefined) throw new Error(`no office ${title}`);
    return office;
  };
  const slugs = new Set(offices.map((office) => office.slug));
  const refs = run.expand.officeRefs
    .filter((ref) => slugs.has(ref.slug))
    .map((ref) => (input.termStart === undefined ? ref : { ...ref, term_start: input.termStart }));
  const jurisdictions = (
    await loadPilotUnits(
      join(
        repoRoot(),
        'pipeline/stages/pilots/__fixtures__',
        state.toLowerCase(),
        'counties/consolidated',
      ),
    )
  ).jurisdictions.filter((row) => row.source_key === unit);
  await writeStageOutput(bucket, 's01-base', state, { jurisdictions });
  await writeStageOutput(bucket, 's04-expand', state, { offices, [OFFICE_REFS_FILE]: refs });
  await writeStageOutput(bucket, 's07-results', state, {
    results: Object.entries(input.votes).map(([title, names]) =>
      result(officeOf(title).slug, VOTE, {
        candidates: names.map((name, i) => ({
          name,
          party: null,
          votes: 900 - i,
          winner: i === 0,
        })),
      }),
    ),
  });

  /** Runs one night over the list as read that day: who each office shows, and from what. */
  const night = async (today: string, rows: readonly DirectoryRow[]) => {
    const fetcher = scriptFetcher(bucket, () => ({ body: '[]', contentType: 'application/json' }));
    const ctx = s09Context(bucket, fetcher, {
      now: `${today}T09:00:00.000Z`,
      runId: `zz-merged-${today}`,
    });
    const module = makeS09Local({
      loadDiscovery: () => Promise.resolve(discovery([])),
      budget: LOCAL_REQUEST_BUDGET,
      rosters: {
        judges: () => Promise.resolve({ entries: [], counts: {}, edition: null }),
        directories: () =>
          Promise.resolve([
            {
              kind: 'ok' as const,
              directory: input.directory,
              rows,
              counts: {
                rows: rows.length,
                holders: rows.length,
                documents: 1,
                droppedContact: 0,
                unread: 0,
              },
              refused: [],
              failed: [],
              unreadLines: [],
            },
          ]),
        specialDistricts: () => Promise.resolve(null),
        bodies: () => Promise.resolve({ bodies: [], pages: new Map() }),
        charters: (_ctx, _state, previous) =>
          Promise.resolve({
            records: previous,
            counts: { due: 0, read: 0, hydrated: 0, no_charter: 0, skipped_failed: 0, calls: 0 },
            stopped: 'no_key',
          }),
        elections: () => Promise.resolve([]),
        refreshDays: 0,
      },
    });
    expect((await runStage(module, ctx, [state], { dryRun: false })).exitCode).toBe(0);
    expect((await runStage(makeS10Derive(DEPS), ctx, [state], { dryRun: false })).exitCode).toBe(0);
    const shown: Record<string, string> = {};
    for (const [stage, from] of [
      ['s09-local', 'list'],
      ['s10-derive', 'vote'],
    ] as const) {
      const names = new Map<string, string>();
      for await (const row of readStageRows(bucket, stage, state, 'people', BPersonSchema)) {
        names.set(row.source_key, row.name);
      }
      const holders = readStageRows(bucket, stage, state, 'officeholders', BOfficeholderSchema);
      for await (const row of holders) {
        if (row.until !== null) continue;
        const title = offices.find((office) => office.slug === row.office_key)?.title ?? '?';
        const line = `${names.get(row.person_key) ?? '?'} (${from}, ${row.since ?? 'no day'})`;
        shown[title] = shown[title] === undefined ? line : `${shown[title]} + ${line}`;
      }
    }
    const held: string[] = [];
    const listed = readStageRows(
      bucket,
      's09-local',
      state,
      'listed_holders',
      ListedHolderRowSchema,
    );
    for await (const row of listed) held.push(`${row.name}: ${row.reason}`);
    return { shown, held };
  };
  return { night };
}

/** Rows of the Kentucky directory for one county, as its reader makes them. */
function kacoRows(
  county: string,
  readOn: string,
  officers: Readonly<Record<string, string>>,
): readonly DirectoryRow[] {
  const cards = Object.entries(officers).map(
    ([title, name]) =>
      `<div class="contact-county"><span class="title-county-name-all">${county}</span><div class="official-name"><h3>${name}</h3></div><div class="official-title">${title}</div></div>`,
  );
  const parsed = parseKyKacoOfficialsHtml(
    cards.join(''),
    { sourceUrl: KY_KACO_PAGE_URL, readOn },
    1,
  );
  if (parsed === null || parsed.unread.length > 0) throw new Error('unread cards');
  return parsed.rows;
}

describe('a merged city-county whose list still names the predecessor', () => {
  let georgia: PilotRun;
  let kentucky: PilotRun;
  beforeAll(async () => {
    georgia = await expanded('GA', gaRules);
    kentucky = await expanded('KY', kyRules);
  }, 60_000);

  const bibb = (termStart: TermStartRule | null) =>
    government({
      state: 'GA',
      run: georgia,
      unit: gaMerged.get('BIBB')?.unit ?? '',
      directory: 'ga-gsa-sheriffs',
      votes: { 'Macon-Bibb County Sheriff': ['Dana Winner', 'Taylor Sample'] },
      termStart,
    });
  /** The sheriffs' register, which states the day it was last changed. */
  const register = (day: string, name: string, modified = '2026-08-26T12:42:14+00:00') => {
    const fact = gaSheriff(['Sheriffs by County', modified, 'BIBB', `Sheriff ${name}`], day);
    if (fact === null) throw new Error('no row');
    return [fact.row];
  };

  it('of Georgia gives the office to the winner on the cited first day of the term', async () => {
    const { night } = await bibb({ month: 1, day: 1, nth_weekday: null, year_offset: 1 });
    expect(await night('2026-12-31', register('2026-12-31', 'Taylor Sample'))).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Taylor Sample (list, no day)' },
      held: [],
    });
    expect(await night('2027-01-01', register('2027-01-01', 'Taylor Sample'))).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Dana Winner (vote, 2027-01-01)' },
      held: ['Taylor Sample: older_than_vote'],
    });
    // The list follows: the same holder, from the same day.
    const follows = register('2027-01-20', 'Dana Winner', '2027-01-19T12:00:00+00:00');
    expect(await night('2027-01-20', follows)).toEqual({
      shown: { 'Macon-Bibb County Sheriff': 'Dana Winner (list, 2027-01-01)' },
      held: [],
    });
  }, 60_000);

  it('of Georgia keeps the predecessor while no first day is cited and no list names the winner', async () => {
    const { night } = await bibb(null);
    expect((await night('2027-01-01', register('2027-01-01', 'Taylor Sample'))).shown).toEqual({
      'Macon-Bibb County Sheriff': 'Taylor Sample (list, no day)',
    });
    const follows = register('2027-01-20', 'Dana Winner', '2027-01-19T12:00:00+00:00');
    expect((await night('2027-01-20', follows)).shown).toEqual({
      'Macon-Bibb County Sheriff': 'Dana Winner (list, no day)',
    });
  }, 60_000);

  it('of Kentucky gives the office to the winner on the first day of the term', async () => {
    const { night } = await government({
      state: 'KY',
      run: kentucky,
      unit: 'census:165831',
      directory: 'ky-kaco-officials',
      votes: { 'Fayette County Sheriff': ['Dana Winner', 'Taylor Sample'] },
    });
    const list = (day: string, sheriff: string) =>
      kacoRows('Fayette County', day, {
        'County Sheriff': sheriff,
        'Circuit Court Clerk': 'Robin Example',
      });
    const clerk = { 'Fayette County Circuit Court Clerk': 'Robin Example (list, no day)' };
    expect(await night('2027-01-03', list('2027-01-03', 'Taylor Sample'))).toEqual({
      shown: { ...clerk, 'Fayette County Sheriff': 'Taylor Sample (list, no day)' },
      held: [],
    });
    expect(await night('2027-01-04', list('2027-01-04', 'Taylor Sample'))).toEqual({
      shown: { ...clerk, 'Fayette County Sheriff': 'Dana Winner (vote, 2027-01-04)' },
      held: [],
    });
  }, 60_000);
});
