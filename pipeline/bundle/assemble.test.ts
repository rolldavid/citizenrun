import type { BCampaignLink, BElectorContest, BFinanceReportDeadline } from '@citizenrun/shared';
import {
  BCampaignLinkSchema,
  BFinanceReportDeadlineSchema,
  BOfficeholderSchema,
  BPartySchema,
  campaignLinkSourceKey,
  financeReportSourceKey,
} from '@citizenrun/shared';
import type { BFiling, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { SourceSnapshot } from '../filings/state-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { fixtureFilingRow } from '../testing/filings.ts';
import {
  mergeVerifiedHolderPlacements,
  prepareVerifiedHolderChanges,
} from '../stages/derive/holder-changes.ts';
import { deriveHolders } from '../stages/derive/holders.ts';
import { deriveHoldersWithOpenSeats } from '../stages/derive/open-seats.ts';
import { holdListsOlderThanVote, startedVotesByOffice } from '../stages/local/later-vote.ts';
import { LaterVoteRowSchema } from '../stages/local/later-vote-rows.ts';
import type { TermStartRule } from '../templates/schema.ts';
import type { VerifiedHolderChangeEntry } from '../lib/data-files.ts';
import {
  assemble,
  combineRows,
  formatBundlePersonDisplayName,
  mergeElectorContests,
  partyKeys,
  partyRows,
  statePartyLabels,
} from './assemble.ts';
import {
  bexarHeading,
  bexarChairs,
  txChairPage,
} from '../sources/state-local-rosters/tx-precinct-scope.ts';
import { VT_JP_URL } from '../sources/state-local-rosters/vt-justice-scope.ts';
import { integrityCheck } from './checks.ts';
import type { BundleInputs, NationInputs, StateInputs } from './inputs.ts';
import {
  district,
  election,
  geometry,
  holder,
  jurisdiction,
  office,
  person,
  power,
  proof,
  stageMeta,
  stateInputs,
} from './testing/rows.ts';

const PHOTO = {
  asset: `../../assets/photos/${'b'.repeat(64)}.jpg`,
  width: 320,
  height: 391,
  source_url: 'https://example.test/zz/portrait',
  author: 'Fixture Author',
  license: 'CC0-1.0' as const,
  license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  credit_text: 'Fixture Author · CC0',
  modified: true,
  retrieved_at: '2026-11-01T00:00:00.000Z',
};

function inputs(state: StateInputs): BundleInputs {
  return {
    states: [state],
    missing: [],
    zipCentroids: [],
    zipMeta: null,
    givenNameAliases: [],
    givenNameMeta: null,
    listingWebsites: new Map(),
    boundarySources: [],
  };
}

describe('assemble', () => {
  it('expires current Texas party chairs even when an older stage is reused', () => {
    const key = 'fixture';
    const checked = (day: string) => ({
      person: proof({
        source_url: txChairPage(bexarChairs),
        quote: bexarHeading + '9.3.2026 … Chairs … 1001 … Avery Example … ELECTED',
        checked_at: day + 'T04:00:00Z',
      }),
    });
    const input = inputs({
      ...stateInputs({ state: 'TX', expand: { offices: [office(key)] } }),
      local: {
        meta: stageMeta('s09-local', 'TX'),
        people: ['a', 'b', 'c', 'd'].map((k) => person(k)),
        person_aliases: [],
        assets: [],
        facts: [],
        officeholders: [
          holder(key, 'a', { field_meta: checked('2026-12-24') }),
          holder(key, 'b', { field_meta: checked('2026-12-29') }),
          holder(key, 'c', { field_meta: checked('2026-12-24'), until: '2026-12-25' }),
          holder(key, 'd'),
        ],
      },
    });
    expect(assemble(input, '2026-12-30').states[0]?.rows.officeholders).toHaveLength(4);
    expect(
      assemble(input, '2026-12-31').states[0]?.rows.officeholders.map((h) => h.person_key),
    ).toEqual(['b', 'c', 'd']);
    const expired = assemble(input, '2027-01-02').states[0];
    expect(expired?.rows.officeholders.map((h) => h.person_key)).toEqual(['c', 'd']);
    expect(expired?.counts['tx_precinct_chairs_expired']).toBe(2);
    expect(expired?.counts['holder_office_missing']).toBe(0);
  });
  it('expires only serving VT register links in a cached S09 after the term boundary', () => {
    const key = 'vt-justice';
    const fields = { person: proof({ source_url: VT_JP_URL }) };
    const input = inputs({
      ...stateInputs({ state: 'VT', expand: { offices: [office(key)] } }),
      local: {
        meta: stageMeta('s09-local', 'VT'),
        people: [person('a'), person('b'), person('c')],
        person_aliases: [],
        assets: [],
        facts: [],
        officeholders: [
          holder(key, 'a', { field_meta: fields }),
          holder(key, 'b', { field_meta: fields, until: '2026-12-21' }),
          holder(key, 'c'),
        ],
      },
    });
    expect(assemble(input, '2027-01-31').states[0]?.rows.officeholders).toHaveLength(3);
    const after = assemble(input, '2027-02-01').states[0];
    expect(after?.rows.officeholders.map((r) => r.person_key)).toEqual(['b', 'c']);
    expect(after?.rows.people.map((r) => r.source_key)).toEqual(['b', 'c']);
    expect(after?.counts['vt_justice_expired']).toBe(1);
    expect(after?.counts['holder_office_missing']).toBe(0);
  });
  it('a stage 9 person replaces the stage 2 row and adds the photo', () => {
    const senator = person('bioguide:Z000001');
    const withPhoto = person('bioguide:Z000001', { photo: PHOTO });
    const out = assemble(
      inputs(
        stateInputs({
          known: { people: [senator] },
          people: {
            people: [withPhoto],
            assets: [
              {
                path: `assets/photos/${'b'.repeat(64)}.jpg`,
                sha256: 'b'.repeat(64),
                bytes: 100,
                width: 320,
                height: 391,
                content_type: 'image/jpeg',
              },
              {
                path: `assets/photos/${'c'.repeat(64)}.jpg`,
                sha256: 'c'.repeat(64),
                bytes: 100,
                width: 320,
                height: 391,
                content_type: 'image/jpeg',
              },
            ],
          },
        }),
      ),
    );
    expect(out.states[0]?.rows.people).toEqual([withPhoto]);
    expect(out.assets.map((asset) => asset.sha256)).toEqual(['b'.repeat(64)]);
  });

  it('a stage 9 person not in stage 2 and holding no kept office is left out', () => {
    const out = assemble(inputs(stateInputs({ people: { people: [person('wikidata:Q1')] } })));
    expect(out.states[0]?.rows.people).toEqual([]);
  });

  it('a stage 9 holder of a missing office is dropped and counted', () => {
    const governor = person('wikidata:Q2');
    const out = assemble(
      inputs(
        stateInputs({
          expand: { meta: stageMeta('s04-expand'), offices: [office('zz-governor')] },
          people: {
            people: [governor, person('wikidata:Q3')],
            officeholders: [holder('zz-governor', 'wikidata:Q2'), holder('zz-gone', 'wikidata:Q3')],
          },
        }),
      ),
    );
    const state = out.states[0];
    expect(state?.rows.officeholders.map((h) => h.office_key)).toEqual(['zz-governor']);
    expect(state?.rows.people.map((p) => p.source_key)).toEqual(['wikidata:Q2']);
    expect(state?.counts['holder_office_missing']).toBe(1);
  });

  it('a local roster person a kept stage 9 holder names is admitted, with the facts of stage 6', () => {
    const slug = 'zz-fixture-county-board-of-commissioners';
    const key = `roster:${slug}:fixture alder`;
    const fact = {
      table: 'offices' as const,
      key: slug,
      field: 'hours_per_week',
      value: 10,
      origin: 's06-extract' as const,
      evidence: {
        kind: 'page' as const,
        value: 10,
        source_url: 'https://example.test/zz/county',
        quote: 'Commissioners meet about ten hours a week.',
        rule_citation: null,
        checked_at: '2026-11-20T00:00:00.000Z',
      },
    };
    const out = assemble(
      inputs({
        ...stateInputs({
          expand: { meta: stageMeta('s04-expand'), offices: [office(slug)] },
          people: {
            people: [person(key, { origin: { created_by: 'bundle', key, datasets: ['crawl'] } })],
            officeholders: [holder(slug, key)],
          },
        }),
        extractFacts: [fact, { ...fact, key: 'zz-gone' }],
      }),
    );
    const state = out.states[0];
    expect(state?.rows.people.map((p) => p.source_key)).toEqual([key]);
    expect(state?.rows.officeholders.map((h) => h.person_key)).toEqual([key]);
    expect(state?.facts).toEqual([fact]);
    expect(state?.counts['fact_row_missing']).toBe(1);
  });

  it('the bundle assembles local holders with origin s09-local', () => {
    const council = 'zz-fixture-city-council';
    const finished = '2026-11-26T04:00:00.000Z';
    const member = person('legistar:fixtureville:7', {
      name: 'Fixture Member 7',
      photo: PHOTO,
      origin: { created_by: 'bundle', key: 'legistar:fixtureville:7', datasets: ['legistar'] },
    });
    const both = person('wikidata:Q2', { name: 'Fixture Stage Two Person' });
    const meeting = {
      table: 'offices' as const,
      key: council,
      field: 'meeting_times',
      value: ['evenings'],
      evidence: {
        kind: 'dataset' as const,
        value: ['evenings'],
        source_url: 'https://webapi.legistar.com/v1/fixtureville/Events',
        quote: '8 regular meetings of City Council',
        rule_citation: null,
        checked_at: finished,
      },
      origin: 's09-local' as const,
    };
    const asset = (sha: string) => ({
      path: `assets/photos/${sha.repeat(64)}.jpg`,
      sha256: sha.repeat(64),
      bytes: 100,
      width: 320,
      height: 391,
      content_type: 'image/jpeg' as const,
    });
    const input: StateInputs = {
      ...stateInputs({
        known: { people: [both] },
        expand: { meta: stageMeta('s04-expand'), offices: [office(council)] },
      }),
      local: {
        meta: stageMeta('s09-local', 'ZZ', { finished_at: finished }),
        people: [
          member,
          person('wikidata:Q2', { name: 'Fixture Local Copy' }),
          person('wikidata:Q9'),
        ],
        person_aliases: [
          {
            source_key: 'legistar:fixtureville:7|Fixture Member 7',
            person_key: member.source_key,
            alias: 'Fixture Member 7',
          },
          {
            source_key: 'wikidata:Q9|Fixture Person',
            person_key: 'wikidata:Q9',
            alias: 'Fixture Person',
          },
        ],
        officeholders: [
          holder(council, member.source_key, { since: '2024-01-02' }),
          holder(council, 'wikidata:Q2'),
          holder('zz-gone', 'wikidata:Q9'),
        ],
        facts: [meeting, { ...meeting, key: 'zz-gone' }],
        assets: [asset('b'), asset('c')],
      },
    };
    const out = assemble(inputs(input));
    const state = out.states[0];
    expect(state?.rows.officeholders.map((row) => row.source_key)).toEqual([
      `${council}|legistar:fixtureville:7|`,
      `${council}|wikidata:Q2|`,
    ]);
    // A person key stage 2 already wrote keeps stage 2's row; a holder of a missing office is dropped.
    expect(state?.rows.people.map((row) => [row.source_key, row.name])).toEqual([
      ['wikidata:Q2', 'Fixture Stage Two Person'],
      ['legistar:fixtureville:7', 'Fixture Member 7'],
    ]);
    expect(state?.rows.person_aliases.map((row) => row.alias)).toEqual(['Fixture Member 7']);
    expect(state?.counts['holder_office_missing']).toBe(1);
    expect(state?.origins.get(`officeholders|${council}|legistar:fixtureville:7|`)).toEqual({
      origin: 's09-local',
      finishedAt: finished,
    });
    expect(state?.origins.get('people|legistar:fixtureville:7')?.origin).toBe('s09-local');
    expect(state?.origins.has('people|wikidata:Q2')).toBe(false);
    expect(state?.facts).toEqual([meeting]);
    expect(state?.counts['fact_row_missing']).toBe(1);
    expect(out.assets.map((row) => row.sha256)).toEqual(['b'.repeat(64)]);
  });

  it("a holder key stage 9 and stage 9b both wrote is written once, as stage 9b's", () => {
    // Stage 9's output predates stage 9b's, so it still holds a roster holder stage 9b now holds.
    const court = 'zz-justice-of-the-fixture-court-of-appeal';
    const key = `roster:${court}:avery quill`;
    const crawled = person(key, {
      name: 'Avery Quill',
      origin: { created_by: 'bundle', key, datasets: ['crawl'] },
    });
    const directory = proof({
      source_url: 'https://courts.fixture.example.test/justices',
      quote: 'Justice Avery Quill',
    });
    const out = assemble(
      inputs({
        ...stateInputs({
          expand: { meta: stageMeta('s04-expand'), offices: [office(court)] },
          people: { people: [crawled], officeholders: [holder(court, key)] },
        }),
        local: {
          meta: stageMeta('s09-local'),
          people: [crawled],
          person_aliases: [],
          officeholders: [holder(court, key, { field_meta: { person: directory } })],
          facts: [],
          assets: [],
        },
      }),
    );
    const state = out.states[0];
    expect(state?.rows.officeholders).toHaveLength(1);
    expect(state?.rows.officeholders[0]?.field_meta['person']).toEqual(directory);
    expect(state?.origins.get(`officeholders|${court}|${key}|`)?.origin).toBe('s09-local');
    expect(state?.rows.people.map((p) => p.source_key)).toEqual([key]);
    expect(state?.counts['holder_left_to_local']).toBe(1);
    const check = integrityCheck(combineRows(out.states), new Map());
    expect(check.detail).not.toContain('duplicate.officeholders');
    expect(check.detail).not.toContain('person_key');
  });

  it("a key in two stages' jurisdictions fails integrity", () => {
    const out = assemble(
      inputs(
        stateInputs({
          base: {
            jurisdictions: [jurisdiction('state:ZZ', { kind: 'state' }), jurisdiction('coop:1')],
          },
          coops: { meta: stageMeta('s02-coops'), jurisdictions: [jurisdiction('coop:1')] },
        }),
      ),
    );
    const rows = combineRows(out.states);
    expect(rows.jurisdictions.map((j) => j.source_key)).toEqual(['state:ZZ', 'coop:1', 'coop:1']);
    const check = integrityCheck(rows, new Map());
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('duplicate.jurisdictions=1 (coop:1)');
  });

  it('the legislator with no office link stays a person', () => {
    const unmapped = person('openstates:ocd-person/zz-9');
    const out = assemble(inputs(stateInputs({ known: { people: [unmapped] } })));
    expect(out.states[0]?.rows.people).toEqual([unmapped]);
    expect(out.states[0]?.rows.officeholders).toEqual([]);
  });

  it('records the owning stage of each row and drops facts whose row is missing', () => {
    const out = assemble(
      inputs(
        stateInputs({
          base: { districts: [district('tiger:state:99')], geometry: [geometry('tiger:state:99')] },
          expand: {
            meta: stageMeta('s04-expand', 'ZZ', { finished_at: '2026-11-20T00:00:00.000Z' }),
            offices: [office('zz-a')],
          },
          deadlines: {
            meta: stageMeta('s05-deadlines'),
            facts: [
              {
                table: 'offices',
                key: 'zz-a',
                field: 'filing_fee_cents',
                value: 1,
                origin: 's05-deadlines',
                evidence: {
                  kind: 'computed',
                  value: 1,
                  source_url: null,
                  quote: null,
                  rule_citation: null,
                  checked_at: '2026-11-01T00:00:00.000Z',
                },
              },
              {
                table: 'offices',
                key: 'zz-missing',
                field: 'filing_fee_cents',
                value: 1,
                origin: 's05-deadlines',
                evidence: {
                  kind: 'computed',
                  value: 1,
                  source_url: null,
                  quote: null,
                  rule_citation: null,
                  checked_at: '2026-11-01T00:00:00.000Z',
                },
              },
            ],
          },
        }),
      ),
    );
    const state = out.states[0];
    expect(state?.origins.get('offices|zz-a')).toEqual({
      origin: 's04-expand',
      finishedAt: '2026-11-20T00:00:00.000Z',
    });
    expect(state?.facts.map((f) => f.key)).toEqual(['zz-a']);
    expect(state?.counts['fact_row_missing']).toBe(1);
    expect(out.geometry.get('ZZ')?.map((g) => g.source_key)).toEqual(['tiger:state:99']);
  });

  it('known election rows are assembled', () => {
    const senate = 'zz-fixture-state-u-s-senator-class-1';
    const known = election(senate, '2030-11-05');
    const expanded = election('zz-a', '2028-11-07');
    const out = assemble(
      inputs(
        stateInputs({
          known: {
            meta: stageMeta('s02-known', 'ZZ', { finished_at: '2026-11-19T00:00:00.000Z' }),
            offices: [office(senate)],
            elections: [known],
          },
          expand: {
            meta: stageMeta('s04-expand', 'ZZ', { finished_at: '2026-11-20T00:00:00.000Z' }),
            offices: [office('zz-a')],
            elections: [expanded],
          },
        }),
      ),
    );
    const state = out.states[0];
    expect(state?.rows.elections).toEqual([known, expanded]);
    expect(state?.counts['known_elections_superseded']).toBe(0);
    expect(state?.origins.get(`elections|${known.source_key}`)).toEqual({
      origin: 's02-known',
      finishedAt: '2026-11-19T00:00:00.000Z',
    });
    expect(state?.origins.get(`elections|${expanded.source_key}`)?.origin).toBe('s04-expand');
  });

  it("stage 2's federal generals of an office stage 4 dates give way to stage 4's rows", () => {
    // Stage 2 ran before the state had a rules module, so it wrote the federal generals (D-940);
    // stage 4 ran after, with the module, and dated the same offices.
    const house = 'zz-fixture-state-u-s-representative-district-1';
    const senate = 'zz-fixture-state-u-s-senator-class-1';
    const other = 'zz-fixture-state-u-s-senator-class-2';
    const knownMeta = stageMeta('s02-known', 'ZZ', { finished_at: '2026-11-19T00:00:00.000Z' });
    const stale = [
      election(house, '2026-11-03'),
      election(house, '2028-11-07'),
      election(senate, '2030-11-05'),
      election(other, '2026-11-03'),
    ];
    const dated = [
      election(house, '2028-08-04', {
        source_key: `${house}|2028-08-04|primary|republican`,
        kind: 'primary',
        party: 'republican',
      }),
      election(house, '2028-11-07'),
      election(senate, '2030-11-05'),
    ];
    const out = assemble(
      inputs(
        stateInputs({
          known: {
            meta: knownMeta,
            offices: [office(house), office(senate), office(other)],
            elections: stale,
          },
          expand: {
            meta: stageMeta('s04-expand', 'ZZ', { finished_at: '2026-11-20T00:00:00.000Z' }),
            elections: dated,
          },
        }),
      ),
    );
    const state = out.states[0];
    expect(state?.rows.elections).toEqual([stale[3], ...dated]);
    expect(state?.counts['known_elections_superseded']).toBe(3);
    expect(state?.origins.get(`elections|${house}|2028-11-07|general|`)?.origin).toBe('s04-expand');
    expect(state?.origins.get(`elections|${house}|2026-11-03|general|`)).toBeUndefined();
    const check = integrityCheck(combineRows(out.states), new Map());
    expect(check.detail).not.toContain('duplicate.elections');
  });

  it('a floterial district reaches the bundle', () => {
    const floterialKey = 'sldl_union:ZZ:f1';
    const out = assemble(
      inputs(
        stateInputs({
          base: {
            jurisdictions: [jurisdiction('state:ZZ', { kind: 'state' })],
            districts: [district('tiger:sldl:99001'), district('tiger:sldl:99002')],
            geometry: [geometry('tiger:sldl:99001'), geometry('tiger:sldl:99002')],
          },
          known: {
            meta: stageMeta('s02-known', 'ZZ', { finished_at: '2026-11-21T00:00:00.000Z' }),
            districts: [district(floterialKey, { level: 'state', geom_hash: 'b'.repeat(64) })],
            geometry: [geometry(floterialKey, { geom_hash: 'b'.repeat(64) })],
            offices: [
              office('zz-fixture-state-state-representative-district-f1', {
                office_type_id: 'state-house',
                district_key: floterialKey,
              }),
            ],
          },
        }),
      ),
    );
    const state = out.states[0];
    const rows = combineRows(out.states);
    expect(rows.districts.filter((d) => d.source_key === floterialKey)).toHaveLength(1);
    const shapes = out.geometry.get('ZZ') ?? [];
    expect(shapes.filter((g) => g.source_key === floterialKey)).toHaveLength(1);
    expect(state?.origins.get(`districts|${floterialKey}`)).toEqual({
      origin: 's02-known',
      finishedAt: '2026-11-21T00:00:00.000Z',
    });
    const check = integrityCheck(rows, new Map(shapes.map((g) => [g.source_key, g])));
    expect(check).toMatchObject({ passed: true });
  });

  it('a floterial district stage 4 also wrote fails integrity', () => {
    const floterialKey = 'sldl_union:ZZ:f1';
    const out = assemble(
      inputs(
        stateInputs({
          base: { jurisdictions: [jurisdiction('state:ZZ', { kind: 'state' })] },
          known: { districts: [district(floterialKey)], geometry: [geometry(floterialKey)] },
          expand: { meta: stageMeta('s04-expand'), districts: [district(floterialKey)] },
        }),
      ),
    );
    const rows = combineRows(out.states);
    const shapes = out.geometry.get('ZZ') ?? [];
    const check = integrityCheck(rows, new Map(shapes.map((g) => [g.source_key, g])));
    expect(check.passed).toBe(false);
    expect(check.detail).toContain(`duplicate.districts=1 (${floterialKey})`);
  });
});

const CHIEF = 'president-of-the-united-states';
const NEXT = '2028-11-07';
const LAST = '2024-11-05';

/** A contest of the fixture President's office in ZZ, before any result. */
function contest(date: string, extra: Partial<BElectorContest> = {}): BElectorContest {
  return {
    source_key: `${CHIEF}|${date}|ZZ`,
    office_key: CHIEF,
    election_key: `${CHIEF}|${date}|general|`,
    election_date: date,
    state: 'ZZ',
    unit: 'state',
    allocation: 'statewide',
    electoral_votes: 5,
    total_votes: null,
    winner_votes: null,
    margin_votes: null,
    candidates: null,
    certified: false,
    ballot_tracks: null,
    source_url: null,
    checked_at: null,
    field_meta: { electoral_votes: proof() },
    ...extra,
  };
}

/** A contest as stage 7 writes it with its popular and electoral figures. */
function result(date: string, extra: Partial<BElectorContest> = {}): BElectorContest {
  return contest(date, {
    election_key: null,
    total_votes: 1000,
    winner_votes: 600,
    margin_votes: 250,
    candidates: [
      { name: 'Fixture Candidate One', party: null, votes: 600, electoral_votes: 5, winner: true },
      { name: 'Fixture Candidate Two', party: null, votes: 350, electoral_votes: 0, winner: false },
    ],
    certified: true,
    source_url: 'https://example.test/fixture/electoral-results',
    checked_at: '2026-11-20T00:00:00.000Z',
    field_meta: { candidates: proof() },
    ...extra,
  });
}

function nationInputs(
  contests: readonly BElectorContest[],
  results: readonly BElectorContest[],
  extra: { [K in keyof StateInputs]?: Partial<StateInputs[K]> } = {},
): NationInputs {
  return {
    ...stateInputs({
      state: 'US',
      fips: null,
      base: {
        meta: stageMeta('s01-base', 'US'),
        jurisdictions: [jurisdiction('nation:US', { kind: 'nation', state: 'US' })],
        districts: [district('nation:US', { jurisdiction_key: 'nation:US', level: 'federal' })],
        geometry: [geometry('nation:US')],
      },
      known: {
        meta: stageMeta('s02-known', 'US'),
        offices: [
          office(CHIEF, {
            jurisdiction_key: 'nation:US',
            district_key: 'nation:US',
            office_type_id: 'us-president',
          }),
        ],
        elections: [election(CHIEF, NEXT, { turnout_class: 'presidential_general' })],
        people: [person('uspres:900001')],
        officeholders: [holder(CHIEF, 'uspres:900001')],
      },
      ...extra,
    }),
    electorContests: contests,
    electorResults: {
      meta: results.length === 0 ? null : stageMeta('s07-results', 'US'),
      rows: results,
    },
  };
}

describe('the nation', () => {
  it('elector contests are bundled with their results', () => {
    const conflicted = result(LAST, {
      source_key: `${CHIEF}|${LAST}|YY`,
      state: 'YY',
      field_meta: {
        candidates: proof({
          conflict: [
            {
              value: 'Fixture Candidate Two',
              source_url: 'https://example.test/fixture/archives',
              quote: null,
              checked_at: '2026-11-20T00:00:00.000Z',
            },
          ],
        }),
      },
    });
    const out = assemble({
      ...inputs(stateInputs()),
      nation: nationInputs([contest(NEXT)], [result(NEXT), result(LAST), conflicted]),
    });
    expect(out.electorContests.map((c) => c.source_key)).toEqual([
      `${CHIEF}|${LAST}|YY`,
      `${CHIEF}|${LAST}|ZZ`,
      `${CHIEF}|${NEXT}|ZZ`,
    ]);
    const next = out.electorContests.find((c) => c.election_date === NEXT);
    // Stage 2's contest keeps its election, electors and their proof; the result fills the rest.
    expect(next).toMatchObject({
      election_key: `${CHIEF}|${NEXT}|general|`,
      electoral_votes: 5,
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 250,
      certified: true,
      source_url: 'https://example.test/fixture/electoral-results',
    });
    expect(Object.keys(next?.field_meta ?? {}).sort()).toEqual(['candidates', 'electoral_votes']);
    expect(next?.candidates?.map((c) => c.name)).toEqual([
      'Fixture Candidate One',
      'Fixture Candidate Two',
    ]);
    // A past election's contest comes from stage 7 alone, with no election row.
    expect(out.electorContests.find((c) => c.source_key === `${CHIEF}|${LAST}|ZZ`)).toEqual(
      result(LAST),
    );
    const nation = out.states.find((s) => s.state === 'US');
    expect(nation?.counts).toMatchObject({
      nation_offices: 1,
      elector_contests: 3,
      elector_results: 3,
      elector_conflicts: 1,
    });
  });

  it('the nation comes after the states with its own geometry and no person twice', () => {
    const out = assemble({
      ...inputs(stateInputs({ known: { people: [person('uspres:900001')] } })),
      nation: nationInputs([contest(NEXT)], []),
    });
    expect(out.states.map((s) => s.state)).toEqual(['ZZ', 'US']);
    expect(out.geometry.get('US')?.map((g) => g.source_key)).toEqual(['nation:US']);
    const rows = combineRows(out.states);
    expect(rows.people.filter((p) => p.source_key === 'uspres:900001')).toHaveLength(1);
    expect(rows.offices.map((o) => o.slug)).toContain(CHIEF);
    expect(rows.jurisdictions.map((j) => j.source_key)).toContain('nation:US');
    expect(out.electorContests).toEqual([contest(NEXT)]);
  });

  it('without a nation there is no elector contest', () => {
    const out = assemble(inputs(stateInputs()));
    expect(out.electorContests).toEqual([]);
    expect(out.states.map((s) => s.state)).toEqual(['ZZ']);
  });
});

describe('mergeElectorContests', () => {
  it('counts the results and the contests whose candidates conflict', () => {
    const merged = mergeElectorContests([contest(NEXT)], []);
    expect(merged).toEqual({ rows: [contest(NEXT)], results: 0, conflicts: 0 });
  });
});

// B-parties (D-944): every fixture name, URL and party below is made up for the tests.
const REGISTER: PartiesFile = {
  aliases: { democratic: ['dem', 'democrat', 'democratic'], independent: ['ind', 'independent'] },
  nonpartisan: ['nonpartisan'],
  names: {
    democratic: {
      name: 'Fixture Democratic Party',
      source_url: 'https://example.test/zz/recognised-parties',
      quote: 'Fixture Democratic Party',
      retrieved_on: '2026-11-20',
    },
  },
};
const PEOPLE_FINISHED = '2026-11-25T10:00:00.000Z';
const FETCHED = '2026-11-24T08:00:00.000Z';
const RESULTS_URL = 'https://example.test/zz/certified-results';
const LIST_URL = 'https://example.test/zz/candidate-list';

function resultRow(slug: string, party: string | null): BResult {
  return {
    source_key: `${slug}|2024-11-05|general|`,
    office_key: slug,
    election_key: null,
    election_date: '2024-11-05',
    kind: 'general',
    party: null,
    turnout_class: 'presidential_general',
    total_votes: 10,
    winner_votes: 6,
    margin_votes: 2,
    contested: true,
    candidates: [
      { name: 'Fixture Winner', party, votes: 6, winner: true },
      { name: 'Fixture Runner', party: 'independent', votes: 4, winner: false },
    ],
    certified: true,
    source_url: RESULTS_URL,
    checked_at: '2026-11-01T00:00:00.000Z',
    yes_votes: null,
    no_votes: null,
    retained: null,
    takes_office_on: null,
    takes_office_basis: null,
  };
}

function filingRow(party: string): BFiling {
  return {
    source_key: 'zz-list|fixture-1',
    filing_key: 'zz-list|fixture-1',
    source: 'zz-list',
    state: 'ZZ',
    election_kind: 'general',
    office_hint: null,
    raw: fixtureFilingRow({ party }),
  };
}

function snapshot(partyLabels: string[]): SourceSnapshot {
  return {
    source: 'zz-list',
    state: 'ZZ',
    snapshot: 'full',
    url: LIST_URL,
    fetched_at: FETCHED,
    rows: 1,
    rows_sha256: 'd'.repeat(64),
    parse_errors: 0,
    raw_key: 'raw/filings/zz-list/fixture',
    raw_sha256: 'e'.repeat(64),
    etag: null,
    last_modified: null,
    party_labels: partyLabels,
    status_labels: [],
    run_id: 'fixture-run',
  };
}

/** A ZZ state with a person's party, a result candidate's party and a filing's party, and the labels its sources printed. */
function partyState(): { input: StateInputs; filings: BFiling[] } {
  const filings = [filingRow('working_families')];
  const list = snapshot(['Working Families Party', 'Nonpartisan']);
  const input: StateInputs = {
    ...stateInputs({
      known: { people: [person('openstates:zz-1', { party: 'democratic' })] },
      people: {
        meta: stageMeta('s09-people', 'ZZ', { finished_at: PEOPLE_FINISHED }),
        party_labels: [
          { key: 'democratic', label: 'Democrat', source_url: LIST_URL, rank: 0 },
          { key: 'constitution', label: 'CONSTITUTION', source_url: RESULTS_URL, rank: 1 },
          { key: 'constitution', label: 'Constitution', source_url: null, rank: 0 },
        ],
      },
    }),
    results: {
      meta: stageMeta('s07-results'),
      results: [resultRow('zz-commission', 'constitution')],
    },
    filings: {
      sources: [
        {
          snapshot: list,
          rows: filings,
          readAt: list.fetched_at,
          proven: { complete: true, incomplete: null, unstated: [] },
        },
      ],
      facts: [],
      failures: [],
    },
  };
  return { input, filings };
}

describe('parties', () => {
  it('a stage 9 person keeps the proof of their party', () => {
    const proven = person('openstates:zz-1', {
      party: 'democratic',
      field_meta: { party: proof({ confidence: 'high', second_source_url: LIST_URL }) },
    });
    const out = assemble(
      inputs(
        stateInputs({
          known: { people: [person('openstates:zz-1', { party: 'democratic' })] },
          people: { people: [proven] },
        }),
      ),
    );
    expect(out.states[0]?.rows.people[0]?.field_meta?.party).toEqual(proven.field_meta?.party);
  });

  it('parties rows cover every key', () => {
    const { input, filings } = partyState();
    const rows = combineRows(assemble(inputs(input)).states);
    const keys = partyKeys(rows, filings);
    // independent is a label kind, never a party row.
    expect([...keys].sort()).toEqual(['constitution', 'democratic', 'working_families']);
    const built = partyRows(keys, REGISTER, statePartyLabels(input, REGISTER));
    expect(built.missing).toEqual([]);
    expect(built.parties).toEqual([
      {
        source_key: 'constitution',
        key: 'constitution',
        name: 'CONSTITUTION',
        source_url: RESULTS_URL,
        checked_at: PEOPLE_FINISHED,
      },
      {
        source_key: 'democratic',
        key: 'democratic',
        name: 'Fixture Democratic Party',
        source_url: 'https://example.test/zz/recognised-parties',
        checked_at: '2026-11-20T00:00:00.000Z',
      },
      {
        source_key: 'working_families',
        key: 'working_families',
        name: 'Working Families Party',
        source_url: LIST_URL,
        checked_at: FETCHED,
      },
    ]);
    for (const row of built.parties) expect(BPartySchema.safeParse(row).success).toBe(true);
  });

  it('a register name beats a label', () => {
    const labels = [
      { key: 'democratic', label: 'Democrat', source_url: LIST_URL, rank: 0, checked_at: FETCHED },
    ];
    const built = partyRows(new Set(['democratic']), REGISTER, labels);
    expect(built.parties.map((row) => row.name)).toEqual(['Fixture Democratic Party']);
    // Without the register entry the filings label is the name.
    expect(partyRows(new Set(['democratic']), { names: {} }, labels).parties).toEqual([
      {
        source_key: 'democratic',
        key: 'democratic',
        name: 'Democrat',
        source_url: LIST_URL,
        checked_at: FETCHED,
      },
    ]);
  });

  it('a key with no sourced name is left out and listed as missing', () => {
    // A label with no source, and one whose source is not https, name nothing.
    const labels = [
      { key: 'reform', label: 'Reform', source_url: null, rank: 0, checked_at: FETCHED },
      {
        key: 'reform',
        label: 'Reform',
        source_url: 'http://example.test/zz',
        rank: 1,
        checked_at: FETCHED,
      },
    ];
    expect(partyRows(new Set(['reform']), { names: {} }, labels)).toEqual({
      parties: [],
      missing: ['reform'],
    });
  });

  it('the newest read of the winning label dates the row', () => {
    const label = { key: 'reform', label: 'Reform Party', source_url: LIST_URL, rank: 0 };
    const built = partyRows(new Set(['reform']), { names: {} }, [
      { ...label, checked_at: '2026-11-01T00:00:00.000Z' },
      { ...label, checked_at: '2026-11-03T00:00:00.000Z' },
      { ...label, label: 'Reform', rank: 2, checked_at: '2026-11-09T00:00:00.000Z' },
    ]);
    expect(built.parties[0]).toMatchObject({
      name: 'Reform Party',
      checked_at: '2026-11-03T00:00:00.000Z',
    });
  });

  it("stage 9's labels are dated by that output's run; a filing label meaning no party gives none", () => {
    const { input } = partyState();
    const withoutRun = { ...input, people: { ...input.people, meta: null } };
    // stateInputs() carries no filings.
    expect(statePartyLabels({ ...stateInputs(), people: withoutRun.people }, REGISTER)).toEqual([]);
    expect(statePartyLabels(withoutRun, REGISTER)).toEqual([
      {
        key: 'working_families',
        label: 'Working Families Party',
        source_url: LIST_URL,
        rank: 0,
        checked_at: FETCHED,
      },
    ]);
  });
});

describe('district registrations', () => {
  function registration(district: string, asOf: string) {
    return {
      source_key: `${district}|${asOf}|eavs`,
      district_key: district,
      as_of: asOf,
      registered: 100,
      active: null,
      basis: 'eavs' as const,
      source_url: 'https://example.test/zz/registration',
      quote: null,
      checked_at: '2026-11-01T00:00:00.000Z',
    };
  }

  function withRegistrations(
    districts: readonly string[],
    rows: readonly ReturnType<typeof registration>[],
  ): StateInputs {
    return {
      ...stateInputs({
        base: {
          jurisdictions: [jurisdiction('state:ZZ', { kind: 'state' })],
          districts: districts.map((key) => district(key)),
          geometry: districts.map((key) => geometry(key)),
        },
      }),
      registration: {
        meta: stageMeta('s07-registration'),
        district_registrations: rows,
        coverage: [],
      },
    };
  }

  it("the stage's rows are assembled, sorted by key", () => {
    const out = assemble(
      inputs(
        withRegistrations(
          ['tiger:state:99', 'tiger:county:99001'],
          [
            registration('tiger:county:99001', '2024-11-05'),
            registration('tiger:county:99001', '2022-11-08'),
          ],
        ),
      ),
    );
    expect(out.states[0]?.rows.district_registrations?.map((row) => row.source_key)).toEqual([
      'tiger:county:99001|2022-11-08|eavs',
      'tiger:county:99001|2024-11-05|eavs',
    ]);
    const rows = combineRows(out.states);
    expect(rows.district_registrations).toHaveLength(2);
    expect(
      integrityCheck(
        rows,
        new Map(rows.districts.map((d) => [d.source_key, geometry(d.source_key)])),
      ).passed,
    ).toBe(true);
  });

  it('a registration row whose district is absent fails integrity', () => {
    const out = assemble(
      inputs(
        withRegistrations(['tiger:state:99'], [registration('tiger:county:99001', '2024-11-05')]),
      ),
    );
    const rows = combineRows(out.states);
    const check = integrityCheck(
      rows,
      new Map(rows.districts.map((d) => [d.source_key, geometry(d.source_key)])),
    );
    expect(check.passed).toBe(false);
    expect(check.detail).toContain('district_registrations.district_key=1');
  });

  it('a state with no registration output has none', () => {
    const out = assemble(inputs(stateInputs()));
    expect(out.states[0]?.rows.district_registrations).toEqual([]);
  });
});

describe('derived facts', () => {
  it('rechecks cached derived cohorts against current office capacity without trimming winners', () => {
    const key = 'zz-fixture-one';
    const other = 'zz-fixture-two';
    const rows = [
      holder(key, 'result:zz1:one'),
      holder(key, 'result:zz1:two'),
      holder(other, 'result:zz2:one'),
      holder(other, 'result:zz2:two'),
    ];
    const [state] = assemble(
      inputs({
        ...stateInputs({
          expand: { offices: [office(key, { seats: 1 }), office(other, { seats: 2 })] },
        }),
        derive: {
          meta: stageMeta('s10-derive'),
          officeholders: rows,
          people: rows.map((r) => person(r.person_key)),
          person_aliases: rows.map((r) => ({
            source_key: r.person_key + '|Fixture',
            person_key: r.person_key,
            alias: 'Fixture',
          })),
          facts: [],
        },
      }),
    ).states;
    expect(state?.rows.officeholders).toEqual(rows.slice(2));
    expect(state?.rows.people.map((p) => p.source_key)).toEqual(
      rows.slice(2).map((r) => r.person_key),
    );
    expect(state?.rows.person_aliases.map((p) => p.person_key)).toEqual(
      rows.slice(2).map((r) => r.person_key),
    );
    expect(state?.counts).toMatchObject({ derived_over_seats: 2, derived_holder_superseded: 0 });
  });
  it('derived holders and facts are assembled with origin s10-derive', () => {
    const open = 'zz-fixture-open-seat';
    const held = 'zz-fixture-held-seat';
    const finished = '2027-03-19T06:00:00.000Z';
    const derivedKey = `result:${open}:pat rivera`;
    const winner = person(derivedKey, {
      name: 'Pat Rivera',
      origin: { created_by: 'bundle', key: derivedKey, datasets: ['zz-results'] },
    });
    const sourced = holder(held, 'legistar:fixtureville:7', { since: '2025-01-01' });
    const listed = holder(held, 'legistar:fixtureville:8');
    const derivedProof = {
      source_url: 'https://example.test/zz/candidates',
      quote: null,
      confidence: 'low' as const,
      checked_at: finished,
      derived: { rule: 'no_filing_after_close' as const, inputs: [`${held}|2027-11-02|general|`] },
    };
    const holderFact = (key: string, field: string, value: boolean | string) => ({
      table: 'officeholders' as const,
      key,
      field,
      value,
      evidence: {
        kind: 'dataset' as const,
        value,
        source_url: derivedProof.source_url,
        quote: null,
        rule_citation: null,
        checked_at: finished,
      },
      origin: 's10-derive' as const,
    });
    const vacancy = {
      table: 'offices' as const,
      key: open,
      field: 'vacant_seats_up_next',
      value: 1,
      evidence: {
        kind: 'dataset' as const,
        value: 1,
        source_url: 'https://webapi.legistar.com/v1/fixtureville/Bodies/7/OfficeRecords',
        quote: 'Vacant, Council Member, 2027-02-01 to ',
        rule_citation: null,
        checked_at: finished,
      },
      origin: 's10-derive' as const,
    };
    const input: StateInputs = {
      ...stateInputs({
        expand: { meta: stageMeta('s04-expand'), offices: [office(open), office(held)] },
      }),
      local: {
        meta: stageMeta('s09-local'),
        people: [person('legistar:fixtureville:7'), person('legistar:fixtureville:8')],
        person_aliases: [],
        officeholders: [sourced, listed],
        facts: [],
        assets: [],
      },
      derive: {
        meta: stageMeta('s10-derive', 'ZZ', { finished_at: finished }),
        people: [winner, person(`result:${held}:dana fox`)],
        person_aliases: [
          { source_key: `${derivedKey}|Pat Rivera`, person_key: derivedKey, alias: 'Pat Rivera' },
        ],
        officeholders: [
          holder(open, derivedKey),
          // A sourced holder of the office keeps a derived one out.
          holder(held, `result:${held}:dana fox`),
        ],
        facts: [
          { ...holderFact(sourced.source_key, 'not_running', true), meta: derivedProof },
          { ...holderFact(sourced.source_key, 'term_limited', false), meta: derivedProof },
          { ...holderFact(sourced.source_key, 'term_end', '2031-01-06'), meta: derivedProof },
          {
            ...holderFact('zz-gone|legistar:fixtureville:9|', 'not_running', true),
            meta: derivedProof,
          },
          { ...vacancy, meta: { ...proof(), checked_at: finished } },
        ],
      },
      filings: {
        sources: [],
        failures: [],
        // Lists that flag no incumbent, one of them also worked out: neither is a fact of a source.
        facts: [sourced, listed].map((each) => ({
          ...holderFact(each.source_key, 'not_running', true),
          origin: 's08-filings' as const,
        })),
      },
    };
    const state = assemble(inputs(input)).states[0];
    expect(state?.rows.officeholders.map((row) => row.source_key)).toEqual([
      sourced.source_key,
      listed.source_key,
      `${open}|${derivedKey}|`,
    ]);
    expect(state?.rows.people.map((row) => row.source_key)).toContain(derivedKey);
    expect(state?.rows.people.map((row) => row.source_key)).not.toContain(
      `result:${held}:dana fox`,
    );
    expect(state?.rows.person_aliases.map((row) => row.alias)).toEqual(['Pat Rivera']);
    expect(state?.origins.get(`officeholders|${open}|${derivedKey}|`)).toEqual({
      origin: 's10-derive',
      finishedAt: finished,
    });
    expect(state?.origins.get(`people|${derivedKey}`)?.origin).toBe('s10-derive');
    expect(state?.counts['derived_holder_superseded']).toBe(1);
    // A holder's not_running, term_limited and computed term_end are set with their derived proof.
    const withFacts = state?.rows.officeholders.find(
      (row) => row.source_key === sourced.source_key,
    );
    expect(withFacts).toMatchObject({
      not_running: true,
      term_limited: false,
      term_end: '2031-01-06',
      field_meta: {
        not_running: derivedProof,
        term_limited: derivedProof,
        term_end: derivedProof,
      },
    });
    const untouched = state?.rows.officeholders.find((row) => row.source_key === listed.source_key);
    expect(untouched).toMatchObject({ not_running: null, field_meta: {} });
    // The office fact reaches the merge as an ordinary fact, with no stored proof of its own.
    expect(state?.facts).toEqual([vacancy]);
    expect(state?.counts['fact_row_missing']).toBe(1);
  });

  it('seats a winner compared with an older list beside the members of the list, while seats are free', () => {
    const slug = 'zz-fixture-council';
    const names = ['legistar:fixtureville:10', 'legistar:fixtureville:11'];
    const derivedKey = `result:${slug}:dana fox`;
    const runWith = (seats: number, results: string[], name = 'Dana Fox') =>
      assemble(
        inputs({
          ...stateInputs({ expand: { offices: [office(slug, { seats })] } }),
          local: {
            meta: stageMeta('s09-local'),
            people: names.map((key, i) =>
              person(key, { name: ['Avery Quinn', 'Robin Hale'][i] ?? key }),
            ),
            person_aliases: [],
            officeholders: names.map((key) => holder(slug, key)),
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive'),
            people: [person(derivedKey, { name })],
            person_aliases: [],
            officeholders: [
              holder(slug, derivedKey, {
                field_meta: {
                  person: proof({ derived: { rule: 'result_winner', inputs: results } }),
                },
              }),
            ],
            facts: [],
          },
        }),
      ).states[0];
    const vote = `${slug}|2026-11-03|general|`;
    const compared = [vote, `${slug}|${String(names[0])}|`];

    const beside = runWith(3, compared);
    expect(beside?.rows.officeholders.map((h) => h.person_key).sort()).toEqual([
      ...names,
      derivedKey,
    ]);
    expect(beside?.counts['derived_holder_superseded']).toBe(0);
    // No seat left, no older list named, or a member under the same name: the list stands alone.
    for (const out of [
      runWith(2, compared),
      runWith(3, [vote]),
      runWith(3, compared, 'Robin Hale'),
    ]) {
      expect(out?.rows.officeholders.map((h) => h.person_key).sort()).toEqual(names);
      expect(out?.counts['derived_holder_superseded']).toBe(1);
    }
  });

  it('replaces a stale sourced holder with a certified derived winner only when all four conditions hold', () => {
    const slug = 'zz-fixture-sheriff';
    const derivedKey = `result:${slug}:dana fox`;
    const staleSourced = holder(slug, 'legistar:fixtureville:10', {
      since: '2023-01-02',
      term_end: '2027-01-04',
      field_meta: { person: proof({ checked_at: '2026-12-20T06:00:00.000Z' }) },
    });
    const derivedWinner = holder(slug, derivedKey, {
      since: '2027-01-04',
      term_end: '2031-01-06',
    });

    const runWith = (
      sourcedRow: typeof staleSourced,
      derivedRow: typeof derivedWinner,
      today: string,
    ) =>
      assemble(
        inputs({
          ...stateInputs({ expand: { offices: [office(slug, { seats: 1 })] } }),
          local: {
            meta: stageMeta('s09-local'),
            people: [person('legistar:fixtureville:10')],
            person_aliases: [],
            officeholders: [sourcedRow],
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'ZZ', { finished_at: `${today}T06:00:00.000Z` }),
            people: [person(derivedKey, { name: 'Dana Fox' })],
            person_aliases: [],
            officeholders: [derivedRow],
            facts: [],
          },
        }),
        today,
      ).states[0];

    // All 4 conditions hold: replaces stale sourced holder.
    const replaced = runWith(staleSourced, derivedWinner, '2027-01-05');
    expect(replaced?.rows.officeholders.map((h) => h.person_key)).toEqual([derivedKey]);
    expect(replaced?.counts).toMatchObject({
      derived_replaced_sourced: 1,
      derived_holder_superseded: 0,
    });

    // (a) No cited handover date (since === null): sourced holder stays.
    const noHandover = runWith(staleSourced, { ...derivedWinner, since: null }, '2027-01-05');
    expect(noHandover?.rows.officeholders.map((h) => h.person_key)).toEqual([
      'legistar:fixtureville:10',
    ]);
    expect(noHandover?.counts['derived_holder_superseded']).toBe(1);

    // (b) Today before handover: sourced holder stays.
    const beforeHandover = runWith(staleSourced, derivedWinner, '2027-01-03');
    expect(beforeHandover?.rows.officeholders.map((h) => h.person_key)).toEqual([
      'legistar:fixtureville:10',
    ]);

    // (c) Sourced term not ended (since >= handover, term_end > handover): sourced holder stays.
    const activeTerm = runWith(
      { ...staleSourced, since: '2027-01-04', term_end: '2031-01-06' },
      derivedWinner,
      '2027-01-05',
    );
    expect(activeTerm?.rows.officeholders.map((h) => h.person_key)).toEqual([
      'legistar:fixtureville:10',
    ]);

    // (d) Newer official page checked on or after handover without term_ended_on wins.
    const newerPage = runWith(
      {
        ...staleSourced,
        field_meta: { person: proof({ checked_at: '2027-01-04T08:00:00.000Z' }) },
      },
      derivedWinner,
      '2027-01-05',
    );
    expect(newerPage?.rows.officeholders.map((h) => h.person_key)).toEqual([
      'legistar:fixtureville:10',
    ]);

    // (d2) The same page loses when stage 10 compared this very row with the certified result;
    // a row it did not see, such as a new name on the page, stays.
    const readAfter = {
      ...staleSourced,
      field_meta: { person: proof({ checked_at: '2027-01-04T08:00:00.000Z' }) },
    };
    const comparedWinner = (key: string) => ({
      ...derivedWinner,
      field_meta: {
        ...derivedWinner.field_meta,
        since: proof({ derived: { rule: 'result_winner', inputs: ['fixture-result', key] } }),
      },
    });
    expect(
      runWith(
        readAfter,
        comparedWinner(staleSourced.source_key),
        '2027-01-05',
      )?.rows.officeholders.map((h) => h.person_key),
    ).toEqual([derivedKey]);
    expect(
      runWith(
        readAfter,
        comparedWinner(`${slug}|another-person|`),
        '2027-01-05',
      )?.rows.officeholders.map((h) => h.person_key),
    ).toEqual(['legistar:fixtureville:10']);

    // (e) A holder marked term_ended_on <= today is replaced by the certified winner regardless
    // of when the old list was re-read.
    const endedProof = proof({ checked_at: '2027-01-20T06:00:00.000Z' });
    const heldFormer = {
      ...staleSourced,
      term_ended_on: '2027-01-04',
      field_meta: { person: endedProof, term_ended_on: endedProof },
    };
    const replacedDespiteFreshRead = runWith(heldFormer, derivedWinner, '2027-01-20');
    expect(replacedDespiteFreshRead?.rows.officeholders.map((h) => h.person_key)).toEqual([
      derivedKey,
    ]);
    expect(replacedDespiteFreshRead?.counts).toMatchObject({
      derived_replaced_sourced: 1,
      derived_holder_superseded: 0,
    });

    // (f) When the certified winner is the same person as a held holder, keep the sourced person
    // row (preserving photo and party) and clear term_ended_on instead of duplicating or dropping.
    const reelectedState = assemble(
      inputs({
        ...stateInputs({ expand: { offices: [office(slug, { seats: 1 })] } }),
        local: {
          meta: stageMeta('s09-local'),
          people: [
            person('legistar:fixtureville:10', {
              name: 'Dana Fox',
              first_name: 'Dana',
              last_name: 'Fox',
              party: 'Democratic',
              photo: {
                asset: 'photos/dana-fox.jpg',
                width: 400,
                height: 400,
                source_url: 'https://example.test/dana-fox.jpg',
                author: 'Fixture County',
                license: 'LicenseRef-PD-USGov',
                license_url: 'https://example.test/license',
                credit_text: 'Fixture County',
                modified: false,
                retrieved_at: '2026-12-01T00:00:00.000Z',
              },
            }),
          ],
          person_aliases: [],
          officeholders: [heldFormer],
          facts: [],
          assets: [],
        },
        derive: {
          meta: stageMeta('s10-derive', 'ZZ', { finished_at: '2027-01-20T06:00:00.000Z' }),
          people: [person(derivedKey, { name: 'Dana Fox', first_name: 'Dana', last_name: 'Fox' })],
          person_aliases: [],
          officeholders: [derivedWinner],
          facts: [],
        },
      }),
      '2027-01-20',
    ).states[0];
    expect(reelectedState?.rows.officeholders).toHaveLength(1);
    const reelectedHolder = reelectedState?.rows.officeholders[0];
    expect(reelectedHolder?.person_key).toBe('legistar:fixtureville:10');
    expect(reelectedHolder?.term_ended_on ?? null).toBeNull();
    expect(reelectedHolder?.field_meta['term_ended_on']).toBeUndefined();
    expect(reelectedHolder?.term_end).toBe('2031-01-06');
    const reelectedPerson = reelectedState?.rows.people.find(
      (p) => p.source_key === 'legistar:fixtureville:10',
    );
    expect(reelectedPerson?.party).toBe('Democratic');
    expect(reelectedPerson?.photo?.source_url).toBe('https://example.test/dana-fox.jpg');
  });

  it('applies s10-derive until facts to open a promoted sourced holder seat and clears term_ended_on', () => {
    const senSlug = 'zz-state-senate-district-4';
    const senPerson = person('openstates:ocd-person/zz-sen-4', {
      name: 'Morgan Reyes',
      first_name: 'Morgan',
      last_name: 'Reyes',
    });
    const endedProof = proof({ checked_at: '2027-01-04T06:00:00.000Z' });
    const senHolder = holder(senSlug, senPerson.source_key, {
      since: '2025-01-06',
      term_end: '2029-01-01',
      term_ended_on: '2027-01-01',
      field_meta: { person: endedProof, term_ended_on: endedProof },
    });
    const untilProof = {
      source_url: 'https://results.example.test/zz-governor/2026-11-03',
      quote:
        'Vacated ZZ State Senate District 4 on 2027-01-04 upon taking office as Governor of ZZ',
      confidence: 'low' as const,
      checked_at: '2027-01-04T06:00:00.000Z',
      rule_citation: 'State constitutional separation of powers and dual-office ban',
      derived: {
        rule: 'result_winner' as const,
        inputs: ['zz-governor|2026-11-03|general|', senHolder.source_key],
      },
    };
    const out = assemble(
      inputs({
        ...stateInputs({
          known: {
            offices: [office(senSlug, { office_type_id: 'state-senate', seats: 1 })],
            people: [senPerson],
            officeholders: [senHolder],
          },
        }),
        derive: {
          meta: stageMeta('s10-derive', 'ZZ', { finished_at: '2027-01-04T06:00:00.000Z' }),
          people: [],
          person_aliases: [],
          officeholders: [],
          facts: [
            {
              table: 'officeholders',
              key: senHolder.source_key,
              field: 'until',
              value: '2027-01-04',
              evidence: {
                kind: 'dataset',
                value: '2027-01-04',
                source_url: untilProof.source_url,
                quote: untilProof.quote,
                rule_citation: untilProof.rule_citation,
                checked_at: untilProof.checked_at,
              },
              origin: 's10-derive',
              meta: untilProof,
            },
          ],
        },
      }),
      '2027-01-04',
    ).states[0];

    expect(out?.rows.officeholders).toHaveLength(1);
    const updated = out?.rows.officeholders[0];
    expect(updated?.until).toBe('2027-01-04');
    expect(updated?.term_ended_on ?? null).toBeNull();
    expect(updated?.field_meta['term_ended_on']).toBeUndefined();
    expect(BOfficeholderSchema.safeParse(updated).success).toBe(true);
  });

  it('keeps held members on a multi-seat board when only partial derived winners are known', () => {
    const slug = 'zz-fixture-board-of-seven';
    const endedProof = proof({ checked_at: '2027-01-10T06:00:00.000Z' });
    const heldNames = [
      ['Alex', 'One'],
      ['Blair', 'Two'],
      ['Casey', 'Three'],
      ['Devon', 'Four'],
      ['Ellis', 'Five'],
      ['Finley', 'Six'],
      ['Gray', 'Seven'],
    ] as const;
    const heldPeople = heldNames.map(([first, last], idx) =>
      person(`roster:zz:${String(idx + 1)}`, {
        name: `${first} ${last}`,
        first_name: first,
        last_name: last,
      }),
    );
    const heldRows = heldPeople.map((p) =>
      holder(slug, p.source_key, {
        since: '2023-01-01',
        term_end: '2026-12-31',
        term_ended_on: '2026-12-31',
        field_meta: { person: endedProof, term_ended_on: endedProof },
      }),
    );

    const runBoard = (winners: readonly (readonly [string, string])[]) => {
      const derivedPeople = winners.map(([first, last]) =>
        person(`result:${slug}:${first.toLowerCase()} ${last.toLowerCase()}`, {
          name: `${first} ${last}`,
          first_name: first,
          last_name: last,
        }),
      );
      const derivedRows = derivedPeople.map((p) =>
        holder(slug, p.source_key, {
          since: '2027-01-01',
          term_end: '2030-12-31',
        }),
      );
      return assemble(
        inputs({
          ...stateInputs({ expand: { offices: [office(slug, { seats: 7 })] } }),
          local: {
            meta: stageMeta('s09-local'),
            people: heldPeople,
            person_aliases: [],
            officeholders: heldRows,
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'ZZ', { finished_at: '2027-01-12T06:00:00.000Z' }),
            people: derivedPeople,
            person_aliases: [],
            officeholders: derivedRows,
            facts: [],
          },
        }),
        '2027-01-12',
      ).states[0];
    };

    // 1. Board of 7 with 3 unlabeled new winners known: keep all 7 held members rather than shrinking to 3.
    const threeNew = runBoard([
      ['Harper', 'New'],
      ['Indigo', 'New'],
      ['Jules', 'New'],
    ]);
    expect(threeNew?.rows.officeholders).toHaveLength(7);
    expect(threeNew?.counts['derived_replaced_sourced'] ?? 0).toBe(0);
    expect(threeNew?.counts['derived_holder_superseded']).toBe(3);

    // 2. Board of 7 with 1 re-elected member known: keep all 7 names and clear term_ended_on on the re-elected member.
    const oneReelected = runBoard([['Alex', 'One']]);
    expect(oneReelected?.rows.officeholders).toHaveLength(7);
    const alexRow = oneReelected?.rows.officeholders.find((h) => h.person_key === 'roster:zz:1');
    expect(alexRow?.term_ended_on ?? null).toBeNull();
    expect(alexRow?.field_meta['term_ended_on']).toBeUndefined();
    expect(alexRow?.term_end).toBe('2030-12-31');
    const stillHeld =
      oneReelected?.rows.officeholders.filter((h) => h.person_key !== 'roster:zz:1') ?? [];
    expect(stillHeld).toHaveLength(6);
    expect(stillHeld.every((h) => h.term_ended_on === '2026-12-31')).toBe(true);

    // 3. Board of 7 with 3 re-elected members known: keep all 7 names (3 cleared + 4 held).
    const threeReelected = runBoard([
      ['Alex', 'One'],
      ['Blair', 'Two'],
      ['Casey', 'Three'],
    ]);
    expect(threeReelected?.rows.officeholders).toHaveLength(7);
    expect(
      threeReelected?.rows.officeholders.filter((h) => (h.term_ended_on ?? null) === null),
    ).toHaveLength(3);
    expect(
      threeReelected?.rows.officeholders.filter((h) => h.term_ended_on === '2026-12-31'),
    ).toHaveLength(4);

    // 4. Full cohort of 7 winners (3 re-elected + 4 new): replaces the 4 departed held members and seats all 7.
    const fullBoard = runBoard([
      ['Alex', 'One'],
      ['Blair', 'Two'],
      ['Casey', 'Three'],
      ['Harper', 'New'],
      ['Indigo', 'New'],
      ['Jules', 'New'],
      ['Kerry', 'New'],
    ]);
    expect(fullBoard?.rows.officeholders).toHaveLength(7);
    expect(fullBoard?.counts['derived_replaced_sourced']).toBe(4);
    expect(fullBoard?.rows.officeholders.every((h) => (h.term_ended_on ?? null) === null)).toBe(
      true,
    );
  });

  it('replaces only outgoing seats on a staggered board and uses the newest member start day', () => {
    const slug = 'zz-staggered-board';
    const oldProof = {
      person: {
        source_url: 'https://example.test/board',
        quote: 'Board member',
        confidence: 'medium' as const,
        checked_at: '2026-10-01T00:00:00.000Z',
      },
    };
    const sourcedPeople = [
      person('roster:zz:out-1', { name: 'Outgoing One', first_name: 'Outgoing', last_name: 'One' }),
      person('roster:zz:out-2', { name: 'Outgoing Two', first_name: 'Outgoing', last_name: 'Two' }),
      person('roster:zz:stay-1', {
        name: 'Continuing Appointee',
        first_name: 'Continuing',
        last_name: 'Appointee',
      }),
    ];
    const sourcedHolders = [
      holder(slug, 'roster:zz:out-1', {
        since: '2023-01-02',
        term_end: '2027-01-04',
        seat_up_next: true,
        field_meta: oldProof,
      }),
      holder(slug, 'roster:zz:out-2', {
        since: '2023-01-02',
        term_end: '2027-01-04',
        seat_up_next: true,
        field_meta: oldProof,
      }),
      holder(slug, 'roster:zz:stay-1', {
        since: '2025-07-01',
        term_end: '2029-01-01',
        seat_up_next: false,
        field_meta: oldProof,
      }),
    ];
    // Include an alphabetically-first older cohort row (`since: '2025-01-06'`) alongside two 2026
    // winners (`since: '2027-01-04'`) to confirm `claimFrom` uses the newest start day (`2027-01-04`).
    const derivedPeople = [
      person('result:zz:aaron-old', { name: 'Aaron Old', first_name: 'Aaron', last_name: 'Old' }),
      person('result:zz:zoe-one', { name: 'Zoe One', first_name: 'Zoe', last_name: 'One' }),
      person('result:zz:zoe-two', { name: 'Zoe Two', first_name: 'Zoe', last_name: 'Two' }),
    ];
    const derivedHolders = [
      holder(slug, 'result:zz:aaron-old', { since: '2025-01-06', term_end: '2029-01-01' }),
      holder(slug, 'result:zz:zoe-one', { since: '2027-01-04', term_end: '2031-01-06' }),
      holder(slug, 'result:zz:zoe-two', { since: '2027-01-04', term_end: '2031-01-06' }),
    ];
    const runAt = (today: string) =>
      assemble(
        inputs({
          ...stateInputs({ expand: { offices: [office(slug, { seats: 5 })] } }),
          local: {
            meta: stageMeta('s09-local'),
            people: sourcedPeople,
            person_aliases: [],
            officeholders: sourcedHolders,
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'ZZ', { finished_at: `${today}T06:00:00.000Z` }),
            people: derivedPeople,
            person_aliases: [],
            officeholders: derivedHolders,
            facts: [],
          },
        }),
        today,
      ).states[0];

    // Before 2027-01-04: does NOT trigger early using Aaron Old's 2025-01-06 start day.
    const before = runAt('2026-12-20');
    expect(before?.rows.officeholders.map((h) => h.person_key).sort()).toEqual([
      'roster:zz:out-1',
      'roster:zz:out-2',
      'roster:zz:stay-1',
    ]);

    // On 2027-01-04: replaces only the two outgoing seats, keeps the continuing appointee, and skips Aaron Old.
    const onHandover = runAt('2027-01-04');
    expect(onHandover?.rows.officeholders.map((h) => h.person_key).sort()).toEqual([
      'result:zz:zoe-one',
      'result:zz:zoe-two',
      'roster:zz:stay-1',
    ]);
    expect(onHandover?.counts['derived_replaced_sourced']).toBe(2);
  });

  it('stamps takes_office_on and takes_office_basis from derive.result_starts onto results', () => {
    const slug = 'zz-clerk';
    const resultKey = `${slug}|2026-11-03|general|`;
    const baseResult: BResult = {
      source_key: resultKey,
      office_key: slug,
      election_key: null,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [{ name: 'Dana Winner', party: null, votes: 600, winner: true }],
      certified: true,
      source_url: 'https://example.test/results',
      checked_at: '2026-12-15T00:00:00.000Z',
      takes_office_on: null,
      takes_office_basis: null,
    };
    const out = assemble(
      inputs({
        ...stateInputs({ expand: { offices: [office(slug)] } }),
        results: {
          meta: stageMeta('s07-results'),
          results: [baseResult],
        },
        derive: {
          meta: stageMeta('s10-derive', 'ZZ', { finished_at: '2026-12-20T06:00:00.000Z' }),
          people: [],
          person_aliases: [],
          officeholders: [],
          facts: [],
          result_starts: [
            {
              result_key: resultKey,
              takes_office_on: '2027-01-04',
              takes_office_basis: 'cited_term_start',
            },
          ],
        },
      }),
      '2026-12-20',
    ).states[0];
    expect(out?.rows.results).toEqual([
      expect.objectContaining({
        source_key: resultKey,
        takes_office_on: '2027-01-04',
        takes_office_basis: 'cited_term_start',
      }),
    ]);
  });
});

describe('finance report deadlines and campaign links', () => {
  const CHECKED = '2026-11-20T00:00:00.000Z';
  const STATUTE = 'https://example.test/zz/statutes/finance';

  function report(state: string, dueOn: string): BFinanceReportDeadline {
    const parts = {
      state,
      level: 'county' as const,
      election_date: '2026-11-03',
      election_kind: 'general' as const,
      rule_id: 'zz_pre_general_county',
      due_on: dueOn,
    };
    return BFinanceReportDeadlineSchema.parse({
      source_key: financeReportSourceKey(parts),
      ...parts,
      office_type_ids: null,
      name: 'Pre-General Report',
      period_start: null,
      period_end: null,
      filed_with: 'local_filing_officer',
      agency_name: 'County clerk',
      citation: 'ZZ Stat. 1-1',
      source_url: STATUTE,
      quote: 'Each candidate files a report ten days before the general election.',
      calendar_source_url: null,
      calendar_agrees: null,
      checked_at: CHECKED,
      field_meta: {},
    });
  }

  function link(subject: string, url: string): BCampaignLink {
    return BCampaignLinkSchema.parse({
      source_key: campaignLinkSourceKey(subject, 'website', url),
      subject_key: subject,
      kind: 'website',
      url,
      source_kind: 'fec_form1',
      source_url: 'https://example.test/zz/form1',
      reachable: true,
      checked_at: CHECKED,
      field_meta: {},
    });
  }

  function withStages(
    state: string,
    reports: readonly BFinanceReportDeadline[],
    links: readonly BCampaignLink[],
  ): StateInputs {
    return {
      ...stateInputs({ state }),
      financeReports: {
        meta: stageMeta('s05-finance-reports', state),
        finance_report_deadlines: reports,
      },
      campaignLinks: { meta: stageMeta('s08-campaign-links', state), campaign_links: links },
    };
  }

  it("both files carry each state's rows, sorted by key", () => {
    const zz = withStages(
      'ZZ',
      [report('ZZ', '2026-10-24'), report('ZZ', '2026-10-20')],
      [link('bioguide:Z000002', 'https://zz-campaign.example.test/')],
    );
    const yy = withStages(
      'YY',
      [report('YY', '2026-10-24')],
      [link('bioguide:Z000001', 'https://yy-campaign.example.test/')],
    );
    const out = assemble({ ...inputs(zz), states: [zz, yy] });
    expect(out.states[0]?.rows.finance_report_deadlines?.map((row) => row.due_on)).toEqual([
      '2026-10-20',
      '2026-10-24',
    ]);
    const rows = combineRows(out.states);
    expect(rows.finance_report_deadlines?.map((row) => row.source_key)).toEqual([
      'YY|county|2026-11-03|general|zz_pre_general_county|2026-10-24',
      'ZZ|county|2026-11-03|general|zz_pre_general_county|2026-10-20',
      'ZZ|county|2026-11-03|general|zz_pre_general_county|2026-10-24',
    ]);
    expect(rows.campaign_links?.map((row) => row.url)).toEqual([
      'https://yy-campaign.example.test/',
      'https://zz-campaign.example.test/',
    ]);
    for (const row of rows.finance_report_deadlines ?? []) {
      expect(BFinanceReportDeadlineSchema.safeParse(row).success).toBe(true);
    }
  });

  it('a link two states carry is written once', () => {
    const same = link('bioguide:Z000001', 'https://campaign.example.test/');
    const zz = withStages('ZZ', [], [same]);
    const yy = withStages('YY', [], [same]);
    const rows = combineRows(assemble({ ...inputs(zz), states: [zz, yy] }).states);
    expect(rows.campaign_links).toEqual([same]);
  });

  it('a state with no output of either stage has none', () => {
    const out = assemble(inputs(stateInputs()));
    expect(out.states[0]?.rows.finance_report_deadlines).toEqual([]);
    expect(out.states[0]?.rows.campaign_links).toEqual([]);
    expect(combineRows(out.states).campaign_links).toEqual([]);
  });
});

describe('the body-level record count', () => {
  const house = office('zz-house-1', { office_type_id: 'state-house' });
  const house2 = office('zz-house-2', { office_type_id: 'state-house' });
  const clerk = office('zz-county-clerk');
  const state = stateInputs({
    known: {
      offices: [house, house2, clerk],
      office_powers: [
        power('zz-house-1', 'rent-tenant-rules'),
        power('zz-house-2', 'rent-tenant-rules'),
      ],
    },
  });
  const records: NonNullable<BundleInputs['records']> = {
    today: '2026-12-16',
    bodies: [
      {
        source_key: 'zz-house',
        state: 'ZZ',
        office_type_ids: ['state-house'],
        jurisdiction_key: null,
        sort: 1,
      },
    ],
    rollCalls: [
      { bodyKey: 'zz-house', date: '2026-03-01', measureKey: 'm-rent' },
      { bodyKey: 'zz-house', date: '2026-03-02', measureKey: 'm-rent' },
      { bodyKey: 'zz-house', date: '2023-03-02', measureKey: 'm-rent' },
    ],
    labels: [{ measureKey: 'm-rent', issueId: 'rent-housing', withdrawn: false }],
  };
  const powers = [{ id: 'rent-tenant-rules', issues: ['rent-housing'] }];

  it('sets record_activity on every seat of a body with records, and on no other office', () => {
    const out = assemble({ ...inputs(state), records, powers });
    const offices = out.states[0]?.rows.offices ?? [];
    expect(offices.map((row) => [row.slug, row.record_activity])).toEqual([
      ['zz-house-1', 2],
      ['zz-house-2', 2],
      ['zz-county-clerk', undefined],
    ]);
    expect(Object.hasOwn(offices[2] ?? {}, 'record_activity')).toBe(false);
  });

  it('without a records output no office carries a count', () => {
    for (const without of [{ ...inputs(state) }, { ...inputs(state), records: null, powers }]) {
      const offices = assemble(without).states[0]?.rows.offices ?? [];
      expect(offices.some((row) => Object.hasOwn(row, 'record_activity'))).toBe(false);
    }
  });
});

describe('assemble verified holder changes and unknown-size board protection', () => {
  it('removes a stale sourced holder superseded by a verified special winner (Mississippi House 70) and verified vacancy across Dec 31, Jan 2, Jan 6', () => {
    const house70 = office('ms-house-70', {
      title: 'Mississippi House District 70',
      office_type_id: 'state-house',
      district_key: 'tiger:sldl:28070',
      seats: 1,
    });
    const senate45 = office('ms-senate-45', {
      title: 'Mississippi Senate District 45',
      office_type_id: 'state-senate',
      district_key: 'tiger:sldu:28045',
      seats: 1,
    });
    const staleRep = person('openstates:ms-old-70', {
      name: 'Taylor Predecessor',
      first_name: 'Taylor',
      last_name: 'Predecessor',
    });
    const staleRepHolder = holder(house70.slug, staleRep.source_key, {
      since: '2024-01-02',
      term_end: '2028-01-04',
      field_meta: { person: proof({ checked_at: '2026-12-28T05:00:00.000Z' }) },
    });
    const staleSen = person('openstates:ms-old-45', {
      name: 'Morgan Departed',
      first_name: 'Morgan',
      last_name: 'Departed',
    });
    const staleSenHolder = holder(senate45.slug, staleSen.source_key, {
      since: '2024-01-02',
      term_end: '2028-01-04',
      field_meta: { person: proof({ checked_at: '2026-12-28T05:00:00.000Z' }) },
    });

    const changes: VerifiedHolderChangeEntry[] = [
      {
        id: 'ms-fixture-house-70-winner',
        state: 'MS',
        kind: 'special_winner',
        office_type_id: 'state-house',
        district_key: 'tiger:sldl:28070',
        seat_label: null,
        holder_name: 'Jordan Specialwinner',
        party: null,
        effective_on: '2026-12-09',
        term_end: '2028-01-04',
        until: null,
        source_url: 'https://example.gov/ms/runoff',
        quote: 'Certified special runoff winner for Mississippi House District 70.',
        rule_citation: 'Miss. Code Ann. 23-15-851',
        verified_on: '2026-12-27',
        next_look: '2027-01-15',
        notes: null,
      },
      {
        id: 'ms-fixture-senate-45-vacancy',
        state: 'MS',
        kind: 'vacancy',
        office_type_id: 'state-senate',
        district_key: 'tiger:sldu:28045',
        seat_label: null,
        holder_name: null,
        party: null,
        effective_on: '2027-01-02',
        term_end: null,
        until: null,
        source_url: 'https://example.gov/ms/senate-vacancy',
        quote: 'Seat declared vacant effective January 2, 2027.',
        rule_citation: 'Miss. Code Ann. 23-15-851',
        verified_on: '2026-12-27',
        next_look: '2027-01-15',
        notes: null,
      },
    ];

    const runDay = (day: string) => {
      const sourced = [staleRepHolder, staleSenHolder];
      const sourcedPeople = new Map([
        [staleRep.source_key, staleRep],
        [staleSen.source_key, staleSen],
      ]);
      const prepared = prepareVerifiedHolderChanges({
        state: 'MS',
        today: day,
        offices: [house70, senate45],
        officeRefs: [],
        sourced,
        changes,
      });
      const merged = mergeVerifiedHolderPlacements({
        today: day,
        placements: prepared.activePlacements,
        sourced: prepared.sourced,
        sourcedPeople,
        derivedPeople: [],
        derivedAliases: [],
        derivedHolders: [],
      });
      const assembled = assemble(
        inputs({
          ...stateInputs({
            state: 'MS',
            expand: { offices: [house70, senate45] },
          }),
          people: {
            meta: stageMeta('s09-people', 'MS'),
            people: [staleRep, staleSen],
            person_aliases: [],
            officeholders: sourced,
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'MS'),
            people: merged.people,
            person_aliases: merged.aliases,
            officeholders: merged.officeholders,
            facts: [],
            superseded_sourced: prepared.supersededSourcedKeys.map((holder_key) => ({
              holder_key,
            })),
          },
        }),
        day,
      );
      return assembled.states[0]?.rows.officeholders ?? [];
    };

    // On Dec 31: House 70 already has the special winner (old rep removed); Senate 45 vacancy has not begun yet.
    expect(runDay('2026-12-31').map((h) => [h.office_key, h.person_key])).toEqual([
      ['ms-senate-45', 'openstates:ms-old-45'],
      ['ms-house-70', 'verified:ms-house-70:jordan specialwinner'],
    ]);
    // On Jan 2 and Jan 6: House 70 keeps the special winner and Senate 45 is empty.
    for (const day of ['2027-01-02', '2027-01-06']) {
      expect(runDay(day).map((h) => [h.office_key, h.person_key])).toEqual([
        ['ms-house-70', 'verified:ms-house-70:jordan specialwinner'],
      ]);
    }
  });

  it('never clears a board with seat_count_known false when a derived winner arrives', () => {
    const board = office('zz-council-unknown', {
      seats: 1,
      seat_count_known: false,
      placeholder: false,
    });
    const sitting = [person('p1'), person('p2'), person('p3')];
    const sittingHolders = sitting.map((p) =>
      holder(board.slug, p.source_key, {
        since: null,
        term_end: '2027-01-01',
        field_meta: { person: proof({ checked_at: '2026-12-20T05:00:00.000Z' }) },
      }),
    );
    const winner = person('result:zz-council-unknown:alex winner', {
      name: 'Alex Winner',
      first_name: 'Alex',
      last_name: 'Winner',
    });
    const derivedWinner = holder(board.slug, winner.source_key, {
      since: '2027-01-01',
      term_end: '2031-01-01',
    });

    const out = assemble(
      inputs({
        ...stateInputs({ state: 'ZZ', expand: { offices: [board] } }),
        local: {
          meta: stageMeta('s09-local', 'ZZ'),
          people: sitting,
          person_aliases: [],
          officeholders: sittingHolders,
          facts: [],
          assets: [],
        },
        derive: {
          meta: stageMeta('s10-derive', 'ZZ'),
          people: [winner],
          person_aliases: [],
          officeholders: [derivedWinner],
          facts: [],
        },
      }),
      '2027-01-02',
    );
    expect(out.states[0]?.rows.officeholders.map((h) => h.person_key)).toEqual(['p1', 'p2', 'p3']);
  });

  it('protects a sitting holder whose printed term end is strictly after the derived winner start, while allowing replacement when term end is on or before start', () => {
    const slug = 'zz-fixture-mayor';
    const sitting = person('roster:zz:old-oak', {
      name: 'Old Oak',
      first_name: 'Old',
      last_name: 'Oak',
    });
    const winner = person(`result:${slug}:win wood`, {
      name: 'Win Wood',
      first_name: 'Win',
      last_name: 'Wood',
    });
    const runWithEnd = (termEnd: string) =>
      assemble(
        inputs({
          ...stateInputs({ expand: { offices: [office(slug, { seats: 1, term_years: 4 })] } }),
          local: {
            meta: stageMeta('s09-local'),
            people: [sitting],
            person_aliases: [],
            officeholders: [
              holder(slug, sitting.source_key, {
                since: null,
                term_end: termEnd,
                field_meta: { person: proof({ checked_at: '2023-12-20T06:00:00.000Z' }) },
              }),
            ],
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'ZZ', { finished_at: '2026-12-28T06:00:00.000Z' }),
            people: [winner],
            person_aliases: [],
            officeholders: [
              holder(slug, winner.source_key, {
                since: '2024-01-01',
                term_end: '2028-01-01',
              }),
            ],
            facts: [],
          },
        }),
        '2026-12-28',
      ).states[0];

    expect(runWithEnd('2028-01-01')?.rows.officeholders.map((h) => h.person_key)).toEqual([
      sitting.source_key,
    ]);
    for (const oldEnd of ['2023-12-31', '2024-01-01']) {
      expect(runWithEnd(oldEnd)?.rows.officeholders.map((h) => h.person_key)).toEqual([
        winner.source_key,
      ]);
    }
  });
});

describe('Congress turnover and partial-board election end-to-end assembly', () => {
  const JAN_3: TermStartRule = { month: 1, day: 3, nth_weekday: null, year_offset: 1 };
  const JAN_4: TermStartRule = {
    month: 1,
    day: null,
    nth_weekday: { n: 1, weekday: 'mon' },
    year_offset: 1,
  };
  const WINDOW_RULE: TermStartRule = {
    kind: 'window',
    not_before: { kind: 'days_after_election', days: 3 },
    not_after: { kind: 'days_after_election', days: 40 },
  };

  function makeVote(
    slug: string,
    date: string,
    winners: readonly string[],
    losers: readonly string[] = [],
    ward = '',
  ): BResult {
    return {
      source_key: `${slug}|${date}|general|${ward}`,
      office_key: slug,
      election_key: null,
      election_date: date,
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 1000,
      winner_votes: 600,
      margin_votes: 200,
      contested: losers.length > 0,
      candidates: [
        ...winners.map((name, i) => ({ name, party: null, votes: 600 - i, winner: true })),
        ...losers.map((name, i) => ({ name, party: null, votes: 300 - i, winner: false })),
      ],
      certified: true,
      source_url: 'https://example.test/zz/results',
      checked_at: `${date.slice(0, 4)}-12-10T00:00:00.000Z`,
      yes_votes: null,
      no_votes: null,
      retained: null,
      takes_office_on: null,
      takes_office_basis: null,
    };
  }

  function makePerson(key: string, name: string) {
    const parts = name.split(' ');
    return person(key, {
      name,
      first_name: parts[0] ?? name,
      last_name: parts.at(-1) ?? null,
    });
  }

  function runBoard(input: {
    readonly today: string;
    readonly officeRow: ReturnType<typeof office>;
    readonly rule: TermStartRule;
    readonly sourcedRows: readonly {
      readonly name: string;
      readonly since?: string | null;
      readonly termEnd?: string | null;
      readonly termEndedOn?: string;
      readonly checkedAt?: string;
    }[];
    readonly results: readonly BResult[];
    readonly baselineNames?: readonly string[];
    readonly baselinePeriod?: string;
    readonly listedDay?: string | null;
    readonly withLaterVote?: boolean;
  }) {
    const { officeRow, today, rule } = input;
    const people = input.sourcedRows.map((row, idx) =>
      makePerson(`roster:${officeRow.slug}:${String(idx)}`, row.name),
    );
    const holders = input.sourcedRows.map((row, idx) => {
      const checkedAt = row.checkedAt ?? `${today}T05:00:00.000Z`;
      const pKey = people[idx]?.source_key ?? '';
      return holder(officeRow.slug, pKey, {
        source_key: `${officeRow.slug}|${pKey}|`,
        since: row.since ?? null,
        term_end: row.termEnd ?? null,
        ...(row.termEndedOn !== undefined ? { term_ended_on: row.termEndedOn } : {}),
        field_meta: {
          person: proof({ checked_at: checkedAt }),
          ...(row.termEndedOn !== undefined
            ? { term_ended_on: proof({ checked_at: checkedAt }) }
            : {}),
        },
      });
    });
    const termStarts = new Map<string, TermStartRule>([[officeRow.slug, rule]]);
    const baseline =
      input.baselineNames === undefined
        ? undefined
        : new Map<string, ReadonlySet<string>>([
            [officeRow.slug, new Set(input.baselineNames.map((n) => n.toLowerCase()))],
          ]);

    let activeHolders = holders;
    let laterVoteRows: ReturnType<typeof holdListsOlderThanVote>['rows'] = [];
    let turnoverEvidence: Map<string, { readonly printedDate: string }> | undefined;
    if (input.withLaterVote === true) {
      const afterVote = holdListsOlderThanVote({
        state: 'ZZ',
        today,
        offices: [officeRow],
        votesOf: startedVotesByOffice({
          state: 'ZZ',
          today,
          offices: [officeRow],
          results: input.results,
          elections: [],
          termStarts,
        }),
        officeholders: holders,
        people,
        daysOf: () => [
          input.listedDay === null || input.listedDay === undefined
            ? {
                day: today,
                kind: 'read',
                names: input.sourcedRows.map((r) => r.name),
              }
            : {
                day: input.listedDay,
                kind: 'stated',
                names: input.sourcedRows.map((r) => r.name),
              },
        ],
      });
      activeHolders = [...afterVote.officeholders];
      laterVoteRows = afterVote.rows;
      if (afterVote.listDays.length > 0) {
        turnoverEvidence = new Map(
          afterVote.listDays.map((row) => [row.holder_key, { printedDate: row.listed_on }]),
        );
      }
    }

    const derived =
      input.withLaterVote === true
        ? deriveHoldersWithOpenSeats(
            {
              today,
              state: 'ZZ',
              offices: [officeRow],
              termStarts,
              results: input.results,
              elections: [],
              resultsCheckedAt: `${today}T06:00:00.000Z`,
              datasetOf: () => 'zz-results',
              holders: activeHolders,
              people: new Map(people.map((p) => [p.source_key, p])),
              ...(baseline !== undefined
                ? {
                    baselineHolderNames: baseline,
                    baselinePeriod: input.baselinePeriod ?? '2026-12-31',
                  }
                : {}),
              ...(turnoverEvidence !== undefined ? { turnoverEvidence } : {}),
            },
            laterVoteRows.map((row) => LaterVoteRowSchema.parse(row)),
          )
        : deriveHolders({
            today,
            state: 'ZZ',
            offices: [officeRow],
            termStarts,
            results: input.results,
            elections: [],
            resultsCheckedAt: `${today}T06:00:00.000Z`,
            datasetOf: () => 'zz-results',
            holders: activeHolders,
            people: new Map(people.map((p) => [p.source_key, p])),
            ...(baseline !== undefined
              ? {
                  baselineHolderNames: baseline,
                  baselinePeriod: input.baselinePeriod ?? '2026-12-31',
                }
              : {}),
            ...(turnoverEvidence !== undefined ? { turnoverEvidence } : {}),
          });

    const assembled = assemble(
      inputs({
        ...stateInputs({
          state: 'ZZ',
          expand: { meta: stageMeta('s04-expand'), offices: [officeRow] },
        }),
        local: {
          meta: stageMeta('s09-local'),
          people,
          person_aliases: [],
          officeholders: activeHolders,
          facts: [],
          assets: [],
        },
        derive: {
          meta: stageMeta('s10-derive', 'ZZ', { finished_at: `${today}T09:07:00.000Z` }),
          people: derived.people,
          person_aliases: derived.aliases,
          officeholders: derived.officeholders,
          facts: derived.termEndFacts,
        },
      }),
      today,
    ).states[0];

    const names = new Map(assembled?.rows.people.map((p) => [p.source_key, p.name]) ?? []);
    const shown = (assembled?.rows.officeholders ?? [])
      .filter((h) => h.until === null)
      .map((h) => ({
        name: names.get(h.person_key) ?? '?',
        termEnd: h.term_end,
        termEndedOn: h.term_ended_on ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { derived, shown };
  }

  it('handles all 9 Congress turnover cases cleanly across the January 3 handover', () => {
    const H = 'zz-us-house-1';
    const S = 'zz-us-senate-class-2';
    const houseOffice = office(H, { office_type_id: 'us-house', seats: 1, term_years: 2 });
    const senateOffice = office(S, { office_type_id: 'us-senate', seats: 1, term_years: 6 });

    const cases: readonly {
      readonly label: string;
      readonly officeRow: ReturnType<typeof office>;
      readonly name: string;
      readonly since: string;
      readonly termEnd: string;
      readonly results: readonly BResult[];
      readonly before: readonly [string, string];
      readonly after: readonly [string, string];
    }[] = [
      {
        label: 'House: lost',
        officeRow: houseOffice,
        name: 'Olga Outgoing',
        since: '2019-01-03',
        termEnd: '2027-01-03',
        results: [makeVote(H, '2026-11-03', ['Nina Newcomer'], ['Olga Outgoing'])],
        before: ['Olga Outgoing', '2027-01-03'],
        after: ['Nina Newcomer', '2029-01-03'],
      },
      {
        label: 'House: retired, no older result on file',
        officeRow: houseOffice,
        name: 'Olga Outgoing',
        since: '2019-01-03',
        termEnd: '2027-01-03',
        results: [makeVote(H, '2026-11-03', ['Nina Newcomer'], ['Some Body'])],
        before: ['Olga Outgoing', '2027-01-03'],
        after: ['Nina Newcomer', '2029-01-03'],
      },
      {
        label: 'House: re-elected, file old',
        officeRow: houseOffice,
        name: 'Rita Reelected',
        since: '2019-01-03',
        termEnd: '2027-01-03',
        results: [makeVote(H, '2026-11-03', ['Rita Reelected'], ['Some Body'])],
        before: ['Rita Reelected', '2027-01-03'],
        after: ['Rita Reelected', '2029-01-03'],
      },
      {
        label: 'House: re-elected, other first name in the result',
        officeRow: houseOffice,
        name: 'Rita Reelected',
        since: '2019-01-03',
        termEnd: '2027-01-03',
        results: [makeVote(H, '2026-11-03', ['Margaret Reelected'], ['Some Body'])],
        before: ['Rita Reelected', '2027-01-03'],
        after: ['Rita Reelected', '2027-01-03'],
      },
      {
        label: 'House: file already new',
        officeRow: houseOffice,
        name: 'Nina Newcomer',
        since: '2027-01-03',
        termEnd: '2029-01-03',
        results: [makeVote(H, '2026-11-03', ['Nina Newcomer'], ['Olga Outgoing'])],
        before: ['Nina Newcomer', '2029-01-03'],
        after: ['Nina Newcomer', '2029-01-03'],
      },
      {
        label: 'House: file already new, a person not in the result',
        officeRow: houseOffice,
        name: 'Anna Appointed',
        since: '2027-01-03',
        termEnd: '2029-01-03',
        results: [makeVote(H, '2026-11-03', ['Nina Newcomer'], ['Olga Outgoing'])],
        before: ['Anna Appointed', '2029-01-03'],
        after: ['Anna Appointed', '2029-01-03'],
      },
      {
        label: 'House: no result on file',
        officeRow: houseOffice,
        name: 'Olga Outgoing',
        since: '2019-01-03',
        termEnd: '2027-01-03',
        results: [],
        before: ['Olga Outgoing', '2027-01-03'],
        after: ['Olga Outgoing', '2027-01-03'],
      },
      {
        label: 'Senate: retired, no older result',
        officeRow: senateOffice,
        name: 'Sven Senior',
        since: '2015-01-03',
        termEnd: '2027-01-03',
        results: [makeVote(S, '2026-11-03', ['Nina Newcomer'], ['Some Body'])],
        before: ['Sven Senior', '2027-01-03'],
        after: ['Nina Newcomer', '2033-01-03'],
      },
      {
        label: 'Senate: class not up in 2026',
        officeRow: senateOffice,
        name: 'Sven Senior',
        since: '2015-01-03',
        termEnd: '2029-01-03',
        results: [makeVote(S, '2022-11-08', ['Sven Senior'], ['Some Body'])],
        before: ['Sven Senior', '2029-01-03'],
        after: ['Sven Senior', '2029-01-03'],
      },
    ];

    for (const c of cases) {
      for (const day of ['2026-12-31', '2027-01-02']) {
        const res = runBoard({
          today: day,
          officeRow: c.officeRow,
          rule: JAN_3,
          sourcedRows: [{ name: c.name, since: c.since, termEnd: c.termEnd }],
          results: c.results,
        });
        expect(res.shown, `${c.label} on ${day}`).toEqual([
          { name: c.before[0], termEnd: c.before[1], termEndedOn: null },
        ]);
      }
      for (const day of ['2027-01-03', '2027-01-06', '2027-01-12']) {
        const res = runBoard({
          today: day,
          officeRow: c.officeRow,
          rule: JAN_3,
          sourcedRows: [{ name: c.name, since: c.since, termEnd: c.termEnd }],
          results: c.results,
        });
        expect(res.shown, `${c.label} on ${day}`).toEqual([
          { name: c.after[0], termEnd: c.after[1], termEndedOn: null },
        ]);
      }
    }
  });

  it('handles all 7 printed-end 3-seat board cases cleanly', () => {
    const slug = 'zz-printed-end-board';
    const boardOffice = office(slug, { office_type_id: 'city-council', seats: 3, term_years: 4 });
    const E = '2027-01-03';
    const L = '2029-01-03';
    const N = '2031-01-03';
    const cases: readonly {
      readonly label: string;
      readonly rows: readonly [string, string][];
      readonly winners: readonly string[];
      readonly expected: readonly [string, string][];
    }[] = [
      {
        label: 'all three end, three new winners',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
        winners: ['Dan Delta', 'Eve Epsilon', 'Fay Zeta'],
        expected: [
          ['Dan Delta', N],
          ['Eve Epsilon', N],
          ['Fay Zeta', N],
        ],
      },
      {
        label: 'all three end, one stays, two new',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
        winners: ['Ann Alpha', 'Eve Epsilon', 'Fay Zeta'],
        expected: [
          ['Ann Alpha', N],
          ['Eve Epsilon', N],
          ['Fay Zeta', N],
        ],
      },
      {
        label: 'all three end, result has two winners only (one re-elected)',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
        winners: ['Ann Alpha', 'Eve Epsilon'],
        expected: [
          ['Ann Alpha', N],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
      },
      {
        label: 'all three end, result has two new winners only',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
        winners: ['Dan Delta', 'Eve Epsilon'],
        expected: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', E],
        ],
      },
      {
        label: 'one ends, two go on, one new winner',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', L],
          ['Cid Gamma', L],
        ],
        winners: ['Dan Delta'],
        expected: [
          ['Bob Beta', L],
          ['Cid Gamma', L],
          ['Dan Delta', N],
        ],
      },
      {
        label: 'two end, one goes on, two new winners',
        rows: [
          ['Ann Alpha', E],
          ['Bob Beta', E],
          ['Cid Gamma', L],
        ],
        winners: ['Dan Delta', 'Eve Epsilon'],
        expected: [
          ['Cid Gamma', L],
          ['Dan Delta', N],
          ['Eve Epsilon', N],
        ],
      },
      {
        label: 'list already new names, old last day',
        rows: [
          ['Dan Delta', E],
          ['Eve Epsilon', E],
          ['Fay Zeta', E],
        ],
        winners: ['Dan Delta', 'Eve Epsilon', 'Fay Zeta'],
        expected: [
          ['Dan Delta', N],
          ['Eve Epsilon', N],
          ['Fay Zeta', N],
        ],
      },
    ];

    for (const c of cases) {
      const out = runBoard({
        today: '2027-01-12',
        officeRow: boardOffice,
        rule: JAN_3,
        sourcedRows: c.rows.map(([name, termEnd]) => ({ name, termEnd })),
        results: [makeVote(slug, '2026-11-03', c.winners, ['Some Body'])],
      });
      expect(
        out.shown.map((s) => [s.name, s.termEnd]),
        c.label,
      ).toEqual(c.expected);
    }
  });

  it('passes all 16 ward and partial-board cases together with the later-vote rule across Dec 31, Jan 2, Jan 4, and Jan 6', () => {
    const slug = 'zz-ward-board';
    const board4 = office(slug, { office_type_id: 'city-council', seats: 4, term_years: 4 });
    const board5 = office(slug, { office_type_id: 'city-council', seats: 5, term_years: 4 });

    // Case 1: 2 wards up on 4-seat board, both incumbents lost in separate ward results.
    const c1 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
      ],
    });
    expect(c1.shown.map((s) => s.name)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 2: 2 wards up on 4-seat board, Ward 1 re-elected, Ward 2 lost.
    const c2 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
        { name: 'Ben Birch', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
        { name: 'Cal Cedar', termEnd: '2028-12-31' },
        { name: 'Dee Elder', termEnd: '2028-12-31' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Ann Ash'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
      ],
    });
    expect(c2.shown).toEqual([
      { name: 'Ann Ash', termEnd: '2031-01-06', termEndedOn: null },
      { name: 'Cal Cedar', termEnd: '2028-12-31', termEndedOn: null },
      { name: 'Dee Elder', termEnd: '2028-12-31', termEndedOn: null },
      { name: 'Ivy Larch', termEnd: '2031-01-06', termEndedOn: null },
    ]);

    // Case 3: 2 wards up, both ward incumbents re-elected with printed expired 2026 end mark.
    const c3 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
        { name: 'Ben Birch', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
        { name: 'Cal Cedar', termEnd: '2028-12-31' },
        { name: 'Dee Elder', termEnd: '2028-12-31' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Ann Ash'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ben Birch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c3.shown).toEqual([
      { name: 'Ann Ash', termEnd: '2031-01-06', termEndedOn: null },
      { name: 'Ben Birch', termEnd: '2031-01-06', termEndedOn: null },
      { name: 'Cal Cedar', termEnd: '2028-12-31', termEndedOn: null },
      { name: 'Dee Elder', termEnd: '2028-12-31', termEndedOn: null },
    ]);

    // Case 4: 2 wards up, Ward 1 retired (not in losers), 2024 other-half winners all on list (halfKnown).
    const c4 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2024-11-05', ['Cal Cedar', 'Dee Elder']),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
      ],
    });
    expect(c4.shown.map((s) => s.name)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 5: 2 wards up, Ward 1 retired (not in losers), identified via 2022 prior-cycle winners.
    const c5 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2022-11-08', ['Ann Ash'], [], 'ward-1'),
        makeVote(slug, '2022-11-08', ['Ben Birch'], [], 'ward-2'),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c5.shown.map((s) => s.name)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 6: Too many names (Ward 1 retired with no prior result), Ward 2 re-elected with expired mark:
    // nobody moved, re-elected member still clears term_ended_on and gets new term end.
    const c6 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ben Birch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c6.shown).toEqual([
      { name: 'Ann Ash', termEnd: null, termEndedOn: null },
      { name: 'Ben Birch', termEnd: '2031-01-06', termEndedOn: null },
      { name: 'Cal Cedar', termEnd: null, termEndedOn: null },
      { name: 'Dee Elder', termEnd: null, termEndedOn: null },
    ]);

    // Case 7: Both ward incumbents retired with no prior result and neither winner on list -> nobody moves.
    const c7 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c7.shown.map((s) => s.name)).toEqual(['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Dee Elder']);

    // Case 8: Printed 2026 term ends on the 2 seats up, 2028 on staying seats; both retired -> replaced.
    const c8 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash', termEnd: '2026-12-31' },
        { name: 'Ben Birch', termEnd: '2026-12-31' },
        { name: 'Cal Cedar', termEnd: '2028-12-31' },
        { name: 'Dee Elder', termEnd: '2028-12-31' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Kai Maple'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c8.shown.map((s) => s.name)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 9: Resigned 2024 winner replaced by 2025 appointee; 2024+2026 results on file, old check date ->
    // resigned 2024 member NEVER comes back; appointee stays while only 2026 seats turn over.
    const c9 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash', checkedAt: '2026-12-26T05:00:00.000Z' },
        { name: 'Ben Birch', checkedAt: '2026-12-26T05:00:00.000Z' },
        { name: 'Cal Cedar', checkedAt: '2026-12-26T05:00:00.000Z' },
        { name: 'Owen Spruce', checkedAt: '2026-12-26T05:00:00.000Z' },
      ],
      results: [
        makeVote(slug, '2024-11-05', ['Cal Cedar', 'Dee Elder']),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ben Birch'], ['Nora Pine'], 'ward-2'),
      ],
    });
    expect(c9.shown.map((s) => s.name)).toEqual([
      'Ben Birch',
      'Cal Cedar',
      'Gus Hazel',
      'Owen Spruce',
    ]);

    // Case 10: December baseline protects a newly arrived appointee not in the December copy.
    const c10 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ruth Willow' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2024-11-05', ['Cal Cedar', 'Dee Elder']),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ben Birch'], ['Nora Pine'], 'ward-2'),
      ],
      baselineNames: ['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Dee Elder'],
      baselinePeriod: '2026-12-31',
    });
    expect(c10.shown.map((s) => s.name)).toEqual([
      'Ben Birch',
      'Cal Cedar',
      'Dee Elder',
      'Ruth Willow',
    ]);

    // Case 11: Empty seats on a partial board (only 2 staying members listed) -> 2 ward winners fill open seats.
    const c11 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [{ name: 'Cal Cedar' }, { name: 'Dee Elder' }],
      results: [
        makeVote(slug, '2024-11-05', ['Cal Cedar', 'Dee Elder']),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
      ],
    });
    expect(c11.shown.map((s) => s.name)).toEqual([
      'Cal Cedar',
      'Dee Elder',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 12: 4-ward whole-board election on a 4-seat board (4 separate ward results same day).
    const c12 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
        makeVote(slug, '2026-11-03', ['Kai Maple'], ['Cal Cedar'], 'ward-3'),
        makeVote(slug, '2026-11-03', ['Nora Pine'], ['Dee Elder'], 'ward-4'),
      ],
    });
    expect(c12.shown.map((s) => s.name)).toEqual([
      'Gus Hazel',
      'Ivy Larch',
      'Kai Maple',
      'Nora Pine',
    ]);

    // Case 13: 3-ward partial election on a 5-seat board (3 seats up in separate wards, 2 staying).
    const c13 = runBoard({
      today: '2027-01-06',
      officeRow: board5,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash' },
        { name: 'Ben Birch' },
        { name: 'Cal Cedar' },
        { name: 'Dee Elder' },
        { name: 'Eve Fir' },
      ],
      results: [
        makeVote(slug, '2024-11-05', ['Dee Elder', 'Eve Fir']),
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ben Birch'], ['Kai Maple'], 'ward-2'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Cal Cedar'], 'ward-3'),
      ],
    });
    expect(c13.shown.map((s) => s.name)).toEqual([
      'Ben Birch',
      'Dee Elder',
      'Eve Fir',
      'Gus Hazel',
      'Ivy Larch',
    ]);

    // Case 14: Board with a window term-start rule (such as CA/NJ) is left untouched.
    const c14 = runBoard({
      today: '2027-01-06',
      officeRow: board4,
      rule: WINDOW_RULE,
      sourcedRows: [
        { name: 'Ann Ash', termEnd: '2026-12-31' },
        { name: 'Ben Birch', termEnd: '2026-12-31' },
        { name: 'Cal Cedar', termEnd: '2028-12-31' },
        { name: 'Dee Elder', termEnd: '2028-12-31' },
      ],
      results: [
        makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
        makeVote(slug, '2026-11-03', ['Ivy Larch'], ['Ben Birch'], 'ward-2'),
      ],
    });
    expect(c14.shown.map((s) => s.name)).toEqual([
      'Ann Ash',
      'Ben Birch',
      'Cal Cedar',
      'Dee Elder',
    ]);

    // Case 15: Full later-vote + open-seats + assemble pipeline across Dec 31, Jan 2, Jan 4, Jan 6.
    const wardResults = [
      makeVote(slug, '2024-11-05', ['Cal Cedar', 'Dee Elder']),
      makeVote(slug, '2026-11-03', ['Gus Hazel'], ['Ann Ash'], 'ward-1'),
      makeVote(slug, '2026-11-03', ['Ben Birch'], ['Kai Maple'], 'ward-2'),
    ];
    const wardSourced = [
      { name: 'Ann Ash', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
      { name: 'Ben Birch', termEnd: '2026-12-31', termEndedOn: '2026-12-31' },
      { name: 'Cal Cedar', termEnd: '2028-12-31' },
      { name: 'Dee Elder', termEnd: '2028-12-31' },
    ];
    for (const beforeDay of ['2026-12-31', '2027-01-02']) {
      const before = runBoard({
        today: beforeDay,
        officeRow: board4,
        rule: JAN_4,
        sourcedRows: wardSourced,
        results: wardResults,
        listedDay: '2026-05-20',
        withLaterVote: true,
      });
      expect(
        before.shown.map((s) => s.name),
        `before handover ${beforeDay}`,
      ).toEqual(['Ann Ash', 'Ben Birch', 'Cal Cedar', 'Dee Elder']);
      expect(before.derived.elects.map((e) => e.name).sort()).toEqual(['Ben Birch', 'Gus Hazel']);
    }
    for (const afterDay of ['2027-01-04', '2027-01-06']) {
      const after = runBoard({
        today: afterDay,
        officeRow: board4,
        rule: JAN_4,
        sourcedRows: wardSourced,
        results: wardResults,
        listedDay: '2026-05-20',
        withLaterVote: true,
      });
      expect(after.shown, `after handover ${afterDay}`).toEqual([
        { name: 'Ben Birch', termEnd: '2031-01-06', termEndedOn: null },
        { name: 'Cal Cedar', termEnd: '2028-12-31', termEndedOn: null },
        { name: 'Dee Elder', termEnd: '2028-12-31', termEndedOn: null },
        { name: 'Gus Hazel', termEnd: '2031-01-06', termEndedOn: null },
      ]);
    }

    // Case 16: Dated list after handover (or sitting loser with printed term_end > term start) protects sitting board.
    const c16Dated = runBoard({
      today: '2027-01-12',
      officeRow: board4,
      rule: JAN_4,
      sourcedRows: [
        { name: 'Ann Ash', termEnd: '2031-01-06' },
        { name: 'Ben Birch', termEnd: '2031-01-06' },
        { name: 'Cal Cedar', termEnd: '2028-12-31' },
        { name: 'Dee Elder', termEnd: '2028-12-31' },
      ],
      results: wardResults,
      listedDay: '2027-01-10',
      withLaterVote: true,
    });
    expect(c16Dated.shown.map((s) => s.name)).toEqual([
      'Ann Ash',
      'Ben Birch',
      'Cal Cedar',
      'Dee Elder',
    ]);
  });

  it('keeps a 2026 appointee across Dec 31, Jan 2, Jan 4, and Jan 6 even when the Dec 31 baseline copy exists and page text changes, while still replacing a 2022 incumbent with a 2026 winner on Jan 4', () => {
    const appointedSeat = office('zz-county-recorder', { seats: 1, term_years: 4 });
    const turnoverSeat = office('zz-county-auditor', { seats: 1, term_years: 4 });
    const unknownBoard = office('zz-board-unknown-size', {
      seats: 1,
      seat_count_known: false,
      placeholder: false,
    });

    const appointee = person('roster:zz:appointee', {
      name: 'Jordan Appointee',
      first_name: 'Jordan',
      last_name: 'Appointee',
    });
    const old2024Winner = person('result:zz-county-recorder:alex-2024', {
      name: 'Alex Departed',
      first_name: 'Alex',
      last_name: 'Departed',
    });
    const outgoing2022 = person('roster:zz:outgoing', {
      name: 'Morgan Outgoing',
      first_name: 'Morgan',
      last_name: 'Outgoing',
    });
    const winner2026 = person('result:zz-county-auditor:riley-2026', {
      name: 'Riley Newcomer',
      first_name: 'Riley',
      last_name: 'Newcomer',
    });
    const boardMembers = [1, 2, 3, 4, 5, 6].map((n) =>
      person(`roster:zz:member-${String(n)}`, {
        name: `Sam Member${String(n)}`,
        first_name: 'Sam',
        last_name: `Member${String(n)}`,
      }),
    );
    const boardWinner2026 = person('result:zz-board-unknown-size:casey-2026', {
      name: 'Casey Newmember',
      first_name: 'Casey',
      last_name: 'Newmember',
    });

    const runDay = (day: string) => {
      const checkedAt = `${day}T12:00:00.000Z`;
      const appointeeHolder = holder(appointedSeat.slug, appointee.source_key, {
        since: null,
        term_end: null,
        field_meta: { person: proof({ checked_at: checkedAt }) },
      });
      const outgoingHolder = holder(turnoverSeat.slug, outgoing2022.source_key, {
        since: null,
        term_end: null,
        field_meta: { person: proof({ checked_at: checkedAt }) },
      });
      const boardHolders = boardMembers.map((m) =>
        holder(unknownBoard.slug, m.source_key, {
          since: null,
          term_end: null,
          field_meta: { person: proof({ checked_at: checkedAt }) },
        }),
      );

      const derived2024Winner = holder(appointedSeat.slug, old2024Winner.source_key, {
        since: '2025-01-01',
        term_end: '2029-01-01',
      });
      const derived2026Auditor = holder(turnoverSeat.slug, winner2026.source_key, {
        since: '2027-01-04',
        term_end: '2031-01-06',
      });
      const derived2026Board = holder(unknownBoard.slug, boardWinner2026.source_key, {
        since: '2027-01-04',
        term_end: '2031-01-06',
      });

      const out = assemble(
        inputs({
          ...stateInputs({
            state: 'ZZ',
            expand: { offices: [appointedSeat, turnoverSeat, unknownBoard] },
          }),
          local: {
            meta: stageMeta('s09-local', 'ZZ'),
            people: [appointee, outgoing2022, ...boardMembers],
            person_aliases: [],
            officeholders: [appointeeHolder, outgoingHolder, ...boardHolders],
            facts: [],
            assets: [],
          },
          derive: {
            meta: stageMeta('s10-derive', 'ZZ'),
            people: [old2024Winner, winner2026, boardWinner2026],
            person_aliases: [],
            officeholders: [derived2024Winner, derived2026Auditor, derived2026Board],
            facts: [],
            turnover_evidence: [
              {
                target_key: appointeeHolder.source_key,
                office_key: appointedSeat.slug,
                printed_date: null,
                text_changed_on: null,
                baseline_text_hash: 'sha256:dec31-hash',
                current_text_hash:
                  day >= '2027-01-04' ? 'sha256:jan-changed-hash' : 'sha256:dec31-hash',
                baseline_captured_on: '2026-12-31',
                baseline_holder_names: ['Jordan Appointee'],
              },
              {
                target_key: outgoingHolder.source_key,
                office_key: turnoverSeat.slug,
                printed_date: null,
                text_changed_on: null,
                baseline_text_hash: 'sha256:dec31-auditor',
                current_text_hash: 'sha256:dec31-auditor',
                baseline_captured_on: '2026-12-31',
                baseline_holder_names: ['Morgan Outgoing'],
              },
              {
                target_key: unknownBoard.slug,
                office_key: unknownBoard.slug,
                printed_date: null,
                text_changed_on: null,
                baseline_text_hash: 'sha256:dec31-board',
                current_text_hash: 'sha256:dec31-board',
                baseline_captured_on: '2026-12-31',
                baseline_holder_names: boardMembers.map((m) => m.name),
              },
            ],
          },
        }),
        day,
      );
      return out.states[0]?.rows.officeholders ?? [];
    };

    for (const day of ['2026-12-31', '2027-01-02', '2027-01-04', '2027-01-06']) {
      const rows = runDay(day);
      // 2026 appointee NEVER replaced by the departed 2024 winner.
      expect(
        rows.filter((h) => h.office_key === appointedSeat.slug).map((h) => h.person_key),
        `appointee on ${day}`,
      ).toEqual([appointee.source_key]);

      // 2022 incumbent stays before Jan 4 and is replaced by 2026 winner on Jan 4 and Jan 6.
      expect(
        rows.filter((h) => h.office_key === turnoverSeat.slug).map((h) => h.person_key),
        `turnover on ${day}`,
      ).toEqual([day >= '2027-01-04' ? winner2026.source_key : outgoing2022.source_key]);

      // Unknown-size board keeps all 6 sitting members on every day.
      expect(
        rows.filter((h) => h.office_key === unknownBoard.slug).map((h) => h.person_key),
        `unknown-size board on ${day}`,
      ).toEqual(boardMembers.map((m) => m.source_key));
    }
  });
});

describe('formatBundlePersonDisplayName and bundle person display-name normalization', () => {
  it('normalizes ALL-CAPS roster, result, filing, and 990 names while handling special surnames, particles, suffixes, and parenthetical public names', () => {
    expect(formatBundlePersonDisplayName('AARON BASHIR')).toBe('Aaron Bashir');
    expect(formatBundlePersonDisplayName('AAGARD, JAMES ADDISON')).toBe('James Addison Aagard');
    expect(formatBundlePersonDisplayName('MILOSCIA MARK A (Mark Miloscia)')).toBe('Mark Miloscia');
    expect(formatBundlePersonDisplayName('SMITH, ROBERT J (BOB SMITH)')).toBe('Bob Smith');
    expect(formatBundlePersonDisplayName('JOHN MCDONALD')).toBe('John McDonald');
    expect(formatBundlePersonDisplayName('DOUGLAS MACARTHUR')).toBe('Douglas MacArthur');
    expect(formatBundlePersonDisplayName('RON DESANTIS')).toBe('Ron DeSantis');
    expect(formatBundlePersonDisplayName("PATRICK O'BRIEN")).toBe("Patrick O'Brien");
    expect(formatBundlePersonDisplayName('JOHN VAN DER BERG')).toBe('John Van Der Berg');
    expect(formatBundlePersonDisplayName('ROBERT JONES III')).toBe('Robert Jones III');
    expect(formatBundlePersonDisplayName('MARTIN KING JR.')).toBe('Martin King Jr.');
    expect(formatBundlePersonDisplayName('WILLIAM HOWARD SR')).toBe('William Howard Sr.');
    expect(formatBundlePersonDisplayName('SMITH, JOHN A., JR.')).toBe('John A. Smith Jr.');
    expect(formatBundlePersonDisplayName('JOHN SMITH, JR.')).toBe('John Smith, Jr.');
    expect(formatBundlePersonDisplayName('J.R. SMITH-JONES IV')).toBe('J.R. Smith-Jones IV');
    expect(formatBundlePersonDisplayName('TJ MILLER')).toBe('TJ Miller');
    // Ordinary Mac/De surnames outside the allowlist are not mangled.
    expect(formatBundlePersonDisplayName('MARIA DELGADO')).toBe('Maria Delgado');
    expect(formatBundlePersonDisplayName('DAVID MACK')).toBe('David Mack');
    // Already mixed-case names and non-name parentheticals stay untouched.
    expect(formatBundlePersonDisplayName('Jane McDonald')).toBe('Jane McDonald');
    expect(formatBundlePersonDisplayName('John Smith (District 4)')).toBe(
      'John Smith (District 4)',
    );
    // Ambiguous order without comma or parenthetical public name keeps token order.
    expect(formatBundlePersonDisplayName('MILOSCIA MARK A')).toBe('Miloscia Mark A');
  });

  it('normalizes person display names during bundle assembly without changing source_key, slug, or raw evidence quotes', () => {
    const rawPerson = person('wa-pdc:miloscia-1', {
      slug: 'miloscia-mark-a',
      name: 'MILOSCIA MARK A (Mark Miloscia)',
      field_meta: {
        name: {
          source_url: 'https://data.wa.gov/d/3h9x-7bvm',
          quote: 'MILOSCIA MARK A (Mark Miloscia)',
          confidence: 'high',
          checked_at: '2026-12-29T00:00:00.000Z',
        },
      },
    });
    const filingPerson = person('filing:aagard-1', {
      slug: 'aagard-james-addison',
      name: 'AAGARD, JAMES ADDISON',
      field_meta: {
        name: {
          source_url: 'https://example.gov/filings',
          quote: 'AAGARD, JAMES ADDISON',
          confidence: 'high',
          checked_at: '2026-12-29T00:00:00.000Z',
        },
      },
    });
    const assembled = assemble(
      inputs({
        ...stateInputs({
          state: 'WA',
          known: {
            meta: stageMeta('s02-known', 'WA'),
            offices: [],
            people: [rawPerson, filingPerson],
            officeholders: [],
          },
        }),
      }),
      '2026-12-30',
    );
    const outPeople = assembled.states[0]?.rows.people ?? [];
    expect(outPeople.map((p) => [p.source_key, p.slug, p.name, p.field_meta?.name?.quote])).toEqual(
      [
        [
          'wa-pdc:miloscia-1',
          'miloscia-mark-a',
          'Mark Miloscia',
          'MILOSCIA MARK A (Mark Miloscia)',
        ],
        [
          'filing:aagard-1',
          'aagard-james-addison',
          'James Addison Aagard',
          'AAGARD, JAMES ADDISON',
        ],
      ],
    );
  });
});
