import { looksPersonal, personSlug } from '@citizenrun/shared';
import type { BPerson } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadParties } from '../../lib/data-files.ts';
import type { PartiesFile } from '../../lib/data-files.ts';
import type { ExecutivePerson } from '../../sources/openstates-executive.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import { zzStatewideRef, zzTemplateOutput } from '../../__fixtures__/s09/zz-s09.ts';
import type { PersonSourceRow } from '../shared/person-source.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import { buildHolders, executiveTerms } from './holders.ts';
import { resolveParty } from './party.ts';
import type { PeopleInput } from './holders.ts';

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

  it('a disagreeing term end is kept with a conflicts row and no name', async () => {
    const out = buildHolders(
      input({
        template: withGroundedTermStart(await zzTemplateOutput()),
        rules: ZZ_RULES,
        officeRefs: [governorRef2028()],
      }),
    );
    const row = out.officeholders.find((h) => h.office_key === 'zz-governor');
    expect(row?.term_end).toBe('2029-01-01');
    expect(row?.field_meta['term_end']).toMatchObject({
      confidence: 'medium',
      conflict: [{ value: '2029-01-08', source_url: 'https://example.test/zz/code' }],
    });
    expect(out.conflicts).toHaveLength(1);
    expect(ConflictRowSchema.parse(out.conflicts[0])).toMatchObject({
      table: 'officeholders',
      row_key: row?.source_key,
      field: 'term_end',
      chosen: { value: '2029-01-01', source_url: EXECUTIVE_TREE },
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
  it('matches municipal mayors, emits committee memberships for known people, and adds other_names aliases', () => {
    const legKey = 'openstates:ocd-person/00000000-0000-4000-8000-000000000099';
    const leg = person(legKey, 'Fixture Legislator', 'Fixture', 'Legislator');
    const mayorRef = {
      ...zzStatewideRef('mayor', 'mayor'),
      slug: 'zz-oakville-mayor',
      jurisdiction_key: 'tiger:place:9900001',
      jurisdiction_kind: 'city' as const,
      office_type_id: 'mayor',
    };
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
        jurisdictions: [
          {
            source_key: 'tiger:place:9900001',
            kind: 'city',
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
          },
        ],
        municipalities: [
          {
            id: 'ocd-person/00000000-0000-4000-8000-000000000055',
            state: 'ZZ',
            name: 'Fixture Mayor',
            givenName: 'Fixture',
            familyName: 'Mayor',
            party: null,
            roles: [
              {
                type: 'mayor',
                jurisdictionId: 'ocd-jurisdiction/country:us/state:zz/place:oakville/government',
                placeSlug: 'oakville',
                placeName: 'Oakville',
                startDate: '2025-01-01',
                endDate: '2029-01-01',
              },
            ],
            links: ['https://www.oakville.gov/mayor'],
            sources: ['https://www.oakville.gov/mayor'],
            otherNames: ['Mayor, F.'],
          },
        ],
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

    const mayorKey = 'openstates:ocd-person/00000000-0000-4000-8000-000000000055';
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
  });
});
