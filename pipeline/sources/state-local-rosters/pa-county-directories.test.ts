import { describe, expect, it } from 'vitest';
import type { PdfLine } from './batch23-shared.ts';
import {
  extractIndianaThreeColumnLines,
  parsePaCentreAuditorsLines,
  parsePaDauphinDirectoryLines,
  parsePaDottedAuditorsLines,
  parsePaHuntingdonDirectoryLines,
  parsePaIndianaTaxCollectorLines,
  parsePaLycomingDirectoryLines,
  parsePaSomersetDirectoryLines,
  parseSomersetTermSpec,
  type PaCountyParseContext,
} from './pa-county-directories.ts';

function makeCtx(
  directory: string,
  county: string,
  sourceUrl: string,
  asOf: string | null,
): PaCountyParseContext {
  return { directory, county, sourceUrl, readOn: '2026-12-29', asOf };
}

describe('pa-county-directories', () => {
  it('parses Dauphin County table, excludes hired CPA firms under Auditors, emits vacant seats, and strips contacts', () => {
    const lines = [
      'Royalton Borough\tMayor\tAlex Sample\tR\t2029\t2029',
      'Royalton Borough\tAuditor\tMaher Duessel CPA LLP\t\t2029\t2029',
      'Royalton Borough\tAuditor\tVacant\t\t2027\t2027',
      'Derry Township\tBoard of Supervisors\tMorgan Example\tD\t2031\t2031',
      'Derry Township\tAuditor\tCasey Fiction\tR\t2029\t2029',
      'Derry Township\tAuditor\tBoyer & Ritter LLC\t\t2027\t2027',
      'Derry Township\tAuditor\tDeclined\t\t2027\t2027',
    ];
    const rows = parsePaDauphinDirectoryLines(
      lines,
      makeCtx(
        'pa-dauphin-local-directory',
        'Dauphin',
        'https://www.dauphincounty.gov/government/support-services/registration-elections/municipal-officials',
        '2026-02-17',
      ),
    );
    expect(
      rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.termEnd,
        r.electionYears,
        r.asOf,
      ]),
    ).toEqual([
      ['Royalton', 'Mayor', 'Alex Sample', false, '2029', [2029], '2026-02-17'],
      ['Royalton', 'Auditor', null, true, '2027', [2027], '2026-02-17'],
      ['Derry', 'Board of Supervisors', 'Morgan Example', false, '2031', [2031], '2026-02-17'],
      ['Derry', 'Auditor', 'Casey Fiction', false, '2029', [2029], '2026-02-17'],
      ['Derry', 'Auditor', null, true, '2027', [2027], '2026-02-17'],
    ]);
  });

  it('splits single-space Dauphin County PDF lines on office-word boundaries and excludes County Treasurer placeholders', () => {
    const lines = [
      'Dauphin County Municipal Officials',
      'Royalton Borough',
      'Mayor Alex Sample R 2029 2029',
      'Council Member Morgan Example D 2029 2027',
      'Council Ward 2 Jordan Fixture R 2029',
      'Council Vacant 2027 2027',
      'Tax Collector County Treasurer 2029',
      'Secretary Pat Staff 2029',
      'Derry Township Supervisor Taylor Example R 2031 2031',
      'Derry Township Auditor Casey Fiction D 2029 2029',
      'Derry Township Auditor Maher Duessel CPA LLP 2029',
      'Derry Township Tax Collector Dauphin County Treasurer 2029',
      'Swatara Township Commissioner Ward 3 Riley Sample R 2029',
      'Halifax Borough Tax Collector Treasurer 2029',
      'Halifax Borough Tax Collector Avery Mock R 2029',
    ];
    const rows = parsePaDauphinDirectoryLines(
      lines,
      makeCtx(
        'pa-dauphin-local-directory',
        'Dauphin',
        'https://www.dauphincounty.gov/government/support-services/registration-elections/municipal-officials',
        '2026-02-17',
      ),
    );
    expect(
      rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.party,
        r.termEnd,
        r.electionYears,
      ]),
    ).toEqual([
      ['Royalton', 'Mayor', null, 'Alex Sample', false, 'Republican', '2029', [2029]],
      ['Royalton', 'Council', null, 'Morgan Example', false, 'Democratic', '2029', [2027]],
      ['Royalton', 'Council', 'Ward 2', 'Jordan Fixture', false, 'Republican', '2029', []],
      ['Royalton', 'Council', null, null, true, null, '2027', [2027]],
      [
        'Derry',
        'Board of Supervisors',
        null,
        'Taylor Example',
        false,
        'Republican',
        '2031',
        [2031],
      ],
      ['Derry', 'Auditor', null, 'Casey Fiction', false, 'Democratic', '2029', [2029]],
      [
        'Swatara',
        'Board of Commissioners',
        'Ward 3',
        'Riley Sample',
        false,
        'Republican',
        '2029',
        [],
      ],
      ['Halifax', 'Tax Collector', null, 'Avery Mock', false, 'Republican', '2029', []],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Treasurer|Maher Duessel|Pat Staff/i);
  });

  it('parses Dauphin County live PDF On-Ballot rows, City of Harrisburg elected officers, slash-ward seats, cross-filed and No Aff parties, and footnote asterisks', () => {
    const lines = [
      'Municipality Position First Name MI Last Name Term Ends Party Next on Ballot',
      'Berrysburg Boro.',
      'Berrysburg Boro. Mayor Alex J Sample 2030 D On 2029 Ballot for 4-year term',
      'Berrysburg Boro. Council Morgan Example 2028 R On 2027 Ballot for 4-year term',
      'Berrysburg Boro. Sec./Treas. Pat Appointed',
      'Berrysburg Boro. Tax Collector Dauphin County Treasurer 2030 On 2027 Ballot for 2-year term',
      'City of Harrisburg',
      'City of Harrisburg Mayor Jordan R.D. Fixture 2030 D On 2029 Ballot for 4-year term',
      'City of Harrisburg Controller Casey Synthetic 2030 D On 2029 Ballot for 4-year term',
      'City of Harrisburg Treasurer Riley Placeholder 2028 D On 2027 Ballot for 4-year term',
      'City of Harrisburg City Clerk Quinn Staff',
      'Conewago Twp.',
      'Conewago Twp. Supervisor Taylor Demo 2032 R On 2031 Ballot for 6-year term',
      'Conewago Twp. Treasurer Avery Appointed',
      'Conewago Twp. Tax Collector VACANT 2030 On 2027 Ballot for 2-year term',
      'Derry Twp. Auditor Drew Crossfile 2032 D / R On 2031 Ballot for 6-year term',
      'Derry Twp. Auditor Jamie Liberty 2028 LIB On 2027 Ballot for 6-year term',
      'Elizabethville Boro. Mayor Peyton Unaffiliated 2030 No Aff On 2029 Ballot for 4-year term',
      'Lykens Boro. Council/Ward 1 Rowan Wardone 2028 R On 2027 Ballot for 4-year term',
      'Susquehanna Twp. Commissioner/Ward 4 Skyler Comm 2030 D / R On 2029 Ballot for 4-year term',
      'Wiconisco Twp. Auditor Harper Footnote* 2030 R On 2029 Ballot for 6-year term',
      'Updated 2/17/2026',
    ];
    const rows = parsePaDauphinDirectoryLines(
      lines,
      makeCtx(
        'pa-dauphin-local-directory',
        'Dauphin',
        'https://www.dauphincounty.gov/docs/default-source/registration-elections/municipalofficialspublic.pdf',
        '2026-02-17',
      ),
    );
    expect(
      rows.map((r) => [
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.seat,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.party,
        r.termEnd,
        r.electionYears,
      ]),
    ).toEqual([
      [
        'Berrysburg',
        'borough',
        'Mayor',
        null,
        'Alex J Sample',
        false,
        'Democratic',
        '2030',
        [2029],
      ],
      [
        'Berrysburg',
        'borough',
        'Council',
        null,
        'Morgan Example',
        false,
        'Republican',
        '2028',
        [2027],
      ],
      [
        'Harrisburg',
        'city',
        'Mayor',
        null,
        'Jordan R.D. Fixture',
        false,
        'Democratic',
        '2030',
        [2029],
      ],
      [
        'Harrisburg',
        'city',
        'Controller',
        null,
        'Casey Synthetic',
        false,
        'Democratic',
        '2030',
        [2029],
      ],
      [
        'Harrisburg',
        'city',
        'Treasurer',
        null,
        'Riley Placeholder',
        false,
        'Democratic',
        '2028',
        [2027],
      ],
      [
        'Conewago',
        'township',
        'Board of Supervisors',
        null,
        'Taylor Demo',
        false,
        'Republican',
        '2032',
        [2031],
      ],
      ['Conewago', 'township', 'Tax Collector', null, null, true, null, '2030', [2027]],
      ['Derry', 'township', 'Auditor', null, 'Drew Crossfile', false, 'D/R', '2032', [2031]],
      ['Derry', 'township', 'Auditor', null, 'Jamie Liberty', false, 'Libertarian', '2028', [2027]],
      [
        'Elizabethville',
        'borough',
        'Mayor',
        null,
        'Peyton Unaffiliated',
        false,
        null,
        '2030',
        [2029],
      ],
      [
        'Lykens',
        'borough',
        'Council',
        'Ward 1',
        'Rowan Wardone',
        false,
        'Republican',
        '2028',
        [2027],
      ],
      [
        'Susquehanna',
        'township',
        'Board of Commissioners',
        'Ward 4',
        'Skyler Comm',
        false,
        'D/R',
        '2030',
        [2029],
      ],
      [
        'Wiconisco',
        'township',
        'Auditor',
        null,
        'Harper Footnote',
        false,
        'Republican',
        '2030',
        [2029],
      ],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(
      /Pat Appointed|Quinn Staff|Avery Appointed|County Treasurer/i,
    );
  });

  it('parses Somerset County compound years (2029-2027 -> end 2029, voted 2027), nameless vacancies, and election board officers', () => {
    expect(parseSomersetTermSpec('2029-2027')).toEqual({
      termEnd: '2029-12-31',
      electionYears: [2027],
    });
    expect(parseSomersetTermSpec('2027')).toEqual({
      termEnd: '2027-12-31',
      electionYears: [],
    });

    const lines = [
      'Addison Township',
      'Supervisors',
      'S - Jordan Sample 123 Main St, Addison, PA 15411 2029-2027 R',
      'A - 2027',
      'YEAR TO BE',
      'DEPUTY CONSTABLES',
      'Ignored Deputy 2029 R',
      'Council',
      'A - 2027',
      'Auditors',
      'A - 2027',
      'A - Taylor Example, PO Box 42, Berlin, PA 15530 2031-2029 D',
      'Morgan Fiction 456 Laurel Rd, Somerset, PA 15501 2029-2027 R',
      'Casey Route 1234 State Route 281, Stoystown, 15563 2029-2027 R',
      'Drew Comma, Berlin, 2027 D',
      'Judge of Election',
      'JE - Riley Fiction 2029 R',
      'MI - Avery Mock 2029 D',
      'VOTING LOCATION',
      'Addison Vol Fire Hall, 123 Main St, Addison, PA 15411',
      'Berlin Borough',
      'BOROUGH COUNCIL ADDRESS DEC. 31 PARTY',
      'Quinn Example 10 Main St, Berlin, PA 15530 2029 R',
      'A - Robin Sample 22 Pine St, Berlin, PA 15530 2029-2027 D',
      'Pres - Quinn Example',
      'MAYOR',
      'Sam Fixture 45 Oak St, Berlin, PA 15530 2029 NP',
      'CONSTABLE',
      'Resigned Officer (res 7/23) 99 Elm St, Berlin, PA 15530 2027 R',
      'Brothersvalley Township',
      'TOWNSHIP SUPERVISOR ADDRESS DEC. 31 PARTY',
      'Jamie Supervisor 77 Hill Rd, Berlin, PA 15530 2031 R',
    ];
    const rows = parsePaSomersetDirectoryLines(
      lines,
      makeCtx(
        'pa-somerset-local-directory',
        'Somerset',
        'https://www.co.somerset.pa.us/files/voter_files/PagesInterest/2025Directory.pdf',
        '2026-05-28',
      ),
    );
    expect(
      rows.map((r) => [
        r.officeTitle,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.termEnd,
        r.electionYears,
        r.party,
      ]),
    ).toEqual([
      ['Board of Supervisors', 'Jordan Sample', false, '2029-12-31', [2027], 'Republican'],
      ['Auditor', null, true, '2027-12-31', [], null],
      ['Auditor', 'Taylor Example', false, '2031-12-31', [2029], 'Democratic'],
      ['Auditor', 'Morgan Fiction', false, '2029-12-31', [2027], 'Republican'],
      ['Auditor', 'Casey Route', false, '2029-12-31', [2027], 'Republican'],
      ['Auditor', 'Drew Comma', false, '2027-12-31', [], 'Democratic'],
      ['Judge of Election', 'Riley Fiction', false, '2029-12-31', [], 'Republican'],
      ['Inspector of Election', 'Avery Mock', false, '2029-12-31', [], 'Democratic'],
      ['Council', 'Quinn Example', false, '2029-12-31', [], 'Republican'],
      ['Council', 'Robin Sample', false, '2029-12-31', [2027], 'Democratic'],
      ['Mayor', 'Sam Fixture', false, '2029-12-31', [], null],
      ['Board of Supervisors', 'Jamie Supervisor', false, '2031-12-31', [], 'Republican'],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(
      /123 Main|PO Box|456 Laurel|555-0100|15411|15530|15501|YEAR TO BE|DEPUTY|Resigned Officer|Fire Hall/i,
    );
  });

  it('parses Huntingdon County combined municipality-office headings, role-prefixed email/city lines, and stops at Authority headings while stripping contacts', () => {
    const lines = [
      'Alexandria Borough Council',
      'President Drew Example drew@example.org 814-555-0123',
      '100 Oak Ave, Alexandria, PA 16611',
      '814-555-0123',
      'Member Quinn Fiction ALEXANDRIA, PA 16611 814-555-0199',
      'Mayor: Robin Sample',
      '123 Main St',
      'Alexandria, PA 16611',
      'Alexandria Water Authority',
      'Sam Authority',
      'Pat Boardmember',
      'Alexandria Borough Auditors',
      'Casey Fixture ALEXANDRIA, PA 16611',
      'Barree Township Board of Supervisors',
      'Chairman Jamie Supervisor jamie@example.org 814-555-0144',
      'Vice Chairman Morgan Example MILL CREEK, PA 17060 814-555-0155',
    ];
    const rows = parsePaHuntingdonDirectoryLines(
      lines,
      makeCtx(
        'pa-huntingdon-local-directory',
        'Huntingdon',
        'https://www.huntingdoncountypa.gov/getmedia/2476df22-fefc-450a-856d-6a9e39e06767/2026-Municipal-Officials_Contacts-9-18-2026.pdf',
        '2026-09-18',
      ),
    );
    expect(rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Alexandria', 'Council', 'Drew Example'],
      ['Alexandria', 'Council', 'Quinn Fiction'],
      ['Alexandria', 'Mayor', 'Robin Sample'],
      ['Alexandria', 'Auditor', 'Casey Fixture'],
      ['Barree', 'Board of Supervisors', 'Jamie Supervisor'],
      ['Barree', 'Board of Supervisors', 'Morgan Example'],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(
      /123 Main|100 Oak|555-0123|555-0199|example\.org|Authority|16611|17060/i,
    );
  });

  it('parses Lycoming County name-first order (name -> term -> office including Council (2nd Ward)), excludes Williamsport and County Treasurer, and emits vacant seats', () => {
    const lines = [
      'Lycoming County Voter Services',
      'April 22, 2026',
      'Williamsport City',
      'Ignored Citymember',
      '2029',
      'Council',
      'Montoursville Borough',
      'Alex Sample',
      '123 Main St',
      'Montoursville, PA 17754',
      '(570) 555-0101',
      '2029',
      'Mayor',
      'Morgan Example',
      '456 Oak Ave',
      'Montoursville, PA 17754',
      '2029',
      'Council (2nd Ward)',
      'Jordan Fixture',
      '789 Elm Rd',
      '2031',
      'Council (1st Ward)',
      'Casey Staff',
      '2029',
      'Secretary',
      'Riley Sample',
      '321 Pine St, Montoursville, PA 17754',
      '2029',
      'Tax Collector',
      'Armstrong Township',
      'Robin Fixture',
      '2029',
      'Supervisor',
      'Taylor Example',
      '2031',
      'Supervisor',
      'Vacant',
      '2027',
      'Auditor',
      'Vacant',
      '2029',
      'Auditor',
      'Lycoming County Treasurer',
      '2029',
      'Tax Collector',
      'Avery Mock 2029 Auditor',
    ];
    const rows = parsePaLycomingDirectoryLines(
      lines,
      makeCtx(
        'pa-lycoming-local-directory',
        'Lycoming',
        'https://lycomingcountypa.gov/Documents/Government/Departments/Voter%20Services/BoroughTownshipOfficials.pdf',
        '2026-04-22',
      ),
    );
    expect(
      rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.seat,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.termEnd,
        r.asOf,
      ]),
    ).toEqual([
      ['Montoursville', 'Mayor', null, 'Alex Sample', false, '2029', '2026-04-22'],
      ['Montoursville', 'Council', 'Ward 2', 'Morgan Example', false, '2029', '2026-04-22'],
      ['Montoursville', 'Council', 'Ward 1', 'Jordan Fixture', false, '2031', '2026-04-22'],
      ['Montoursville', 'Tax Collector', null, 'Riley Sample', false, '2029', '2026-04-22'],
      ['Armstrong', 'Board of Supervisors', null, 'Robin Fixture', false, '2029', '2026-04-22'],
      ['Armstrong', 'Board of Supervisors', null, 'Taylor Example', false, '2031', '2026-04-22'],
      ['Armstrong', 'Auditor', null, null, true, '2027', '2026-04-22'],
      ['Armstrong', 'Auditor', null, null, true, '2029', '2026-04-22'],
      ['Armstrong', 'Auditor', null, 'Avery Mock', false, '2029', '2026-04-22'],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Williamsport|Treasurer|Casey Staff|123 Main|17754/i);
  });

  it('parses Indiana County three-column Tax Collectors PDF and skips County Treasurer rows', () => {
    const item = (x: number, y: number, str: string) => ({ x, y, width: str.length * 5, str });
    const page: PdfLine[] = [
      [
        item(20, 700, 'Armstrong Township'),
        item(220, 700, 'Blairsville Borough'),
        item(410, 700, 'Cherry Tree Borough'),
      ],
      [
        item(20, 685, 'Alex Sample'),
        item(220, 685, 'Morgan Example'),
        item(410, 685, 'Indiana County Treasurer'),
      ],
      [
        item(20, 670, '123 Main St'),
        item(220, 670, '(724) 555-0199'),
        item(410, 670, '456 Courthouse Sq'),
      ],
    ];
    const colLines = extractIndianaThreeColumnLines([page]);
    const rows = parsePaIndianaTaxCollectorLines(
      colLines,
      makeCtx(
        'pa-indiana-tax-collectors',
        'Indiana',
        'https://www.indianacountypa.gov/wp-content/uploads/2026-Tax-Collectors-October.pdf',
        '2026-10',
      ),
    );
    expect(
      rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full, r.termEnd]),
    ).toEqual([
      ['Armstrong', 'township', 'Tax Collector', 'Alex Sample', '2029'],
      ['Blairsville', 'borough', 'Tax Collector', 'Morgan Example', '2029'],
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/123 Main|555-0199|Treasurer/i);
  });

  it('parses Centre, Lebanon, and Beaver township auditor blocks, skipping borough/CPA firms and emitting Beaver vacancies', () => {
    const centreRows = parsePaCentreAuditorsLines(
      [
        'Bellefonte Borough',
        'Auditors: Maher Duessel CPA',
        'Benner Township',
        'Auditors: Jane Sample, John Example, Pat Fiction',
        'Secretary: Ignored Clerk',
      ],
      makeCtx(
        'pa-centre-local-directory',
        'Centre',
        'https://www.centrecountypa.gov/DocumentCenter/View/23879/2026-Municipal-Directory-PDF?bidId=',
        '2026',
      ),
    );
    expect(centreRows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
      ['Benner', 'Jane Sample'],
      ['Benner', 'John Example'],
      ['Benner', 'Pat Fiction'],
    ]);

    const lebanonRows = parsePaDottedAuditorsLines(
      [
        'Bethel Township',
        'Auditors',
        'Alex Sample ....................... 717-555-0101',
        'Morgan Example .................... 2029',
        'Brown Schultz Sheridan & Fritz CPA ........',
        'Tax Collector',
        'Ignored Collector',
      ],
      makeCtx(
        'pa-lebanon-local-directory',
        'Lebanon',
        'https://www.lebanoncountypa.gov/getmedia/ee7fdabf-5cf1-493f-934f-58c7636af4cb/2026-Public-Officials-Directory-updated-7-20-26.pdf',
        '2026-07-20',
      ),
      { emitVacancies: false },
    );
    expect(lebanonRows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Bethel', 'Alex Sample', null],
      ['Bethel', 'Morgan Example', '2029'],
    ]);

    const beaverRows = parsePaDottedAuditorsLines(
      [
        'Brighton Township',
        'Elected Auditors',
        'Casey Fiction ..................... 2029',
        'Maher Duessel CPA ................. 2027',
        'Vacant ............................ 2027',
        'Vacant ............................ 2031',
      ],
      makeCtx(
        'pa-beaver-local-directory',
        'Beaver',
        'https://www.beavercountypa.gov/getmedia/504f87a9-f407-434e-88ce-0b120a23cca9/2026-Final-Beaver-County-Government-Directory-(Latest-Rev-3-31-26).pdf',
        '2026-03-31',
      ),
      { emitVacancies: true },
    );
    expect(
      beaverRows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full ?? null,
        r.vacant ?? false,
        r.termEnd,
        r.asOf,
      ]),
    ).toEqual([
      ['Brighton', 'Auditor', 'Casey Fiction', false, '2029', '2026-03-31'],
      ['Brighton', 'Auditor', null, true, '2027', '2026-03-31'],
      ['Brighton', 'Auditor', null, true, '2031', '2026-03-31'],
    ]);
  });
});
