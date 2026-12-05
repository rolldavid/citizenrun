import { BPartySchema } from '@citizenrun/shared';
import type { BFiling, BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { SourceSnapshot } from '../filings/state-files.ts';
import type { PartiesFile } from '../lib/data-files.ts';
import { fixtureFilingRow } from '../testing/filings.ts';
import { assemble, combineRows, partyKeys, partyRows, statePartyLabels } from './assemble.ts';
import { integrityCheck } from './checks.ts';
import type { BundleInputs, StateInputs } from './inputs.ts';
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
      sources: [{ snapshot: snapshot(['Working Families Party', 'Nonpartisan']), rows: filings }],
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
