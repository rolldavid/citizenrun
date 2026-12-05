import type { BElectorContest } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { assemble, combineRows, mergeElectorContests } from './assemble.ts';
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
    expect(state?.origins.get(`elections|${known.source_key}`)).toEqual({
      origin: 's02-known',
      finishedAt: '2026-11-19T00:00:00.000Z',
    });
    expect(state?.origins.get(`elections|${expanded.source_key}`)?.origin).toBe('s04-expand');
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
