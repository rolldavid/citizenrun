import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { putRawSnapshot } from '../../filings/raw-snapshot.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { writeXlsx } from '../../lib/xlsx.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { LA_RESULTS_HEADER, laResults, laWorkbookUrl } from '../state-results/la.ts';
import { ExportSidecarSchema, exportKey, storedFileName } from '../state-results/store.ts';
import {
  LA_LOCAL_OFFICIALS,
  LA_OFFICE_ENDPOINTS,
  canonicalLaParish,
  laCertifiedResultsToOfficialRows,
  mergeLaAutumnWinners,
  parseLaCandidateWinnersCsv,
  parseLaExpDate,
  parseLaMunicipalityDesc,
  parseLaOfficeCsv,
  readLaLocalOfficials,
} from './la-officials.ts';
import type { ContestTally } from '../state-results/types.ts';

const CSV_HEADER =
  'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,City,State,Zip,Phone,Party,Race,Gender,ExpDate,Parish';

function endpointById(officeId: string) {
  const found = LA_OFFICE_ENDPOINTS.find((e) => e.officeId === officeId);
  if (!found) throw new Error(`Missing LA endpoint ${officeId}`);
  return found;
}

describe('la-officials', () => {
  it('normalizes parish names and expiration dates', () => {
    expect(canonicalLaParish('EAST BATON ROUGE ')).toBe('East Baton Rouge');
    expect(canonicalLaParish('DESOTO')).toBe('De Soto');
    expect(canonicalLaParish('LA SALLE')).toBe('LaSalle');
    expect(canonicalLaParish('ST. JOHN THE BAPTIST')).toBe('St. John the Baptist');
    expect(canonicalLaParish('Not A Parish')).toBeNull();

    expect(parseLaExpDate('12/31/2026')).toBe('2026-12-31');
    expect(parseLaExpDate('1/9/2028')).toBe('2028-01-09');
    expect(parseLaExpDate('')).toBeNull();
    expect(parseLaExpDate('13/40/2026')).toBeNull();
  });

  it('parses municipality kinds, names, and seat prefixes', () => {
    expect(parseLaMunicipalityDesc('City of Crowley')).toEqual({
      kind: 'city',
      name: 'Crowley',
      seat: null,
    });
    expect(parseLaMunicipalityDesc('Ward 1, Division A, City of Crowley')).toEqual({
      kind: 'city',
      name: 'Crowley',
      seat: 'Ward 1, Division A',
    });
    expect(parseLaMunicipalityDesc('Dist. 3, Town of Kinder')).toEqual({
      kind: 'town',
      name: 'Kinder',
      seat: 'District 3',
    });
    expect(parseLaMunicipalityDesc('Village of Morse')).toEqual({
      kind: 'village',
      name: 'Morse',
      seat: null,
    });
    expect(parseLaMunicipalityDesc('Town ofB Sunset')).toBeNull();
  });

  it('parses parish executives, skipping plain Mayor rows and dropping all PII', () => {
    const csv = [
      CSV_HEADER,
      'Parish President,,Jordan,Boudreaux,,123 Oak St,Gonzales,LA,70737,225-555-0101,Republican,White,Male,01/03/2028,ASCENSION ',
      'Mayor-President,"Metro Council, City of Baton Rouge",Avery,Thibodeaux,Jr.,456 Pine Rd,Baton Rouge,LA,70801,225-555-0102,Republican,White,Male,12/31/2028,EAST BATON ROUGE ',
      'Mayor,City of New Orleans,Morgan,Hebert,,789 Canal St,New Orleans,LA,70112,504-555-0103,Democrat,Black,Female,01/13/2030,ORLEANS ',
    ].join('\n');

    const parsed = parseLaOfficeCsv(endpointById('243_0'), csv, '2026-12-22');
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.droppedContact).toBe(0);

    const ascension = parsed?.rows.find((r) => r.unit.name === 'Ascension Parish');
    expect(ascension).toMatchObject({
      directory: LA_LOCAL_OFFICIALS.key,
      unit: { state: 'LA', name: 'Ascension Parish', kind: 'county', county: null },
      officeTitle: 'Parish President',
      holder: { full: 'Jordan Boudreaux', first: 'Jordan', last: 'Boudreaux' },
      party: 'Republican',
      termEnd: '2028-01-03',
    });
    expect(ascension?.quote).not.toContain('123 Oak St');
    expect(ascension?.quote).not.toContain('225-555-0101');
    expect(ascension?.quote).not.toContain('White');

    const ebr = parsed?.rows.find((r) => r.unit.name === 'Baton Rouge');
    expect(ebr).toMatchObject({
      unit: { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
      officeTitle: 'Mayor-President',
      holder: { full: 'Avery Thibodeaux Jr.', first: 'Avery', last: 'Thibodeaux', suffix: 'jr' },
      termEnd: '2028-12-31',
    });
  });

  it('maps Baton Rouge Metro Council districts, Police Jurors, and keeps sitting incumbents over incoming winners', () => {
    const bodyCsv = [
      CSV_HEADER,
      'Council Member,Metro District  4,Taylor,Landry,,100 Main St,Baton Rouge,LA,70801,225-555-0110,Democrat,Black,Female,12/31/2028,EAST BATON ROUGE ',
      "Police Juror,District  2,Casey 'Bud',Guidry,,200 River Rd,Crowley,LA,70526,337-555-0111,Republican,White,Male,01/09/2028,ACADIA ",
      "Police Juror,District  3,'Pat',Daigle,,201 River Rd,Crowley,LA,70526,337-555-0114,Republican,White,Male,01/09/2028,ACADIA ",
      'Police Juror,District  4,Riley,Broussard,,300 Lake Rd,Cameron,LA,70631,337-555-0112,No Party,White,Male,01/09/2028,CAMERON ',
      'Police Juror,District  4,Quinn,Fontenot,,301 Lake Rd,Cameron,LA,70631,337-555-0113,No Party,White,Female,01/09/2028,CAMERON ',
    ].join('\n');

    const parsedBody = parseLaOfficeCsv(endpointById('245_0'), bodyCsv, '2026-12-22');
    // Preserves distinct co-sitting members sharing a label (e.g., Cameron Parish District 4).
    expect(parsedBody?.rows).toHaveLength(5);
    expect(parsedBody?.rows[0]).toMatchObject({
      unit: { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
      officeTitle: 'Metropolitan Council Member',
      bodyName: 'Metropolitan Council',
      seat: 'District 4',
    });
    expect(parsedBody?.rows[1]).toMatchObject({
      unit: { state: 'LA', name: 'Acadia Parish', kind: 'county', county: null },
      officeTitle: 'Police Juror',
      bodyName: 'Police Jury',
      seat: 'District 2',
      holder: { full: "Casey 'Bud' Guidry", first: 'Casey', last: 'Guidry', nickname: 'Bud' },
    });

    const schoolCsv = [
      CSV_HEADER,
      'Member of School Board,District 4,Skyler,Trahan,,10 School Ln,Mansfield,LA,71052,318-555-0120,Democrat,Black,Female,12/31/2026,DESOTO ',
      'Member of School Board,District 4,Drew,Comeaux,,11 School Ln,Mansfield,LA,71052,318-555-0121,Republican,White,Male,12/31/2030,DESOTO ',
      'Mbr. of School Bd.,"Dist. 2, Zachary Comm.",Jamie,Arceneaux,,12 Main St,Zachary,LA,70791,225-555-0122,Republican,White,Male,12/31/2026,EAST BATON ROUGE ',
      'Member of School Board,District 3,Vacant,Seat,,13 Main St,Crowley,LA,70526,337-555-0123,No Party,White,Male,12/31/2026,ACADIA ',
    ].join('\n');

    const parsedSchool = parseLaOfficeCsv(endpointById('255_0'), schoolCsv, '2026-12-22');
    expect(parsedSchool?.rows).toHaveLength(2);
    // Keeps earliest non-expired sitting incumbent (2026-12-31), dropping incoming winner (2030-12-31).
    const desoto = parsedSchool?.rows.find((r) => r.unit.name === 'De Soto Parish School Board');
    expect(desoto?.holder?.full).toBe('Skyler Trahan');
    expect(desoto?.termEnd).toBe('2026-12-31');

    const zachary = parsedSchool?.rows.find(
      (r) => r.unit.name === 'Zachary Community School District',
    );
    expect(zachary).toMatchObject({
      unit: {
        state: 'LA',
        name: 'Zachary Community School District',
        kind: 'school_district',
        county: 'East Baton Rouge',
      },
      officeTitle: 'School Board Member',
      bodyName: 'School Board',
      seat: 'District 2',
    });
  });

  it('parses municipal council members, police chiefs, and district attorneys while skipping expired terms', () => {
    const muniCsv = [
      CSV_HEADER,
      'Alderman,"Ward 2, Town of Church Point",Parker,Cormier,,10 Main St,Church Point,LA,70525,337-555-0130,Republican,White,Male,12/31/2026,ACADIA ',
      'Council Member,City of Eunice,Hayden,LeBlanc,,11 Main St,Eunice,LA,70535,337-555-0131,Democrat,Black,Female,06/30/2024,ACADIA & ST. LANDRY ',
    ].join('\n');
    const parsedMuni = parseLaOfficeCsv(endpointById('310_0'), muniCsv, '2026-12-22');
    expect(parsedMuni?.rows).toHaveLength(1);
    expect(parsedMuni?.rows[0]).toMatchObject({
      unit: { state: 'LA', name: 'Church Point', kind: 'town', county: 'Acadia' },
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat: 'Ward 2',
      termEnd: '2026-12-31',
    });

    const daCsv = [
      CSV_HEADER,
      'District Attorney,1st Judicial District,Cameron,Richard,,500 Texas St,Shreveport,LA,71101,318-555-0140,Democrat,Black,Male,01/10/2027,CADDO ',
      'District Attorney,2nd Judicial District,Reese,Dupont,,501 Main St,Arcadia,LA,71001,318-555-0141,Republican,White,Male,01/10/2027,"BIENVILLE, CLAIBORNE, JACKSON "',
    ].join('\n');
    const parsedDa = parseLaOfficeCsv(endpointById('215_1'), daCsv, '2026-12-22');
    expect(parsedDa?.rows).toHaveLength(2);
    expect(parsedDa?.rows[0]?.unit).toEqual({
      state: 'LA',
      name: 'Caddo Parish',
      kind: 'county',
      county: null,
    });
    expect(parsedDa?.rows[1]?.unit).toEqual({
      state: 'LA',
      name: '2nd Judicial District',
      kind: 'special_district',
      county: null,
    });
  });

  it('rejects malformed CSV headers', () => {
    expect(
      parseLaOfficeCsv(endpointById('243_0'), 'BadHeader,Col2\na,b\n', '2026-12-22'),
    ).toBeNull();
  });

  it('keeps recently ended terms for 60 days and uses an ended row only when no current row exists for the seat', () => {
    const csv = [
      CSV_HEADER,
      // Seat 1: ended Dec 31, 2026 with no current replacement yet -> kept within 60 days.
      'Member of School Board,District 1,Alex,Trahan,,10 Main St,Crowley,LA,70526,337-555-0100,Republican,White,Male,12/31/2026,ACADIA ',
      // Seat 2: both an ended incumbent and a current winner -> current row wins.
      'Member of School Board,District 4,Blair,Landry,,11 Main St,Mansfield,LA,71052,318-555-0101,Democrat,Black,Male,12/31/2026,DESOTO ',
      'Member of School Board,District 4,Casey,Comeaux,,12 Main St,Mansfield,LA,71052,318-555-0102,Republican,White,Female,12/31/2030,DESOTO ',
    ].join('\n');
    const jan15 = parseLaOfficeCsv(endpointById('255_0'), csv, '2027-01-15');
    expect(jan15?.rows).toHaveLength(2);
    expect(
      jan15?.rows.find((r) => r.unit.name === 'Acadia Parish School Board')?.holder?.full,
    ).toBe('Alex Trahan');
    expect(
      jan15?.rows.find((r) => r.unit.name === 'De Soto Parish School Board')?.holder?.full,
    ).toBe('Casey Comeaux');
    // Past the 60-day hold (Mar 5, 2027): ended Acadia row drops, current DeSoto row stays.
    const mar05 = parseLaOfficeCsv(endpointById('255_0'), csv, '2027-03-05');
    expect(mar05?.rows).toHaveLength(1);
    expect(mar05?.rows[0]?.holder?.full).toBe('Casey Comeaux');
  });

  it('streams all office endpoints in memory without caching PII', async () => {
    const csvByUrl = new Map<string, string>([
      [
        endpointById('243_0').url,
        [
          CSV_HEADER,
          'Parish President,,Jordan,Boudreaux,,123 Oak St,Gonzales,LA,70737,225-555-0101,Republican,White,Male,01/03/2028,ASCENSION ',
        ].join('\n'),
      ],
    ]);

    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        expect(request.transientStream).toBe(true);
        const body = csvByUrl.get(request.url) ?? `${CSV_HEADER}\n`;
        const bytes = Buffer.from(body, 'utf8');
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    const ctx = { today: '2026-12-22', fetcher } as unknown as RunContext;
    const result = await readLaLocalOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.counts.documents).toBe(LA_OFFICE_ENDPOINTS.length);
      expect(result.counts.holders).toBe(1);
      expect(result.counts.droppedContact).toBe(0);
    }
  });

  it('keeps undated appointed rows and parses Justice of the Peace and Constable exports', () => {
    const undatedCsv = [
      CSV_HEADER,
      'Alderman,"Town of Iota",Morgan,Hebert,,10 Oak St,Iota,LA,70543,337-555-0190,Republican,White,Male,,ACADIA ',
    ].join('\n');
    const parsedUndated = parseLaOfficeCsv(endpointById('310_0'), undatedCsv, '2026-12-22');
    expect(parsedUndated?.rows).toHaveLength(1);
    expect(parsedUndated?.rows[0]).toMatchObject({
      holder: { full: 'Morgan Hebert' },
      termEnd: null,
      selection: 'appointed',
    });

    const jpCsv = [
      CSV_HEADER,
      'Justice of the Peace,Justice of the Peace Ward 2,Jordan,Broussard,,20 River Rd,Crowley,LA,70526,337-555-0191,Republican,White,Male,12/31/2026,ACADIA ',
    ].join('\n');
    const parsedJp = parseLaOfficeCsv(endpointById('265_0'), jpCsv, '2026-12-22');
    expect(parsedJp?.rows).toHaveLength(1);
    expect(parsedJp?.rows[0]).toMatchObject({
      unit: { state: 'LA', name: 'Acadia Parish', kind: 'county', county: null },
      officeTitle: 'Justice of the Peace',
      seat: 'Ward 2',
      termEnd: '2026-12-31',
    });

    const constableCsv = [
      CSV_HEADER,
      'Constable,Justice of the Peace Ward 2,Taylor,Guidry,,21 River Rd,Crowley,LA,70526,337-555-0192,Democrat,Black,Female,12/31/2026,ACADIA ',
    ].join('\n');
    const parsedConstable = parseLaOfficeCsv(endpointById('267_0'), constableCsv, '2026-12-22');
    expect(parsedConstable?.rows).toHaveLength(1);
    expect(parsedConstable?.rows[0]).toMatchObject({
      unit: { state: 'LA', name: 'Acadia Parish', kind: 'county', county: null },
      officeTitle: 'Constable',
      seat: 'Ward 2',
    });
  });

  it('seats certified autumn 2026 unopposed and ballot winners on Jan 1 while holding them before handover', () => {
    const registerCsv = [
      CSV_HEADER,
      'Member of School Board,District 1,Outgoing,Member,,10 Main St,Crowley,LA,70526,337-555-0100,Democrat,White,Male,12/31/2026,ACADIA ',
      'Member of School Board,District 2,Sitting,Incumbent,,11 Main St,Crowley,LA,70526,337-555-0101,Republican,White,Female,12/31/2026,ACADIA ',
    ].join('\n');
    const registerDec31 =
      parseLaOfficeCsv(endpointById('255_0'), registerCsv, '2026-12-31')?.rows ?? [];
    const registerJan1 =
      parseLaOfficeCsv(endpointById('255_0'), registerCsv, '2027-01-01')?.rows ?? [];

    const unopposedCsv = [
      'OfficeTitle,OfficeTitleDescription,FirstName,LastName,Suffix,Address,Email,Party,Outcome,Parish',
      'Member of School Board,District 1,Incoming,Unopposed,,99 Private Ln,test@example.com,Republican,Unopposed,ACADIA',
      'Member of School Board,District 2,Contested,Candidate,,98 Private Ln,test2@example.com,Democrat,Advances,ACADIA',
    ].join('\n');
    const unopposed = parseLaCandidateWinnersCsv(
      unopposedCsv,
      '2026-11-03',
      'https://voterportal.sos.la.gov/CandidateInquiry/StatewideCandidate/Export',
      '2027-01-01',
    );
    expect(unopposed?.rows).toHaveLength(1);
    expect(unopposed?.rows[0]?.quote).not.toContain('99 Private Ln');
    expect(unopposed?.rows[0]?.quote).not.toContain('test@example.com');

    const tallies: ContestTally[] = [
      {
        contestName: 'Member of School Board',
        jurisdictionText: 'Acadia',
        districtText: 'District 2',
        partyText: null,
        electionLabel: null,
        magnitude: 1,
        candidates: [
          { name: 'Nov Majority Winner', partyText: 'REP', votes: 620, writeIn: false },
          { name: 'Runner Up', partyText: 'DEM', votes: 380, writeIn: false },
        ],
        writeInTotal: 0,
      },
      {
        // Plurality < 50% in November open primary must NOT seat early (awaits Dec runoff).
        contestName: 'Member of School Board',
        jurisdictionText: 'Acadia',
        districtText: 'District 3',
        partyText: null,
        electionLabel: null,
        magnitude: 1,
        candidates: [
          { name: 'Plurality Leader', partyText: 'REP', votes: 420, writeIn: false },
          { name: 'Second Place', partyText: 'DEM', votes: 350, writeIn: false },
          { name: 'Third Place', partyText: 'IND', votes: 230, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ];
    const ballotWinners = laCertifiedResultsToOfficialRows(
      tallies,
      '2026-11-03',
      'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20261103/Election+Results+(11-03-2026).xlsx',
      '2027-01-01',
    );
    expect(ballotWinners).toHaveLength(1);
    expect(ballotWinners[0]).toMatchObject({
      holder: { full: 'Nov Majority Winner' },
      termStart: '2027-01-01',
      termEnd: '2030-12-31',
    });

    const allWinners = [...(unopposed?.rows ?? []), ...ballotWinners];

    // On Dec 31, 2026: outgoing incumbents remain seated, incoming Jan 1 winners are held.
    const dec31 = mergeLaAutumnWinners(registerDec31, allWinners, '2026-12-31');
    expect(dec31.map((r) => r.holder?.full).sort()).toEqual([
      'Outgoing Member',
      'Sitting Incumbent',
    ]);

    // On Jan 1, 2027: certified autumn winners cleanly take both seats.
    const jan1 = mergeLaAutumnWinners(registerJan1, allWinners, '2027-01-01');
    expect(jan1.map((r) => r.holder?.full).sort()).toEqual([
      'Incoming Unopposed',
      'Nov Majority Winner',
    ]);
  });

  it('wires certified workbook and unopposed autumn winners into readLaLocalOfficials end-to-end without duplicating workbook winners', async () => {
    const bucket = createMemoryBucket();
    const electionDate = '2026-11-03';
    const workbookBytes = await writeXlsx([
      {
        name: 'Acadia',
        rows: [
          [null, LA_RESULTS_HEADER[0] ?? ''],
          [null, LA_RESULTS_HEADER[1] ?? ''],
          [null, `${LA_RESULTS_HEADER[2] ?? ''}${electionDate}`],
          [],
          ['Member of School Board -- District 2'],
          [null, 'Nov Majority Winner (REP)', 'Runner Up (DEM)'],
          ['Total Votes', 620, 380],
          ['Precinct 1', 620, 380],
          [],
          ['Member of School Board -- District 3'],
          [null, 'Plurality Leader (REP)', 'Second Place (DEM)', 'Third Place (IND)'],
          ['Total Votes', 420, 350, 230],
          ['Precinct 1', 420, 350, 230],
          [],
          ['Justice of the Peace -- Justice of the Peace Ward 2'],
          [null, 'JP Workbook Winner (REP)', 'JP Runner Up (DEM)'],
          ['Total Votes', 550, 400],
          ['Precinct 1', 550, 400],
        ],
      },
    ]);
    const workbookUrl = laWorkbookUrl(electionDate);
    const workbookKey = exportKey(
      laResults,
      electionDate,
      '2026-11-20',
      storedFileName('Election+Results+(11-03-2026).xlsx'),
    );
    const written = await bucket.putBytes(
      workbookKey,
      workbookBytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    await bucket.putJson(
      `${workbookKey}.json`,
      {
        url: workbookUrl,
        fetched_at: '2026-11-20T12:00:00.000Z',
        sha256: written.sha256,
        etag: null,
        last_modified: null,
        bytes: written.bytes,
      },
      ExportSidecarSchema,
    );

    const parishSnapshotCsv = [
      'PartUrl,PartLabel,ParishName,Election,OfficeTitle,OfficeTitleDescription,NumberToBeElected,BallotFirstName,BallotLastName,BallotSuffix,Party,Filed Date,Outcome',
      'https://voterportal.sos.la.gov/CandidateInquiry/ParishCandidate/Export,11/03/2026,ACADIA,11/03/2026,Member of School Board,District 1,1,Incoming,Unopposed,,Republican,08/10/2026,Unopposed',
      // Duplicate of a winner already emitted from the certified workbook: must NOT duplicate.
      'https://voterportal.sos.la.gov/CandidateInquiry/ParishCandidate/Export,11/03/2026,ACADIA,11/03/2026,Member of School Board,District 2,1,Nov Majority,Winner,,Republican,08/10/2026,Unopposed',
    ].join('\n');
    await putRawSnapshot(bucket, {
      state: 'LA',
      source: 'la-parish',
      now: new Date('2026-11-20T12:00:00.000Z'),
      ext: 'csv',
      body: Buffer.from(parishSnapshotCsv, 'utf8'),
      url: 'https://voterportal.sos.la.gov/CandidateInquiry/ParishCandidate/Export',
      status: 200,
    });

    const csvByUrl = new Map<string, string>([
      [
        endpointById('255_0').url,
        [
          CSV_HEADER,
          'Member of School Board,District 1,Outgoing,Member,,10 Main St,Crowley,LA,70526,337-555-0100,Democrat,White,Male,12/31/2026,ACADIA ',
          'Member of School Board,District 2,Sitting,Incumbent,,11 Main St,Crowley,LA,70526,337-555-0101,Republican,White,Female,12/31/2026,ACADIA ',
        ].join('\n'),
      ],
      [
        endpointById('265_0').url,
        [
          CSV_HEADER,
          'Justice of the Peace,Justice of the Peace Ward 2,Outgoing,JP,,20 River Rd,Crowley,LA,70526,337-555-0191,Republican,White,Male,12/31/2026,ACADIA ',
        ].join('\n'),
      ],
      [
        endpointById('267_0').url,
        [
          CSV_HEADER,
          'Constable,Justice of the Peace Ward 2,Sitting,Constable,,21 River Rd,Crowley,LA,70526,337-555-0192,Democrat,Black,Female,12/31/2026,ACADIA ',
        ].join('\n'),
      ],
    ]);

    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        const body = csvByUrl.get(request.url) ?? `${CSV_HEADER}\n`;
        const bytes = Buffer.from(body, 'utf8');
        await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/csv',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: bytes.length,
          aborted: false,
        };
      },
    };

    // Before Jan 1 handover: sitting register incumbents stay and incoming winners are held out.
    const dec31 = await readLaLocalOfficials({
      today: '2026-12-31',
      fetcher,
      bucket,
    } as unknown as RunContext);
    expect(dec31.kind).toBe('ok');
    if (dec31.kind === 'ok') {
      expect(dec31.rows.map((r) => r.holder?.full).sort()).toEqual([
        'Outgoing JP',
        'Outgoing Member',
        'Sitting Constable',
        'Sitting Incumbent',
      ]);
    }

    // On Jan 1 handover: certified workbook + unopposed winners cleanly replace outgoing terms
    // without duplicating the workbook winner or seating the <50% plurality leader.
    const jan1 = await readLaLocalOfficials({
      today: '2027-01-01',
      fetcher,
      bucket,
    } as unknown as RunContext);
    expect(jan1.kind).toBe('ok');
    if (jan1.kind === 'ok') {
      expect(jan1.rows.map((r) => r.holder?.full).sort()).toEqual([
        'Incoming Unopposed',
        'JP Workbook Winner',
        'Nov Majority Winner',
        'Sitting Constable',
      ]);
      expect(jan1.rows.filter((r) => r.holder?.full === 'Nov Majority Winner')).toHaveLength(1);
    }
  });
});
