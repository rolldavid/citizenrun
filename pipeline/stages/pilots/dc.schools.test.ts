// The District of Columbia's school and education boards fragment (D-950, D-951): checked alone and
// read against the family's rules part. Every expected value below is written by hand from the
// fragment and the cited sections. Only this family's entries are asserted on.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SBOE_AT_LARGE_KEY, SBOE_CYCLES, dcSchoolsPart } from '@citizenrun/rules/states/dc/schools';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkFragment } from '../../templates/fragments.ts';
import { fragmentTemplateForTest } from '../../templates/testing.ts';
import type { FragmentTemplate } from '../../templates/testing.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';

const FRAGMENT = join(repoRoot(), 'data', 'templates', 'dc', 'schools.yaml');

const WARDS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const WARD_KEYS = WARDS.map((ward) => `state-board-of-education-ward-${String(ward)}`);

let fragment: FragmentTemplate;

beforeAll(async () => {
  fragment = await fragmentTemplateForTest(FRAGMENT);
});

describe('DC school and education boards', () => {
  it('the fragment checks alone', async () => {
    const { officeTypeIds } = await loadReferenceIds(repoRoot());
    const result = checkFragment(
      await readFile(FRAGMENT, 'utf8'),
      'schools',
      { officeTypeIds },
      { state: 'DC' },
    );
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  it("the part's ids are the ones the fragment names", () => {
    const named = templateOfficeEntries(fragment.template)
      .filter(({ entry }) => entry.office_type === 'state-education-board')
      .map(({ entry }) => [entry.key, entry.schedule, entry.track_set]);
    expect(named).toEqual(
      [...WARD_KEYS, SBOE_AT_LARGE_KEY].map((key) => [
        key,
        'dc_school_sboe',
        'dc_school_nonpartisan',
      ]),
    );
    expect(dcSchoolsPart.schedules).toEqual(['dc_school_sboe']);
    expect(dcSchoolsPart.trackSets).toEqual(['dc_school_nonpartisan']);
    // Every seat of the fragment has a cited cycle in the part, and the part names no other seat.
    expect(Object.keys(SBOE_CYCLES).sort()).toEqual([...WARD_KEYS, SBOE_AT_LARGE_KEY].sort());
  });

  it('the school system and the University are not elected', () => {
    const schools = fragment.template.government_types.find((t) => t.key === 'school-district');
    expect(schools?.kind).toBe('school_district');
    expect(schools?.school_levels).toEqual(['03 - ELEMENTARY AND SECONDARY']);
    expect(schools?.elected.value).toBe(false);
    expect(schools?.elected.citation).toBe('D.C. Code § 38-172(a)');
    expect(schools?.offices).toEqual([]);
    const university = fragment.template.government_types.find((t) => t.key === 'university');
    expect(university?.school_levels).toEqual(['04 - POST-SECONDARY']);
    expect(university?.elected.value).toBe(false);
    expect(university?.elected.citation).toBe('D.C. Code § 38-1202.01(c)(1)');
    expect(university?.offices).toEqual([]);
  });

  it("the ward members extend the District's city type", () => {
    // The full city entry is the municipal family's; the test stubs it.
    expect(fragment.stubbed).toContain('government_types:city');
    const city = fragment.template.government_types.find((t) => t.key === 'city');
    expect(city?.kind).toBe('city');
    const wards = (city?.offices ?? []).filter((o) => o.office_type === 'state-education-board');
    expect(
      wards.map((o) => [
        o.key,
        o.title,
        o.seats.arrangement,
        o.seats.district_count?.value,
        o.seats.label_pattern,
        o.partisan?.value,
        o.term_years?.value,
      ]),
    ).toEqual(
      WARDS.map((ward) => [
        `state-board-of-education-ward-${String(ward)}`,
        'State Board of Education, {label}',
        'by_district',
        1,
        `Ward ${String(ward)}`,
        false,
        4,
      ]),
    );
    for (const office of wards) {
      expect(office.body_size?.value, office.key).toBe(9);
      expect(office.seats.district_count?.citation, office.key).toBe('D.C. Code § 38-2651(b)');
      expect(office.term_start?.value, office.key).toEqual({
        month: 1,
        day: 2,
        nth_weekday: null,
        year_offset: 1,
      });
    }
  });

  it('the at-large member is a statewide entry', () => {
    const own = fragment.template.statewide.filter(
      (o) => o.office_type === 'state-education-board',
    );
    expect(
      own.map((o) => [
        o.key,
        o.title,
        o.seats.arrangement,
        o.seats.count?.value,
        o.wikidata_position,
        o.roster_url,
      ]),
    ).toEqual([
      [
        SBOE_AT_LARGE_KEY,
        'State Board of Education, At-large Member',
        'at_large',
        1,
        'Q23134660',
        'https://sboe.dc.gov/page/board-biographies',
      ],
    ]);
  });
});
