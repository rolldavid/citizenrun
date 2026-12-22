import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { s09Context, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  COURTLISTENER_BULK_ORIGIN,
  CourtListenerFormatError,
  DatasetUnavailableError,
  READ_COLUMNS,
  bulkFileUrl,
  bulkListingUrl,
  courtListenerJudges,
  courtState,
  courtTokens,
  currentJudges,
  judgeHolderRows,
  latestCommonDate,
  listedDates,
  matchJudge,
  parseCourts,
  parsePeople,
  parsePositions,
  placeJudges,
  seatLabelFromJobTitle,
  seatedByOf,
  systemBunzip2,
} from './courtlistener.ts';
import type {
  ClCourt,
  ClPerson,
  ClPosition,
  CourtListenerTables,
  JudgeRecord,
  JudicialOffice,
} from './courtlistener.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'judges', 'courtlistener');
const TODAY = '2026-12-14';
const CHECKED_AT = '2026-12-14T15:00:00.000Z';
const POSITIONS_URL = bulkFileUrl('people-db-positions', '2026-09-30');

async function text(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes).toString('utf8');
}

let tables: CourtListenerTables;
let csv: { courts: string; people: string; positions: string };

beforeAll(async () => {
  csv = {
    courts: await text('courts.csv'),
    people: await text('people-db-people.csv'),
    positions: await text('people-db-positions.csv'),
  };
  tables = {
    courts: parseCourts(csv.courts),
    people: parsePeople(csv.people),
    positions: parsePositions(csv.positions),
  };
});

/** The office titles of California's courts fragment, as the expansion writes them. */
const CA_OFFICES: readonly JudicialOffice[] = [
  {
    slug: 'ca-supreme-court',
    officeTypeId: 'state-appellate-judge',
    title: 'Justice of the Supreme Court of California',
    label: null,
  },
  ...['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'].map((ordinal, i) => ({
    slug: `ca-court-of-appeal-district-${String(i + 1)}`,
    officeTypeId: 'state-appellate-judge',
    title: `Justice of the Court of Appeal, ${ordinal} Appellate District`,
    label: null,
  })),
  {
    slug: 'alameda-county-superior-court-judge',
    officeTypeId: 'trial-judge',
    title: 'Alameda County Superior Court Judge',
    label: null,
  },
];

function judge(overrides: Partial<JudgeRecord>): JudgeRecord {
  return {
    source: 'courtlistener',
    courtRef: 'zz',
    personRef: '1',
    state: 'CA',
    court: 'California Supreme Court',
    officeTypeId: 'state-appellate-judge',
    name: 'Zz Fixture Judge',
    first: 'Zz',
    middle: 'Fixture',
    last: 'Judge',
    suffix: null,
    role: 'Associate Justice',
    seatLabel: null,
    since: null,
    sinceYear: null,
    termEnd: null,
    seatedBy: null,
    memberUrl: null,
    sourceUrl: POSITIONS_URL,
    quote: 'Zz Fixture Judge, Associate Justice, California Supreme Court, 2020-01-01 to ',
    ...overrides,
  };
}

describe('the bulk listing', () => {
  it('names the newest editions of a table in its saved listing', async () => {
    expect(
      listedDates(await text('listing-people-db-positions.xml'), 'people-db-positions'),
    ).toEqual(['2026-03-31', '2026-06-30', '2026-09-30']);
  });

  it('ignores keys of other tables and other forms', () => {
    const xml = [
      '<Key>bulk-data/people-db-positions-2026-09-30.csv.bz2</Key>',
      '<Key>bulk-data/people-db-positions-2026-09-30.csv.bz2.md5</Key>',
      '<Key>bulk-data/people-db-people-2026-12-31.csv.bz2</Key>',
    ].join('');
    expect(listedDates(xml, 'people-db-positions')).toEqual(['2026-09-30']);
  });

  it('takes the newest edition every table has', () => {
    expect(
      latestCommonDate({
        courts: ['2026-06-30', '2026-09-30', '2026-12-31'],
        'people-db-people': ['2026-06-30', '2026-09-30'],
        'people-db-positions': ['2026-06-30', '2026-09-30', '2026-12-31'],
      }),
    ).toBe('2026-09-30');
    expect(
      latestCommonDate({
        courts: ['2026-09-30'],
        'people-db-people': [],
        'people-db-positions': [],
      }),
    ).toBeNull();
  });

  it('reads https URLs on the public bucket', () => {
    expect(bulkListingUrl('courts')).toBe(
      `${COURTLISTENER_BULK_ORIGIN}/?list-type=2&prefix=bulk-data/courts-`,
    );
    expect(bulkFileUrl('courts', '2026-09-30')).toBe(
      'https://com-courtlistener-storage.s3-us-west-2.amazonaws.com/bulk-data/courts-2026-09-30.csv.bz2',
    );
  });
});

describe('bzip2', () => {
  it('unpacks a saved bulk file to its text', async () => {
    const packed = await readSavedSample(join(FIXTURES, 'courts.csv.bz2'));
    expect((await systemBunzip2(packed.bytes)).toString('utf8')).toBe(csv.courts);
  });

  it('rejects a body that is not bzip2', async () => {
    await expect(systemBunzip2(new TextEncoder().encode('not packed'))).rejects.toThrow();
  });
});

describe('parsing', () => {
  it('keeps state courts only and reads the state from the name', () => {
    expect(
      [...tables.courts.values()].map((court) => [court.id, court.jurisdiction, court.state]),
    ).toEqual([
      ['cal', 'S', 'CA'],
      ['nysupct', 'ST', 'NY'],
      ['miss', 'S', 'MS'],
      ['texapp', 'SA', 'TX'],
      ['calctapp1d', 'SA', 'CA'],
      ['calsuppctala', 'ST', 'CA'],
      ['nysupcterie', 'ST', 'NY'],
      ['nysupctnewyork', 'ST', 'NY'],
      ['texdistct101', 'ST', 'TX'],
    ]);
  });

  it('tells similar state names apart', () => {
    expect(courtState('West Virginia Supreme Court')).toBe('WV');
    expect(courtState('Court of Appeals of Virginia')).toBe('VA');
    expect(courtState('Court of Appeals of Arkansas')).toBe('AR');
    expect(courtState('Supreme Court of Kansas')).toBe('KS');
    expect(courtState('District of Columbia Court of Appeals')).toBe('DC');
    expect(courtState('Court of Appeals for the Armed Forces')).toBeNull();
  });

  it('refuses a table whose header lacks a column it reads', () => {
    expect(() => parseCourts('id,full_name\n"cal","California Supreme Court"\n')).toThrow(
      CourtListenerFormatError,
    );
  });

  it('reads only the allow-listed person columns (D-084)', () => {
    const fixture = tables.people.get('990001');
    expect(fixture).toEqual({
      id: '990001',
      first: 'Fixture',
      middle: 'Deceased',
      last: 'Judge',
      suffix: null,
      aliasOf: null,
      deceased: true,
    });
    const all = JSON.stringify([...tables.people.values()]);
    expect(all).not.toMatch(/Fixtureville|fixture-religion|1900-01-01|2020-01-01/);
    expect(READ_COLUMNS['people-db-people']).not.toContain('dob_city');
  });

  it('maps suffix codes to the name parser form', () => {
    const people = parsePeople(
      [
        READ_COLUMNS['people-db-people'].join(','),
        '"1","Ann","","Roe","jr",,',
        '"2","Bo","","Doe","3",,',
        '"3","Cy","","Poe","1",,',
      ].join('\n'),
    );
    expect([...people.values()].map((p) => p.suffix)).toEqual(['jr', 'iii', null]);
  });

  it('skips positions held on no court', () => {
    expect(tables.positions.some((position) => position.id === '172')).toBe(false);
    expect(tables.positions).toHaveLength(25);
  });
});

describe('current judges', () => {
  it('selects the judges in a seat today and counts every other position', () => {
    const { judges, counts } = currentJudges({
      tables,
      states: 'all',
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    // Ordered by state, court and person, byte by byte.
    expect(judges.map((j) => `${j.courtRef}:${j.personRef}`)).toEqual([
      'calctapp1d:13872',
      'calctapp1d:6491',
      'calctapp1d:6585',
      'calctapp1d:6599',
      'calsuppctala:13009',
      'calsuppctala:13797',
      'cal:14028',
      'cal:14327',
      'cal:3823',
      'miss:4868',
      'miss:4881',
      'nysupcterie:14650',
      'nysupct:14601',
      'texapp:8307',
    ]);
    expect(counts).toMatchObject({
      positions_read: 25,
      not_state_court: 1,
      not_a_seat: 2,
      ended: 3,
      termination_reason: 3,
      deceased: 1,
      alias: 1,
      superseded: 0,
      judges: 14,
    });
  });

  it('reads the start, the term end and how the judge was seated as stated', () => {
    const { judges } = currentJudges({
      tables,
      states: 'all',
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    const by = (person: string): JudgeRecord | undefined =>
      judges.find((j) => j.personRef === person);
    expect(by('3823')).toMatchObject({
      name: 'Goodwin Hon Liu',
      role: 'Associate Justice',
      officeTypeId: 'state-appellate-judge',
      since: '2011-08-31',
      sinceYear: null,
      termEnd: null,
      seatedBy: 'appointment',
      memberUrl: null,
      sourceUrl: POSITIONS_URL,
      quote: 'Goodwin Hon Liu, Associate Justice, California Supreme Court, 2011-08-31 to ',
    });
    // Elected (a date of election, no selection code); start known to the month only.
    expect(by('14601')).toMatchObject({
      officeTypeId: 'trial-judge',
      since: null,
      sinceYear: 2013,
      termEnd: '2026-12-31',
      seatedBy: 'election',
    });
    expect(by('13797')).toMatchObject({ seatedBy: 'election', since: '2011-01-03' });
    expect(by('13009')).toMatchObject({ seatedBy: 'appointment' });
    expect(by('4868')).toMatchObject({ seatedBy: null, state: 'MS' });
  });

  it('reads only the states in scope', () => {
    const { judges, counts } = currentJudges({
      tables,
      states: new Set(['CA']),
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    expect(new Set(judges.map((j) => j.state))).toEqual(new Set(['CA']));
    expect(judges).toHaveLength(9);
    expect(counts['out_of_scope']).toBe(8);
  });

  it('keeps the latest of one person’s open positions', () => {
    const courts = new Map<string, ClCourt>([
      [
        'a',
        {
          id: 'a',
          name: 'California Court of Appeal, 1st District',
          jurisdiction: 'SA',
          state: 'CA',
        },
      ],
      ['b', { id: 'b', name: 'California Supreme Court', jurisdiction: 'S', state: 'CA' }],
    ]);
    const people = new Map<string, ClPerson>([
      [
        '9',
        {
          id: '9',
          first: 'Zz',
          middle: null,
          last: 'Moved',
          suffix: null,
          aliasOf: null,
          deceased: false,
        },
      ],
    ]);
    const open = (id: string, courtId: string, start: string): ClPosition => ({
      id,
      personId: '9',
      courtId,
      positionType: 'ass-jus',
      howSelected: 'a_gov',
      start,
      startGranularity: '%Y-%m-%d',
      termination: null,
      terminationGranularity: null,
      terminationReason: null,
      retirement: null,
      elected: null,
    });
    const { judges, counts } = currentJudges({
      tables: {
        courts,
        people,
        positions: [open('1', 'a', '2010-01-04'), open('2', 'b', '2018-01-03')],
      },
      states: 'all',
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    expect(judges.map((j) => j.courtRef)).toEqual(['b']);
    expect(counts['superseded']).toBe(1);
  });

  it('never writes a personal column into a record (D-084)', () => {
    const { judges } = currentJudges({
      tables,
      states: 'all',
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    expect(JSON.stringify(judges)).not.toMatch(
      /Fixture|Fixtureville|fixture-religion|1900-01-01|@|\(\d{3}\)|Street/,
    );
  });

  it('reads selection codes', () => {
    expect(seatedByOf('e_part', null)).toBe('election');
    expect(seatedByOf('a_legis', null)).toBe('appointment');
    expect(seatedByOf('ct_trans', '2020-11-03')).toBeNull();
    expect(seatedByOf(null, '2020-11-03')).toBe('election');
    expect(seatedByOf(null, null)).toBeNull();
  });
});

describe('placing a judge by court and seat', () => {
  it('reads court names and office titles to the same words', () => {
    expect(courtTokens('California Court of Appeal, 1st District', 'California')).toEqual(
      courtTokens('Justice of the Court of Appeal, First Appellate District', 'California'),
    );
    expect(courtTokens('Superior Court of California, County of Alameda', 'California')).toEqual(
      courtTokens('Alameda County Superior Court Judge', 'California'),
    );
    expect(courtTokens('Texas 100th Judicial District Court', 'Texas')).toEqual([
      '#100',
      'court',
      'district',
    ]);
    expect(
      courtTokens('Judge of the District Court, Twenty-Third Judicial District', 'Colorado'),
    ).toEqual(['#23', 'court', 'district']);
    // The state's name goes as a phrase only: a circuit named for part of the state keeps it.
    expect(
      courtTokens('Judge of the Superior Court, West Georgia Judicial Circuit', 'Georgia'),
    ).toEqual(['circuit', 'court', 'superior', 'west']);
    expect(
      courtTokens('Appellate Division of the Supreme Court of the State of New York', 'New York'),
    ).toEqual(['appellate', 'court', 'division', 'supreme']);
    // Possessive `'s` and county names matching the state name (`New York County`) stay intact.
    expect(courtTokens("New York Surrogate's Court, Kings County", 'New York')).toEqual([
      'county',
      'court',
      'king',
      'surrogate',
    ]);
    expect(courtTokens("New York Surrogate's Court, New York County", 'New York')).toEqual([
      'county',
      'court',
      'new',
      'surrogate',
      'york',
    ]);
    expect(courtTokens('New York County Surrogate', 'New York')).toEqual([
      'county',
      'new',
      'surrogate',
      'york',
    ]);
  });

  it('places New York Supreme Court county entries onto statutory Judicial Districts and matches Surrogate courts', () => {
    const nyOffices: readonly JudicialOffice[] = [
      {
        slug: 'ny-supreme-court-jd-1',
        officeTypeId: 'trial-judge',
        title: 'Justice of the Supreme Court, First Judicial District',
        label: null,
        seats: 38,
      },
      {
        slug: 'ny-supreme-court-jd-4',
        officeTypeId: 'trial-judge',
        title: 'Justice of the Supreme Court, Fourth Judicial District',
        label: null,
        seats: 14,
      },
      {
        slug: 'ny-supreme-court-jd-8',
        officeTypeId: 'trial-judge',
        title: 'Justice of the Supreme Court, Eighth Judicial District',
        label: null,
        seats: 28,
      },
      {
        slug: 'ny-kings-county-surrogate',
        officeTypeId: 'trial-judge',
        title: 'Kings County Surrogate',
        label: null,
        seats: 2,
      },
      {
        slug: 'ny-new-york-county-surrogate',
        officeTypeId: 'trial-judge',
        title: 'New York County Surrogate',
        label: null,
        seats: 2,
      },
    ];
    expect(
      matchJudge(
        judge({
          state: 'NY',
          officeTypeId: 'trial-judge',
          court: 'New York Supreme Court, Erie County',
        }),
        nyOffices,
      ),
    ).toEqual({ slug: 'ny-supreme-court-jd-8', seatLabel: null });
    expect(
      matchJudge(
        judge({
          state: 'NY',
          officeTypeId: 'trial-judge',
          court: 'New York Supreme Court, New York County',
        }),
        nyOffices,
      ),
    ).toEqual({ slug: 'ny-supreme-court-jd-1', seatLabel: null });
    expect(
      matchJudge(
        judge({
          state: 'NY',
          officeTypeId: 'trial-judge',
          court: 'New York Supreme Court, St. Lawrence County',
        }),
        nyOffices,
      ),
    ).toEqual({ slug: 'ny-supreme-court-jd-4', seatLabel: null });
    expect(
      matchJudge(
        judge({
          state: 'NY',
          officeTypeId: 'trial-judge',
          court: "New York Surrogate's Court, Kings County",
        }),
        nyOffices,
      ),
    ).toEqual({ slug: 'ny-kings-county-surrogate', seatLabel: null });
    expect(
      matchJudge(
        judge({
          state: 'NY',
          officeTypeId: 'trial-judge',
          court: "New York Surrogate's Court, New York County",
        }),
        nyOffices,
      ),
    ).toEqual({ slug: 'ny-new-york-county-surrogate', seatLabel: null });
  });

  it('places CourtListener judges of the fixture on California offices', () => {
    const { judges } = currentJudges({
      tables,
      states: new Set(['CA']),
      today: TODAY,
      sourceUrl: POSITIONS_URL,
    });
    const { placed, skipped, counts } = placeJudges(
      judges.map((j) => ({ judge: j, second: null })),
      new Map([['CA', CA_OFFICES]]),
    );
    expect(skipped).toEqual([]);
    expect(counts['placed']).toBe(9);
    expect(Object.fromEntries(placed.map((p) => [p.judge.personRef, p.officeKey]))).toMatchObject({
      '3823': 'ca-supreme-court',
      '13872': 'ca-court-of-appeal-district-1',
      '13009': 'alameda-county-superior-court-judge',
    });
  });

  it('never places a judge on an office of the other level', () => {
    expect(
      matchJudge(
        judge({
          court: 'Superior Court of California, County of Alameda',
          officeTypeId: 'state-appellate-judge',
        }),
        CA_OFFICES,
      ),
    ).toEqual({ unmatched: 'no_office', candidates: [] });
  });

  it('requires explicit leadership on a split court and checks numbered seats independently', () => {
    const chief: JudicialOffice = {
      slug: 'zz-fixture-chief',
      officeTypeId: 'state-appellate-judge',
      title: 'Chief Justice of the Arkansas Supreme Court',
      label: null,
    };
    const second: JudicialOffice = {
      ...chief,
      slug: 'zz-fixture-position-2',
      title: 'Associate Justice of the Arkansas Supreme Court, Position 2',
    };
    const offices = [chief, second];
    const member = judge({ state: 'AR', court: 'Arkansas Supreme Court' });
    for (const role of [
      'Associate Justice',
      'Justice',
      'Assistant Presiding Judge',
      'Former Chief Justice',
      null,
    ]) {
      expect(matchJudge({ ...member, role }, offices)).toEqual({
        unmatched: 'seat_unknown',
        candidates: [second.slug],
      });
      expect(matchJudge({ ...member, role }, [chief])).toEqual({
        unmatched: 'seat_unknown',
        candidates: [chief.slug],
      });
    }
    expect(matchJudge({ ...member, seatLabel: 'Position 2' }, offices)).toEqual({
      slug: second.slug,
      seatLabel: 'Position 2',
    });
    const leader = { ...member, role: 'Chief Justice' };
    expect(matchJudge(leader, offices)).toEqual({ slug: chief.slug, seatLabel: null });
    expect(matchJudge({ ...leader, seatLabel: 'Position 2' }, offices)).toMatchObject({
      unmatched: 'court_ambiguous',
    });
    const conflict = placeJudges(
      [
        { judge: leader, second: null },
        { judge: { ...leader, personRef: '22' }, second: null },
      ],
      new Map([['AR', offices]]),
    );
    expect(conflict.placed).toEqual([]);
    expect(conflict.skipped.map((s) => s.reason)).toEqual(['seat_ambiguous', 'seat_ambiguous']);
    expect(conflict.counts).toMatchObject({ placed: 0, seat_ambiguous: 2 });
    expect(
      placeJudges([{ judge: leader, second: member }], new Map([['AR', offices]])).placed,
    ).toEqual([]);
  });

  it('withholds an entire judicial office cohort when distinct judges exceed seats', () => {
    const court: JudicialOffice = {
      slug: 'co-judge-of-the-colorado-court-of-appeals',
      officeTypeId: 'state-appellate-judge',
      title: 'Judge of the Colorado Court of Appeals',
      label: null,
      seats: 2,
    };
    const entries = ['1', '2', '3'].map((personRef) => ({
      judge: judge({
        state: 'CO',
        court: 'Colorado Court of Appeals',
        personRef,
        name: `Judge ${personRef}`,
      }),
      second: null,
    }));
    const over = placeJudges(entries, new Map([['CO', [court]]]));
    expect(over.placed).toEqual([]);
    expect(over.skipped.map((s) => s.reason)).toEqual(['over_seats', 'over_seats', 'over_seats']);
    expect(over.counts).toMatchObject({ placed: 0, over_seats: 3 });

    const exact = placeJudges(entries.slice(0, 2), new Map([['CO', [court]]]));
    expect(exact.placed).toHaveLength(2);
    expect(exact.counts).toMatchObject({ placed: 2, over_seats: 0 });
  });

  it('does not assign ordinary judges to a presiding post or change whole-court coverage', () => {
    const presiding: JudicialOffice = {
      slug: 'zz-fixture-presiding',
      officeTypeId: 'state-appellate-judge',
      title: 'Presiding Judge, Court of Criminal Appeals',
      label: null,
    };
    const member = judge({ state: 'TX', court: 'Texas Court of Criminal Appeals', role: 'Judge' });
    expect(matchJudge(member, [presiding])).toMatchObject({ unmatched: 'seat_unknown' });
    expect(matchJudge({ ...member, role: 'Presiding Judge' }, [presiding])).toEqual({
      slug: presiding.slug,
      seatLabel: null,
    });
    const combined = { ...presiding, slug: 'zz-whole', title: 'Judge, Court of Criminal Appeals' };
    expect(matchJudge({ ...member, role: 'Presiding Judge' }, [combined])).toEqual({
      slug: combined.slug,
      seatLabel: null,
    });
  });

  it('skips and lists a judge of a court split into district seats it does not name', () => {
    const offices: JudicialOffice[] = ['First', 'Second', 'Third'].map((ordinal, i) => ({
      slug: `ms-supreme-court-district-${String(i + 1)}`,
      officeTypeId: 'state-appellate-judge',
      title: `Justice of the Supreme Court of Mississippi, ${ordinal} District`,
      label: null,
    }));
    const ms = judge({ state: 'MS', court: 'Mississippi Supreme Court' });
    expect(matchJudge(ms, offices)).toEqual({
      unmatched: 'seat_unknown',
      candidates: [
        'ms-supreme-court-district-1',
        'ms-supreme-court-district-2',
        'ms-supreme-court-district-3',
      ],
    });
    expect(matchJudge({ ...ms, seatLabel: 'Second District' }, offices)).toEqual({
      slug: 'ms-supreme-court-district-2',
      seatLabel: 'Second District',
    });
  });

  it('places a judge by an office label when the seat is named', () => {
    const offices: JudicialOffice[] = [1, 2].map((n) => ({
      slug: `ne-supreme-court-${String(n)}`,
      officeTypeId: 'state-appellate-judge',
      title: `Judge of the Nebraska Supreme Court, Supreme Court Judicial District ${String(n)}`,
      label: `Supreme Court Judicial District ${String(n)}`,
    }));
    const ne = judge({ state: 'NE', court: 'Nebraska Supreme Court' });
    expect(matchJudge({ ...ne, seatLabel: 'Supreme Court Judicial District 2' }, offices)).toEqual({
      slug: 'ne-supreme-court-2',
      seatLabel: 'Supreme Court Judicial District 2',
    });
  });

  it('skips two offices with one court’s title as ambiguous', () => {
    const twice: JudicialOffice[] = [
      {
        slug: 'a',
        officeTypeId: 'trial-judge',
        title: 'Alameda County Superior Court Judge',
        label: null,
      },
      {
        slug: 'b',
        officeTypeId: 'trial-judge',
        title: 'Alameda County Superior Court Judge',
        label: null,
      },
    ];
    expect(
      matchJudge(
        judge({
          court: 'Superior Court of California, County of Alameda',
          officeTypeId: 'trial-judge',
        }),
        twice,
      ),
    ).toEqual({ unmatched: 'court_ambiguous', candidates: ['a', 'b'] });
  });

  it('extracts judicial seat labels from CourtListener job_title and matches MO, TX, WI, OH, SD and MD seats', () => {
    expect(seatLabelFromJobTitle('Judge, Eastern District')).toBe('Eastern District');
    expect(seatLabelFromJobTitle('Circuit Judge, Division 4')).toBe('Division 4');
    expect(seatLabelFromJobTitle('Judge, District 1, Office 2')).toBe('District 1, Office 2');
    expect(seatLabelFromJobTitle('Justice, Seat A')).toBe('Seat A');
    expect(seatLabelFromJobTitle('Judge, District II')).toBe('District II');
    expect(seatLabelFromJobTitle('Judge, At-Large')).toBe('At Large');
    expect(seatLabelFromJobTitle('District of Columbia')).toBeNull();
    expect(seatLabelFromJobTitle('District 1 and District 2')).toBeNull();
    expect(seatLabelFromJobTitle('Judge (555-0199)')).toBeNull();

    // Missouri Circuit Court without "Court" in office title, plus numbered division seats.
    const moOffices: readonly JudicialOffice[] = [
      {
        slug: 'mo-circuit-1-judge',
        officeTypeId: 'trial-judge',
        title: 'Circuit Judge, Circuit 1',
        label: null,
      },
      {
        slug: 'mo-circuit-5-div-1',
        officeTypeId: 'trial-judge',
        title: 'Circuit Judge, Circuit 5, Division 1',
        label: 'Division 1',
      },
      {
        slug: 'mo-circuit-5-div-2',
        officeTypeId: 'trial-judge',
        title: 'Circuit Judge, Circuit 5, Division 2',
        label: 'Division 2',
      },
      {
        slug: 'mo-coa-eastern',
        officeTypeId: 'state-appellate-judge',
        title: 'Judge, Missouri Court of Appeals, Eastern District',
        label: null,
      },
      {
        slug: 'mo-coa-western',
        officeTypeId: 'state-appellate-judge',
        title: 'Judge, Missouri Court of Appeals, Western District',
        label: null,
      },
    ];
    expect(
      matchJudge(
        judge({
          state: 'MO',
          officeTypeId: 'trial-judge',
          court: 'Missouri Circuit Court, 1st Judicial Circuit',
          role: 'Judge',
        }),
        moOffices,
      ),
    ).toEqual({ slug: 'mo-circuit-1-judge', seatLabel: null });
    expect(
      matchJudge(
        judge({
          state: 'MO',
          officeTypeId: 'trial-judge',
          court: 'Missouri Circuit Court, 5th Judicial Circuit',
          role: 'Judge',
          seatLabel: 'Div. 2',
        }),
        moOffices,
      ),
    ).toEqual({ slug: 'mo-circuit-5-div-2', seatLabel: 'Div. 2' });
    expect(
      matchJudge(
        judge({
          state: 'MO',
          officeTypeId: 'state-appellate-judge',
          court: 'Missouri Court of Appeals',
          role: 'Judge',
          seatLabel: seatLabelFromJobTitle('Judge, Eastern District'),
        }),
        moOffices,
      ),
    ).toEqual({ slug: 'mo-coa-eastern', seatLabel: 'Eastern District' });

    // Texas trial court omitting "Court" in office title.
    const txOffices: readonly JudicialOffice[] = [
      {
        slug: 'tx-district-100',
        officeTypeId: 'trial-judge',
        title: 'District Judge, 100th Judicial District',
        label: null,
      },
    ];
    expect(
      matchJudge(
        judge({
          state: 'TX',
          officeTypeId: 'trial-judge',
          court: 'Texas 100th Judicial District Court',
          role: 'Judge',
        }),
        txOffices,
      ),
    ).toEqual({ slug: 'tx-district-100', seatLabel: null });

    // Wisconsin Roman numeral districts.
    const wiOffices: readonly JudicialOffice[] = ['I', 'II', 'III', 'IV'].map((roman, i) => ({
      slug: `wi-coa-${String(i + 1)}`,
      officeTypeId: 'state-appellate-judge',
      title: `Judge of the Wisconsin Court of Appeals, District ${roman}`,
      label: null,
    }));
    expect(
      matchJudge(
        judge({
          state: 'WI',
          officeTypeId: 'state-appellate-judge',
          court: 'Wisconsin Court of Appeals',
          role: 'Judge',
          seatLabel: '2nd District',
        }),
        wiOffices,
      ),
    ).toEqual({ slug: 'wi-coa-2', seatLabel: '2nd District' });
    // Lettered Seat I stays distinct from numeric #1.
    expect(courtTokens('Justice of the Nevada Supreme Court, Seat I', 'Nevada')).toEqual([
      'court',
      'i',
      'seat',
      'supreme',
    ]);

    // Ohio Supreme Court Chief vs Associate bench disambiguation.
    const ohOffices: readonly JudicialOffice[] = [
      {
        slug: 'oh-chief',
        officeTypeId: 'state-appellate-judge',
        title: 'Chief Justice of the Supreme Court of Ohio',
        label: null,
      },
      {
        slug: 'oh-justice',
        officeTypeId: 'state-appellate-judge',
        title: 'Justice of the Supreme Court of Ohio',
        label: null,
      },
    ];
    expect(
      matchJudge(
        judge({ state: 'OH', court: 'Supreme Court of Ohio', role: 'Associate Justice' }),
        ohOffices,
      ),
    ).toEqual({ slug: 'oh-justice', seatLabel: null });
    expect(
      matchJudge(
        judge({ state: 'OH', court: 'Supreme Court of Ohio', role: 'Chief Justice' }),
        ohOffices,
      ),
    ).toEqual({ slug: 'oh-chief', seatLabel: null });
    expect(
      matchJudge(judge({ state: 'OH', court: 'Supreme Court of Ohio', role: null }), ohOffices),
    ).toMatchObject({ unmatched: 'court_ambiguous' });

    // South Dakota retention-labeled seats match when no non-retention twin exists.
    const sdOffices: readonly JudicialOffice[] = [
      {
        slug: 'sd-sc-1',
        officeTypeId: 'state-appellate-judge',
        title: 'South Dakota Supreme Court Justice, First District (retention)',
        label: null,
      },
    ];
    expect(
      matchJudge(
        judge({ state: 'SD', court: 'South Dakota Supreme Court, 1st District', role: 'Justice' }),
        sdOffices,
      ),
    ).toEqual({ slug: 'sd-sc-1', seatLabel: null });

    // Normalized office.label comparison (`District 2` vs `Dist. 2` / `District II`).
    const neOffices: readonly JudicialOffice[] = [1, 2].map((n) => ({
      slug: `ne-supreme-${String(n)}`,
      officeTypeId: 'state-appellate-judge',
      title: `Judge of the Nebraska Supreme Court, Judicial District ${String(n)}`,
      label: `District ${String(n)}`,
    }));
    expect(
      matchJudge(
        judge({ state: 'NE', court: 'Nebraska Supreme Court', seatLabel: 'Dist. II' }),
        neOffices,
      ),
    ).toEqual({ slug: 'ne-supreme-2', seatLabel: 'Dist. II' });
  });

  it('counts a state with no offices without listing its judges', () => {
    const { placed, skipped, counts } = placeJudges(
      [{ judge: judge({ state: 'WY' }), second: null }],
      new Map(),
    );
    expect(placed).toEqual([]);
    expect(skipped).toEqual([]);
    expect(counts['state_without_offices']).toBe(1);
  });
});

describe('holder rows', () => {
  it('writes a medium holder with its start and term end proofs', () => {
    const one = judge({ personRef: '77', since: '2015-01-05', termEnd: '2027-01-03' });
    const rows = judgeHolderRows(
      [{ judge: one, second: null, officeKey: 'ca-supreme-court', seatLabel: null }],
      CHECKED_AT,
    );
    expect(rows.people).toHaveLength(1);
    expect(rows.people[0]).toMatchObject({
      source_key: 'courtlistener:77',
      name: 'Zz Fixture Judge',
      first_name: 'Zz',
      last_name: 'Judge',
      website: null,
      origin: { datasets: ['courtlistener'] },
    });
    expect(rows.officeholders).toEqual([
      expect.objectContaining({
        office_key: 'ca-supreme-court',
        person_key: 'courtlistener:77',
        since: '2015-01-05',
        term_end: '2027-01-03',
        until: null,
        field_meta: {
          person: {
            source_url: POSITIONS_URL,
            quote: one.quote,
            confidence: 'medium',
            checked_at: CHECKED_AT,
          },
          since: {
            source_url: POSITIONS_URL,
            quote: one.quote,
            confidence: 'medium',
            checked_at: CHECKED_AT,
          },
          term_end: {
            source_url: POSITIONS_URL,
            quote: one.quote,
            confidence: 'medium',
            checked_at: CHECKED_AT,
          },
        },
      }),
    ]);
    expect(rows.aliases.map((a) => a.alias)).toEqual(['Zz Fixture Judge', 'Zz Judge']);
  });

  it('raises a holder two sources name to high and leaves unstated values null', () => {
    const roster = judge({
      source: 'aoc',
      courtRef: 'ca-supreme-court',
      personRef: '/about-court/justices-court/zz',
      name: 'Zz Judge',
      first: 'Zz',
      middle: null,
      seatLabel: 'Division One',
      memberUrl: 'https://supreme.courts.ca.gov/about-court/justices-court/zz',
      sourceUrl: 'https://supreme.courts.ca.gov/about-court/justices-court',
      quote: 'Associate Justice Zz Judge',
    });
    const second = judge({ personRef: '77', since: '2015-01-05' });
    const rows = judgeHolderRows(
      [{ judge: roster, second, officeKey: 'ca-supreme-court', seatLabel: 'Division One' }],
      CHECKED_AT,
    );
    const [holder] = rows.officeholders;
    expect(holder?.person_key).toBe('roster:ca-supreme-court:zz judge');
    expect(holder?.seat_label).toBe('Division One');
    expect(holder?.term_end).toBeNull();
    expect(holder?.since).toBe('2015-01-05');
    expect(holder?.field_meta['person']).toEqual({
      source_url: 'https://supreme.courts.ca.gov/about-court/justices-court',
      quote: 'Associate Justice Zz Judge',
      confidence: 'high',
      checked_at: CHECKED_AT,
      second_source_url: POSITIONS_URL,
    });
    expect(holder?.field_meta['since']?.source_url).toBe(POSITIONS_URL);
    expect(rows.people[0]?.website).toBe(
      'https://supreme.courts.ca.gov/about-court/justices-court/zz',
    );
    expect(rows.people[0]?.origin.datasets).toEqual(['crawl']);
  });
});

describe('reading the newest edition', () => {
  const listingOf = (table: string, dates: readonly string[]): string =>
    `<ListBucketResult>${dates
      .map((date) => `<Contents><Key>bulk-data/${table}-${date}.csv.bz2</Key></Contents>`)
      .join('')}</ListBucketResult>`;

  it('lists, downloads and reads the three tables of the newest common edition', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, (req) => {
      const url = req.url;
      if (url === bulkListingUrl('courts')) {
        return {
          body: listingOf('courts', ['2026-09-30', '2026-12-31']),
          contentType: 'application/xml',
        };
      }
      if (url === bulkListingUrl('people-db-people')) {
        return {
          body: listingOf('people-db-people', ['2026-06-30', '2026-09-30']),
          contentType: 'application/xml',
        };
      }
      if (url === bulkListingUrl('people-db-positions')) {
        return {
          body: listingOf('people-db-positions', ['2026-09-30']),
          contentType: 'application/xml',
        };
      }
      const body: Record<string, string> = {
        [bulkFileUrl('courts', '2026-09-30')]: csv.courts,
        [bulkFileUrl('people-db-people', '2026-09-30')]: csv.people,
        [bulkFileUrl('people-db-positions', '2026-09-30')]: csv.positions,
      };
      const found = body[url];
      return found === undefined ? undefined : { body: found, contentType: 'application/x-bzip2' };
    });
    const ctx = s09Context(bucket, fetcher, { now: '2026-12-14T15:00:00.000Z' });
    // The stored bodies are the fixture's text; the unpacking is checked on its own above.
    const identity = (packed: Uint8Array): Promise<Buffer> => Promise.resolve(Buffer.from(packed));
    const result = await courtListenerJudges(ctx, new Set(['CA']), identity);
    expect(result.edition).toBe('2026-09-30');
    expect(result.judges).toHaveLength(9);
    expect(result.judges[0]?.sourceUrl).toBe(POSITIONS_URL);
    expect(fetcher.requests.map((r) => [r.mode, r.req.class])).toEqual([
      ['fetch', 'dataset'],
      ['fetch', 'dataset'],
      ['fetch', 'dataset'],
      ['download', 'dataset'],
      ['download', 'dataset'],
      ['download', 'dataset'],
    ]);
    // Read once per run.
    await courtListenerJudges(ctx, 'all', identity);
    expect(fetcher.requests).toHaveLength(6);
  });

  it('fails as unavailable when a listing cannot be read', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({ kind: 'challenge', status: 403 }));
    const ctx = s09Context(bucket, fetcher, { runId: 'zz-cl-failed' });
    await expect(courtListenerJudges(ctx, 'all')).rejects.toBeInstanceOf(DatasetUnavailableError);
  });
});
