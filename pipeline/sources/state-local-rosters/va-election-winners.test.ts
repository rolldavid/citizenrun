import { nameKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { directoryRow } from './types.ts';
import type { DirectoryRow } from './types.ts';
import {
  VA_ELECTION_WINNERS,
  VA_ENR_CDN_BASE,
  VA_ENR_ELECTION_API,
  VA_ENR_INDEX_URL,
  VA_TOWN_MAYOR_CHARTER_TERM_YEARS,
  VA_VACATED_SEAT_HOLDS,
  buildVirginiaWinnersRoster,
  findWinnersReportBlob,
  normalizeVaCountyName,
  normalizeVaTownName,
  normalizeVirginiaUnit,
  parseEnrIndex,
  parseSpecialExport,
  parseWindows1252Csv,
  readVirginiaElectionWinners,
  vaScopedWinnerCandidateKey,
} from './va-election-winners.ts';
import type { GeneralWinnersFile, SpecialExportFile, WinnerCsvRow } from './va-election-winners.ts';

const READ_ON = '2026-12-26';
const NOW = new Date('2026-12-26T16:00:00.000Z');
const JID = 'd2c804ee-4ec2-46bb-91d7-5b41526eab03';

function csvBytes(lines: readonly string[]): Uint8Array {
  // Encode with Latin-1/Windows-1252 byte values for accented characters (e.g. é = 0xe9).
  const text = lines.join('\r\n');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function makeFile(
  electionId: string,
  electionDate: string,
  rows: readonly WinnerCsvRow[],
): GeneralWinnersFile {
  return {
    electionId,
    electionDate,
    sourceUrl: `${VA_ENR_CDN_BASE}${JID}/Election%20Winners_${electionId}.csv`,
    rows,
  };
}

function row(
  locality: string,
  district: string,
  office: string,
  ballotName: string,
  seats = 1,
  politicalParty = '',
): WinnerCsvRow {
  return { locality, district, office, politicalParty, ballotName, seats };
}

function findRows(
  rows: readonly DirectoryRow[],
  unitName: string,
  officeTitle: string,
  unitKind?: DirectoryRow['unit']['kind'],
): DirectoryRow[] {
  return rows.filter(
    (r) =>
      r.unit.name === unitName &&
      r.officeTitle === officeTitle &&
      (unitKind === undefined || r.unit.kind === unitKind),
  );
}

describe('parseWindows1252Csv & report discovery', () => {
  it('decodes Windows-1252 accented names and quoted nicknames while dropping CandidateId', () => {
    const bytes = csvBytes([
      '"Locality","District","Office","PoliticalParty","BallotName","Seats","CandidateId"',
      '"SALEM CITY","SALEM CITY","Member City Council (Salem City)","","Rene\u00e9 Ferris Turk","3","cs100"',
      '"WISE COUNTY","DISTRICT FOUR","Member Board of Supervisors (District Four)","","Clarence S. ""Rusty"" Peters, Jr.","1","cs200"',
    ]);
    const parsed = parseWindows1252Csv(bytes);
    expect(parsed).toEqual([
      {
        locality: 'SALEM CITY',
        district: 'SALEM CITY',
        office: 'Member City Council (Salem City)',
        politicalParty: '',
        ballotName: 'Reneé Ferris Turk',
        seats: 3,
      },
      {
        locality: 'WISE COUNTY',
        district: 'DISTRICT FOUR',
        office: 'Member Board of Supervisors (District Four)',
        politicalParty: '',
        ballotName: 'Clarence S. "Rusty" Peters, Jr.',
        seats: 1,
      },
    ]);
  });

  it('finds the Election Winners blob in publicReportCategories', () => {
    const found = findWinnersReportBlob({
      jurisdictionId: JID,
      electionDate: '2026-11-03',
      isOfficialResults: true,
      publicReportCategories: [
        {
          categoryName: 'Other Reports',
          reports: [
            { reportName: 'EnrAbsenteeRawCSV', blobName: 'abs.csv' },
            { reportName: 'Election Winners', blobName: 'Election Winners_abc.csv' },
          ],
        },
      ],
    });
    expect(found).toEqual({
      jurisdictionId: JID,
      blobName: 'Election Winners_abc.csv',
      electionDate: '2026-11-03',
      isOfficial: true,
    });
  });
});

describe('Virginia unit aliases, ward codes, joint contests, and Washington disambiguation', () => {
  it('normalizes the four documented Virginia aliases and strips town ward codes', () => {
    expect(normalizeVaTownName('LACROSSE')).toBe('La Crosse');
    expect(normalizeVaTownName('MT CRAWFORD')).toBe('Mount Crawford');
    expect(normalizeVaTownName('MT JACKSON')).toBe('Mount Jackson');
    expect(normalizeVaCountyName('KING & QUEEN COUNTY')).toBe('King and Queen');
    expect(normalizeVaTownName('FARMVILLE WARD 0950D')).toBe('Farmville');
    expect(normalizeVaTownName('SOUTH HILL WARD 2290A')).toBe('South Hill');
    expect(normalizeVaTownName('WARRENTON WARD B')).toBe('Warrenton');
    expect(normalizeVaTownName('ST PAUL')).toBe('St. Paul');
    expect(normalizeVaTownName('PAMPLIN')).toBe('Pamplin City');
  });

  it('joins multi-year rows with aliases, ward codes, joint contests, recorders, and Washington town vs county', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'KING & QUEEN COUNTY',
            'KING & QUEEN COUNTY',
            'Sheriff (King & Queen County)',
            'Robert E. Balderson',
          ),
          row(
            'WASHINGTON COUNTY',
            'WASHINGTON COUNTY',
            'Treasurer (Washington County)',
            'Fred W. Parker',
          ),
          row(
            '',
            'Alleghany County, Covington City',
            'Sheriff (Alleghany County, Covington City)',
            'Kyle C. Moore',
          ),
          row(
            '',
            'Emporia City, Greensville County',
            'Sheriff. (Emporia City, Greensville County)',
            'William T. Jarratt, Jr.',
          ),
          row(
            '',
            '001',
            'Member, House of Delegates (1st District)',
            'Patrick A. Hope',
            1,
            'Democratic',
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row('MECKLENBURG COUNTY', 'LACROSSE', 'Mayor (Town of Lacrosse)', 'Jeffrey B. Wright'),
          row(
            'FAUQUIER COUNTY',
            'WARRENTON WARD B',
            'Member Town Council (Town of Warrenton, Second Ward)',
            'William T. Semple',
          ),
          row(
            'PRINCE EDWARD COUNTY',
            'FARMVILLE WARD 0950D',
            'Member Town Council (Town of Farmville Ward D)',
            'Donald L. Hunter',
          ),
          row(
            'MECKLENBURG COUNTY',
            'SOUTH HILL WARD 2290A',
            'Member Town Council (South Hill Ward 1)',
            'Gavin L. Honeycutt',
          ),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'ROCKINGHAM COUNTY',
            'MT CRAWFORD',
            'Mayor - Mt Crawford (Town of Mt Crawford)',
            'Alfred L. Cook',
          ),
          row('SHENANDOAH COUNTY', 'MT JACKSON', 'Mayor (Town of Mt Jackson)', 'Donald D. Pifer'),
          row('', 'BELLE HAVEN', 'Recorder - Belle Haven (Town of Belle Haven)', 'Donna M. Dix'),
          row(
            'RAPPAHANNOCK COUNTY',
            'WASHINGTON',
            'Treasurer (Town of Washington)',
            'Deborah L. Harris',
          ),
        ]),
      ],
      vacatedHolds: [],
    });

    // Federal & General Assembly rows are excluded from the local roster.
    expect(out.rows.some((r) => r.holder?.full === 'Patrick A. Hope')).toBe(false);

    // Aliases join cleanly.
    expect(findRows(out.rows, 'King and Queen', 'Sheriff', 'county')[0]?.holder?.full).toBe(
      'Robert E. Balderson',
    );
    expect(findRows(out.rows, 'La Crosse', 'Mayor', 'town')[0]).toMatchObject({
      unit: { name: 'La Crosse', kind: 'town', county: 'Mecklenburg' },
      holder: { full: 'Jeffrey B. Wright' },
    });
    expect(findRows(out.rows, 'Mount Crawford', 'Mayor', 'town')[0]?.holder?.full).toBe(
      'Alfred L. Cook',
    );
    expect(findRows(out.rows, 'Mount Jackson', 'Mayor', 'town')[0]?.holder?.full).toBe(
      'Donald D. Pifer',
    );
    expect(findRows(out.rows, 'Belle Haven', 'Recorder', 'town')[0]).toMatchObject({
      unit: { name: 'Belle Haven', kind: 'town', county: null },
      holder: { full: 'Donna M. Dix' },
    });

    // Town ward codes cut cleanly while preserving ward seat labels.
    expect(findRows(out.rows, 'Warrenton', 'Town Council', 'town')[0]?.seat).toBe('Second Ward');
    expect(findRows(out.rows, 'Farmville', 'Town Council', 'town')[0]?.seat).toBe('Ward D');
    expect(findRows(out.rows, 'South Hill', 'Town Council', 'town')[0]?.seat).toBe('Ward 1');

    // Joint constitutional contests emit the officer for BOTH participating places.
    expect(findRows(out.rows, 'Alleghany', 'Sheriff', 'county')[0]?.holder?.full).toBe(
      'Kyle C. Moore',
    );
    expect(findRows(out.rows, 'Covington', 'Sheriff', 'city')[0]?.holder?.full).toBe(
      'Kyle C. Moore',
    );
    expect(findRows(out.rows, 'Emporia', 'Sheriff', 'city')[0]?.holder?.full).toBe(
      'William T. Jarratt, Jr.',
    );
    expect(findRows(out.rows, 'Greensville', 'Sheriff', 'county')[0]?.holder?.full).toBe(
      'William T. Jarratt, Jr.',
    );

    // Washington Town Treasurer (2026) never collides with Washington County Treasurer (2023).
    expect(findRows(out.rows, 'Washington', 'Treasurer', 'town')).toHaveLength(1);
    expect(findRows(out.rows, 'Washington', 'Treasurer', 'town')[0]).toMatchObject({
      unit: { name: 'Washington', kind: 'town', county: 'Rappahannock' },
      holder: { full: 'Deborah L. Harris' },
      termStart: '2027-01-01',
    });
    expect(findRows(out.rows, 'Washington', 'Treasurer', 'county')).toHaveLength(1);
    expect(findRows(out.rows, 'Washington', 'Treasurer', 'county')[0]).toMatchObject({
      unit: { name: 'Washington', kind: 'county', county: null },
      holder: { full: 'Fred W. Parker' },
      termStart: '2024-01-01',
    });
  });

  it('classifies county-listed town mayors as towns, never counties', () => {
    expect(normalizeVirginiaUnit('BUCKINGHAM COUNTY', 'DILLWYN', 'Mayor (Dillwyn)')).toEqual([
      expect.objectContaining({
        name: 'Dillwyn',
        kind: 'town',
        county: 'Buckingham',
        officeTitle: 'Mayor',
      }),
    ]);
  });
});

describe('2-seat label class preservation (Wise, Prince George, Winchester, Poquoson, Newport News)', () => {
  it('keeps BOTH active classes when a label holds two staggered seats, while replacing 2-year councils', () => {
    const accomacSchedule = directoryRow({
      directory: 'va-elect-local-schedules',
      unit: { state: 'VA', name: 'Accomac', kind: 'town', county: 'Accomack' },
      officeTitle: 'Town Council',
      bodyName: 'Town Council',
      seat: null,
      termYears: 2,
      electionYears: [2026, 2028, 2030],
      seatsByYear: { '2026': 6, '2028': 6, '2030': 6 },
      sourceUrl:
        'https://www.elections.virginia.gov/media/boardpapers/calendar/TC26_31_November.pdf',
      quote: 'Accomac 6 2 6 2 6 2',
      readOn: READ_ON,
    });

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      scheduleRows: [accomacSchedule],
      vacatedHolds: [],
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'WISE COUNTY',
            'DISTRICT ONE',
            'Member Board of Supervisors (District One)',
            'Fred A. Luntsford, Jr.',
          ),
          row(
            'PRINCE GEORGE COUNTY',
            'DISTRICT 1',
            'Member Board of Supervisors (District 1)',
            'R.E. "Bobby" Cox Jr.',
          ),
          row(
            'PRINCE GEORGE COUNTY',
            'DISTRICT 2',
            'Member Board of Supervisors (District 2)',
            'Philip T. Pugh',
            2,
          ),
          row(
            'PRINCE GEORGE COUNTY',
            'DISTRICT 2',
            'Member Board of Supervisors (District 2)',
            'T. J. Webb',
            2,
          ),
          row(
            'PRINCE WILLIAM COUNTY',
            'GAINESVILLE DISTRICT',
            'Member Board of Supervisors (Gainesville District)',
            'Robert G. Weir',
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row(
            'WINCHESTER CITY',
            'FIRST WARD',
            'Member City Council (First Ward)',
            'Timothy H. "Chip" Newcome',
          ),
          row('POQUOSON CITY', 'CENTRAL', 'Member City Council (Central)', 'Keith A. Feigh'),
          row(
            'NEWPORT NEWS CITY',
            'CENTRAL DISTRICT',
            'Member School Board (Central District)',
            'Rebecca Shwayder Aman',
          ),
          row(
            'ACCOMACK COUNTY',
            'ACCOMAC',
            'Member Town Council (Town of Accomac)',
            'Old Member',
            6,
          ),
        ]),
        makeFile('2025-November-General', '2025-11-04', [
          row(
            'WISE COUNTY',
            'DISTRICT ONE',
            'Member Board of Supervisors (District One)',
            'Randy D. Carter',
          ),
          row(
            'PRINCE GEORGE COUNTY',
            'DISTRICT 1',
            'Member Board of Supervisors (District 1)',
            'R. B. "Ford" Pugh IV',
          ),
          row(
            'PRINCE GEORGE COUNTY',
            'DISTRICT 2',
            'Member Board of Supervisors (District 2)',
            'B. Scott Hammel',
          ),
          row(
            'PRINCE WILLIAM COUNTY',
            'GAINESVILLE DISTRICT',
            'Member Board of Supervisors (Gainesville District)',
            'George T. Stewart',
          ),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'WINCHESTER CITY',
            'FIRST WARD',
            'Member City Council (First Ward)',
            'Miles K. Davis',
          ),
          row('POQUOSON CITY', 'CENTRAL', 'Member City Council (Central)', 'Stephen K. Geissinger'),
          row(
            'NEWPORT NEWS CITY',
            'CENTRAL DISTRICT',
            'Member School Board (Central District)',
            'Lisa R. Surles-Law',
          ),
          row(
            'ACCOMACK COUNTY',
            'ACCOMAC',
            'Member Town Council (Town of Accomac)',
            'New Member',
            6,
          ),
        ]),
      ],
    });

    // Wise County District One keeps BOTH 2023 and 2025 winners.
    expect(
      findRows(out.rows, 'Wise', 'Board of Supervisors', 'county')
        .map((r) => [r.seat, r.holder?.full, r.termStart, r.termEnd])
        .sort(),
    ).toEqual([
      ['District One', 'Fred A. Luntsford, Jr.', '2024-01-01', '2027-12-31'],
      ['District One', 'Randy D. Carter', '2026-01-01', '2029-12-31'],
    ]);

    // Prince George County keeps 2 seats in District 1 and 3 seats in District 2 (5 total).
    expect(findRows(out.rows, 'Prince George', 'Board of Supervisors', 'county')).toHaveLength(5);

    // Winchester First Ward keeps BOTH 2024 and 2026 winners.
    expect(
      findRows(out.rows, 'Winchester', 'City Council', 'city')
        .map((r) => r.holder?.full)
        .sort(),
    ).toEqual(['Miles K. Davis', 'Timothy H. "Chip" Newcome']);

    // Poquoson Central keeps BOTH 2024 and 2026 winners.
    expect(
      findRows(out.rows, 'Poquoson', 'City Council', 'city')
        .map((r) => r.holder?.full)
        .sort(),
    ).toEqual(['Keith A. Feigh', 'Stephen K. Geissinger']);

    // Newport News School Board Central District keeps BOTH 2024 and 2026 winners.
    expect(
      findRows(out.rows, 'Newport News City Public Schools', 'School Board', 'school_district')
        .map((r) => r.holder?.full)
        .sort(),
    ).toEqual(['Lisa R. Surles-Law', 'Rebecca Shwayder Aman']);

    // Single-seat Gainesville District replaces the 2023 holder with the 2025 winner.
    expect(
      findRows(out.rows, 'Prince William', 'Board of Supervisors', 'county').map(
        (r) => r.holder?.full,
      ),
    ).toEqual(['George T. Stewart']);

    // 2-year full-turnover Accomac Town Council replaces the 2024 class with 2026.
    expect(
      findRows(out.rows, 'Accomac', 'Town Council', 'town').map((r) => r.holder?.full),
    ).toEqual(['New Member']);
  });
});

describe('special-election turnover and vacated-seat holds', () => {
  it('replaces departed officeholders from special exports, preserves old term end, and removes councilors elected to higher office', () => {
    const specialExports: SpecialExportFile[] = [
      {
        electionId: '2025-December-9-Special',
        electionDate: '2025-12-09',
        sourceUrl: `${VA_ENR_CDN_BASE}virginia/export-2025-December-9-Special.json`,
        payload: {
          electionDate: '2025-12-09',
          localResults: [
            {
              name: 'FAIRFAX COUNTY',
              ballotItems: [
                {
                  name: 'Member Board of Supervisors (Braddock District)',
                  voteFor: 1,
                  ballotOptions: [
                    { name: 'Rachna Sizemore Heizer', voteCount: 10885 },
                    { name: 'Kenneth P. Balbuena', voteCount: 4815 },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        electionId: '2026-February-3-Special',
        electionDate: '2026-02-03',
        sourceUrl: `${VA_ENR_CDN_BASE}virginia/export-2026-February-3-Special.json`,
        payload: {
          electionDate: '2026-02-03',
          localResults: [
            {
              name: 'CAROLINE COUNTY',
              ballotItems: [
                {
                  name: 'Treasurer (Caroline County)',
                  voteFor: 1,
                  ballotOptions: [
                    { name: 'C. Priscilla Voit', voteCount: 1019 },
                    { name: 'Zachary R. Hulo', voteCount: 623 },
                  ],
                },
              ],
            },
          ],
        },
      },
      {
        electionId: '2026-February-10-Special',
        electionDate: '2026-02-10',
        sourceUrl: `${VA_ENR_CDN_BASE}virginia/export-2026-February-10-Special.json`,
        payload: {
          electionDate: '2026-02-10',
          results: {
            ballotItems: [
              {
                name: 'Member, House of Delegates (5th District)',
                voteFor: 1,
                ballotOptions: [
                  { name: 'R. Kirk McPike', voteCount: 7114 },
                  { name: 'Marvin Mason Butler', voteCount: 1495 },
                ],
              },
            ],
          },
          localResults: [],
        },
      },
      {
        electionId: '2026-April-21-Special',
        electionDate: '2026-04-21',
        sourceUrl: `${VA_ENR_CDN_BASE}virginia/export-2026-April-21-Special.json`,
        payload: {
          electionDate: '2026-04-21',
          localResults: [
            {
              name: 'ALEXANDRIA CITY',
              ballotItems: [
                {
                  name: 'Proposed Constitutional Amendment',
                  voteFor: 1,
                  ballotOptions: [
                    { name: 'Yes', voteCount: 50000 },
                    { name: 'No', voteCount: 10000 },
                  ],
                },
                {
                  name: 'Member City Council - Special',
                  voteFor: 1,
                  ballotOptions: [
                    { name: 'Sandy O. Marks', voteCount: 25443 },
                    { name: 'Frank H. Fannon', voteCount: 13890 },
                  ],
                },
              ],
            },
          ],
        },
      },
    ];

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'FAIRFAX COUNTY',
            'BRADDOCK DISTRICT',
            'Member Board of Supervisors (Braddock District)',
            'James R. Walkinshaw',
          ),
          row(
            'CAROLINE COUNTY',
            'CAROLINE COUNTY',
            'Treasurer (Caroline County)',
            'Elizabeth B. Curran',
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row(
            'ALEXANDRIA CITY',
            'ALEXANDRIA CITY',
            'Member City Council (Alexandria City)',
            'Canek Aguirre',
            6,
          ),
          row(
            'ALEXANDRIA CITY',
            'ALEXANDRIA CITY',
            'Member City Council (Alexandria City)',
            'R. Kirk McPike',
            6,
          ),
        ]),
      ],
      specialExports,
    });

    // Braddock Supervisor: Walkinshaw does NOT come back; Heizer ends on old 2027-12-31 term end.
    const braddock = findRows(out.rows, 'Fairfax', 'Board of Supervisors', 'county');
    expect(braddock).toHaveLength(1);
    expect(braddock[0]).toMatchObject({
      seat: 'Braddock District',
      holder: { full: 'Rachna Sizemore Heizer' },
      termStart: '2025-12-09',
      termEnd: '2027-12-31',
    });

    // Caroline Treasurer: Curran does NOT come back; Voit ends on old 2027-12-31 term end.
    const caroline = findRows(out.rows, 'Caroline', 'Treasurer', 'county');
    expect(caroline).toHaveLength(1);
    expect(caroline[0]).toMatchObject({
      holder: { full: 'C. Priscilla Voit' },
      termStart: '2026-02-03',
      termEnd: '2027-12-31',
    });

    // Alexandria City Council: R. Kirk McPike left for House District 5; Sandy O. Marks fills seat.
    expect(
      findRows(out.rows, 'Alexandria', 'City Council', 'city')
        .map((r) => r.holder?.full)
        .sort(),
    ).toEqual(['Canek Aguirre', 'Sandy O. Marks']);
  });

  it('holds all 15 vacated seats on 2027-November-Special-Elections.pdf until a new certified winner arrives', () => {
    expect(VA_VACATED_SEAT_HOLDS).toHaveLength(15);

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'DICKENSON COUNTY',
            'DICKENSON COUNTY',
            'Clerk of Court (Dickenson County)',
            'Richard W. Edwards',
          ),
          row(
            'STAFFORD COUNTY',
            'STAFFORD COUNTY',
            'Clerk of Court (Stafford County)',
            'Kathleen M. Sterne',
          ),
        ]),
        makeFile('2025-November-General', '2025-11-04', [
          row(
            'FRANKLIN COUNTY',
            'BOONE DISTRICT',
            'Member Board of Supervisors (Boone District)',
            'Ronnie L. Thompson',
          ),
          row(
            'FRANKLIN COUNTY',
            'ROCKY MOUNT DISTRICT',
            'Member School Board (Rocky Mount District)',
            'Jeff P. Worley',
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row('MANASSAS CITY', 'MANASSAS CITY', 'Mayor (Manassas City)', 'Michelle Davis-Younger'),
          row('MADISON COUNTY', 'MADISON', 'Mayor (Town of Madison)', 'William L. Lamar'),
          row(
            'ROCKINGHAM COUNTY',
            'GROTTOES',
            'Mayor - Grottoes (Town of Grottoes)',
            'Jo A. Plaster',
          ),
          row(
            'SALEM CITY',
            'SALEM CITY',
            'Member City Council (Salem City)',
            'John E. Saunders',
            3,
          ),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'SALEM CITY',
            'SALEM CITY',
            'Member City Council (Salem City)',
            'H. Hunter Holliday III',
            2,
          ),
        ]),
      ],
    });

    expect(findRows(out.rows, 'Dickenson', 'Clerk of the Circuit Court')).toEqual([]);
    expect(findRows(out.rows, 'Stafford', 'Clerk of the Circuit Court')).toEqual([]);
    expect(findRows(out.rows, 'Manassas', 'Mayor')).toEqual([]);
    expect(findRows(out.rows, 'Madison', 'Mayor', 'town')).toEqual([]);
    expect(findRows(out.rows, 'Grottoes', 'Mayor', 'town')).toEqual([]);
    expect(findRows(out.rows, 'Franklin', 'Board of Supervisors')).toEqual([]);
    expect(findRows(out.rows, 'Franklin County Public Schools', 'School Board')).toEqual([]);
    // Salem 2024 class (termEnd 2028-12-31) is held while 2026 class (termEnd 2030-12-31) stays seated.
    expect(findRows(out.rows, 'Salem', 'City Council', 'city').map((r) => r.holder?.full)).toEqual([
      'H. Hunter Holliday III',
    ]);

    // A new certified special election strictly after 2026-12-23 clears the hold.
    const cleared = buildVirginiaWinnersRoster({
      readOn: '2027-11-20',
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'DICKENSON COUNTY',
            'DICKENSON COUNTY',
            'Clerk of Court (Dickenson County)',
            'Richard W. Edwards',
          ),
        ]),
      ],
      specialExports: [
        {
          electionId: '2027-Nov-Special',
          electionDate: '2027-11-02',
          sourceUrl: `${VA_ENR_CDN_BASE}virginia/export-2027-Nov-Special.json`,
          payload: {
            electionDate: '2027-11-02',
            localResults: [
              {
                name: 'DICKENSON COUNTY',
                ballotItems: [
                  {
                    name: 'Clerk of Court (Dickenson County)',
                    voteFor: 1,
                    ballotOptions: [{ name: 'Jane Q. Successor', voteCount: 4200 }],
                  },
                ],
              },
            ],
          },
        },
      ],
    });
    expect(
      findRows(cleared.rows, 'Dickenson', 'Clerk of the Circuit Court').map((r) => r.holder?.full),
    ).toEqual(['Jane Q. Successor']);
  });

  it('drops any row carrying personal contact details (zero PII)', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2026-November-General', '2026-11-03', [
          row('ACCOMACK COUNTY', 'ACCOMAC', 'Mayor (Town of Accomac)', 'Jane Doe (804) 555-0199'),
          row('ACCOMACK COUNTY', 'ONLEY', 'Mayor (Town of Onley)', 'Jane Doe test@example.com'),
          row('ACCOMACK COUNTY', 'SAXIS', 'Mayor (Town of Saxis)', 'Denise L. Drewer'),
        ]),
      ],
    });
    expect(out.rows.map((r) => r.holder?.full)).toEqual(['Denise L. Drewer']);
    expect(JSON.stringify(out.rows)).not.toMatch(/555-0199|example\.com/u);
    expect(JSON.stringify(out.unread)).not.toMatch(/555-0199|example\.com/u);
  });
});

describe('readVirginiaElectionWinners end-to-end', () => {
  it('fetches the index, all four general winners CSVs, and special exports cleanly', async () => {
    const bucket = createMemoryBucket();
    const json = (value: unknown) => ({
      body: new TextEncoder().encode(JSON.stringify(value)),
      contentType: 'application/json',
    });
    const meta = (electionDate: string, blobName: string) =>
      json({
        jurisdictionId: JID,
        electionDate,
        isOfficialResults: true,
        publicReportCategories: [
          {
            categoryName: 'Other Reports',
            reports: [{ reportName: 'Election Winners', blobName }],
          },
        ],
      });

    const fetcher = fakeFetcher(bucket, {
      [VA_ENR_INDEX_URL]: json({
        id: JID,
        elections: [
          {
            publicElectionId: '2026-November-General',
            electionDate: '2026-11-03',
            name: [{ languageId: 'en', text: '2026 November General' }],
          },
          {
            publicElectionId: '2026-March-10-Special',
            electionDate: '2026-03-10',
            name: [{ languageId: 'en', text: '2026 March 10 Special' }],
          },
          {
            publicElectionId: '2024-Jan-9-Sp-Local',
            electionDate: '2024-01-09',
            name: [{ languageId: 'en', text: '2024 January 9 Special - Local' }],
          },
        ],
      }),
      [`${VA_ENR_ELECTION_API}2023-Nov-Gen`]: meta('2023-11-07', 'Election Winners_2023.csv'),
      [`${VA_ENR_ELECTION_API}2024NovemberGeneral`]: meta(
        '2024-11-05',
        'Election Winners_2024.csv',
      ),
      [`${VA_ENR_ELECTION_API}2025-November-General`]: meta(
        '2025-11-04',
        'Election Winners_2025.csv',
      ),
      [`${VA_ENR_ELECTION_API}2026-November-General`]: meta(
        '2026-11-03',
        'Election Winners_2026.csv',
      ),
      [`${VA_ENR_CDN_BASE}${JID}/Election%20Winners_2023.csv`]: {
        body: csvBytes([
          '"Locality","District","Office","PoliticalParty","BallotName","Seats","CandidateId"',
          '"PRINCE WILLIAM COUNTY","WOODBRIDGE DISTRICT","Member Board of Supervisors (Woodbridge District)","","Margaret Angela Franklin","1","cs1"',
        ]),
        contentType: 'text/csv',
      },
      [`${VA_ENR_CDN_BASE}${JID}/Election%20Winners_2024.csv`]: {
        body: csvBytes([
          '"Locality","District","Office","PoliticalParty","BallotName","Seats","CandidateId"',
          '"WINCHESTER CITY","FIRST WARD","Member City Council (First Ward)","","Timothy H. ""Chip"" Newcome","1","cs2"',
        ]),
        contentType: 'text/csv',
      },
      [`${VA_ENR_CDN_BASE}${JID}/Election%20Winners_2025.csv`]: {
        body: csvBytes([
          '"Locality","District","Office","PoliticalParty","BallotName","Seats","CandidateId"',
          '"WISE COUNTY","DISTRICT ONE","Member Board of Supervisors (District One)","","Randy D. Carter","1","cs3"',
        ]),
        contentType: 'text/csv',
      },
      [`${VA_ENR_CDN_BASE}${JID}/Election%20Winners_2026.csv`]: {
        body: csvBytes([
          '"Locality","District","Office","PoliticalParty","BallotName","Seats","CandidateId"',
          '"WINCHESTER CITY","FIRST WARD","Member City Council (First Ward)","","Miles K. Davis","1","cs4"',
        ]),
        contentType: 'text/csv',
      },
      [`${VA_ENR_CDN_BASE}virginia/export-2026-March-10-Special.json`]: json({
        electionDate: '2026-03-10',
        localResults: [
          {
            name: 'PRINCE WILLIAM COUNTY',
            ballotItems: [
              {
                name: 'Member Board of Supervisors (Woodbridge District)',
                voteFor: 1,
                ballotOptions: [
                  { name: 'Jeannie M. LaCroix', voteCount: 1787 },
                  { name: 'Muhammed Sufiyan Casim', voteCount: 1583 },
                ],
              },
            ],
          },
        ],
      }),
      // Older special returning 404 is skipped gracefully.
      [`${VA_ENR_CDN_BASE}virginia/export-2024-Jan-9-Sp-Local.json`]: {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      },
    });

    const read = await readVirginiaElectionWinners(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe(VA_ELECTION_WINNERS.key);
    expect(read.counts.documents).toBe(10);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.failed).toEqual([]);
    expect(findRows(read.rows, 'Prince William', 'Board of Supervisors', 'county')).toEqual([
      expect.objectContaining({
        seat: 'Woodbridge District',
        holder: expect.objectContaining({ full: 'Jeannie M. LaCroix' }),
        termStart: '2026-03-10',
        termEnd: '2027-12-31',
      }),
    ]);
    expect(findRows(read.rows, 'Winchester', 'City Council', 'city')).toHaveLength(2);
    expect(findRows(read.rows, 'Wise', 'Board of Supervisors', 'county')).toHaveLength(1);
  });

  it('ignores tied special-election contests rather than guessing a winner', () => {
    const parsed = parseSpecialExport(
      {
        electionDate: '2026-03-10',
        localResults: [
          {
            name: 'CAROLINE COUNTY',
            ballotItems: [
              {
                name: 'Treasurer (Caroline County)',
                voteFor: 1,
                ballotOptions: [
                  { name: 'Alice A. Candidate', voteCount: 500 },
                  { name: 'Bob B. Candidate', voteCount: 500 },
                ],
              },
            ],
          },
        ],
      },
      'https://enr.elections.virginia.gov/cdn/results/virginia/export-tie.json',
      '2026-03-10',
    );
    expect(parsed).toEqual([]);
  });

  it('parses the ENR index format safely and rejects malformed JSON', () => {
    expect(parseEnrIndex(null)).toBeNull();
    expect(parseEnrIndex({ id: JID, elections: [] })).toEqual({
      jurisdictionId: JID,
      elections: [],
    });
  });
});

describe('rest-of-term unexpired dates for one-seat odd-year offices', () => {
  it('preserves the running odd-year full-term end date when a one-seat office re-votes in 2024 or 2026 without "Special", while excluding Norfolk, Newport News, and multi-seat labels', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          // 4-year county officer 2023 -> 2026 (unlabeled rest-of-term ending 2027-12-31)
          row(
            'BLAND COUNTY',
            'BLAND COUNTY',
            'Commissioner of Revenue (Bland County)',
            'Cindy A. Wright',
          ),
          // 8-year clerk 2023 -> 2026 (unlabeled rest-of-term ending 2031-12-31)
          row(
            'BOTETOURT COUNTY',
            'BOTETOURT COUNTY',
            'Clerk of Court (Botetourt County)',
            'Tommy L. Moore',
          ),
          // 4-year county board 2023 -> 2026 (Chairman At Large ending 2027-12-31)
          row(
            'FREDERICK COUNTY',
            'FREDERICK COUNTY',
            'Chairman, At Large Board of Supervisors (Frederick County)',
            'Josh E. Ludwig',
          ),
          // Joint city/county constitutional officer 2023 -> 2024 (ending 2027-12-31)
          row(
            '',
            'Emporia City, Greensville County',
            "Commonwealth's Attorney (Emporia City, Greensville County)",
            'Patricia T. Watson',
          ),
          // 2023 Write-In full term followed by 2024 and 2026 unexpired elections (ending 2027-12-31)
          row(
            'MECKLENBURG COUNTY',
            'DISTRICT 4',
            'Member School Board (District 4)',
            'Write-In',
            1,
            'Write-In',
          ),
          // Multi-seat Newport News South District (excluded: staggered two-class)
          row(
            'NEWPORT NEWS CITY',
            'SOUTH DISTRICT',
            'Member School Board (South District)',
            'Lisa R. Surles-Law',
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row(
            '',
            'Emporia City, Greensville County',
            "Commonwealth's Attorney (Emporia City, Greensville County)",
            'Eric A. Gregory',
          ),
          row(
            'MECKLENBURG COUNTY',
            'DISTRICT 4',
            'Member School Board (District 4)',
            'Travis Wright',
          ),
          row(
            'NEWPORT NEWS CITY',
            'SOUTH DISTRICT',
            'Member School Board (South District)',
            'Maritsa A. Alger',
          ),
        ]),
        makeFile('2025-November-General', '2025-11-04', [
          // 2025 full term -> 2026 unexpired election (ending 2029-12-31)
          row(
            'ROCKBRIDGE COUNTY',
            'WALKERS CREEK DISTRICT',
            'Member Board of Supervisors (Walkers Creek District)',
            'Jay E. Lewis',
          ),
          row(
            'ISLE OF WIGHT COUNTY',
            'DISTRICT 5',
            'Member School Board (District 5)',
            'Denise N. Tynes',
          ),
          // Norfolk Ward 3 (explicitly excluded: 2026 is a full term ending 2030-12-31)
          row('NORFOLK CITY', 'WARD 3', 'Member School Board (Ward 3)', 'Old Ward Member'),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'BLAND COUNTY',
            'BLAND COUNTY',
            'Commissioner of Revenue (Bland County)',
            'New Revenue Officer',
          ),
          row(
            'BOTETOURT COUNTY',
            'BOTETOURT COUNTY',
            'Clerk of Court (Botetourt County)',
            'New Circuit Clerk',
          ),
          row(
            'FREDERICK COUNTY',
            'FREDERICK COUNTY',
            'Chairman, At Large Board of Supervisors (Frederick County)',
            'New County Chair',
          ),
          row(
            'MECKLENBURG COUNTY',
            'DISTRICT 4',
            'Member School Board (District 4)',
            'T. Justin Rose',
          ),
          row(
            'ROCKBRIDGE COUNTY',
            'WALKERS CREEK DISTRICT',
            'Member Board of Supervisors (Walkers Creek District)',
            'New Walkers Supervisor',
          ),
          row(
            'ISLE OF WIGHT COUNTY',
            'DISTRICT 5',
            'Member School Board (District 5)',
            'New District Five Member',
          ),
          row('NORFOLK CITY', 'WARD 3', 'Member School Board (Ward 3)', 'Jodi M. Slaughter'),
          row(
            'NEWPORT NEWS CITY',
            'SOUTH DISTRICT',
            'Member School Board (South District)',
            'Terri L. Best',
          ),
        ]),
      ],
    });

    // 2023 -> 2026 4-year rest-of-term ends 2027-12-31 (not 2030-12-31).
    expect(findRows(out.rows, 'Bland', 'Commissioner of the Revenue', 'county')).toEqual([
      expect.objectContaining({
        holder: expect.objectContaining({ full: 'New Revenue Officer' }),
        termStart: '2026-11-03',
        termEnd: '2027-12-31',
      }),
    ]);
    // 2023 -> 2026 8-year Clerk of Court rest-of-term ends 2031-12-31 (not 2034-12-31).
    expect(findRows(out.rows, 'Botetourt', 'Clerk of the Circuit Court', 'county')).toEqual([
      expect.objectContaining({
        holder: expect.objectContaining({ full: 'New Circuit Clerk' }),
        termStart: '2026-11-03',
        termEnd: '2031-12-31',
      }),
    ]);
    // 2023 -> 2026 Chairman At Large ends 2027-12-31.
    expect(findRows(out.rows, 'Frederick', 'Board of Supervisors', 'county')).toEqual([
      expect.objectContaining({
        seat: 'Chairman',
        holder: expect.objectContaining({ full: 'New County Chair' }),
        termEnd: '2027-12-31',
      }),
    ]);
    // Joint Emporia City / Greensville County 2023 -> 2024 ends 2027-12-31 (not 2028-12-31).
    expect(findRows(out.rows, 'Emporia', "Commonwealth's Attorney", 'city')[0]?.termEnd).toBe(
      '2027-12-31',
    );
    expect(findRows(out.rows, 'Greensville', "Commonwealth's Attorney", 'county')[0]?.termEnd).toBe(
      '2027-12-31',
    );
    // Mecklenburg District 4 (2023 Write-In -> 2024 -> 2026) ends 2027-12-31.
    expect(
      findRows(out.rows, 'Mecklenburg County Public Schools', 'School Board', 'school_district'),
    ).toEqual([
      expect.objectContaining({
        seat: 'District 4',
        holder: expect.objectContaining({ full: 'T. Justin Rose' }),
        termEnd: '2027-12-31',
      }),
    ]);
    // 2025 -> 2026 4-year rest-of-term ends 2029-12-31 (not 2030-12-31).
    expect(findRows(out.rows, 'Rockbridge', 'Board of Supervisors', 'county')[0]?.termEnd).toBe(
      '2029-12-31',
    );
    expect(
      findRows(
        out.rows,
        'Isle of Wight County Public Schools',
        'School Board',
        'school_district',
      )[0]?.termEnd,
    ).toBe('2029-12-31');

    // Norfolk and Newport News are excluded and retain their full-term end dates.
    expect(
      findRows(out.rows, 'Norfolk City Public Schools', 'School Board', 'school_district'),
    ).toEqual([
      expect.objectContaining({
        seat: 'Ward 3',
        holder: expect.objectContaining({ full: 'Jodi M. Slaughter' }),
        termEnd: '2030-12-31',
      }),
    ]);
    expect(
      findRows(out.rows, 'Newport News City Public Schools', 'School Board', 'school_district')
        .map((r) => [r.holder?.full, r.termEnd])
        .sort(),
    ).toEqual([
      ['Maritsa A. Alger', '2028-12-31'],
      ['Terri L. Best', '2030-12-31'],
    ]);
  });
});

describe('over-capacity special-election boards and vacated-class holdback', () => {
  it('holds the vacated prior class when a Nov 2026 special winner would push a staggered council over capacity, keeping the newest class, special winner, and any confirmed prior names', () => {
    const generalFiles = [
      makeFile('2024NovemberGeneral', '2024-11-05', [
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Lisa W. Fiege',
          3,
        ),
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Maphis M. Oswald',
          3,
        ),
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Omar S. Grubb',
          3,
        ),
        // Single-class 6-seat council with a later special election (Toms Brook)
        row(
          'SHENANDOAH COUNTY',
          'TOMS BROOK',
          'Member Town Council (Toms Brook)',
          'Alice Alpha',
          6,
        ),
        row('SHENANDOAH COUNTY', 'TOMS BROOK', 'Member Town Council (Toms Brook)', 'Bob Beta', 6),
        row(
          'SHENANDOAH COUNTY',
          'TOMS BROOK',
          'Member Town Council (Toms Brook)',
          'Carol Gamma',
          6,
        ),
        row('SHENANDOAH COUNTY', 'TOMS BROOK', 'Member Town Council (Toms Brook)', 'Dan Delta', 6),
        row(
          'SHENANDOAH COUNTY',
          'TOMS BROOK',
          'Member Town Council (Toms Brook)',
          'Eve Epsilon',
          6,
        ),
        row('SHENANDOAH COUNTY', 'TOMS BROOK', 'Member Town Council (Toms Brook)', 'Frank Zeta', 6),
        // 4-seat full-turnover 2-year town council (Ivor)
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Frank Cook', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Clifton Carr', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Megan Demsko', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Roland Britt', 4),
      ]),
      makeFile('2025-November-General', '2025-11-04', [
        row(
          'SHENANDOAH COUNTY',
          'TOMS BROOK',
          'Member Town Council - Special (Toms Brook)',
          'Tony E. Stillwell',
          1,
        ),
      ]),
      makeFile('2026-November-General', '2026-11-03', [
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Ann M. Quigley',
          3,
        ),
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Ashley G. Pettit',
          3,
        ),
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council (Town of Onancock)',
          'Cynthia W. Holdren',
          3,
        ),
        row(
          'ACCOMACK COUNTY',
          'ONANCOCK',
          'Member Town Council - Special (Town of Onancock)',
          'K. C. "Kasey" Grier',
          1,
        ),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Frank Cook', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Brett Menne', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Megan Demsko', 4),
        row('SOUTHAMPTON COUNTY', 'IVOR', 'Member Town Council (Town of Ivor)', 'Roland Britt', 4),
      ]),
    ];

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles,
    });

    // Onancock (6 seats): 2024 class (3) is held; 2026 regular (3) + 2026 special (1) = 4 <= 6.
    const onancock = findRows(out.rows, 'Onancock', 'Town Council', 'town');
    expect(onancock).toHaveLength(4);
    expect(onancock.map((r) => [r.holder?.full, r.termEnd]).sort()).toEqual([
      ['Ann M. Quigley', '2030-12-31'],
      ['Ashley G. Pettit', '2030-12-31'],
      ['Cynthia W. Holdren', '2030-12-31'],
      ['K. C. "Kasey" Grier', '2028-12-31'],
    ]);

    // Toms Brook (6 seats): single 2024 class (6) is held; 2025 special winner stands (1 <= 6).
    const tomsBrook = findRows(out.rows, 'Toms Brook', 'Town Council', 'town');
    expect(tomsBrook).toHaveLength(1);
    expect(tomsBrook[0]?.holder?.full).toBe('Tony E. Stillwell');

    // Ivor (4 seats, 2-year full turnover): emits only the 4 winners from 2026, never 5.
    const ivor = findRows(out.rows, 'Ivor', 'Town Council', 'town');
    expect(ivor).toHaveLength(4);
    expect(ivor.map((r) => r.holder?.full).sort()).toEqual([
      'Brett Menne',
      'Frank Cook',
      'Megan Demsko',
      'Roland Britt',
    ]);

    // When another current list confirms two of Onancock's 2024 members, those confirmed members
    // are kept alongside the 2026 regular class + special winner up to the 6-seat cap (6 <= 6).
    const confirmedKeys = new Set(
      [nameKey('Lisa', 'Fiege'), nameKey('Maphis', 'Oswald')].filter(
        (key): key is string => key !== null,
      ),
    );
    const withConfirmed = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      confirmedHolderKeys: confirmedKeys,
      generalFiles,
    });
    const onancockConfirmed = findRows(withConfirmed.rows, 'Onancock', 'Town Council', 'town');
    expect(onancockConfirmed).toHaveLength(6);
    expect(onancockConfirmed.map((r) => r.holder?.full).sort()).toEqual([
      'Ann M. Quigley',
      'Ashley G. Pettit',
      'Cynthia W. Holdren',
      'K. C. "Kasey" Grier',
      'Lisa W. Fiege',
      'Maphis M. Oswald',
    ]);
  });

  it('assigns 2028-12-31 term ends to two-year full-turnover Virginia town councils elected in both 2024 and 2026', () => {
    const herndonFiles = [
      makeFile('2024-November-General', '2024-11-05', [
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Avery Old', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Bailey Old', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Casey Old', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Devon Old', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Ellis Old', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Finley Old', 6),
      ]),
      makeFile('2026-November-General', '2026-11-03', [
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Avery New', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Bailey New', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Casey New', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Devon New', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Ellis New', 6),
        row('FAIRFAX COUNTY', 'HERNDON', 'Member Town Council (Town of Herndon)', 'Finley New', 6),
      ]),
    ];

    const roster = buildVirginiaWinnersRoster({
      readOn: '2027-01-02',
      vacatedHolds: [],
      generalFiles: herndonFiles,
    });
    const herndon = findRows(roster.rows, 'Herndon', 'Town Council', 'town');
    expect(herndon).toHaveLength(6);
    expect(herndon.every((r) => r.termStart === '2027-01-01' && r.termEnd === '2028-12-31')).toBe(
      true,
    );
  });

  it('holds an independent city appearing in two distinct joint contests regardless of row order while keeping each county', () => {
    const carrollRows = [
      row(
        '',
        'CARROLL COUNTY, GALAX CITY',
        "Commonwealth's Attorney (Carroll County, Galax City)",
        'Alex Mercer',
        1,
      ),
      row(
        '',
        'CARROLL COUNTY, GALAX CITY',
        'Clerk of Court (Carroll County, Galax City)',
        'Jordan Vale',
        1,
      ),
      row(
        '',
        'CARROLL COUNTY, GALAX CITY',
        'Sheriff (Carroll County, Galax City)',
        'Morgan Hale',
        1,
      ),
    ];
    const graysonRows = [
      row(
        '',
        'GRAYSON COUNTY, GALAX CITY',
        "Commonwealth's Attorney (Grayson County, Galax City)",
        'Taylor Brooks',
        1,
      ),
      row(
        '',
        'GRAYSON COUNTY, GALAX CITY',
        'Clerk of Court (Grayson County, Galax City)',
        'Casey Quinn',
        1,
      ),
      row(
        '',
        'GRAYSON COUNTY, GALAX CITY',
        'Sheriff (Grayson County, Galax City)',
        'Riley Vance',
        1,
      ),
    ];

    const forward = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [makeFile('2023-Nov-Gen', '2023-11-07', [...carrollRows, ...graysonRows])],
    });
    const reversed = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [makeFile('2023-Nov-Gen', '2023-11-07', [...graysonRows, ...carrollRows])],
    });

    for (const out of [forward, reversed]) {
      expect(findRows(out.rows, 'Galax', "Commonwealth's Attorney", 'city')).toEqual([]);
      expect(findRows(out.rows, 'Galax', 'Clerk of the Circuit Court', 'city')).toEqual([]);
      expect(findRows(out.rows, 'Galax', 'Sheriff', 'city')).toEqual([]);
      expect(
        findRows(out.rows, 'Carroll', "Commonwealth's Attorney", 'county')[0]?.holder?.full,
      ).toBe('Alex Mercer');
      expect(
        findRows(out.rows, 'Grayson', "Commonwealth's Attorney", 'county')[0]?.holder?.full,
      ).toBe('Taylor Brooks');
      expect(
        findRows(out.rows, 'Carroll', 'Clerk of the Circuit Court', 'county')[0]?.holder?.full,
      ).toBe('Jordan Vale');
      expect(
        findRows(out.rows, 'Grayson', 'Clerk of the Circuit Court', 'county')[0]?.holder?.full,
      ).toBe('Casey Quinn');
    }
  });

  it('applies odd-year rest-of-term to shared contests and counties while keeping solo city cycles intact', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            '',
            'ROCKBRIDGE COUNTY, LEXINGTON CITY',
            'Sheriff (Rockbridge County, Lexington City)',
            'Avery Stone',
            1,
          ),
          row('EMPORIA CITY', 'EMPORIA CITY', 'Sheriff (Emporia City)', 'Devon Park', 1),
        ]),
        makeFile('2025-November-General', '2025-11-04', [
          row(
            '',
            'ROCKBRIDGE COUNTY, LEXINGTON CITY',
            'Sheriff (Rockbridge County, Lexington City)',
            'Quinn Reed',
            1,
          ),
          row('EMPORIA CITY', 'EMPORIA CITY', 'Sheriff (Emporia City)', 'Skyler Lane', 1),
          row(
            'FALLS CHURCH CITY',
            'FALLS CHURCH CITY',
            'Sheriff (Falls Church City)',
            'Rowan Shaw',
            1,
          ),
          row('NORTON CITY', 'NORTON CITY', 'Sheriff (Norton City)', 'Parker Cole', 1),
        ]),
      ],
    });

    // Shared Rockbridge/Lexington 2025 election fills the remainder of the 2023-2027 county term.
    expect(findRows(out.rows, 'Rockbridge', 'Sheriff', 'county')[0]).toMatchObject({
      holder: { full: 'Quinn Reed' },
      termEnd: '2027-12-31',
    });
    expect(findRows(out.rows, 'Lexington', 'Sheriff', 'city')[0]).toMatchObject({
      holder: { full: 'Quinn Reed' },
      termEnd: '2027-12-31',
    });

    // Solo independent cities keep the 2025-2029 city cycle even if an earlier odd-year row existed.
    expect(findRows(out.rows, 'Emporia', 'Sheriff', 'city')[0]).toMatchObject({
      holder: { full: 'Skyler Lane' },
      termEnd: '2029-12-31',
    });
    expect(findRows(out.rows, 'Falls Church', 'Sheriff', 'city')[0]).toMatchObject({
      holder: { full: 'Rowan Shaw' },
      termEnd: '2029-12-31',
    });
    expect(findRows(out.rows, 'Norton', 'Sheriff', 'city')[0]).toMatchObject({
      holder: { full: 'Parker Cole' },
      termEnd: '2029-12-31',
    });
  });

  it('emits Town Public Schools names for West Point and Colonial Beach and separates Roanoke county and city soil directors', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: '2027-01-02',
      vacatedHolds: [],
      generalFiles: [
        makeFile('2023-Nov-Gen', '2023-11-07', [
          row(
            'ROANOKE COUNTY',
            'ROANOKE COUNTY',
            'Soil and Water Conservation Director Blue Ridge (Roanoke County)',
            'Alex One',
            2,
          ),
          row(
            'ROANOKE COUNTY',
            'ROANOKE COUNTY',
            'Soil and Water Conservation Director Blue Ridge (Roanoke County)',
            'Alex Two',
            2,
          ),
          row(
            'ROANOKE CITY',
            'ROANOKE CITY',
            'Soil and Water Conservation Director Blue Ridge (Roanoke City)',
            'Jamie One',
            2,
          ),
          row(
            'ROANOKE CITY',
            'ROANOKE CITY',
            'Soil and Water Conservation Director Blue Ridge (Roanoke City)',
            'Jamie Two',
            2,
          ),
        ]),
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row(
            'KING WILLIAM COUNTY',
            'TOWN OF WEST POINT',
            'Member School Board (Town of West Point)',
            'Sam Alpha',
            2,
          ),
          row(
            'KING WILLIAM COUNTY',
            'TOWN OF WEST POINT',
            'Member School Board (Town of West Point)',
            'Sam Beta',
            2,
          ),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'KING WILLIAM COUNTY',
            'TOWN OF WEST POINT',
            'Member School Board (Town of West Point)',
            'Sam Gamma',
            3,
          ),
          row(
            'KING WILLIAM COUNTY',
            'TOWN OF WEST POINT',
            'Member School Board (Town of West Point)',
            'Sam Delta',
            3,
          ),
          row(
            'KING WILLIAM COUNTY',
            'TOWN OF WEST POINT',
            'Member School Board (Town of West Point)',
            'Sam Epsilon',
            3,
          ),
          row(
            'WESTMORELAND COUNTY',
            'TOWN OF COLONIAL BEACH',
            'Member School Board (Town of Colonial Beach)',
            'Pat First',
            3,
          ),
          row(
            'WESTMORELAND COUNTY',
            'TOWN OF COLONIAL BEACH',
            'Member School Board (Town of Colonial Beach)',
            'Pat Second',
            3,
          ),
          row(
            'WESTMORELAND COUNTY',
            'TOWN OF COLONIAL BEACH',
            'Member School Board (Town of Colonial Beach)',
            'Pat Third',
            3,
          ),
        ]),
      ],
    });

    const westPoint = findRows(
      out.rows,
      'West Point Town Public Schools',
      'School Board',
      'school_district',
    );
    expect(westPoint).toHaveLength(5);

    const colonialBeach = findRows(
      out.rows,
      'Colonial Beach Town Public Schools',
      'School Board',
      'school_district',
    );
    expect(colonialBeach).toHaveLength(3);

    const blueRidge = findRows(
      out.rows,
      'Blue Ridge Soil and Water Conservation District',
      'Soil and Water Conservation District Directors',
      'special_district',
    );
    expect(blueRidge).toHaveLength(4);
    expect(blueRidge.map((r) => [r.seat, r.holder?.full]).sort()).toEqual([
      ['Roanoke City', 'Jamie One'],
      ['Roanoke City', 'Jamie Two'],
      ['Roanoke County', 'Alex One'],
      ['Roanoke County', 'Alex Two'],
    ]);
  });

  it('ends prior 2-year full-turnover classes cleanly with 2-year term ends for Port Royal (5), Fries (7), Waverly (5), and Fairfax City (6) while keeping staggered 4-year councils as two classes', () => {
    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2024NovemberGeneral', '2024-11-05', [
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'Old Port One',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'Old Port Two',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'Old Port Three',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'Old Port Four',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'Old Port Five',
            5,
          ),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'Old Fries One', 7),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'Old Fries Two', 7),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'Old Fries Three',
            7,
          ),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'Old Fries Four',
            7,
          ),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'Old Fries Five',
            7,
          ),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'Old Fries Six', 7),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'Old Fries Seven',
            7,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'Old Waverly One',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'Old Waverly Two',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'Old Waverly Three',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'Old Waverly Four',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'Old Waverly Five',
            5,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax One',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax Two',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax Three',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax Four',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax Five',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'Old Fairfax Six',
            6,
          ),
          // Chesapeake City Council: 8-seat staggered 4-year council (3 in 2024 + 5 in 2026)
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Alice Adams',
            3,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Ben Baker',
            3,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Clara Clark',
            3,
          ),
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'New Port One',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'New Port Two',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'New Port Three',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'New Port Four',
            5,
          ),
          row(
            'CAROLINE COUNTY',
            'PORT ROYAL',
            'Member Town Council (Town of Port Royal)',
            'New Port Five',
            5,
          ),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'New Fries One', 7),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'New Fries Two', 7),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'New Fries Three',
            7,
          ),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'New Fries Four',
            7,
          ),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'New Fries Five',
            7,
          ),
          row('GRAYSON COUNTY', 'FRIES', 'Member Town Council (Town of Fries)', 'New Fries Six', 7),
          row(
            'GRAYSON COUNTY',
            'FRIES',
            'Member Town Council (Town of Fries)',
            'New Fries Seven',
            7,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'New Waverly One',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'New Waverly Two',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'New Waverly Three',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'New Waverly Four',
            5,
          ),
          row(
            'SUSSEX COUNTY',
            'WAVERLY',
            'Member Town Council (Town of Waverly)',
            'New Waverly Five',
            5,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax One',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax Two',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax Three',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax Four',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax Five',
            6,
          ),
          row(
            'FAIRFAX CITY',
            'FAIRFAX CITY',
            'Member City Council (Fairfax City)',
            'New Fairfax Six',
            6,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'David Davis',
            5,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Elena Evans',
            5,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Frank Foster',
            5,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Grace Grant',
            5,
          ),
          row(
            'CHESAPEAKE CITY',
            'CHESAPEAKE CITY',
            'Member City Council (Chesapeake City)',
            'Henry Hayes',
            5,
          ),
        ]),
      ],
    });

    const portRoyal = findRows(out.rows, 'Port Royal', 'Town Council', 'town');
    expect(portRoyal).toHaveLength(5);
    expect(portRoyal.every((r) => r.termStart === '2027-01-01' && r.termEnd === '2028-12-31')).toBe(
      true,
    );

    const fries = findRows(out.rows, 'Fries', 'Town Council', 'town');
    expect(fries).toHaveLength(7);
    expect(fries.every((r) => r.termStart === '2027-01-01' && r.termEnd === '2028-12-31')).toBe(
      true,
    );

    const waverly = findRows(out.rows, 'Waverly', 'Town Council', 'town');
    expect(waverly).toHaveLength(5);
    expect(waverly.every((r) => r.termStart === '2027-01-01' && r.termEnd === '2028-12-31')).toBe(
      true,
    );

    const fairfaxCity = findRows(out.rows, 'Fairfax', 'City Council', 'city');
    expect(fairfaxCity).toHaveLength(6);
    expect(
      fairfaxCity.every((r) => r.termStart === '2027-01-01' && r.termEnd === '2028-12-31'),
    ).toBe(true);

    // Chesapeake retains both 4-year classes (3 from 2024 ending 2028 + 5 from 2026 ending 2030).
    const chesapeake = findRows(out.rows, 'Chesapeake', 'City Council', 'city');
    expect(chesapeake).toHaveLength(8);
    expect(chesapeake.filter((r) => r.termEnd === '2028-12-31')).toHaveLength(3);
    expect(chesapeake.filter((r) => r.termEnd === '2030-12-31')).toHaveLength(5);
  });

  it('namespaces CandidateId tokens by election, contest, district, and term class and holds within-scope incompatible names', () => {
    const key2024 = vaScopedWinnerCandidateKey({
      election: '2024NovemberGeneral',
      contest: 'Mayor (Town of Cedar)',
      district: 'CEDAR',
      termClass: 'regular',
      candidateId: '9001',
    });
    const key2026 = vaScopedWinnerCandidateKey({
      election: '2026-November-General',
      contest: 'Mayor (Town of Pine)',
      district: 'PINE',
      termClass: 'regular',
      candidateId: '9001',
    });
    expect(key2024).not.toBeNull();
    expect(key2026).not.toBeNull();
    expect(key2024).not.toBe(key2026);

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2024NovemberGeneral', '2024-11-05', [
          {
            ...row('SMYTH COUNTY', 'MARION', 'Mayor (Town of Marion)', 'Jordan River', 1),
            candidateId: '9001',
          },
        ]),
        makeFile('2026-November-General', '2026-11-03', [
          // Same raw CandidateId 9001 in a different election and town never merges people.
          {
            ...row(
              'ACCOMACK COUNTY',
              'CHINCOTEAGUE',
              'Mayor (Town of Chincoteague)',
              'Morgan Vale',
              1,
            ),
            candidateId: '9001',
          },
          // Two incompatible names on the SAME scoped (election, contest, district, termClass, CandidateId) are held.
          {
            ...row(
              'WYTHE COUNTY',
              'WYTHEVILLE',
              'Member Town Council (Town of Wytheville)',
              'Avery North',
              2,
            ),
            candidateId: '5555',
          },
          {
            ...row(
              'WYTHE COUNTY',
              'WYTHEVILLE',
              'Member Town Council (Town of Wytheville)',
              'Casey South',
              2,
            ),
            candidateId: '5555',
          },
          // Clean row in the same contest survives.
          {
            ...row(
              'WYTHE COUNTY',
              'WYTHEVILLE',
              'Member Town Council (Town of Wytheville)',
              'Devon East',
              2,
            ),
            candidateId: '5556',
          },
        ]),
      ],
    });

    expect(findRows(out.rows, 'Marion', 'Mayor', 'town').map((r) => r.holder?.full)).toEqual([
      'Jordan River',
    ]);
    expect(findRows(out.rows, 'Chincoteague', 'Mayor', 'town').map((r) => r.holder?.full)).toEqual([
      'Morgan Vale',
    ]);
    expect(
      findRows(out.rows, 'Wytheville', 'Town Council', 'town').map((r) => r.holder?.full),
    ).toEqual(['Devon East']);
    expect(out.unread.some((line) => line.includes('Held scoped CandidateId collision'))).toBe(
      true,
    );
  });

  it('applies charter-verified 2-year and 4-year mayor term durations for the seven audited Virginia towns', () => {
    expect(VA_TOWN_MAYOR_CHARTER_TERM_YEARS).toEqual({
      'town|saltville|mayor': 2,
      'town|onancock|mayor': 2,
      'town|appomattox|mayor': 2,
      'town|hillsville|mayor': 2,
      'town|pamplin city|mayor': 2,
      'town|purcellville|mayor': 2,
      'town|exmore|mayor': 4,
    });

    const out = buildVirginiaWinnersRoster({
      readOn: READ_ON,
      vacatedHolds: [],
      generalFiles: [
        makeFile('2026-November-General', '2026-11-03', [
          row('', 'SALTVILLE', 'Mayor (Town of Saltville)', 'Alex Reed', 1),
          row('ACCOMACK COUNTY', 'ONANCOCK', 'Mayor (Town of Onancock)', 'Blake Shaw', 1),
          row('APPOMATTOX COUNTY', 'APPOMATTOX', 'Mayor (Town of Appomattox)', 'Cameron Lane', 1),
          row('CARROLL COUNTY', 'HILLSVILLE', 'Mayor (Town of Hillsville)', 'Drew Quinn', 1),
          row('', 'PAMPLIN CITY', 'Mayor (Town of Pamplin City)', 'Ellis Ward', 1),
          row('LOUDOUN COUNTY', 'PURCELLVILLE', 'Mayor (Town of Purcellville)', 'Finley Brooks', 1),
          row('NORTHAMPTON COUNTY', 'EXMORE', 'Mayor (Town of Exmore)', 'Harper Cole', 1),
        ]),
      ],
    });

    for (const twoYearTown of [
      'Saltville',
      'Onancock',
      'Appomattox',
      'Hillsville',
      'Pamplin City',
      'Purcellville',
    ]) {
      const mayor = findRows(out.rows, twoYearTown, 'Mayor', 'town');
      expect(mayor, twoYearTown).toHaveLength(1);
      expect(mayor[0]?.termStart, twoYearTown).toBe('2027-01-01');
      expect(mayor[0]?.termEnd, twoYearTown).toBe('2028-12-31');
    }

    const exmore = findRows(out.rows, 'Exmore', 'Mayor', 'town');
    expect(exmore).toHaveLength(1);
    expect(exmore[0]?.termStart).toBe('2027-01-01');
    expect(exmore[0]?.termEnd).toBe('2030-12-31');
  });

  it('applies Virginia seat schedules to two-year mayors, Mt. Crawford alias, mayor rest-of-term, Courtland Districts A-C, Stanardsville 4-year council, and dissolved Glen Lyn', () => {
    const sched = (
      unitName: string,
      kind: 'town' | 'city',
      officeTitle: string,
      seat: string | null,
      termYears: number,
      electionYears: number[],
    ): DirectoryRow =>
      directoryRow({
        directory: 'va-elect-local-schedules',
        unit: { state: 'VA', name: unitName, kind, county: null },
        officeTitle,
        bodyName: officeTitle === 'Mayor' ? null : officeTitle,
        seat,
        termYears,
        electionYears,
        selection: 'elected',
        sourceUrl:
          'https://www.elections.virginia.gov/media/boardpapers/calendar/TC26_31_November.pdf',
        quote: `${unitName} ${officeTitle}`,
        readOn: READ_ON,
      });

    const scheduleRows: DirectoryRow[] = [
      sched('Purcellville', 'town', 'Mayor', null, 2, [2026, 2028, 2030]),
      sched('Herndon', 'town', 'Mayor', null, 2, [2026, 2028, 2030]),
      sched('Leesburg', 'town', 'Mayor', null, 2, [2026, 2028, 2030]),
      sched('Vienna', 'town', 'Mayor', null, 2, [2027, 2029, 2031]),
      sched('Mt. Crawford', 'town', 'Mayor', null, 2, [2026, 2028, 2030]),
      sched('Brodnax', 'town', 'Mayor', null, 4, [2027, 2031]),
      sched('Lexington', 'city', 'Mayor', null, 4, [2028]),
      sched('Courtland', 'town', 'Town Council', 'District A', 2, [2026, 2028, 2030]),
      sched('Courtland', 'town', 'Town Council', 'District B', 2, [2026, 2028, 2030]),
      sched('Courtland', 'town', 'Town Council', 'District C', 2, [2026, 2028, 2030]),
      sched('Stanardsville', 'town', 'Town Council', null, 4, [2026, 2030]),
      sched('Glasgow', 'town', 'Town Council', null, 2, [2026, 2028, 2030]),
      sched('Troutville', 'town', 'Town Council', null, 2, [2026, 2028, 2030]),
    ];

    const generalFiles = [
      makeFile('2024NovemberGeneral', '2024-11-05', [
        row('LEXINGTON CITY', 'LEXINGTON CITY', 'Mayor (Lexington City)', 'Jordan Prior'),
        row(
          'GREENE COUNTY',
          'STANARDSVILLE',
          'Member Town Council (Stanardsville)',
          'Riley Prior',
          1,
        ),
        row('GILES COUNTY', 'GLEN LYN', 'Mayor (Town of Glen Lyn)', 'Former Mayor', 1),
        row(
          'GILES COUNTY',
          'GLEN LYN',
          'Member Town Council (Town of Glen Lyn)',
          'Former Member One',
          5,
        ),
        row(
          'GILES COUNTY',
          'GLEN LYN',
          'Member Town Council (Town of Glen Lyn)',
          'Former Member Two',
          5,
        ),
      ]),
      makeFile('2025-November-General', '2025-11-04', [
        row('FAIRFAX COUNTY', 'VIENNA', 'Mayor (Town of Vienna)', 'Avery Vienna'),
        row('BRUNSWICK COUNTY', 'BRODNAX', 'Mayor (Town of Brodnax)', 'Casey Brodnax'),
      ]),
      makeFile('2026-November-General', '2026-11-03', [
        row(
          'LOUDOUN COUNTY',
          'PURCELLVILLE',
          'Mayor - Purcellville (Town of Purcellville)',
          'Morgan Purcell',
        ),
        row('FAIRFAX COUNTY', 'HERNDON', 'Mayor - Herndon (Town of Herndon)', 'Taylor Herndon'),
        row('LOUDOUN COUNTY', 'LEESBURG', 'Mayor - Leesburg (Town of Leesburg)', 'Devon Leesburg'),
        row(
          'ROCKINGHAM COUNTY',
          'MT CRAWFORD',
          'Mayor - Mt Crawford (Town of Mt Crawford)',
          'Quinn Crawford',
        ),
        row('LEXINGTON CITY', 'LEXINGTON CITY', 'Mayor (Lexington City)', 'Sam Lexington'),
        row(
          'SOUTHAMPTON COUNTY',
          'COURTLAND WARD 0650A',
          'Member Town Council - Courtland (Courtland Ward A)',
          'Alex WardA',
          2,
        ),
        row(
          'SOUTHAMPTON COUNTY',
          'COURTLAND WARD 0650B',
          'Member Town Council - Courtland (Courtland Ward B)',
          'Blake WardB',
          2,
        ),
        row(
          'SOUTHAMPTON COUNTY',
          'COURTLAND WARD 0650C',
          'Member Town Council - Courtland (Courtland Ward C)',
          'Drew WardC',
          2,
        ),
        row(
          'GREENE COUNTY',
          'STANARDSVILLE',
          'Member Town Council (Town of Stanardsville)',
          'Ellis StanOne',
          4,
        ),
        row(
          'GREENE COUNTY',
          'STANARDSVILLE',
          'Member Town Council (Town of Stanardsville)',
          'Finley StanTwo',
          4,
        ),
        row(
          'GREENE COUNTY',
          'STANARDSVILLE',
          'Member Town Council (Town of Stanardsville)',
          'Harper StanThree',
          4,
        ),
        row(
          'GREENE COUNTY',
          'STANARDSVILLE',
          'Member Town Council (Town of Stanardsville)',
          'Rowan StanFour',
          4,
        ),
        row(
          'ROCKBRIDGE COUNTY',
          'GLASGOW',
          'Member Town Council (Town of Glasgow)',
          'Jamie Glasgow',
          3,
        ),
        row(
          'BOTETOURT COUNTY',
          'TROUTVILLE',
          'Member Town Council (Town of Troutville)',
          'Kendall Trout',
          3,
        ),
      ]),
    ];

    const roster = buildVirginiaWinnersRoster({
      readOn: '2026-12-29',
      vacatedHolds: [],
      scheduleRows,
      generalFiles,
    });

    expect(findRows(roster.rows, 'Purcellville', 'Mayor', 'town')[0]?.termEnd).toBe('2028-12-31');
    expect(findRows(roster.rows, 'Herndon', 'Mayor', 'town')[0]?.termEnd).toBe('2028-12-31');
    expect(findRows(roster.rows, 'Leesburg', 'Mayor', 'town')[0]?.termEnd).toBe('2028-12-31');
    expect(findRows(roster.rows, 'Vienna', 'Mayor', 'town')[0]?.termEnd).toBe('2027-12-31');
    expect(findRows(roster.rows, 'Mount Crawford', 'Mayor', 'town')[0]?.termEnd).toBe('2028-12-31');
    expect(findRows(roster.rows, 'Brodnax', 'Mayor', 'town')[0]?.termEnd).toBe('2027-12-31');
    expect(findRows(roster.rows, 'Lexington', 'Mayor', 'city')[0]?.termEnd).toBe('2028-12-31');

    const courtland = findRows(roster.rows, 'Courtland', 'Town Council', 'town');
    expect(courtland).toHaveLength(3);
    expect(courtland.every((r) => r.termEnd === '2028-12-31')).toBe(true);

    const stanardsville = findRows(roster.rows, 'Stanardsville', 'Town Council', 'town');
    expect(stanardsville).toHaveLength(4);
    expect(stanardsville.every((r) => r.termEnd === '2030-12-31')).toBe(true);

    expect(findRows(roster.rows, 'Glasgow', 'Town Council', 'town')[0]?.termEnd).toBe('2028-12-31');
    expect(findRows(roster.rows, 'Troutville', 'Town Council', 'town')[0]?.termEnd).toBe(
      '2028-12-31',
    );

    // Dissolved Glen Lyn emits neither mayor nor town council holders.
    expect(findRows(roster.rows, 'Glen Lyn', 'Mayor', 'town')).toEqual([]);
    expect(findRows(roster.rows, 'Glen Lyn', 'Town Council', 'town')).toEqual([]);
  });
});
