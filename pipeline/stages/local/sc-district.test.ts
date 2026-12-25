import { describe, it, expect } from 'vitest';
import { jurisdiction, office } from '../../bundle/testing/rows.ts';
import {
  SC_SPD_DIRECTORY,
  SC_SPD_DIRECTORY_URL,
} from '../../sources/state-local-rosters/registries.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';
import { directoryHolderOf, placeDirectoryRows } from '../s09-local.ts';
import { bodyOfficeOf } from './bodies.ts';

const today = '2026-12-21';
const unit = jurisdiction('census:123456', {
  name: 'Example Fire District',
  state: 'SC',
  kind: 'special_district',
  census_active: true,
});
function fixture(placeholder: boolean) {
  const o = office('sc-example-fire-district', {
    placeholder,
    title: unit.name,
    jurisdiction_key: unit.source_key,
    district_key: 'county_approx:' + unit.source_key,
    office_type_id: placeholder ? 'special-district-other' : 'fire-district-board',
    seats: 1,
  });
  const row = directoryHolderOf(
    directoryRow({
      directory: SC_SPD_DIRECTORY.key,
      unit: { kind: 'special_district', name: unit.name, state: 'SC', county: 'Example' },
      holder: holderName('Taylor Sample'),
      bodyName: 'Board of Directors',
      officeTitle: 'Board of Directors',
      selection: placeholder ? 'appointed' : 'elected',
      sourceUrl: SC_SPD_DIRECTORY_URL,
      quote:
        unit.name +
        ', SPD # 12 | Selection Method: ' +
        (placeholder ? 'Appointed by Governor' : 'General Election') +
        ' | Taylor Sample | 12/31/2028 | Member',
      termEnd: '2028-12-31',
      readOn: today,
    }),
  );
  if (!row) throw Error('invalid test fixture');
  return {
    units: [unit],
    today,
    checkedAt: today + 'T09:00:00.000Z',
    rows: [row],
    offices: [bodyOfficeOf(o)],
    records: new Map([[o.slug, o]]),
  };
}
describe('South Carolina biennial special purpose district directory', () => {
  it.each([
    [true, 'no_office'],
    [false, 'seat_unknown'],
  ] as const)(
    'retains the listing without inferring an elected seat (placeholder %s)',
    (placeholder, reason) => {
      const result = placeDirectoryRows(fixture(placeholder));
      expect(result.holdings).toEqual([]);
      expect(result.listed).toEqual([
        expect.objectContaining({
          reason,
          source_url: SC_SPD_DIRECTORY_URL,
          unit_key: unit.source_key,
          office_key: null,
        }),
      ]);
    },
  );
  it('keeps expired rows out after the turnover hold, preserving the previous no-unit signal', () => {
    const input = fixture(false);
    // Term ended 2028-12-31 stays within the 60-day turnover hold on 2029-01-01 and expires on 2029-03-02.
    expect(placeDirectoryRows({ ...input, today: '2029-01-01' }).listed).toHaveLength(1);
    expect(placeDirectoryRows({ ...input, today: '2029-03-02' }).listed).toEqual([]);
    expect(placeDirectoryRows({ ...input, units: [] }).listed[0]?.reason).toBe('no_unit');
  });
});
