import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../lib/xlsx.ts';
import { containsAnyPii } from './audit-rosters/officer-page-extract.ts';
import {
  ingestFoiaCsv,
  ingestFoiaXlsx,
  parseFoiaMappingYaml,
  validateFoiaMapping,
  type FoiaCatalogUnit,
} from './foia-generic.ts';

const SAMPLE_YAML = `
source_key: foia-mo-rural-boards-2026
state: MO
source_url: https://auditor.mo.gov/public-records/request-2026-041
format: csv
delimiter: ','
default_unit_kind: township
as_of: '2026-11-20'
last_election_date: '2026-11-03'
non_commercial_restricted: true
min_unit_match_rate: 0.95
max_board_size: 5
sample_size: 30
columns:
  Jurisdiction: unit
  CountyName: county
  Position: office
  SeatNum: seat
  OfficialName: name
  PartyAffil: party
  TermStart: term_start
  TermEnd: term_end
  Updated: as_of
pii_drop_columns:
  - Home_Address
  - Personal_Email
  - Cell_Phone
  - Birth_Date
  - Voter_ID_Number
`;

const CATALOG: readonly FoiaCatalogUnit[] = [
  { pid6: '291001', name: 'Cedar Township', kind: 'township', county: 'Boone' },
  { pid6: '291002', name: 'Cedar Township', kind: 'township', county: 'Callaway' },
  { pid6: '291003', name: 'Oak Grove Township', kind: 'township', county: 'Boone' },
  {
    pid6: '291004',
    name: 'Pine Ridge Fire Protection District',
    kind: 'special_district',
    county: 'Boone',
  },
];

describe('Universal foia-roster-ingest factory', () => {
  it('parses declarative YAML mapping and validates required canonical fields', () => {
    const mapping = parseFoiaMappingYaml(SAMPLE_YAML, 'mo-foia.yaml');
    expect(mapping.source_key).toBe('foia-mo-rural-boards-2026');
    expect(mapping.non_commercial_restricted).toBe(true);
    expect(mapping.min_unit_match_rate).toBe(0.95);
    expect(mapping.pii_drop_columns).toContain('Voter_ID_Number');

    expect(() =>
      validateFoiaMapping({
        source_key: 'bad-mapping',
        state: 'MO',
        source_url: 'https://example.gov/foia',
        columns: { Jurisdiction: 'unit', OfficialName: 'name' }, // missing office
      }),
    ).toThrow();
  });

  it('drops explicit and auto-detected PII columns, strips inline PII, resolves county disambiguation, and preserves non_commercial_restricted', async () => {
    const mapping = parseFoiaMappingYaml(SAMPLE_YAML);
    const csv = [
      'Jurisdiction,CountyName,Position,SeatNum,OfficialName,PartyAffil,TermStart,TermEnd,Updated,Home_Address,Personal_Email,Cell_Phone,Birth_Date,Voter_ID_Number,Fax',
      'Cedar Township,Boone,Trustee,Seat 1,Alice Morgan alicem@gmail.com (573) 555-0101,Nonpartisan,2025-01-01,2028-12-31,2026-11-20,101 Maple St,alice@private.com,573-555-0101,03/14/1975,VUID998877,573-555-0199',
      'Cedar Township,Callaway,Trustee,Seat 1,Brian Hayes DOB: 07/04/1968 Voter ID: MO123456,Republican,2025-01-01,2028-12-31,2026-11-20,202 Oak Rd,brian@private.com,573-555-0102,07/04/1968,MO123456,573-555-0198',
      'Oak Grove Township,Boone,Clerk,,Carla Jensen,Democratic,2025-01-01,2028-12-31,2026-11-20,PO Box 19,carla@private.com,573-555-0103,11/22/1980,MO554433,573-555-0197',
    ].join('\n');

    const res = await ingestFoiaCsv(csv, {
      mapping,
      catalog: CATALOG,
      today: '2026-12-20',
    });

    expect(res.provenance.nonCommercialRestricted).toBe(true);
    expect(res.unitMatchGate.passed).toBe(true);
    expect(res.unitMatchGate.rate).toBe(1);
    expect(res.flagged).toBe(false);
    expect(res.piiColumnsDropped).toEqual(
      expect.arrayContaining([
        'Home_Address',
        'Personal_Email',
        'Cell_Phone',
        'Birth_Date',
        'Voter_ID_Number',
        'Fax',
      ]),
    );
    expect(res.piiValuesStripped).toBeGreaterThanOrEqual(4);
    expect(res.records).toHaveLength(3);
    // County disambiguation cleanly separated Cedar Township (Boone) vs Cedar Township (Callaway).
    expect(res.records.map((r) => r.matchedPid6)).toEqual(['291001', '291002', '291003']);
    expect(res.records.every((r) => r.nonCommercialRestricted)).toBe(true);

    // Zero PII anywhere in rows or verification sample.
    const dump = JSON.stringify({ rows: res.rows, sample: res.verificationSample });
    expect(dump).not.toContain('@');
    expect(dump).not.toContain('555-');
    expect(dump).not.toContain('Maple St');
    expect(dump).not.toContain('1975');
    expect(dump).not.toContain('VUID998877');
    expect(dump).not.toContain('MO123456');
    for (const row of res.rows) {
      expect(looksPersonal(row.quote)).toBe(false);
      expect(containsAnyPii(row.quote)).toBe(false);
    }
  });

  it('flags batches whose unit-match rate falls below the 95% gate', async () => {
    const mapping = parseFoiaMappingYaml(SAMPLE_YAML);
    const lines = [
      'Jurisdiction,CountyName,Position,SeatNum,OfficialName,PartyAffil,TermStart,TermEnd,Updated',
    ];
    // 18 matched rows + 2 unmatched rows = 90% < 95% threshold -> flagged!
    for (let i = 1; i <= 18; i += 1) {
      const unit =
        i <= 5
          ? 'Cedar Township'
          : i <= 10
            ? 'Oak Grove Township'
            : 'Pine Ridge Fire Protection District';
      const office = i <= 10 ? `Office ${String((i % 4) + 1)}` : `Director ${String((i % 4) + 1)}`;
      lines.push(
        `${unit},Boone,${office},,Person ${String.fromCharCode(64 + i)} Smith,,2025-01-01,2028-12-31,2026-11-20`,
      );
    }
    lines.push(
      'Mystery Unlisted Township,Boone,Trustee,,Unknown One,,2025-01-01,2028-12-31,2026-11-20',
    );
    lines.push('Phantom Village,Boone,Trustee,,Unknown Two,,2025-01-01,2028-12-31,2026-11-20');

    const res = await ingestFoiaCsv(lines.join('\n'), {
      mapping,
      catalog: CATALOG,
      today: '2026-12-20',
    });

    expect(res.unitMatchGate.totalRows).toBe(20);
    expect(res.unitMatchGate.matchedRows).toBe(18);
    expect(res.unitMatchGate.rate).toBeCloseTo(0.9, 5);
    expect(res.unitMatchGate.passed).toBe(false);
    expect(res.unitMatchGate.unmatchedUnits).toEqual([
      'Mystery Unlisted Township',
      'Phantom Village',
    ]);
    expect(res.flagged).toBe(true);
    expect(res.flags).toContain('unit_match_below_threshold');
  });

  it('quarantines boards exceeding max_board_size via the board-size overflow guard', async () => {
    const mapping = parseFoiaMappingYaml(SAMPLE_YAML); // max_board_size: 5
    const lines = [
      'Jurisdiction,CountyName,Position,SeatNum,OfficialName,PartyAffil,TermStart,TermEnd,Updated',
      // 7 trustees on Cedar Township (Boone) -> overflows max_board_size 5!
      'Cedar Township,Boone,Trustee,,Alpha One,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Beta Two,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Gamma Three,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Delta Four,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Epsilon Five,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Zeta Six,,2025-01-01,2028-12-31,2026-11-20',
      'Cedar Township,Boone,Trustee,,Eta Seven,,2025-01-01,2028-12-31,2026-11-20',
      // 2 trustees on Oak Grove Township -> clean!
      'Oak Grove Township,Boone,Trustee,,Theta Eight,,2025-01-01,2028-12-31,2026-11-20',
      'Oak Grove Township,Boone,Trustee,,Iota Nine,,2025-01-01,2028-12-31,2026-11-20',
    ];

    const res = await ingestFoiaCsv(lines.join('\n'), {
      mapping,
      catalog: CATALOG,
      today: '2026-12-20',
    });

    expect(res.flagged).toBe(true);
    expect(res.flags).toContain('board_size_overflow');
    expect(res.overflowedBoards).toEqual([
      {
        unit: 'Cedar Township',
        matchedPid6: '291001',
        office: 'Trustee',
        holderCount: 7,
        maxAllowed: 5,
      },
    ]);
    // Overflowed Cedar Township board quarantined; clean Oak Grove Township board preserved.
    expect(res.rows).toHaveLength(2);
    expect(res.rows.every((r) => r.unit.name === 'Oak Grove Township')).toBe(true);
  });

  it('produces a deterministic 30-row verification sample and ingests XLSX FOIA workbooks cleanly', async () => {
    const bigCatalog: FoiaCatalogUnit[] = [];
    const sheetRows: (string | null)[][] = [
      ['Jurisdiction', 'CountyName', 'Position', 'OfficialName', 'TermEnd', 'Email'],
    ];
    for (let i = 1; i <= 60; i += 1) {
      const unitName = `Rural District ${String(i)}`;
      bigCatalog.push({
        pid6: `29${String(2000 + i)}`,
        name: unitName,
        kind: 'special_district',
        county: 'Boone',
      });
      const last = `Member${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + ((i * 3) % 26))}`;
      sheetRows.push([
        unitName,
        'Boone',
        'Director',
        `Jordan ${last}`,
        '2028-12-31',
        `j${String(i)}@private.example.test`,
      ]);
    }

    const xlsxBytes = await writeXlsx([{ name: 'FOIA_Roster', rows: sheetRows }]);
    const mapping = validateFoiaMapping({
      source_key: 'foia-mo-xlsx-2026',
      state: 'MO',
      source_url: 'https://auditor.mo.gov/public-records/request-2026-099',
      format: 'xlsx',
      sheet: 'FOIA_Roster',
      default_unit_kind: 'special_district',
      as_of: '2026-11-25',
      non_commercial_restricted: false,
      columns: {
        Jurisdiction: 'unit',
        CountyName: 'county',
        Position: 'office',
        OfficialName: 'name',
        TermEnd: 'term_end',
      },
      pii_drop_columns: ['Email'],
    });

    const resA = ingestFoiaXlsx(xlsxBytes, { mapping, catalog: bigCatalog, today: '2026-12-20' });
    const resB = ingestFoiaXlsx(xlsxBytes, { mapping, catalog: bigCatalog, today: '2026-12-20' });

    expect(resA.rows).toHaveLength(60);
    expect(resA.unitMatchGate.passed).toBe(true);
    expect(resA.verificationSample).toHaveLength(30);
    expect(resA.verificationSample).toEqual(resB.verificationSample);
    expect(resA.verificationSample[0]?.index).toBe(0);
    expect(resA.verificationSample[29]?.index).toBe(59);
    expect(JSON.stringify(resA.verificationSample)).not.toContain('private.example.test');
  });
});
