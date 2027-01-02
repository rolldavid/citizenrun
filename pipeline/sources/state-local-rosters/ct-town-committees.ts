// Connecticut municipal party town committee member rosters (Conn. Gen. Stat. §§ 9-390, 9-392).
//
// Covers two disjoint, table-driven sets of Connecticut town Democratic and Republican committee
// rosters with zero overlap against each other or against municipal endorsement certificate
// filings:
// 1. Official municipal town-site party committee pages (Salem, Lisbon, and Preston, both parties).
// 2. Verified Connecticut town Democratic and Republican committee member websites.
//
// Strict data-quality and privacy guards:
// - Never invents term dates: keeps printed 2026-2028 terms (2026-03-09 to 2028-03-13 under
//   Conn. Gen. Stat. § 9-392) only where the page explicitly prints a 2026 or 2026-2028 term,
//   and leaves termStart/termEnd null on every undated page.
// - Excludes alternates, honorary members, ex-officio members, associate members, emeritus/emerita
//   members, deceased/in-memoriam entries, vacancies, and lists of public elected officials.
// - Drops all email addresses, phone numbers, URLs, and street/mailing addresses at parse time
//   before constructing any row or quote, and verifies zero contact leakage via cleanRows.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['ct-town-site-party-committees', 'ct-town-committees'] as const;

export const CT_TOWN_SITE_PRIMARY_URL =
  'https://www.salemct.gov/374/Salem-Democratic-Town-Committee';
export const CT_TOWN_COMMITTEES_PRIMARY_URL =
  'https://www.westportdemocrats.org/officers-members-2026-2028/';

/** Statutory 2026-2028 CT town committee term dates (Conn. Gen. Stat. §§ 9-392, 9-425). */
export const CT_2026_TERM_START = '2026-03-09';
export const CT_2026_TERM_END = '2028-03-13';
/** Pages whose modification metadata is older than March 2026 are held as stale prior-cycle lists. */
export const CT_2026_MODIFIED_FLOOR = '2026-03-01';

const SEP = ' … ';
const MAX_HTML_BYTES = 2_500_000;

export type CtParty = 'democratic' | 'republican';

export type CtCommitteeParserMode =
  | 'salem_table'
  | 'lisbon_list'
  | 'preston_table'
  | 'section_lines'
  | 'heading_cards'
  | 'comma_list'
  | 'old_lyme_table';

export type CtCommitteeTermMode = 'printed_table' | 'cycle_2026_2028' | 'unknown';

export type CtTownCommitteeTarget = {
  readonly town: string;
  readonly party: CtParty;
  readonly sourceKind: 'town_site' | 'committee_site';
  readonly url: string;
  readonly host: string;
  readonly mode: CtCommitteeParserMode;
  readonly termMode: CtCommitteeTermMode;
  /** Required marker on the fetched HTML when termMode is 'cycle_2026_2028'. */
  readonly cycleMarker?: RegExp | undefined;
  /** Optional heading or line pattern marking where member extraction begins. */
  readonly startAfter?: RegExp | undefined;
  /** Optional heading or line pattern where member extraction stops immediately. */
  readonly stopBefore?: RegExp | undefined;
  /** Optional heading tag selector for 'heading_cards' mode. */
  readonly cardHeadingSelector?: string | undefined;
  /** Optional extra line filter specific to a site layout. */
  readonly skipLine?: RegExp | undefined;
  /** Whether standalone District/Ward lines precede member groups (default true). */
  readonly trackDistrictHeadings?: boolean | undefined;
};

/**
 * Verified official municipal town-site pages carrying Democratic and Republican town committee
 * member blocks (Salem, Lisbon, and Preston).
 */
export const CT_TOWN_SITE_TARGETS: readonly CtTownCommitteeTarget[] = [
  {
    town: 'Salem',
    party: 'democratic',
    sourceKind: 'town_site',
    url: 'https://www.salemct.gov/374/Salem-Democratic-Town-Committee',
    host: 'www.salemct.gov',
    mode: 'salem_table',
    termMode: 'printed_table',
  },
  {
    town: 'Salem',
    party: 'republican',
    sourceKind: 'town_site',
    url: 'https://www.salemct.gov/375/Salem-Republican-Town-Committee',
    host: 'www.salemct.gov',
    mode: 'salem_table',
    termMode: 'printed_table',
  },
  {
    town: 'Lisbon',
    party: 'democratic',
    sourceKind: 'town_site',
    url: 'https://www.lisbonct.gov/210/Lisbon-Democrat-Town-Committee',
    host: 'www.lisbonct.gov',
    mode: 'lisbon_list',
    termMode: 'unknown',
  },
  {
    town: 'Lisbon',
    party: 'republican',
    sourceKind: 'town_site',
    url: 'https://www.lisbonct.gov/208/Lisbon-Republican-Town-Committee',
    host: 'www.lisbonct.gov',
    mode: 'lisbon_list',
    termMode: 'unknown',
  },
  {
    town: 'Preston',
    party: 'democratic',
    sourceKind: 'town_site',
    url: 'https://www.prestonct.gov/307/Democratic-Town-Committee',
    host: 'www.prestonct.gov',
    mode: 'preston_table',
    termMode: 'unknown',
  },
  {
    town: 'Preston',
    party: 'republican',
    sourceKind: 'town_site',
    url: 'https://www.prestonct.gov/337/Republican-Town-Committee',
    host: 'www.prestonct.gov',
    mode: 'preston_table',
    termMode: 'unknown',
  },
] as const;

/**
 * Verified Connecticut town Democratic and Republican party committee member pages.
 * Every host was checked against robots.txt (allowed under User-agent: *) and live-verified;
 * expired lists, bot-challenged hosts, lists of public town officials, and towns covered by
 * municipal town sites or clerk endorsement certificates are excluded.
 */
export const CT_PARTY_SITE_TARGETS: readonly CtTownCommitteeTarget[] = [
  {
    town: 'Andover',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://andoverctdems.com/about/',
    host: 'andoverctdems.com',
    mode: 'comma_list',
    termMode: 'unknown',
    startAfter: /^committee\s+members$/iu,
    stopBefore: /^(?:meeting\s+schedule|andover\s+democratic\s+leadership|board\s+of\b)/iu,
  },
  {
    town: 'Avon',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://avonctdems.com/democratic-town-committee',
    host: 'avonctdems.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^dtc\s+leadership$/iu,
  },
  {
    town: 'Bethany',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://bethanydtc.com/democratic-team',
    host: 'bethanydtc.com',
    mode: 'heading_cards',
    termMode: 'unknown',
    cardHeadingSelector: 'h2, h4',
    startAfter: /^our\s+democratic\s+town\s+committee$/iu,
    stopBefore: /^we\s+are\s+proud\s+of\s+our\s+democrats/iu,
  },
  {
    town: 'Bloomfield',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.bloomfieldctdems.com/team',
    host: 'www.bloomfieldctdems.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^executive\s+committee$/iu,
  },
  {
    town: 'Bridgewater',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.brtc-ct.org/',
    host: 'www.brtc-ct.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^republican\s+town\s+committee$/iu,
    stopBefore: /^follow\s+us/iu,
  },
  {
    town: 'Brookfield',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.brookfieldgop.com/',
    host: 'www.brookfieldgop.com',
    mode: 'comma_list',
    termMode: 'unknown',
    startAfter: /^brtc\s+members$/iu,
    stopBefore:
      /^(?:committees|audit|upcoming|contact|donate|events|join|follow|paid\s+for|voter\s+registration|about|home)/iu,
  },
  {
    town: 'Cheshire',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.cheshiredem.org/officers-and-members.html',
    host: 'www.cheshiredem.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028/u,
    startAfter: /cdtc\s+membership\s+roster\s+2026/iu,
    stopBefore: /^(?:ex-?officio|emerit[ao])/iu,
  },
  {
    town: 'Colebrook',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://colebrookctdems.org/committee-members',
    host: 'colebrookctdems.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^democratic\s+town\s+committee\s+members$/iu,
    stopBefore: /^our\s+services$/iu,
  },
  {
    town: 'Coventry',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.coventryctrtc.org/rtc-members.html',
    host: 'www.coventryctrtc.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^town\s+committee\s+members$/iu,
    stopBefore: /^(?:volunteer|contribute|engage|paid\s+for|can't\s+make)/iu,
  },
  {
    town: 'Danbury',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://danburydemocrats.com/wards',
    host: 'danburydemocrats.com',
    mode: 'heading_cards',
    termMode: 'unknown',
    cardHeadingSelector: 'h3, h4',
    startAfter: /^filter\s+committee\s+members$/iu,
    stopBefore: /^ward\s+1\b/iu,
  },
  {
    town: 'Danbury',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.danburygop.com/members-1',
    host: 'www.danburygop.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s+republican\s+town\s+committee\s+members/iu,
    startAfter: /2026\s+republican\s+town\s+committee\s+members/iu,
    stopBefore: /^alternate\b/iu,
  },
  {
    town: 'East Lyme',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.eastlymedemocrats.org/copy-2-our-members',
    host: 'www.eastlymedemocrats.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028\s+term/iu,
    startAfter: /^officers$/iu,
  },
  {
    town: 'Ellington',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.ellington-ertc.org/ertc-officers--members.html',
    host: 'www.ellington-ertc.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers$/iu,
    stopBefore: /^paid\s+for\b/iu,
  },
  {
    town: 'Goshen',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.goshenctdems.com/about-5',
    host: 'www.goshenctdems.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^executive\s+committee$/iu,
    stopBefore: /^we\s+meet\b/iu,
  },
  {
    town: 'Granby',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.granbydems.org/granby-dtc-officers-and-members',
    host: 'www.granbydems.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^granby\s+democratic\s+town\s+committee\s+officers$/iu,
    stopBefore: /^(?:paid\s+for|get\s+involved|contact|subscribe)/iu,
  },
  {
    town: 'Greenwich',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://greenwichdemocrats.org/about/town-committee-members/',
    host: 'greenwichdemocrats.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*(?:20)?28\s+term/iu,
    startAfter: /^officers$/iu,
    stopBefore: /^(?:look\s+up\s+your\s+district|interested\s+in\s+joining)/iu,
  },
  {
    town: 'Greenwich',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.greenwichrepublicans.com/rtc_members',
    host: 'www.greenwichrepublicans.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^meet\s+your\s+republican\s+town\s+committee\s+members$/iu,
    stopBefore: /^(?:\*?\s*district\s+leader\s*[-–—]|get\s+involved)/iu,
  },
  {
    town: 'Hamden',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.hamdendems.com/members',
    host: 'www.hamdendems.com',
    mode: 'comma_list',
    termMode: 'unknown',
    startAfter: /^members$/iu,
  },
  {
    town: 'Harwinton',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.harwintonrtc.com/members',
    host: 'www.harwintonrtc.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^join\s+hrtc\s+today$/iu,
    stopBefore: /^(?:paid\s+for|contact|subscribe|follow)/iu,
  },
  {
    town: 'Killingworth',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://killingworthdemocrats.org/our-committee/',
    host: 'killingworthdemocrats.org',
    mode: 'section_lines',
    termMode: 'unknown',
    stopBefore:
      /^(?:share\s+this|like\s+loading|follow\s+us|attend\s+a\s+meeting|make\s+a\s+donation|mailing\s+list|news\s+and\s+announcements)/iu,
  },
  {
    town: 'Lebanon',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.lebanonctdems.org/committeemembers',
    host: 'www.lebanonctdems.org',
    mode: 'heading_cards',
    termMode: 'unknown',
    cardHeadingSelector: 'h1, h2, h3, h4, p',
    startAfter: /^our\s+current\s+members$/iu,
    stopBefore: /^(?:paid\s+for|contact|subscribe|follow)/iu,
  },
  {
    town: 'Litchfield',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://litchfielddemocrats.com/members/',
    host: 'litchfielddemocrats.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers\s*&\s*members$/iu,
    stopBefore: /^ct\s+state\s+central\s+committee/iu,
  },
  {
    town: 'Middlebury',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.middleburydemocrats.com/mdtc-endorsed',
    host: 'www.middleburydemocrats.com',
    mode: 'heading_cards',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*(?:20)?28\s+dtc\s+members/iu,
    cardHeadingSelector: 'h1, h2, h3, h4',
    startAfter: /2026\s*[-–—]\s*(?:20)?28\s+dtc\s+members/iu,
  },
  {
    town: 'Middlefield',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://middlefieldctdems.org/town-committee-members/',
    host: 'middlefieldctdems.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers$/iu,
    stopBefore: /^honorary\s+members$/iu,
  },
  {
    town: 'Montville',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.montvillectdemocrats.org/about',
    host: 'www.montvillectdemocrats.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^our\s+members$/iu,
    stopBefore: /^(?:paid\s+for|contact|subscribe|follow)/iu,
  },
  {
    town: 'New Britain',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://newbritaindemocrats.com/members',
    host: 'newbritaindemocrats.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^new\s+britain\s+democratic\s+town\s+committee\s+members$/iu,
    stopBefore: /^associate\s+members$/iu,
  },
  {
    town: 'New Canaan',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.newcanaandems.info/about',
    host: 'www.newcanaandems.info',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^meet\s+the\s+team$/iu,
    stopBefore: /^dtc\s+by\s*laws$/iu,
  },
  {
    town: 'New Canaan',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://newcanaanrepublicans.org/rtc-members/',
    host: 'newcanaanrepublicans.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028\s+term/iu,
    startAfter: /2026\s*[-–—]\s*2028\s+term/iu,
    stopBefore: /^(?:copyright|paid\s+for)/iu,
  },
  {
    town: 'Old Lyme',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.oldlymedtc.com/new-2026-2028-dtc-members.html',
    host: 'www.oldlymedtc.com',
    mode: 'old_lyme_table',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028\s+old\s+lyme\s+dtc\s+members/iu,
  },
  {
    town: 'Pomfret',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.pomfretdemocrats.com/members',
    host: 'www.pomfretdemocrats.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s+members\s+of\s+the\s+pdtc/iu,
    startAfter: /2026\s+members\s+of\s+the\s+pdtc/iu,
    stopBefore: /^(?:the\s+pomfret\s+democratic|for\s+more\s+information|dtc\s+chair)/iu,
  },
  {
    town: 'Pomfret',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.pomfretgop.com/members',
    host: 'www.pomfretgop.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^current\s+members$/iu,
    stopBefore: /^(?:transparency|who\s+do\s+your|setting\s+the\s+record)/iu,
  },
  {
    town: 'Portland',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.portlandctdtc.com/committee-members',
    host: 'www.portlandctdtc.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^committee\s+members$/iu,
    stopBefore: /^(?:paid\s+for|contact|subscribe|follow)/iu,
  },
  {
    town: 'Redding',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://reddingdemocrats.org/members',
    host: 'reddingdemocrats.org',
    mode: 'comma_list',
    termMode: 'unknown',
    startAfter: /^members\s+of\s+the\s+redding\s+democratic\s+town\s+committee$/iu,
    stopBefore: /^associate\s+members/iu,
  },
  {
    town: 'Ridgefield',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://ridgefielddems.net/about/',
    host: 'ridgefielddems.net',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers$/iu,
    stopBefore: /^(?:copyright|paid\s+for)/iu,
  },
  {
    town: 'Sharon',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.sharondtc.org/members',
    host: 'www.sharondtc.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /our\s+current\s+members\s+and\s+officers/iu,
    stopBefore: /^(?:paid\s+for|contact|honorary|associate|emerit)/iu,
  },
  {
    town: 'Southbury',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://southburygop.com/about/',
    host: 'southburygop.com',
    mode: 'comma_list',
    termMode: 'unknown',
    startAfter: /^rtc\s+membership$/iu,
    stopBefore: /^alternates\b/iu,
  },
  {
    town: 'Southington',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://southingtondemocrats.org/sdtc-members',
    host: 'southingtondemocrats.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /elected\s+(?:january|march),?\s+2026/iu,
    startAfter: /^officers\b/iu,
    stopBefore: /^honorary\s+committee\s+members$/iu,
  },
  {
    town: 'Stamford',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://stamforddems.com/city-committee-members/',
    host: 'stamforddems.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028/u,
    startAfter: /^officers\s*&\s*members(?:\s*\(?\s*2026.*)?$/iu,
    stopBefore: /^alternates$/iu,
    trackDistrictHeadings: false,
  },
  {
    town: 'Suffield',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.suffielddemocrats.com/members/',
    host: 'www.suffielddemocrats.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /as\s+of\s+\d{1,2}\/\d{1,2}\/26\b|2026\s*[-–—]\s*(?:20)?28\s+dtc/iu,
    startAfter: /^full\s+members$/iu,
    stopBefore: /^(?:associate\s+members|honorary\s+members|recent\s+posts)/iu,
  },
  {
    town: 'Suffield',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.suffieldrepublicans.com/members',
    host: 'www.suffieldrepublicans.com',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^current\s+members$/iu,
    stopBefore: /^honorary\s+members$/iu,
  },
  {
    town: 'Tolland',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.tollandrepublicans.org/trtc-officers--members.html',
    host: 'www.tollandrepublicans.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers\.?$/iu,
    stopBefore: /^(?:paid\s+for|our\s+why|elected\s+town\s+officials)/iu,
  },
  {
    town: 'Torrington',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.torringtondems.com/our-membership',
    host: 'www.torringtondems.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s+to\s+2028\s+term/iu,
    startAfter: /2026\s+to\s+2028\s+term/iu,
    stopBefore: /^(?:honorary\s+members|our\s+members\s+also|in\s+addition)/iu,
  },
  {
    town: 'Torrington',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.torringtonrepublicans.org/committee-members.html',
    host: 'www.torringtonrepublicans.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^committee\s+members:?$/iu,
    stopBefore: /^annual\s+contribution/iu,
  },
  {
    town: 'Trumbull',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.trumbullgop.org/members',
    host: 'www.trumbullgop.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^district\s+1$/iu,
  },
  {
    town: 'Washington',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://washingtondems.org/about-us/who-we-are/',
    host: 'washingtondems.org',
    mode: 'heading_cards',
    termMode: 'unknown',
    cardHeadingSelector: 'h4',
  },
  {
    town: 'Washington',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.washingtonrtc.org/team',
    host: 'www.washingtonrtc.org',
    mode: 'heading_cards',
    termMode: 'unknown',
    cardHeadingSelector: 'h2',
  },
  {
    town: 'Waterford',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.waterfordctdemocrats.com/members',
    host: 'www.waterfordctdemocrats.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /updated\s+\d{1,2}\/\d{1,2}\/26(?:\D|$)/iu,
    startAfter: /^executive\s+committee$/iu,
    stopBefore: /^updated\s+\d/iu,
  },
  {
    town: 'Watertown',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://watertowndems.org/committee-members/',
    host: 'watertowndems.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /2026\s*[-–—]\s*2028/u,
    startAfter: /^the\s+democratic\s+town\s+committee\s+2026/iu,
  },
  {
    town: 'Westport',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.westportdemocrats.org/officers-members-2026-2028/',
    host: 'www.westportdemocrats.org',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /officers\s*&\s*members\s+2026\s*[-–—]\s*2028/iu,
    startAfter: /^officers\s*&\s*members\s+2026/iu,
    stopBefore: /^2024\s*[-–—]\s*(?:20)?26\b/iu,
  },
  {
    town: 'Westport',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.westportrepublicans.com/officers-members',
    host: 'www.westportrepublicans.com',
    mode: 'section_lines',
    termMode: 'cycle_2026_2028',
    cycleMarker: /revised\s+0?\d\/\d{1,2}\/2026\b/iu,
    startAfter: /^our\s+committee\s+members$/iu,
    stopBefore: /^\*\s*district\s+leader\b/iu,
  },
  {
    town: 'Willington',
    party: 'republican',
    sourceKind: 'committee_site',
    url: 'https://www.willington-republicans.org/wrtc-officers--members.html',
    host: 'www.willington-republicans.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^officers\.?$/iu,
    stopBefore: /^(?:volunteer|contribute|engage|join\s+our\s+team|paid\s+for|©)/iu,
  },
  {
    town: 'Wolcott',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://wolcottdems.org/our-committee/',
    host: 'wolcottdems.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^committee\s+members$/iu,
    stopBefore: /^(?:state\s+central\s+committee|paid\s+for)/iu,
  },
  {
    town: 'Woodbridge',
    party: 'democratic',
    sourceKind: 'committee_site',
    url: 'https://www.woodbridgedems.org/about',
    host: 'www.woodbridgedems.org',
    mode: 'section_lines',
    termMode: 'unknown',
    startAfter: /^current\s+elected\s+officers$/iu,
    stopBefore: /^(?:paid\s+for|how\s+to\s+join|meetings)/iu,
  },
] as const;

export const CT_TOWN_SITE_PARTY_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Town Committee Member Rosters — Official Connecticut Town Websites',
  publisher: 'Towns of Salem, Lisbon, and Preston, Connecticut',
  url: CT_TOWN_SITE_PRIMARY_URL,
  hosts: ['www.salemct.gov', 'www.lisbonct.gov', 'www.prestonct.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Official Connecticut municipal website member blocks for Democratic and Republican town committees in Salem, Lisbon, and Preston (Conn. Gen. Stat. §§ 9-390, 9-392). Keeps Salem printed 2026-2028 terms, leaves Lisbon and Preston terms unknown, and strips all emails and phone numbers at parse time.',
};

export const CT_TOWN_COMMITTEES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'CT',
  name: 'Town Committee Member Rosters — Connecticut Democratic and Republican Town Committees',
  publisher: 'Connecticut Democratic and Republican Town Committees',
  url: CT_TOWN_COMMITTEES_PRIMARY_URL,
  hosts: ['www.westportdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Verified member rosters published by Connecticut Democratic and Republican town committees (Conn. Gen. Stat. §§ 9-390, 9-392). Marks 2026-2028 terms only where explicitly printed, leaves all undated lists with unknown term dates, excludes alternates/honorary/associate/ex-officio/emeritus members, and drops all emails, phones, and street addresses at parse time.',
};

export const CT_TOWN_COMMITTEES_SOURCES: readonly DirectorySource[] = [
  CT_TOWN_SITE_PARTY_COMMITTEES,
  CT_TOWN_COMMITTEES,
] as const;

// Non-member, alternate, honorary, ex-officio, associate, emeritus, deceased, and vacancy markers.
const EXCLUDED_MEMBER_RE =
  /\b(?:alternate\w*|honorary|ex-?officio|associate\w*|emerit(?:us|a|i)|deceased|in\s+memoriam|vacan\w*|open\s+seat|unfilled|tbd|none|n\/a|pending|resigned|former|past\s+chair|removed|missing)\b/iu;

// PII patterns stripped strictly at parse time before any name or quote is built.
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{3,4}\b/gu;
const URL_RE = /https?:\/\/\S+|\bwww\.\S+/giu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b.*$/iu;
const ADDRESS_RE =
  /\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Ln|Lane|Dr(?:ive)?|Ct|Court|Cir(?:cle)?|Pl(?:ace)?|Way|Blvd|Boulevard|Ter(?:race)?|Pkwy|Parkway|Trl|Trail|Hwy|Highway|Ext(?:ension)?|Pk|Pike|Turnpike|Sq(?:uare)?)\.?\b.*$/iu;
const ZIP_RE = /\b(?:CT|Connecticut)\s+\d{5}(?:-\d{4})?\b|\b06\d{3}(?:-\d{4})?\b/giu;

const HONORIFIC_RE =
  /^(?:(?:State\s+)?(?:Rep(?:resentative)?|Sen(?:ator)?|Hon|Dr|Rev|Rabbi|Mr|Mrs|Ms|Prof)\.?)\s+/iu;

const LEADING_ROLE_RE =
  /^(?:(?:assistant|deputy|recording|corresponding|co-|vice[- ]?|female\s+vice[- ]?|male\s+vice[- ]?|executive|acting|first|second|2nd|fundraising|communications|nominating|rules|finance|membership|outreach)\s*)*(?:chair(?:man|woman|person)?|chariman|secretary|treasurer|parliamentarian|district\s+\d+\s+co-?chairs?|district\s+leader|ward\s+\d+\s+leader|member|at[-\s]?large)\s*(?:[:–—-]|\s+(?=[A-Z]))\s*/iu;

const TRAILING_ROLE_RE =
  /\s*(?:[,–—-]|\s+-\s+|\s*\()\s*(?:(?:assistant|deputy|recording|corresponding|co-|vice[- ]?|female\s+vice[- ]?|male\s+vice[- ]?|executive|acting|first|second|2nd|dtc|rtc|pdtc|tdtc|wdtc|cdtc|ndtc|gdtc|brtc|crtc|ertc|hrtc|trtc|wrtc|ward\s+\d+|district\s+\d+)\s*)*(?:chair(?:man|woman|person)?|chariman|secretary|treasurer|parliamentarian|member|leader|at[-\s]?large|registrar|selectman|selectwoman|mayor|alderman|council\w*|constable|board\s+of\b|commission\b|inland\s+wetlands|historic\b|ombudsperson|state\s+rep\b|state\s+sen\b|on\s+leave|town\s+clerk).*$/iu;

const NON_NAME_LINE_RE =
  /^(?:members?|officers?|executive\s+(?:committee|board|team|officers)|committee\s+members?|current\s+members?|full\s+members?|dtc\s+(?:membership|leadership|members?)|rtc\s+(?:membership|leadership|members?)|district\s+\d+\b|ward\s+\d+\b|town\s+council\s+district\b|members:\s*[a-z]\s*[-–—]\s*[a-z]|chair(?:man|woman|person)?|co-?chair|vice[- ]?chair(?:man|woman|person)?|secretary|treasurer|deputy\s+treasurer|assistant\s+treasurer|recording\s+secretary|corresponding\s+secretary|parliamentarian|female\s+vice\s+chair|male\s+vice\s+chair|district\s+\d+\s+co-?chairs?|at[-\s]?large|left\s+to\s+right|click\s+here|email\b|send\s+email|phone\b|contact\b|donate\b|join\b|register\b|vote\b|updated\b|revised\b|copyright\b|paid\s+for\b|all\s+rights|powered\s+by|skip\s+to|top\s+of\s+page|bottom\s+of\s+page|home\b|about\b|events?\b|news\b|calendar\b|bylaws?\b|privacy\b|terms\b|follow\s+us|subscribe\b|get\s+involved|how\s+to\s+join|meetings?\b|our\s+mission|our\s+values|our\s+platform|who\s+we\s+are)$/iu;

const NOT_NAME_TOKEN_RE =
  /^(?:democratic|republican|committee|connecticut|district|ward|precinct|chair|chairman|chairwoman|chairperson|vice|secretary|treasurer|parliamentarian|member|members|officers|executive|leadership|membership|alternate|alternates|honorary|associate|emeritus|emerita|officio|vacancy|vacant|selectmen|selectman|council|education|finance|zoning|planning|commission|board|town|city|state|federal|local|elected|officials|voter|voters|registration|voting|election|elections|caucus|primary|meetings?|schedule|calendar|donate|volunteer|contact|email|phone|address|copyright|reserved|privacy|policy|terms|bylaws|newsletter|subscribe|facebook|instagram|twitter|youtube|actblue|winred|revised|updated|polling|location|school|hall|library|center|church|club|street|road|avenue|drive|lane|court|square|highway|route|box|like|loading|share|reblog|follow|menu|close|cookie|cookies|north|south|east|west|central|shoreline|byram|riverside|mianus|cos|cob|pemberwick|chickahominy|beach|greenwich|westport|stamford|danbury|cheshire|salem|lisbon|preston|torrington|suffield|trumbull|hamden|woodbridge|bloomfield|waterford|watertown|southington|new|britain|canaan|lyme|ridgefield|litchfield|granby|portland|montville|middlefield|middlebury|killingworth|lebanon|harwinton|ellington|tolland|coventry|willington|wolcott|sharon|pomfret|goshen|colebrook|andover|avon|bethany|bridgewater|brookfield|redding|southbury|washington)$/iu;

const BOT_CHALLENGE_RE =
  /checking\s+your\s+request|please\s+wait\s+while\s+we\s+verify|cf-browser-verification|challenges\.cloudflare\.com|<title>[^<]*(?:just\s+a\s+moment|attention\s+required|access\s+denied|verify\s+you\s+are\s+human)[^<]*<\/title>/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day;
}

/** Active window for the 2026-2028 Connecticut town committee cycle (Conn. Gen. Stat. § 9-392). */
export function ctTownCommitteePeriod(day: string): boolean {
  return validDay(day) && day >= CT_2026_TERM_START && day < CT_2026_TERM_END;
}

function parseIsoDayPrefix(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/u.exec(raw.trim());
  const day = match?.[1] ?? '';
  return validDay(day) ? day : null;
}

/**
 * Extracts the page's published modification date (`YYYY-MM-DD`) from OpenGraph/article metadata
 * (`article:modified_time`, `og:updated_time`) or JSON-LD `dateModified`, or null when absent.
 */
export function extractPageModifiedDate(html: string): string | null {
  const $ = load(html);
  const metaSelectors = [
    'meta[property="article:modified_time"]',
    'meta[name="article:modified_time"]',
    'meta[property="og:updated_time"]',
    'meta[name="og:updated_time"]',
  ];
  for (const selector of metaSelectors) {
    const content = $(selector).first().attr('content');
    const day = parseIsoDayPrefix(content);
    if (day !== null) return day;
  }
  const scripts = $('script[type="application/ld+json"]').toArray();
  for (const script of scripts) {
    const raw = $(script).text();
    const match = /"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/u.exec(raw);
    const day = parseIsoDayPrefix(match?.[1]);
    if (day !== null) return day;
  }
  return null;
}

/**
 * True when a town committee page advertises a modification timestamp older than the March 2026
 * cycle start (e.g. stale multi-year WordPress lists), so the reader holds it rather than seating
 * prior-cycle members.
 */
export function isStaleCtCommitteePage(html: string): boolean {
  const modifiedOn = extractPageModifiedDate(html);
  return modifiedOn !== null && modifiedOn < CT_2026_MODIFIED_FLOOR;
}

function stripPii(raw: string): string {
  return words(
    raw
      .replaceAll('\u00a0', ' ')
      .replaceAll('\u200b', ' ')
      .replaceAll('\ufeff', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(EMAIL_RE, ' ')
      .replace(URL_RE, ' ')
      .replace(/\b(?:Email|E-mail)\s+[A-Z][a-z]+(?:\s+[A-Z][a-z.'-]+){0,3}/gu, ' ')
      .replace(/\bPhone\s*:?\s*[\d().\-\s]+/giu, ' ')
      .replace(PHONE_RE, ' ')
      .replace(PO_BOX_RE, ' ')
      .replace(ADDRESS_RE, ' ')
      .replace(ZIP_RE, ' '),
  );
}

/**
 * Cleans one raw candidate member string, stripping contact details, district/role annotations,
 * asterisks, list numbering, and honorifics. Returns null for non-names, excluded roles
 * (alternates, honorary, associate, ex-officio, emeritus, deceased), or contact leakage.
 */
export function cleanCommitteeMemberName(raw: string): HolderName | null {
  const dePii = stripPii(raw);
  if (!dePii) return null;
  if (EXCLUDED_MEMBER_RE.test(dePii)) return null;

  let s = dePii
    .replace(/^\d{1,3}[.)]\s*/u, '')
    .replace(/\*/gu, '')
    .replace(/\s*\([^)]*\)/gu, ' ')
    .replace(/\s*["“”][^"“”]{1,20}["“”]\s*/gu, ' ')
    .replace(/,\s*$/u, '')
    .trim();

  // Strip trailing "District N" or "Ward N" tags (e.g., Stamford D: "Chris Malloy District 1").
  s = s.replace(/\s+(?:District|Ward)\s+\d{1,2}\s*$/iu, '');
  // Strip leading/trailing officer or board roles.
  for (let i = 0; i < 2; i += 1) {
    const next = words(s.replace(LEADING_ROLE_RE, '').replace(TRAILING_ROLE_RE, ''));
    if (next === s) break;
    s = next;
  }
  // Handle "Name — Chair" / "Name - Secretary" when role had no comma.
  s = s.replace(
    /\s+[–—-]\s+(?:Co-?)?(?:Vice[-\s]?)?(?:Chair\w*|Secretary|Treasurer|Member|District\s+Leader).*$/iu,
    '',
  );
  s = words(s.replace(/[.,;:\-–—]+$/u, ''));

  for (let i = 0; i < 3; i += 1) {
    const next = words(s.replace(HONORIFIC_RE, ''));
    if (next === s) break;
    s = next;
  }
  s = words(s.replace(/,\s*(?:Ph\.?D\.?|M\.?D\.?|J\.?D\.?|Esq\.?|Ed\.?D\.?|CPA)$/iu, ''));
  // Fix accidental missing space between camelCase joined FirstLast (e.g. "BarbaraAusiello" on Avon D).
  if (
    /^[A-Z][a-z]{2,15}[A-Z][a-z]{2,18}$/u.test(s) &&
    !/^(?:Mc|Mac|De|Di|La|Le|Van|Von|O')/u.test(s)
  ) {
    s = s.replace(/([a-z])([A-Z])/u, '$1 $2');
  }
  // Convert unambiguous ALL CAPS names (e.g. New Canaan R: "DAVID CARLSON") to Title Case.
  if (/^[A-Z][A-Z\s.'-]+$/u.test(s) && s.includes(' ')) {
    s = s
      .toLowerCase()
      .replace(/(^|[\s'-])([a-z])/gu, (_, sep: string, ch: string) => `${sep}${ch.toUpperCase()}`)
      .replace(/\b(Ii|Iii|Iv)\b/gu, (m) => m.toUpperCase())
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }

  if (!s || s.length < 4 || s.length > 55) return null;
  if (/\d|@|https?:|www\./iu.test(s)) return null;
  if (EXCLUDED_MEMBER_RE.test(s) || NON_NAME_LINE_RE.test(s)) return null;

  const tokens = s.split(/\s+/u);
  if (tokens.length < 2 || tokens.length > 5) return null;
  const nonInitialTokens = tokens.filter(
    (t) => !/^[A-Z]\.?$/u.test(t) && !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(t),
  );
  if (nonInitialTokens.length < 2) return null;
  if (nonInitialTokens.every((t) => NOT_NAME_TOKEN_RE.test(t.replace(/[.,']/gu, '')))) return null;
  if (
    NOT_NAME_TOKEN_RE.test((nonInitialTokens[0] ?? '').replace(/[.,']/gu, '')) ||
    NOT_NAME_TOKEN_RE.test(
      (nonInitialTokens[nonInitialTokens.length - 1] ?? '').replace(/[.,']/gu, ''),
    )
  ) {
    return null;
  }

  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
  return holder;
}

function dedupPersonKey(holder: HolderName): string {
  const base =
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '');
  // Preserve middle initial when present so distinct relatives sharing first+last
  // (e.g. "Jill E. Keith" vs "Jill S. Keith" on Preston RTC) both stay seated, while
  // deduplicating "Karen Barber" listed under both Officers and Members.
  const mid = holder.middle
    ? holder.middle
        .replace(/[^a-z]/giu, '')
        .slice(0, 1)
        .toLowerCase()
    : '';
  const suf = holder.suffix ? holder.suffix.replace(/[^a-z0-9]/giu, '').toLowerCase() : '';
  return `${base}|${mid}|${suf}`;
}

type ParsedMember = {
  readonly holder: HolderName;
  readonly district: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
};

function normalizeDistrict(raw: string): string | null {
  const m = /\b(?:town\s+council\s+)?(district|ward)\s*0*([1-9]\d?)\b/iu.exec(raw);
  if (!m?.[1] || !m[2]) return null;
  const kind = m[1].toLowerCase() === 'ward' ? 'Ward' : 'District';
  return `${kind} ${m[2]}`;
}

function parseSalemTable(html: string): readonly ParsedMember[] {
  const $ = load(html);
  const out: ParsedMember[] = [];
  $('.fr-view table tr, table tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((__, c) => words($(c).text()))
      .get();
    if (cells.length < 2) return;
    if (/^name$/iu.test(cells[0] ?? '')) return;
    const rawName = cells[0] ?? '';
    const rawTitle = cells[1] ?? '';
    const rawTerm = cells[2] ?? '';
    if (EXCLUDED_MEMBER_RE.test(rawTitle) || EXCLUDED_MEMBER_RE.test(rawName)) return;
    const holder = cleanCommitteeMemberName(rawName);
    if (holder === null) return;
    const has2026Term = /2026\s*[-–—]\s*2028/u.test(rawTerm);
    out.push({
      holder,
      district: null,
      termStart: has2026Term ? CT_2026_TERM_START : null,
      termEnd: has2026Term ? CT_2026_TERM_END : null,
    });
  });
  return out;
}

function parseLisbonList(html: string): readonly ParsedMember[] {
  const $ = load(html);
  const out: ParsedMember[] = [];
  const membersHeading = $('.fr-view h2, .fr-view h3, h2, h3')
    .filter((_, el) => /^members$/iu.test(words($(el).text())))
    .first();
  if (membersHeading.length === 0) return out;
  let cursor = membersHeading.next();
  while (cursor.length > 0 && !/^h[1-4]$/iu.test(cursor[0]?.tagName ?? '')) {
    cursor.find('li').each((_, li) => {
      const txt = words($(li).text());
      const holder = cleanCommitteeMemberName(txt);
      if (holder !== null) {
        out.push({ holder, district: null, termStart: null, termEnd: null });
      }
    });
    cursor = cursor.next();
  }
  return out;
}

function parsePrestonTable(html: string): readonly ParsedMember[] {
  const $ = load(html);
  const out: ParsedMember[] = [];
  $('.fr-view table td').each((_, td) => {
    const clone = $(td).clone();
    clone.find('a[href^="mailto:"]').remove();
    const rawHtml = (clone.html() ?? '').replace(/<br\s*\/?>/giu, '\n');
    const lines = load(`<div>${rawHtml}</div>`)('div')
      .text()
      .split('\n')
      .map((line) => words(line))
      .filter((line) => line !== '');
    for (const line of lines) {
      if (/^(?:email|phone)\b/iu.test(line)) continue;
      const holder = cleanCommitteeMemberName(line);
      if (holder !== null) {
        out.push({ holder, district: null, termStart: null, termEnd: null });
      }
    }
  });
  return out;
}

function parseOldLymeTable(html: string): readonly ParsedMember[] {
  const $ = load(html);
  const out: ParsedMember[] = [];
  // Old Lyme's 3-column table places full Members in columns 0 and 1, and Associate/Honorary/Emeritus
  // members in column 2; read strictly columns 0 and 1.
  $('table')
    .first()
    .find('tr')
    .each((_, tr) => {
      const tds = $(tr).find('td');
      if (tds.length < 2) return;
      for (let c = 0; c < Math.min(2, tds.length); c += 1) {
        const td = tds.eq(c);
        const rawHtml = (td.html() ?? '').replace(/<\/?(?:p|div|li|br)\b[^>]*>/giu, '\n');
        const lines = load(`<div>${rawHtml}</div>`)('div')
          .text()
          .split('\n')
          .map((l) => words(l))
          .filter((l) => l !== '');
        for (const line of lines) {
          const holder = cleanCommitteeMemberName(line);
          if (holder !== null) {
            out.push({
              holder,
              district: null,
              termStart: CT_2026_TERM_START,
              termEnd: CT_2026_TERM_END,
            });
          }
        }
      }
    });
  return out;
}

type TaggedLine = {
  readonly text: string;
  readonly isHeading: boolean;
};

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const DISTRICT_CHAIRS_HEADING_RE =
  /^(?:voting\s+|council\s+|town\s+)?district\s+chair(?:s|men|women|persons?|leaders?)?$/iu;

const SECTION_RESET_HEADING_RE =
  /^(?:(?:dtc|rtc|town|executive|committee|general|full|at[- ]large|elected|regular)\s+)*(?:membership|members|officers|leadership|executive\s+committee|at[- ]large(?:\s+members)?|town\s+committee(?:\s+members)?)$/iu;

function extractCleanTaggedLines(html: string): readonly TaggedLine[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, footer, header, form, aside').remove();
  // Remove mailto/tel anchors' hrefs and any screen-reader-only boilerplate.
  $('a[href^="mailto:"], a[href^="tel:"]').each((_, a) => {
    const t = words($(a).text());
    if (/@|^\+?\d|\bemail\b/iu.test(t)) $(a).remove();
  });

  const lines: TaggedLine[] = [];
  $('body')
    .find('h1, h2, h3, h4, h5, h6, p, li, td, th, figcaption, div')
    .each((_, node) => {
      const el = $(node);
      // Only treat as a leaf block if it doesn't wrap nested block items.
      if (el.find('p, li, h1, h2, h3, h4, h5, h6, table, div').length > 0) return;
      const tag = node.tagName.toLowerCase();
      const isHeading = HEADING_TAGS.has(tag);
      const rawHtml = (el.html() ?? '').replace(/<br\s*\/?>/giu, '\n');
      const txt = load(`<div>${rawHtml}</div>`)('div').text();
      for (const part of txt.split('\n')) {
        const line = words(part.replaceAll('\u00a0', ' ').replaceAll('\u200b', ' '));
        if (line !== '') lines.push({ text: line, isHeading });
      }
    });
  return lines;
}

function extractCleanLines(html: string): readonly string[] {
  return extractCleanTaggedLines(html).map((entry) => entry.text);
}

function resolveTermForTarget(
  target: CtTownCommitteeTarget,
  fullText: string,
): { readonly termStart: string | null; readonly termEnd: string | null; readonly valid: boolean } {
  if (target.termMode === 'unknown') {
    return { termStart: null, termEnd: null, valid: true };
  }
  if (target.termMode === 'cycle_2026_2028') {
    if (target.cycleMarker !== undefined && !target.cycleMarker.test(fullText)) {
      return { termStart: null, termEnd: null, valid: false };
    }
    return { termStart: CT_2026_TERM_START, termEnd: CT_2026_TERM_END, valid: true };
  }
  return { termStart: null, termEnd: null, valid: true };
}

function parseHeadingCards(html: string, target: CtTownCommitteeTarget): readonly ParsedMember[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, footer, header, form, aside').remove();
  const fullText = words($('body').text());
  const term = resolveTermForTarget(target, fullText);
  if (!term.valid) return [];

  const sel = target.cardHeadingSelector ?? 'h2, h3, h4';
  const out: ParsedMember[] = [];
  let started = target.startAfter === undefined;

  $(sel).each((_, el) => {
    const rawHtml = ($(el).html() ?? '').replace(/<br\s*\/?>/giu, '\n');
    const parts = load(`<div>${rawHtml}</div>`)('div')
      .text()
      .split('\n')
      .map((p) => words(p.replaceAll('\u00a0', ' ').replaceAll('\u200b', ' ')))
      .filter((p) => p !== '');
    for (const line of parts) {
      if (!started) {
        if (target.startAfter?.test(line)) started = true;
        continue;
      }
      if (target.stopBefore?.test(line)) {
        started = false;
        return false;
      }
      if (target.skipLine?.test(line)) continue;
      const holder = cleanCommitteeMemberName(line);
      if (holder !== null) {
        out.push({ holder, district: null, termStart: term.termStart, termEnd: term.termEnd });
      }
    }
    return undefined;
  });
  return out;
}

function parseCommaList(html: string, target: CtTownCommitteeTarget): readonly ParsedMember[] {
  const $ = load(html);
  const fullText = words($('body').text());
  const term = resolveTermForTarget(target, fullText);
  if (!term.valid) return [];

  const lines = extractCleanLines(html);
  const out: ParsedMember[] = [];
  let started = target.startAfter === undefined;
  let currentDistrict: string | null = null;

  for (const line of lines) {
    if (!started) {
      if (target.startAfter?.test(line)) started = true;
      continue;
    }
    if (target.stopBefore?.test(line)) break;
    if (target.skipLine?.test(line)) continue;

    const dist = normalizeDistrict(line);
    if (dist !== null && line.length < 40) {
      currentDistrict = dist;
      continue;
    }

    // Handle Hamden's "Chair: Dana Cannady Members: Eleanor Evins, Brendan Reilly, ..."
    const expanded = line.replace(/\bMembers?\s*:/giu, ',').replace(/\bChair\s*:/giu, ',');

    for (const segment of expanded.split(/,|;/u)) {
      const part = words(segment.replace(/^\s*and\s+/iu, ''));
      if (!part) continue;
      if (target.stopBefore?.test(part)) return out;
      const holder = cleanCommitteeMemberName(part);
      if (holder !== null) {
        out.push({
          holder,
          district: currentDistrict,
          termStart: term.termStart,
          termEnd: term.termEnd,
        });
      }
    }
  }
  return out;
}

function parseSectionLines(html: string, target: CtTownCommitteeTarget): readonly ParsedMember[] {
  const $ = load(html);
  const fullText = words($('body').text());
  const term = resolveTermForTarget(target, fullText);
  if (!term.valid) return [];

  const lines = extractCleanTaggedLines(html);
  const out: ParsedMember[] = [];
  let started = target.startAfter === undefined;
  let currentDistrict: string | null = null;
  let inDistrictChairsSection = false;

  const trackDistrict = target.trackDistrictHeadings !== false;
  for (const { text: line, isHeading } of lines) {
    if (!started) {
      if (target.startAfter?.test(line)) {
        started = true;
        // If startAfter itself is a district heading (e.g. Trumbull "District 1"), capture it.
        const startDist = normalizeDistrict(line);
        if (
          trackDistrict &&
          startDist !== null &&
          /^(?:town\s+council\s+)?(?:district|ward)\s*0*\d{1,2}\b/iu.test(line)
        ) {
          currentDistrict = startDist;
        }
      }
      continue;
    }
    if (out.length > 0 && target.stopBefore?.test(line)) break;
    if (target.skipLine?.test(line)) continue;

    // Skip standalone "District Chairs" summary sections (e.g. Trumbull, where district labels sit
    // below each chair's name and repeat members already listed under each district section).
    if (DISTRICT_CHAIRS_HEADING_RE.test(line)) {
      currentDistrict = null;
      inDistrictChairsSection = true;
      continue;
    }

    // Detect district/ward section headings (e.g., "DISTRICT 1: CENTRAL GREENWICH", "Ward 2", "District 08").
    const dist = normalizeDistrict(line);
    if (dist !== null && /^(?:town\s+council\s+)?(?:district|ward)\s*0*\d{1,2}\b/iu.test(line)) {
      if (inDistrictChairsSection) continue;
      if (trackDistrict) currentDistrict = dist;
      continue;
    }

    // Reset active district whenever a new non-district section heading starts (e.g. Bloomfield's
    // "DTC Membership" following "District 5"), so general members never inherit the last district.
    if (SECTION_RESET_HEADING_RE.test(line)) {
      currentDistrict = null;
      inDistrictChairsSection = false;
      continue;
    }
    if (isHeading) {
      currentDistrict = null;
      inDistrictChairsSection = false;
      const headingHolder = cleanCommitteeMemberName(line);
      if (headingHolder === null) continue;
    }

    if (inDistrictChairsSection) continue;

    // Detect inline district on the name line (e.g., Stamford D: "Chris Malloy District 1").
    const inlineDistrict = dist ?? (trackDistrict ? currentDistrict : null);
    const holder = cleanCommitteeMemberName(line);
    if (holder !== null) {
      out.push({
        holder,
        district: inlineDistrict,
        termStart: term.termStart,
        termEnd: term.termEnd,
      });
    }
  }
  return out;
}

/**
 * Parses one Connecticut town party committee HTML page (either a municipal town-site page or a
 * town party committee website) into zero-PII DirectoryRow records.
 */
export function parseCtTownCommitteePage(
  html: string,
  target: CtTownCommitteeTarget,
  day: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } | null {
  if (!ctTownCommitteePeriod(day)) return null;
  if (BOT_CHALLENGE_RE.test(html.slice(0, 6000))) return null;
  if (isStaleCtCommitteePage(html)) return null;

  let parsed: readonly ParsedMember[];
  switch (target.mode) {
    case 'salem_table':
      parsed = parseSalemTable(html);
      break;
    case 'lisbon_list':
      parsed = parseLisbonList(html);
      break;
    case 'preston_table':
      parsed = parsePrestonTable(html);
      break;
    case 'old_lyme_table': {
      const $ = load(html);
      const term = resolveTermForTarget(target, words($('body').text()));
      parsed = term.valid ? parseOldLymeTable(html) : [];
      break;
    }
    case 'heading_cards':
      parsed = parseHeadingCards(html, target);
      break;
    case 'comma_list':
      parsed = parseCommaList(html, target);
      break;
    case 'section_lines':
      parsed = parseSectionLines(html, target);
      break;
  }

  if (parsed.length === 0) return null;

  const directory =
    target.sourceKind === 'town_site' ? CT_TOWN_SITE_PARTY_COMMITTEES.key : CT_TOWN_COMMITTEES.key;
  const partyLabel = target.party === 'democratic' ? 'Democratic' : 'Republican';
  const unitName = `${target.town} ${partyLabel} Town Committee`;

  // Deduplicate officers also listed in the full member list; if one entry has a district or term
  // and another doesn't, keep the richer record.
  const byKey = new Map<string, ParsedMember>();
  const byBaseNoMid = new Map<string, string>();
  for (const item of parsed) {
    const fullKey = dedupPersonKey(item.holder);
    const baseKey =
      nameKey(item.holder.first, item.holder.last) ??
      item.holder.full
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}]/gu, '');
    const existing = byKey.get(fullKey);
    if (existing !== undefined) {
      if (
        (existing.district === null && item.district !== null) ||
        (existing.termEnd === null && item.termEnd !== null)
      ) {
        byKey.set(fullKey, {
          holder: existing.holder,
          district: existing.district ?? item.district,
          termStart: existing.termStart ?? item.termStart,
          termEnd: existing.termEnd ?? item.termEnd,
        });
      }
      continue;
    }
    // If "Joseph Filippetti" and "Joseph M. Filippetti" both appear on the same roster (e.g.
    // Executive Committee vs Full Roster), collapse the un-initialed duplicate into the one with
    // middle initial, while still keeping "Jill E. Keith" and "Jill S. Keith" distinct.
    const priorKey = byBaseNoMid.get(baseKey);
    if (priorKey !== undefined) {
      const prior = byKey.get(priorKey);
      const priorMid = prior?.holder.middle ?? null;
      const curMid = item.holder.middle ?? null;
      if (
        (priorMid === null) !== (curMid === null) &&
        (prior?.holder.suffix ?? null) === (item.holder.suffix ?? null)
      ) {
        if (priorMid === null && curMid !== null) {
          byKey.delete(priorKey);
          byKey.set(fullKey, {
            holder: item.holder,
            district: item.district ?? prior?.district ?? null,
            termStart: item.termStart ?? prior?.termStart ?? null,
            termEnd: item.termEnd ?? prior?.termEnd ?? null,
          });
          byBaseNoMid.set(baseKey, fullKey);
        }
        continue;
      }
    }
    byKey.set(fullKey, item);
    if (!byBaseNoMid.has(baseKey)) byBaseNoMid.set(baseKey, fullKey);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of byKey.values()) {
    const quoteParts = [
      target.town,
      `${partyLabel} Town Committee`,
      ...(item.district !== null ? [item.district] : []),
      item.holder.full,
      ...(item.termEnd !== null ? ['2026-2028'] : []),
    ];
    const row = directoryRow({
      directory,
      unit: {
        state: 'CT',
        kind: null,
        name: unitName,
        county: null,
      },
      officeTitle: 'Town Committee Member',
      seat: item.district,
      holder: item.holder,
      party: target.party,
      termStart: item.termStart,
      termEnd: item.termEnd,
      sourceUrl: target.url,
      quote: quoteParts.join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) {
      candidates.push(row);
    }
  }

  const clean = cleanRows(candidates);
  return clean.rows.length > 0 ? clean : null;
}

async function fetchTargetHtml(
  ctx: RunContext,
  target: CtTownCommitteeTarget,
): Promise<
  | { readonly kind: 'ok'; readonly html: string }
  | { readonly kind: 'err'; readonly read: DirectoryRead }
> {
  const directory =
    target.sourceKind === 'town_site' ? CT_TOWN_SITE_PARTY_COMMITTEES.key : CT_TOWN_COMMITTEES.key;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: target.url,
      state: 'CT',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === target.host;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { kind: 'err', read: readFailure(directory, failureOf(target.url, result)) };
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'err', read: { kind: 'fetch_error', directory, url: target.url } };
  }
  return { kind: 'ok', html: new TextDecoder().decode(Buffer.concat(parts)) };
}

async function readTargetSet(
  ctx: RunContext,
  directory: string,
  targets: readonly CtTownCommitteeTarget[],
  fallbackUrl: string,
): Promise<DirectoryRead> {
  if (!ctTownCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory, url: fallbackUrl };
  }

  const allRows: DirectoryRow[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let pagesRead = 0;
  let droppedContact = 0;

  for (const target of targets) {
    const fetched = await fetchTargetHtml(ctx, target);
    if (fetched.kind !== 'ok') {
      if (fetched.read.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    pagesRead += 1;
    if (isStaleCtCommitteePage(fetched.html)) {
      continue;
    }
    const parsed = parseCtTownCommitteePage(fetched.html, target, ctx.today);
    if (parsed === null) {
      failed.push(target.url);
      continue;
    }
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory, url: fallbackUrl };
  }
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, pagesRead, droppedContact + clean.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}

export async function readCtTownSitePartyCommittees(
  ctx: RunContext,
  targets: readonly CtTownCommitteeTarget[] = CT_TOWN_SITE_TARGETS,
): Promise<DirectoryRead> {
  return readTargetSet(ctx, CT_TOWN_SITE_PARTY_COMMITTEES.key, targets, CT_TOWN_SITE_PRIMARY_URL);
}

export async function readCtTownCommittees(
  ctx: RunContext,
  targets: readonly CtTownCommitteeTarget[] = CT_PARTY_SITE_TARGETS,
): Promise<DirectoryRead> {
  return readTargetSet(ctx, CT_TOWN_COMMITTEES.key, targets, CT_TOWN_COMMITTEES_PRIMARY_URL);
}
