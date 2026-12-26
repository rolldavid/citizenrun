import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import {
  LA_LOCAL_OFFICIALS,
  LA_OFFICE_ENDPOINTS,
  canonicalLaParish,
  parseLaExpDate,
  parseLaMunicipalityDesc,
  parseLaOfficeCsv,
  readLaLocalOfficials,
} from './la-officials.ts';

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
      'Police Juror,District  5,"""Chris""",Boudreaux,,202 River Rd,Crowley,LA,70526,337-555-0115,Republican,White,Male,01/09/2028,ACADIA ',
      "Police Juror,District  6,O'Neal,Hebert,,203 River Rd,Crowley,LA,70526,337-555-0116,Democrat,White,Male,01/09/2028,ACADIA ",
      'Police Juror,District  4,Riley,Broussard,,300 Lake Rd,Cameron,LA,70631,337-555-0112,No Party,White,Male,01/09/2028,CAMERON ',
      'Police Juror,District  4,Quinn,Fontenot,,301 Lake Rd,Cameron,LA,70631,337-555-0113,No Party,White,Female,01/09/2028,CAMERON ',
    ].join('\n');

    const parsedBody = parseLaOfficeCsv(endpointById('245_0'), bodyCsv, '2026-12-22');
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
    // Leading quotes wrapping a first name are stripped in full, while middle nicknames and internal apostrophes stay intact.
    expect(parsedBody?.rows[2]?.holder).toMatchObject({
      full: 'Pat Daigle',
      first: 'Pat',
      last: 'Daigle',
    });
    expect(parsedBody?.rows[3]?.holder).toMatchObject({
      full: 'Chris Boudreaux',
      first: 'Chris',
      last: 'Boudreaux',
    });
    expect(parsedBody?.rows[4]?.holder).toMatchObject({
      full: "O'Neal Hebert",
      first: "O'Neal",
      last: 'Hebert',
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
});
