import type { BPerson } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { HolderRowSchema } from '../../extract/stage6-files.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { writeStageOutput } from '../../testing/filings.ts';
import { deriveHolders } from '../derive/holders.ts';
import { result } from '../derive/zz-derive.fixtures.ts';
import type { HoldersOutput } from '../people/holders.ts';
import { rosterHolders } from '../people/roster.ts';
import { resolveTermStarts } from '../shared/term-starts.ts';
import { keepCrawledWinners } from './crawled-winners.ts';

const MAYOR = 'zz-town-mayor';
const FIRST_DAY = '2027-01-04';
const mayor = office(MAYOR, { office_type_id: 'mayor', term_years: 4 });
const ref = (cited: boolean) =>
  officeRef(MAYOR, {
    office_type_id: 'mayor',
    jurisdiction_key: 'census:1',
    jurisdiction_kind: 'city',
    seats: 1,
    ...(cited
      ? {
          term_start: {
            month: 1,
            day: null,
            nth_weekday: { n: 1, weekday: 'mon' },
            year_offset: 1,
          },
        }
      : {}),
  });
const results = [
  result(MAYOR, '2026-11-03', {
    candidates: [
      { name: 'Dana Q. Winner', party: null, votes: 900, winner: true },
      { name: 'Old Oak', party: null, votes: 700, winner: false },
    ],
  }),
];

/** The nights of stage 9 after stage 10 showed the winner from the vote on the day before. */
async function town(cited: boolean, shownOn: string) {
  const bucket = createMemoryBucket();
  await writeStageOutput(bucket, 's04-expand', 'ZZ', { offices: [mayor] });
  const shown = deriveHolders({
    today: shownOn,
    state: 'ZZ',
    offices: [mayor],
    termStarts: resolveTermStarts([mayor], [ref(cited)], null),
    results,
    resultsCheckedAt: `${shownOn}T06:00:00.000Z`,
    datasetOf: () => 'zz-results',
    holders: [],
    people: new Map<string, BPerson>(),
  });
  await writeStageOutput(bucket, 's10-derive', 'ZZ', {
    people: [...shown.people],
    officeholders: [...shown.officeholders],
  });
  const checks: Parameters<typeof keepCrawledWinners>[1] = [];
  const night = async (today: string, name: string): Promise<HoldersOutput> => {
    const crawled = rosterHolders({
      state: 'ZZ',
      officeRefs: [ref(cited)],
      statewideHolders: new Map(),
      photoTerms: [],
      holderRows: [
        HolderRowSchema.parse({
          office_key: MAYOR,
          name,
          unit_sha256: 'a'.repeat(64),
          url: 'https://example.test/mayor',
          quote: `Mayor ${name}`,
          evidence_kind: 'page',
          checked_at: `${today}T02:00:00.000Z`,
        }),
      ],
    });
    const fetcher = scriptFetcher(bucket, () => undefined);
    const out = await keepCrawledWinners(
      s09Context(bucket, fetcher, { now: `${today}T03:17:00.000Z` }),
      checks,
      {
        state: 'ZZ',
        built: {
          ...crawled,
          committees: [],
          committeeMemberships: [],
          candidates: crawled.people.map((person) => ({
            personKey: person.source_key,
            bioguide: null,
            wikipediaTitles: [],
          })),
          conflicts: [],
          partyEvidence: new Map(),
        },
        officeRefs: [ref(cited)],
        results,
        template: null,
        winnerHolds: [],
      },
    );
    await writeStageOutput(bucket, 's09-people', 'ZZ', {
      people: [...out.people],
      officeholders: [...out.officeholders],
    });
    // Stage 10 names nobody beside a page.
    await writeStageOutput(bucket, 's10-derive', 'ZZ', { people: [], officeholders: [] });
    return out;
  };
  return { shown, night, bucket, checks };
}

describe('a crawled page that begins to name the winner', () => {
  it('shows the same holder from the same cited day, night after night', async () => {
    const { shown, night } = await town(true, '2027-01-11');
    const [before] = shown.officeholders;
    expect(before).toMatchObject({ since: FIRST_DAY });
    for (const today of ['2027-01-12', '2027-01-13', '2027-01-14']) {
      const out = await night(today, 'Dana Winner');
      expect(out.officeholders).toMatchObject([
        {
          source_key: before?.source_key,
          person_key: before?.person_key,
          since: FIRST_DAY,
          field_meta: { since: { derived: { rule: 'result_winner' } } },
        },
      ]);
      const key = before?.person_key ?? '';
      expect(out.people.map((person) => [person.source_key, person.slug])).toEqual([
        [key, shown.people[0]?.slug],
      ]);
      expect(out.aliases.map((alias) => [alias.source_key, alias.person_key])).toEqual([
        [`${key}|Dana Winner`, key],
      ]);
      expect(out.candidates.map((candidate) => candidate.personKey)).toEqual([key]);
    }
  });

  it.each([
    ['cut', (bytes: Uint8Array) => bytes.slice(0, 40)],
    ['no gzip file', () => new TextEncoder().encode('broken')],
  ])('goes on without rows of the run before that are %s, and says so', async (_, broken) => {
    const { night, bucket, checks } = await town(true, '2027-01-11');
    const key = bucketKeys.stageOut('s10-derive', 'ZZ', 'officeholders.ndjson.gz');
    const bytes = await bucket.getBytes(key);
    await bucket.putBytes(key, broken(bytes ?? new Uint8Array()), 'application/gzip');
    const out = await night('2027-01-12', 'Dana Winner');
    expect(out.people.map((person) => person.name)).toEqual(['Dana Winner']);
    expect(checks).toEqual([
      {
        name: 'rows_before',
        passed: false,
        detail: 's10-derive/officeholders is damaged: read as absent',
      },
    ]);
  });

  it('gives nobody else the key or the day, and no day that no rule states', async () => {
    const other = await (await town(true, '2027-01-11')).night('2027-01-12', 'New Nut');
    expect(other.officeholders).toMatchObject([
      { person_key: `roster:${MAYOR}:new nut`, since: null },
    ]);
    const { shown, night } = await town(false, '2027-02-11');
    expect((await night('2027-02-12', 'Dana Winner')).officeholders).toMatchObject([
      { person_key: shown.people[0]?.source_key, since: null },
    ]);
  });
});
