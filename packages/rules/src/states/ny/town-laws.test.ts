import { describe, expect, it } from 'vitest';
import { NY_TOWN_OFFICE_LAWS, nyTownOfficeLaw, nyTownOfficeOverride } from './town-laws.ts';

describe('New York town local laws', () => {
  it('loads all 164 verified local laws across 103 towns with valid citations and URLs', () => {
    expect(NY_TOWN_OFFICE_LAWS.size).toBe(164);
    const appointed = [...NY_TOWN_OFFICE_LAWS.values()].filter((law) => law.kind === 'appointed');
    const fourYear = [...NY_TOWN_OFFICE_LAWS.values()].filter((law) => law.kind === 'four_year');
    expect(appointed).toHaveLength(32);
    expect(fourYear).toHaveLength(132);
    expect(new Set([...NY_TOWN_OFFICE_LAWS.values()].map((law) => law.unitKey)).size).toBe(103);
    for (const law of NY_TOWN_OFFICE_LAWS.values()) {
      expect(law.unitKey).toMatch(/^census:\d{6}$/);
      expect(law.effectiveOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(law.filedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(law.sourceUrl).toMatch(/^https:\/\/itswebny\.widen\.net\//);
      expect(law.citation.length).toBeGreaterThan(10);
      expect(law.quote.length).toBeGreaterThan(10);
    }
  });

  it('excludes salary-only amendments that do not alter term length', () => {
    // Oyster Bay Local Law 2 of 2024 amends salary only.
    expect(nyTownOfficeLaw('census:170896', 'town-clerk')).toBeNull();
  });

  it('activates appointed conversions strictly on their effective date', () => {
    // Santa Clara LL 2/2026 abolishes elected Town Clerk at 11:59 PM on 2026-12-31 -> effective 2027-01-01.
    expect(nyTownOfficeOverride('census:131355', 'town-clerk', '2026-12-31')).toBeNull();
    expect(nyTownOfficeOverride('census:131355', 'town-clerk', '2027-01-01')).toMatchObject({
      kind: 'appointed',
      termYears: null,
    });

    // Smithville LL 1/2026 took effect on filing 2026-11-13 after Nov 3, 2026 approval.
    expect(nyTownOfficeOverride('census:139370', 'town-clerk', '2026-11-12')).toBeNull();
    expect(nyTownOfficeOverride('census:139370', 'town-clerk', '2026-11-13')).toMatchObject({
      kind: 'appointed',
      termYears: null,
    });

    // Romulus LL 1/2025 takes effect 2028-01-01.
    expect(nyTownOfficeOverride('census:171006', 'town-clerk', '2027-12-31')).toBeNull();
    expect(nyTownOfficeOverride('census:171006', 'town-clerk', '2028-01-01')).toMatchObject({
      kind: 'appointed',
      termYears: null,
    });
  });

  it('applies four-year term laws according to their filed election cycle and effective date', () => {
    // Western LL 2/2026 and DeRuyter LL 2/2026 apply to the 2026 election (effective 2027-01-01).
    expect(nyTownOfficeOverride('census:170911', 'town-supervisor', '2026-12-26')).toMatchObject({
      kind: 'four_year',
      termYears: 4,
    });
    expect(
      nyTownOfficeOverride('census:131380', 'town-highway-superintendent', '2026-12-26'),
    ).toMatchObject({
      kind: 'four_year',
      termYears: 4,
    });

    // Virgil LL 3/2026 keeps 2026 at two years and starts four-year terms on 2029-01-01.
    expect(nyTownOfficeOverride('census:170782', 'town-supervisor', '2026-12-26')).toBeNull();
    expect(nyTownOfficeOverride('census:170782', 'town-supervisor', '2029-01-01')).toMatchObject({
      kind: 'four_year',
      termYears: 4,
    });
  });
});
