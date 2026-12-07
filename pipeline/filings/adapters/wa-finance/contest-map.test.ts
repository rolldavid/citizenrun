import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { waFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { readWaFinanceRecord } from './adapter.ts';
import type { WaFinanceRead } from './adapter.ts';
import { WA_FINANCE_CONTEST_RULES, contestOf, resolveOffice } from './contest-map.ts';

const FIXTURE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'wa-finance-2026-12-07.csv'),
);

/** The fixture's records read as the adapter reads them, by filer name. */
function readByName(): Map<string, WaFinanceRead> {
  const records: string[][] = parseCsv(FIXTURE.toString('utf8'));
  const reads = new Map<string, WaFinanceRead>();
  for (const record of records.slice(1)) {
    const read = readWaFinanceRecord(record);
    if (typeof read !== 'string') {
      reads.set(read.row.name, read);
    }
  }
  return reads;
}

const READS = readByName();

function hintOf(name: string, parse: ParseContext = waFinanceParseContext): string | null {
  const read = READS.get(name);
  if (read === undefined) {
    throw new Error('the fixture has no such row');
  }
  return resolveOffice({ ...read.row, election_date: '2027-11-02' }, parse);
}

describe('the Washington finance-registration contest map', () => {
  it('every rule has a fixture case', () => {
    expect(WA_FINANCE_CONTEST_RULES.map((rule) => rule.id)).toEqual([
      'legislature',
      'county',
      'municipality',
      'port',
      'statewide',
    ]);
  });

  it('statewide: the state office of the same title', () => {
    expect(hintOf('Robert W. Ferguson (Bob Ferguson)')).toBe('wa-washington-governor');
    expect(hintOf('Nicholas William Brown (Nick Brown)')).toBe('wa-washington-attorney-general');
  });

  it('county: the county office, a commissioner by district', () => {
    expect(hintOf('Monty Huber')).toBe('wa-franklin-county-sheriff');
    expect(hintOf('Amanda McCabe McKinney (Amanda McKinney)')).toBe(
      'wa-yakima-county-commissioner-district-1',
    );
    expect(hintOf('CHRISTINE ROLFES (Christine Rolfes)')).toBe(
      'wa-kitsap-county-commissioner-district-1',
    );
    // A county council member has no county rule role: the matcher takes it.
    expect(hintOf('Strom Peterson')).toBeNull();
  });

  it('municipality: the city or town office, a council seat by its label', () => {
    expect(hintOf('LISA J. BROWN (Lisa Brown)')).toBe('wa-spokane-city-mayor');
    expect(hintOf('Jared Pocock')).toBe('wa-darrington-town-mayor');
    expect(hintOf('KITTY KLITZKE (Kitty (Melanie) Klitzke)')).toBe(
      'wa-spokane-city-council-member-district-3-position-1',
    );
    // Lynnwood's council office carries no position, so position 4 places nothing.
    expect(hintOf('Nick Coelho')).toBeNull();
  });

  it('port: the commissioner district', () => {
    expect(hintOf('Sam H. Cho (Sam Cho)')).toBe('wa-port-of-seattle-commissioner-district-2');
  });

  it('legislature: the chamber district and the House position', () => {
    // The fixture context, like the stage outputs it was copied from, holds no legislative office.
    expect(hintOf('Philip D Fortunato (Phil Fortunato)')).toBeNull();
    const fixtureOffice = (
      slug: string,
      type: string,
      title: string,
      key: string,
    ): ContestOffice => ({
      slug,
      title,
      jurisdictionKey: 'state:WA',
      districtKey: key,
      officeTypeId: type,
      seats: 1,
      placeholder: false,
    });
    const withSeats: ParseContext = {
      ...waFinanceParseContext,
      offices: [
        ...waFinanceParseContext.offices,
        fixtureOffice(
          'fixture-senate-31',
          'state-senate',
          'State Senator, District 31',
          'tiger:sldu:53031',
        ),
        fixtureOffice(
          'fixture-house-22-1',
          'state-house',
          'State Representative, District 22, Position 1',
          'tiger:sldl:53022',
        ),
        fixtureOffice(
          'fixture-house-22-2',
          'state-house',
          'State Representative, District 22, Position 2',
          'tiger:sldl:53022',
        ),
      ],
    };
    expect(hintOf('Philip D Fortunato (Phil Fortunato)', withSeats)).toBe('fixture-senate-31');
    expect(hintOf('PARSHLEY DOROTHY E "Lisa" (Lisa Parshley)', withSeats)).toBe(
      'fixture-house-22-2',
    );
  });

  it('an office no rule places keeps a null hint', () => {
    expect(hintOf('Jaime Stacy')).toBeNull();
    expect(hintOf('Denice Emily Gagner (Denice Gagner)')).toBeNull();
  });

  it('reads the row back into its parts', () => {
    const legislative = READS.get('PARSHLEY DOROTHY E "Lisa" (Lisa Parshley)')?.row;
    expect(legislative?.office_text).toBe(
      'STATE REPRESENTATIVE, LEG DISTRICT 22 - HOUSE, DISTRICT 22 POSITION 2',
    );
    expect(
      legislative === undefined ? null : contestOf({ ...legislative, election_date: '2026-11-03' }),
    ).toEqual({
      office: 'STATE REPRESENTATIVE',
      jurisdiction: 'LEG DISTRICT 22 - HOUSE',
      legislativeDistrict: '22',
      position: '2',
    });
    const council = READS.get('KITTY KLITZKE (Kitty (Melanie) Klitzke)')?.row;
    expect(
      council === undefined ? null : contestOf({ ...council, election_date: '2027-11-02' }),
    ).toEqual({
      office: 'CITY COUNCIL MEMBER',
      jurisdiction: 'CITY OF SPOKANE',
      legislativeDistrict: null,
      position: 'City Council Member District 3, Position 1',
    });
  });
});
