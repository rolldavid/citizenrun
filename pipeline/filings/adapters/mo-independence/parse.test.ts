import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeRef } from '../../../bundle/testing/rows.ts';
import { loadSpecialElections } from '../../../lib/data-files.ts';
import { buildSpecialElections } from '../../../stages/expand/special-elections.ts';
import {
  MO_INDEPENDENCE_OFFICE_SLUG,
  MO_INDEPENDENCE_PRIMARY_DATE,
  parseIndependencePrimaryNoticeText,
} from './parse.ts';

// Verbatim text layer of Jackson County Board of Election Commissioners' official February 2, 2027
// Special Primary Election notice (02.02.27-Notice-of-Election-fixed.pdf, sealed November 24, 2026).
const INDEPENDENCE_PRIMARY_NOTICE_TEXT = `
STATE OF MISSOURI
CITY OF INDEPENDENCE
SPECIAL PRIMARY ELECTION
TUESDAY, FEBRUARY 2, 2027
THIS NOTICE IS BEING PUBLISHED IN ACCORDANCE WITH
MISSOURI REVISED STATUTE 115.127 AND OTHER APPLICABLE STATE STATUTES
SPECIAL PRIMARY ELECTION
CITY OF INDEPENDENCE, MO
TUESDAY, FEBRUARY 2, 2027
Notice is hereby given to the registered qualified voters of the 1st District of the City of Independence that the City
Council has called for an election to be held on Tuesday, February 2, 2027. The polls will be open between the hours
of 6:00 A.M. and 7:00 P.M. The official ballot will be substantially in the following form.
COUNCILMEMBER - DISTRICT 1 (UNEXPIRED)
(VOTE FOR ONE)
TONY SOMMER
GREGORY KERRY “GK” CALLAHAN
ERIK LAIRD
LEIGH PHILLIPS
IN WITNESS WHEREOF, the Jackson County Board of Election Commissioners has caused its name to be
hereunto signed, and the official seal affixed this 24th day of November, 2026.
`;

describe('Independence, MO February 2, 2027 special primary notice', () => {
  it('parses all 4 certified candidates and matches the February 2 special primary row in data/special-elections.yaml', async () => {
    const parsed = parseIndependencePrimaryNoticeText(INDEPENDENCE_PRIMARY_NOTICE_TEXT);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(4);

    for (const item of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(item.row)).toEqual(item.row);
      expect(item.row.status).toBe('qualified');
      expect(item.row.election_date).toBe(MO_INDEPENDENCE_PRIMARY_DATE);
      expect(item.officeHint).toBe(MO_INDEPENDENCE_OFFICE_SLUG);
      expect(item.electionKind).toBe('special');
    }

    expect(parsed.rows.map((r) => r.row.name)).toEqual([
      'Tony Sommer',
      'Gregory Kerry "GK" Callahan',
      'Erik Laird',
      'Leigh Phillips',
    ]);

    const entries = await loadSpecialElections();
    const primaryEntry = entries.find((e) => e.id === 'mo-2027-independence-council-d1-primary');
    expect(primaryEntry).toBeDefined();
    expect(primaryEntry?.election_date).toBe('2027-02-02');
    expect(primaryEntry?.seats).toBe(1);
    expect(primaryEntry?.elects_outright).toBe(false);

    const independenceD1 = officeRef(MO_INDEPENDENCE_OFFICE_SLUG, {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:129515',
      jurisdiction_kind: 'city',
      district_key: 'ward:2935000:district-1',
    });

    const built = buildSpecialElections({
      state: 'MO',
      entries,
      refs: [independenceD1],
      offices: [{ slug: independenceD1.slug, title: 'Independence City Council, District 1' }],
      units: [{ key: 'census:129515', name: 'Independence city', kind: 'city' }],
      existingElections: [],
    });
    expect(built.elections.map((e) => [e.office_key, e.election_date, e.elects_outright])).toEqual([
      [MO_INDEPENDENCE_OFFICE_SLUG, '2027-04-06', true],
      [MO_INDEPENDENCE_OFFICE_SLUG, '2027-02-02', false],
    ]);
  });

  it('rejects notices missing Independence or the February 2, 2027 election date', () => {
    expect(() => parseIndependencePrimaryNoticeText('CITY OF SIKESTON FEBRUARY 2, 2027')).toThrow();
    expect(() =>
      parseIndependencePrimaryNoticeText('CITY OF INDEPENDENCE APRIL 6, 2027'),
    ).toThrow();
  });
});
