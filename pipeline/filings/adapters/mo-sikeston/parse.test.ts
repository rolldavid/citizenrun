import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeRef } from '../../../bundle/testing/rows.ts';
import { loadSpecialElections } from '../../../lib/data-files.ts';
import { buildSpecialElections } from '../../../stages/expand/special-elections.ts';
import { MO_SIKESTON_PRIMARY_DATE, parseSikestonPrimaryBallotText } from './parse.ts';

// Verbatim text layer of Scott County's official February 2, 2027 Publication Ballot PDF.
const SIKESTON_BALLOT_TEXT = `
NOTICE OF ELECTION
Notice is hereby given that a Primary Election will be held in the County of Scott on Tuesday, February 2, 2027 as certified to
this office by the participating entities of Scott County. The ballot for the Election shall be in substantially the following form.
SAMPLE BALLOT
PRIMARY ELECTION
TUESDAY, FEBRUARY 2, 2027
SCOTT COUNTY, MISSOURI
CITY OF SIKESTON
FOR MAYOR
THREE YEAR TERM
Vote For TWO
MATTHEW DRAKE
JOHN H. TURNER
CEDRICA RODGERS
MICHAEL K. HARRIS, SR.
FOR COUNCILMAN WARD 3
THREE YEAR TERM
Vote For TWO
ABBIGAIL COOPER
TOWANDA LANE LIGGINS
KENDY EBERHARD
`;

describe('Sikeston, MO February 2, 2027 municipal primary ballot', () => {
  it('parses all 7 qualified candidates and matches both kind: primary contests from data/special-elections.yaml', async () => {
    const parsed = parseSikestonPrimaryBallotText(SIKESTON_BALLOT_TEXT);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(7);

    for (const item of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(item.row)).toEqual(item.row);
      expect(item.row.status).toBe('qualified');
      expect(item.row.election_date).toBe(MO_SIKESTON_PRIMARY_DATE);
      expect(item.electionKind).toBe('primary');
    }

    expect(
      parsed.rows.filter((r) => r.officeHint === 'mo-sikeston-city-mayor').map((r) => r.row.name),
    ).toEqual(['Matthew Drake', 'John H. Turner', 'Cedrica Rodgers', 'Michael K. Harris, Sr.']);

    expect(
      parsed.rows
        .filter((r) => r.officeHint === 'mo-sikeston-city-council-or-board-of-aldermen')
        .map((r) => r.row.name),
    ).toEqual(['Abbigail Cooper', 'Towanda Lane Liggins', 'Kendy Eberhard']);

    // Verify all 7 candidates match the two kind: 'primary' contests built from data/special-elections.yaml,
    // and both entries keep seats: 1 ("Vote For TWO" advances top two, NOT two seats).
    const entries = await loadSpecialElections();
    const sikestonEntries = entries.filter((e) => e.id.startsWith('mo-2027-sikeston-'));
    expect(sikestonEntries).toHaveLength(2);
    for (const entry of sikestonEntries) {
      expect(entry.kind).toBe('primary');
      expect(entry.seats).toBe(1);
      expect(entry.elects_outright).toBe(false);
    }

    const mayorRef = officeRef('mo-sikeston-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:168901',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:2967790',
    });
    const councilRef = officeRef('mo-sikeston-city-council-or-board-of-aldermen', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:168901',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:2967790',
    });

    const built = buildSpecialElections({
      state: 'MO',
      entries: sikestonEntries,
      refs: [mayorRef, councilRef],
      offices: [
        { slug: mayorRef.slug, title: 'Sikeston Mayor' },
        { slug: councilRef.slug, title: 'Sikeston Council or Board of Aldermen' },
      ],
      units: [{ key: 'census:168901', name: 'Sikeston city', kind: 'city' }],
      existingElections: [],
    });
    expect(built.matched).toBe(2);
    expect(built.unmatched).toBe(0);
    expect(built.elections.map((e) => [e.source_key, e.kind, e.elects_outright])).toEqual([
      ['mo-sikeston-city-mayor|2027-02-02|primary|', 'primary', false],
      ['mo-sikeston-city-council-or-board-of-aldermen|2027-02-02|primary|', 'primary', false],
    ]);

    const contestKeys = new Set(
      built.elections.map((e) => `${e.office_key}|${e.election_date}|${e.kind}`),
    );
    for (const candidate of parsed.rows) {
      const candidateContestKey = `${candidate.officeHint ?? ''}|${candidate.row.election_date}|${candidate.electionKind}`;
      expect(contestKeys.has(candidateContestKey)).toBe(true);
    }
  });
});
