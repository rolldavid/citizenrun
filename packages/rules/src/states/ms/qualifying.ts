import type { Computed, ContestRef, IsoDate, OfficeRef } from '../../types.ts';

// Section 23-15-299 bars earlier payment. The Secretary of State separately
// publishes when candidates can qualify in the offices. Do not roll openings
// generally, or extend this calendar to other cycles or petition-only routes.
export function publishedQualifyingStart(
  office: OfficeRef,
  contest: ContestRef,
): Computed<IsoDate> | null {
  if (office.state !== 'MS') return null;
  const county =
    office.jurisdictionKind === 'county' &&
    office.schedule === 'ms_county_general' &&
    office.trackSet === 'ms_county_partisan';
  const state =
    office.jurisdictionKind === 'state' &&
    ['ms_state', 'ms_state_district', 'ms_legislature'].includes(office.schedule) &&
    office.trackSet === 'ms_partisan';
  if (!county && !state) return null;
  const primary =
    contest.kind === 'primary' &&
    contest.date === '2027-08-03' &&
    (contest.party === 'democratic' || contest.party === 'republican');
  const general =
    contest.kind === 'general' && contest.date === '2027-11-02' && contest.party === null;
  if (!primary && !general) return null;
  return {
    value: '2027-01-04',
    citation: {
      citation:
        'Mississippi Secretary of State, 2027 Elections Calendar, January 4 (Miss. Code Ann. §§ 23-15-299, 23-15-359)',
      sourceUrl:
        'https://www.sos.ms.gov/content/documents/elections/2027%20Elections%20Calendar%20final.12.9.2026.pdf',
      quote:
        '4th Qualifying Period Begins: First day candidates may qualify for Statewide, State District, Legislative, County and County District Offices in the respective office(s).',
      validFrom: '2027-01-01',
      validTo: '2027-12-31',
    },
  };
}
