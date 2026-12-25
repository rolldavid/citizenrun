// Ohio municipal ballot-type guard and Franklin County 2027 Primary Schedule overrides.
// Only the 41 Ohio places confirmed from official 2023/2025 county results to print party labels
// receive partisan primary and independent routes (R.C. 3513.01(B)); all other cities and larger
// villages receive a nonpartisan general filing window across all years, preserving write-ins.
// Franklin County Board of Elections, 2027 Primary Schedule:
// https://www.vote.franklincountyohio.gov/getmedia/fa98e7a3-6a24-4a58-af62-6dd0e918ff4e/2027-Primary-Schedule
import { daysBefore, openingNotSet } from '@citizenrun/rules';
import type { Citation, SignatureRule, TrackOut } from '@citizenrun/rules';
import { OHIO_PARTISAN_PLACES } from '@citizenrun/rules/states/oh/municipal-ballot';
import type { BElection } from '@citizenrun/shared';
import type { OfficeRefRow } from '../shared/office-ref.ts';

const PRIMARY_2027 =
  'https://www.vote.franklincountyohio.gov/getmedia/fa98e7a3-6a24-4a58-af62-6dd0e918ff4e/2027-Primary-Schedule';
const ORC_3513_01 = 'https://codes.ohio.gov/ohio-revised-code/section-3513.01';
const COLUMBUS_SCHOOL_SLUG = 'oh-columbus-city-school-district-board-of-education';

const NONPARTISAN_PLACE_CITATION: Citation = {
  citation: 'R.C. 3513.01(B); R.C. 3513.251 (nonpartisan municipal nominating petition)',
  sourceUrl: ORC_3513_01,
  quote:
    'Municipal nominating petitions generally close 90 days before the November general election (4 August in 2027), but charter cities holding a nonpartisan primary may close as early as 90 days before the May primary (3 February in 2027). Confirm local charter rules with the county board of elections.',
  validFrom: '2010-07-02',
  validTo: null,
};

const WHITEHALL_PRIMARY_TEMPLATES = new Set([
  'city-mayor',
  'city-director-of-law',
  'city-council-president',
  'city-council-at-large',
]);

type FranklinPrimarySpec = {
  readonly label: string;
  readonly signatures: SignatureRule;
  readonly feeCents: number | null;
  readonly quote: string;
};

function franklinPrimary2027Spec(ref: OfficeRefRow): FranklinPrimarySpec | null {
  if (
    ref.jurisdiction_kind === 'school_district' &&
    ref.slug === COLUMBUS_SCHOOL_SLUG &&
    ref.office_type_id === 'school-board'
  ) {
    return {
      label: 'Columbus City School District',
      signatures: { kind: 'range', min: 300, max: 900 },
      feeCents: 3000,
      quote:
        'Columbus City School District: primary filing closes February 3, 2027 at 4:00 p.m.; 300 to 900 valid signatures; $30.00 filing fee',
    };
  }
  if (ref.jurisdiction_kind !== 'city') return null;
  if (
    ref.jurisdiction_key === 'census:172409' &&
    ref.district_key === 'tiger:place:3908532' &&
    (ref.template_key === 'village-council' || ref.template_key === 'village-mayor')
  ) {
    return {
      label: 'Brice',
      signatures: { kind: 'range', min: 10, max: 30 },
      feeCents: 3000,
      quote:
        'Brice: nonpartisan primary filing closes February 3, 2027 at 4:00 p.m.; 10 to 30 valid signatures; $30.00 filing fee',
    };
  }
  if (
    ref.jurisdiction_key === 'census:209054' &&
    ref.district_key === 'tiger:place:3984742' &&
    ref.template_key !== null &&
    WHITEHALL_PRIMARY_TEMPLATES.has(ref.template_key)
  ) {
    return {
      label: 'Whitehall',
      signatures: { kind: 'fixed', count: 30 },
      feeCents: null,
      quote:
        'Whitehall: nonpartisan primary filing closes February 3, 2027 at 4:00 p.m.; at least 30 valid signatures',
    };
  }
  if (ref.jurisdiction_key === 'census:209050' && ref.template_key === 'city-mayor') {
    return {
      label: 'Columbus Mayor',
      signatures: { kind: 'fixed', count: 1000 },
      feeCents: 4500,
      quote:
        'Columbus Mayor: nonpartisan primary filing closes February 3, 2027 at 4:00 p.m.; at least 1,000 valid signatures; $45.00 filing fee',
    };
  }
  if (ref.jurisdiction_key === 'census:172402' && ref.template_key === 'city-mayor') {
    return {
      label: 'Gahanna Mayor',
      signatures: { kind: 'range', min: 50, max: 100 },
      feeCents: null,
      quote:
        'Gahanna Mayor: nonpartisan primary filing closes February 3, 2027 at 4:00 p.m.; 50 to 100 valid signatures',
    };
  }
  return null;
}

export type MunicipalReview =
  | 'conflict'
  | 'write_in_only'
  | 'nonpartisan_place'
  | 'partisan_place'
  | 'franklin_primary_2027'
  | 'Hilliard'
  | 'Reynoldsburg';

export function ohioMunicipalReview(
  ref: OfficeRefRow,
  election: BElection,
): MunicipalReview | null {
  if (ref.origin !== 's04-expand' || ref.slug !== election.office_key) return null;

  // Columbus City School District files for a nonpartisan primary closing 3 Feb 2027.
  if (
    ref.jurisdiction_kind === 'school_district' &&
    ref.slug === COLUMBUS_SCHOOL_SLUG &&
    ref.office_type_id === 'school-board' &&
    ref.schedule === 'oh_school' &&
    ref.track_set === 'oh_nonpartisan'
  ) {
    if (
      election.kind === 'general' &&
      election.election_date === '2027-11-02' &&
      election.party === null
    ) {
      return 'franklin_primary_2027';
    }
    return null;
  }

  if (ref.jurisdiction_kind !== 'city') return null;

  const is2027Primary = election.kind === 'primary' && election.election_date === '2027-05-04';
  const is2027General = election.kind === 'general' && election.election_date === '2027-11-02';

  // Brice (village under 2,000): Franklin County 2027 Primary Schedule closes 3 Feb 2027.
  if (
    ref.schedule === 'oh_municipal_general' &&
    ref.track_set === 'oh_nonpartisan' &&
    ref.jurisdiction_key === 'census:172409' &&
    (ref.template_key === 'village-council' || ref.template_key === 'village-mayor')
  ) {
    if (!is2027Primary && !is2027General) return null;
    return is2027General && election.party === null && ref.district_key === 'tiger:place:3908532'
      ? 'franklin_primary_2027'
      : 'conflict';
  }

  if (ref.schedule !== 'oh_municipal_primary' || ref.track_set !== 'oh_partisan') return null;
  if (election.kind !== 'primary' && election.kind !== 'general') return null;

  // Franklin County 2027 Primary Schedule nonpartisan primary offices (Whitehall, Columbus, Gahanna).
  if (franklinPrimary2027Spec(ref) !== null) {
    if (is2027General && election.party === null) return 'franklin_primary_2027';
    if (election.kind === 'primary') return 'conflict';
  }

  // Confirmed partisan places (41 Ohio cities and villages with party affiliations on ballots).
  if (OHIO_PARTISAN_PLACES.has(ref.jurisdiction_key)) {
    if (ref.partisan === false) return 'conflict';
    const president =
      (ref.template_key === 'city-council-president' ||
        ref.template_key === 'reynoldsburg-council-president') &&
      ref.office_type_id === 'city-officer';
    const council =
      ref.office_type_id === 'city-council' &&
      (ref.template_key === 'city-council-at-large' ||
        ref.template_key === 'hilliard-council-at-large' ||
        ref.template_key === 'reynoldsburg-council-at-large' ||
        ref.template_key === 'reynoldsburg-council-ward' ||
        /^city-council-\d+-wards$/.test(ref.template_key ?? ''));
    const regular2027 =
      (is2027Primary && (election.party === 'republican' || election.party === 'democratic')) ||
      (is2027General && election.party === null);

    if (ref.jurisdiction_key === 'census:209051' && (is2027Primary || is2027General)) {
      if (council || president) {
        return regular2027 &&
          (ref.template_key === 'city-council-at-large' ||
            ref.template_key === 'hilliard-council-at-large') &&
          ref.district_key === 'tiger:place:3935476'
          ? 'Hilliard'
          : 'conflict';
      }
      return 'partisan_place';
    }
    if (ref.jurisdiction_key === 'census:172406' && (is2027Primary || is2027General)) {
      if (council || president) {
        const ward =
          council &&
          ['city-council-7-wards', 'city-council-4-wards', 'reynoldsburg-council-ward'].includes(
            ref.template_key ?? '',
          ) &&
          /^(?:parent_fallback:census:172406|ward:3966390):ward-[1-4]$/.test(ref.district_key);
        return regular2027 &&
          ref.seats === 1 &&
          ((president && ref.district_key === 'tiger:place:3966390') || ward)
          ? 'Reynoldsburg'
          : 'conflict';
      }
      return 'partisan_place';
    }
    return 'partisan_place';
  }

  // Nonpartisan and unverified Ohio places (all years, all municipal offices):
  // never show party primaries; show a nonpartisan filing window on the general election.
  if (election.kind === 'primary') return 'conflict';
  return election.party === null ? 'nonpartisan_place' : 'conflict';
}

function nonpartisanPlaceTrack(electionDate: string): TrackOut {
  const due = {
    value: daysBefore(electionDate, 90),
    citation: NONPARTISAN_PLACE_CITATION,
  };
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(NONPARTISAN_PLACE_CITATION, '2026-12-25', [
      'R.C. 3513.01(B)',
      'R.C. 3513.251',
    ]),
    closesOn: due,
    closesTime: { value: '16:00', citation: NONPARTISAN_PLACE_CITATION },
    petitionOpens: null,
    petitionDue: due,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: {
      value:
        'the county board of elections (confirm charter deadline: papers may close as early as 3 February, usually 4 August)',
      citation: NONPARTISAN_PLACE_CITATION,
    },
    withdrawalDeadline: null,
  };
}

function franklinPrimary2027Track(spec: FranklinPrimarySpec): TrackOut {
  const citation: Citation = {
    citation: `Franklin County Board of Elections, 2027 Primary Schedule, ${spec.label}`,
    sourceUrl: PRIMARY_2027,
    quote: spec.quote,
    validFrom: '2027-01-01',
    validTo: '2027-12-31',
  };
  const due = { value: '2027-02-03', citation };
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(citation, '2026-12-25', [citation.citation]),
    closesOn: due,
    closesTime: { value: '16:00', citation },
    petitionOpens: null,
    petitionDue: due,
    fee:
      spec.feeCents === null ? null : { value: { kind: 'fixed', cents: spec.feeCents }, citation },
    signatures: { value: spec.signatures, citation },
    alternatives: [],
    whereToFile: { value: 'Franklin County Board of Elections', citation },
    withdrawalDeadline: null,
  };
}

/** Applies the Ohio municipal ballot-type guard and Franklin County 2027 primary schedule facts. */
export function reviewedMunicipalTrack(
  review: MunicipalReview,
  out: TrackOut,
  ref?: OfficeRefRow,
  election?: BElection,
): TrackOut | null {
  if (review === 'conflict' || (review === 'write_in_only' && out.track !== 'write_in')) {
    return null;
  }
  if (review === 'partisan_place') return out;
  if (review === 'nonpartisan_place') {
    if (out.track === 'write_in') return out;
    if (out.track !== 'independent' || election === undefined) return null;
    return nonpartisanPlaceTrack(election.election_date);
  }
  if (review === 'franklin_primary_2027') {
    if (out.track === 'write_in') return out;
    if (out.track !== 'nonpartisan' && out.track !== 'independent') return null;
    const spec = ref === undefined ? null : franklinPrimary2027Spec(ref);
    return spec === null ? null : franklinPrimary2027Track(spec);
  }
  if (
    (review !== 'Hilliard' && review !== 'Reynoldsburg') ||
    (out.track !== 'party_primary' && out.track !== 'independent')
  ) {
    return out;
  }
  return {
    ...out,
    fee: {
      value: { kind: 'fixed', cents: 4500 },
      citation: {
        citation: `Franklin County Board of Elections, 2027 Primary Schedule, p. 2, ${review} (${out.track === 'independent' ? 'independent' : 'partisan primary'})`,
        sourceUrl: PRIMARY_2027,
        quote: '$45.00 ($20.00 petition fee and $25.00 OEC fee)',
        validFrom: '2027-01-01',
        validTo: '2027-12-31',
      },
    },
  };
}
