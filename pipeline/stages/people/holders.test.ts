import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BResultSchema, looksPersonal, personSlug } from '@citizenrun/shared';
import type { BPerson, BResult } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadGovernorTerms, loadParties, loadStatewideWikidata } from '../../lib/data-files.ts';
import type { PartiesFile } from '../../lib/data-files.ts';
import { normaliseParty } from '../../lib/party.ts';
import {
  LEGISLATORS_HISTORICAL_URL,
  parseCongressTerms,
  parsePastCongress,
} from '../../sources/congress-terms.ts';
import { parseExecutive } from '../../sources/openstates-executive.ts';
import type { ExecutivePerson } from '../../sources/openstates-executive.ts';
import type {
  MunicipalityPerson,
  MunicipalityRole,
} from '../../sources/openstates-municipalities.ts';
import type {
  MichiganStatewideBoardKey,
  MichiganStatewideBoardMember,
} from '../../sources/state-local-rosters/mi-manual.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { IncomingStatewideOfficer } from '../../sources/statewide-elected-list.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { zzStatewideRef, zzTemplateOutput } from '../../__fixtures__/s09/zz-s09.ts';
import { OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { PersonSourceRow } from '../shared/person-source.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import {
  HolderJurisdictionRowSchema,
  HolderOfficeRowSchema,
  HolderOfficeholderRowSchema,
  HolderPersonRowSchema,
  buildHolderIndex,
  resolveHolder,
} from '../../records/executive-holders.ts';
import { executiveActionsFromBillActions } from '../../records/executive-states.ts';
import { buildHolders, executiveTerms, mapYearOf, mapYearsOf } from './holders.ts';
import { resolveParty } from './party.ts';
import type { HolderHistory, PeopleInput } from './holders.ts';

let template: TemplateOutput;
let parties: PartiesFile;

beforeAll(async () => {
  template = await zzTemplateOutput();
  parties = await loadParties();
});

function person(
  key: string,
  name: string,
  first: string | null,
  last: string | null,
  extra: Partial<BPerson> = {},
): BPerson {
  return {
    source_key: key,
    slug: personSlug(name, key),
    name,
    first_name: first,
    middle_name: null,
    last_name: last,
    suffix: null,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key, datasets: ['congress-legislators'] },
    ...extra,
  };
}

const SENATOR = person('bioguide:Z000001', 'Fixture Q. Senator', 'Fixture', 'Senator');
const SENATOR_SOURCE: PersonSourceRow = {
  person_key: 'bioguide:Z000001',
  bioguide: 'Z000001',
  wikipedia_urls: ['https://en.wikipedia.org/wiki/Fixture_Senator'],
  wikidata_qid: null,
  nickname_alias: 'Fix Senator',
};
const DIRECTOR = person(
  'irs990:990000001:fixture director',
  'Fixture Director',
  'Fixture',
  'Director',
  {
    roster_only: true,
    origin: {
      created_by: 'bundle',
      key: 'irs990:990000001:fixture director',
      datasets: ['irs990'],
    },
  },
);

const GOVERNOR: ExecutivePerson = {
  id: 'ocd-person/00000000-0000-4000-8000-000000000001',
  state: 'ZZ',
  name: 'Fixture Governor Person',
  givenName: 'Fixture',
  familyName: 'Person',
  party: 'Democratic',
  roles: [
    { type: 'upper', startDate: '2015-01-01', endDate: '2020-12-31' },
    { type: 'governor', startDate: '2025-01-01', endDate: '2029-01-01' },
  ],
  links: ['https://en.wikipedia.org/wiki/Fixture_Governor_Person'],
  sources: ['https://example.test/zz/governor'],
};
const FORMER: ExecutivePerson = {
  ...GOVERNOR,
  id: 'ocd-person/00000000-0000-4000-8000-000000000002',
  name: 'Fixture Former Governor',
  roles: [{ type: 'governor', startDate: '2021-01-01', endDate: '2026-11-25' }],
};

const TREASURER = {
  personQid: 'Q99999002',
  label: 'Fixture Pat Treasurer',
  enwikiTitle: 'Fixture Pat Treasurer',
};

const EXECUTIVE_TREE = 'https://github.com/openstates/people/tree/main/data/zz/executive';
const TERM_START_CHECKED = '2026-11-20T00:00:00.000Z';

/** The template with the governor's term-start quote grounded. */
function withGroundedTermStart(out: TemplateOutput): TemplateOutput {
  return {
    ...out,
    grounded: {
      'statewide.0.term_start': {
        grounded: true,
        checked_at: TERM_START_CHECKED,
        text_sha256: 'b'.repeat(64),
        reason: 'grounded',
      },
    },
  };
}

/** The governor's office elected every four years from 2028 (its next contest in the window). */
function governorRef2028() {
  return {
    ...zzStatewideRef('governor', 'governor'),
    stagger: [{ group: 'A', seats: 1, every: 4, first: 2028 }],
    stagger_group: 'A',
  };
}

function input(overrides: Partial<PeopleInput> = {}): PeopleInput {
  return {
    state: 'ZZ',
    today: '2026-11-26',
    now: new Date('2026-11-26T15:00:00.000Z'),
    knownPeople: [SENATOR],
    knownSources: [SENATOR_SOURCE],
    coopPeople: [DIRECTOR],
    template,
    officeRefs: [
      zzStatewideRef('governor', 'governor'),
      zzStatewideRef('treasurer', 'state-treasurer'),
      zzStatewideRef('trial-judge-east', 'trial-judge', 2),
    ],
    executives: [GOVERNOR, FORMER],
    wikidata: new Map([['treasurer', [TREASURER]]]),
    parties,
    holderRows: [],
    photoTerms: [],
    ...overrides,
  };
}

describe('executive since and term end', () => {
  it("a governor's since and term end from roles", () => {
    const twoTerms: ExecutivePerson = {
      ...GOVERNOR,
      roles: [
        { type: 'governor', startDate: '2025-01-13', endDate: '2029-01-08' },
        { type: 'lower', startDate: '2011-01-01', endDate: '2015-01-01' },
        { type: 'governor', startDate: '2021-01-11', endDate: '2025-01-13' },
      ],
    };
    expect(executiveTerms(twoTerms, 'governor', '2026-11-26')).toEqual({
      since: '2021-01-11',
      termEnd: '2029-01-08',
    });
    // Another role between two holdings of the office breaks the run.
    expect(executiveTerms(GOVERNOR, 'governor', '2026-11-26')).toEqual({
      since: '2025-01-01',
      termEnd: '2029-01-01',
    });
    expect(executiveTerms(FORMER, 'governor', '2026-11-26')).toBeNull();
    expect(executiveTerms(GOVERNOR, 'attorney-general', '2026-11-26')).toBeNull();
  });

  it("a term end that agrees with the entry's term start is high", async () => {
    const agreeing: ExecutivePerson = {
      ...GOVERNOR,
      roles: [{ type: 'governor', startDate: '2025-01-13', endDate: '2029-01-08' }],
    };
    const out = buildHolders(
      input({
        template: withGroundedTermStart(await zzTemplateOutput()),
        rules: ZZ_RULES,
        officeRefs: [governorRef2028()],
        executives: [agreeing],
      }),
    );
    const row = out.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(row).toMatchObject({ since: '2025-01-13', term_end: '2029-01-08' });
    expect(row?.field_meta['term_end']).toMatchObject({
      confidence: 'high',
      second_source_url: 'https://example.test/zz/code',
    });
    expect(out.conflicts).toEqual([]);
    expect(out.counts).toMatchObject({ holders_term_end_agree: 1, holders_term_end_conflict: 0 });
  });

  it('a disagreeing term end prefers the grounded statutory rule and records the archive conflict', async () => {
    const out = buildHolders(
      input({
        template: withGroundedTermStart(await zzTemplateOutput()),
        rules: ZZ_RULES,
        officeRefs: [governorRef2028()],
      }),
    );
    const row = out.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(row?.term_end).toBe('2029-01-08');
    expect(row?.field_meta['term_end']).toMatchObject({
      confidence: 'medium',
      source_url: 'https://example.test/zz/code',
      rule_citation: 'ZZ Fixture Code 25',
      conflict: [{ value: '2029-01-01', source_url: EXECUTIVE_TREE }],
    });
    expect(out.conflicts).toHaveLength(1);
    expect(ConflictRowSchema.parse(out.conflicts[0])).toMatchObject({
      table: 'officeholders',
      row_key: row?.source_key,
      field: 'term_end',
      chosen: { value: '2029-01-08', source_url: 'https://example.test/zz/code' },
      others: [expect.objectContaining({ value: '2029-01-01', source_url: EXECUTIVE_TREE })],
    });
    for (const name of [GOVERNOR.name, 'Person']) {
      expect(JSON.stringify(out.conflicts)).not.toContain(name);
    }
  });

  it('without a rules module the term end comes from the file alone', async () => {
    const out = buildHolders(
      input({
        template: withGroundedTermStart(await zzTemplateOutput()),
        rules: null,
        officeRefs: [governorRef2028()],
      }),
    );
    const row = out.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(row?.field_meta['term_end']?.confidence).toBe('medium');
    expect(row?.field_meta['term_end']?.conflict).toBeUndefined();
  });
});

describe('buildHolders', () => {
  it('statewide holders come from the executive files and Wikidata', () => {
    const out = buildHolders(input());
    expect(out.officeholders).toEqual([
      {
        source_key: 'zz-governor|openstates:ocd-person/00000000-0000-4000-8000-000000000001|',
        office_key: 'zz-governor',
        person_key: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
        seat_label: null,
        since: '2025-01-01',
        until: null,
        term_end: '2029-01-01',
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        // No contest years for a four-year office with no stagger: the file's dates alone.
        field_meta: {
          since: {
            source_url: EXECUTIVE_TREE,
            quote: `${GOVERNOR.id}, start_date 2025-01-01`,
            confidence: 'medium',
            checked_at: '2026-11-26T15:00:00.000Z',
          },
          term_end: {
            source_url: EXECUTIVE_TREE,
            quote: `${GOVERNOR.id}, end_date 2029-01-01`,
            confidence: 'medium',
            checked_at: '2026-11-26T15:00:00.000Z',
          },
        },
      },
      expect.objectContaining({
        source_key: 'zz-treasurer|wikidata:Q99999002|',
        office_key: 'zz-treasurer',
        person_key: 'wikidata:Q99999002',
        since: null,
        term_end: null,
        field_meta: {},
      }) as unknown,
    ]);
    const governor = out.people.find((p) => p.source_key.startsWith('openstates:'));
    expect(governor).toMatchObject({
      name: 'Fixture Governor Person',
      first_name: 'Fixture',
      last_name: 'Person',
      party: 'democratic',
      photo: null,
      roster_only: false,
      origin: { created_by: 'bundle', datasets: ['openstates-people'] },
    });
    const treasurer = out.people.find((p) => p.source_key === 'wikidata:Q99999002');
    expect(treasurer).toMatchObject({
      name: 'Fixture Pat Treasurer',
      first_name: 'Fixture',
      middle_name: 'Pat',
      last_name: 'Treasurer',
      party: null,
      origin: { datasets: ['wikidata'] },
      slug: personSlug('Fixture Pat Treasurer', 'wikidata:Q99999002'),
    });
    // trial-judge-east has a Wikidata position but no entry in the map, so it gets no holder.
    expect(out.officeholders.some((row) => row.office_key === 'zz-trial-judge-east')).toBe(false);
    expect(out.counts).toMatchObject({
      statewide: 2,
      executives: 1,
      wikidata: 1,
      wikidata_ambiguous: 0,
    });
  });

  it('two Wikidata holders for one seat give none', () => {
    const second = { personQid: 'Q99999004', label: 'Fixture Other Treasurer', enwikiTitle: null };
    const out = buildHolders(input({ wikidata: new Map([['treasurer', [TREASURER, second]]]) }));
    expect(out.officeholders.map((row) => row.office_key)).toEqual(['zz-governor']);
    expect(out.people.some((p) => p.source_key.startsWith('wikidata:'))).toBe(false);
    expect(out.counts.wikidata_ambiguous).toBe(1);
  });

  it('a statewide entry with no stage 4 office gets no holder', () => {
    const out = buildHolders(input({ officeRefs: [] }));
    expect(out.officeholders).toEqual([]);
    expect(out.people.map((p) => p.source_key)).toEqual([SENATOR.source_key, DIRECTOR.source_key]);
  });

  it('aliases are the distinct full name, first and last, and nickname forms', () => {
    const out = buildHolders(input());
    const of = (key: string) => out.aliases.filter((a) => a.person_key === key).map((a) => a.alias);
    expect(of('bioguide:Z000001')).toEqual([
      'Fix Senator',
      'Fixture Q. Senator',
      'Fixture Senator',
    ]);
    expect(of('openstates:ocd-person/00000000-0000-4000-8000-000000000001')).toEqual([
      'Fixture Governor Person',
      'Fixture Person',
    ]);
    // A name equal to its first and last parts is listed once.
    expect(of(DIRECTOR.source_key)).toEqual(['Fixture Director']);
    for (const alias of out.aliases) {
      expect(alias.source_key).toBe(`${alias.person_key}|${alias.alias}`);
    }
  });

  it('co-op directors get no photo candidate', () => {
    const out = buildHolders(input());
    expect(out.candidates.map((c) => c.personKey)).not.toContain(DIRECTOR.source_key);
    expect(out.candidates).toContainEqual({
      personKey: 'bioguide:Z000001',
      bioguide: 'Z000001',
      wikipediaTitles: ['Fixture Senator'],
    });
    expect(out.candidates).toContainEqual({
      personKey: 'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
      bioguide: null,
      wikipediaTitles: ['Fixture Governor Person'],
    });
    expect(out.candidates).toContainEqual({
      personKey: 'wikidata:Q99999002',
      bioguide: null,
      wikipediaTitles: ['Fixture Pat Treasurer'],
    });
    // The co-op director is still written, as stage 2 wrote it.
    expect(out.people).toContainEqual(DIRECTOR);
  });

  it('a person who is also a stage 2 person is not duplicated', () => {
    const known = person(
      'openstates:ocd-person/00000000-0000-4000-8000-000000000001',
      'Fixture Governor Person',
      'Fixture',
      'Person',
    );
    const out = buildHolders(input({ knownPeople: [SENATOR, known] }));
    expect(out.people.filter((p) => p.source_key === known.source_key)).toEqual([known]);
    expect(out.officeholders.map((row) => row.person_key)).toContain(known.source_key);
  });

  it('no output row holds an address, phone or email', () => {
    const out = buildHolders(input());
    const strings: string[] = [];
    const walk = (value: unknown) => {
      if (typeof value === 'string') strings.push(value);
      else if (Array.isArray(value)) value.forEach(walk);
      else if (value !== null && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk([out.people, out.aliases, out.officeholders]);
    expect(strings.length).toBeGreaterThan(0);
    expect(strings.filter((s) => looksPersonal(s))).toEqual([]);
  });
});

describe('party evidence', () => {
  it("an executive's evidence reaches the resolver", () => {
    const out = buildHolders(input());
    const key = `openstates:${GOVERNOR.id}`;
    const evidence = out.partyEvidence.get(key) ?? [];
    expect(evidence).toEqual([
      {
        family: 'openstates',
        partyKey: 'democratic',
        label: 'Democratic',
        sourceUrl: EXECUTIVE_TREE,
        quote: `${GOVERNOR.id}, party Democratic`,
        checkedAt: '2026-11-26T15:00:00.000Z',
        rank: 2,
      },
    ]);
    const resolved = resolveParty(key, evidence, new Date('2026-11-26T15:00:00.000Z'));
    expect(resolved.party).toBe('democratic');
    expect(resolved.meta).toMatchObject({ confidence: 'medium', source_url: EXECUTIVE_TREE });
    // Only the executive files state a party here: the Wikidata holder and stage 2's people have none.
    expect([...out.partyEvidence.keys()]).toEqual([key]);
  });

  it('an executive file with no current party gives no evidence', () => {
    const out = buildHolders(input({ executives: [{ ...GOVERNOR, party: null }] }));
    expect(out.partyEvidence.size).toBe(0);
  });
});

describe('Open States municipalities, committees, and aliases', () => {
  const mayorRef = {
    ...zzStatewideRef('mayor', 'mayor'),
    slug: 'zz-oakville-mayor',
    jurisdiction_key: 'tiger:place:9900001',
    jurisdiction_kind: 'city' as const,
    office_type_id: 'mayor',
  };

  const office = { ...mayorRef, placeholder: false };
  const city = {
    source_key: 'tiger:place:9900001',
    kind: 'city' as const,
    name: 'Oakville city',
    state: 'ZZ',
    census_id: null,
    parent_key: 'state:ZZ',
    population: 50000,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
  const role: MunicipalityRole = {
    type: 'mayor',
    jurisdictionId: 'ocd-jurisdiction/country:us/state:zz/place:oakville/government',
    placeSlug: 'oakville',
    placeName: 'Oakville',
    startDate: '2025-01-01',
    endDate: '2029-01-01',
  };
  const mayor: MunicipalityPerson = {
    id: 'ocd-person/00000000-0000-4000-8000-000000000055',
    state: 'ZZ',
    name: 'Fixture Mayor',
    givenName: 'Fixture',
    familyName: 'Mayor',
    party: null,
    roles: [role],
    links: ['https://www.oakville.gov/mayor'],
    sources: ['https://www.oakville.gov/mayor'],
    otherNames: ['Mayor, F.'],
  };
  const mayorKey = `openstates:${mayor.id}`;
  const current = { ...mayor, party: 'Democratic' };

  function municipal(overrides: Partial<PeopleInput> = {}) {
    return buildHolders(
      input({
        officeRefs: [mayorRef],
        municipalOffices: [office],
        jurisdictions: [city],
        municipalities: [current],
        ...overrides,
      }),
    );
  }

  it('attaches declared municipal party proof once, ignoring past and future terms', () => {
    const out = municipal({
      municipalities: [
        {
          ...current,
          roles: [
            { ...role, endDate: '2026-11-25' },
            role,
            { ...role },
            { ...role, startDate: '2026-11-27' },
          ],
        },
      ],
    });
    expect(out.counts.municipal_mayors).toBe(1);
    const evidence = out.partyEvidence.get(mayorKey) ?? [];
    expect(evidence).toHaveLength(1);
    expect(resolveParty(mayorKey, evidence, input().now)).toMatchObject({
      party: 'democratic',
      meta: {
        confidence: 'medium',
        source_url: 'https://github.com/openstates/people/tree/main/data/zz/municipalities',
        quote: `${mayor.id}, party Democratic`,
      },
    });
  });

  it('reuses the Congress bioguide person when a municipal mayor matches a former member by Wikidata QID', () => {
    const out = municipal({
      municipalities: [
        {
          ...current,
          wikidataQid: 'Q99000123',
        },
      ],
      history: {
        stateFips: '99',
        currentMembers: [],
        pastMembers: [
          {
            bioguide: 'F000123',
            ids: { lis: null, fec: [], icpsr: null, wikidata: 'Q99000123' },
            name: {
              first: 'Fixture',
              middle: null,
              last: 'Former Rep',
              suffix: null,
              full: 'Fixture Former Rep',
            },
            parties: ['Democrat'],
            terms: [],
          },
        ],
        congressCheckedAt: '2026-11-20T00:00:00.000Z',
        legislators: [],
        openStatesCheckedAt: '2026-11-20T00:00:00.000Z',
        overlap: new Map(),
        overlapYears: [],
      },
    });
    expect(out.counts.municipal_mayors).toBe(1);
    expect(out.people.map((p) => p.source_key)).toContain('bioguide:F000123');
    expect(out.people.map((p) => p.source_key)).not.toContain(mayorKey);
    expect(out.officeholders).toContainEqual(
      expect.objectContaining({
        office_key: 'zz-oakville-mayor',
        person_key: 'bioguide:F000123',
      }),
    );
    expect(out.aliases.map((a) => `${a.person_key}|${a.alias}`)).toContain(
      'bioguide:F000123|Mayor, F.',
    );
  });

  it('requires a single confirmed non-placeholder office and reference in the right city', () => {
    const other = { ...mayorRef, slug: 'zz-oakville-other-mayor' };
    for (const overrides of [
      { municipalOffices: [] },
      { municipalOffices: [{ ...office, placeholder: true }] },
      { municipalOffices: [{ ...office, jurisdiction_key: 'tiger:place:9900002' }] },
      { municipalOffices: [{ ...office, office_type_id: 'city-council' }] },
      { municipalOffices: [office, { ...other, placeholder: false }] },
      { officeRefs: [mayorRef, other] },
      { officeRefs: [other, mayorRef] },
      { officeRefs: [mayorRef, mayorRef] },
      {
        jurisdictions: [
          city,
          { ...city, source_key: 'tiger:place:9900002', name: 'Oakville town' },
        ],
      },
    ]) {
      const out = municipal(overrides);
      expect(out.officeholders).toEqual([]);
      expect(out.partyEvidence.has(mayorKey)).toBe(false);
    }
  });

  it('withholds conflicting current assignments, impossible dates and mismatched place identifiers', () => {
    const otherCity = {
      ...role,
      jurisdictionId: 'ocd-jurisdiction/country:us/state:zz/place:elsewhere/government',
      placeName: 'Elsewhere',
      placeSlug: 'elsewhere',
    };
    for (const roles of [
      [role, { ...role, startDate: null }],
      [{ ...role, endDate: '2030-01-01' }, role],
      [role, otherCity],
      [role, { ...role, startDate: '2025-01-01', endDate: '2024-02-01' }],
      [role, { ...role, type: 'council' }],
      [{ ...role, startDate: '2025-02-30' }],
      [{ ...role, jurisdictionId: role.jurisdictionId.replace('state:zz', 'state:xx') }],
      [{ ...otherCity, placeName: 'Oakville' }],
      [{ ...role, endDate: '2026-09-01' }],
      [{ ...role, startDate: '2026-11-27' }],
    ]) {
      const out = municipal({ municipalities: [{ ...current, roles }] });
      expect(out.officeholders).toEqual([]);
      expect(out.partyEvidence.has(mayorKey)).toBe(false);
    }
  });

  it('does not choose between competing current mayors or conflicting files', () => {
    for (const other of [
      { ...current, id: FORMER.id },
      { ...current, party: 'Republican' },
    ]) {
      const out = municipal({ municipalities: [current, other] });
      expect(out.officeholders).toEqual([]);
      expect(out.partyEvidence.size).toBe(0);
      expect(out.counts.municipal_ambiguous).toBe(1);
    }
  });

  it('matches municipal mayors, emits committee memberships for known people, and adds other_names aliases', () => {
    const legKey = 'openstates:ocd-person/00000000-0000-4000-8000-000000000099';
    const leg = person(legKey, 'Fixture Legislator', 'Fixture', 'Legislator');
    const out = buildHolders(
      input({
        knownPeople: [SENATOR, leg],
        knownSources: [
          SENATOR_SOURCE,
          {
            person_key: legKey,
            bioguide: null,
            wikipedia_urls: [],
            wikidata_qid: 'Q12345',
            nickname_alias: null,
            other_names: ['Legislator, F.', 'fixture@example.test'],
          },
        ],
        officeRefs: [
          zzStatewideRef('governor', 'governor'),
          zzStatewideRef('treasurer', 'state-treasurer'),
          mayorRef,
        ],
        jurisdictions: [city],
        municipalOffices: [office],
        municipalities: [mayor],
        committees: [
          {
            id: 'ocd-organization/00000000-0000-4000-8000-000000000101',
            state: 'ZZ',
            chamber: 'lower',
            name: 'Appropriations',
            parentId: null,
            website: 'https://legislature.zz.gov/appropriations',
            sourceUrl: 'https://legislature.zz.gov/committees',
            members: [
              { personId: 'ocd-person/00000000-0000-4000-8000-000000000099', role: 'chair' },
              { personId: 'ocd-person/00000000-0000-4000-8000-000000000888', role: 'member' },
            ],
          },
        ],
      }),
    );

    expect(out.partyEvidence.has(mayorKey)).toBe(false);
    expect(out.people.find((p) => p.source_key === mayorKey)?.website).toBe(
      'https://www.oakville.gov/mayor',
    );
    expect(out.officeholders.find((o) => o.person_key === mayorKey)).toMatchObject({
      office_key: 'zz-oakville-mayor',
      since: '2025-01-01',
      term_end: '2029-01-01',
    });
    const aliasList = out.aliases.map((a) => `${a.person_key}|${a.alias}`);
    expect(aliasList).toContain(`${legKey}|Legislator, F.`);
    expect(aliasList).not.toContain(`${legKey}|fixture@example.test`);
    expect(aliasList).toContain(`${mayorKey}|Mayor, F.`);
    expect(out.committees).toEqual([
      {
        source_key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000101',
        state: 'ZZ',
        chamber: 'lower',
        name: 'Appropriations',
        parent_key: null,
        website: 'https://legislature.zz.gov/appropriations',
        source_url: 'https://legislature.zz.gov/committees',
      },
    ]);
    expect(out.committeeMemberships).toEqual([
      {
        source_key: `openstates:ocd-organization/00000000-0000-4000-8000-000000000101|${legKey}`,
        committee_key: 'openstates:ocd-organization/00000000-0000-4000-8000-000000000101',
        person_key: legKey,
        role: 'chair',
      },
    ]);
    expect(out.counts.committee_members_total).toBe(2);
    expect(out.counts.committee_members_skipped).toBe(1);
    expect(out.committeeUnknownMemberAlarm).toEqual({
      state: 'ZZ',
      total: 2,
      skipped: 1,
      skippedPercent: 50,
      thresholdPercent: 2,
      missingPersonKeys: ['openstates:ocd-person/00000000-0000-4000-8000-000000000888'],
    });
  });

  it('emits a structured unknown-member alarm only when more than 2% of committee members are skipped', () => {
    const known = Array.from({ length: 100 }, (_, i) => {
      const id = `ocd-person/00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
      return {
        id,
        row: person(
          `openstates:${id}`,
          `Fixture Member ${String(i + 1)}`,
          'Fixture',
          `Member${String(i + 1)}`,
        ),
      };
    });
    const makeCommittee = (skippedCount: number) => ({
      id: 'ocd-organization/00000000-0000-4000-8000-000000000201',
      state: 'ZZ',
      chamber: 'lower' as const,
      name: 'Ways and Means',
      parentId: null,
      website: null,
      sourceUrl: null,
      members: [
        ...known.slice(0, 100 - skippedCount).map((k) => ({ personId: k.id, role: 'member' })),
        ...Array.from({ length: skippedCount }, (_, i) => ({
          personId: `ocd-person/00000000-0000-4000-9999-${String(i + 1).padStart(12, '0')}`,
          role: 'member',
        })),
      ],
    });

    const atThreshold = buildHolders(
      input({
        knownPeople: known.map((k) => k.row),
        committees: [makeCommittee(2)],
      }),
    );
    expect(atThreshold.counts.committee_members_total).toBe(100);
    expect(atThreshold.counts.committee_members_skipped).toBe(2);
    expect(atThreshold.committeeUnknownMemberAlarm).toBeNull();

    const overThreshold = buildHolders(
      input({
        knownPeople: known.map((k) => k.row),
        committees: [makeCommittee(3)],
      }),
    );
    expect(overThreshold.counts.committee_members_total).toBe(100);
    expect(overThreshold.counts.committee_members_skipped).toBe(3);
    expect(overThreshold.committeeUnknownMemberAlarm).toEqual({
      state: 'ZZ',
      total: 100,
      skipped: 3,
      skippedPercent: 3,
      thresholdPercent: 2,
      missingPersonKeys: [
        'openstates:ocd-person/00000000-0000-4000-9999-000000000001',
        'openstates:ocd-person/00000000-0000-4000-9999-000000000002',
        'openstates:ocd-person/00000000-0000-4000-9999-000000000003',
      ],
    });
  });

  it('holds statewide executives past archive end date and prefers cited template term_start', async () => {
    const citedTemplate = withGroundedTermStart(await zzTemplateOutput());
    // zzTemplate governor term_start is second Monday in January -> 2027-01-11.
    // Archive ends the governor early on 2027-01-04 (like IL): stay current through 2027-01-10,
    // then hold with term_ended_on = 2027-01-11 within the 60-day window.
    const outgoingGov: ExecutivePerson = {
      ...GOVERNOR,
      roles: [{ type: 'governor', startDate: '2023-01-09', endDate: '2027-01-04' }],
    };
    const stillCurrent = buildHolders(
      input({
        today: '2027-01-08',
        now: new Date('2027-01-08T15:00:00.000Z'),
        template: citedTemplate,
        rules: ZZ_RULES,
        officeRefs: [zzStatewideRef('governor', 'governor')],
        executives: [outgoingGov],
        wikidata: new Map(),
      }),
    );
    const jan8Row = stillCurrent.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(jan8Row).toBeDefined();
    expect(jan8Row?.term_ended_on).toBeUndefined();

    const held = buildHolders(
      input({
        today: '2027-01-15',
        now: new Date('2027-01-15T15:00:00.000Z'),
        template: citedTemplate,
        rules: ZZ_RULES,
        officeRefs: [zzStatewideRef('governor', 'governor')],
        executives: [outgoingGov],
        wikidata: new Map(),
      }),
    );
    const jan15Row = held.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(jan15Row?.term_ended_on).toBe('2027-01-11');
    expect(jan15Row?.field_meta['term_ended_on']?.source_url).toBe('https://example.test/zz/code');
    expect(held.counts.executives_held).toBe(1);

    // Past the 60-day hold window (2027-01-11 + 61 days = 2027-03-13), the ended holder expires.
    const expired = buildHolders(
      input({
        today: '2027-03-13',
        now: new Date('2027-03-13T15:00:00.000Z'),
        template: citedTemplate,
        rules: ZZ_RULES,
        officeRefs: [zzStatewideRef('governor', 'governor')],
        executives: [outgoingGov],
        wikidata: new Map(),
      }),
    );
    expect(expired.officeholders.find((h) => h.office_key === 'zz-governor')).toBeUndefined();
  });

  it('holds archive mayors past term end within 60 days and yields to a current successor', () => {
    const outgoingMayor: MunicipalityPerson = {
      ...current,
      roles: [{ ...role, startDate: '2023-01-01', endDate: '2026-12-31' }],
    };
    const heldJan10 = municipal({
      today: '2027-01-10',
      now: new Date('2027-01-10T15:00:00.000Z'),
      municipalities: [outgoingMayor],
    });
    expect(heldJan10.officeholders).toHaveLength(1);
    expect(heldJan10.officeholders[0]).toMatchObject({
      office_key: 'zz-oakville-mayor',
      term_ended_on: '2026-12-31',
    });
    expect(heldJan10.officeholders[0]?.field_meta['term_ended_on']?.source_url).toBe(
      'https://github.com/openstates/people/tree/main/data/zz/municipalities',
    );
    expect(heldJan10.counts.municipal_mayors_held).toBe(1);

    // When a successor is current, the successor wins and the outgoing mayor is not held.
    const successor: MunicipalityPerson = {
      ...current,
      id: 'ocd-person/00000000-0000-4000-8000-000000000098',
      name: 'New Oakville Mayor',
      givenName: 'New',
      familyName: 'Mayor',
      roles: [{ ...role, startDate: '2027-01-01', endDate: '2030-12-31' }],
    };
    const replaced = municipal({
      today: '2027-01-10',
      now: new Date('2027-01-10T15:00:00.000Z'),
      municipalities: [outgoingMayor, successor],
    });
    expect(replaced.officeholders).toHaveLength(1);
    expect(replaced.officeholders[0]?.person_key).toBe(`openstates:${successor.id}`);
    expect(replaced.officeholders[0]?.term_ended_on).toBeUndefined();

    // Past 60 days after 2026-12-31 (2027-03-02), the hold expires.
    const expired = municipal({
      today: '2027-03-02',
      now: new Date('2027-03-02T15:00:00.000Z'),
      municipalities: [outgoingMayor],
    });
    expect(expired.officeholders).toEqual([]);
  });
});

const HISTORY = join(import.meta.dirname, '__fixtures__', 'history');
const CONGRESS_CHECKED = '2026-11-26T06:00:00.000Z';
const OPENSTATES_CHECKED = '2026-11-26T07:00:00.000Z';
const RETIRED_ID = 'ocd-person/00000000-0000-4000-8000-000000000301';
const MOVER = person('bioguide:Z000201', 'Fixture Mover', 'Fixture', 'Mover');

/** A stage 2 office of the fixture state ZZ (state FIPS 99 in these tests). */
function seatRef(slug: string, officeType: string, districtKey: string): OfficeRefRow {
  return OfficeRefRowSchema.parse({
    ...zzStatewideRef('seat', officeType),
    slug,
    identity: `state:ZZ|${officeType}|${districtKey}`,
    origin: 's02-known',
    template_key: null,
    district_key: districtKey,
  });
}

const SEAT_REFS = [
  seatRef('zz-us-house-1', 'us-house', 'tiger:cd:9901'),
  seatRef('zz-us-house-2', 'us-house', 'tiger:cd:9902'),
  seatRef('zz-us-senate-class-1', 'us-senate', 'state:ZZ'),
  seatRef('zz-us-senate-class-2', 'us-senate', 'state:ZZ'),
  seatRef('zz-us-senate-class-3', 'us-senate', 'state:ZZ'),
  seatRef('zz-state-house-7', 'state-house', 'tiger:sldl:99007'),
];

/** Every past district of the fixtures overlaps today's, except House district 1 on the 2018 map. */
const OVERLAP = new Map([
  ['2016|cd|9901', 'tiger:cd:9901'],
  ['2016|cd|9902', 'tiger:cd:9902'],
  ['2016|sldl|99007', 'tiger:sldl:99007'],
  ['2018|sldl|99007', 'tiger:sldl:99007'],
]);

async function history(overrides: Partial<HolderHistory> = {}): Promise<HolderHistory> {
  const past = parsePastCongress(
    await readFile(join(HISTORY, 'zz-legislators-historical.yaml'), 'utf8'),
  );
  const current = parseCongressTerms(
    await readFile(join(HISTORY, 'zz-legislators-current.yaml'), 'utf8'),
  );
  const retired = parseExecutive(
    await readFile(join(HISTORY, 'zz-retired-Fixture-Retired-Legislator.yml'), 'utf8'),
    'zz',
  );
  if (!past.ok || !current.ok || retired === null) {
    throw new Error('a history fixture does not parse');
  }
  return {
    stateFips: '99',
    currentMembers: current.members,
    pastMembers: past.members,
    congressCheckedAt: CONGRESS_CHECKED,
    legislators: [{ ...retired, folder: 'retired' }],
    openStatesCheckedAt: OPENSTATES_CHECKED,
    overlap: OVERLAP,
    overlapYears: [2016, 2018, 2020],
    ...overrides,
  };
}

function pastInput(found: HolderHistory): PeopleInput {
  return input({
    knownPeople: [SENATOR, MOVER],
    officeRefs: [...input().officeRefs, ...SEAT_REFS],
    history: found,
  });
}

function pastRow(
  office: string,
  personKey: string,
  since: string,
  until: string,
  meta: { url: string; quote: string; checkedAt: string },
) {
  return {
    source_key: `${office}|${personKey}|${since}`,
    office_key: office,
    person_key: personKey,
    seat_label: null,
    since,
    until,
    term_end: null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: {
      since: {
        source_url: meta.url,
        quote: meta.quote,
        confidence: 'medium',
        checked_at: meta.checkedAt,
      },
    },
  };
}

describe('past holders since 2017', () => {
  it('the election year of a map, and the maps a holding was held on', () => {
    expect(mapYearOf('2017-01-03')).toBe(2016);
    expect(mapYearOf('2019-01-03')).toBe(2018);
    expect(mapYearOf('2018-04-10')).toBe(2016); // a special election on the old map
    expect(mapYearOf('2018-12-03')).toBe(2018); // a term that starts in the December after
    expect(mapYearsOf('2017-01-03', '2019-01-03')).toEqual([2016]);
    expect(mapYearsOf('2019-01-09', '2020-12-31')).toEqual([2018]);
    expect(mapYearsOf('2019-01-03', '2020-06-30')).toEqual([2018]);
    expect(mapYearsOf('2015-01-07', '2021-01-06')).toEqual([2014, 2016, 2018]);
  });

  it('a member who left in 2019, a senator who resigned and a legislator retired in 2020 get their rows', async () => {
    const out = buildHolders(pastInput(await history()));
    const past = out.officeholders.filter((row) => row.until !== null);
    const congress = { url: LEGISLATORS_HISTORICAL_URL, checkedAt: CONGRESS_CHECKED };
    const openStates = {
      url: 'https://github.com/openstates/people/tree/main/data/zz/retired',
      checkedAt: OPENSTATES_CHECKED,
    };
    expect(past).toEqual([
      pastRow('zz-state-house-7', `openstates:${RETIRED_ID}`, '2017-01-11', '2019-01-09', {
        ...openStates,
        quote: `${RETIRED_ID}, lower 7, start_date 2017-01-11, end_date 2019-01-09`,
      }),
      pastRow('zz-state-house-7', `openstates:${RETIRED_ID}`, '2019-01-09', '2020-12-31', {
        ...openStates,
        quote: `${RETIRED_ID}, lower 7, start_date 2019-01-09, end_date 2020-12-31`,
      }),
      pastRow('zz-us-house-1', 'bioguide:Z000201', '2017-01-03', '2019-01-03', {
        url: 'https://unitedstates.github.io/congress-legislators/legislators-current.yaml',
        checkedAt: CONGRESS_CHECKED,
        quote: 'bioguide Z000201, start 2017-01-03, end 2019-01-03',
      }),
      pastRow('zz-us-house-2', 'bioguide:Z000101', '2017-01-03', '2019-01-03', {
        ...congress,
        quote: 'bioguide Z000101, start 2017-01-03, end 2019-01-03',
      }),
      pastRow('zz-us-senate-class-1', 'bioguide:Z000103', '2013-01-03', '2018-01-02', {
        ...congress,
        quote: 'bioguide Z000103, start 2013-01-03, end 2018-01-02',
      }),
    ]);
    expect(out.counts).toMatchObject({
      past_people: 3,
      past_us_house: 2,
      past_us_senate: 1,
      past_state_house: 2,
      past_state_senate: 0,
      // Z000101's 2015 term, Z000201's 2019 term, and the retired legislator's 2011 term have no
      // district overlap in today's computed map years.
      past_no_office: 3,
      past_no_start: 0,
      past_person_unknown: 0,
    });
    // The past people, with their names and last party; the member of another state is not here.
    const byKey = new Map(out.people.map((p) => [p.source_key, p]));
    expect(byKey.get('bioguide:Z000101')).toMatchObject({
      name: 'Fixture Q. Leftin, Jr.',
      first_name: 'Fixture',
      middle_name: 'Q.',
      last_name: 'Leftin',
      suffix: 'Jr.',
      party: normaliseParty('Republican', parties),
      origin: {
        created_by: 'bundle',
        key: 'bioguide:Z000101',
        datasets: ['congress-legislators-terms'],
      },
    });
    expect(byKey.get('bioguide:Z000103')?.name).toBe('Fixture Resigned Senator');
    expect(byKey.get(`openstates:${RETIRED_ID}`)).toMatchObject({
      name: 'Fixture Retired Legislator',
      party: normaliseParty('Democratic', parties),
    });
    expect(byKey.has('bioguide:Z000105')).toBe(false);
    expect(byKey.has('bioguide:Z000104')).toBe(false);
    // A past person's other names are aliases; nothing personal reaches a row.
    expect(out.aliases.map((a) => a.alias)).toContain('Fix Legislator');
    expect(JSON.stringify(out)).not.toMatch(/fixture@|Capitol|555-01/);
  });

  it("current holders' rows, people and ids are unchanged", async () => {
    const without = buildHolders(
      input({ knownPeople: [SENATOR, MOVER], officeRefs: pastInput(await history()).officeRefs }),
    );
    const withHistory = buildHolders(pastInput(await history()));
    const current = withHistory.officeholders.filter((row) => row.until === null);
    expect(current).toEqual(without.officeholders);
    for (const row of current) {
      expect(row.source_key.endsWith('|')).toBe(true);
    }
    for (const person of without.people) {
      expect(withHistory.people.find((p) => p.source_key === person.source_key)).toEqual(person);
    }
    // The senator serves an unbroken run, so has no past row; a past row's key ends in its since.
    expect(withHistory.officeholders.some((row) => row.person_key === SENATOR.source_key)).toBe(
      false,
    );
    for (const row of withHistory.officeholders.filter((r) => r.until !== null)) {
      expect(row.source_key).toBe(`${row.office_key}|${row.person_key}|${row.since ?? ''}`);
    }
  });

  it('a past House district that fails the overlap gets no office, and its person is kept', async () => {
    const out = buildHolders(
      pastInput(
        await history({
          // House district 2 of the 2016 map overlaps no district of today's map.
          overlap: new Map([...OVERLAP].filter(([key]) => key !== '2016|cd|9902')),
        }),
      ),
    );
    expect(out.officeholders.filter((row) => row.person_key === 'bioguide:Z000101')).toEqual([]);
    expect(out.people.some((p) => p.source_key === 'bioguide:Z000101')).toBe(true);
    expect(out.counts.past_no_office).toBe(4);
    // A map year the overlap was not computed for matches nothing, whatever the overlap holds.
    const unchecked = buildHolders(pastInput(await history({ overlapYears: [2018, 2020] })));
    expect(
      unchecked.officeholders.filter((row) => row.office_key.startsWith('zz-us-house')),
    ).toEqual([]);
    expect(unchecked.counts.past_us_house).toBe(0);
  });

  it('a role with no start date gives no row, and a current member not of this state gives none', async () => {
    const found = await history();
    const [retired] = found.legislators;
    if (retired === undefined) throw new Error('no fixture legislator');
    const out = buildHolders(
      input({
        // The mover is not a person of this state's stage 2 output.
        knownPeople: [SENATOR],
        officeRefs: [...input().officeRefs, ...SEAT_REFS],
        history: {
          ...found,
          legislators: [
            {
              ...retired,
              roles: retired.roles.map((role) => ({ ...role, startDate: null })),
            },
          ],
        },
      }),
    );
    expect(out.officeholders.some((row) => row.person_key === `openstates:${RETIRED_ID}`)).toBe(
      false,
    );
    expect(out.people.some((p) => p.source_key === `openstates:${RETIRED_ID}`)).toBe(true);
    expect(out.officeholders.some((row) => row.person_key === MOVER.source_key)).toBe(false);
    expect(out.counts).toMatchObject({ past_no_start: 3, past_person_unknown: 1 });
  });
});

describe('past service admission', () => {
  it('withholds both sides of conflicting dates, duplicate seats and current-service overlaps', async () => {
    const h = await history();
    const old = h.legislators[0];
    if (!old) throw new Error('missing history fixture');
    const first = old.roles.find((r) => r.startDate === '2017-01-11');
    if (!first) throw new Error('missing fixture role');
    const assigned = (hist: HolderHistory) =>
      buildHolders(pastInput(hist)).officeholders.filter(
        (r) => r.office_key === 'zz-state-house-7',
      );
    expect(assigned({ ...h, legislators: [old, old] })).toEqual(assigned(h));
    const disputed = { ...old, roles: [first, { ...first, endDate: '2019-01-08' }] };
    expect(assigned({ ...h, legislators: [disputed] })).toEqual([]);
    const one = assigned(h)[0];
    if (!one) throw new Error('missing placed fixture');
    expect(assigned({ ...h, active: [{ ...one, since: null, until: null }] })).toEqual([]);
    expect(
      assigned({
        ...h,
        active: [{ ...one, person_key: 'another', since: '2019-01-09', until: null }],
      }),
    ).toEqual([one]);
    const input = pastInput(h);
    expect(
      buildHolders({
        ...input,
        officeRefs: input.officeRefs.map((r) => ({ ...r, seats: 2 })),
      }).officeholders.filter((r) => r.until !== null),
    ).toEqual([]);
  });
  it('does not promote a current, future or reversed term from the retired Congress file', async () => {
    const h = await history();
    const former = h.pastMembers.find((m) => m.bioguide === 'Z000103');
    const term = former?.terms[0];
    if (!former || !term) throw new Error('missing fixture member');
    for (const end of [term.start, '2099-01-01', pastInput(h).today]) {
      const out = buildHolders(
        pastInput({ ...h, pastMembers: [{ ...former, terms: [{ ...term, end }] }] }),
      );
      expect(out.officeholders.some((r) => r.person_key === 'bioguide:Z000103')).toBe(false);
    }
  });

  it('adds Wikidata Wikipedia title and Commons files for Open States executives without Wikipedia links', () => {
    const noLinksGov: ExecutivePerson = {
      ...GOVERNOR,
      links: [],
      sources: ['https://example.test/zz/governor'],
    };
    const out = buildHolders(
      input({
        executives: [noLinksGov],
        statewideWikidata: new Map([[noLinksGov.id, 'Q9990001']]),
        executiveMedia: new Map([
          [
            'Q9990001',
            {
              personQid: 'Q9990001',
              enwikiTitle: 'Fixture Governor Person',
              commonsFiles: ['Fixture Governor Official.jpg'],
            },
          ],
        ]),
      }),
    );
    const candidate = out.candidates.find((c) => c.personKey === `openstates:${noLinksGov.id}`);
    expect(candidate).toEqual({
      personKey: `openstates:${noLinksGov.id}`,
      bioguide: null,
      wikipediaTitles: ['Fixture Governor Person'],
      commonsFiles: ['Fixture Governor Official.jpg'],
    });
  });

  it('applies the cited Ohio Attorney General correction before the archive and expires on 2027-01-11', () => {
    const baseAg = template.template.statewide.find((e) => e.office_type === 'governor');
    if (baseAg === undefined) throw new Error('missing statewide fixture entry');
    const ohTemplate: TemplateOutput = {
      ...template,
      template: {
        ...template.template,
        state: 'OH',
        statewide: [
          {
            ...baseAg,
            key: 'attorney-general',
            office_type: 'attorney-general',
            title: 'Ohio Attorney General',
          },
        ],
      },
    };
    const ohAgRef = OfficeRefRowSchema.parse({
      ...zzStatewideRef('governor', 'governor'),
      slug: 'oh-attorney-general',
      jurisdiction_key: 'state:OH',
      district_key: 'tiger:state:OH',
      office_type_id: 'attorney-general',
      template_key: 'attorney-general',
      schedule: null,
      track_set: null,
    });
    const staleArchiveAg: ExecutivePerson = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000099',
      state: 'OH',
      name: 'Dave Yost',
      givenName: 'Dave',
      familyName: 'Yost',
      party: 'Republican',
      roles: [{ type: 'attorney general', startDate: '2019-01-14', endDate: '2027-01-11' }],
      links: [],
      sources: [],
    };
    const incomingArchiveAg: ExecutivePerson = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000100',
      state: 'OH',
      name: 'Incoming Elected AG',
      givenName: 'Incoming',
      familyName: 'AG',
      party: 'Republican',
      roles: [{ type: 'attorney general', startDate: '2027-01-11', endDate: '2031-01-13' }],
      links: [],
      sources: [],
    };

    const duringCorrection = buildHolders({
      ...input({
        state: 'OH',
        today: '2026-12-25',
        template: ohTemplate,
        officeRefs: [ohAgRef],
        executives: [staleArchiveAg, incomingArchiveAg],
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
      }),
    });
    const agHolder = duringCorrection.officeholders.find(
      (h) => h.office_key === 'oh-attorney-general',
    );
    expect(agHolder).toBeDefined();
    expect(agHolder?.person_key).toBe('state:OH:attorney-general:andy-wilson');
    expect(agHolder?.since).toBe('2026-06-07');
    expect(agHolder?.term_end).toBe('2027-01-11');
    const agPerson = duringCorrection.people.find(
      (p) => p.source_key === 'state:OH:attorney-general:andy-wilson',
    );
    expect(agPerson).toMatchObject({
      name: 'Andy Wilson',
      first_name: 'Andy',
      last_name: 'Wilson',
      party: 'republican',
    });
    expect(
      duringCorrection.partyEvidence.get('state:OH:attorney-general:andy-wilson'),
    ).toMatchObject([
      {
        family: 'state',
        partyKey: 'republican',
        sourceUrl: 'https://www.ohioattorneygeneral.gov/About-AG',
      },
    ]);

    // Once the next elected officer's term begins on 2027-01-11, the correction expires so it never
    // hides the newly elected Attorney General.
    const afterTermEnd = buildHolders({
      ...input({
        state: 'OH',
        today: '2027-01-11',
        template: ohTemplate,
        officeRefs: [ohAgRef],
        executives: [incomingArchiveAg],
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
      }),
    });
    expect(
      afterTermEnd.officeholders.find((h) => h.office_key === 'oh-attorney-general')?.person_key,
    ).toBe(`openstates:${incomingArchiveAg.id}`);
  });

  it('prefers statutory term_end over a wrong-cycle archive date and skips South Dakota 20-day window rules', async () => {
    const flOut0 = structuredClone(await zzTemplateOutput());
    const govEntry = flOut0.template.statewide.find((e) => e.office_type === 'governor');
    if (govEntry === undefined) throw new Error('missing governor');
    govEntry.stagger = [{ group: 'A', seats: 1, every: 4, first: 2022 }];
    govEntry.term_start = {
      value: { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'tue', year_offset: 1 },
      source_url: 'https://example.test/fl/const-art-4-s-5',
      quote:
        'The governor shall take office on the first Tuesday after the first Monday in January.',
      citation: 'Fla. Const. art. IV, s. 5(a)',
    };
    const groundedFl = withGroundedTermStart(flOut0);

    const wrongCycleExec: ExecutivePerson = {
      ...GOVERNOR,
      roles: [{ type: 'governor', startDate: '2023-01-03', endDate: '2029-01-02' }],
    };
    const flOut = buildHolders(
      input({
        today: '2026-12-25',
        template: groundedFl,
        rules: ZZ_RULES,
        officeRefs: [
          { ...governorRef2028(), stagger: [{ group: 'A', seats: 1, every: 4, first: 2022 }] },
        ],
        executives: [wrongCycleExec],
      }),
    );
    const flRow = flOut.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(flRow?.term_end).toBe('2027-01-05');
    expect(flRow?.field_meta['term_end']).toMatchObject({
      source_url: 'https://example.test/fl/const-art-4-s-5',
      rule_citation: 'Fla. Const. art. IV, s. 5(a)',
      conflict: [expect.objectContaining({ value: '2029-01-02' })],
    });

    // South Dakota SDCL 3-1-2 (20-day qualification window) must NOT override the archive date.
    const sdOut0 = structuredClone(await zzTemplateOutput());
    const sdGov = sdOut0.template.statewide.find((e) => e.office_type === 'governor');
    if (sdGov === undefined) throw new Error('missing governor');
    sdGov.term_start = {
      value: { kind: 'on_or_after', month: 1, from_day: 2, weekday: 'tue', year_offset: 1 },
      source_url: 'https://sdlegislature.gov/api/Statutes/3-1-2.html',
      quote: 'Officers shall qualify within twenty days after the first Tuesday.',
      citation: 'SDCL 3-1-2',
    };
    const sdOut = buildHolders(
      input({
        template: withGroundedTermStart(sdOut0),
        rules: ZZ_RULES,
        officeRefs: [governorRef2028()],
      }),
    );
    const sdRow = sdOut.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(sdRow?.term_end).toBe('2029-01-01');
  });
});

describe('past governors and January 2027 handover transitions', () => {
  function stateGovTemplate(state: string, termStartDay: number | null): TemplateOutput {
    const baseGov = template.template.statewide.find((e) => e.office_type === 'governor');
    if (baseGov === undefined) throw new Error('missing statewide governor fixture');
    return {
      ...template,
      template: {
        ...template.template,
        state,
        statewide: [
          {
            ...baseGov,
            key: 'governor',
            office_type: 'governor',
            title: `Governor of ${state}`,
            term_start:
              termStartDay === null
                ? {
                    value: {
                      kind: 'on_or_after',
                      month: 1,
                      from_day: 2,
                      weekday: 'mon',
                      year_offset: 1,
                    },
                    source_url: 'https://example.test/gov/term-start',
                    quote: 'First Monday after January 1 following election.',
                    citation: `${state} Const.`,
                  }
                : {
                    value: { month: 1, day: termStartDay, nth_weekday: null, year_offset: 1 },
                    source_url: 'https://example.test/gov/term-start',
                    quote: `Beginning on January ${String(termStartDay)} following election.`,
                    citation: `${state} Const.`,
                  },
          },
        ],
      },
    };
  }

  function stateGovRef(state: string): OfficeRefRow {
    const lower = state.toLowerCase();
    return OfficeRefRowSchema.parse({
      ...zzStatewideRef('governor', 'governor'),
      slug: `${lower}-governor`,
      identity: `state:${state}|governor|state:${state}`,
      jurisdiction_key: `state:${state}`,
      district_key: `tiger:state:${state}`,
      office_type_id: 'governor',
      template_key: 'governor',
      schedule: null,
      track_set: null,
    });
  }

  function execIndexFor(state: string, out: ReturnType<typeof buildHolders>) {
    const slug = `${state.toLowerCase()}-governor`;
    return buildHolderIndex({
      fullVersion: '2027-01-04',
      people: out.people.map((p) =>
        HolderPersonRowSchema.parse({
          source_key: p.source_key,
          name: p.name,
          first_name: p.first_name,
          last_name: p.last_name,
        }),
      ),
      officeholders: out.officeholders.map((h) =>
        HolderOfficeholderRowSchema.parse({
          office_key: h.office_key,
          person_key: h.person_key,
          since: h.since,
          until: h.until,
        }),
      ),
      offices: [
        HolderOfficeRowSchema.parse({
          source_key: slug,
          office_type_id: 'governor',
          jurisdiction_key: `state:${state}`,
        }),
      ],
      jurisdictions: [
        HolderJurisdictionRowSchema.parse({
          source_key: `state:${state}`,
          kind: 'state',
          name: state,
          state,
        }),
      ],
    });
  }

  it.each([
    {
      state: 'MI',
      leavingQid: 'Q5607720',
      priorQid: 'Q887111',
      priorLabel: 'Fixture Prior Michigan',
      leavingName: 'Fixture Outgoing Michigan',
      incomingName: 'Fixture Incoming Michigan',
    },
    {
      state: 'NM',
      leavingQid: 'Q3917203',
      priorQid: 'Q256334',
      priorLabel: 'Fixture Prior NewMexico',
      leavingName: 'Fixture Outgoing NewMexico',
      incomingName: 'Fixture Incoming NewMexico',
    },
  ])(
    'preserves the leaving governor with explicit until on the Jan 1 handover in $state and links historical executive acts',
    async ({ state, leavingQid, priorQid, priorLabel, leavingName, incomingName }) => {
      const [govTermsFile, swFile] = await Promise.all([
        loadGovernorTerms(),
        loadStatewideWikidata(),
      ]);
      const statewideWikidata = new Map(
        swFile.entries.map((entry) => [entry.person_id, entry.wikidata_qid]),
      );
      const leavingOcd = swFile.entries.find((e) => e.wikidata_qid === leavingQid)?.person_id;
      if (leavingOcd === undefined) throw new Error(`missing mapping for ${leavingQid}`);
      const incomingOcd = `ocd-person/00000000-0000-4000-8000-000000001${state === 'MI' ? '001' : '002'}`;

      // Even if Open States omits end_date on the leaving governor while adding the incoming
      // governor, the verified governor terms table ends the leaving term on 2027-01-01.
      const leavingExec: ExecutivePerson = {
        id: leavingOcd,
        state,
        name: leavingName,
        givenName: 'Fixture',
        familyName: leavingName.split(' ').at(-1) ?? null,
        party: 'Democratic',
        roles: [{ type: 'governor', startDate: '2019-01-01', endDate: null }],
        links: [],
        sources: [],
      };
      const incomingExec: ExecutivePerson = {
        id: incomingOcd,
        state,
        name: incomingName,
        givenName: 'Fixture',
        familyName: incomingName.split(' ').at(-1) ?? null,
        party: 'Democratic',
        roles: [{ type: 'governor', startDate: '2027-01-01', endDate: '2031-01-01' }],
        links: [],
        sources: [],
      };
      const govTerms = govTermsFile.entries.filter((e) => e.state === state);
      const labels = new Map([
        [priorQid, { personQid: priorQid, label: priorLabel, enwikiTitle: priorLabel }],
      ]);

      // Dec 31, 2026: leaving governor is current (until: null), prior governor is past (until: 2019-01-01).
      const dec31 = buildHolders(
        input({
          state,
          today: '2026-12-31',
          now: new Date('2026-12-31T15:00:00.000Z'),
          knownPeople: [],
          knownSources: [],
          coopPeople: [],
          template: stateGovTemplate(state, 1),
          officeRefs: [stateGovRef(state)],
          executives: [leavingExec, incomingExec],
          wikidata: new Map(),
          statewideWikidata,
          governorTerms: govTerms,
          governorLabels: labels,
        }),
      );
      expect(dec31.officeholders.map((h) => [h.person_key, h.since, h.until])).toEqual([
        [`openstates:${leavingOcd}`, '2019-01-01', null],
        [`wikidata:${priorQid}`, '2011-01-01', '2019-01-01'],
      ]);

      // Jan 1, 2027 (handover day): incoming governor becomes current, leaving governor stays as a
      // past row with explicit until: 2027-01-01 under the exact same openstates: person key.
      const jan1 = buildHolders(
        input({
          state,
          today: '2027-01-01',
          now: new Date('2027-01-01T15:00:00.000Z'),
          knownPeople: [],
          knownSources: [],
          coopPeople: [],
          template: stateGovTemplate(state, 1),
          officeRefs: [stateGovRef(state)],
          executives: [leavingExec, incomingExec],
          wikidata: new Map(),
          statewideWikidata,
          governorTerms: govTerms,
          governorLabels: labels,
        }),
      );
      expect(jan1.officeholders.map((h) => [h.person_key, h.since, h.until])).toEqual([
        [`openstates:${incomingOcd}`, '2027-01-01', null],
        [`openstates:${leavingOcd}`, '2019-01-01', '2027-01-01'],
        [`wikidata:${priorQid}`, '2011-01-01', '2019-01-01'],
      ]);
      expect(jan1.counts.executive_ambiguous).toBe(0);
      expect(jan1.counts.past_governor).toBe(2);

      // Historical bill signings link cleanly to the governor of each date, and handover-day acts
      // stay unattributed (several_rows) rather than being misattributed to the incoming governor.
      const holderIdx = execIndexFor(state, jan1);
      const officeSlug = `${state.toLowerCase()}-governor`;
      const bills = new Map([
        [
          'ocd-bill/00000000-0000-4000-8000-000000000011',
          { identifier: 'HB 11', title: '2018 Act', sourceUrl: 'https://legislature.gov/hb11' },
        ],
        [
          'ocd-bill/00000000-0000-4000-8000-000000000012',
          { identifier: 'HB 12', title: '2026 Act', sourceUrl: 'https://legislature.gov/hb12' },
        ],
        [
          'ocd-bill/00000000-0000-4000-8000-000000000013',
          { identifier: 'HB 13', title: 'Handover Act', sourceUrl: 'https://legislature.gov/hb13' },
        ],
        [
          'ocd-bill/00000000-0000-4000-8000-000000000014',
          { identifier: 'HB 14', title: '2027 Act', sourceUrl: 'https://legislature.gov/hb14' },
        ],
      ]);
      const actions = [
        {
          billId: 'ocd-bill/00000000-0000-4000-8000-000000000011',
          description: 'Signed by Governor',
          date: '2018-06-15',
          classification: ['executive-signature'],
          order: 1,
        },
        {
          billId: 'ocd-bill/00000000-0000-4000-8000-000000000012',
          description: 'Signed by Governor',
          date: '2026-12-31',
          classification: ['executive-signature'],
          order: 1,
        },
        {
          billId: 'ocd-bill/00000000-0000-4000-8000-000000000013',
          description: 'Signed by Governor',
          date: '2027-01-01',
          classification: ['executive-signature'],
          order: 1,
        },
        {
          billId: 'ocd-bill/00000000-0000-4000-8000-000000000014',
          description: 'Signed by Governor',
          date: '2027-01-02',
          classification: ['executive-signature'],
          order: 1,
        },
      ];
      const execOut = executiveActionsFromBillActions(
        state,
        bills,
        actions,
        holderIdx,
        officeSlug,
        '2027-01-02T12:00:00.000Z',
      ).output;
      const byId = new Map(execOut.rows.map((r) => [r.identifier, r]));
      expect(byId.get('HB 11')?.person_key).toBe(`wikidata:${priorQid}`);
      expect(byId.get('HB 12')?.person_key).toBe(`openstates:${leavingOcd}`);
      expect(byId.get('HB 13')?.person_key).toBeNull();
      expect(byId.get('HB 14')?.person_key).toBe(`openstates:${incomingOcd}`);
      expect(execOut.report.holder).toMatchObject({ resolved: 3, several_rows: 1, no_row: 0 });
    },
  );

  it.each([
    { state: 'CA', leavingQid: 'Q461391', leavingSince: '2019-01-07' },
    { state: 'MN', leavingQid: 'Q2434360', leavingSince: '2019-01-07' },
    { state: 'NV', leavingQid: 'Q28033703', leavingSince: '2023-01-02' },
    { state: 'WI', leavingQid: 'Q7822309', leavingSince: '2019-01-07' },
    { state: 'WY', leavingQid: 'Q6767775', leavingSince: '2019-01-07' },
  ])(
    'transitions $state cleanly on Jan 4, 2027 while keeping the leaving governor as a past row',
    async ({ state, leavingQid, leavingSince }) => {
      const [govTermsFile, swFile] = await Promise.all([
        loadGovernorTerms(),
        loadStatewideWikidata(),
      ]);
      const statewideWikidata = new Map(
        swFile.entries.map((entry) => [entry.person_id, entry.wikidata_qid]),
      );
      const leavingOcd = swFile.entries.find((e) => e.wikidata_qid === leavingQid)?.person_id;
      if (leavingOcd === undefined) throw new Error(`missing mapping for ${leavingQid}`);
      const incomingOcd = `ocd-person/00000000-0000-4000-8000-0000000020${state.charCodeAt(0).toString().slice(-2)}`;
      const leavingExec: ExecutivePerson = {
        id: leavingOcd,
        state,
        name: `Fixture Outgoing ${state}`,
        givenName: 'Fixture',
        familyName: state,
        party: 'Democratic',
        roles: [{ type: 'governor', startDate: leavingSince, endDate: '2027-01-04' }],
        links: [],
        sources: [],
      };
      const incomingExec: ExecutivePerson = {
        id: incomingOcd,
        state,
        name: `Fixture Incoming ${state}`,
        givenName: 'Fixture',
        familyName: `Next${state}`,
        party: 'Democratic',
        roles: [{ type: 'governor', startDate: '2027-01-04', endDate: '2031-01-06' }],
        links: [],
        sources: [],
      };
      const govTerms = govTermsFile.entries.filter((e) => e.state === state);
      const labels = new Map(
        govTerms
          .filter((e) => e.person_id !== leavingQid)
          .map((e, idx) => [
            e.person_id,
            {
              personQid: e.person_id,
              label: `Fixture Former ${state} ${String(idx + 1)}`,
              enwikiTitle: null,
            },
          ]),
      );

      const jan4 = buildHolders(
        input({
          state,
          today: '2027-01-04',
          now: new Date('2027-01-04T15:00:00.000Z'),
          knownPeople: [],
          knownSources: [],
          coopPeople: [],
          template: stateGovTemplate(state, null),
          officeRefs: [stateGovRef(state)],
          executives: [leavingExec, incomingExec],
          wikidata: new Map(),
          statewideWikidata,
          governorTerms: govTerms,
          governorLabels: labels,
        }),
      );
      const leavingRow = jan4.officeholders.find(
        (h) => h.person_key === `openstates:${leavingOcd}`,
      );
      const incomingRow = jan4.officeholders.find(
        (h) => h.person_key === `openstates:${incomingOcd}`,
      );
      expect(leavingRow).toMatchObject({ since: leavingSince, until: '2027-01-04' });
      expect(incomingRow).toMatchObject({ since: '2027-01-04', until: null });

      const holderIdx = execIndexFor(state, jan4);
      const slug = `${state.toLowerCase()}-governor`;
      expect(resolveHolder(holderIdx, slug, '2027-01-03', null).personKey).toBe(
        `openstates:${leavingOcd}`,
      );
      expect(resolveHolder(holderIdx, slug, '2027-01-04', null)).toEqual({
        personKey: null,
        basis: null,
        conflict: null,
        reason: 'several_rows',
      });
      expect(resolveHolder(holderIdx, slug, '2027-01-05', null).personKey).toBe(
        `openstates:${incomingOcd}`,
      );
      // Nevada has two prior governors before the 2023-01-02 governor (2011..2019 and 2019..2023).
      if (state === 'NV') {
        expect(resolveHolder(holderIdx, slug, '2021-06-01', null).personKey).toBe(
          'wikidata:Q16185594',
        );
        expect(resolveHolder(holderIdx, slug, '2018-06-01', null).personKey).toBe(
          'wikidata:Q714516',
        );
      }
    },
  );

  it('joins a past governor who sits in Congress by Wikidata ID as one person, not two', async () => {
    const govTerms = (await loadGovernorTerms()).entries.filter((e) => e.state === 'WV');
    const senator = person('bioguide:J000312', 'Fixture WV Senator', 'Fixture', 'Senator');
    const currentGov: ExecutivePerson = {
      id: 'ocd-person/cf5ab5dc-33c4-4d93-a810-f42cd6f98f5d',
      state: 'WV',
      name: 'Fixture Current WV Governor',
      givenName: 'Fixture',
      familyName: 'CurrentGov',
      party: 'Republican',
      roles: [{ type: 'governor', startDate: '2025-01-13', endDate: '2029-01-15' }],
      links: [],
      sources: [],
    };
    const retiredJustice: ExecutivePerson = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000777',
      state: 'WV',
      name: 'Fixture WV Senator',
      givenName: 'Fixture',
      familyName: 'Senator',
      party: 'Republican',
      wikidataQid: 'Q20684288',
      roles: [{ type: 'governor', startDate: '2017-01-16', endDate: '2025-01-13' }],
      links: [],
      sources: [],
    };
    const out = buildHolders(
      input({
        state: 'WV',
        today: '2026-12-26',
        now: new Date('2026-12-26T15:00:00.000Z'),
        knownPeople: [senator],
        knownSources: [
          {
            person_key: 'bioguide:J000312',
            bioguide: 'J000312',
            wikipedia_urls: [],
            wikidata_qid: 'Q20684288',
            nickname_alias: null,
          },
        ],
        coopPeople: [],
        template: stateGovTemplate('WV', 13),
        officeRefs: [stateGovRef('WV')],
        executives: [currentGov],
        wikidata: new Map(),
        governorTerms: govTerms,
        governorLabels: new Map([
          ['Q888517', { personQid: 'Q888517', label: 'Fixture Prior WV', enwikiTitle: null }],
        ]),
        history: {
          stateFips: '54',
          currentMembers: [
            {
              bioguide: 'J000312',
              wikidata: 'Q20684288',
              terms: [
                {
                  type: 'sen',
                  start: '2025-01-14',
                  end: '2031-01-03',
                  state: 'WV',
                  district: null,
                  senateClass: 1,
                },
              ],
            },
          ],
          pastMembers: [],
          congressCheckedAt: CONGRESS_CHECKED,
          legislators: [],
          pastGovernors: [{ ...retiredJustice, folder: 'retired' }],
          openStatesCheckedAt: OPENSTATES_CHECKED,
          overlap: new Map(),
          overlapYears: [],
        },
      }),
    );

    // One person record for the senator/ex-governor under bioguide:J000312, never duplicated under
    // openstates: or wikidata:.
    expect(out.people.filter((p) => p.source_key === 'bioguide:J000312')).toHaveLength(1);
    expect(out.people.some((p) => p.source_key === 'wikidata:Q20684288')).toBe(false);
    expect(out.people.some((p) => p.source_key === `openstates:${retiredJustice.id}`)).toBe(false);
    expect(out.officeholders.map((h) => [h.person_key, h.since, h.until])).toEqual([
      ['bioguide:J000312', '2017-01-16', '2025-01-13'],
      [`openstates:${currentGov.id}`, '2025-01-13', null],
      ['wikidata:Q888517', '2010-11-15', '2017-01-16'],
    ]);
  });

  it('retains a short acting governor alongside a concurrent legislative term and keeps held governors non-duplicated', async () => {
    const nhTerms = (await loadGovernorTerms()).entries.filter((e) => e.state === 'NH');
    const currentNh: ExecutivePerson = {
      id: 'ocd-person/3eabef50-7d86-44cf-87db-8c549d2d21bd',
      state: 'NH',
      name: 'Fixture Current NH',
      givenName: 'Fixture',
      familyName: 'CurrentNH',
      party: 'Republican',
      roles: [{ type: 'governor', startDate: '2025-01-09', endDate: '2027-01-07' }],
      links: [],
      sources: [],
    };
    const actingSenator: ExecutivePerson = {
      id: 'ocd-person/00000000-0000-4000-8000-000000000881',
      state: 'NH',
      name: 'Fixture Acting NH',
      givenName: 'Fixture',
      familyName: 'ActingNH',
      party: 'Republican',
      wikidataQid: 'Q16193758',
      roles: [{ type: 'upper', district: '22', startDate: '2016-12-07', endDate: '2018-12-05' }],
      links: [],
      sources: [],
    };
    const nhSenateRef = OfficeRefRowSchema.parse({
      ...zzStatewideRef('senate-22', 'state-senate'),
      slug: 'nh-state-senate-22',
      identity: 'state:NH|state-senate|tiger:sldu:33022',
      origin: 's02-known',
      jurisdiction_key: 'state:NH',
      district_key: 'tiger:sldu:33022',
      template_key: null,
    });
    const out = buildHolders(
      input({
        state: 'NH',
        today: '2026-12-26',
        now: new Date('2026-12-26T15:00:00.000Z'),
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
        template: stateGovTemplate('NH', 9),
        officeRefs: [stateGovRef('NH'), nhSenateRef],
        executives: [currentNh],
        wikidata: new Map(),
        statewideWikidata: new Map([[actingSenator.id, 'Q16193758']]),
        governorTerms: nhTerms,
        governorLabels: new Map([
          ['Q24053', { personQid: 'Q24053', label: 'Fixture NH First', enwikiTitle: null }],
          ['Q16193758', { personQid: 'Q16193758', label: 'Fixture Acting NH', enwikiTitle: null }],
          ['Q16215583', { personQid: 'Q16215583', label: 'Fixture NH Third', enwikiTitle: null }],
        ]),
        history: {
          stateFips: '33',
          currentMembers: [],
          pastMembers: [],
          congressCheckedAt: CONGRESS_CHECKED,
          legislators: [{ ...actingSenator, folder: 'retired' }],
          pastGovernors: [],
          openStatesCheckedAt: OPENSTATES_CHECKED,
          overlap: new Map([['2016|sldu|33022', 'tiger:sldu:33022']]),
          overlapYears: [2016],
        },
      }),
    );
    const actingGovRow = out.officeholders.find(
      (h) => h.office_key === 'nh-governor' && h.since === '2017-01-02',
    );
    expect(actingGovRow).toMatchObject({
      person_key: `openstates:${actingSenator.id}`,
      since: '2017-01-02',
      until: '2017-01-05',
    });
    const actingSenateRow = out.officeholders.find((h) => h.office_key === 'nh-state-senate-22');
    expect(actingSenateRow).toMatchObject({
      person_key: `openstates:${actingSenator.id}`,
      since: '2016-12-07',
      until: '2018-12-05',
    });

    // When Open States has not yet added an incoming governor on handover day, the outgoing
    // governor remains held (until: null) and is not duplicated as a past row.
    const miTerms = (await loadGovernorTerms()).entries.filter((e) => e.state === 'MI');
    const miLeaving: ExecutivePerson = {
      id: 'ocd-person/9b425a88-36ae-439c-b2f9-8da167b9ff27',
      state: 'MI',
      name: 'Fixture Held Michigan',
      givenName: 'Fixture',
      familyName: 'HeldMI',
      party: 'Democratic',
      roles: [{ type: 'governor', startDate: '2019-01-01', endDate: '2027-01-01' }],
      links: [],
      sources: [],
    };
    const heldOnJan1 = buildHolders(
      input({
        state: 'MI',
        today: '2027-01-01',
        now: new Date('2027-01-01T15:00:00.000Z'),
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
        template: stateGovTemplate('MI', 1),
        officeRefs: [stateGovRef('MI')],
        executives: [miLeaving],
        wikidata: new Map(),
        statewideWikidata: new Map([[miLeaving.id, 'Q5607720']]),
        governorTerms: miTerms,
        governorLabels: new Map([
          ['Q887111', { personQid: 'Q887111', label: 'Fixture Prior MI', enwikiTitle: null }],
        ]),
      }),
    );
    expect(heldOnJan1.officeholders.map((h) => [h.person_key, h.since, h.until])).toEqual([
      [`openstates:${miLeaving.id}`, '2019-01-01', null],
      ['wikidata:Q887111', '2011-01-01', '2019-01-01'],
    ]);
  });
});

describe('Michigan four statewide education boards and incoming statewide officer handover', () => {
  const BOARD_SPECS: readonly {
    readonly key: MichiganStatewideBoardKey;
    readonly slug: string;
    readonly officeType: 'state-education-board' | 'university-regent';
    readonly title: string;
    readonly boardName: string;
  }[] = [
    {
      key: 'state-board-of-education',
      slug: 'mi-state-board-of-education',
      officeType: 'state-education-board',
      title: 'Member of the State Board of Education',
      boardName: 'State Board of Education',
    },
    {
      key: 'university-of-michigan-regents',
      slug: 'mi-university-of-michigan-regents',
      officeType: 'university-regent',
      title: 'Regent of the University of Michigan',
      boardName: 'University of Michigan Board of Regents',
    },
    {
      key: 'michigan-state-university-trustees',
      slug: 'mi-michigan-state-university-trustees',
      officeType: 'university-regent',
      title: 'Trustee of Michigan State University',
      boardName: 'Michigan State University Board of Trustees',
    },
    {
      key: 'wayne-state-university-governors',
      slug: 'mi-wayne-state-university-governors',
      officeType: 'university-regent',
      title: 'Governor of Wayne State University',
      boardName: 'Wayne State University Board of Governors',
    },
  ];

  function mustHolder(name: string) {
    const parsed = holderName(name);
    if (!parsed) throw new Error(`bad fixture name: ${name}`);
    return parsed;
  }

  function makeBoardMember(
    spec: (typeof BOARD_SPECS)[number],
    name: string,
    termEnd: string,
    statutoryTermEnd: string = termEnd,
  ): MichiganStatewideBoardMember {
    const parsed = mustHolder(name);
    return {
      state: 'MI',
      templateKey: spec.key,
      boardName: spec.boardName,
      holder: parsed,
      role: null,
      party: null,
      termEnd,
      statutoryTermEnd,
      sourceUrl:
        'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-p0540-p0582.pdf#page=1',
      quote: `${spec.boardName} — ${parsed.full}, term expires ${termEnd}`,
      readOn: '2026-12-27',
    };
  }

  function miBoardsTemplate(): TemplateOutput {
    const sample = template.template.statewide[0];
    if (!sample) throw new Error('missing sample statewide entry');
    return {
      ...template,
      state: 'MI',
      template: {
        ...template.template,
        state: 'MI',
        statewide: BOARD_SPECS.map((spec) => ({
          ...sample,
          key: spec.key,
          office_type: spec.officeType,
          title: spec.title,
          seats: {
            ...sample.seats,
            count: {
              value: 8,
              source_url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-Article-VIII-5',
              quote: 'eight members',
              citation: 'Mich. Const. art. VIII, § 5',
            },
          },
          term_years: {
            value: 8,
            source_url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-289',
            quote: '8 years',
            citation: 'MCL 168.289',
          },
          term_start: {
            value: { month: 1, day: 1, nth_weekday: null, year_offset: 1 },
            source_url: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-289',
            quote: 'shall begin at 12 noon on January 1 next following their election',
            citation: 'MCL 168.289',
          },
          wikidata_position: null,
        })),
      },
    };
  }

  function miBoardRefs(): OfficeRefRow[] {
    return BOARD_SPECS.map((spec) =>
      OfficeRefRowSchema.parse({
        ...zzStatewideRef(spec.key, spec.officeType),
        slug: spec.slug,
        identity: `state:MI|${spec.officeType}|${spec.key}`,
        jurisdiction_key: 'state:MI',
        district_key: 'tiger:state:26',
        template_key: spec.key,
        seats: 8,
      }),
    );
  }

  function all32FixtureMembers(): MichiganStatewideBoardMember[] {
    const rows: MichiganStatewideBoardMember[] = [];
    const suffixes = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta'];
    const endDates = [
      '2027-01-01',
      '2027-01-01',
      '2029-01-01',
      '2029-01-01',
      '2031-01-01',
      '2031-01-01',
      '2033-01-01',
      '2033-01-01',
    ];
    for (const [bIdx, spec] of BOARD_SPECS.entries()) {
      const boardPrefix = ['Sboe', 'Umich', 'Msu', 'Wsu'][bIdx] ?? 'Board';
      for (let i = 0; i < 8; i += 1) {
        const end = endDates[i] ?? '2033-01-01';
        const printed =
          spec.key === 'wayne-state-university-governors'
            ? `${String(Number(end.slice(0, 4)) - 1)}-12-31`
            : end;
        rows.push(makeBoardMember(spec, `${boardPrefix} ${suffixes[i] ?? 'Member'}`, printed, end));
      }
    }
    return rows;
  }

  function certifiedResult(
    slug: string,
    winners: readonly { readonly name: string; readonly party: 'democratic' | 'republican' }[],
  ): BResult {
    return BResultSchema.parse({
      source_key: `${slug}|2026-11-03|general|`,
      office_key: slug,
      election_key: `${slug}|2026-11-03|general|`,
      election_date: '2026-11-03',
      kind: 'general',
      party: null,
      turnout_class: 'midterm_general',
      total_votes: 2_000_000,
      winner_votes: 1_100_000,
      margin_votes: 100_000,
      contested: true,
      candidates: winners.map((w) => ({
        name: w.name,
        party: w.party,
        votes: 1_100_000,
        winner: true,
      })),
      certified: true,
      source_url: 'https://mvic.sos.state.mi.us/VoteHistory/Index?type=C&electionSeq=1',
      checked_at: '2026-12-27T12:00:00.000Z',
    });
  }

  it('seats all 32 sitting Michigan board members before Jan 1, 2027 without seating November winners early', () => {
    const members = all32FixtureMembers();
    const tags = ['One', 'Two', 'Three', 'Four'];
    const certified = BOARD_SPECS.map((spec, idx) =>
      certifiedResult(spec.slug, [
        { name: `Certified NewFirst${tags[idx] ?? 'X'}`, party: 'democratic' },
        { name: `Certified NewSecond${tags[idx] ?? 'X'}`, party: 'democratic' },
      ]),
    );
    const incoming: IncomingStatewideOfficer[] = [
      {
        state: 'MI',
        office: 'Member of the State Board of Education',
        seat: 'Seat 1',
        holder: mustHolder('Incoming Early'),
        party: 'republican',
        listedStartDate: '2027-01-01',
        nextElectionYear: 2034,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'MI | Member of the State Board of Education | Incoming Early',
        readOn: '2026-12-27',
      },
    ];

    const out = buildHolders(
      input({
        state: 'MI',
        today: '2026-12-27',
        now: new Date('2026-12-27T12:00:00.000Z'),
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
        template: miBoardsTemplate(),
        officeRefs: miBoardRefs(),
        executives: [],
        wikidata: new Map(),
        michiganBoards: members,
        certifiedResults: certified,
        incomingStatewide: incoming,
      }),
    );

    expect(out.officeholders).toHaveLength(32);
    expect(out.people).toHaveLength(32);
    expect(out.counts.michigan_boards).toBe(32);
    for (const spec of BOARD_SPECS) {
      expect(out.officeholders.filter((h) => h.office_key === spec.slug)).toHaveLength(8);
    }
    expect(out.people.some((p) => /Certified|Incoming/i.test(p.name))).toBe(false);
  });

  it('seats the 8 certified November winners on Jan 1, 2027 and never lets second-source incoming overwrite them', () => {
    const members = all32FixtureMembers();
    const tags = ['One', 'Two', 'Three', 'Four'];
    const certified = BOARD_SPECS.map((spec, idx) =>
      certifiedResult(spec.slug, [
        { name: `Certified WinnerFirst${tags[idx] ?? 'X'}`, party: 'democratic' },
        { name: `Certified WinnerSecond${tags[idx] ?? 'X'}`, party: 'democratic' },
      ]),
    );
    const conflictingIncoming: IncomingStatewideOfficer[] = [
      {
        state: 'MI',
        office: 'Member of the State Board of Education',
        seat: 'Seat 1',
        holder: mustHolder('Wrong SecondSource'),
        party: 'republican',
        listedStartDate: '2027-01-01',
        nextElectionYear: 2034,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'MI | Member of the State Board of Education | Wrong SecondSource',
        readOn: '2026-12-27',
      },
    ];

    const out = buildHolders(
      input({
        state: 'MI',
        today: '2027-01-01',
        now: new Date('2027-01-01T12:00:00.000Z'),
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
        template: miBoardsTemplate(),
        officeRefs: miBoardRefs(),
        executives: [],
        wikidata: new Map(),
        michiganBoards: members,
        certifiedResults: certified,
        incomingStatewide: conflictingIncoming,
      }),
    );

    expect(out.officeholders).toHaveLength(32);
    for (const spec of BOARD_SPECS) {
      const boardRows = out.officeholders.filter((h) => h.office_key === spec.slug);
      expect(boardRows).toHaveLength(8);
      const newRows = boardRows.filter(
        (h) => h.since === '2027-01-01' && h.term_end === '2035-01-01',
      );
      expect(newRows).toHaveLength(2);
    }
    expect(out.people.some((p) => p.name === 'Wrong SecondSource')).toBe(false);
    expect(out.people.filter((p) => p.name.startsWith('Certified Winner'))).toHaveLength(8);
  });

  it('fills empty turned-over Michigan seats from verified incoming list only when certified results are absent, and leaves expired seats vacant when neither exists', () => {
    const members = all32FixtureMembers();
    const incomingForSboe: IncomingStatewideOfficer[] = [
      {
        state: 'MI',
        office: 'Member of the State Board of Education',
        seat: 'Seat 1',
        holder: mustHolder('Incoming One'),
        party: 'democratic',
        listedStartDate: '2027-01-05',
        nextElectionYear: 2034,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'MI | Member of the State Board of Education | Incoming One',
        readOn: '2026-12-27',
      },
      {
        state: 'MI',
        office: 'Member of the State Board of Education',
        seat: 'Seat 2',
        holder: mustHolder('Incoming Two'),
        party: 'democratic',
        listedStartDate: '2027-01-01',
        nextElectionYear: 2034,
        sourceUrl: 'https://en.wikipedia.org/wiki/List_of_U.S._statewide_elected_officials',
        quote: 'MI | Member of the State Board of Education | Incoming Two',
        readOn: '2026-12-27',
      },
    ];

    const out = buildHolders(
      input({
        state: 'MI',
        today: '2027-01-01',
        now: new Date('2027-01-01T12:00:00.000Z'),
        knownPeople: [],
        knownSources: [],
        coopPeople: [],
        template: miBoardsTemplate(),
        officeRefs: miBoardRefs(),
        executives: [],
        wikidata: new Map(),
        michiganBoards: members,
        certifiedResults: [],
        incomingStatewide: incomingForSboe,
      }),
    );

    expect(
      out.officeholders.filter((h) => h.office_key === 'mi-state-board-of-education'),
    ).toHaveLength(8);
    expect(
      out.officeholders.filter((h) => h.office_key === 'mi-university-of-michigan-regents'),
    ).toHaveLength(6);
    expect(out.officeholders).toHaveLength(26);
    expect(out.conflicts.some((c) => c.row_key === 'MI:state-board-of-education:seat-1')).toBe(
      true,
    );
  });
});
