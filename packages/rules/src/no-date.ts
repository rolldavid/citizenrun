import type { NoDateReason } from '@citizenrun/shared';
import { CONSERVATION_MEETING } from './states/ks/special-districts.ts';
import { MEETING_WINDOW as NH_MEETING_WINDOW } from './states/nh/special-districts.ts';
import { MEETING_WINDOW as WI_MEETING_WINDOW } from './states/wi/special-districts.ts';
import type { Citation } from './types.ts';

// The yearly votes whose day no law gives, and the law that says so: the town or the district sets it,
// or it falls into a window of days ('MM-DD', both included). Only offices the voters choose at that
// vote every year are here, all of them or a part of the board; every other one stays "not known yet".

export type NoDateRule = {
  readonly reason: Extract<NoDateReason, 'set_locally' | 'window'>;
  readonly from: string | null;
  readonly to: string | null;
  readonly law: Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;
};

type Entry = NoDateRule & {
  readonly schedule: string;
  /** The template keys of the schedule the law names; null for all of them. */
  readonly templateKeys: readonly string[] | null;
};

function setLocally(
  schedule: string,
  templateKeys: readonly string[] | null,
  law: NoDateRule['law'],
): Entry {
  return { schedule, templateKeys, reason: 'set_locally', from: null, to: null, law };
}

function window(
  schedule: string,
  templateKeys: readonly string[] | null,
  [from, to]: readonly [string, string],
  law: NoDateRule['law'],
): Entry {
  return { schedule, templateKeys, reason: 'window', from, to, law };
}

const ME = 'https://legislature.maine.gov/statutes/30-A/title30-Asec';
const KS = 'https://www.ksrevisor.gov/statutes/chapters/';
const SD = 'https://sdlegislature.gov/api/Statutes/';

const RULES: Readonly<Record<string, readonly Entry[]>> = {
  CT: [
    setLocally('ct_district_meeting', null, {
      citation: 'C.G.S. 7-327(a)',
      sourceUrl: 'https://www.cga.ct.gov/current/pub/chap_105.htm',
      quote:
        'the voters shall, by ordinance, fix the date of the annual meeting of the voters for the election of district officers',
    }),
  ],
  KS: [
    window(
      'ks_district_conservation_meeting',
      ['conservation-district-supervisors'],
      // February's last day of a leap year: the whole month.
      ['01-01', '02-29'],
      CONSERVATION_MEETING,
    ),
    window('ks_district_conservation_meeting', ['library-district-board'], ['03-01', '03-31'], {
      citation: 'K.S.A. 12-1239',
      sourceUrl: `${KS}ch12/012_012_0039.html`,
      quote:
        'An annual meeting of the qualified voters of such library district shall be held on the first Tuesday in March of each year',
    }),
    setLocally('ks_district_conservation_meeting', ['watershed-district-board'], {
      citation: 'K.S.A. 24-1211',
      sourceUrl: `${KS}ch24/024_012_0011.html`,
      quote:
        'The number of directors of a district or the date of the annual meeting, or both, may be changed at an annual meeting',
    }),
    setLocally('ks_district_cemetery_meeting', null, {
      citation: 'K.S.A. 17-1333',
      sourceUrl: `${KS}ch17/017_013_0033.html`,
      quote:
        'A majority of the electors present at said annual cemetery district meeting shall have authority to select a name for said cemetery district association; elect directors as provided for in K.S.A. 17-1331, who shall hold office as provided in K.S.A. 17-1333a; vote upon any proposition to disorganize such district and annex the territory thereof to another cemetery district; fix the date for its next annual meeting',
    }),
  ],
  ME: [
    setLocally('me_muni_local_date', ['town-select-board', 'town-meeting-moderator'], {
      citation: '30-A M.R.S. 2521, 2523(1), 2525(1)',
      sourceUrl: `${ME}2521.html`,
      quote:
        'Each town meeting must be called by a warrant. The warrant must be signed by a majority of the members of the select board',
    }),
    setLocally(
      'me_muni_local_date',
      [
        'plantation-assessors',
        'plantation-clerk',
        'plantation-treasurer',
        'plantation-tax-collector',
      ],
      {
        citation: '30-A M.R.S. 7004, 7006(1), 2521',
        sourceUrl: `${ME}7004.html`,
        quote:
          'Organized plantations shall hold an annual meeting and choose a clerk, 3 assessors, treasurer, collector of taxes and a school committee.',
      },
    ),
  ],
  NH: [window('nh_district_village_meeting', null, ['01-01', '05-01'], NH_MEETING_WINDOW)],
  SD: [
    // The first Tuesday of March; bad weather can move the meeting by a week.
    window('sd_muni_township_meeting', null, ['03-01', '03-31'], {
      citation: 'SDCL 8-3-1',
      sourceUrl: `${SD}8-3-1.html`,
      quote:
        'The citizens of each organized civil township qualified to vote at general elections shall annually assemble and hold a township meeting on the first Tuesday of March.',
    }),
    setLocally('sd_school_board', null, {
      citation: 'SDCL 13-7-10',
      sourceUrl: `${SD}13-7-10.html`,
      quote:
        'The school board shall select the date of the election by resolution no later than the first regular meeting after January first of each year.',
    }),
  ],
  VT: [
    setLocally('vt_muni_village', null, {
      citation: '24 V.S.A. § 1305',
      sourceUrl: 'https://legislature.vermont.gov/statutes/section/24/039/01305',
      quote:
        'After the first election, a meeting of such corporation shall be held in each year at the time and place designated in its bylaws, to elect officers',
    }),
  ],
  WA: [
    window('wa_conservation_district', null, ['01-01', '03-31'], {
      citation: 'RCW 89.08.190',
      sourceUrl: 'https://app.leg.wa.gov/rcw/default.aspx?cite=89.08.190',
      quote:
        'Each year after the creation of the first board of supervisors, the board shall by resolution and by giving due notice, set a date during the first quarter of each calendar year at which time it shall conduct an election',
    }),
  ],
  WI: [window('wi_district_annual_meeting', null, ['05-22', '09-08'], WI_MEETING_WINDOW)],
};

/** The states and schedules of the table, for its test. */
export const NO_DATE_RULES: ReadonlyMap<string, readonly Entry[]> = new Map(Object.entries(RULES));

/** Why the yearly vote of an office has no day, with the law that proves it; null where none does. */
export function noDateRuleFor(
  state: string,
  office: { readonly schedule: string | null; readonly template_key: string | null },
): NoDateRule | null {
  const found = NO_DATE_RULES.get(state)?.find(
    ({ schedule, templateKeys }) =>
      schedule === office.schedule &&
      (templateKeys === null ||
        (office.template_key !== null && templateKeys.includes(office.template_key))),
  );
  if (found === undefined) {
    return null;
  }
  const { reason, from, to, law } = found;
  return { reason, from, to, law };
}
