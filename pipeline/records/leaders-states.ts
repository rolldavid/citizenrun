// State legislative leadership reader and 100-chamber source registry.
// Pure: reads fetched HTML, JSON, XML, or extracted PDF text alongside sitting chamber rosters
// (never fetches and never stores personal contact fields). Links only sitting members, excludes
// non-member Lieutenant Governors, holds known-broken sources (RI House PDF, HI House 2023 file,
// MT past-leaders page), and enforces session-boundary guards via `daily/presiding.ts`.
import { createHash } from 'node:crypto';
import {
  EX_OFFICIO_LG_SENATES,
  guardPresidingTransition,
  isLieutenantGovernorTitle,
} from './daily/presiding.ts';
import type { PresidingOfficerEntry, PresidingTransitionDecision } from './daily/presiding.ts';

export type LeaderSourceFormat =
  'html' | 'pdf_lines' | 'ok_next_data' | 'ct_json' | 'ut_json' | 'sd_json' | 'or_odata' | 'ms_xml';

export type LeaderTitleSide = 'before' | 'after' | 'same_line' | 'structured';

export type StateChamberKind = 'lower' | 'upper' | 'legislature';

export type StateLeaderSource = {
  readonly state: string;
  /** Record body key (`al-house`, `ma-senate`, `dc-legislature`, `ne-legislature`, ...). */
  readonly chamber: string;
  readonly chamberKind: StateChamberKind;
  readonly url: string | null;
  readonly secondaryUrl?: string | null;
  readonly format: LeaderSourceFormat;
  readonly titleSide: LeaderTitleSide;
  readonly usable: boolean;
  /** True when the published source must be held back (e.g. wrong columns or outdated session). */
  readonly held: boolean;
  readonly holdReason?: string;
  /** First day (`YYYY-MM-DD`) of the 2027 legislative session (or organizational session). */
  readonly firstDay2027: string;
  /** True when the chamber's President is a non-member executive Lieutenant Governor. */
  readonly exOfficioLtGov: boolean;
  /** True when the page prints surnames only (Missouri Senate). */
  readonly surnameOnly?: boolean;
  /** True when multiple chambers share one page (such as Kentucky or Colorado). */
  readonly sharedPage?: boolean;
};

/** Sitting legislator record used to link leadership titles without carrying contact PII. */
export type ChamberRosterMember = {
  /** Open States person key (`openstates:ocd-person/...`). */
  readonly personKey: string;
  readonly chamber: StateChamberKind;
  readonly name: string;
  readonly givenName?: string | null;
  readonly familyName?: string | null;
};

export type ExtractedLeader = {
  readonly state: string;
  readonly chamber: string;
  readonly personKey: string;
  readonly memberName: string;
  readonly rawTitle: string;
  readonly presidingRole: 'speaker' | 'president' | null;
  readonly designate: boolean;
};

export type UnlinkedLeaderTitle = {
  readonly state: string;
  readonly chamber: string;
  readonly rawTitle: string;
  readonly candidateText: string;
};

export type ChamberLeadersParseResult = {
  readonly state: string;
  readonly chamber: string;
  readonly held: boolean;
  readonly holdReason: string | null;
  readonly pageSession: 'old' | 'new' | 'unspecified';
  readonly pageHash: string;
  readonly leaders: readonly ExtractedLeader[];
  readonly unlinked: readonly UnlinkedLeaderTitle[];
  readonly nonMemberExcluded: number;
};

function src(
  state: string,
  chamber: string,
  chamberKind: StateChamberKind,
  firstDay2027: string,
  opts: {
    readonly url?: string | null;
    readonly secondaryUrl?: string | null;
    readonly format?: LeaderSourceFormat;
    readonly titleSide?: LeaderTitleSide;
    readonly usable?: boolean;
    readonly held?: boolean;
    readonly holdReason?: string;
    readonly surnameOnly?: boolean;
    readonly sharedPage?: boolean;
  } = {},
): StateLeaderSource {
  const held = opts.held === true;
  return {
    state,
    chamber,
    chamberKind,
    url: opts.url ?? null,
    ...(opts.secondaryUrl !== undefined ? { secondaryUrl: opts.secondaryUrl } : {}),
    format: opts.format ?? 'html',
    titleSide: opts.titleSide ?? 'after',
    usable: held ? false : (opts.usable ?? opts.url !== undefined),
    held,
    ...(opts.holdReason !== undefined ? { holdReason: opts.holdReason } : {}),
    firstDay2027,
    exOfficioLtGov: EX_OFFICIO_LG_SENATES.has(chamber),
    ...(opts.surnameOnly === true ? { surnameOnly: true } : {}),
    ...(opts.sharedPage === true ? { sharedPage: true } : {}),
  };
}

/**
 * Authoritative registry of state legislative leadership pages and 2027 session first days across
 * all 99 state chambers plus the Council of the District of Columbia.
 *
 * Key verified boundary dates and holds:
 * - Alabama organizes on `2027-01-12` (2027 Organizational Session), not `2027-02-02`.
 * - Rhode Island House PDF is held (three columns pair names with wrong titles).
 * - Hawaii House PDF is held (file covers the 32nd Legislature, 2023-2024).
 * - Montana leadership page is held (lists historical leaders only).
 */
export const STATE_LEADER_SOURCES: readonly StateLeaderSource[] = Object.freeze([
  src('AK', 'ak-house', 'lower', '2027-01-19', {
    url: 'https://akleg.gov/house.php',
    titleSide: 'after',
  }),
  src('AK', 'ak-senate', 'upper', '2027-01-19', {
    url: 'https://akleg.gov/senate.php',
    titleSide: 'after',
  }),
  // Alabama convenes its 2027 Organizational Session on January 12, 2027 (regular session Feb 2).
  src('AL', 'al-house', 'lower', '2027-01-12', {
    url: 'https://alaleg.gov/house/leaders-and-members/leaders',
    usable: false,
  }),
  src('AL', 'al-senate', 'upper', '2027-01-12', {
    url: 'https://alaleg.gov/senate/leaders-and-members/leaders',
    usable: false,
  }),
  src('AR', 'ar-house', 'lower', '2027-01-11', {
    url: 'https://arkansashouse.org/representatives/leadership',
    titleSide: 'after',
  }),
  src('AR', 'ar-senate', 'upper', '2027-01-11', {
    url: 'https://senate.arkansas.gov/senators/leadership/',
    titleSide: 'before',
  }),
  src('AZ', 'az-house', 'lower', '2027-01-11', {
    url: 'https://www.azleg.gov/MemberRoster/?body=H',
    titleSide: 'same_line',
  }),
  src('AZ', 'az-senate', 'upper', '2027-01-11', {
    url: 'https://www.azleg.gov/MemberRoster/?body=S',
    titleSide: 'same_line',
  }),
  src('CA', 'ca-house', 'lower', '2026-12-07', {
    url: 'https://www.assembly.ca.gov/assemblymembers/leadership',
    titleSide: 'before',
  }),
  src('CA', 'ca-senate', 'upper', '2026-12-07', {
    url: 'https://www.senate.ca.gov/leadership',
    titleSide: 'before',
  }),
  src('CO', 'co-house', 'lower', '2027-01-11', {
    url: 'https://leg.colorado.gov/legislators',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('CO', 'co-senate', 'upper', '2027-01-11', {
    url: 'https://leg.colorado.gov/legislators',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('CT', 'ct-house', 'lower', '2027-01-06', {
    url: 'https://data.ct.gov/resource/rgw6-bpst.json',
    format: 'ct_json',
    titleSide: 'structured',
  }),
  src('CT', 'ct-senate', 'upper', '2027-01-06', {
    url: 'https://data.ct.gov/resource/rgw6-bpst.json',
    format: 'ct_json',
    titleSide: 'structured',
  }),
  src('DC', 'dc-legislature', 'legislature', '2027-01-02', {
    url: 'https://dccouncil.gov/councilmembers/',
    titleSide: 'same_line',
  }),
  src('DE', 'de-house', 'lower', '2027-01-12', {
    url: 'https://legis.delaware.gov/House/Leadership',
    usable: false,
  }),
  src('DE', 'de-senate', 'upper', '2027-01-12', {
    url: 'https://legis.delaware.gov/Senate/Leadership',
    usable: false,
  }),
  src('FL', 'fl-house', 'lower', '2027-03-02', {
    url: 'https://www.flhouse.gov/',
    usable: false,
  }),
  // Florida Senate organized on Nov 17, 2026 for the 2026-2028 term (regular session March 2, 2027).
  src('FL', 'fl-senate', 'upper', '2027-03-02', {
    url: 'https://www.flsenate.gov/Senators',
    titleSide: 'after',
  }),
  src('GA', 'ga-house', 'lower', '2027-01-11', { usable: false }),
  src('GA', 'ga-senate', 'upper', '2027-01-11', { usable: false }),
  src('HI', 'hi-house', 'lower', '2027-01-20', {
    url: 'https://data.capitol.hawaii.gov/docs/2024HouseLeadershipCommitteeAssignments.pdf',
    format: 'pdf_lines',
    titleSide: 'same_line',
    held: true,
    holdReason: 'published PDF covers the 32nd Legislature (2023-2024), not the 2027 session',
  }),
  src('HI', 'hi-senate', 'upper', '2027-01-20', {
    url: 'https://data.capitol.hawaii.gov/docs/Senate_Leadership_Committee_Assignments.pdf',
    format: 'pdf_lines',
    titleSide: 'same_line',
  }),
  src('IA', 'ia-house', 'lower', '2027-01-11', {
    url: 'https://www.legis.iowa.gov/legislators/leadership',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('IA', 'ia-senate', 'upper', '2027-01-11', {
    url: 'https://www.legis.iowa.gov/legislators/leadership',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('ID', 'id-house', 'lower', '2027-01-11', {
    url: 'https://legislature.idaho.gov/house/house-leadership/',
    titleSide: 'before',
  }),
  src('ID', 'id-senate', 'upper', '2027-01-11', {
    url: 'https://legislature.idaho.gov/senate/senate-leadership/',
    titleSide: 'before',
  }),
  src('IL', 'il-house', 'lower', '2027-01-13', {
    url: 'https://www.ilga.gov/Documents/House/104th_House_Officers.pdf',
    format: 'pdf_lines',
    titleSide: 'before',
  }),
  src('IL', 'il-senate', 'upper', '2027-01-13', {
    url: 'https://www.ilga.gov/Documents/Senate/104th_Senate_Officers.pdf',
    format: 'pdf_lines',
    titleSide: 'before',
  }),
  src('IN', 'in-house', 'lower', '2026-11-17', {
    url: 'https://www.indianahouserepublicans.com/index.php?submenu=leadership_directory&src=directory&view=members&srctype=Leadership_Members',
    titleSide: 'after',
  }),
  src('IN', 'in-senate', 'upper', '2026-11-17', {
    url: 'https://www.indianasenaterepublicans.com/leadership',
    titleSide: 'after',
  }),
  src('KS', 'ks-house', 'lower', '2027-01-11', { usable: false }),
  src('KS', 'ks-senate', 'upper', '2027-01-11', { usable: false }),
  src('KY', 'ky-house', 'lower', '2027-01-05', {
    url: 'https://legislature.ky.gov/Legislators',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('KY', 'ky-senate', 'upper', '2027-01-05', {
    url: 'https://legislature.ky.gov/Legislators',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('LA', 'la-house', 'lower', '2027-04-12', {
    url: 'https://house.louisiana.gov/H_Staff/H_Staff_HouseOfficers.aspx',
    titleSide: 'same_line',
  }),
  src('LA', 'la-senate', 'upper', '2027-04-12', {
    url: 'https://senate.la.gov/Officers',
    titleSide: 'after',
  }),
  src('MA', 'ma-house', 'lower', '2027-01-06', {
    url: 'https://malegislature.gov/Legislators/Leadership/House',
    titleSide: 'after',
  }),
  src('MA', 'ma-senate', 'upper', '2027-01-06', {
    url: 'https://malegislature.gov/Legislators/Leadership/Senate',
    titleSide: 'after',
  }),
  src('MD', 'md-house', 'lower', '2027-01-13', {
    url: 'https://msa.maryland.gov/msa/mdmanual/06hse/html/hse.html',
    titleSide: 'after',
  }),
  src('MD', 'md-senate', 'upper', '2027-01-13', {
    url: 'https://msa.maryland.gov/msa/mdmanual/05sen/html/sen.html',
    titleSide: 'after',
  }),
  src('ME', 'me-house', 'lower', '2026-12-02', {
    url: 'https://legislature.maine.gov/house/house/StaffProfiles/Leadership',
    titleSide: 'after',
  }),
  src('ME', 'me-senate', 'upper', '2026-12-02', {
    url: 'https://legislature.maine.gov/senate/senate-president/9537',
    usable: false,
  }),
  src('MI', 'mi-house', 'lower', '2027-01-13', {
    url: 'https://www.house.mi.gov/Leadership',
    titleSide: 'after',
  }),
  src('MI', 'mi-senate', 'upper', '2027-01-13', {
    url: 'https://senate.michigan.gov/senators/leadership/',
    titleSide: 'after',
  }),
  src('MN', 'mn-house', 'lower', '2027-01-12', {
    url: 'https://www.house.mn.gov/members/leadership',
    titleSide: 'before',
  }),
  src('MN', 'mn-senate', 'upper', '2027-01-12', { usable: false }),
  src('MO', 'mo-house', 'lower', '2027-01-06', {
    url: 'https://house.mo.gov/MemberGridCluster.aspx?filter=leadership&cluster=true',
    usable: false,
  }),
  src('MO', 'mo-senate', 'upper', '2027-01-06', {
    url: 'https://www.senate.mo.gov/senators/leadership',
    titleSide: 'same_line',
    surnameOnly: true,
  }),
  src('MS', 'ms-house', 'lower', '2027-01-05', {
    url: 'https://billstatus.ls.state.ms.us/members/hr_membs.xml',
    format: 'ms_xml',
    titleSide: 'structured',
  }),
  src('MS', 'ms-senate', 'upper', '2027-01-05', {
    url: 'https://billstatus.ls.state.ms.us/members/ss_membs.xml',
    format: 'ms_xml',
    titleSide: 'structured',
  }),
  src('MT', 'mt-house', 'lower', '2027-01-04', {
    url: 'https://www.legmt.gov/legislator-information/leadership/',
    titleSide: 'before',
    held: true,
    holdReason: 'page lists historical past leaders only',
  }),
  src('MT', 'mt-senate', 'upper', '2027-01-04', {
    url: 'https://www.legmt.gov/legislator-information/leadership/',
    titleSide: 'before',
    held: true,
    holdReason: 'page lists historical past leaders only',
  }),
  src('NC', 'nc-house', 'lower', '2027-01-13', {
    url: 'https://www.ncleg.gov/Members/Leadership/H',
    titleSide: 'before',
  }),
  src('NC', 'nc-senate', 'upper', '2027-01-13', {
    url: 'https://www.ncleg.gov/Senate',
    titleSide: 'after',
  }),
  src('ND', 'nd-house', 'lower', '2027-01-05', {
    url: 'https://ndlegis.gov/assembly/70-2027/regular/members/leadership',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('ND', 'nd-senate', 'upper', '2027-01-05', {
    url: 'https://ndlegis.gov/assembly/70-2027/regular/members/leadership',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('NE', 'ne-legislature', 'legislature', '2027-01-06', {
    url: 'https://nebraskalegislature.gov/senators/senator_find.php',
    usable: false,
  }),
  src('NH', 'nh-house', 'lower', '2026-12-02', {
    url: 'https://gc.nh.gov/house/default.aspx',
    titleSide: 'before',
  }),
  src('NH', 'nh-senate', 'upper', '2026-12-02', {
    url: 'https://gc.nh.gov/senate/members/leadership.aspx',
    usable: false,
  }),
  src('NJ', 'nj-house', 'lower', '2026-01-13', {
    url: 'https://www.njleg.state.nj.us/leadership',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('NJ', 'nj-senate', 'upper', '2026-01-13', {
    url: 'https://www.njleg.state.nj.us/leadership',
    titleSide: 'before',
    sharedPage: true,
  }),
  src('NM', 'nm-house', 'lower', '2027-01-19', {
    url: 'https://www.nmlegis.gov/Members/Leadership',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('NM', 'nm-senate', 'upper', '2027-01-19', {
    url: 'https://www.nmlegis.gov/Members/Leadership',
    titleSide: 'after',
    sharedPage: true,
  }),
  src('NV', 'nv-house', 'lower', '2027-02-01', {
    url: 'https://www.leg.state.nv.us/App/Legislator/A/Assembly/Current',
    titleSide: 'after',
  }),
  src('NV', 'nv-senate', 'upper', '2027-02-01', {
    url: 'https://www.leg.state.nv.us/App/Legislator/A/Senate/Current',
    titleSide: 'after',
  }),
  src('NY', 'ny-house', 'lower', '2027-01-06', {
    url: 'https://nyassembly.gov/mem/leadership/',
    titleSide: 'before',
  }),
  src('NY', 'ny-senate', 'upper', '2027-01-06', { usable: false }),
  src('OH', 'oh-house', 'lower', '2027-01-04', {
    url: 'https://www.ohiohouse.gov/members/majority-leadership',
    titleSide: 'after',
  }),
  src('OH', 'oh-senate', 'upper', '2027-01-04', {
    url: 'https://www.ohiosenate.gov/members/majority-leadership',
    secondaryUrl: 'https://www.ohiosenate.gov/members/minority-leadership',
    titleSide: 'after',
  }),
  src('OK', 'ok-house', 'lower', '2027-02-01', {
    url: 'https://www.okhouse.gov/representatives',
    format: 'ok_next_data',
    titleSide: 'structured',
  }),
  src('OK', 'ok-senate', 'upper', '2027-02-01', { usable: false }),
  src('OR', 'or-house', 'lower', '2027-01-11', {
    url: 'https://api.oregonlegislature.gov/odata/odataservice.svc/Legislators',
    format: 'or_odata',
    titleSide: 'structured',
  }),
  src('OR', 'or-senate', 'upper', '2027-01-11', {
    url: 'https://api.oregonlegislature.gov/odata/odataservice.svc/Legislators',
    format: 'or_odata',
    titleSide: 'structured',
  }),
  src('PA', 'pa-house', 'lower', '2027-01-05', {
    url: 'https://www.palegis.us/house/members/house-officers',
    usable: false,
  }),
  src('PA', 'pa-senate', 'upper', '2027-01-05', {
    url: 'https://www.palegis.us/senate/members/senate-officers',
    titleSide: 'before',
  }),
  src('RI', 'ri-house', 'lower', '2027-01-05', {
    url: 'https://www.rilegislature.gov/representatives/Docs/hleaders_comm.pdf',
    format: 'pdf_lines',
    titleSide: 'before',
    held: true,
    holdReason: 'three-column PDF pairs names with wrong leadership titles',
  }),
  src('RI', 'ri-senate', 'upper', '2027-01-05', {
    url: 'https://www.rilegislature.gov/senators/Docs/sleaders_comm.pdf',
    format: 'pdf_lines',
    titleSide: 'before',
  }),
  src('SC', 'sc-house', 'lower', '2027-01-12', {
    url: 'https://www.scstatehouse.gov/member.php?chamber=H&order=O',
    titleSide: 'same_line',
  }),
  src('SC', 'sc-senate', 'upper', '2027-01-12', {
    url: 'https://www.scstatehouse.gov/member.php?chamber=S&order=O',
    titleSide: 'same_line',
  }),
  src('SD', 'sd-house', 'lower', '2027-01-12', {
    url: 'https://sdlegislature.gov/api/SessionMembers/Session/70',
    format: 'sd_json',
    titleSide: 'structured',
  }),
  src('SD', 'sd-senate', 'upper', '2027-01-12', {
    url: 'https://sdlegislature.gov/api/SessionMembers/Session/70',
    format: 'sd_json',
    titleSide: 'structured',
  }),
  src('TN', 'tn-house', 'lower', '2027-01-12', {
    url: 'https://wapp.capitol.tn.gov/apps/LegislatorInfo/Leadership?chamber=H',
    titleSide: 'after',
  }),
  src('TN', 'tn-senate', 'upper', '2027-01-12', {
    url: 'https://wapp.capitol.tn.gov/apps/LegislatorInfo/Leadership?chamber=S',
    titleSide: 'after',
  }),
  src('TX', 'tx-house', 'lower', '2027-01-12', {
    url: 'https://house.texas.gov/members/speaker',
    titleSide: 'before',
  }),
  src('TX', 'tx-senate', 'upper', '2027-01-12', {
    url: 'https://senate.texas.gov/seniority.php',
    usable: false,
  }),
  src('UT', 'ut-house', 'lower', '2027-01-19', {
    url: 'https://le.utah.gov/data/legislators.json',
    format: 'ut_json',
    titleSide: 'structured',
  }),
  src('UT', 'ut-senate', 'upper', '2027-01-19', {
    url: 'https://le.utah.gov/data/legislators.json',
    format: 'ut_json',
    titleSide: 'structured',
  }),
  src('VA', 'va-house', 'lower', '2027-01-13', {
    url: 'https://vga.virginia.gov/about/house/',
    usable: false,
  }),
  src('VA', 'va-senate', 'upper', '2027-01-13', {
    url: 'https://apps.senate.virginia.gov/Senator/Leadership.php',
    usable: false,
  }),
  src('VT', 'vt-house', 'lower', '2027-01-06', {
    url: 'https://legislature.vermont.gov/house/speaker-of-the-house',
    titleSide: 'same_line',
  }),
  src('VT', 'vt-senate', 'upper', '2027-01-06', {
    url: 'https://protem.vermont.gov/',
    titleSide: 'before',
  }),
  src('WA', 'wa-house', 'lower', '2027-01-11', {
    url: 'https://housedemocrats.wa.gov/leadership/',
    titleSide: 'after',
  }),
  src('WA', 'wa-senate', 'upper', '2027-01-11', {
    url: 'https://leg.wa.gov/about-the-legislature/senate/leadership/',
    titleSide: 'before',
  }),
  src('WI', 'wi-house', 'lower', '2027-01-04', {
    url: 'https://docs.legis.wisconsin.gov/2025/legislators/assembly',
    titleSide: 'after',
  }),
  src('WI', 'wi-senate', 'upper', '2027-01-04', {
    url: 'https://docs.legis.wisconsin.gov/2025/legislators/senate',
    titleSide: 'after',
  }),
  src('WV', 'wv-house', 'lower', '2027-01-13', {
    url: 'https://www.wvlegislature.gov/House/roster.cfm',
    titleSide: 'before',
  }),
  src('WV', 'wv-senate', 'upper', '2027-01-13', {
    url: 'https://www.wvlegislature.gov/Senate1/roster.cfm',
    titleSide: 'before',
  }),
  src('WY', 'wy-house', 'lower', '2027-01-12', {
    url: 'https://web.wyoleg.gov/LsoService/api/legislator/2027/H',
    usable: false,
  }),
  src('WY', 'wy-senate', 'upper', '2027-01-12', {
    url: 'https://web.wyoleg.gov/LsoService/api/legislator/2027/S',
    usable: false,
  }),
]);

/** Looks up the registered leader source for a record body key (`al-house`, `ma-senate`, ...). */
export function leaderSourceFor(chamber: string): StateLeaderSource | undefined {
  return STATE_LEADER_SOURCES.find((entry) => entry.chamber === chamber);
}

/** Map of chamber body key to its 2027 session first day (`YYYY-MM-DD`). */
export const FIRST_DAY_2027_BY_CHAMBER: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(STATE_LEADER_SOURCES.map((entry) => [entry.chamber, entry.firstDay2027])),
);

/** Chambers whose sources are held back from automated presiding-officer extraction. */
export const HELD_LEADER_CHAMBERS: ReadonlySet<string> = new Set(
  STATE_LEADER_SOURCES.filter((entry) => entry.held).map((entry) => entry.chamber),
);

// --- Text and name normalization -----------------------------------------------------------

const HONORIFIC_OR_SUFFIX_RE =
  /\b(?:rep|sen|representative|senator|hon|honorable|assemblymember|assemblyman|assemblywoman|delegate|councilmember|mr|mrs|ms|dr|jr|sr|ii|iii|iv)\.?\b/gu;

const PHONE_OR_EMAIL_RE = /(?:\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\S+@\S+\.\S+)/gu;

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&quot;/giu, '"')
    .replace(/&#x27;|&#39;|&apos;/giu, "'")
    .replace(/&ndash;|&#8211;/giu, '-')
    .replace(/&mdash;|&#8212;/giu, '-')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>');
}

function squash(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function stripContactPii(raw: string): string {
  return squash(raw.replace(PHONE_OR_EMAIL_RE, ' '));
}

function foldName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/["'“”‘’]/gu, '')
    .replace(HONORIFIC_OR_SUFFIX_RE, ' ')
    .replace(/[^a-z\s]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

type IndexedRosterMember = {
  readonly member: ChamberRosterMember;
  readonly full: string;
  readonly given: string;
  readonly family: string;
  readonly firstInitial: string;
};

function indexRoster(members: readonly ChamberRosterMember[]): IndexedRosterMember[] {
  return members.map((member) => {
    const full = foldName(member.name);
    const tokens = full.split(' ').filter(Boolean);
    const given = foldName(member.givenName ?? '') || (tokens[0] ?? '');
    const family = foldName(member.familyName ?? '') || (tokens.at(-1) ?? '');
    const firstInitial = given.charAt(0);
    return { member, full, given, family, firstInitial };
  });
}

function parseCandidateName(raw: string): {
  readonly full: string;
  readonly given: string;
  readonly family: string;
  readonly firstInitial: string;
  readonly tokenCount: number;
} {
  // Handle "Last, First Middle" format (e.g. "Boyd, Jim" or "Marzola, Elaine H.")
  const cleaned = stripContactPii(raw).replace(/\[[^\]]+\]/gu, ' ');
  const commaParts = cleaned.split(',').map((p) => p.trim());
  const reordered =
    commaParts.length === 2 &&
    commaParts[0] !== '' &&
    commaParts[1] !== '' &&
    !/^(?:jr|sr|ii|iii|iv)\.?$/iu.test(commaParts[1] ?? '')
      ? `${commaParts[1] ?? ''} ${commaParts[0] ?? ''}`
      : cleaned;
  const full = foldName(reordered);
  const tokens = full.split(' ').filter(Boolean);
  const given = tokens[0] ?? '';
  const family = tokens.at(-1) ?? '';
  return {
    full,
    given,
    family,
    firstInitial: given.charAt(0),
    tokenCount: tokens.length,
  };
}

/**
 * Links a candidate member name next to a leadership title against the state's sitting roster.
 * 1. Exact normalized full name or `given + family` in the target chamber.
 * 2. Beside a leadership title: family name + same first initial of given name, checked across
 *    both chambers together so cross-chamber collisions are rejected while short forms such as
 *    `Will`/`William`, `Mike`/`Michael`, and `Reggie`/`Reginald` resolve cleanly.
 * 3. Surname-only match ONLY when `surnameOnly` is true (Missouri Senate) and unique in chamber.
 */
export function matchLeaderMember(
  rawCandidate: string,
  targetChamber: StateChamberKind,
  roster: readonly IndexedRosterMember[],
  opts: { readonly surnameOnly?: boolean } = {},
): ChamberRosterMember | null {
  const cand = parseCandidateName(rawCandidate);
  if (cand.full === '') return null;

  const inChamber = roster.filter((r) => r.member.chamber === targetChamber);

  // 1. Exact full name or first+last name match inside the target chamber.
  const exact = inChamber.filter((r) => {
    if (r.full === cand.full) return true;
    const givenFirst = r.given.split(' ')[0] ?? '';
    if (givenFirst !== '' && r.family !== '') {
      if (cand.full === `${givenFirst} ${r.family}`) return true;
      if (cand.given === givenFirst && cand.full.endsWith(` ${r.family}`)) return true;
    }
    return false;
  });
  if (exact.length === 1) {
    return exact[0]?.member ?? null;
  }

  // 2. Family name + same first letter of given name, evaluated across both chambers together.
  if (cand.tokenCount >= 2 && cand.firstInitial !== '' && cand.family !== '') {
    const familyMatches = (r: IndexedRosterMember): boolean => {
      if (r.family === '' || r.firstInitial === '') return false;
      const famMatches =
        r.family === cand.family ||
        cand.full.endsWith(` ${r.family}`) ||
        r.full.endsWith(` ${cand.family}`);
      if (!famMatches) return false;
      if (r.firstInitial === cand.firstInitial) return true;
      // Handle leading initial + middle name used as given name (e.g. "J. Stuart Adams" -> "Stuart Adams")
      const candTokens = cand.full.split(' ');
      if (candTokens.length >= 3 && (candTokens[0]?.length ?? 0) === 1) {
        const second = candTokens[1] ?? '';
        if (second === r.given || second.charAt(0) === r.firstInitial) return true;
      }
      return false;
    };

    const chamberInitialHits = inChamber.filter(familyMatches);
    const allInitialHits = roster.filter(familyMatches);
    if (allInitialHits.length === 1 && allInitialHits[0]?.member.chamber === targetChamber) {
      return allInitialHits[0].member;
    }
    if (chamberInitialHits.length === 1 && allInitialHits.length === chamberInitialHits.length) {
      return chamberInitialHits[0]?.member ?? null;
    }
    // If another chamber also shares the exact family + first initial, keep target chamber only
    // when the given name matches closely (at least 3 leading characters), never guessing.
    if (chamberInitialHits.length === 1) {
      const hit = chamberInitialHits[0];
      if (
        hit !== undefined &&
        cand.given.length >= 3 &&
        hit.given.length >= 3 &&
        cand.given.slice(0, 3) === hit.given.slice(0, 3)
      ) {
        return hit.member;
      }
    }
  }

  // 3. Unique surname-only match for chambers configured as surname-only (Missouri Senate).
  if (opts.surnameOnly === true && cand.tokenCount === 1) {
    const surnameHits = inChamber.filter((r) => r.family === cand.full);
    if (surnameHits.length === 1) {
      return surnameHits[0]?.member ?? null;
    }
  }

  return null;
}

// --- Leadership title recognition ----------------------------------------------------------

const DESIGNATE_RE = /\b(?:designate|elect)\b/iu;

const NOISE_SEGMENT_RE =
  /\b(?:meet\s+the|archive|office\s+of\s+the\s+clerk|staff|related\s+sites|fiscal\s+agency|intranet|copyright|privacy|search|contact|calendar|committees|bills|appointed\s+by|special\s+counsel|sergeant|parliamentarian|secretary\s+of\s+the|welcome\s+to)\b/iu;

const CAUCUS_HEADING_RE =
  /^(?:majority|minority)\s+caucus\s*[-–—]\s*(?:senate|house|assembly)\s+(?:democrats|republicans)$/iu;

const PURE_LEADER_TITLE_RE =
  /^(?:office\s+of\s+the\s+)?(?:(?:house|assembly|senate|council)\s+)?(?:(?:assistant|deputy|chief\s+deputy|associate|senior|first|second)\s+)*(?:speaker(?:\s+of\s+the\s+(?:house|assembly|senate))?(?:\s+pro[\s-]+tem(?:pore)?)?|president(?:\s+of\s+the\s+senate)?(?:\s+pro[\s-]+tem(?:pore)?)?(?:\s+emeritus)?|(?:majority|minority|democratic|republican)\s+(?:floor\s+)?(?:leader|whip|caucus\s+(?:chair(?:person|man|woman)?|vice[\s-]chair(?:person|man|woman)?|secretary|treasurer)|conference\s+(?:chair(?:person|man|woman)?|vice[\s-]chair(?:person|man|woman)?|secretary)|policy\s+(?:chair(?:person|man|woman)?|vice[\s-]chair(?:person|man|woman)?))|(?:majority|minority)\s+\((?:democratic|republican)\)\s+leader|chairman(?:\s+of\s+the\s+council)?|chairperson\s+pro\s+tempore)(?:\s*[-–—]\s*(?:designate|elect))?:?$/iu;

const LEADER_TITLE_RE =
  /\b(?:speaker(?:\s+of\s+the\s+(?:house|assembly|senate))?(?:\s+pro[\s-]+tem(?:pore)?)?|president(?:\s+of\s+the\s+senate)?(?:\s+pro[\s-]+tem(?:pore)?)?|(?:assistant|deputy|chief\s+deputy|associate)?\s*(?:majority|minority|democratic|republican)\s+(?:floor\s+)?(?:leader|whip|caucus\s+chair(?:person|man|woman)?|conference\s+chair(?:person|man|woman)?|policy\s+chair(?:person|man|woman)?)|(?:majority|minority)\s+\((?:democratic|republican)\)\s+leader|(?:majority|minority)\s+caucus\s+(?:chair(?:person|man|woman)?|vice[\s-]chair(?:person|man|woman)?|secretary|treasurer)|chairman(?:\s+of\s+the\s+council)?|chairperson\s+pro\s+tempore)\b/iu;

const COMMITTEE_POST_RE =
  /\b(?:committee|subcommittee|appropriations|judiciary|ways\s+and\s+means|finance|rules\s+committee)\b/iu;

/**
 * Classifies a recognized leadership title into a chamber presiding role (`speaker` or `president`),
 * or `null` for non-presiding leadership posts (Pro Tempore, Majority/Minority Leader, Whip, etc.).
 */
export function classifyPresidingTitle(
  rawTitle: string,
  chamberKind: StateChamberKind,
): 'speaker' | 'president' | null {
  const clean = squash(rawTitle.replace(DESIGNATE_RE, ' ').replace(/[-–—:]+$/u, ''));
  if (isLieutenantGovernorTitle(clean)) return null;
  if (
    /\b(?:pro[\s-]+tem|deputy|assistant|vice|acting|interim|emeritus|former|past)\b/iu.test(clean)
  ) {
    return null;
  }
  if (/\b(?:majority|minority|whip|caucus|floor|conference|policy|committee)\b/iu.test(clean)) {
    return null;
  }
  if (/\bspeaker\b/iu.test(clean) && chamberKind !== 'upper') {
    return 'speaker';
  }
  if (/\bpresident\b/iu.test(clean) && chamberKind === 'upper') {
    return 'president';
  }
  if (/\bchairman\b/iu.test(clean) && chamberKind === 'legislature') {
    return 'speaker';
  }
  return null;
}

function isLeaderTitleText(segment: string): boolean {
  const clean = stripContactPii(segment);
  if (clean === '' || clean.length > 100) return false;
  if (CAUCUS_HEADING_RE.test(clean)) return false;
  if (NOISE_SEGMENT_RE.test(clean) && !/^office\s+of\s+the\s+speaker$/iu.test(clean)) {
    return false;
  }
  if (COMMITTEE_POST_RE.test(clean)) return false;
  return LEADER_TITLE_RE.test(clean);
}

/** Detects whether a page explicitly names the 2027 session, the prior session, or neither. */
export function detectPageSession(text: string): 'old' | 'new' | 'unspecified' {
  const hasNew =
    /\b(?:2027\s*[-–—]\s*2028|2026\s*[-–—]\s*2028|2027\s+(?:regular|organizational|legislative)?\s*session|70th\s+(?:legislative\s+)?assembly|105th\s+general\s+assembly|61st\s+legislature|133rd\s+legislature|195th\s+general\s+court|34th\s+legislature|thirty-fourth\s+legislature|84th\s+session|90th\s+legislature)\b/iu.test(
      text,
    );
  const hasOld =
    /\b(?:2025\s*[-–—]\s*2026|2025\s*[-–—]\s*26|2023\s*[-–—]\s*2024|104th\s+general\s+assembly|60th\s+legislature|132nd\s+legislature|194th\s+general\s+court|32nd\s+legislature|thirty-second\s+legislature|83rd\s+session|89th\s+legislature)\b/iu.test(
      text,
    );
  if (hasNew) return 'new';
  if (hasOld) return 'old';
  return 'unspecified';
}

function splitHtmlSegments(rawHtml: string): string[] {
  const stripped = rawHtml.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, '\n');
  const out: string[] = [];
  for (const part of stripped.split(/<[^>]+>/u)) {
    const clean = squash(decodeHtmlEntities(part));
    if (clean !== '') out.push(clean);
  }
  return out;
}

function hashPairs(
  pairs: readonly { readonly personKey: string; readonly rawTitle: string }[],
): string {
  const lines = pairs
    .map((p) => `${p.personKey}|${p.rawTitle.toLowerCase()}`)
    .sort()
    .join('\n');
  return createHash('sha256').update(lines).digest('hex').slice(0, 16);
}

// --- Structured source parsers -------------------------------------------------------------

type RawPair = {
  readonly rawTitle: string;
  readonly candidateName: string;
};

function parseOkNextData(body: string): {
  pairs: RawPair[];
  pageSession: 'old' | 'new' | 'unspecified';
} {
  const match = /<script\s+id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/iu.exec(body);
  if (match === null) return { pairs: [], pageSession: 'unspecified' };
  const parsed = JSON.parse(match[1] ?? '{}') as {
    props?: {
      pageProps?: {
        selectedLegislature?: { attributes?: { title?: string } };
        members?: { legislatureMembers?: readonly unknown[] };
      };
    };
  };
  const legTitle = parsed.props?.pageProps?.selectedLegislature?.attributes?.title ?? '';
  const pageSession = detectPageSession(legTitle);
  const rawMembers = parsed.props?.pageProps?.members?.legislatureMembers ?? [];
  const pairs: RawPair[] = [];
  for (const entry of rawMembers) {
    if (typeof entry !== 'object' || entry === null) continue;
    const attrs =
      (entry as { attributes?: Record<string, unknown> }).attributes ??
      (entry as Record<string, unknown>);
    const first = typeof attrs['firstName'] === 'string' ? attrs['firstName'] : '';
    const last = typeof attrs['lastName'] === 'string' ? attrs['lastName'] : '';
    const fullName = squash(`${first} ${last}`);
    if (fullName === '') continue;
    const leadershipsObj = attrs['leaderships'] as
      { data?: readonly unknown[] } | readonly unknown[] | undefined;
    const leaderships: readonly unknown[] = Array.isArray(leadershipsObj)
      ? (leadershipsObj as readonly unknown[])
      : ((leadershipsObj as { data?: readonly unknown[] } | undefined)?.data ?? []);
    const candidateTitles: string[] = [];
    const directTitle = typeof attrs['title'] === 'string' ? squash(attrs['title']) : '';
    if (directTitle !== '') candidateTitles.push(directTitle);
    for (const item of leaderships) {
      if (typeof item !== 'object' || item === null) continue;
      const la =
        (item as { attributes?: Record<string, unknown> }).attributes ??
        (item as Record<string, unknown>);
      const labelRole = la['labelRole'] as
        { data?: { attributes?: { name?: unknown } } } | undefined;
      const roleName =
        typeof labelRole?.data?.attributes?.name === 'string'
          ? labelRole.data.attributes.name
          : typeof la['title'] === 'string'
            ? la['title']
            : typeof la['name'] === 'string'
              ? la['name']
              : '';
      const cleanRole = squash(roleName);
      if (cleanRole !== '') candidateTitles.push(cleanRole);
    }
    for (const cleanTitle of candidateTitles) {
      if (COMMITTEE_POST_RE.test(cleanTitle)) continue;
      if (isLeaderTitleText(cleanTitle)) {
        pairs.push({ rawTitle: cleanTitle, candidateName: fullName });
      }
    }
  }
  return { pairs, pageSession };
}

function parseMsXml(body: string): {
  pairs: RawPair[];
  pageSession: 'old' | 'new' | 'unspecified';
} {
  const pairs: RawPair[] = [];
  const chairTitle = /<CHAIR_TITLE>([^<]+)<\/CHAIR_TITLE>/iu.exec(body)?.[1];
  const chairName = /<CHAIR_NAME>([^<]+)<\/CHAIR_NAME>/iu.exec(body)?.[1];
  if (chairTitle !== undefined && chairName !== undefined) {
    pairs.push({ rawTitle: squash(chairTitle), candidateName: squash(chairName) });
  }
  const protempTitle = /<PROTEMP_TITLE>([^<]+)<\/PROTEMP_TITLE>/iu.exec(body)?.[1];
  const protempName = /<PROTEMP_NAME>([^<]+)<\/PROTEMP_NAME>/iu.exec(body)?.[1];
  if (protempTitle !== undefined && protempName !== undefined) {
    pairs.push({ rawTitle: squash(protempTitle), candidateName: squash(protempName) });
  }
  return { pairs, pageSession: 'old' };
}

function parseUtJson(
  body: string,
  chamberKind: StateChamberKind,
): { pairs: RawPair[]; pageSession: 'old' | 'new' | 'unspecified' } {
  const parsed: unknown = JSON.parse(body);
  const rawList: readonly unknown[] = Array.isArray(parsed)
    ? (parsed as readonly unknown[])
    : typeof parsed === 'object' &&
        parsed !== null &&
        Array.isArray((parsed as { legislators?: unknown }).legislators)
      ? (parsed as { legislators: readonly unknown[] }).legislators
      : [];
  const want = chamberKind === 'upper' ? 'S' : 'H';
  const pairs: RawPair[] = [];
  for (const item of rawList) {
    if (typeof item !== 'object' || item === null) continue;
    const row = item as Record<string, unknown>;
    if (row['house'] !== want) continue;
    const pos = typeof row['position'] === 'string' ? squash(row['position']) : '';
    const name =
      typeof row['formatName'] === 'string'
        ? squash(row['formatName'])
        : typeof row['name'] === 'string'
          ? squash(row['name'])
          : '';
    if (pos !== '' && name !== '' && isLeaderTitleText(pos)) {
      pairs.push({ rawTitle: pos, candidateName: name });
    }
  }
  return { pairs, pageSession: 'unspecified' };
}

function parseSdJson(
  body: string,
  chamberKind: StateChamberKind,
): { pairs: RawPair[]; pageSession: 'old' | 'new' | 'unspecified' } {
  const list = JSON.parse(body) as readonly Record<string, unknown>[];
  const want = chamberKind === 'upper' ? 'S' : 'H';
  const pairs: RawPair[] = [];
  for (const row of list) {
    if (row['MemberType'] !== want) continue;
    const pos = typeof row['Position'] === 'string' ? squash(row['Position']) : '';
    const first = typeof row['FirstName'] === 'string' ? row['FirstName'] : '';
    const last = typeof row['LastName'] === 'string' ? row['LastName'] : '';
    const name = squash(`${first} ${last}`);
    if (pos !== '' && name !== '' && isLeaderTitleText(pos)) {
      pairs.push({ rawTitle: pos, candidateName: name });
    }
  }
  return { pairs, pageSession: 'old' };
}

function parseCtJson(
  body: string,
  chamberKind: StateChamberKind,
): { pairs: RawPair[]; pageSession: 'old' | 'new' | 'unspecified' } {
  const list = JSON.parse(body) as readonly Record<string, unknown>[];
  const want = chamberKind === 'upper' ? 'S' : 'H';
  const pairs: RawPair[] = [];
  for (const row of list) {
    if (row['office_code'] !== want) continue;
    const title = typeof row['title'] === 'string' ? squash(row['title']) : '';
    const first = typeof row['first_name'] === 'string' ? row['first_name'] : '';
    const last = typeof row['last_name'] === 'string' ? row['last_name'] : '';
    const name = squash(`${first} ${last}`);
    if (title !== '' && name !== '' && isLeaderTitleText(title)) {
      pairs.push({ rawTitle: title, candidateName: name });
    }
  }
  return { pairs, pageSession: 'unspecified' };
}

function parseOrOdata(
  body: string,
  chamberKind: StateChamberKind,
): { pairs: RawPair[]; pageSession: 'old' | 'new' | 'unspecified' } {
  const want = chamberKind === 'upper' ? 'S' : 'H';
  const pairs: RawPair[] = [];
  const seen = new Set<string>();
  let sawNew = false;
  for (const match of body.matchAll(/<entry>[\s\S]*?<\/entry>/gu)) {
    const block = match[0];
    const sk = /<d:SessionKey[^>]*>([^<]+)<\/d:SessionKey>/u.exec(block)?.[1] ?? '';
    const ch = /<d:Chamber[^>]*>([^<]+)<\/d:Chamber>/u.exec(block)?.[1] ?? '';
    const title = /<d:Title[^>]*>([^<]+)<\/d:Title>/u.exec(block)?.[1] ?? '';
    if (ch !== want || !sk.startsWith('202')) continue;
    if (sk.startsWith('2027')) sawNew = true;
    const cleanTitle = squash(title);
    if (!isLeaderTitleText(cleanTitle)) continue;
    const first = /<d:FirstName[^>]*>([^<]+)<\/d:FirstName>/u.exec(block)?.[1] ?? '';
    const last = /<d:LastName[^>]*>([^<]+)<\/d:LastName>/u.exec(block)?.[1] ?? '';
    const name = squash(`${first} ${last}`);
    const key = `${name}|${cleanTitle}`;
    if (name !== '' && !seen.has(key)) {
      seen.add(key);
      pairs.push({ rawTitle: cleanTitle, candidateName: name });
    }
  }
  return { pairs, pageSession: sawNew ? 'new' : 'old' };
}

function extractBracketOrInline(segment: string): RawPair | null {
  // Check bracketed/parenthesized title first, e.g. "Jane Doe (Speaker)" or "Speaker - Jane Doe [R]"
  const paren = /^(.+?)\s*\(([^()]{3,80})\)\s*$/u.exec(segment);
  if (paren !== null) {
    const left = squash(paren[1] ?? '');
    const right = squash(paren[2] ?? '');
    if (isLeaderTitleText(right) && left !== '') {
      return { rawTitle: right, candidateName: left };
    }
    if (isLeaderTitleText(left) && right !== '') {
      return { rawTitle: left, candidateName: right };
    }
  }

  const dash = /^(.+?)\s+[-–—:]\s+(.+)$/u.exec(segment);
  if (dash !== null) {
    const left = squash(dash[1] ?? '');
    const right = squash(dash[2] ?? '');
    if (isLeaderTitleText(left) && !isLeaderTitleText(right)) {
      return { rawTitle: left, candidateName: right };
    }
    if (isLeaderTitleText(right) && !isLeaderTitleText(left)) {
      return { rawTitle: right, candidateName: left };
    }
  }

  // Inline title prefix such as "Speaker of the House Jill Krowinski" or "Speaker Carl E. Heastie"
  const inline = new RegExp(`^(${LEADER_TITLE_RE.source})\\s+([A-Z][\\w.'’\\s-]+)$`, 'iu').exec(
    segment,
  );
  if (inline !== null) {
    const rawTitle = squash(inline[1] ?? '');
    const candidateName = squash(inline[2] ?? '');
    if (rawTitle !== '' && candidateName !== '' && !isLeaderTitleText(candidateName)) {
      return { rawTitle, candidateName };
    }
  }

  return null;
}

function extractHtmlOrPdfLeaders(
  source: StateLeaderSource,
  segments: readonly string[],
  roster: readonly IndexedRosterMember[],
): {
  readonly leaders: ExtractedLeader[];
  readonly unlinked: UnlinkedLeaderTitle[];
  readonly nonMemberExcluded: number;
} {
  const leaders: ExtractedLeader[] = [];
  const unlinked: UnlinkedLeaderTitle[] = [];
  let nonMemberExcluded = 0;
  const seen = new Set<string>();
  const otherChamber: StateChamberKind =
    source.chamberKind === 'lower'
      ? 'upper'
      : source.chamberKind === 'upper'
        ? 'lower'
        : 'legislature';

  const neighborOffsets =
    source.titleSide === 'before' ? [1, 2] : source.titleSide === 'after' ? [-1, -2] : [0, 1, -1];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = stripContactPii(segments[i] ?? '');
    if (seg === '' || seg.length > 120) continue;
    if (CAUCUS_HEADING_RE.test(seg)) continue;
    if (NOISE_SEGMENT_RE.test(seg) && !/^office\s+of\s+the\s+speaker$/iu.test(seg)) continue;

    // 1. If the whole segment is NOT a pure standalone leadership title, try bracketed/inline pair.
    const isPureTitle = PURE_LEADER_TITLE_RE.test(seg);
    const inline = isPureTitle ? null : extractBracketOrInline(seg);
    if (inline !== null) {
      if (isLieutenantGovernorTitle(inline.rawTitle)) {
        nonMemberExcluded += 1;
        continue;
      }
      const hit = matchLeaderMember(
        inline.candidateName,
        source.chamberKind,
        roster,
        source.surnameOnly !== undefined ? { surnameOnly: source.surnameOnly } : {},
      );
      if (hit !== null) {
        const key = `${hit.personKey}|${inline.rawTitle.toLowerCase()}`;
        if (!seen.has(key)) {
          seen.add(key);
          leaders.push({
            state: source.state,
            chamber: source.chamber,
            personKey: hit.personKey,
            memberName: hit.name,
            rawTitle: inline.rawTitle,
            presidingRole: classifyPresidingTitle(inline.rawTitle, source.chamberKind),
            designate: DESIGNATE_RE.test(inline.rawTitle),
          });
        }
        continue;
      }
      // On shared pages, skip titles belonging to a member of the other chamber.
      if (
        source.sharedPage === true &&
        matchLeaderMember(inline.candidateName, otherChamber, roster) !== null
      ) {
        continue;
      }
      if (
        source.exOfficioLtGov &&
        classifyPresidingTitle(inline.rawTitle, source.chamberKind) === 'president'
      ) {
        nonMemberExcluded += 1;
        continue;
      }
      if (source.titleSide === 'same_line') {
        unlinked.push({
          state: source.state,
          chamber: source.chamber,
          rawTitle: inline.rawTitle,
          candidateText: inline.candidateName,
        });
      }
      continue;
    }

    if (!isLeaderTitleText(seg)) continue;
    if (isLieutenantGovernorTitle(seg)) {
      nonMemberExcluded += 1;
      continue;
    }

    let matched: ChamberRosterMember | null = null;
    let matchedOtherChamber = false;
    let firstCandidate = '';

    for (const off of neighborOffsets) {
      if (off === 0) continue;
      const idx = i + off;
      if (idx < 0 || idx >= segments.length) continue;
      const cand = stripContactPii(segments[idx] ?? '');
      if (cand === '' || cand.length > 80) continue;
      // Skip intervening party or district tags like "R", "D", "District 78"
      if (/^(?:[RDI]|District\s+\d+|Senator|Representative)$/iu.test(cand)) continue;
      if (firstCandidate === '') firstCandidate = cand;
      const hit = matchLeaderMember(
        cand,
        source.chamberKind,
        roster,
        source.surnameOnly !== undefined ? { surnameOnly: source.surnameOnly } : {},
      );
      if (hit !== null) {
        matched = hit;
        break;
      }
      if (source.sharedPage === true && matchLeaderMember(cand, otherChamber, roster) !== null) {
        matchedOtherChamber = true;
        break;
      }
    }

    if (matched !== null) {
      const key = `${matched.personKey}|${seg.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        leaders.push({
          state: source.state,
          chamber: source.chamber,
          personKey: matched.personKey,
          memberName: matched.name,
          rawTitle: seg,
          presidingRole: classifyPresidingTitle(seg, source.chamberKind),
          designate: DESIGNATE_RE.test(seg),
        });
      }
    } else if (matchedOtherChamber) {
      continue;
    } else if (
      source.exOfficioLtGov &&
      classifyPresidingTitle(seg, source.chamberKind) === 'president'
    ) {
      nonMemberExcluded += 1;
    } else if (firstCandidate !== '') {
      unlinked.push({
        state: source.state,
        chamber: source.chamber,
        rawTitle: seg,
        candidateText: firstCandidate,
      });
    }
  }

  return { leaders, unlinked, nonMemberExcluded };
}

/**
 * Extracts leadership roles from one chamber's fetched page using the state's sitting roster.
 * Never fetches, strips all contact PII, holds known-broken sources, and excludes non-member
 * Lieutenant Governors.
 */
export function parseChamberLeaders(
  source: StateLeaderSource,
  body: string,
  stateRoster: readonly ChamberRosterMember[],
): ChamberLeadersParseResult {
  if (source.held) {
    return {
      state: source.state,
      chamber: source.chamber,
      held: true,
      holdReason: source.holdReason ?? 'source held',
      pageSession: 'old',
      pageHash: hashPairs([]),
      leaders: [],
      unlinked: [],
      nonMemberExcluded: 0,
    };
  }

  const indexed = indexRoster(stateRoster);

  if (
    source.format === 'ok_next_data' ||
    source.format === 'ms_xml' ||
    source.format === 'ut_json' ||
    source.format === 'sd_json' ||
    source.format === 'ct_json' ||
    source.format === 'or_odata'
  ) {
    const structured =
      source.format === 'ok_next_data'
        ? parseOkNextData(body)
        : source.format === 'ms_xml'
          ? parseMsXml(body)
          : source.format === 'ut_json'
            ? parseUtJson(body, source.chamberKind)
            : source.format === 'sd_json'
              ? parseSdJson(body, source.chamberKind)
              : source.format === 'ct_json'
                ? parseCtJson(body, source.chamberKind)
                : parseOrOdata(body, source.chamberKind);

    const leaders: ExtractedLeader[] = [];
    const unlinked: UnlinkedLeaderTitle[] = [];
    let nonMemberExcluded = 0;
    const seen = new Set<string>();

    for (const pair of structured.pairs) {
      if (isLieutenantGovernorTitle(pair.rawTitle)) {
        nonMemberExcluded += 1;
        continue;
      }
      const hit = matchLeaderMember(
        pair.candidateName,
        source.chamberKind,
        indexed,
        source.surnameOnly !== undefined ? { surnameOnly: source.surnameOnly } : {},
      );
      if (hit === null) {
        if (
          source.exOfficioLtGov &&
          classifyPresidingTitle(pair.rawTitle, source.chamberKind) === 'president'
        ) {
          nonMemberExcluded += 1;
        } else {
          unlinked.push({
            state: source.state,
            chamber: source.chamber,
            rawTitle: pair.rawTitle,
            candidateText: pair.candidateName,
          });
        }
        continue;
      }
      const key = `${hit.personKey}|${pair.rawTitle.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      leaders.push({
        state: source.state,
        chamber: source.chamber,
        personKey: hit.personKey,
        memberName: hit.name,
        rawTitle: pair.rawTitle,
        presidingRole: classifyPresidingTitle(pair.rawTitle, source.chamberKind),
        designate: DESIGNATE_RE.test(pair.rawTitle),
      });
    }

    return {
      state: source.state,
      chamber: source.chamber,
      held: false,
      holdReason: null,
      pageSession: structured.pageSession,
      pageHash: hashPairs(leaders),
      leaders,
      unlinked,
      nonMemberExcluded,
    };
  }

  const segments =
    source.format === 'pdf_lines'
      ? body
          .split(/\r?\n|\t/u)
          .map((s) => squash(s))
          .filter(Boolean)
      : splitHtmlSegments(body);

  const pageSession = detectPageSession(segments.join(' '));
  const { leaders, unlinked, nonMemberExcluded } = extractHtmlOrPdfLeaders(
    source,
    segments,
    indexed,
  );

  return {
    state: source.state,
    chamber: source.chamber,
    held: false,
    holdReason: null,
    pageSession,
    pageHash: hashPairs(leaders),
    leaders,
    unlinked,
    nonMemberExcluded,
  };
}

/**
 * Derives a guarded `PresidingOfficerEntry` decision from a parsed leadership page, enforcing
 * held-source exclusions, non-member Lieutenant Governor exclusions, and old-session end-date
 * guards so old-session pages never open roles in the 2027 session.
 */
export function derivePresidingOfficer(
  source: StateLeaderSource,
  parsed: ChamberLeadersParseResult,
  opts: {
    readonly priorSessionStart: string;
    readonly observedOn: string;
    readonly previousSessionHash?: string | null;
  },
): PresidingTransitionDecision {
  if (source.held || parsed.held) {
    return { allowed: false, reason: 'source_held' };
  }
  if (source.exOfficioLtGov && source.chamberKind === 'upper') {
    return { allowed: false, reason: 'lieutenant_governor' };
  }
  const presiding = parsed.leaders.find((leader) => leader.presidingRole !== null);
  if (presiding === undefined || presiding.presidingRole === null) {
    return { allowed: false, reason: 'non_member' };
  }
  const customTitles =
    source.chamber === 'dc-legislature'
      ? (['Chairman', 'Chair', 'Chairman of the Council'] as const)
      : undefined;

  return guardPresidingTransition({
    state: source.state,
    chamber: source.chamber,
    title: presiding.presidingRole,
    ...(customTitles !== undefined ? { titles: customTitles } : {}),
    rawTitle: presiding.rawTitle,
    person: presiding.personKey,
    isChamberMember: true,
    held: source.held,
    designate: presiding.designate,
    firstDayNewSession: source.firstDay2027,
    priorSessionStart: opts.priorSessionStart,
    observedOn: opts.observedOn,
    pageSession: parsed.pageSession,
    pageHash: parsed.pageHash,
    ...(opts.previousSessionHash !== undefined
      ? { previousSessionHash: opts.previousSessionHash }
      : {}),
  });
}

/** Convenience wrapper returning the accepted presiding entry or null. */
export function presidingEntryOrNull(
  decision: PresidingTransitionDecision,
): PresidingOfficerEntry | null {
  return decision.allowed ? decision.entry : null;
}
