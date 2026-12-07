import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../../lib/paths.ts';
import { fieldsFor, loadFecMapping } from '../../../sources/fec-raw/mapping.ts';
import { readSavedSample } from '../../../testing/saved-sample.ts';
import { readF2Line } from './f2-line.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const mapping = loadFecMapping(repoRoot());
const FS = '\u001c';

async function fixture(name: string): Promise<Buffer> {
  return Buffer.from((await readSavedSample(join(FIXTURES, name))).bytes);
}

const ADDRESS_VALUES = ['123 Fixture St', 'Testville', 'ZZ', '00000', 'Fixture', 'Person'];

describe('the F2 line', () => {
  it('the House fixture gives its office, state, district and party', async () => {
    expect(readF2Line(await fixture('f2-2050337.fec'), mapping)).toEqual({
      formType: 'F2N',
      candidateId: 'H8TX07181',
      lastName: 'Lawes',
      firstName: 'Dreux',
      middleName: 'A',
      suffix: null,
      partyCode: 'DEM',
      office: 'H',
      state: 'TX',
      district: '07',
      electionYear: 2028,
      dateSigned: '2026-11-29',
    });
  });

  it('the Senate fixture gives its office, state, district and party', async () => {
    expect(readF2Line(await fixture('f2-2050454.fec'), mapping)).toMatchObject({
      candidateId: 'S8PA00403',
      partyCode: 'IND',
      office: 'S',
      state: 'PA',
      district: '00',
      electionYear: 2028,
    });
  });

  it('the address fields are absent', async () => {
    for (const name of ['f2-2050337.fec', 'f2-2050454.fec']) {
      const text = JSON.stringify(readF2Line(await fixture(name), mapping));
      for (const value of ADDRESS_VALUES) {
        expect(text).not.toContain(value);
      }
    }
  });

  it('reads a format 8.1 line by its own positions', () => {
    const names = fieldsFor(mapping, 'F2N', '8.1') ?? [];
    expect(names.length).toBeGreaterThan(0);
    const office = names.indexOf('candidate_office');
    const values = names.map((name, at) => {
      switch (name) {
        case 'form_type':
          return 'F2N';
        case 'candidate_id_number':
          return 'H8NC04001';
        case 'candidate_last_name':
          return 'Fixture';
        case 'candidate_first_name':
          return 'Person';
        case 'candidate_party_code':
          return 'REP';
        case 'candidate_office':
          return 'H';
        case 'candidate_state':
          return at > office ? 'NC' : 'ZZ';
        case 'candidate_district':
          return '04';
        case 'election_year':
          return '2028';
        case 'date_signed':
          return '20261201';
        default:
          return '';
      }
    });
    const body = Buffer.from(`HDR${FS}FEC${FS}8.1${FS}Fixture${FS}1.0\n${values.join(FS)}\n`);
    expect(readF2Line(body, mapping)).toMatchObject({
      candidateId: 'H8NC04001',
      partyCode: 'REP',
      state: 'NC',
      district: '04',
      electionYear: 2028,
      dateSigned: '2026-12-01',
    });
  });

  it('a version the reader does not accept, or a file with no F2 line, gives no record', async () => {
    const house = (await fixture('f2-2050337.fec')).toString('utf8');
    expect(
      readF2Line(Buffer.from(house.replace(`${FS}8.5${FS}`, `${FS}7.0${FS}`)), mapping),
    ).toEqual({ error: 'version_unsupported' });
    expect(readF2Line(Buffer.from(house.split('\n')[0] ?? ''), mapping)).toEqual({
      error: 'no_f2_line',
    });
    expect(readF2Line(Buffer.from(''), mapping)).toEqual({ error: 'malformed_line' });
  });
});
