import { describe, expect, it } from 'vitest';
import { LA_MAYORS_URL, LA_MUNICIPAL_MAYORS, parseLouisianaMunicipalMayors } from './la-mayors.ts';

const SAMPLE_CSV = [
  '"OfficeTitle","OfficeTitleDescription","FirstName","LastName","Suffix","Address","City","State","Zip","Phone","Party","Race","Gender","ExpDate","Parish"',
  '"Mayor","City of Crowley","Alex","Fixture","","P.O. Box 1463","Crowley","LA","70527","(337) 555-0100","Republican","White","Male","12/31/2026","ACADIA"',
  '"Mayor","Town of Church Point","Blair \'Sunny\'","Fixture","Jr.","100 Main St.","Church Point","LA","70525","(337) 555-0101","Democrat","White","Male","12/31/2028","ACADIA"',
  '"Mayor","Village of Morse","\'Casey\'","Fixture","","200 Oak Rd.","Morse","LA","70559","(337) 555-0102","No Party","White","Female","12/31/2028","ST. LANDRY"',
  '"Mayor","City of Mansfield","Devon","Fixture","","300 Pine Ave.","Mansfield","LA","71052","(318) 555-0103","Independent","White","Male","12/31/2025","DESOTO"',
  '"Mayor","Town of Jena","Vacant","","","400 Elm St.","Jena","LA","71342","(318) 555-0104","","White","Male","12/31/2028","LASALLE"',
].join('\n');

describe('la-mayors', () => {
  it('parses sitting Louisiana municipal mayors across cities, towns, and villages while dropping expired, vacant, contact, and demographic data', () => {
    const result = parseLouisianaMunicipalMayors(SAMPLE_CSV, '2026-12-22');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(LA_MUNICIPAL_MAYORS.key);
    expect(result.counts.documents).toBe(1);
    expect(result.counts.droppedContact).toBe(0);
    expect(result.counts.unread).toBe(0);
    expect(result.rows).toHaveLength(3);

    const churchPoint = result.rows.find((r) => r.unit.name === 'Church Point');
    expect(churchPoint?.unit).toEqual({
      state: 'LA',
      name: 'Church Point',
      kind: 'town',
      county: 'Acadia Parish',
    });
    expect(churchPoint?.officeTitle).toBe('Mayor');
    expect(churchPoint?.holder?.full).toBe("Blair 'Sunny' Fixture Jr.");
    expect(churchPoint?.holder?.suffix).toBe('jr');
    expect(churchPoint?.party).toBe('Democratic');
    expect(churchPoint?.termEnd).toBe('2028-12-31');
    expect(churchPoint?.sourceUrl).toBe(LA_MAYORS_URL);

    const morse = result.rows.find((r) => r.unit.name === 'Morse');
    expect(morse?.unit).toEqual({
      state: 'LA',
      name: 'Morse',
      kind: 'village',
      county: 'St. Landry Parish',
    });
    expect(morse?.holder?.full).toBe("'Casey' Fixture");
    expect(morse?.party).toBe('No Party');

    for (const row of result.rows) {
      expect(row.quote).not.toMatch(/555-|P\.O\.|Main St|Oak Rd|White|Male|Female/iu);
    }
  });

  it('returns format error when CSV header does not match expected schema', () => {
    const bad = parseLouisianaMunicipalMayors('Col1,Col2\nFoo,Bar', '2026-12-22');
    expect(bad.kind).toBe('format');
  });

  it('keeps mayors whose term ended within 60 days only when the town has no current mayor row', () => {
    const csv = [
      '"OfficeTitle","OfficeTitleDescription","FirstName","LastName","Suffix","Address","City","State","Zip","Phone","Party","Race","Gender","ExpDate","Parish"',
      '"Mayor","City of Crowley","Alex","Ended","","1 Main St.","Crowley","LA","70527","(337) 555-0100","Republican","White","Male","12/31/2026","ACADIA"',
      '"Mayor","Town of Church Point","Blair","Outgoing","","2 Main St.","Church Point","LA","70525","(337) 555-0101","Democrat","White","Male","12/31/2026","ACADIA"',
      '"Mayor","Town of Church Point","Casey","Incoming","","3 Main St.","Church Point","LA","70525","(337) 555-0102","Republican","White","Female","12/31/2030","ACADIA"',
    ].join('\n');
    const jan15 = parseLouisianaMunicipalMayors(csv, '2027-01-15');
    expect(jan15.kind).toBe('ok');
    if (jan15.kind !== 'ok') return;
    expect(jan15.rows).toHaveLength(2);
    expect(jan15.rows.find((r) => r.unit.name === 'Crowley')?.holder?.full).toBe('Alex Ended');
    expect(jan15.rows.find((r) => r.unit.name === 'Church Point')?.holder?.full).toBe(
      'Casey Incoming',
    );
    // Past 60 days: Crowley drops, Church Point stays.
    const mar05 = parseLouisianaMunicipalMayors(csv, '2027-03-05');
    expect(mar05.kind).toBe('ok');
    if (mar05.kind !== 'ok') return;
    expect(mar05.rows).toHaveLength(1);
    expect(mar05.rows[0]?.holder?.full).toBe('Casey Incoming');
  });

  it('holds four-year mayor term ends later than 2031-01-15 without dropping the mayor', () => {
    const csv = [
      '"OfficeTitle","OfficeTitleDescription","FirstName","LastName","Suffix","Address","City","State","Zip","Phone","Party","Race","Gender","ExpDate","Parish"',
      '"Mayor","Village of Bienville","Taylor","Fixture","","10 Main St.","Bienville","LA","71008","(318) 555-0199","No Party","White","Male","12/31/2034","BIENVILLE"',
    ].join('\n');
    const parsed = parseLouisianaMunicipalMayors(csv, '2026-12-26');
    expect(parsed.kind).toBe('ok');
    if (parsed.kind !== 'ok') return;
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.holder?.full).toBe('Taylor Fixture');
    expect(parsed.rows[0]?.termEnd).toBeNull();
    expect(parsed.rows[0]?.quote).not.toContain('2034');
  });
});
