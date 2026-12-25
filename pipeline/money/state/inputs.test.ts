import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BElection, BFiling, BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { election, holder, office, person } from '../../bundle/testing/rows.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { encodeNdjsonGz } from '../../lib/ndjson.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { buildContext, writeStage } from '../build-testing.ts';
import {
  STATE_SCOPE_STATEWIDE_TYPES,
  buildStatePersons,
  loadNicknamePairs,
  loadStateDonorTable,
  loadStatePersons,
} from './inputs.ts';

const TODAY = '2026-03-01';
const HOUSE = 'zz-state-house-9';
const SENATE = 'zz-state-senate-12';

const OFFICES: BOffice[] = [
  office(HOUSE, { office_type_id: 'state-house', district_key: 'tiger:sldl:99009' }),
  office(SENATE, { office_type_id: 'state-senate', district_key: 'tiger:sldu:99012' }),
];

function filing(
  key: string,
  names: { first: string; last: string },
  extra: {
    office?: string | null;
    status?: BFiling['raw']['status'];
    date?: string;
    party?: string | null;
  } = {},
): BFiling {
  return {
    source_key: key,
    filing_key: key,
    source: 'zz-sos',
    state: 'ZZ',
    election_kind: 'primary',
    office_hint: extra.office === undefined ? HOUSE : extra.office,
    raw: {
      name: `${names.first} ${names.last}`,
      first_name: names.first,
      middle_name: null,
      last_name: names.last,
      suffix: null,
      office_text: 'State Representative',
      district_text: '9',
      jurisdiction_text: null,
      party: extra.party ?? null,
      filed_on: '2026-01-15',
      status: extra.status ?? 'filed',
      election_date: extra.date ?? '2026-08-04',
      source_url: 'https://fixture.example/filings',
    },
  };
}

function build(input: {
  offices?: BOffice[];
  officeholders?: BOfficeholder[];
  people?: BPerson[];
  filings?: BFiling[];
  elections?: BElection[];
  pairs?: ReadonlySet<string>;
  statewide?: boolean;
  statewideOffices?: BOffice[];
  statewideHolders?: BOfficeholder[];
  statewidePeople?: BPerson[];
}): ReturnType<typeof buildStatePersons> {
  return buildStatePersons({
    state: 'ZZ',
    today: TODAY,
    offices: input.offices ?? OFFICES,
    officeholders: input.officeholders ?? [],
    people: input.people ?? [],
    filings: input.filings ?? [],
    elections: input.elections ?? [],
    pairs: input.pairs ?? new Set(),
    ...(input.statewide === undefined ? {} : { statewide: input.statewide }),
    ...(input.statewideOffices === undefined ? {} : { statewideOffices: input.statewideOffices }),
    ...(input.statewideHolders === undefined ? {} : { statewideHolders: input.statewideHolders }),
    ...(input.statewidePeople === undefined ? {} : { statewidePeople: input.statewidePeople }),
  });
}

const ANDREW_KEY = 'openstates:ocd-person/zz-andrew';
const ANDREW = person(ANDREW_KEY, {
  name: 'Andrew Fixture',
  first_name: 'Andrew',
  last_name: 'Fixture',
});
const ANDREW_HOLDS = holder(HOUSE, ANDREW_KEY);

describe('buildStatePersons', () => {
  it("an incumbent's filing merges into the officeholder key with role both", () => {
    const persons = build({
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
      filings: [filing('zz-sos|andy', { first: 'Andy', last: 'Fixture' })],
      elections: [election(HOUSE, '2026-08-04', { source_key: 'zz-e-1', kind: 'primary' })],
      pairs: new Set(['andrew|andy']),
    });
    expect(persons).toEqual([
      {
        personKey: ANDREW_KEY,
        role: 'both',
        name: 'Andrew Fixture',
        firstName: 'Andrew',
        lastName: 'Fixture',
        officeKey: HOUSE,
        chamber: 'house',
        officeTypeId: 'state-house',
        district: 9,
        raceKey: `${HOUSE}|2026-08-04|primary`,
        electionKey: 'zz-e-1',
        electionYear: 2026,
      },
    ]);
  });

  it("only state-house and state-senate offices of jurisdiction state:ZZ are covered; the district is the number of a tiger:sldl or tiger:sldu GEOID's last three digits (tiger:sldl:99009 gives 9) and null for any other form", () => {
    const offices = [
      ...OFFICES,
      office('zz-county-1', { office_type_id: 'county-commission' }),
      office('yy-state-house-1', {
        office_type_id: 'state-house',
        jurisdiction_key: 'state:YY',
        district_key: 'tiger:sldl:98001',
      }),
      office('zz-state-house-a', { office_type_id: 'state-house', district_key: 'ocd:zz-house-a' }),
    ];
    const keys = [
      'openstates:ocd-person/zz-1',
      'openstates:ocd-person/zz-2',
      'openstates:ocd-person/zz-3',
      'openstates:ocd-person/zz-4',
      'openstates:ocd-person/zz-5',
    ];
    const persons = build({
      offices,
      officeholders: [
        holder(HOUSE, keys[0] ?? ''),
        holder(SENATE, keys[1] ?? ''),
        holder('zz-county-1', keys[2] ?? ''),
        holder('yy-state-house-1', keys[3] ?? ''),
        holder('zz-state-house-a', keys[4] ?? ''),
      ],
      people: keys.map((key) => person(key)),
    });
    expect(persons.map((p) => [p.personKey, p.chamber, p.district])).toEqual([
      ['openstates:ocd-person/zz-1', 'house', 9],
      ['openstates:ocd-person/zz-2', 'senate', 12],
      ['openstates:ocd-person/zz-5', 'house', null],
    ]);
  });

  it('a former holder (until set) or a holder with no people row makes no person', () => {
    const persons = build({
      officeholders: [
        holder(HOUSE, ANDREW_KEY, { until: '2025-01-01' }),
        holder(SENATE, 'openstates:ocd-person/zz-nobody'),
      ],
      people: [ANDREW],
    });
    expect(persons).toEqual([]);
  });

  it('a withdrawn or disqualified filing, or one whose election date is before today, makes no person', () => {
    const persons = build({
      filings: [
        filing('zz-sos|w', { first: 'Wendy', last: 'Fixture' }, { status: 'withdrawn' }),
        filing('zz-sos|d', { first: 'Dana', last: 'Fixture' }, { status: 'disqualified' }),
        filing('zz-sos|p', { first: 'Paula', last: 'Fixture' }, { date: '2026-02-28' }),
        filing('zz-sos|t', { first: 'Tess', last: 'Fixture' }, { date: TODAY }),
        filing('zz-sos|o', { first: 'Omar', last: 'Fixture' }, { office: 'zz-county-1' }),
        filing('zz-sos|n', { first: 'Nell', last: 'Fixture' }, { office: null }),
      ],
    });
    expect(persons.map((p) => [p.personKey, p.role, p.electionYear])).toEqual([
      ['filing:zz-sos|t', 'candidate', 2026],
    ]);
  });

  it("a filing on an officeholder's office whose given name neither equals the officeholder's by nameKey nor is a listed nickname of it stays its own person, keyed filing:<filing key>", () => {
    const persons = build({
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
      filings: [
        filing('zz-sos|bob', { first: 'Bob', last: 'Fixture' }),
        // Another office: never merged, even with the same name.
        filing('zz-sos|senate', { first: 'Andrew', last: 'Fixture' }, { office: SENATE }),
      ],
      pairs: new Set(['robert|bob']),
    });
    expect(persons.map((p) => [p.personKey, p.role, p.name, p.chamber])).toEqual([
      ['filing:zz-sos|bob', 'candidate', 'Bob Fixture', 'house'],
      ['filing:zz-sos|senate', 'candidate', 'Andrew Fixture', 'senate'],
      [ANDREW_KEY, 'officeholder', 'Andrew Fixture', 'house'],
    ]);
    // An accent or case difference is the same name by nameKey.
    const accented = build({
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
      filings: [filing('zz-sos|andrew', { first: 'ANDRÉW', last: 'FIXTURE' })],
    });
    expect(accented.map((p) => [p.personKey, p.role])).toEqual([[ANDREW_KEY, 'both']]);
  });

  it('electionKey is the source_key of the one matching election row, and null when none or two match', () => {
    const one = build({
      filings: [filing('zz-sos|one', { first: 'Una', last: 'Fixture' }, { party: 'dem' })],
      elections: [
        election(HOUSE, '2026-08-04', { source_key: 'zz-e-dem', kind: 'primary', party: 'dem' }),
        election(HOUSE, '2026-08-04', { source_key: 'zz-e-rep', kind: 'primary', party: 'rep' }),
        election(HOUSE, '2026-11-03', { source_key: 'zz-e-gen', kind: 'general' }),
      ],
    });
    expect(one.map((p) => p.electionKey)).toEqual(['zz-e-dem']);
    const none = build({
      filings: [filing('zz-sos|none', { first: 'Una', last: 'Fixture' })],
      elections: [election(HOUSE, '2026-11-03', { source_key: 'zz-e-gen', kind: 'general' })],
    });
    expect(none.map((p) => [p.electionKey, p.raceKey])).toEqual([
      [null, `${HOUSE}|2026-08-04|primary`],
    ]);
    const two = build({
      filings: [filing('zz-sos|two', { first: 'Una', last: 'Fixture' })],
      elections: [
        election(HOUSE, '2026-08-04', { source_key: 'zz-e-a', kind: 'primary' }),
        election(HOUSE, '2026-08-04', { source_key: 'zz-e-b', kind: 'primary' }),
      ],
    });
    expect(two.map((p) => p.electionKey)).toEqual([null]);
  });
});

const GOVERNOR = 'zz-governor';
const ATTORNEY_GENERAL = 'zz-attorney-general';
const STATEWIDE_OFFICES: BOffice[] = [
  office(GOVERNOR, { office_type_id: 'governor', district_key: 'tiger:state:99' }),
  office(ATTORNEY_GENERAL, { office_type_id: 'attorney-general', district_key: 'tiger:state:99' }),
  office('zz-sheriff', { office_type_id: 'sheriff' }),
  office('yy-governor', { office_type_id: 'governor', jurisdiction_key: 'state:YY' }),
];
const GWEN_KEY = 'wikidata:Q0000001';
const HANK_KEY = 'roster:zz-attorney-general:fixture-hank';
const GWEN = person(GWEN_KEY, {
  name: 'Gwen Fixtureholt',
  first_name: 'Gwen',
  last_name: 'Fixtureholt',
});
const HANK = person(HANK_KEY, {
  name: 'Hank Fixtureholt',
  first_name: 'Hank',
  last_name: 'Fixtureholt',
});
const STATEWIDE_HOLDERS: BOfficeholder[] = [
  holder(GOVERNOR, GWEN_KEY),
  holder(ATTORNEY_GENERAL, HANK_KEY),
  holder('zz-sheriff', 'roster:zz-sheriff:fixture-sid'),
  holder('yy-governor', 'roster:yy-governor:fixture-yan'),
];
const STATEWIDE_PEOPLE: BPerson[] = [
  GWEN,
  HANK,
  person('roster:zz-sheriff:fixture-sid'),
  person('roster:yy-governor:fixture-yan'),
];

describe('buildStatePersons: statewide offices', () => {
  it('statewide offices are covered only when the entry says statewide', () => {
    const inputs = {
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
      statewideOffices: STATEWIDE_OFFICES,
      statewideHolders: STATEWIDE_HOLDERS,
      statewidePeople: STATEWIDE_PEOPLE,
      filings: [filing('zz-sos|ivo', { first: 'Ivo', last: 'Fixture' }, { office: GOVERNOR })],
    };
    const legislature = build(inputs);
    expect(legislature.map((p) => p.personKey)).toEqual([ANDREW_KEY]);
    expect(build({ ...inputs, statewide: false })).toEqual(legislature);

    const statewide = build({ ...inputs, statewide: true });
    expect(
      statewide.map((p) => [
        p.personKey,
        p.role,
        p.officeKey,
        p.chamber,
        p.officeTypeId,
        p.district,
      ]),
    ).toEqual([
      ['filing:zz-sos|ivo', 'candidate', GOVERNOR, null, 'governor', null],
      [ANDREW_KEY, 'officeholder', HOUSE, 'house', 'state-house', 9],
      [HANK_KEY, 'officeholder', ATTORNEY_GENERAL, null, 'attorney-general', null],
      [GWEN_KEY, 'officeholder', GOVERNOR, null, 'governor', null],
    ]);
    // Every listed type is covered; a sheriff, another state's governor and a statewide office of
    // stage 2 are not.
    expect(STATE_SCOPE_STATEWIDE_TYPES).toEqual([
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
      'insurance-commissioner',
      'labor-commissioner',
      'utility-commission',
      'oil-gas-land-commission',
      'state-education-board',
      'state-appellate-judge',
    ]);
    const fromStageTwo = build({
      offices: [...OFFICES, ...STATEWIDE_OFFICES],
      officeholders: STATEWIDE_HOLDERS,
      people: STATEWIDE_PEOPLE,
      statewide: true,
    });
    expect(fromStageTwo).toEqual([]);
  });

  it('a statewide holder comes from s09-people with its own key', () => {
    const persons = build({
      statewide: true,
      statewideOffices: STATEWIDE_OFFICES,
      statewideHolders: [
        holder(GOVERNOR, GWEN_KEY),
        // A former governor, and a holder whose person stage 9 does not list, make no person.
        holder(GOVERNOR, 'roster:zz-governor:fixture-olga', { until: '2023-01-02' }),
        holder(ATTORNEY_GENERAL, 'openstates:ocd-person/zz-nobody'),
        // Stage 9's legislature rows are not read: the legislature's holders come from stage 2.
        holder(HOUSE, ANDREW_KEY),
      ],
      statewidePeople: [GWEN, ANDREW, person('roster:zz-governor:fixture-olga')],
    });
    expect(persons).toEqual([
      {
        personKey: GWEN_KEY,
        role: 'officeholder',
        name: 'Gwen Fixtureholt',
        firstName: 'Gwen',
        lastName: 'Fixtureholt',
        officeKey: GOVERNOR,
        chamber: null,
        officeTypeId: 'governor',
        district: null,
        raceKey: null,
        electionKey: null,
        electionYear: null,
      },
    ]);
  });

  it('a statewide filing merges into its holder', () => {
    const persons = build({
      statewide: true,
      statewideOffices: STATEWIDE_OFFICES,
      statewideHolders: STATEWIDE_HOLDERS,
      statewidePeople: STATEWIDE_PEOPLE,
      filings: [
        filing('zz-sos|gwennie', { first: 'Gwennie', last: 'Fixtureholt' }, { office: GOVERNOR }),
        // Another given name on the governor's office stays its own person.
        filing('zz-sos|greta', { first: 'Greta', last: 'Fixtureholt' }, { office: GOVERNOR }),
      ],
      elections: [election(GOVERNOR, '2026-08-04', { source_key: 'zz-e-gov', kind: 'primary' })],
      pairs: new Set(['gwen|gwennie']),
    });
    expect(
      persons.map((p) => [p.personKey, p.role, p.officeKey, p.chamber, p.raceKey, p.electionKey]),
    ).toEqual([
      [
        'filing:zz-sos|greta',
        'candidate',
        GOVERNOR,
        null,
        `${GOVERNOR}|2026-08-04|primary`,
        'zz-e-gov',
      ],
      [HANK_KEY, 'officeholder', ATTORNEY_GENERAL, null, null, null],
      [GWEN_KEY, 'both', GOVERNOR, null, `${GOVERNOR}|2026-08-04|primary`, 'zz-e-gov'],
    ]);
  });
});

describe('reading the inputs', () => {
  const VERSION = '20260201T000000Z-full';

  it("loadNicknamePairs reads the newest full bundle's aliases, and gives an empty set and found false with none published", async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2026-03-01T12:00:00.000Z', 'fixture-state-inputs');
    expect(await loadNicknamePairs(ctx)).toEqual({ pairs: new Set(), found: false });
    await bucket.putBytes(
      bucketKeys.bundleFile(VERSION, 'given_name_aliases.ndjson.gz'),
      encodeNdjsonGz([
        { source_key: 'andrew|andy', canonical: 'andrew', alias: 'andy', source: 'nicknames' },
      ]),
      'application/gzip',
    );
    await bucket.putBytes(
      bucketKeys.pointer('full'),
      Buffer.from(
        JSON.stringify({
          kind: 'full',
          version: VERSION,
          manifest: `bundles/${VERSION}/manifest.json`,
          published_at: '2026-02-01T00:00:00.000Z',
        }),
      ),
      'application/json',
    );
    expect(await loadNicknamePairs(ctx)).toEqual({ pairs: new Set(['andrew|andy']), found: true });
  });

  it('loadStatePersons reads stages 2, 4 and 8, never a facts file, and lists a stage with no output in missing', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2026-03-01T12:00:00.000Z', 'fixture-state-inputs');
    const empty = await loadStatePersons(ctx, 'ZZ');
    expect(empty).toEqual({ persons: [], missing: ['s02-known', 's04-expand', 's08-filings'] });

    await writeStage(ctx, 's02-known', 'ZZ', {
      offices: OFFICES,
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
    });
    await writeStage(ctx, 's08-filings', 'ZZ', {
      zz_sos: [filing('zz-sos|una', { first: 'Una', last: 'Fixture' })],
      // A facts file holds other rows; reading it as filings would fail the schema.
      zz_sos_facts: [{ not: 'a filing' }],
    });
    const read = await loadStatePersons(ctx, 'ZZ');
    expect(read.missing).toEqual(['s04-expand']);
    expect(read.persons.map((p) => [p.personKey, p.role, p.electionKey])).toEqual([
      ['filing:zz-sos|una', 'candidate', null],
      [ANDREW_KEY, 'officeholder', null],
    ]);
  });

  it('loadStatePersons reads the statewide offices of stage 4 and the holders of stage 9 only with statewide, and lists a missing stage 9', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2026-03-01T12:00:00.000Z', 'fixture-state-inputs');
    await writeStage(ctx, 's02-known', 'ZZ', {
      offices: OFFICES,
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
    });
    await writeStage(ctx, 's04-expand', 'ZZ', { elections: [], offices: STATEWIDE_OFFICES });
    await writeStage(ctx, 's08-filings', 'ZZ', { zz_sos: [] });
    const withoutNine = await loadStatePersons(ctx, 'ZZ', { statewide: true });
    expect(withoutNine.missing).toEqual(['s09-people']);
    expect(withoutNine.persons.map((p) => p.personKey)).toEqual([ANDREW_KEY]);

    await writeStage(ctx, 's09-people', 'ZZ', {
      officeholders: STATEWIDE_HOLDERS,
      people: STATEWIDE_PEOPLE,
    });
    const legislature = await loadStatePersons(ctx, 'ZZ');
    expect(legislature).toEqual({ persons: withoutNine.persons, missing: [] });
    const statewide = await loadStatePersons(ctx, 'ZZ', { statewide: true });
    expect(statewide.missing).toEqual([]);
    expect(statewide.persons.map((p) => [p.personKey, p.officeTypeId])).toEqual([
      [ANDREW_KEY, 'state-house'],
      [HANK_KEY, 'attorney-general'],
      [GWEN_KEY, 'governor'],
    ]);
  });
});

describe('loadStateDonorTable', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function repoWith(text: string | null): string {
    const root = mkdtempSync(join(tmpdir(), 'state-donors-'));
    dirs.push(root);
    if (text !== null) {
      mkdirSync(join(root, 'data', 'funding', 'states', 'ZZ'), { recursive: true });
      writeFileSync(join(root, 'data', 'funding', 'states', 'ZZ', 'donors.yaml'), text);
    }
    return root;
  }

  it("loadStateDonorTable returns null for a missing file, gives the SHA-256 of the file's bytes, and keeps reviewedOn null for a table without reviewed_on", () => {
    expect(loadStateDonorTable(repoWith(null), 'ZZ')).toBeNull();

    const draft = [
      'state: ZZ',
      'reviewed_on: null',
      'donors:',
      '  - key: "state:ZZ:fixture-builders-guild"',
      '    name: Fixture Builders Guild',
      '    spellings: [FIXTURE BUILDERS GUILD, Fixture Builders Guild PAC]',
      '    decided_on: 2026-02-01',
      '',
    ].join('\n');
    const table = loadStateDonorTable(repoWith(draft), 'ZZ');
    expect(table).toEqual({
      state: 'ZZ',
      reviewedOn: null,
      sha256: createHash('sha256').update(Buffer.from(draft, 'utf8')).digest('hex'),
      donors: [
        {
          key: 'state:ZZ:fixture-builders-guild',
          name: 'Fixture Builders Guild',
          spellings: ['FIXTURE BUILDERS GUILD', 'Fixture Builders Guild PAC'],
          decidedOn: '2026-02-01',
          category: null,
        },
      ],
    });

    const reviewed = draft.replace('reviewed_on: null', 'reviewed_on: 2026-02-10');
    expect(loadStateDonorTable(repoWith(reviewed), 'ZZ')?.reviewedOn).toBe('2026-02-10');
  });

  it('a table that fails its schema throws, and a state code that is not two letters is refused', () => {
    expect(() => loadStateDonorTable(repoWith('state: ZZ\nreviewed_on: null\n'), 'ZZ')).toThrow();
    expect(() => loadStateDonorTable(repoWith(null), '../ZZ')).toThrow();
  });
});

describe('buildStatePersons: local offices', () => {
  const FIXTUREVILLE = 'tiger:place:9912345';
  const COUNTY = 'tiger:county:99001';
  const MAYOR = 'zz-fixtureville-mayor';
  const COUNCIL_2 = 'zz-fixtureville-council-district-2';
  const COMMISSION = 'zz-fixture-county-commission';
  const CITY_GOVERNOR = 'zz-fixtureville-governor';
  const STATE_COMMISSION = 'zz-state-commission';
  const MIA_KEY = 'roster:zz-fixtureville-mayor:fixture-0101';
  const OMAR_KEY = 'roster:zz-fixtureville-council:fixture-0103';
  const PAT_KEY = 'roster:zz-fixture-county-commission:fixture-0104';
  const GUS_KEY = 'roster:zz-fixtureville-governor:fixture-0105';
  const STU_KEY = 'roster:zz-state-commission:fixture-0106';
  const LOCAL_TYPES: ReadonlySet<string> = new Set(['mayor', 'city-council', 'county-commission']);
  const LOCAL_OFFICES: BOffice[] = [
    office(MAYOR, {
      jurisdiction_key: FIXTUREVILLE,
      district_key: FIXTUREVILLE,
      office_type_id: 'mayor',
    }),
    office(COUNCIL_2, {
      jurisdiction_key: FIXTUREVILLE,
      district_key: `ward:${FIXTUREVILLE}:district-2`,
      office_type_id: 'city-council',
    }),
    office(COMMISSION, {
      jurisdiction_key: COUNTY,
      district_key: COUNTY,
      office_type_id: 'county-commission',
    }),
    // A type whose level is not local, in the city, and a local type on the state's own
    // jurisdiction: neither is a local office.
    office(CITY_GOVERNOR, { jurisdiction_key: FIXTUREVILLE, office_type_id: 'governor' }),
    office(STATE_COMMISSION, { jurisdiction_key: 'state:ZZ', office_type_id: 'county-commission' }),
  ];
  const LOCAL_HOLDERS = [
    holder(MAYOR, MIA_KEY),
    holder(COUNCIL_2, OMAR_KEY),
    holder(COMMISSION, PAT_KEY),
    holder(CITY_GOVERNOR, GUS_KEY),
    holder(STATE_COMMISSION, STU_KEY),
  ];
  const LOCAL_PEOPLE = [
    person(MIA_KEY, { name: 'Mia Fixturemayor', first_name: 'Mia', last_name: 'Fixturemayor' }),
    person(OMAR_KEY, { name: 'Omar Fixturelane', first_name: 'Omar', last_name: 'Fixturelane' }),
    person(PAT_KEY, { name: 'Pat Fixturecounty', first_name: 'Pat', last_name: 'Fixturecounty' }),
    person(GUS_KEY),
    person(STU_KEY),
  ];

  function local(extra: Partial<Parameters<typeof buildStatePersons>[0]> = {}) {
    return buildStatePersons({
      state: 'ZZ',
      today: TODAY,
      offices: OFFICES,
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
      filings: [],
      elections: [],
      pairs: new Set(),
      localTypes: LOCAL_TYPES,
      localOffices: LOCAL_OFFICES,
      localHolders: LOCAL_HOLDERS,
      localPeople: LOCAL_PEOPLE,
      ...extra,
    });
  }

  it('local offices are covered only with a local key and only in its jurisdictions', () => {
    // No local key: the legislature only, and no person carries a jurisdiction.
    const none = local();
    expect(none.map((p) => p.personKey)).toEqual([ANDREW_KEY]);
    expect(none[0]).not.toHaveProperty('jurisdictionKey');
    expect(local({ local: null })).toEqual(none);

    const listed = local({ local: { jurisdictions: [FIXTUREVILLE] } });
    expect(
      listed.map((p) => [
        p.personKey,
        p.officeKey,
        p.officeTypeId,
        p.chamber,
        p.jurisdictionKey,
        p.localDistrict,
      ]),
    ).toEqual([
      [ANDREW_KEY, HOUSE, 'state-house', 'house', undefined, undefined],
      [OMAR_KEY, COUNCIL_2, 'city-council', null, FIXTUREVILLE, 'district-2'],
      [MIA_KEY, MAYOR, 'mayor', null, FIXTUREVILLE, null],
    ]);

    // `all`: every jurisdiction of the state but its own; a type of another level never.
    const all = local({ local: { jurisdictions: 'all' } });
    expect(all.map((p) => p.personKey)).toEqual([ANDREW_KEY, PAT_KEY, OMAR_KEY, MIA_KEY]);

    // A local scope: no legislative seat.
    const scope = local({ local: { jurisdictions: [FIXTUREVILLE] }, legislature: false });
    expect(scope.map((p) => p.personKey)).toEqual([OMAR_KEY, MIA_KEY]);
  });

  it("a local office's filed candidate carries the office's jurisdiction and seat, and a holder's filing merges", () => {
    const persons = local({
      local: { jurisdictions: [FIXTUREVILLE] },
      legislature: false,
      filings: [
        filing('zz-sos|omar', { first: 'Omar', last: 'Fixturelane' }, { office: COUNCIL_2 }),
        filing('zz-sos|rae', { first: 'Rae', last: 'Fixturelane' }, { office: COUNCIL_2 }),
        filing('zz-sos|pat', { first: 'Pat', last: 'Fixturecounty' }, { office: COMMISSION }),
      ],
    });
    expect(
      persons.map((p) => [p.personKey, p.role, p.officeKey, p.jurisdictionKey, p.localDistrict]),
    ).toEqual([
      ['filing:zz-sos|rae', 'candidate', COUNCIL_2, FIXTUREVILLE, 'district-2'],
      [OMAR_KEY, 'both', COUNCIL_2, FIXTUREVILLE, 'district-2'],
      [MIA_KEY, 'officeholder', MAYOR, FIXTUREVILLE, null],
    ]);
  });
});

describe('reading the local inputs', () => {
  it("loadStatePersons with local reads every output that writes holders, gives the state's jurisdictions and lists the local outputs it had none of", async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2026-03-01T12:00:00.000Z', 'fixture-state-inputs');
    const place = 'tiger:place:9912345';
    const mayor = 'zz-fixtureville-mayor';
    const miaKey = 'roster:zz-fixtureville-mayor:fixture-0101';
    await writeStage(ctx, 's02-known', 'ZZ', {
      offices: OFFICES,
      officeholders: [ANDREW_HOLDS],
      people: [ANDREW],
    });
    await writeStage(ctx, 's04-expand', 'ZZ', {
      elections: [],
      offices: [
        office(mayor, { jurisdiction_key: place, district_key: place, office_type_id: 'mayor' }),
      ],
    });
    await writeStage(ctx, 's08-filings', 'ZZ', { zz_sos: [] });
    await writeStage(ctx, 's09-local', 'ZZ', {
      officeholders: [holder(mayor, miaKey)],
      people: [person(miaKey, { name: 'Mia Fixturemayor', first_name: 'Mia' })],
    });
    const jurisdiction = (key: string, kind: string, name: string) => ({
      source_key: key,
      kind,
      name,
      state: 'ZZ',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: null,
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    await writeStage(ctx, 's01-base', 'ZZ', {
      jurisdictions: [
        jurisdiction('state:ZZ', 'state', 'Fixture State'),
        jurisdiction(place, 'city', 'City of Fixtureville'),
      ],
    });
    const read = await loadStatePersons(ctx, 'ZZ', {
      local: { jurisdictions: 'all' },
      localTypes: new Set(['mayor']),
    });
    expect(read.missing).toEqual([]);
    expect(read.localMissing).toEqual(['s02-coops', 's09-people', 's10-derive']);
    expect(read.jurisdictions).toEqual([
      { source_key: place, name: 'City of Fixtureville', kind: 'city' },
    ]);
    expect(read.persons.map((p) => [p.personKey, p.jurisdictionKey])).toEqual([
      [ANDREW_KEY, undefined],
      [miaKey, place],
    ]);
    // Without local, the local outputs are not read and nothing local is given.
    const plain = await loadStatePersons(ctx, 'ZZ');
    expect(plain).toEqual({ persons: [read.persons[0]], missing: [] });
  });

  it('reads statewide officers from s02-known, s09-people, s09-local and s10-derive, includes s10-derive elects, and preserves departing linked members', async () => {
    const bucket = createMemoryBucket();
    const { ctx } = buildContext(bucket, '2026-12-24T12:00:00.000Z', 'fixture-statewide-all');
    const govOffice = office('zz-governor', { office_type_id: 'governor' });
    const agOffice = office('zz-attorney-general', { office_type_id: 'attorney-general' });
    const sosOffice = office('zz-secretary-of-state', { office_type_id: 'secretary-of-state' });
    const treasOffice = office('zz-treasurer', { office_type_id: 'state-treasurer' });
    const govKey = 'openstates:ocd-person/zz-gov';
    const agKey = 'wikidata:Q990001';
    const sosKey = 'roster:zz-sos:fixture-002';
    const treasKey = 'result:zz-treasurer:fixture-003';
    const departingKey = 'openstates:ocd-person/zz-departing';
    const electKey = 'result:zz-house-9:fixture-newcomer';

    await writeStage(ctx, 's02-known', 'ZZ', {
      offices: [...OFFICES, govOffice],
      officeholders: [
        ANDREW_HOLDS,
        holder(SENATE, departingKey, { until: '2026-12-01' }),
        holder('zz-governor', govKey),
      ],
      people: [
        ANDREW,
        person(departingKey, {
          name: 'Dana Departing',
          first_name: 'Dana',
          last_name: 'Departing',
        }),
        person(govKey, { name: 'Grace Governor', first_name: 'Grace', last_name: 'Governor' }),
      ],
    });
    await writeStage(ctx, 's04-expand', 'ZZ', {
      elections: [],
      offices: [agOffice, sosOffice, treasOffice],
    });
    await writeStage(ctx, 's08-filings', 'ZZ', { zz_sos: [] });
    await writeStage(ctx, 's09-people', 'ZZ', {
      officeholders: [holder('zz-attorney-general', agKey)],
      people: [
        person(agKey, { name: 'Arthur General', first_name: 'Arthur', last_name: 'General' }),
      ],
    });
    await writeStage(ctx, 's09-local', 'ZZ', {
      officeholders: [holder('zz-secretary-of-state', sosKey)],
      people: [
        person(sosKey, { name: 'Sonia Secretary', first_name: 'Sonia', last_name: 'Secretary' }),
      ],
    });
    await writeStage(ctx, 's10-derive', 'ZZ', {
      officeholders: [holder('zz-treasurer', treasKey)],
      people: [
        person(treasKey, { name: 'Toby Treasurer', first_name: 'Toby', last_name: 'Treasurer' }),
      ],
      elects: [
        {
          office_key: HOUSE,
          person_key: electKey,
          name: 'Nora Newcomer',
          result_key: 'zz-house-9|2026-11-03|general',
          election_date: '2026-11-03',
          takes_office_on: '2027-01-11',
          basis: 'cited_term_start',
          source_url: 'https://fixture.example/results',
          checked_at: '2026-12-01T00:00:00.000Z',
        },
        // Incumbent re-elected on the same office is not duplicated under a second key.
        {
          office_key: HOUSE,
          person_key: 'result:zz-house-9:fixture-andrew-dup',
          name: 'Andrew Fixture',
          result_key: 'zz-house-9|2026-11-03|general',
          election_date: '2026-11-03',
          takes_office_on: '2027-01-11',
          basis: 'cited_term_start',
          source_url: 'https://fixture.example/results',
          checked_at: '2026-12-01T00:00:00.000Z',
        },
      ],
    });

    const loaded = await loadStatePersons(ctx, 'ZZ', {
      statewide: true,
      linkedPersonKeys: new Set([departingKey]),
    });
    expect(loaded.missing).toEqual([]);
    expect(
      loaded.persons.map((p) => [p.personKey, p.officeTypeId, p.role, p.electionYear]),
    ).toEqual([
      [ANDREW_KEY, 'state-house', 'officeholder', null],
      [departingKey, 'state-senate', 'officeholder', null],
      [govKey, 'governor', 'officeholder', null],
      [electKey, 'state-house', 'candidate', 2026],
      [treasKey, 'state-treasurer', 'officeholder', null],
      [sosKey, 'secretary-of-state', 'officeholder', null],
      [agKey, 'attorney-general', 'officeholder', null],
    ]);

    // Without linkedPersonKeys, the departing member is not included.
    const withoutLinked = await loadStatePersons(ctx, 'ZZ', { statewide: true });
    expect(withoutLinked.persons.some((p) => p.personKey === departingKey)).toBe(false);
    expect(withoutLinked.persons.some((p) => p.personKey === electKey)).toBe(true);
  });
});
