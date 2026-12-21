import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
} from '../../types.ts';

// Section 23-15-299 bars earlier payment. The Secretary of State separately
// publishes when candidates can qualify in the offices. Do not roll openings
// generally, or extend this calendar to other cycles or petition-only routes.
function covered(office: OfficeRef, contest: ContestRef): boolean {
  if (office.state !== 'MS') return false;
  const county =
    office.jurisdictionKind === 'county' &&
    office.schedule === 'ms_county_general' &&
    office.trackSet === 'ms_county_partisan';
  const state =
    office.jurisdictionKind === 'state' &&
    ['ms_state', 'ms_state_district', 'ms_legislature'].includes(office.schedule) &&
    office.trackSet === 'ms_partisan';
  if (!county && !state) return false;
  const primary =
    contest.kind === 'primary' &&
    contest.date === '2027-08-03' &&
    (contest.party === 'democratic' || contest.party === 'republican');
  const general =
    contest.kind === 'general' && contest.date === '2027-11-02' && contest.party === null;
  return primary || general;
}

function calendar(day: string, provision: string, quote: string): Citation {
  return {
    citation: `Mississippi Secretary of State, 2027 Elections Calendar, ${day} (${provision})`,
    sourceUrl:
      'https://www.sos.ms.gov/content/documents/elections/2027%20Elections%20Calendar%20final.12.9.2026.pdf',
    quote,
    validFrom: '2027-01-01',
    validTo: '2027-12-31',
  };
}

// Require agreement with the legal deadline. The candidate deadline precedes
// the separate statutory deadline for committee submissions.
export function publishedQualifying(
  office: OfficeRef,
  contest: ContestRef,
  deadline: IsoDate,
): { opensOn: Computed<IsoDate>; close: Citation } | null {
  if (!covered(office, contest) || deadline !== '2027-02-01') return null;
  return {
    opensOn: {
      value: '2027-01-04',
      citation: calendar(
        'January 4',
        'Miss. Code Ann. §§ 23-15-299, 23-15-359',
        '4th Qualifying Period Begins: First day candidates may qualify for Statewide, State District, Legislative, County and County District Offices in the respective office(s).',
      ),
    },
    close: calendar(
      'February 1',
      'Miss. Code Ann. §§ 23-15-299(3), 23-15-299(4)(b), 23-15-359(3)',
      'FEBRUARY 1st Qualifying Deadline, 5:00 p.m.: Party Primary and independent candidates for State, State District, Legislative, County and County District Offices.',
    ),
  };
}

// Retain the statutory cycle and office applicability. Only the dates already
// computed for these exact contests receive the publisher's calendar evidence.
export function withPublishedDay(office: OfficeRef, contest: ContestOut): ContestOut {
  if (!covered(office, contest)) return contest;
  const dateCitation =
    contest.kind === 'primary'
      ? calendar(
          'August 3',
          contest.dateCitation.citation,
          '3rd Primary Election Day for Statewide, State District, Legislative, County and County District Offices. Polls open from 7 a.m. - 7 p.m.',
        )
      : calendar(
          'November 2',
          contest.dateCitation.citation,
          '2nd General Election Day and Regular Special Election Day. Polls open from 7 a.m. - 7 p.m.',
        );
  return { ...contest, dateCitation };
}
