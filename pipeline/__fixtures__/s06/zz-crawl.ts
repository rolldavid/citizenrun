// Hand-written crawl inputs for the fixture state ZZ: a county and a city with websites, a village
// with a website and no office, the state jurisdiction, their offices, elections and filing tracks.
// Every value is written by hand; the sites live on `.test` hosts that never resolve.
import type { BElection, BFilingTrack, BJurisdiction, BOffice } from '@citizenrun/shared';
import type { CrawlInputs } from '../../crawlers/inputs.ts';
import type { PageIndexRow } from '../../extract/stage6-files.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import {
  COMMISSION,
  COMMISSION_REF,
  COUNCIL_1,
  COUNCIL_1_REF,
  SHERIFF,
  SHERIFF_REF,
  ZZ_ELECTIONS,
} from '../s05/zz-elections.ts';

/** A Monday: the commission's 2026 general is 155 days ahead. */
export const CRAWL_NOW = new Date('2026-06-01T12:00:00.000Z');

export const COUNTY_KEY = 'census:990001';
export const CITY_KEY = 'census:990002';
export const VILLAGE_KEY = 'census:990003';
export const STATE_KEY = 'state:ZZ';
export const TREASURER = 'zz-state-treasurer';

export const COUNTY_SITE = 'https://www.fixturecounty.test/';
export const CITY_SITE = 'https://www.fixturecity.test/';
export const VILLAGE_SITE = 'https://www.fixturevillage.test/';
export const CALENDAR_URL = 'https://elections.fixturestate.test/calendar';
export const ROSTER_URL = 'https://treasurer.fixturestate.test/officers';

const SOURCE = 'https://example.test/zz/code';
const CHECKED = '2026-05-30T00:00:00.000Z';

function jurisdiction(
  key: string,
  kind: BJurisdiction['kind'],
  name: string,
  population: number | null,
  website: string | null,
): BJurisdiction {
  return {
    source_key: key,
    kind,
    name,
    state: 'ZZ',
    census_id: null,
    parent_key: null,
    population,
    website,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  };
}

export const ZZ_JURISDICTIONS: readonly BJurisdiction[] = [
  jurisdiction(STATE_KEY, 'state', 'Fixture State', 5_000_000, null),
  jurisdiction(COUNTY_KEY, 'county', 'Fixture County', 90_000, COUNTY_SITE),
  jurisdiction(CITY_KEY, 'city', 'Fixture City', 40_000, CITY_SITE),
  jurisdiction(VILLAGE_KEY, 'township', 'Fixture Village', 800, VILLAGE_SITE),
];

function office(
  slug: string,
  jurisdictionKey: string,
  title: string,
  seats: number,
  officeType: string,
): BOffice {
  return {
    source_key: slug,
    slug,
    jurisdiction_key: jurisdictionKey,
    district_key: `fixture:${slug}`,
    office_type_id: officeType,
    title,
    placeholder: false,
    seats,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  };
}

export const ZZ_OFFICES: readonly BOffice[] = [
  office(COMMISSION, COUNTY_KEY, 'Fixture County Board of Commissioners', 5, 'county-commission'),
  office(SHERIFF, COUNTY_KEY, 'Fixture County Sheriff', 1, 'sheriff'),
  office(COUNCIL_1, CITY_KEY, 'Fixture City City Council District 1', 1, 'city-council'),
  office(TREASURER, STATE_KEY, 'State Treasurer', 1, 'state-treasurer'),
];

export const TREASURER_REF: OfficeRefRow = {
  ...SHERIFF_REF,
  slug: TREASURER,
  identity: 'state:ZZ|treasurer|tiger:state:99',
  template_key: 'treasurer',
  office_type_id: 'state-treasurer',
  jurisdiction_key: STATE_KEY,
  jurisdiction_kind: 'state',
  district_key: 'tiger:state:99',
  county_geoid: null,
};

export const ZZ_OFFICE_REFS: readonly OfficeRefRow[] = [
  COMMISSION_REF,
  SHERIFF_REF,
  COUNCIL_1_REF,
  TREASURER_REF,
];

const TREASURER_GENERAL: BElection = {
  source_key: `${TREASURER}|2026-11-03|general|`,
  office_key: TREASURER,
  election_date: '2026-11-03',
  kind: 'general',
  party: null,
  turnout_class: 'midterm_general',
  deadline_conflict: null,
  elects_outright: null,
  field_meta: {},
};

export const ZZ_CRAWL_ELECTIONS: readonly BElection[] = [
  ...ZZ_ELECTIONS.filter((e) => [COMMISSION, SHERIFF, COUNCIL_1].includes(e.office_key)),
  TREASURER_GENERAL,
];

function track(
  electionKey: string,
  kind: BFilingTrack['track'],
  opensOn: string | null,
  closesOn: string | null,
): BFilingTrack {
  return {
    source_key: `${electionKey}|${kind}`,
    election_key: electionKey,
    track: kind,
    opens_on: opensOn,
    closes_on: closesOn,
    closes_time: null,
    petition_opens: null,
    petition_due: null,
    fee_cents: null,
    signatures: null,
    where_to_file: null,
    basis: 'computed',
    source_url: SOURCE,
    quote: 'Fixture text: candidates file in the filing period.',
    rule_citation: 'ZZ Fixture Code 201',
    confidence: 'medium',
    checked_at: CHECKED,
    field_meta: {},
  };
}

/** Each 2026 general has an independent track closing 2026-06-30 and a write-in track closed the day before CRAWL_NOW. */
export const ZZ_TRACKS: readonly BFilingTrack[] = ZZ_CRAWL_ELECTIONS.flatMap((e) => {
  if (e.kind === 'general' && e.election_date === '2026-11-03') {
    return [
      track(e.source_key, 'independent', '2026-05-15', '2026-06-30'),
      track(e.source_key, 'write_in', '2026-05-01', '2026-05-31'),
    ];
  }
  if (e.kind === 'general' && e.office_key === COUNCIL_1) {
    return [track(e.source_key, 'nonpartisan', '2027-06-01', '2027-06-15')];
  }
  return e.kind === 'primary' ? [track(e.source_key, 'party_primary', '2026-02-02', '2026-02-20')] : [];
});

/** The template output with the fixture calendar page and the treasurer's roster page. */
export function crawlTemplate(base: TemplateOutput): TemplateOutput {
  return {
    ...base,
    template: {
      ...base.template,
      calendar_pages: [{ url: CALENDAR_URL, scope: 'state', notes: null }],
      statewide: base.template.statewide.map((entry) =>
        entry.key === 'treasurer' ? { ...entry, roster_url: ROSTER_URL } : entry,
      ),
    },
  };
}

/** Crawl inputs over the fixture rows. */
export function zzInputs(overrides: Partial<CrawlInputs> = {}): CrawlInputs {
  return {
    state: 'ZZ',
    jurisdictions: new Map(ZZ_JURISDICTIONS.map((j) => [j.source_key, j])),
    offices: ZZ_OFFICES,
    officeRefs: ZZ_OFFICE_REFS,
    elections: ZZ_CRAWL_ELECTIONS,
    tracks: ZZ_TRACKS,
    template: null,
    previousIndex: new Map<string, PageIndexRow>(),
    ...overrides,
  };
}
