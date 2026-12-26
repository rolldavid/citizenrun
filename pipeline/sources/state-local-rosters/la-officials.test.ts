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
      'Police Juror,District  4,Riley,Broussard,,300 Lake Rd,Cameron,LA,70631,337-555-0112,No Party,White,Male,01/09/2028,CAMERON ',
      'Police Juror,District  4,Quinn,Fontenot,,301 Lake Rd,Cameron,LA,70631,337-555-0113,No Party,White,Female,01/09/2028,CAMERON ',
    ].join('\n');

    const parsedBody = parseLaOfficeCsv(endpointById('245_0'), bodyCsv, '2026-12-22');
    expect(parsedBody?.rows).toHaveLength(3);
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

  it('parses justices of the peace and constables with plural titles, normalized ward labels, consolidated parishes, 2-seat wards, and sitting/incoming dedup', () => {
    const jpCsv = [
      CSV_HEADER,
      // Plural title + 2-seat ward: both sitting incumbents share 2026-12-31 -> keep both.
      'Justice(s) of the Peace,Justice of the Peace District 3,Alex,Fontenot,,10 Oak St,Benton,LA,71006,318-555-0101,Republican,White,Male,12/31/2026,BOSSIER ',
      'Justice(s) of the Peace,Justice of the Peace District 3,Blair,Landry,,11 Oak St,Benton,LA,71006,318-555-0102,Republican,White,Female,12/31/2026,BOSSIER ',
      // Sitting + incoming for same seat: keep sitting on Dec 26, incoming on Jan 1.
      'Justice of the Peace,Justice of the Peace District 5A,Casey,Old,,20 Main St,Vidalia,LA,71373,318-555-0103,Democrat,Black,Male,12/31/2026,CONCORDIA ',
      'Justice of the Peace,Justice of the Peace District 5A,Devon,Winner,,21 Main St,Vidalia,LA,71373,318-555-0104,Democrat,Black,Female,12/31/2032,CONCORDIA ',
      // Unusual labels & consolidated parishes:
      'Justice of the Peace,1st Justice Court,Ellis,Boudreaux,,30 Bay St,Gonzales,LA,70737,225-555-0105,Republican,White,Male,12/31/2026,ASCENSION ',
      'Justice of the Peace,1st Justice of the Peace Ward,Fran,Hebert,,31 Bay St,Napoleonville,LA,70390,985-555-0106,Democrat,White,Female,12/31/2026,ASSUMPTION ',
      'Justice of the Peace,"JOP Ward 2, District 1",Gale,Guidry,,32 Bay St,Baton Rouge,LA,70801,225-555-0107,Republican,White,Male,12/31/2026,EAST BATON ROUGE ',
      'Justice of the Peace,Justice of the Peace Ward 1,Hal,Trahan,,33 Bay St,Houma,LA,70360,985-555-0108,Republican,White,Male,12/31/2026,TERREBONNE ',
      'Justice of the Peace,Justice of the Peace Parishwide,Iris,Daigle,,34 Bay St,St. Francisville,LA,70775,225-555-0109,No Party,White,Female,12/31/2026,WEST FELICIANA ',
    ].join('\n');

    const dec26 = parseLaOfficeCsv(endpointById('265_0'), jpCsv, '2026-12-26');
    expect(dec26?.rows).toHaveLength(8);
    expect(dec26?.rows.filter((r) => r.unit.name === 'Bossier Parish')).toHaveLength(2);
    expect(dec26?.rows.find((r) => r.unit.name === 'Concordia Parish')?.holder?.full).toBe(
      'Casey Old',
    );
    expect(dec26?.rows.find((r) => r.unit.name === 'Ascension Parish')?.seat).toBe('District 1');
    expect(dec26?.rows.find((r) => r.unit.name === 'Assumption Parish')?.seat).toBe('Ward 1');
    expect(dec26?.rows.find((r) => r.unit.name === 'Baton Rouge')).toMatchObject({
      unit: { state: 'LA', name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
      officeTitle: 'Justice of the Peace',
      seat: 'Ward 2, District 1',
    });
    expect(dec26?.rows.find((r) => r.unit.name === 'Houma')).toMatchObject({
      unit: { state: 'LA', name: 'Houma', kind: 'city', county: 'Terrebonne' },
      seat: 'Ward 1',
    });
    expect(dec26?.rows.find((r) => r.unit.name === 'West Feliciana Parish')?.seat).toBeNull();

    // On Jan 1, 2027, incoming winner replaces sitting Concordia incumbent and keeps 2032-12-31 termEnd.
    const jan01 = parseLaOfficeCsv(endpointById('265_0'), jpCsv, '2027-01-01');
    const concordiaJan = jan01?.rows.find((r) => r.unit.name === 'Concordia Parish');
    expect(concordiaJan?.holder?.full).toBe('Devon Winner');
    expect(concordiaJan?.termEnd).toBe('2032-12-31');

    // Constables: plural title, Rapides/Caddo/Sabine/Madison/Orleans labels, undated appointee.
    const conCsv = [
      CSV_HEADER,
      'Constable(s),Justice of the Peace District 6,Jude,Comeaux,,40 Elm St,Opelousas,LA,70570,337-555-0110,Democrat,Black,Male,12/31/2026,ST. LANDRY ',
      'Constable,"Justice of the Peace Ward 7, 2nd Just. Crt.",Kaye,Thibodeaux,,41 Elm St,Alexandria,LA,71301,318-555-0111,Republican,White,Female,12/31/2026,RAPIDES ',
      'Constable,"Justice of the Peace Ward 3, Mooringsport D.",Lane,Broussard,,42 Elm St,Shreveport,LA,71101,318-555-0112,Republican,White,Male,12/31/2026,CADDO ',
      'Constable,Justice of the Peace & Constable District 2,Mona,Dupuis,,43 Elm St,Many,LA,71449,318-555-0113,Republican,White,Female,12/31/2026,SABINE ',
      'Constable,Justice of the Peace Districts 1 & 3,Noel,Gauthier,,44 Elm St,Tallulah,LA,71282,318-555-0114,Democrat,Black,Male,12/31/2026,MADISON ',
      'Constable,"1st City Court, City of New Orleans",Otis,LeBlanc,,45 Elm St,New Orleans,LA,70112,504-555-0115,Democrat,Black,Male,12/31/2026,ORLEANS ',
      'Constable,Justice of the Peace District 4,Pat,Appointed,,46 Elm St,DeRidder,LA,70634,337-555-0116,Republican,White,Male,,BEAUREGARD ',
    ].join('\n');
    const parsedCon = parseLaOfficeCsv(endpointById('267_0'), conCsv, '2026-12-26');
    expect(parsedCon?.rows).toHaveLength(7);
    expect(parsedCon?.rows.find((r) => r.unit.name === 'Rapides Parish')?.seat).toBe(
      'Ward 7, District 2',
    );
    expect(parsedCon?.rows.find((r) => r.unit.name === 'Caddo Parish')?.seat).toBe(
      'Ward 3, Mooringsport District',
    );
    expect(parsedCon?.rows.find((r) => r.unit.name === 'Sabine Parish')?.seat).toBe('District 2');
    expect(parsedCon?.rows.find((r) => r.unit.name === 'Madison Parish')?.seat).toBe(
      'Districts 1 and 3',
    );
    expect(parsedCon?.rows.find((r) => r.unit.name === 'New Orleans')?.seat).toBe('1st City Court');
    expect(parsedCon?.rows.find((r) => r.unit.name === 'Beauregard Parish')).toMatchObject({
      seat: 'District 4',
      termEnd: null,
      selection: 'appointed',
    });
  });

  it('holds four-year term ends later than 2031-01-15 without dropping the officeholder', () => {
    const csv = [
      CSV_HEADER,
      // Suspect late four-year end (e.g. 2034) -> hold termEnd to null, keep person.
      'Council Member,District 2,Quinn,Arceneaux,,50 Main St,Gonzales,LA,70737,225-555-0120,Republican,White,Male,12/31/2034,ASCENSION ',
      // Valid four-year end on 2031-01-15 -> keep date.
      'Council Member,District 3,Riley,Babin,,51 Main St,Gonzales,LA,70737,225-555-0121,Republican,White,Female,01/15/2031,ASCENSION ',
    ].join('\n');

    const parsed = parseLaOfficeCsv(endpointById('245_0'), csv, '2026-12-26');
    expect(parsed?.heldTermEnd).toBe(1);
    expect(parsed?.rows).toHaveLength(2);
    const held = parsed?.rows.find((r) => r.seat === 'District 2');
    expect(held?.holder?.full).toBe('Quinn Arceneaux');
    expect(held?.termEnd).toBeNull();
    expect(held?.quote).not.toContain('12/31/2034');
    expect(parsed?.rows.find((r) => r.seat === 'District 3')?.termEnd).toBe('2031-01-15');
  });

  it('parses city court judges, city marshals, city court clerks, parish/juvenile/family judges, and Greater Lafourche Port Commission', () => {
    const cityJudgeCsv = [
      CSV_HEADER,
      'City Judge,"City Court, Division A, City of Lake Charles",Sam,Benoit,,60 Oak,Lake Charles,LA,70601,337-555-0130,Republican,White,Male,12/31/2026,CALCASIEU ',
      '"City Judge, City Court","Elec. Dist. 1, Div. A, City of Shreveport",Tess,Claiborne,,61 Oak,Shreveport,LA,71101,318-555-0131,Democrat,Black,Female,12/31/2026,BOSSIER & CADDO ',
    ].join('\n');
    const parsedJudges = parseLaOfficeCsv(endpointById('250_0'), cityJudgeCsv, '2026-12-26');
    expect(parsedJudges?.rows).toHaveLength(2);
    expect(parsedJudges?.rows[0]).toMatchObject({
      unit: { name: 'Lake Charles', kind: 'city', county: 'Calcasieu' },
      officeTitle: 'City Judge',
      seat: 'Division A',
    });
    expect(parsedJudges?.rows[1]).toMatchObject({
      unit: { name: 'Shreveport', kind: 'city', county: 'Bossier' },
      officeTitle: 'City Judge',
      seat: 'Election District 1, Division A',
    });

    const familyCsv = [
      CSV_HEADER,
      '"Judge, Family Court","Election Section 3, Division D",Uma,Delacroix,,62 Oak,Baton Rouge,LA,70801,225-555-0132,Democrat,Black,Female,12/31/2026,EAST BATON ROUGE ',
    ].join('\n');
    const parsedFam = parseLaOfficeCsv(endpointById('220_0'), familyCsv, '2026-12-26');
    expect(parsedFam?.rows[0]).toMatchObject({
      unit: { name: 'Baton Rouge', kind: 'city', county: 'East Baton Rouge' },
      officeTitle: 'Family Court Judge',
      seat: 'Election Section 3, Division D',
    });

    const portCsv = [
      CSV_HEADER,
      'Member,"Greater Lafourche Port Commission, Div. A",Vic,Gisclair,,63 Oak,Galliano,LA,70354,985-555-0133,Republican,White,Male,12/31/2030,LAFOURCHE ',
    ].join('\n');
    const parsedPort = parseLaOfficeCsv(endpointById('260_0'), portCsv, '2026-12-26');
    expect(parsedPort?.rows[0]).toMatchObject({
      unit: {
        name: 'Greater Lafourche Port Commission',
        kind: 'special_district',
        county: 'Lafourche',
      },
      officeTitle: 'Port Commissioner',
      seat: 'Division A',
      termEnd: '2030-12-31',
    });
  });
});
