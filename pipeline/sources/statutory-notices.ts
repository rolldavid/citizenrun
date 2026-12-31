// High-signal statutory public-notice extractor for statewide public-notice portals.
// Targets only full-name statutory notice types (Notice of Non-Election, Certificate of Election,
// Official Canvass, Organizational Meeting, Revenue Neutral Rate roll-call, Oath of Office,
// Incumbent Directors) with strict full-name/surname-only rejection, county+state disambiguation,
// freshness enforcement (publishedDate >= lastElectionDate), and in-memory PII stripping.
import { load as loadHtml } from 'cheerio';
import { hasOrganisationWord, looksPersonal, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { isTermEndBeyondReaderFloor } from '../stages/derive/local-term-hold.ts';

export const SOURCE_IDS = ['statutory-notices'] as const;

/** Calendar date in ISO `YYYY-MM-DD` form. */
export type IsoDate = string;

export type StatutoryNoticePlatform =
  | 'aspx'
  | 'column'
  | 'eclipping'
  | 'newz'
  | 'json_post'
  | 'mi_json'
  | 'ca_get'
  | 'wp_json'
  | 'utah_pmn'
  | 'classifieds'
  | 'script_only';

export type StatutoryNoticePortalId =
  | 'al-public-notices'
  | 'ak-public-notices'
  | 'az-public-notices'
  | 'ar-public-notices'
  | 'ca-public-notices'
  | 'co-public-notices'
  | 'ct-public-notices'
  | 'de-public-notices'
  | 'dc-public-notices'
  | 'fl-public-notices'
  | 'ga-public-notices'
  | 'hi-public-notices'
  | 'id-public-notices'
  | 'il-public-notices'
  | 'in-public-notices'
  | 'ia-public-notices'
  | 'ks-public-notices'
  | 'ky-public-notices'
  | 'la-public-notices'
  | 'me-public-notices'
  | 'md-public-notices'
  | 'ma-public-notices'
  | 'mi-public-notices'
  | 'mn-public-notices'
  | 'ms-public-notices'
  | 'mo-public-notices'
  | 'mt-public-notices'
  | 'ne-public-notices'
  | 'nv-public-notices'
  | 'nj-public-notices'
  | 'nm-public-notices'
  | 'ny-public-notices'
  | 'nc-public-notices'
  | 'nd-public-notices'
  | 'oh-public-notices'
  | 'ok-public-notices'
  | 'or-public-notices'
  | 'pa-public-notices'
  | 'sc-public-notices'
  | 'sd-public-notices'
  | 'tn-public-notices'
  | 'tx-public-notices'
  | 'utah-pmn'
  | 'ut-public-notices'
  | 'va-public-notices'
  | 'wa-public-notices'
  | 'wv-public-notices'
  | 'wi-public-notices'
  | 'wy-public-notices';

export type StatutoryNoticePortal = {
  readonly id: StatutoryNoticePortalId;
  readonly state: string;
  readonly host: string;
  readonly baseUrl: string;
  readonly name: string;
  readonly platform: StatutoryNoticePlatform;
  /** True when the portal answers plain HTTP search requests (false for script-only portals). */
  readonly answersPlainRequest: boolean;
};

/**
 * Statewide public-notice portals covered by the statutory notice extractor.
 * Includes corrected hosts for WI (`wna.eclipping.org`), NY (`newyork.column.us`),
 * KS (`kansaspublicnotices.com`, bare host without invalid `www.` cert), DE (covered by
 * `mddcpublicnotices.com`), and CT (`connecticutpublicnotices.com`, script-only search).
 */
export const STATUTORY_NOTICE_PORTALS: readonly StatutoryNoticePortal[] = Object.freeze([
  {
    id: 'utah-pmn',
    state: 'UT',
    host: 'www.utah.gov',
    baseUrl: 'https://www.utah.gov/pmn/',
    name: 'Utah Public Notice Website',
    platform: 'utah_pmn',
    answersPlainRequest: true,
  },
  {
    id: 'sd-public-notices',
    state: 'SD',
    host: 'sdpublicnotices.com',
    baseUrl: 'https://sdpublicnotices.com/',
    name: 'South Dakota Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'mo-public-notices',
    state: 'MO',
    host: 'www.mopublicnotices.com',
    baseUrl: 'https://www.mopublicnotices.com/',
    name: 'Missouri Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ks-public-notices',
    state: 'KS',
    host: 'kansaspublicnotices.com',
    baseUrl: 'https://kansaspublicnotices.com/',
    name: 'Kansas Public Notices',
    platform: 'newz',
    answersPlainRequest: true,
  },
  {
    id: 'ne-public-notices',
    state: 'NE',
    host: 'www.nepublicnotices.com',
    baseUrl: 'https://www.nepublicnotices.com/',
    name: 'Nebraska Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'il-public-notices',
    state: 'IL',
    host: 'www.publicnoticeillinois.com',
    baseUrl: 'https://www.publicnoticeillinois.com/',
    name: 'Public Notice Illinois',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'mn-public-notices',
    state: 'MN',
    host: 'www.mnpublicnotice.com',
    baseUrl: 'https://www.mnpublicnotice.com/',
    name: 'Minnesota Public Notice',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'oh-public-notices',
    state: 'OH',
    host: 'www.publicnoticesohio.com',
    baseUrl: 'https://www.publicnoticesohio.com/',
    name: 'Public Notices Ohio',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'wi-public-notices',
    state: 'WI',
    host: 'wna.eclipping.org',
    baseUrl: 'https://wna.eclipping.org/',
    name: 'Wisconsin Public Notices',
    platform: 'eclipping',
    answersPlainRequest: true,
  },
  {
    id: 'id-public-notices',
    state: 'ID',
    host: 'www.idahopublicnotices.com',
    baseUrl: 'https://www.idahopublicnotices.com/',
    name: 'Idaho Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ny-public-notices',
    state: 'NY',
    host: 'newyork.column.us',
    baseUrl: 'https://newyork.column.us/',
    name: 'New York Public Notices',
    platform: 'column',
    answersPlainRequest: true,
  },
  {
    id: 'pa-public-notices',
    state: 'PA',
    host: 'www.publicnoticepa.com',
    baseUrl: 'https://www.publicnoticepa.com/',
    name: 'Public Notice Pennsylvania',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'al-public-notices',
    state: 'AL',
    host: 'www.alabamapublicnotices.com',
    baseUrl: 'https://www.alabamapublicnotices.com/',
    name: 'Alabama Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ak-public-notices',
    state: 'AK',
    host: 'www.alaskapublicnotices.com',
    baseUrl: 'https://www.alaskapublicnotices.com/',
    name: 'Alaska Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'az-public-notices',
    state: 'AZ',
    host: 'www.arizonapublicnotices.com',
    baseUrl: 'https://www.arizonapublicnotices.com/',
    name: 'Arizona Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ar-public-notices',
    state: 'AR',
    host: 'www.arkansaspublicnotices.com',
    baseUrl: 'https://www.arkansaspublicnotices.com/',
    name: 'Arkansas Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ca-public-notices',
    state: 'CA',
    host: 'www.capublicnotice.com',
    baseUrl: 'https://www.capublicnotice.com/search/query',
    name: 'California Public Notice',
    platform: 'ca_get',
    answersPlainRequest: true,
  },
  {
    id: 'co-public-notices',
    state: 'CO',
    host: 'www.publicnoticecolorado.com',
    baseUrl: 'https://www.publicnoticecolorado.com/',
    name: 'Public Notice Colorado',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ct-public-notices',
    state: 'CT',
    host: 'connecticutpublicnotices.com',
    baseUrl: 'https://connecticutpublicnotices.com/',
    name: 'Connecticut Public Notices',
    platform: 'script_only',
    answersPlainRequest: false,
  },
  {
    id: 'de-public-notices',
    state: 'DE',
    host: 'www.mddcpublicnotices.com',
    baseUrl: 'https://www.mddcpublicnotices.com/',
    name: 'MDDC Public Notices (Delaware)',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'dc-public-notices',
    state: 'DC',
    host: 'www.mddcpublicnotices.com',
    baseUrl: 'https://www.mddcpublicnotices.com/',
    name: 'MDDC Public Notices (DC)',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'fl-public-notices',
    state: 'FL',
    host: 'floridapublicnotices.com',
    baseUrl: 'https://floridapublicnotices.com/',
    name: 'Florida Public Notices',
    platform: 'json_post',
    answersPlainRequest: true,
  },
  {
    id: 'ga-public-notices',
    state: 'GA',
    host: 'www.georgiapublicnotice.com',
    baseUrl: 'https://www.georgiapublicnotice.com/',
    name: 'Georgia Public Notice',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'hi-public-notices',
    state: 'HI',
    host: 'hawaiisclassifieds.com',
    baseUrl: 'https://hawaiisclassifieds.com/category/legal-notices/',
    name: 'Hawaii Legal Notices',
    platform: 'classifieds',
    answersPlainRequest: true,
  },
  {
    id: 'in-public-notices',
    state: 'IN',
    host: 'www.publicnoticeindiana.com',
    baseUrl: 'https://www.publicnoticeindiana.com/',
    name: 'Public Notice Indiana',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ia-public-notices',
    state: 'IA',
    host: 'www.iowapublicnotices.com',
    baseUrl: 'https://www.iowapublicnotices.com/',
    name: 'Iowa Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ky-public-notices',
    state: 'KY',
    host: 'kypublicnotice.com',
    baseUrl: 'https://kypublicnotice.com/',
    name: 'Kentucky Public Notice',
    platform: 'newz',
    answersPlainRequest: true,
  },
  {
    id: 'la-public-notices',
    state: 'LA',
    host: 'louisianapublicnotice.com',
    baseUrl: 'https://louisianapublicnotice.com/',
    name: 'Louisiana Public Notice',
    platform: 'json_post',
    answersPlainRequest: true,
  },
  {
    id: 'me-public-notices',
    state: 'ME',
    host: 'www.mainenotices.com',
    baseUrl: 'https://www.mainenotices.com/',
    name: 'Maine Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'md-public-notices',
    state: 'MD',
    host: 'www.mddcpublicnotices.com',
    baseUrl: 'https://www.mddcpublicnotices.com/',
    name: 'MDDC Public Notices (Maryland)',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ma-public-notices',
    state: 'MA',
    host: 'www.masspublicnotices.org',
    baseUrl: 'https://www.masspublicnotices.org/',
    name: 'Massachusetts Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'mi-public-notices',
    state: 'MI',
    host: 'www.mipublicnotices.com',
    baseUrl: 'https://www.mipublicnotices.com/',
    name: 'Michigan Public Notices',
    platform: 'mi_json',
    answersPlainRequest: true,
  },
  {
    id: 'ms-public-notices',
    state: 'MS',
    host: 'www.mspublicnotices.org',
    baseUrl: 'https://www.mspublicnotices.org/',
    name: 'Mississippi Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'mt-public-notices',
    state: 'MT',
    host: 'www.montanapublicnotices.com',
    baseUrl: 'https://www.montanapublicnotices.com/',
    name: 'Montana Public Notices',
    platform: 'eclipping',
    answersPlainRequest: true,
  },
  {
    id: 'nv-public-notices',
    state: 'NV',
    host: 'www.nevadapublicnotice.com',
    baseUrl: 'https://www.nevadapublicnotice.com/',
    name: 'Nevada Public Notice',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'nj-public-notices',
    state: 'NJ',
    host: 'www.njpublicnotices.com',
    baseUrl: 'https://www.njpublicnotices.com/',
    name: 'New Jersey Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'nm-public-notices',
    state: 'NM',
    host: 'www.newmexicopublicnotices.com',
    baseUrl: 'https://www.newmexicopublicnotices.com/',
    name: 'New Mexico Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'nc-public-notices',
    state: 'NC',
    host: 'www.ncnotices.com',
    baseUrl: 'https://www.ncnotices.com/',
    name: 'North Carolina Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'nd-public-notices',
    state: 'ND',
    host: 'ndpublicnotices.com',
    baseUrl: 'https://ndpublicnotices.com/',
    name: 'North Dakota Public Notices',
    platform: 'newz',
    answersPlainRequest: true,
  },
  {
    id: 'ok-public-notices',
    state: 'OK',
    host: 'opa.eclipping.org',
    baseUrl: 'http://opa.eclipping.org/opa/legals/',
    name: 'Oklahoma Public Notices',
    platform: 'eclipping',
    answersPlainRequest: true,
  },
  {
    id: 'or-public-notices',
    state: 'OR',
    host: 'www.publicnoticeoregon.com',
    baseUrl: 'https://www.publicnoticeoregon.com/',
    name: 'Public Notice Oregon',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'sc-public-notices',
    state: 'SC',
    host: 'www.scpublicnotices.com',
    baseUrl: 'https://www.scpublicnotices.com/',
    name: 'South Carolina Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'tn-public-notices',
    state: 'TN',
    host: 'www.tnpublicnotice.com',
    baseUrl: 'https://www.tnpublicnotice.com/',
    name: 'Tennessee Public Notice',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'tx-public-notices',
    state: 'TX',
    host: 'www.texaspublicnotices.com',
    baseUrl: 'https://www.texaspublicnotices.com/',
    name: 'Texas Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'ut-public-notices',
    state: 'UT',
    host: 'www.utahlegals.com',
    baseUrl: 'https://www.utahlegals.com/',
    name: 'Utah Legals',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'va-public-notices',
    state: 'VA',
    host: 'www.publicnoticevirginia.com',
    baseUrl: 'https://www.publicnoticevirginia.com/',
    name: 'Public Notice Virginia',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'wa-public-notices',
    state: 'WA',
    host: 'www.wapublicnotices.com',
    baseUrl: 'https://www.wapublicnotices.com/',
    name: 'Washington Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
  {
    id: 'wv-public-notices',
    state: 'WV',
    host: 'wvlegals.com',
    baseUrl: 'https://wvlegals.com/',
    name: 'West Virginia Legals',
    platform: 'wp_json',
    answersPlainRequest: true,
  },
  {
    id: 'wy-public-notices',
    state: 'WY',
    host: 'www.wyopublicnotices.com',
    baseUrl: 'https://www.wyopublicnotices.com/',
    name: 'Wyoming Public Notices',
    platform: 'aspx',
    answersPlainRequest: true,
  },
]);

/** High-signal statutory notice types accepted by this extractor. */
export type HighSignalNoticeType =
  | 'non_election'
  | 'certificate_of_election'
  | 'official_canvass'
  | 'organizational_meeting'
  | 'revenue_neutral_rate'
  | 'oath_of_office'
  | 'incumbent_directors'
  | 'type_a_incumbents'
  | 'caucus'
  | 'filing_window'
  | 'county_election_calendar'
  | 'minutes_roll_call'
  | 'recall_question'
  | 'election_called'
  | 'vacancy';

/** Input payload for one statutory public notice with portal metadata. */
export type StatutoryNoticeInput = {
  readonly portalId?: StatutoryNoticePortalId | null;
  readonly noticeId?: string | null;
  readonly url?: string | null;
  readonly title: string;
  readonly body: string;
  readonly entityName: string;
  readonly state: string | null | undefined;
  readonly county: string | null | undefined;
  readonly publishedDate: IsoDate | null | undefined;
};

export type ExtractStatutoryNoticeOptions = {
  /** Body's most recent election date (`YYYY-MM-DD`); enforces `publishedDate >= lastElectionDate`. */
  readonly lastElectionDate?: IsoDate | null;
  /**
   * Optional explicit set of known full candidate/incumbent names for this jurisdiction.
   * Surname-only roll-call tokens are rejected unless they match uniquely against this set.
   */
  readonly knownCandidates?: readonly string[];
};

export type NameResolutionMode = 'explicit_full_name' | 'known_candidate_join';
export type RollCallVotePosition = 'aye' | 'nay' | 'abstain' | 'absent';

/** One verified elected official record extracted from a high-signal statutory public notice. */
export type StatutoryNoticeOfficial = {
  readonly portalId: StatutoryNoticePortalId | null;
  readonly noticeType: HighSignalNoticeType;
  readonly state: string;
  readonly county: string;
  readonly countyKey: string;
  readonly jurisdictionScopeKey: string;
  readonly entityName: string;
  readonly office: string | null;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly nameResolution: NameResolutionMode;
  readonly publishedDate: IsoDate;
  readonly votePosition: RollCallVotePosition | null;
  readonly votesReceived: number | null;
  readonly sourceUrl: string | null;
};

export type NoticeRejectionReason =
  | 'low_signal_notice_type'
  | 'missing_county_state_disambiguation'
  | 'missing_published_date'
  | 'stale_before_last_election';

export type CandidateRejectionReason =
  | 'surname_only_rejected'
  | 'surname_only_ambiguous'
  | 'excluded_staff_or_notary'
  | 'excluded_organization'
  | 'defeated_candidate'
  | 'personal_data_detected'
  | 'invalid_name';

export type RejectedCandidateEntry = {
  readonly rawText: string;
  readonly reason: CandidateRejectionReason;
};

export type ExtractStatutoryNoticeResult = {
  readonly acceptedNotice: boolean;
  readonly noticeRejectionReason: NoticeRejectionReason | null;
  readonly noticeType: HighSignalNoticeType | null;
  readonly countyKey: string | null;
  readonly jurisdictionScopeKey: string | null;
  readonly records: readonly StatutoryNoticeOfficial[];
  readonly rejectedCandidates: readonly RejectedCandidateEntry[];
  readonly counts: {
    readonly accepted: number;
    readonly rejectedCandidates: number;
    readonly surnameOnlyRejected: number;
    readonly piiTokensStripped: number;
  };
};

const STATE_CODE_RE = /^[A-Z]{2}$/;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Matches electoral recall notices (recall elections, recall questions/ballots/votes/petitions,
 * or recall of an elected officeholder) while ignoring product, vehicle, food, or budget recalls.
 */
const RECALL_ELECTION_OR_QUESTION_RE =
  /\b(?:(?:special\s+)?recall\s+(?:special\s+)?(?:election|question|ballot|vote|petition|measure|referendum)|(?:election|question|ballot|vote|petition)\s+(?:for|on|to)\s+(?:the\s+)?recall\b|recalled\s+from\s+(?:the\s+)?office\b|recall\s+(?:of\s+)?(?:(?:the|a|an)\s+)?(?:office\s+of\s+)?(?:mayor|deputy\s+mayor|vice\s+mayor|council(?:member|man|woman|person)?|city\s+council|town\s+council|commissioner|county\s+commissioner|trustee|director|board\s+member|member\s+of\s+the\s+board|board\s+of\s+(?:education|trustees|directors|commissioners|supervisors)|school\s+board|supervisor|alder(?:man|woman|person)|select(?:man|woman|person)|clerk|treasurer|assessor|auditor|sheriff|coroner|elected\s+official|incumbent|public\s+official))\b/iu;

const HIGH_SIGNAL_PATTERNS: readonly {
  readonly type: HighSignalNoticeType;
  readonly pattern: RegExp;
}[] = [
  {
    type: 'non_election',
    pattern:
      /\b(?:notice\s+of\s+non[-\s]?election|certificate\s+of\s+non[-\s]?election|notice\s+of\s+no\s+election|notice\s+of\s+(?:election\s+)?cancellation(?:\s+of\s+(?:general\s+|special\s+|municipal\s+)?election)?|cancellation\s+of\s+(?:general\s+|special\s+|municipal\s+)?election|election\s+cancel(?:l)?ed\s+.*deemed\s+elected|declared\s+elected\s+without\s+(?:an\s+)?election|o\.?c\.?g\.?a\.?\s*(?:§|section)\s*21-2-291)\b/iu,
  },
  {
    type: 'certificate_of_election',
    pattern: /\b(?:certificate\s+of\s+election|certification\s+of\s+election)\b/iu,
  },
  {
    type: 'official_canvass',
    pattern:
      /\b(?:official\s+canvass|canvass\s+of\s+(?:the\s+)?(?:election|votes|returns)|abstract\s+of\s+votes|official\s+election\s+results|statement\s+of\s+votes\s+cast)\b/iu,
  },
  {
    type: 'revenue_neutral_rate',
    pattern: /\b(?:revenue\s+neutral\s+rate|\bRNR\b\s+(?:resolution|hearing|vote|roll\s+call))\b/iu,
  },
  {
    type: 'oath_of_office',
    pattern:
      /\b(?:oaths?\s+of\s+office|swearing[-\s]in\s+of\s+(?:elected\s+)?officials?|administered\s+the\s+oath\s+of\s+office)\b/iu,
  },
  {
    type: 'organizational_meeting',
    pattern:
      /\b(?:(?:annual\s+)?organizational\s+meeting|reorganization\s+meeting|organization\s+meeting\s+minutes)\b/iu,
  },
  {
    type: 'incumbent_directors',
    pattern:
      /\b(?:incumbent\s+(?:directors?|trustees?|board\s+members?|officers?|commissioners?)|current\s+board\s+of\s+(?:directors|trustees))\b/iu,
  },
  {
    type: 'type_a_incumbents',
    pattern: /\b(?:present|current)\s+incum-?\s?bents?\b/iu,
  },
  {
    type: 'caucus',
    pattern:
      /\b(?:notice\s+of\s+(?:town|village|municipal)\s+caucus|caucus\s+(?:will\s+be\s+held|for\s+the\s+purpose\s+of\s+nominating))\b/iu,
  },
  {
    type: 'county_election_calendar',
    pattern:
      /\b(?:election\s+calendar\s+20\d{2}|20\d{2}\s+(?:county\s+)?election\s+calendar|taxing\s+district\s+election\s+dates?)\b/iu,
  },
  {
    type: 'filing_window',
    pattern:
      /\b(?:declaration\s+of\s+candidacy|filing\s+for\s+(?:office|candidacy)|qualifying\s+fees?|solicitation\s+of\s+candidates|affidavit\s+of\s+candidacy)\b/iu,
  },
  {
    type: 'recall_question',
    pattern: RECALL_ELECTION_OR_QUESTION_RE,
  },
  {
    type: 'vacancy',
    pattern:
      /\b(?:notice\s+of\s+vacancy|vacant\s+seat|unexpired\s+term\s+vacancy|special\s+election\s+to\s+fill\s+(?:a\s+)?vacancy)\b/iu,
  },
  {
    type: 'election_called',
    pattern:
      /\b(?:notice\s+of\s+(?:annual\s+|general\s+|special\s+|village\s+|fire\s+district\s+)?election|offices\s+to\s+be\s+filled\s+at\s+the\s+(?:next\s+)?(?:general\s+)?village\s+election)\b/iu,
  },
  {
    type: 'minutes_roll_call',
    pattern:
      /\b(?:minutes|proceedings|called\s+to\s+order)\b[\s\S]{0,600}\b(?:members?\s+(?:present|attending|in\s+attendance)|roll\s+call|council\s?(?:members|persons)?\s+present|trustees\s+present|commissioners\s+present|supervisors\s+present|directors\s+present|board\s+members\s+present|present\s+were)\b/iu,
  },
];

const EXCLUDED_NON_ELECTED_ROLE_RE =
  /\b(?:superintendent|election\s+superintendent|elections?\s+superintendent|elections?\s+(?:director|supervisor)|qualifying\s+officer|business\s+manager|notary\s+public|publisher|newspaper|editor|attorney|solicitor|bond\s+counsel|general\s+counsel|municipal\s+advisor|city\s+manager|village\s+administrator|town\s+administrator|district\s+manager|executive\s+director|deputy\s+clerk|district\s+clerk|board\s+clerk|recording\s+secretary|secretary\s+to\s+the\s+board|administrative\s+assistant|election\s+judge|poll\s+worker|student\s+representative)\b/iu;

const NON_ELECTION_SIGNATURE_STOP_RE =
  /^(?:witness\s+my\s+hand|so\s+ordered|respectfully\s+submitted|submitted\s+by|signed\s*:|by\s*:|attest\s*:|sincerely|this\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of|dated\s+this|posted\s+this)/iu;

const NON_ELECTION_SIGNER_CLERK_RE =
  /\b(?:city\s+clerk|municipal\s+clerk|town\s+clerk|county\s+clerk|election\s+superintendent|elections?\s+superintendent|elections?\s+(?:director|supervisor)|qualifying\s+officer|board\s+of\s+elections|registrar)\b/iu;

/**
 * Restores spaces lost when table cells are concatenated in public-notice feeds
 * (e.g. `"OfficeIncumbentVillage TrusteeAnn Bee"` -> `"Office Incumbent Village Trustee Ann Bee"`).
 */
export function unglueNoticeText(raw: string): string {
  const step1 = raw.replace(
    /(?<=[a-z.:)])(?=(?:Office|Incumbent|Village|Town|City|School|Mayor|Trustee|President|Alder|Supervisor|Clerk|Treasurer|Assessor|Constable|Board|Open|Municipal|District|Council|Chair|Member|Director|Commissioner|Ward|Seat|Area|At-Large))/gu,
    ' ',
  );
  const step2 = step1.replace(
    /(Trustee|President|Mayor|Chairperson|Chairman|Chairwoman|Chair|Supervisors?|Alderperson|Alderman|Alderwoman|Councilmember|Councilperson|Clerk|Treasurer|Assessor|Constable|Judge|Incumbents?|Members?|Directors?|Commissioners?|Large|Position|Vacant)(?=[A-Z][a-z]|\d)/gu,
    '$1 ',
  );
  const step3 = step2.replace(
    /(\b(?:seat|ward|district|dist\.?|area|zone|position|pos\.?|supervisor|trustee|alder(?:man|woman|person)?|member)\s*(?:no\.?\s*)?#?\s*\d+)(?=[A-Z][a-z])/giu,
    '$1 ',
  );
  return step3
    .replace(/(?<=\b20\d{2})(?=[A-Z][a-z])/gu, ' ')
    .replace(/(?<=[a-z])(?=\d+\s*[-\s]?year\b)/giu, ' ');
}

/**
 * True when a notice is about a school-board or school-district election. Callers must NEVER
 * place such notices on a city, village, or town of the same name.
 */
export function isSchoolBoardNotice(text: string): boolean {
  return /\b(?:school\s+(?:board|district)\s+election|election\s+of\s+school|school\s+board|school\s+district\s+of\b|(?:unified|area|community|joint|union\s+high|high|grade|consolidated)\s+school\s+district|area\s+schools\b|union\s+high\s+school\b|board\s+of\s+education\b|120\.06\s*\(|school\s+district\s+clerk\b|member\s+of\s+(?:the\s+)?school\s+board)\b/iu.test(
    text.slice(0, 1500),
  );
}

/**
 * True when the text immediately preceding a `"present:"` label marks a staff/guest list
 * (`"Staff members present:"`, `"Also present:"`, `"Other city:"`) rather than a board roll call.
 */
export function isStaffRollCallPrefix(beforeLabel: string): boolean {
  return /\bstaff\s*$|also\s*$|other\s+city\s*$/iu.test(beforeLabel);
}

const HONORIFIC_OR_TITLE_PREFIX_RE =
  /^(?:(?:Hon\.?|Honorable|Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Mayor|Deputy\s+Mayor|Vice\s+Mayor|Council\s*member|Councilman|Councilwoman|Councilperson|Commissioner|County\s+Commissioner|Fire\s+Commissioner|Trustee|Village\s+Trustee|Town\s+Trustee|Director|Board\s+Member|Member|Supervisor|Alderman|Alderwoman|Alderperson|Selectman|Selectwoman|President|Vice\s+President|Chairman|Chairwoman|Chairperson|Chair|Vice\s+Chair(?:man|woman|person)?|Secretary|Treasurer|Clerk)\s+)+/iu;

const OFFICE_ROLE_RE =
  /\b(?:mayor|deputy\s+mayor|vice\s+mayor|president|vice[\s-]president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|trustee|commissioner|county\s+commissioner|council(?:member|man|woman|person)|city\s+council|town\s+council|board\s+of\s+(?:education|trustees|directors|commissioners|supervisors)|school\s+board|director|supervisor|alder(?:man|woman|person)|select(?:man|woman|person)|clerk|treasurer|assessor|auditor|sheriff|coroner|register\s+of\s+deeds|highway\s+commissioner|road\s+commissioner|ward\s+\d+|district\s+\d+|seat\s+\d+|position\s+\d+|zone\s+\d+|at[-\s]large)\b/iu;

const PERSON_NAME_RE = /^[\p{L}][\p{L}\p{M}'’.\- ]{1,98}[\p{L}.]$/u;
const SINGLE_SURNAME_TOKEN_RE = /^(?:[A-Z]\.\s+)?[\p{L}][\p{L}\p{M}'’-]{1,40}$/u;

const PII_RESIDING_AT_RE =
  /,?\s*\b(?:residing\s+at|address\s*:?|of|located\s+at)\s+\d{1,6}\s+[^,;\n]{3,80}(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_STREET_RE =
  /,?\s*\b\d{1,6} (?!will\s+take\s+place\b|shall\s+take\s+place\b|took\s+place\b)(?:[NSEW]\.? |(?:north|south|east|west) )?(?:(?:[A-Za-z'.-]+|\d+(?:st|nd|rd|th)) ){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?(?:,?\s*(?:suite|ste\.?|apt\.?|unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_UTAH_GRID_ADDRESS_RE =
  /,?\s*\b\d{1,5}\s+(?:[NSEW]\.?|North|South|East|West)\s+\d{1,5}\s+(?:[NSEW]\.?|North|South|East|West)\b(?:\s*(?:#|Apt\.?|Unit|Suite|Ste\.?)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_PO_BOX_RE =
  /,?\s*\bp\.?\s*o\.?\s*box\s+\d+(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
const PII_EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/giu;
const PII_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|fax|cell)\s*[:.]?\s*)?(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/giu;
const PII_URL_RE = /\b(?:https?:\/\/|www\.)\S+/giu;
const PII_CITY_STATE_ZIP_TAIL_RE = /,\s*[A-Z][a-zA-Z.\s]{1,35},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/gu;

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeapYear(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function isValidIsoDate(value: string | null | undefined): boolean {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_RE.exec(value.trim());
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return (
    year >= 1980 &&
    year <= 2100 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

/** Normalizes a county display label (e.g. "Salt Lake County" -> "Salt Lake") and builds its key. */
export function normalizeCountyScope(
  state: string | null | undefined,
  county: string | null | undefined,
): { readonly state: string; readonly county: string; readonly countyKey: string } | null {
  const cleanState = (state ?? '').trim().toUpperCase();
  if (!STATE_CODE_RE.test(cleanState)) {
    return null;
  }
  const cleanCounty = (county ?? '')
    .replace(/\s+/gu, ' ')
    .replace(/\b(?:county|parish|borough)\s*$/iu, '')
    .trim();
  if (cleanCounty === '' || looksPersonal(cleanCounty)) {
    return null;
  }
  const countySlug = slugify(cleanCounty);
  if (countySlug === '') {
    return null;
  }
  return {
    state: cleanState,
    county: cleanCounty,
    countyKey: `${cleanState}:${countySlug}`,
  };
}

/** Finds a registered statewide public-notice portal by ID. */
export function getStatutoryNoticePortal(portalId: StatutoryNoticePortalId): StatutoryNoticePortal {
  const portal = STATUTORY_NOTICE_PORTALS.find((entry) => entry.id === portalId);
  if (portal === undefined) {
    throw new Error(`Unknown statutory notice portal: ${portalId}`);
  }
  return portal;
}

/** Matches a public notice URL back to its statewide portal definition, if recognized. */
export function findStatutoryNoticePortalByUrl(url: string): StatutoryNoticePortal | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  for (const portal of STATUTORY_NOTICE_PORTALS) {
    const portalHost = portal.host.toLowerCase().replace(/^www\./, '');
    if (host !== portalHost && !host.endsWith(`.${portalHost}`)) {
      continue;
    }
    if (portal.id === 'utah-pmn' && !parsed.pathname.toLowerCase().startsWith('/pmn')) {
      continue;
    }
    return portal;
  }
  return null;
}

/**
 * Classifies whether a notice belongs to one of the seven high-signal full-name statutory notice
 * types. Returns `null` for low-signal notices (bids, foreclosures, hearings, probate, etc.).
 */
export function classifyStatutoryNotice(title: string, body: string): HighSignalNoticeType | null {
  const combinedHeader = `${title}\n${body.slice(0, 1200)}`;
  for (const entry of HIGH_SIGNAL_PATTERNS) {
    if (entry.pattern.test(combinedHeader)) {
      return entry.type;
    }
  }
  return null;
}

/** Strips personal contact and residential address PII in memory before extraction. */
export function stripNoticePii(raw: string): {
  readonly cleaned: string;
  readonly strippedCount: number;
} {
  let text = raw;
  let strippedCount = 0;

  const patterns: readonly RegExp[] = [
    PII_EMAIL_RE,
    PII_URL_RE,
    PII_RESIDING_AT_RE,
    PII_PO_BOX_RE,
    PII_UTAH_GRID_ADDRESS_RE,
    PII_STREET_RE,
    PII_PHONE_RE,
    PII_CITY_STATE_ZIP_TAIL_RE,
  ];

  for (const pattern of patterns) {
    const re = new RegExp(pattern.source, pattern.flags);
    const matches = text.match(re);
    if (matches !== null) {
      strippedCount += matches.length;
      text = text.replace(re, ' ');
    }
  }

  // Collapse intra-line whitespace while preserving newlines for line/table parsing
  const cleaned = text
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/gu, (m) => (m.includes('\t') ? '\t' : '  ')).trim())
    .join('\n')
    .trim();

  return { cleaned, strippedCount };
}

type KnownCandidateIndex = {
  readonly bySurname: ReadonlyMap<
    string,
    readonly { readonly full: string; readonly firstInitial: string }[]
  >;
};

function buildKnownCandidateIndex(
  knownCandidates: readonly string[] | undefined,
): KnownCandidateIndex {
  const map = new Map<string, { readonly full: string; readonly firstInitial: string }[]>();
  for (const rawName of knownCandidates ?? []) {
    const cleaned = rawName.replace(/\s+/gu, ' ').trim();
    if (cleaned === '' || looksPersonal(cleaned)) {
      continue;
    }
    const parts = parseName(cleaned, 'first_last');
    if (parts.first === null || parts.first === '' || parts.last === null || parts.last === '') {
      continue;
    }
    const surnameKey = parts.last.toLowerCase();
    const list = map.get(surnameKey) ?? [];
    if (!list.some((item) => item.full.toLowerCase() === cleaned.toLowerCase())) {
      list.push({ full: cleaned, firstInitial: parts.first.charAt(0).toLowerCase() });
      map.set(surnameKey, list);
    }
  }
  return { bySurname: map };
}

type ResolvedCandidateName =
  | { readonly ok: true; readonly name: string; readonly resolution: NameResolutionMode }
  | { readonly ok: false; readonly reason: CandidateRejectionReason };

function stripTitlePrefix(raw: string): string {
  return raw
    .replace(HONORIFIC_OR_TITLE_PREFIX_RE, '')
    .replace(/^[–—:,\-\s]+|[–—:,\-\s*†‡]+$/gu, '')
    .trim();
}

function isExplicitFullName(candidate: string): boolean {
  if (candidate.length < 4 || candidate.length > 100) {
    return false;
  }
  if (!PERSON_NAME_RE.test(candidate) || /\d/.test(candidate)) {
    return false;
  }
  const tokens = candidate.split(/\s+/u).filter((t) => t !== '');
  if (tokens.length < 2) {
    return false;
  }
  const firstClean = (tokens[0] ?? '').replace(/\.$/, '');
  const lastClean = (tokens[tokens.length - 1] ?? '').replace(/\.$/, '');
  if (lastClean.length < 2) {
    return false;
  }
  // Reject "J. Smith" (initial + surname only), allow "John Smith", "John A. Smith", "J. Robert Smith"
  if (firstClean.length < 2) {
    const hasFullMiddle = tokens.slice(1, -1).some((tok) => tok.replace(/\.$/, '').length >= 2);
    if (!hasFullMiddle) {
      return false;
    }
  }
  return true;
}

function resolveCandidateName(
  rawCandidate: string,
  knownIndex: KnownCandidateIndex,
): ResolvedCandidateName {
  const trimmed = rawCandidate
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '') {
    return { ok: false, reason: 'invalid_name' };
  }
  if (looksPersonal(trimmed)) {
    return { ok: false, reason: 'personal_data_detected' };
  }
  if (EXCLUDED_NON_ELECTED_ROLE_RE.test(trimmed)) {
    return { ok: false, reason: 'excluded_staff_or_notary' };
  }
  if (hasOrganisationWord(trimmed)) {
    return { ok: false, reason: 'excluded_organization' };
  }

  const stripped = stripTitlePrefix(trimmed);
  if (
    stripped === '' ||
    /^(?:none|n\/a|vacant|vacancy|unopposed|abstain|absent|present|aye|nay|yes|no)$/iu.test(
      stripped,
    )
  ) {
    return { ok: false, reason: 'invalid_name' };
  }

  if (isExplicitFullName(stripped)) {
    return { ok: true, name: stripped, resolution: 'explicit_full_name' };
  }

  // Check if this is a surname-only (or initial + surname) token eligible for explicit known-candidate join
  if (SINGLE_SURNAME_TOKEN_RE.test(stripped)) {
    const tokens = stripped.split(/\s+/u).filter((t) => t !== '');
    const surname = (tokens[tokens.length - 1] ?? '').toLowerCase();
    const initial = tokens.length === 2 ? (tokens[0] ?? '').replace(/\.$/, '').toLowerCase() : null;
    const candidates = knownIndex.bySurname.get(surname) ?? [];
    const filtered =
      initial === null ? candidates : candidates.filter((item) => item.firstInitial === initial);

    if (filtered.length === 1 && filtered[0] !== undefined) {
      return { ok: true, name: filtered[0].full, resolution: 'known_candidate_join' };
    }
    if (filtered.length > 1) {
      return { ok: false, reason: 'surname_only_ambiguous' };
    }
    return { ok: false, reason: 'surname_only_rejected' };
  }

  return { ok: false, reason: 'invalid_name' };
}

type RawExtractionCandidate = {
  readonly rawName: string;
  readonly office: string | null;
  readonly votePosition: RollCallVotePosition | null;
  readonly votesReceived: number | null;
  readonly rawText: string;
};

type ExtractionPassOutput = {
  readonly candidates: readonly RawExtractionCandidate[];
  readonly preRejected: readonly RejectedCandidateEntry[];
};

function parseVoteCount(raw: string): number | null {
  const digits = raw.replace(/,/g, '').trim();
  if (!/^\d{1,7}$/.test(digits)) {
    return null;
  }
  return Number(digits);
}

function splitNameList(rawList: string): readonly string[] {
  return rawList
    .replace(/\band\b/giu, ',')
    .split(/[;,]+/u)
    .map((part) => part.replace(/\.+$/u, '').trim())
    .filter((part) => part !== '' && !/^(?:none|n\/a|0|zero)$/iu.test(part));
}

function extractRollCallNotice(cleanedBody: string): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const bodyHeadingMatch =
    /\b(Board\s+of\s+(?:County\s+Commissioners|Education|Trustees|Directors|Supervisors)|City\s+Council|Town\s+Council|Township\s+Board|Village\s+Board)\b/iu.exec(
      cleanedBody,
    );
  const defaultOffice = bodyHeadingMatch?.[1]?.replace(/\s+/gu, ' ').trim() ?? 'Governing Body';

  const rollCallLineRe =
    /(?:^|\n|\s)(?:voting\s+)?(ayes?|yes|in\s+favor|for|nays?|no|opposed|against|abstaining|abstain(?:ed|s)?|absent)\s*:\s*([^\n;]+)/giu;

  for (const match of cleanedBody.matchAll(rollCallLineRe)) {
    const label = (match[1] ?? '').toLowerCase();
    const listText = (match[2] ?? '').trim();
    let votePosition: RollCallVotePosition = 'aye';
    if (/^(?:nays?|no|opposed|against)$/.test(label)) {
      votePosition = 'nay';
    } else if (/^abstain/.test(label)) {
      votePosition = 'abstain';
    } else if (label === 'absent') {
      votePosition = 'absent';
    }

    // Stop if a second roll-call label appears inline on the same line (e.g. "Yes: A, B. No: C")
    const segments = listText.split(
      /\.\s+(?=(?:voting\s+)?(?:ayes?|yes|nays?|no|abstain|absent)\s*:)/iu,
    );
    const firstSegment = segments[0] ?? '';
    for (const token of splitNameList(firstSegment)) {
      candidates.push({
        rawName: token,
        office: defaultOffice,
        votePosition,
        votesReceived: null,
        rawText: `${match[1] ?? ''}: ${token}`,
      });
    }
  }

  return { candidates, preRejected: [] };
}

function extractCanvassOrCertificateNotice(cleanedBody: string): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const preRejected: RejectedCandidateEntry[] = [];
  const lines = cleanedBody.split('\n');

  type ContestRow = {
    readonly rawName: string;
    readonly votes: number | null;
    readonly explicitlyElected: boolean;
    readonly explicitlyDefeated: boolean;
    readonly rawText: string;
  };

  let currentOffice: string | null = null;
  let currentSeats = 1;
  let currentContestRows: ContestRow[] = [];

  const flushContest = (): void => {
    if (currentContestRows.length === 0) {
      return;
    }
    const hasExplicitWinners = currentContestRows.some((r) => r.explicitlyElected);
    if (hasExplicitWinners) {
      for (const row of currentContestRows) {
        if (row.explicitlyElected && !row.explicitlyDefeated) {
          candidates.push({
            rawName: row.rawName,
            office: currentOffice,
            votePosition: null,
            votesReceived: row.votes,
            rawText: row.rawText,
          });
        } else {
          preRejected.push({ rawText: row.rawText, reason: 'defeated_candidate' });
        }
      }
    } else {
      const scored = currentContestRows.filter((r) => r.votes !== null && !r.explicitlyDefeated);
      if (scored.length > 0) {
        const sorted = [...scored].sort((a, b) => (b.votes ?? 0) - (a.votes ?? 0));
        const cutoffRow = sorted[currentSeats - 1];
        const nextRow = sorted[currentSeats];
        const isTieAtCutoff =
          cutoffRow !== undefined && nextRow !== undefined && cutoffRow.votes === nextRow.votes;

        if (!isTieAtCutoff) {
          const winners = new Set(sorted.slice(0, currentSeats));
          for (const row of currentContestRows) {
            if (winners.has(row)) {
              candidates.push({
                rawName: row.rawName,
                office: currentOffice,
                votePosition: null,
                votesReceived: row.votes,
                rawText: row.rawText,
              });
            } else {
              preRejected.push({ rawText: row.rawText, reason: 'defeated_candidate' });
            }
          }
        }
      }
    }
    currentContestRows = [];
  };

  // First check prose Certificate of Election sentences
  const certProseRe =
    /\b(?:certificate\s+of\s+election\s+(?:is\s+hereby\s+)?issued\s+to|hereby\s+certif(?:y|ies)\s+that|declared\s+duly\s+elected(?:\s+as)?)\s+([A-Z][\p{L}\p{M}'’.\- ]{2,60}?)\s+(?:for\s+the\s+office\s+of|as|to\s+the\s+office\s+of)\s+([^.\n;]{2,80})/giu;
  for (const match of cleanedBody.matchAll(certProseRe)) {
    const name = (match[1] ?? '').trim();
    const office = (match[2] ?? '').trim();
    if (name !== '') {
      candidates.push({
        rawName: name,
        office: office !== '' ? office : null,
        votePosition: null,
        votesReceived: null,
        rawText: match[0],
      });
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') {
      continue;
    }

    // Skip table header lines
    if (/^(?:candidate|name)\s+(?:votes?|total|status|result)/iu.test(line)) {
      continue;
    }

    // Detect office / contest headings (e.g. "City Council District 2 (1 seat)" or "Mayor:")
    const seatHint =
      /\((?:vote\s+for\s+)?(\d+)\s*(?:seats?|to\s+be\s+elected|positions?)?\)/iu.exec(line);
    const hasVotes =
      /\b\d{1,3}(?:,\d{3})*\s*(?:votes?\b|%|elected\b|not\s+elected\b|defeated\b)/iu.test(line);
    const isMultiColCandidate = /\s{2,}|\t|\|/u.test(line);

    if (
      OFFICE_ROLE_RE.test(line) &&
      !hasVotes &&
      !isMultiColCandidate &&
      line.length <= 100 &&
      !/\b(?:elected|winner|certified|declared)\b/iu.test(line)
    ) {
      flushContest();
      currentOffice = line
        .replace(/\([^)]*\)/gu, '')
        .replace(/[:–—-]+$/u, '')
        .trim();
      currentSeats = seatHint?.[1] !== undefined ? Math.max(1, Number(seatHint[1])) : 1;
      continue;
    }

    // Inline "Office: Full Name - 1,234 votes (Elected)"
    const inlineContest =
      /^([^:\n]{3,60}):\s*([A-Z][\p{L}\p{M}'’.\- ]{2,60}?)\s*(?:[-–—(]\s*([\d,]+)\s*votes?\)?)?\s*(?:\((elected|winner|not\s+elected|defeated)\)|[-–—]\s*(elected|winner|not\s+elected|defeated))?$/iu.exec(
        line,
      );
    if (inlineContest !== null && OFFICE_ROLE_RE.test(inlineContest[1] ?? '')) {
      const officeLabel = (inlineContest[1] ?? '').trim();
      const candName = (inlineContest[2] ?? '').trim();
      const votes = inlineContest[3] !== undefined ? parseVoteCount(inlineContest[3]) : null;
      const status = (inlineContest[4] ?? inlineContest[5] ?? '').toLowerCase();
      if (status === 'not elected' || status === 'defeated') {
        preRejected.push({ rawText: line, reason: 'defeated_candidate' });
      } else if (status === 'elected' || status === 'winner') {
        candidates.push({
          rawName: candName,
          office: officeLabel,
          votePosition: null,
          votesReceived: votes,
          rawText: line,
        });
      }
      continue;
    }

    // Tabular canvass row: "Candidate Name   1,482   Elected" or "Candidate Name   914"
    const cols = line
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (cols.length >= 2) {
      const nameCol = cols[0] ?? '';
      let votes: number | null = null;
      let explicitlyElected = false;
      let explicitlyDefeated = false;

      for (const col of cols.slice(1)) {
        if (/\b(?:not\s+elected|defeated)\b/iu.test(col)) {
          explicitlyDefeated = true;
        } else if (/\b(?:elected|winner|certified)\b/iu.test(col)) {
          explicitlyElected = true;
        } else if (votes === null) {
          const parsed = parseVoteCount(col.replace(/\s*votes?$/iu, ''));
          if (parsed !== null) {
            votes = parsed;
          }
        }
      }

      if (votes !== null || explicitlyElected || explicitlyDefeated) {
        currentContestRows.push({
          rawName: nameCol,
          votes,
          explicitlyElected,
          explicitlyDefeated,
          rawText: line,
        });
      }
    }
  }

  flushContest();
  return { candidates, preRejected };
}

function extractStructuredListNotice(
  cleanedBody: string,
  noticeType: 'non_election' | 'organizational_meeting' | 'oath_of_office' | 'incumbent_directors',
): ExtractionPassOutput {
  const candidates: RawExtractionCandidate[] = [];
  const lines = cleanedBody.split('\n');

  // Prose patterns for oath of office / non-election / organizational meeting
  if (noticeType === 'oath_of_office') {
    const oathRe =
      /\b(?:oaths?\s+of\s+office\s+(?:was|were)\s+administered\s+to|sworn\s+in\s+(?:as\s+[^:.\n]+:\s*)?)([^.\n]+)/giu;
    for (const match of cleanedBody.matchAll(oathRe)) {
      const clause = (match[1] ?? '').trim();
      for (const item of splitNameList(clause)) {
        const asMatch = /^(.+?)\s+as\s+(.+)$/iu.exec(item);
        if (asMatch !== null) {
          candidates.push({
            rawName: (asMatch[1] ?? '').trim(),
            office: (asMatch[2] ?? '').trim(),
            votePosition: null,
            votesReceived: null,
            rawText: item,
          });
        } else {
          candidates.push({
            rawName: item,
            office: null,
            votePosition: null,
            votesReceived: null,
            rawText: item,
          });
        }
      }
    }
  }

  let currentSectionOffice: string | null = null;
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const rawLine = lines[lineIdx] ?? '';
    const line = rawLine.replace(/^\s*(?:[-•*]|\d+[.)])\s+/u, '').trim();
    if (line === '' || line.length < 4) {
      continue;
    }

    // In cancellation / non-election notices, stop before signature blocks and never read a
    // signing clerk, qualifying officer, or election superintendent as a deemed-elected winner.
    if (noticeType === 'non_election') {
      if (NON_ELECTION_SIGNATURE_STOP_RE.test(line)) {
        break;
      }
      const nextTrimmed = (lines[lineIdx + 1] ?? '').trim();
      if (
        NON_ELECTION_SIGNER_CLERK_RE.test(line) ||
        NON_ELECTION_SIGNER_CLERK_RE.test(nextTrimmed)
      ) {
        continue;
      }
      const deemedProse =
        /\b([A-Z][a-zA-Z.'-]+(?:\s+[A-Z][a-zA-Z.'-]+){1,3})\s+(?:has\s+qualified\s+unopposed\s+and\s+)?(?:is|has\s+been)\s+(?:hereby\s+)?(?:declared|deemed)\s+(?:to\s+have\s+voted\s+for\s+(?:him|her|them)self\s+and\s+)?elected\s+(?:to\s+(?:the\s+office\s+of\s+)?|as\s+|for\s+)([^.;\n]+)/iu.exec(
          line,
        );
      if (deemedProse?.[1] !== undefined && deemedProse[2] !== undefined) {
        candidates.push({
          rawName: deemedProse[1].trim(),
          office: deemedProse[2].trim(),
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Detect "Incumbent Directors: Alice Johnson, Bob Carter"
    const inlineListHeader =
      /^(?:incumbent\s+(?:directors?|trustees?|board\s+members?|officers?)|officers?\s+elected|elected\s+(?:officials?|candidates?|trustees?|directors?)|candidates?\s+declared\s+elected)\s*:\s*(.+)$/iu.exec(
        line,
      );
    if (inlineListHeader !== null) {
      const bodyPart = (inlineListHeader[1] ?? '').trim();
      for (const part of splitNameList(bodyPart)) {
        const roleDash = /^(.+?)\s*[-–—:]\s*(.+)$/u.exec(part);
        if (roleDash !== null) {
          const left = (roleDash[1] ?? '').trim();
          const right = (roleDash[2] ?? '').trim();
          if (OFFICE_ROLE_RE.test(left)) {
            candidates.push({
              rawName: right,
              office: left,
              votePosition: null,
              votesReceived: null,
              rawText: part,
            });
          } else {
            candidates.push({
              rawName: left,
              office: right,
              votePosition: null,
              votesReceived: null,
              rawText: part,
            });
          }
        } else {
          candidates.push({
            rawName: part,
            office: currentSectionOffice,
            votePosition: null,
            votesReceived: null,
            rawText: part,
          });
        }
      }
      continue;
    }

    // Tabular or delimited line: "Office   Full Name" or "Full Name   Office   Term"
    const cols = line
      .split(/\t+|\s*\|\s*|\s{2,}/u)
      .map((c) => c.trim())
      .filter((c) => c !== '');
    if (cols.length >= 2) {
      const col0 = cols[0] ?? '';
      const col1 = cols[1] ?? '';
      if (
        /^(?:office|position|title|name|candidate|term)/iu.test(col0) &&
        /^(?:name|candidate|office|position|term)/iu.test(col1)
      ) {
        continue;
      }
      if (OFFICE_ROLE_RE.test(col0) && !OFFICE_ROLE_RE.test(col1)) {
        candidates.push({
          rawName: col1,
          office: col0,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
      if (OFFICE_ROLE_RE.test(col1) && !OFFICE_ROLE_RE.test(col0)) {
        candidates.push({
          rawName: col0,
          office: col1,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Colon or dash line: "Ward 1 Alderman: Clara Bennett" or "Clara Bennett - Trustee (4-year term)"
    const delimited = /^([^:–—-]+?)\s*[:–—-]\s*(.+)$/u.exec(line);
    if (delimited !== null) {
      const left = (delimited[1] ?? '').trim();
      const right = (delimited[2] ?? '').trim();
      if (OFFICE_ROLE_RE.test(left) && !OFFICE_ROLE_RE.test(right)) {
        candidates.push({
          rawName: right,
          office: left,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
      if (OFFICE_ROLE_RE.test(right) && !OFFICE_ROLE_RE.test(left)) {
        candidates.push({
          rawName: left,
          office: right,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Comma form: "Clara Bennett, Trustee"
    const commaRole = /^([^,]{3,55}),\s*([^,]{3,60})$/u.exec(line);
    if (commaRole !== null) {
      const left = (commaRole[1] ?? '').trim();
      const right = (commaRole[2] ?? '').trim();
      if (OFFICE_ROLE_RE.test(right) && !OFFICE_ROLE_RE.test(left)) {
        candidates.push({
          rawName: left,
          office: right,
          votePosition: null,
          votesReceived: null,
          rawText: line,
        });
        continue;
      }
    }

    // Section heading with office name
    if (OFFICE_ROLE_RE.test(line) && line.length <= 70 && !/[.;]/.test(line)) {
      currentSectionOffice = line.replace(/[:–—-]+$/u, '').trim();
    }
  }

  return { candidates, preRejected: [] };
}

/**
 * Extracts verified elected officials from a high-signal statutory public notice.
 * Enforces:
 * 1) High-signal notice-type filter (7 full-name statutory notice types only)
 * 2) Mandatory county + state disambiguation from notice metadata
 * 3) Freshness guard (`publishedDate >= lastElectionDate`)
 * 4) Full first+last name requirement (rejects surname-only lists unless uniquely joined via `knownCandidates`)
 * 5) In-memory stripping of all personal contact and residential address PII
 */
export function extractStatutoryNoticeOfficials(
  notice: StatutoryNoticeInput,
  options: ExtractStatutoryNoticeOptions = {},
): ExtractStatutoryNoticeResult {
  const noticeType = classifyStatutoryNotice(notice.title, notice.body);
  if (noticeType === null) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'low_signal_notice_type',
      noticeType: null,
      countyKey: null,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }

  const scope = normalizeCountyScope(notice.state, notice.county);
  if (scope === null) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'missing_county_state_disambiguation',
      noticeType,
      countyKey: null,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }

  if (
    notice.publishedDate === null ||
    notice.publishedDate === undefined ||
    !isValidIsoDate(notice.publishedDate)
  ) {
    return {
      acceptedNotice: false,
      noticeRejectionReason: 'missing_published_date',
      noticeType,
      countyKey: scope.countyKey,
      jurisdictionScopeKey: null,
      records: [],
      rejectedCandidates: [],
      counts: { accepted: 0, rejectedCandidates: 0, surnameOnlyRejected: 0, piiTokensStripped: 0 },
    };
  }
  const publishedDate = notice.publishedDate.trim();

  if (options.lastElectionDate !== undefined && options.lastElectionDate !== null) {
    if (!isValidIsoDate(options.lastElectionDate)) {
      throw new RangeError(`Invalid lastElectionDate ISO date: ${options.lastElectionDate}`);
    }
    if (publishedDate < options.lastElectionDate.trim()) {
      return {
        acceptedNotice: false,
        noticeRejectionReason: 'stale_before_last_election',
        noticeType,
        countyKey: scope.countyKey,
        jurisdictionScopeKey: `${scope.countyKey}:${slugify(notice.entityName) || 'unknown'}`,
        records: [],
        rejectedCandidates: [],
        counts: {
          accepted: 0,
          rejectedCandidates: 0,
          surnameOnlyRejected: 0,
          piiTokensStripped: 0,
        },
      };
    }
  }

  const scrubbedEntity = stripNoticePii(notice.entityName);
  const scrubbedBody = stripNoticePii(unglueNoticeText(notice.body));
  const piiTokensStripped = scrubbedEntity.strippedCount + scrubbedBody.strippedCount;
  const entityName = scrubbedEntity.cleaned;
  const jurisdictionScopeKey = `${scope.countyKey}:${slugify(entityName) || 'unknown'}`;

  const portalId =
    notice.portalId ??
    (notice.url !== null && notice.url !== undefined
      ? (findStatutoryNoticePortalByUrl(notice.url)?.id ?? null)
      : null);

  let pass: ExtractionPassOutput;
  switch (noticeType) {
    case 'revenue_neutral_rate':
      pass = extractRollCallNotice(scrubbedBody.cleaned);
      break;
    case 'minutes_roll_call':
      pass = extractMinutesRollCallPass(scrubbedBody.cleaned);
      break;
    case 'official_canvass':
    case 'certificate_of_election':
      pass = extractCanvassOrCertificateNotice(scrubbedBody.cleaned);
      break;
    case 'type_a_incumbents':
      pass = extractTypeAIncumbentsPass(scrubbedBody.cleaned);
      break;
    case 'non_election':
    case 'organizational_meeting':
    case 'oath_of_office':
    case 'incumbent_directors':
      pass = extractStructuredListNotice(scrubbedBody.cleaned, noticeType);
      break;
    case 'caucus':
    case 'filing_window':
    case 'county_election_calendar':
    case 'recall_question':
    case 'election_called':
    case 'vacancy':
      pass = { candidates: [], preRejected: [] };
      break;
  }

  const knownIndex = buildKnownCandidateIndex(options.knownCandidates);
  const records: StatutoryNoticeOfficial[] = [];
  const rejectedCandidates: RejectedCandidateEntry[] = [...pass.preRejected];
  const seen = new Set<string>();
  let surnameOnlyRejected = 0;

  for (const raw of pass.candidates) {
    const cleanOffice =
      raw.office === null
        ? null
        : stripNoticePii(raw.office)
            .cleaned.replace(/\([^)]*\)/gu, '')
            .trim() || null;

    if (cleanOffice !== null && EXCLUDED_NON_ELECTED_ROLE_RE.test(cleanOffice)) {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'excluded_staff_or_notary' });
      continue;
    }

    const resolved = resolveCandidateName(raw.rawName, knownIndex);
    if (!resolved.ok) {
      if (
        resolved.reason === 'surname_only_rejected' ||
        resolved.reason === 'surname_only_ambiguous'
      ) {
        surnameOnlyRejected += 1;
      }
      rejectedCandidates.push({ rawText: raw.rawText, reason: resolved.reason });
      continue;
    }

    if (looksPersonal(resolved.name) || (cleanOffice !== null && looksPersonal(cleanOffice))) {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'personal_data_detected' });
      continue;
    }

    const parts = parseName(resolved.name, 'first_last');
    if (parts.first === null || parts.first === '' || parts.last === null || parts.last === '') {
      rejectedCandidates.push({ rawText: raw.rawText, reason: 'invalid_name' });
      continue;
    }

    const dedupeKey = `${resolved.name.toLowerCase()}|${(cleanOffice ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    records.push({
      portalId,
      noticeType,
      state: scope.state,
      county: scope.county,
      countyKey: scope.countyKey,
      jurisdictionScopeKey,
      entityName,
      office: cleanOffice,
      name: resolved.name,
      first: parts.first,
      middle: parts.middle,
      last: parts.last,
      nameResolution: resolved.resolution,
      publishedDate,
      votePosition: raw.votePosition,
      votesReceived: raw.votesReceived,
      sourceUrl: notice.url ?? null,
    });
  }

  return {
    acceptedNotice: true,
    noticeRejectionReason: null,
    noticeType,
    countyKey: scope.countyKey,
    jurisdictionScopeKey,
    records,
    rejectedCandidates,
    counts: {
      accepted: records.length,
      rejectedCandidates: rejectedCandidates.length,
      surnameOnlyRejected,
      piiTokensStripped,
    },
  };
}

const MINUTES_ROLL_CALL_RE =
  /(present(?:\s+were)?|members?\s+(?:present|attending|in\s+attendance)|roll\s+call|answering\s+roll\s+call|council\s?(?:members|persons)?\s+present|directors\s+present|trustees\s+present|commissioners\s+present|supervisors\s+present|attendance|board\s+members\s+present|those\s+present)\s*(?:was|were|is|are|included|:|-|–)*\s*(.{15,420})/giu;

const MINUTES_CUT_RE =
  /\b(?:also\s+present|others?\s+present|absent|staff|guests?|visitors?|student\s+representative)\b/iu;

const MINUTES_FULL_NAME_RE =
  /\b[A-Z][a-z'’]+(?:[A-Z][a-z]+)?(?: [A-Z]\.?)? (?:Van |De |Mc|Mac|O['’]|St\. )?[A-Z][a-z'’]+(?:[A-Z][a-z]+)?(?:-[A-Z][a-z]+)?\b/gu;

const MINUTES_NON_NAME_RE =
  /\b(?:City|County|Board|Council|Mayor|Clerk|Meeting|School|Town|Township|Village|District|President|Member|Members|Chair\w*|Public|Regular|Special|Community|Administrator|Attorney|Pledge|Allegiance|Motion|Absent|Present|Also|Vice|Trustees?|Commissioners?|Supervisors?|Director\w*|Superintendent|Center|Hall|Street|January|February|March|April|May|June|July|August|September|October|November|December|Treasurer|Secretary|Engineer|Agenda|Minutes|Officer|Manager|Consent|Open|Meetings|Act|Order|United|States|Fire|Chief|Police|High|Education|Finance|Room|Building|Court|House|Notice|Roll|Call|Student)\b/u;

function extractMinutesRollCallPass(cleanedBody: string): ExtractionPassOutput {
  if (/\b(?:foreclos|decedent|mortgage)\b/iu.test(cleanedBody.slice(0, 3000))) {
    return { candidates: [], preRejected: [] };
  }
  const head = cleanedBody.slice(0, 2500);
  const bodyHeadingMatch =
    /\b(Board\s+of\s+(?:County\s+Commissioners|Education|Trustees|Directors|Supervisors)|City\s+Council|Town\s+Council|Township\s+Board|Village\s+Board)\b/iu.exec(
      head,
    );
  const defaultOffice = bodyHeadingMatch?.[1]?.replace(/\s+/gu, ' ').trim() ?? 'Governing Body';

  const candidates: RawExtractionCandidate[] = [];
  for (const match of head.matchAll(MINUTES_ROLL_CALL_RE)) {
    const startIdx = match.index;
    const before = head.slice(Math.max(0, startIdx - 32), startIdx);
    if (isStaffRollCallPrefix(before)) {
      continue;
    }
    const rawSeg = match[2] ?? '';
    const cutSeg = rawSeg.split(MINUTES_CUT_RE)[0] ?? '';
    for (const nm of cutSeg.matchAll(MINUTES_FULL_NAME_RE)) {
      const candidate = nm[0].trim();
      if (MINUTES_NON_NAME_RE.test(candidate)) continue;
      candidates.push({
        rawName: candidate,
        office: defaultOffice,
        votePosition: null,
        votesReceived: null,
        rawText: `${match[1] ?? ''}: ${candidate}`,
      });
    }
  }
  return { candidates, preRejected: [] };
}

// --- Wisconsin Type A Spring Election & Noncandidacy (EL-163) Extractors -------------------------

/** Date of the 2027 Wisconsin Spring Election (first Tuesday in April, Wis. Stat. § 5.02(21)). */
export const WI_SPRING_2027_ELECTION_DATE: IsoDate = '2027-04-06';
/** Statutory municipal term-end/start date for April 2027 (3rd Tuesday in April). */
export const WI_SPRING_2027_MUNICIPAL_TERM_END: IsoDate = '2027-04-20';
/** Statutory school board term-end/start date for April 2027 (4th Monday in April, Wis. Stat. § 120.06(4)). */
export const WI_SPRING_2027_SCHOOL_TERM_END: IsoDate = '2027-04-26';
/** Statutory municipal judge term-end/start date for 2027 (May 1, Wis. Stat. § 755.02). */
export const WI_SPRING_2027_JUDGE_TERM_END: IsoDate = '2027-05-01';
/** Notification of Noncandidacy (Form EL-163) deadline for the April 6, 2027 spring election. */
export const WI_SPRING_2027_NONCANDIDACY_DEADLINE: IsoDate = '2026-12-28';
/** Candidate nomination paper / declaration filing deadline (5:00 p.m., first Tuesday in January). */
export const WI_SPRING_2027_FILING_DEADLINE: IsoDate = '2027-01-05';
/** Extended 72-hour candidate filing deadline when an incumbent neither files EL-163 nor runs. */
export const WI_SPRING_2027_EXTENDED_FILING_DEADLINE: IsoDate = '2027-01-08';
/** Conditional 2027 Wisconsin Spring Primary date (third Tuesday in February, if required). */
export const WI_SPRING_2027_PRIMARY_DATE: IsoDate = '2027-02-16';
/** Local write-in registration cutoff (Friday before the April 6, 2027 Spring Election, noon). */
export const WI_SPRING_2027_WRITE_IN_DEADLINE: IsoDate = '2027-04-02';

const WI_OFFICE_RE =
  /(?:(?:Town|Township|Village|City|County|School|Municipal|Common|District|Board|Council|Sanitary|Education|of)\s+)*(?:Chair(?:person|man|woman)?|Supervisors?|Trustees?|President|Mayor|Alder(?:person|man|woman|men)?s?|Council\s?(?:person|member|man|woman|or)s?|Clerk(?:\s?\/?\s?Treasurer)?|Treasurer|Assessor|Constable|Municipal\s+Judge|Judge|(?:School\s+)?Board\s+Mem(?:bers?)?|Members?|Commissioners?|Directors?|Comptroller)/giu;

const WI_STOP_WORDS: ReadonlySet<string> = new Set(
  `town village city succeed present april march february january december november tuesday monday sunday wednesday thursday friday saturday board term terms school district districts office offices incumbent incumbents notice election elections wisconsin county state street road hall ward wards public highway avenue all seat seats at large year years yr number no numbered expires expiring expire expiration position positions area zone branch court the vacant appointed lane drive name two one three four five six seven circuit education justice supreme appeals spring party legal of and for to in is are on by with rural regular unexpired full listed will begin beginning begins ending held currently there this that which candidates candidate individuals who person persons up if each member supervisor trustee clerk treasurer north south east west joint unified i ii iii iv v below above as following unless otherwise stated indicated whose have submitted non candidacy forms caucus between description or from length ce o citywide date papers filed filing log updated posted given done dated photo id division motor vehicles acceptable additional information general requirements ballot placement nomination declaration campaign finance registration statement primary timeline event important due dates polling place hours vote my related news skip main content menu search home further hereby`.split(
    ' ',
  ),
);

const WI_UNIT_STOP_WORDS: ReadonlySet<string> = new Set(
  'april on in will notice spring november the at wisconsin county dated tuesday this clerk of school board election for february january december monday state submitted pub st parcel is type town village city that offices office voters electors residents details held be to members s high'.split(
    ' ',
  ),
);

const WI_UNIT_RE =
  /\b((?:TOWN|VILLAGE|CITY) OF ((?:[A-Z][\w.'-]+)(?: [A-Z][\w.'-]+){0,3})|SCHOOL DISTRICT OF (?:THE )?((?:[A-Z][\w.'-]+ ?){1,5})|((?:[A-Z][a-zA-Z0-9.'#-]+ ){1,6})(?:(?:AREA|COMMUNITY|UNIFIED|UNION HIGH|CONSOLIDATED GRADE|GRADE|HIGH|JOINT(?: #?\d+)?) )?(?:SCHOOL|SCHOOLS) DISTRICTS?(?!\s+of\b)|((?:[A-Z][a-zA-Z0-9.'#-]+ ){1,4})(?:AREA SCHOOLS|UNION HIGH SCHOOL))\b/giu;

const WI_STATEWIDE_OR_COUNTY_RE =
  /\btowns,\s*villages,\s*cities,\s*wards,?\s+and\s+election\s+districts\s+of\s+the\s+(?:State\s+of\s+Wisconsin|County\s+of\s+[A-Z])/iu;

const WI_ISSUER_MUNI_RE =
  /\b(?:election\s+(?:is\s+to\s+be|will\s+be|to\s+be)\s+held\s+in\s+the\s+)(Town|Village|City)\s+of\s+([A-Z][A-Za-z'.-]+(?:[ \t]+[A-Za-z'.-]+){0,3})/iu;

const WI_ISSUER_SCHOOL_RE =
  /\b(?:election\s+(?:is\s+to\s+be|will\s+be|to\s+be)\s+(?:held|filed)\s+in\s+the\s+)(?:School\s+District\s+of\s+(?:the\s+)?([A-Z][A-Za-z0-9'.-]+(?:[ \t]+[A-Za-z0-9'.-]+){0,4})|([A-Z][A-Za-z0-9'.#-]+(?:[ \t]+[A-Za-z0-9'.#-]+){0,5})\s+School\s+District)/iu;

const WI_NOTICE_START_RE =
  /(?:TYPE\s*A\s+NOTICE|NOTICE\s+OF\s+(?:SPRING|SCHOOL\s+BOARD)\s+ELECTION|NOTICE\s+OF\s+ELECTION)/giu;

const WI_VACANT_TOKEN_RE = /\b(?:vacant|vacancy|open\s+(?:position|seat)|unfilled)\b/giu;

const WI_END_RE =
  /FURTHER GIVEN|If a primary|first day to circulate|DONE in|Dated(?:\s+this|\s*:)|Prepared\s+by|Notice\s+given|This\s+notice\s+given|Posted\s+by|Updated\s*:|Office\s+Terms|A description of|Additional\s+Information|Acceptable\s+Photo\s+ID|General\s+Information|Requirements\s+for\s+Ballot|Election\s+Timeline|Candidate\s+Filing\s+(?:Updates|Log)|Polling\s+Place|Other\s+Resources|Related\s+News|Meet\s+Our\s+Staff|Filing\s+Location|Nomination\s+papers\b|WNAXLP|NOTICE (?:OF|IS|TOWN|VILLAGE|CITY|HEREBY)|foregoing|For Candidates|Caucus for|(?:who have|have) submitted non|Voters may|candidates (?:who )?receiv|individuals who receive|The caucus|Incumbents not|If\s+you\s+(?:are\s+interested|have\s+any\s+questions)|please\s+(?:feel\s+free\s+to\s+)?(?:call|contact)|\/s\/|____+/iu;

const WI_NONCAND_TAIL_RE =
  /(?:By\s+filing\s+the\s+Notification|This\s+information\s+is\s+being\s+posted|Except\s+as\s+otherwise\s+provided|Notice\s+given\s+on|This\s+notice\s+given|Posted\s+by|Dated\s+this|Done\s+in\b|Updated\s*:|Note\s+from\s+|Town\s+residents\s+interested|Residents\s+interested|If\s+you\s+(?:are\s+interested|have\s+any\s+questions)|please\s+(?:feel\s+free\s+to\s+)?(?:call|contact)|Meet\s+Our\s+Staff|Reference:\s*Section|NOTICE\s+IS\s+FURTHER\s+GIVEN|Nomination\s+papers\s+and|\/s\/|____+)/iu;

const WI_TOK_RE = /[A-Z][A-Za-z'’.-]*|\||[^\sA-Z][^\s]*/gu;

const WI_MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const WI_TERM_WORD_TO_YEARS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
});

export type WisconsinTypeAUnit = {
  readonly kind: 'town' | 'village' | 'city' | 'school';
  readonly name: string;
};

export type WisconsinTypeASeat = {
  /** Normalized office title (e.g. `Town Board Supervisor`, `Alderperson`, `School Board Member`). */
  readonly office: string;
  /** Optional seat, district, ward, or area label (e.g. `Seat 1`, `1st District`, `Ward 5`). */
  readonly seatLabel: string | null;
  /** Full sitting incumbent name, or `null` when explicitly printed as vacant. */
  readonly incumbent: string | null;
  /** True when the notice explicitly marks this seat as vacant. */
  readonly vacant: boolean;
  /** Term-end date for the sitting incumbent (`YYYY-MM-DD`, e.g. `2027-04-20`, `2027-04-26`, `2027-05-01`). */
  readonly termEndDate: IsoDate | null;
  /** Statutory or printed term end date (e.g. `2027-04-20` municipal, `2027-04-26` school). */
  readonly termEnd?: IsoDate | null;
  /** Term length in years when printed on the notice. */
  readonly termYears: number | null;
  /** True when an inline noncandidacy filing on the same notice names this incumbent. */
  readonly filedNoncandidacy: boolean;
};

export type WisconsinNoncandidacyFiling = {
  /** Sitting incumbent who filed Form EL-163 / Notification of Noncandidacy. */
  readonly incumbent: string;
  /** Normalized office title held by the incumbent. */
  readonly office: string;
  /** Optional seat, district, ward, or area label. */
  readonly seatLabel: string | null;
  /** Date the Notification of Noncandidacy was filed or received, when printed. */
  readonly filedDate: IsoDate | null;
  /** Upcoming spring election date (`YYYY-MM-DD`, e.g. `2027-04-06`). */
  readonly electionDate: IsoDate | null;
  /** Date the incumbent's current term expires (seat remains occupied until this date). */
  readonly incumbentSeatedUntil: IsoDate | null;
  /** Always `false`: incumbent declared they will not seek re-election. */
  readonly seekingReelection: false;
  /** Flags the upcoming election race as open without clearing the current holder early. */
  readonly raceStatus: 'open_next_election';
};

export type WisconsinNoncandidacyNotice = {
  readonly unit: WisconsinTypeAUnit | null;
  readonly isSchoolNotice: boolean;
  readonly electionDate: IsoDate | null;
  readonly statutoryCitation: string | null;
  readonly filingDeadlineDate: IsoDate | null;
  readonly extendedDeadlineDate: IsoDate | null;
  readonly filings: readonly WisconsinNoncandidacyFiling[];
  /** True when the page only describes the noncandidacy deadline without naming a filed incumbent. */
  readonly deadlineMentionOnly: boolean;
  readonly piiTokensStripped: number;
};

export type WisconsinTypeANotice = {
  readonly unit: WisconsinTypeAUnit | null;
  /** True only when the issuing local unit was unambiguously identified (never guessed). */
  readonly unitSure: boolean;
  readonly isSchoolNotice: boolean;
  readonly incumbents: readonly string[];
  readonly vacantCount: number;
  readonly officeCount: number;
  readonly hasCaucusMention: boolean;
  readonly caucusDate: string | null;
  /** Statutory or printed term end date (e.g. `2027-04-20` municipal, `2027-04-26` school). */
  readonly termEnd: IsoDate | null;
  /** Wisconsin Type A notices list print-time incumbents; load only into empty seats. */
  readonly printTimeIncumbents: true;
  readonly termEndMonth: '04';
  readonly electionDate: IsoDate | null;
  readonly termEndDate: IsoDate | null;
  readonly seats: readonly WisconsinTypeASeat[];
  readonly noncandidacyFilings: readonly WisconsinNoncandidacyFiling[];
  readonly piiTokensStripped: number;
};

export type ExtractWisconsinNoticeOptions = {
  /** Optional unit metadata when reading an official unit site whose notice omits a unit header. */
  readonly fallbackUnit?: WisconsinTypeAUnit | null;
  /** Optional source URL or filename to detect filename-vs-body election date discrepancies. */
  readonly sourceUrl?: string | null;
  readonly filename?: string | null;
};

/**
 * Direct school-district or municipal candidate declaration / anonymous ordinal filing event
 * extracted from a Wisconsin spring election notice. Never joined by surname-only to an older
 * incumbent, never assigned a party, and never auto-promoted to ballot or withdrawal.
 */
export type WisconsinCandidateFilingEvent = {
  readonly kind: 'candidate_declaration' | 'anonymous_ordinal_filing';
  readonly unit: WisconsinTypeAUnit | null;
  readonly isSchoolNotice: boolean;
  readonly office: string;
  readonly seatLabel: string | null;
  /** Full candidate name, or null for anonymous/ordinal-only entries (never guessed from incumbents). */
  readonly candidateName: string | null;
  /** Ordinal number when a notice lists anonymous filings ("Incumbent #1", "2nd filing"). */
  readonly ordinal: number | null;
  readonly filedDate: IsoDate | null;
  readonly electionDate: IsoDate | null;
  readonly matchedToIncumbent: false;
  readonly party: null;
  readonly filingStage: 'declared_or_filed';
};

export type WisconsinLocalFilingCalendar = {
  readonly electionDate: IsoDate | null;
  readonly noncandidacyDeadline: IsoDate | null;
  readonly filingDeadline: IsoDate | null;
  readonly conditionalExtensionDeadline: IsoDate | null;
  /** Local time cutoff for conditional Jan 8 extension when printed (e.g. '16:30' or '17:00'). */
  readonly conditionalExtensionCutoffTime: string | null;
  /** True when the notice states the conditional extension conditions (no timely EL-163 & incumbent not running). */
  readonly conditionalExtensionApplicable: boolean;
  /** Local office reopening timestamp when printed (e.g. '2027-01-04T08:00'). */
  readonly reopeningCue: string | null;
  readonly springPrimaryDate: IsoDate | null;
  readonly writeInDeadlineDate: IsoDate | null;
  readonly writeInDeadlineTime: string | null;
  readonly reviewFlags: readonly string[];
};

export type WisconsinSpringNoticeExtraction = {
  readonly noticeKind: 'type_a' | 'noncandidacy' | 'type_a_and_noncandidacy' | 'none';
  readonly typeANotices: readonly WisconsinTypeANotice[];
  readonly noncandidacyNotices: readonly WisconsinNoncandidacyNotice[];
  readonly candidateFilings?: readonly WisconsinCandidateFilingEvent[];
  readonly filingCalendar?: WisconsinLocalFilingCalendar;
};

/**
 * Normalizes PDF ligatures (including custom font `ti` ligature U+019F as in `NoƟce`) and HTML
 * block boundaries into clean plain text suitable for statutory notice parsing.
 */
export function normalizeNoticeLigatures(raw: string): string {
  return raw
    .replace(/(?<=[A-Za-z])\u019f(?=[A-Za-z])/gu, 'ti')
    .replace(/\ufb00/gu, 'ff')
    .replace(/\ufb01/gu, 'fi')
    .replace(/\ufb02/gu, 'fl')
    .replace(/\ufb03/gu, 'ffi')
    .replace(/\ufb04/gu, 'ffl')
    .replace(/&amp;/giu, '&')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&#x2022;/giu, ' • ')
    .replace(/&#0*38;/giu, '&')
    .replace(/&#0*39;|&rsquo;/giu, "'")
    .replace(/&ndash;/giu, '–')
    .replace(/&mdash;/giu, '—')
    .replace(/[\u2018\u2019]/gu, "'")
    .replace(/[\u201c\u201d]/gu, '"');
}

function htmlToNoticeLines(raw: string): string {
  const withLigatures = normalizeNoticeLigatures(raw);
  const withBreaks = withLigatures
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<\/?(?:br|p|div|tr|li|h[1-6]|section|article|table|thead|tbody|dt|dd)[^>]*>/giu, '\n')
    .replace(/<\/t[dh]>/giu, '\t')
    .replace(/<[^>]+>/gu, ' ');
  return withBreaks
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/gu, ' ').trim())
    .filter((line) => line !== '')
    .join('\n');
}

function parseUsDateToIso(raw: string): IsoDate | null {
  const trimmed = raw.trim();
  if (isValidIsoDate(trimmed)) return trimmed;
  const numeric = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/.exec(trimmed);
  if (numeric !== null) {
    const monthNum = Number(numeric[1]);
    const dayNum = Number(numeric[2]);
    const yearRaw = numeric[3] ?? '';
    if (monthNum >= 1 && monthNum <= 12 && dayNum >= 1 && dayNum <= 31) {
      const month = String(monthNum).padStart(2, '0');
      const day = String(dayNum).padStart(2, '0');
      const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
      const candidate = `${year}-${month}-${day}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }
  const named =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      trimmed,
    );
  if (named !== null) {
    const month = WI_MONTH_MAP[(named[1] ?? '').toLowerCase()];
    const day = String(Number(named[2])).padStart(2, '0');
    const year = named[3];
    if (month !== undefined && year !== undefined) {
      const candidate = `${year}-${month}-${day}`;
      return isValidIsoDate(candidate) ? candidate : null;
    }
  }
  return null;
}

function parseTermYears(text: string): number | null {
  const m =
    /\b(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?[-\s]+years?(?:\s+term)?\b|\bterm\s+(?:of\s+)?(?:all\s+offices\s+)?is\s+(?:for\s+)?(one|two|three|four|five|six|[1-6])(?:\s*\(\d+\))?\s+years?\b/iu.exec(
      text,
    );
  const raw = (m?.[1] ?? m?.[2] ?? '').toLowerCase();
  if (raw === '') return null;
  const parsed = WI_TERM_WORD_TO_YEARS[raw] ?? Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 10 ? parsed : null;
}

function isWisconsinFallNotice(text: string): boolean {
  const hasSpring =
    /\b(?:spring\s+(?:primary\s+and\s+)?(?:general\s+)?election|april\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}|2027\s+spring\s+election|spring\s+(?:of\s+)?2027|spring\s+election)\b/iu.test(
      text,
    );
  if (hasSpring) return false;
  const hasFall =
    /\b(?:fall\s+(?:general\s+)?election|general\s+election|type\s+a\s+notice[^\n]{0,40}fall|november\s+\d{1,2},?\s+20\d{2})\b/iu.test(
      text,
    );
  const hasPartisanCounty =
    /\b(?:register\s+of\s+deeds|district\s+attorney|clerk\s+of\s+circuit\s+court|county\s+sheriff|coroner)\b/iu.test(
      text,
    );
  return hasFall || hasPartisanCounty;
}

function isWisconsinSchoolNoticeText(text: string): boolean {
  const head = text.slice(0, 1400);
  if (
    /\b(?:notice\s+of\s+(?:20\d{2}\s+)?school\s+board\s+election|20\d{2}\s+school\s+board\s+election|school\s+board\s+election\s*:|election\s+of\s+school\s+board|incumbent\s+school\s+board\s+member)/iu.test(
      head,
    ) ||
    isSchoolBoardNotice(head)
  ) {
    return true;
  }
  return false;
}

function extractWisconsinDates(
  text: string,
  isSchoolNotice: boolean,
): {
  readonly electionDate: IsoDate | null;
  readonly termEndDate: IsoDate | null;
  readonly judgeTermEndDate: IsoDate | null;
  readonly judgeTermYears: number | null;
} {
  let electionDate: IsoDate | null = null;
  const electionRe =
    /(?:spring\s+(?:general\s+)?election(?:\s+to\s+be\s+held)?(?:\s+on)?|election\s+(?:is\s+)?(?:to\s+be\s+|will\s+be\s+)?held[^.\n]{0,90}\bon)\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(April\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/giu;
  for (const m of text.matchAll(electionRe)) {
    const parsed = parseUsDateToIso(m[1] ?? '');
    if (parsed !== null) {
      electionDate = parsed;
      break;
    }
  }
  if (electionDate === null) {
    const aprilDirect = /\b(April\s+0?[1-9](?:st|nd|rd|th)?,?\s+20\d{2})\b/iu.exec(text);
    if (aprilDirect !== null) {
      electionDate = parseUsDateToIso(aprilDirect[1] ?? '');
    } else if (
      /\b(?:2027\s+spring\s+election|spring\s+(?:of\s+)?2027|election\s+in\s+2027)\b/iu.test(text)
    ) {
      electionDate = WI_SPRING_2027_ELECTION_DATE;
    }
  }

  const electionYear =
    electionDate?.slice(0, 4) ??
    (/\b(?:April\s+2027|2027\s+Spring|Spring\s+(?:of\s+)?2027|election\s+in\s+2027)\b/iu.test(text)
      ? '2027'
      : null);

  let termEndDate: IsoDate | null = null;
  const termDateRe =
    /(?:terms?\b[^.\n]{0,120}(?:begins?|beginning|will\s+begin|expire[sd]?|expiring|ends?)|term\s+expiring\s*[:–—-]?)\s*(?:on\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(April\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/giu;
  for (const m of text.matchAll(termDateRe)) {
    const parsed = parseUsDateToIso(m[1] ?? '');
    if (parsed !== null && parsed.slice(5, 7) === '04') {
      // Only take the incumbent's term-end date in the election year (never a 2029/2030 next-term end)
      if (electionYear !== null && parsed.slice(0, 4) !== electionYear) {
        continue;
      }
      termEndDate = parsed;
      break;
    }
  }

  let judgeTermEndDate: IsoDate | null = null;
  let judgeTermYears: number | null = null;
  for (const jm of text.matchAll(/municipal\s+judge[^.\n]{0,160}/giu)) {
    const judgeSentence = jm[0];
    if (judgeTermYears === null) {
      judgeTermYears = parseTermYears(judgeSentence);
    }
    if (judgeTermEndDate === null) {
      const judgeTermMatch =
        /(?:begins?|beginning|will\s+begin|expire[sd]?)\s*(?:on\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(May\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/iu.exec(
          judgeSentence,
        );
      if (judgeTermMatch !== null) {
        judgeTermEndDate = parseUsDateToIso(judgeTermMatch[1] ?? '');
      }
    }
  }

  if (termEndDate === null && electionYear === '2027') {
    termEndDate = isSchoolNotice
      ? WI_SPRING_2027_SCHOOL_TERM_END
      : WI_SPRING_2027_MUNICIPAL_TERM_END;
  }
  if (judgeTermEndDate === null && electionYear === '2027') {
    judgeTermEndDate = WI_SPRING_2027_JUDGE_TERM_END;
  }

  return { electionDate, termEndDate, judgeTermEndDate, judgeTermYears };
}

function toTitleCase(value: string): string {
  return value
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) =>
      w
        .split('-')
        .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ''))
        .join('-'),
    )
    .join(' ');
}

function cleanWiMuniName(raw: string): string | null {
  const tokens = raw.trim().split(/\s+/u).filter(Boolean);
  const kept: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const rawTok = tokens[i] ?? '';
    const hasHardPunct = /[,;:]$/u.test(rawTok);
    const word = rawTok.replace(/[,;:]+$/u, '');
    const lower = word.replace(/\.+$/u, '').toLowerCase();
    if (kept.length > 0 && WI_UNIT_STOP_WORDS.has(lower)) break;
    // Drop trailing county word when followed immediately by "County"
    const nextLower = (tokens[i + 1] ?? '').replace(/[.,;:]+$/u, '').toLowerCase();
    if (kept.length > 0 && nextLower === 'county') break;
    kept.push(word.replace(/\.+$/u, (m) => (lower === 'st' ? m : '')));
    if (hasHardPunct) break;
  }
  if (kept.length === 0 || ['on', 'in', 'the'].includes((kept[0] ?? '').toLowerCase())) {
    return null;
  }
  return toTitleCase(kept.join(' '));
}

function cleanWiSchoolName(raw: string, walkBackward: boolean): string | null {
  const tokens = raw.trim().split(/\s+/u).filter(Boolean);
  const iter = walkBackward ? [...tokens].reverse() : tokens;
  const kept: string[] = [];
  for (const rawTok of iter) {
    const hasHardPunct = /[,;:]$/u.test(rawTok);
    const tok = rawTok.replace(/[,;:]+$/u, '');
    const lower = tok.replace(/\.+$/u, '').toLowerCase();
    if (!tok) break;
    if (!walkBackward && kept.length === 0 && lower === 'the') continue;
    // Allow leading "Wisconsin" (Wisconsin Dells, Wisconsin Rapids) and "St." (St. Croix Falls).
    const allowAtStart =
      !walkBackward && kept.length === 0 && (lower === 'wisconsin' || lower === 'st');
    if (
      !allowAtStart &&
      lower !== 'area' &&
      lower !== 'high' &&
      (WI_UNIT_STOP_WORDS.has(lower) ||
        [
          'the',
          'held',
          'be',
          'to',
          'notice',
          'district',
          'members',
          's',
          'board',
          'education',
          'qualified',
          'electors',
          'filed',
        ].includes(lower))
    ) {
      break;
    }
    kept.push(tok.replace(/\.+$/u, (m) => (lower === 'st' ? m : '')));
    if (!walkBackward && hasHardPunct) break;
  }
  if (walkBackward) kept.reverse();
  const stripped = kept
    .join(' ')
    .replace(/\s+(?:School|Schools)\s+District$/iu, '')
    .trim();
  if (stripped === '' || /^(?:the|area|high|unified|joint|wisconsin)$/iu.test(stripped))
    return null;
  return toTitleCase(stripped);
}

function parseWisconsinUnit(
  headerText: string,
  localPrefixOrSchoolOnly: string | boolean,
  schoolOnlyArg?: boolean,
): WisconsinTypeAUnit | null {
  const localPrefix = typeof localPrefixOrSchoolOnly === 'string' ? localPrefixOrSchoolOnly : '';
  const schoolOnly =
    typeof localPrefixOrSchoolOnly === 'boolean'
      ? localPrefixOrSchoolOnly
      : (schoolOnlyArg ?? false);
  if (WI_STATEWIDE_OR_COUNTY_RE.test(headerText) && !schoolOnly) {
    return null;
  }

  // First check the explicit Wis. Stat. 10.01(2)(a) issuer clause ("election to be held in the ...").
  const issuerScope = `${headerText}\n${localPrefix}`;
  if (schoolOnly) {
    const schoolIssuer = WI_ISSUER_SCHOOL_RE.exec(issuerScope);
    if (schoolIssuer !== null) {
      const name = schoolIssuer[1]
        ? cleanWiSchoolName(schoolIssuer[1], false)
        : schoolIssuer[2]
          ? cleanWiSchoolName(schoolIssuer[2], true)
          : null;
      if (name !== null) return { kind: 'school', name };
    }
  } else {
    const muniIssuer = WI_ISSUER_MUNI_RE.exec(issuerScope);
    if (muniIssuer?.[1] !== undefined && muniIssuer[2] !== undefined) {
      const name = cleanWiMuniName(muniIssuer[2]);
      if (name !== null) {
        return {
          kind: muniIssuer[1].toLowerCase() as 'town' | 'village' | 'city',
          name,
        };
      }
    }
  }

  // Scan the notice header first (then localPrefix if nothing found in header).
  const scanUnits = (text: string): WisconsinTypeAUnit[] => {
    const found: WisconsinTypeAUnit[] = [];
    const seen = new Set<string>();
    for (const m of text.matchAll(WI_UNIT_RE)) {
      const whole = m[1] ?? '';
      const muniKind = /^(town|village|city)\b/iu.exec(whole);
      const kindWord = muniKind?.[1];
      if (kindWord !== undefined && m[2]) {
        if (schoolOnly) continue;
        const name = cleanWiMuniName(m[2]);
        if (name !== null) {
          const key = `${kindWord.toLowerCase()}:${name.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            found.push({
              kind: kindWord.toLowerCase() as 'town' | 'village' | 'city',
              name,
            });
          }
        }
      } else if (m[3] || m[4] || m[5]) {
        const name = m[3]
          ? cleanWiSchoolName(m[3], false)
          : cleanWiSchoolName(m[4] ?? m[5] ?? '', true);
        if (name !== null) {
          const key = `school:${name.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            found.push({ kind: 'school', name });
          }
        }
      }
    }
    return found;
  };

  const headerMatches = scanUnits(headerText);
  if (schoolOnly) {
    const schools = headerMatches.filter((u) => u.kind === 'school');
    if (schools.length === 1 && schools[0] !== undefined) return schools[0];
    if (schools.length > 1 && schools[0] !== undefined) return schools[0];
    const localSchools = scanUnits(localPrefix).filter((u) => u.kind === 'school');
    return localSchools[0] ?? null;
  }

  // If the header mentions a school district, never fall back to a municipality of the same name.
  if (headerMatches.some((u) => u.kind === 'school')) {
    return null;
  }
  if (headerMatches.length === 1 && headerMatches[0] !== undefined) {
    return headerMatches[0];
  }
  // Multiple distinct municipalities in the header with no explicit issuer clause -> ambiguous.
  if (headerMatches.length > 1) {
    return null;
  }
  const localMatches = scanUnits(localPrefix);
  if (localMatches.some((u) => u.kind === 'school')) return null;
  return localMatches.length === 1 ? (localMatches[0] ?? null) : null;
}

const WI_CLERK_CREDENTIAL_RE = /\b(?:CMC|WCMC|MMC|WCPC)\b/u;

const WI_NAME_FORBIDDEN_WORD_RE =
  /\b(?:Notice|Spring|Election|Primary|Incumbent|Incumbents|Present|Current|Office|Offices|Term|Terms|Filing|District|County|Village|Town|City|School|Board|Photo|Division|Motor|Vehicles|Wisconsin|Additional|Information|Acceptable|Campaign|Declaration|Registration|Nomination|Signature|Vacant|Vacancy|Open|Position|Caucus|Updated|Posted|Given|Done|Dated|Prepared|Pursuant|Statutes?|Noncandidacy|Candidacy|Reelection|Deadline|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Mayor|Alderperson|Alderman|Alderwoman|Trustee|President|Supervisor|Chairperson|Chairman|Chairwoman|Chair|Clerk|Treasurer|Constable|Assessor|Judge|Council|Member|Members|Year|Years|Expiring|Expires|Received|Acting|Officeholder|Elector|Paperwork|Candidate|Candidates|Staff|Department|Hall|Street|Avenue|Road|Parkway|Drive|Lane|Following|Listed|Below|Above|Three|Two|One|Four|Five|Six)\b/iu;

function cleanWisconsinIncumbentName(raw: string): string | null {
  if (WI_CLERK_CREDENTIAL_RE.test(raw)) return null;
  let candidate = raw
    .replace(/\*+$/gu, '')
    .replace(/\b(?:received|filed)\s+.*$/iu, '')
    .replace(/\s*[-–—]\s*(?:one|two|three|four|five|six|\d+)[-\s]*year(?:s)?(?:\s+term)?\s*$/iu, '')
    .replace(/\s*\(\s*(?:incumbent|\d+[-\s]*year\s+term)\s*\)\s*$/iu, '')
    .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/gu, '')
    .replace(/^(?:Dr\.?|Mr\.?|Mrs\.?|Ms\.?|Hon\.?)\s+/iu, '')
    .replace(/^[–—:,\-\s•]+|[–—:,\-\s*†‡]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  if (candidate === '' || candidate.length < 4 || candidate.length > 75) return null;
  if (/\d/.test(candidate)) return null;
  if (looksPersonal(candidate) || hasOrganisationWord(candidate)) return null;
  if (EXCLUDED_NON_ELECTED_ROLE_RE.test(candidate)) return null;

  // Allow parenthesized nickname like `Michael (Moose) J.H. Hase`
  const withoutNickname = candidate
    .replace(/\s*\([A-Z][A-Za-z'.-]{1,20}\)\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

  if (WI_NAME_FORBIDDEN_WORD_RE.test(withoutNickname)) return null;

  // Strip trailing period on full surnames while keeping Jr./Sr. or single-letter initials
  const tokens = withoutNickname.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2 || tokens.length > 6) return null;
  const substantialTokens = tokens.filter((t) => t.replace(/\./gu, '').length >= 2);
  if (substantialTokens.length < 2) return null;
  if (
    !tokens.every((t) =>
      /^(?:[A-Z][A-Za-z'’-]*\.?|[A-Z]\.(?:[A-Z]\.)?|(?:de|del|della|der|di|du|da|la|le|van|von|st\.?|ter|ten)|(?:O|D|L)['’][A-Z][A-Za-z'’-]*|(?:Mc|Mac)[A-Z][A-Za-z'’-]*|Jr\.?|Sr\.?|II|III|IV)$/u.test(
        t,
      ),
    )
  ) {
    return null;
  }

  candidate = candidate.replace(/(?<!\b(?:Jr|Sr|[A-Z]))\.+$/u, '').trim();
  if (looksPersonal(candidate)) return null;
  return candidate;
}

type ParsedWiOffice = {
  readonly office: string;
  readonly seatLabel: string | null;
  readonly isStaffClerk: boolean;
  readonly isJudge: boolean;
};

const ROMAN_TO_DIGIT: Readonly<Record<string, string>> = Object.freeze({
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
});

function normalizeSeatLabel(raw: string): string | null {
  const cleaned = raw
    .replace(/^[,;:\-–—\s]+|[,;:\-–—\s]+$/gu, '')
    .replace(/\s*;\s*/gu, ', ')
    .replace(/\bAld\.?\s*Dist\.?\s*(?:No\.?\s*)?(\d+)/giu, 'District $1')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return null;
  const romanOnly = /^(I|II|III|IV|V)$/u.exec(cleaned);
  if (romanOnly?.[1] !== undefined) {
    const digit = ROMAN_TO_DIGIT[romanOnly[1].toLowerCase()];
    return digit !== undefined ? `Seat ${digit}` : cleaned;
  }
  const numOnly = /^#?(\d{1,2})$/u.exec(cleaned);
  if (numOnly?.[1] !== undefined) {
    return `Seat ${numOnly[1]}`;
  }
  const seatNum = /^seat\s*#?\s*(\d{1,2}|I|II|III|IV|V)$/iu.exec(cleaned);
  if (seatNum?.[1] !== undefined) {
    const rawVal = seatNum[1];
    const mapped = ROMAN_TO_DIGIT[rawVal.toLowerCase()] ?? rawVal;
    return `Seat ${mapped}`;
  }
  return cleaned;
}

function parseWisconsinOfficeAndSeat(
  rawOffice: string,
  unitKind: WisconsinTypeAUnit['kind'] | null,
): ParsedWiOffice | null {
  const text = rawOffice
    .replace(/^Office\s+Incumbent\s*[-–—:]\s*/iu, '')
    .replace(/^(?:the\s+office\s+of|office\s+of|an?|one|two|three|four|five)\s+/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (text === '') return null;

  // Reject administrative/appointed staff roles explicitly
  if (
    /\b(?:deputy\s+clerk|acting\s+for|executive\s+assistant|superintendent|administrator|attorney|district\s+clerk|board\s+clerk|school\s+district\s+clerk|city\s+clerk|village\s+clerk)\b/iu.test(
      text,
    )
  ) {
    return { office: text, seatLabel: null, isStaffClerk: true, isJudge: false };
  }

  // Extract explicit seat / district / ward / area / position / zone qualifier
  let seatLabel: string | null = null;
  const seatMatchers: readonly RegExp[] = [
    /\b((?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth|\d+(?:st|nd|rd|th))\s+Aldermanic\s+District(?:[,;\s]+Wards?\s+[A-Za-z0-9,\s&and]+)?)/iu,
    /\b(Ald\.?\s*Dist\.?\s*(?:No\.?\s*)?\d+(?:[,;\s]+Wards?\s+[A-Za-z0-9,\s&and]+)?)/iu,
    /\b((?:\d+(?:st|nd|rd|th)\s+(?:Aldermanic\s+)?District|(?:Aldermanic\s+)?District\s*(?:No\.?\s*)?#?\d+)(?:[,;\s]+Wards?\s+[A-Za-z0-9,\s&and]+)?)/iu,
    /\b(Wards?\s+[0-9,\s&and]+|\d+(?:st|nd|rd|th)\s+Ward)\b/iu,
    /\b(Seat\s*#?\s*(?:\d+|I|II|III|IV|V))\b/iu,
    /\b(Area\s*[A-Z0-9]+|Zone\s*[A-Z0-9]+|Position\s*#?\d+|At[-\s]Large|Citywide)\b/iu,
    /(?:Supervisor|Trustee|Member|Alder(?:person|man|woman)?)\s*(?:,\s*)?(?:#(\d{1,2})|\b(\d{1,2})\b|\b(I|II|III|IV|V)\b)/iu,
  ];
  for (const re of seatMatchers) {
    const m = re.exec(text);
    if (m !== null) {
      const captured = m[1] ?? m[2] ?? m[3] ?? '';
      const norm = normalizeSeatLabel(captured);
      if (norm !== null) {
        seatLabel = norm;
        break;
      }
    }
  }

  const lower = text.toLowerCase();

  if (/\bmunicipal\s+judge\b/iu.test(lower)) {
    return { office: 'Municipal Judge', seatLabel, isStaffClerk: false, isJudge: true };
  }
  if (
    /\b(?:school\s+board|board\s+of\s+education)\b/iu.test(lower) ||
    (unitKind === 'school' && /\bboard\s+member|member\b/iu.test(lower))
  ) {
    return { office: 'School Board Member', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bmayor\b/iu.test(lower)) {
    return { office: 'Mayor', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\balder(?:person|man|woman|men)?s?\b|\bcommon\s+council(?:\s+members?)?\b/iu.test(lower)) {
    return { office: 'Alderperson', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\b(?:city\s+)?council\s*(?:member|person|man|woman)s?\b/iu.test(lower)) {
    return { office: 'Council Member', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (
    /\bvillage\s+president\b/iu.test(lower) ||
    (unitKind === 'village' && /\bpresident\b/iu.test(lower))
  ) {
    return { office: 'Village President', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (
    /\bvillage\s+trustees?\b/iu.test(lower) ||
    (unitKind === 'village' && /\btrustees?\b/iu.test(lower))
  ) {
    return { office: 'Village Trustee', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bchair(?:person|man|woman)?\b/iu.test(lower)) {
    return {
      office:
        unitKind === 'town' || /\btown\b/iu.test(lower)
          ? 'Town Board Chairperson'
          : 'Board Chairperson',
      seatLabel,
      isStaffClerk: false,
      isJudge: false,
    };
  }
  if (/\bsupervisors?\b/iu.test(lower)) {
    return {
      office:
        unitKind === 'town' || /\btown\b/iu.test(lower) ? 'Town Board Supervisor' : 'Supervisor',
      seatLabel,
      isStaffClerk: false,
      isJudge: false,
    };
  }
  if (/\bclerk\s*[-/]\s*treasurer\b/iu.test(lower)) {
    if (unitKind === 'village' || unitKind === 'city' || unitKind === 'school') {
      return { office: text, seatLabel: null, isStaffClerk: true, isJudge: false };
    }
    return { office: 'Town Clerk-Treasurer', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bclerk\b/iu.test(lower)) {
    if (unitKind === 'village' || unitKind === 'city' || unitKind === 'school') {
      return { office: text, seatLabel: null, isStaffClerk: true, isJudge: false };
    }
    return { office: 'Town Clerk', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\btreasurer\b/iu.test(lower)) {
    if (unitKind === 'village' || unitKind === 'city' || unitKind === 'school') {
      return { office: text, seatLabel: null, isStaffClerk: true, isJudge: false };
    }
    return { office: 'Town Treasurer', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bconstable\b/iu.test(lower)) {
    return { office: 'Town Constable', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bassessor\b/iu.test(lower)) {
    return { office: 'Town Assessor', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\btrustees?\b/iu.test(lower)) {
    return { office: 'Village Trustee', seatLabel, isStaffClerk: false, isJudge: false };
  }
  if (/\bboard\s+members?\b/iu.test(lower)) {
    return { office: 'School Board Member', seatLabel, isStaffClerk: false, isJudge: false };
  }
  return null;
}

const WI_ROW_OFFICE_PREFIX_RE =
  /^(?:Office\s+Incumbent\s*[-–—:]\s*)?((?:(?:Town(?:\s+Board)?|Village|City|School(?:\s+Board)?|Municipal|Common\s+Council|Board\s+of\s+Education|Board)\s+)*(?:Chair(?:person|man|woman)?|Supervisors?|Trustees?|President|Mayor|Alder(?:person|man|woman)?s?|Council\s*(?:Members?|Persons?)|Clerk\s*[-/]\s*Treasurer|Clerk|Treasurer|Constable|Assessor|Municipal\s+Judge|Members?)(?:\s*,?\s*(?:(?:Ald\.?\s*Dist\.?\s*(?:No\.?\s*)?\d+|\d+(?:st|nd|rd|th)\s+(?:Aldermanic\s+)?District|(?:Aldermanic\s+)?District\s*(?:No\.?\s*)?#?\d+|Wards?\s+[0-9,\s&and]+|Seat\s*#?\s*(?:\d+|I|II|III|IV|V)|Area\s*[A-Z0-9]+|Zone\s*[A-Z0-9]+|Position\s*#?\d+|At[-\s]Large|Citywide|#\d+|\b\d{1,2}\b|\b(?:I|II|III|IV|V)\b)))*)/iu;

function trimWisconsinNoticeTail(body: string): string {
  const m = WI_END_RE.exec(body);
  return m !== null ? body.slice(0, m.index) : body;
}

function parseTypeASeatsFromSection(
  sectionText: string,
  unitKind: WisconsinTypeAUnit['kind'] | null,
  isSchoolNotice: boolean,
  defaultTermEnd: IsoDate | null,
  judgeTermEnd: IsoDate | null,
  defaultTermYears: number | null,
  judgeTermYears: number | null = null,
): readonly WisconsinTypeASeat[] {
  const seats: WisconsinTypeASeat[] = [];
  const seen = new Set<string>();

  const pushSeat = (
    parsedOffice: ParsedWiOffice,
    incumbent: string | null,
    vacant: boolean,
    overrideSeatLabel: string | null,
    rowTermYears: number | null,
    rowTermEnd: IsoDate | null,
  ): void => {
    if (parsedOffice.isStaffClerk) return;
    const seatLabel = overrideSeatLabel ?? parsedOffice.seatLabel;
    const termEndDate = rowTermEnd ?? (parsedOffice.isJudge ? judgeTermEnd : defaultTermEnd);
    const termYears =
      rowTermYears ??
      (parsedOffice.isJudge ? (judgeTermYears ?? defaultTermYears) : defaultTermYears);
    const key = `${parsedOffice.office.toLowerCase()}|${(seatLabel ?? '').toLowerCase()}|${(incumbent ?? 'VACANT').toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    seats.push({
      office: parsedOffice.office,
      seatLabel,
      incumbent,
      vacant,
      termEndDate,
      termYears,
      filedNoncandidacy: false,
    });
  };

  // Pass 1: Kaukauna-style prose "An Alderperson, for the term of two years, to succeed Name, Ald. Dist. No. 1, ..., whose term will expire on April 20, 2027."
  const toSucceedRe =
    /\b(?:An?\s+)?((?:Town(?:\s+Board)?\s+|Village\s+|City\s+|School\s+Board\s+|Municipal\s+)?(?:Mayor|Alder(?:person|man|woman)?|Council\s*Member|Village\s+President|Village\s+Trustee|Trustee|Chairperson|Chair|Supervisor|Board\s+Member|Municipal\s+Judge|Clerk(?:\s*[-/]\s*Treasurer)?|Treasurer|Constable))\b[^\n]{0,70}?\bto\s+(?:(fill\s+the\s+vacant\s+(?:position|seat)(?:\s+for)?)|(succeed))\s+([^\n]{3,220})/giu;
  for (const m of sectionText.matchAll(toSucceedRe)) {
    const officeRaw = (m[1] ?? '').trim();
    const isVacantClause = m[2] !== undefined;
    const tail = (m[4] ?? '').trim();
    if (/^the\s+(?:present|current)\s+incumbents?\b/iu.test(tail)) continue;
    const rowTermEnd = parseUsDateToIso(tail) ?? null;
    const rowYears = parseTermYears(m[0]);
    const seatSource = tail.replace(/,?\s*whose\s+term.*$/iu, '').trim();
    const parsedOffice = parseWisconsinOfficeAndSeat(`${officeRaw} ${seatSource}`, unitKind);
    if (parsedOffice === null || parsedOffice.isStaffClerk) continue;
    if (isVacantClause) {
      pushSeat(parsedOffice, null, true, parsedOffice.seatLabel, rowYears, rowTermEnd);
    } else {
      const beforeComma = seatSource.split(/,/u)[0]?.trim() ?? '';
      if (/^vacant\b/iu.test(beforeComma)) {
        pushSeat(parsedOffice, null, true, parsedOffice.seatLabel, rowYears, rowTermEnd);
      } else {
        const cleanName = cleanWisconsinIncumbentName(beforeComma);
        if (cleanName !== null) {
          pushSeat(parsedOffice, cleanName, false, parsedOffice.seatLabel, rowYears, rowTermEnd);
        }
      }
    }
  }
  if (seats.length > 0) return seats;

  // Pass 2: Cottage Grove-style inline prose "The incumbents are Village President X, Village Trustee Dr. Y, and Village Trustee Z."
  const inlineIncumbentsRe = /\bthe\s+incumbents?\s+(?:are|is)\s+([^\n]{10,450})/iu.exec(
    sectionText,
  );
  if (inlineIncumbentsRe !== null) {
    const rawClause = (inlineIncumbentsRe[1] ?? '')
      .replace(/(?<!\b(?:Dr|Mr|Mrs|Ms|Hon|St|Jr|Sr|[A-Z]))\.\s+.*$/u, '')
      .replace(/\.+$/u, '');
    const clause = rawClause.replace(/,\s+and\s+|\s+and\s+/giu, ', ');
    for (const piece of clause.split(/,\s*/u)) {
      const trimmed = piece.trim();
      const om = WI_ROW_OFFICE_PREFIX_RE.exec(trimmed);
      if (om !== null) {
        const parsedOffice = parseWisconsinOfficeAndSeat(om[1] ?? '', unitKind);
        const rest = trimmed
          .slice(om[0].length)
          .replace(/^[\s–—:-]+/u, '')
          .trim();
        if (parsedOffice !== null && !parsedOffice.isStaffClerk) {
          if (/^vacant\b/iu.test(rest)) {
            pushSeat(parsedOffice, null, true, null, null, null);
          } else {
            const cleanName = cleanWisconsinIncumbentName(rest);
            if (cleanName !== null) {
              pushSeat(parsedOffice, cleanName, false, null, null, null);
            }
          }
        }
      }
    }
    if (seats.length > 0) return seats;
  }

  // Pass 3: Oshkosh-style section-heading + name lines
  // e.g. "THREE COUNCIL MEMBERS, ... to succeed the present incumbents listed ...:\nBrad Spanbauer\nKarl Buelow"
  const lines = sectionText
    .split('\n')
    .map((l) => l.replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  // Check if this is a Slinger-style school table ("Incumbent Office / Term Office / Term Expiration Date")
  const hasSlingerHeader =
    isSchoolNotice &&
    lines.some((l) => /^Incumbent\s+Office$/iu.test(l)) &&
    lines.some((l) => /^Term\s+(?:Office|Expiration)/iu.test(l));
  if (hasSlingerHeader) {
    for (const line of lines) {
      if (/^(?:Incumbent|Term|Office|Three|Two|Four|April|May|The\s+term)/iu.test(line)) continue;
      const cleanName = cleanWisconsinIncumbentName(line);
      if (cleanName !== null) {
        pushSeat(
          { office: 'School Board Member', seatLabel: null, isStaffClerk: false, isJudge: false },
          cleanName,
          false,
          null,
          parseTermYears(sectionText),
          defaultTermEnd,
        );
      }
    }
    if (seats.length > 0) return seats;
  }

  // Check if Glendale-style split multi-column PDF ("OFFICE DISTRICT INCUMBENT\nMayor\nAlderperson\nCitywide\n1\nBryan Kennedy\nTomika Vukovic")
  const headerIdx = lines.findIndex((l) => /^OFFICE\s+DISTRICT\s+INCUMBENT$/iu.test(l));
  if (headerIdx !== -1) {
    const afterHeader = lines.slice(headerIdx + 1);
    const pendingOffices: string[] = [];
    const pendingDistricts: string[] = [];
    const pendingNames: string[] = [];
    for (const line of afterHeader) {
      // Single-line "Alderperson 3 John Gelhard"
      const oneLine =
        /^(Mayor|Alder(?:person|man|woman)?|Council\s*Member|Village\s+President|Village\s+Trustee|Trustee)\s+(Citywide|\d{1,2}(?:st|nd|rd|th)?|District\s*\d+|Ward\s*\d+)\s+(.+)$/iu.exec(
          line,
        );
      if (oneLine !== null) {
        const parsedOffice = parseWisconsinOfficeAndSeat(oneLine[1] ?? '', unitKind);
        const distRaw = oneLine[2] ?? '';
        const seatLbl = /^citywide$/iu.test(distRaw)
          ? 'Citywide'
          : /^\d+$/u.test(distRaw)
            ? `District ${distRaw}`
            : normalizeSeatLabel(distRaw);
        const cleanName = cleanWisconsinIncumbentName(oneLine[3] ?? '');
        if (parsedOffice !== null && !parsedOffice.isStaffClerk && cleanName !== null) {
          pushSeat(parsedOffice, cleanName, false, seatLbl, null, null);
        }
        continue;
      }
      if (
        /^(?:Mayor|Alder(?:person|man|woman)?|Council\s*Member|Village\s+President|Village\s+Trustee|Trustee)$/iu.test(
          line,
        )
      ) {
        pendingOffices.push(line);
        continue;
      }
      if (/^(?:Citywide|\d{1,2}|District\s*\d+|Ward\s*\d+)$/iu.test(line)) {
        pendingDistricts.push(line);
        continue;
      }
      const cleanName = cleanWisconsinIncumbentName(line);
      if (cleanName !== null) {
        pendingNames.push(cleanName);
      }
    }
    const pairCount = Math.min(pendingOffices.length, pendingNames.length);
    for (let i = 0; i < pairCount; i += 1) {
      const parsedOffice = parseWisconsinOfficeAndSeat(pendingOffices[i] ?? '', unitKind);
      const distRaw = pendingDistricts[i] ?? '';
      const seatLbl =
        distRaw === ''
          ? null
          : /^citywide$/iu.test(distRaw)
            ? 'Citywide'
            : /^\d+$/u.test(distRaw)
              ? `District ${distRaw}`
              : normalizeSeatLabel(distRaw);
      if (parsedOffice !== null && !parsedOffice.isStaffClerk) {
        pushSeat(parsedOffice, pendingNames[i] ?? null, false, seatLbl, null, null);
      }
    }
    if (seats.length > 0) return seats;
  }

  // Pass 4: Standard line-by-line & paired-line table/block parser
  let pendingOffice: ParsedWiOffice | null = null;
  let pendingBlockOffice: ParsedWiOffice | null = null;
  let pendingBlockYears: number | null = null;
  let pendingBlockTermEnd: IsoDate | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (
      /^(?:Office\s+Incumbents?(?:\s+Term)?|Office\s*[-–—]\s*Incumbent\s*[-–—]\s*Term|OFFICE|INCUMBENTS?|Date\s+Papers\s+Filed|Incumbents?\s+in\s+Alphabetical\s+Order|\*)$/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Prose section heading introducing a multi-line list of names (Oshkosh style, including wrapped lines)
    if (/\bto\s+succeed\s+the\s+(?:present|current)\s+incumbents?\b/iu.test(line)) {
      const combined = `${line} ${lines[i + 1] ?? ''}`;
      const parsedHead = parseWisconsinOfficeAndSeat(line, unitKind);
      if (parsedHead !== null && !parsedHead.isStaffClerk) {
        pendingBlockOffice = parsedHead;
        pendingBlockYears = parseTermYears(combined);
        pendingBlockTermEnd = parseUsDateToIso(combined);
        pendingOffice = null;
      }
      continue;
    }
    if (/^listed[,\s]+whose\s+term\b/iu.test(line)) {
      const parsedDate = parseUsDateToIso(line);
      if (parsedDate !== null) pendingBlockTermEnd = parsedDate;
      continue;
    }

    // Check if the line starts with an office label + delimiter/space + incumbent name (single-line row)
    // First try explicit dash or colon delimiter (`Mayor – Daniel Bukieiwicz – Three Year`, `Board Member: Katie Grady`)
    const delimMatch = /^([^:–—-]{3,70}?)\s*(?::|\s+[–—-]\s+|\s+[–—-]|[–—-]\s+)\s*(.+)$/u.exec(
      line.replace(/^Office\s+Incumbent\s*[-–—:]\s*/iu, ''),
    );
    if (delimMatch !== null) {
      const left = (delimMatch[1] ?? '').trim();
      const right = (delimMatch[2] ?? '').trim();
      const parsedLeft = parseWisconsinOfficeAndSeat(left, unitKind);
      if (parsedLeft !== null) {
        if (!parsedLeft.isStaffClerk) {
          const rowYears = parseTermYears(right);
          const nameSegment =
            right.split(/\s+[–—-]\s+(?:one|two|three|four|five|six|\d+)[-\s]*year/iu)[0]?.trim() ??
            right;
          if (/^(?:vacant|open|none)\b/iu.test(nameSegment)) {
            pushSeat(parsedLeft, null, true, null, rowYears, null);
          } else {
            const cleanName = cleanWisconsinIncumbentName(nameSegment);
            if (cleanName !== null) {
              pushSeat(parsedLeft, cleanName, false, null, rowYears, null);
              pendingOffice = null;
              continue;
            }
          }
        } else {
          pendingOffice = null;
          continue;
        }
      }
    }

    // Next try un-delimited `Office [Seat] Incumbent` on one line
    const prefixMatch = WI_ROW_OFFICE_PREFIX_RE.exec(line);
    if (prefixMatch !== null) {
      const officeChunk = (prefixMatch[1] ?? '').trim();
      const rest = line
        .slice(prefixMatch[0].length)
        .replace(/^[\s–—:,-]+/u, '')
        .trim();
      const parsedPrefix = parseWisconsinOfficeAndSeat(officeChunk, unitKind);
      if (parsedPrefix !== null) {
        if (rest === '') {
          // Pure office line — incumbent name is on the next line (Monona / Evansville HTML tables!)
          pendingOffice = parsedPrefix;
          pendingBlockOffice = null;
          continue;
        }
        if (!parsedPrefix.isStaffClerk) {
          const rowYears = parseTermYears(rest);
          if (/^(?:vacant|open)\b/iu.test(rest)) {
            pushSeat(parsedPrefix, null, true, null, rowYears, null);
            pendingOffice = null;
            continue;
          }
          const cleanName = cleanWisconsinIncumbentName(rest);
          if (cleanName !== null) {
            pushSeat(parsedPrefix, cleanName, false, null, rowYears, null);
            pendingOffice = null;
            continue;
          }
        } else {
          pendingOffice = null;
          continue;
        }
      }
    }

    // Standalone name line following a pure office line (Monona / Evansville) or Oshkosh block heading
    if (pendingOffice !== null) {
      if (!pendingOffice.isStaffClerk) {
        if (/^(?:vacant|open)\b/iu.test(line)) {
          pushSeat(pendingOffice, null, true, null, null, null);
          pendingOffice = null;
          continue;
        }
        const cleanName = cleanWisconsinIncumbentName(line);
        if (cleanName !== null) {
          pushSeat(pendingOffice, cleanName, false, null, null, null);
          pendingOffice = null;
          continue;
        }
      } else {
        pendingOffice = null;
        continue;
      }
    }

    if (pendingBlockOffice !== null) {
      if (
        /^(?:MAYOR|COUNCIL\s+MEMBERS?|ALDERPERSONS?|VILLAGE\s+PRESIDENT|TRUSTEES?)$/iu.test(line)
      ) {
        pendingBlockOffice = null;
        continue;
      }
      const cleanName = cleanWisconsinIncumbentName(line);
      if (cleanName !== null) {
        pushSeat(
          pendingBlockOffice,
          cleanName,
          false,
          null,
          pendingBlockYears,
          pendingBlockTermEnd,
        );
        continue;
      }
    }
  }

  // Pass 5: Fallback for unglued single-line newspaper feed blocks
  // (e.g. "OfficeIncumbentVillage PresidentPhil Van KampenVillage TrusteeAmanda Peterson")
  if (seats.length === 0) {
    const flat = unglueNoticeText(sectionText.replace(/\s+/gu, ' '));
    const officeMatches = [...flat.matchAll(WI_OFFICE_RE)];
    for (let i = 0; i < officeMatches.length; i += 1) {
      const cur = officeMatches[i];
      if (cur === undefined) continue;
      const start = cur.index + cur[0].length;
      const end = officeMatches[i + 1]?.index ?? flat.length;
      const between = flat.slice(start, end).trim();
      const parsedOffice = parseWisconsinOfficeAndSeat(cur[0], unitKind);
      if (parsedOffice === null || parsedOffice.isStaffClerk) continue;
      if (/^(?:vacant|open)\b/iu.test(between)) {
        pushSeat(parsedOffice, null, true, null, null, null);
        continue;
      }
      const names = extractWisconsinNamesFromBody(between);
      const firstName = names[0];
      if (firstName !== undefined) {
        const clean = cleanWisconsinIncumbentName(firstName);
        if (clean !== null) {
          pushSeat(parsedOffice, clean, false, null, null, null);
        }
      }
    }
  }

  return seats;
}

function extractWisconsinNamesFromBody(body: string): readonly string[] {
  const unglued = unglueNoticeText(body);
  // Strip municipal/geographic representation clauses on the same line (using horizontal spaces
  // only so a candidate printed on the next line is never eaten), and turn line breaks into `|`.
  const withoutPlaces = unglued
    .replace(
      /\b(?:City|Village|Town|Towns|County)[ \t]+of[ \t]+(?:St\.[ \t]+)?[A-Z][A-Za-z'.-]+(?:[ \t]+(?:du|de|la|[A-Z][A-Za-z'.-]+)){0,2}/giu,
      ' | ',
    )
    .replace(/\b[A-Z][A-Za-z'.-]+[ \t]+County\b/giu, ' | ')
    .replace(/\r?\n+/gu, ' | ')
    .replace(/\b(?:Incumbents?|Office)\b/giu, ' | ')
    .replace(WI_OFFICE_RE, ' | ');

  const out: string[] = [];
  let run: string[] = [];
  const pushCandidate = (tokens: readonly string[]): void => {
    if (
      tokens.length >= 2 &&
      tokens.length <= 5 &&
      tokens.filter((tok) => tok.replace(/\.$/u, '').length > 1).length >= 2
    ) {
      const candidate = tokens.join(' ');
      if (
        !looksPersonal(candidate) &&
        !hasOrganisationWord(candidate) &&
        !out.includes(candidate)
      ) {
        out.push(candidate);
      }
    }
  };
  const flush = (): void => {
    const clean = run
      .map((tok, idx, arr) =>
        idx === arr.length - 1 && !/^(?:[A-Z]|Jr|Sr)\.$/u.test(tok)
          ? tok.replace(/\.+$/u, '')
          : tok,
      )
      .filter(Boolean);
    // When two two-word names were printed side-by-side on one line (e.g. "Melanie Benson Nancy Dieck"),
    // split evenly into pairs rather than merging them into one 4-word non-name.
    const nonInitials = clean.filter(
      (t) => !/^(?:[A-Z]\.|Jr\.?|Sr\.?|Van|De|La|Mac|Mc|St\.)$/iu.test(t),
    );
    if (clean.length >= 4 && clean.length % 2 === 0 && nonInitials.length === clean.length) {
      for (let i = 0; i < clean.length; i += 2) {
        pushCandidate(clean.slice(i, i + 2));
      }
    } else {
      pushCandidate(clean);
    }
    run = [];
  };

  for (const m of withoutPlaces.matchAll(WI_TOK_RE)) {
    const tok = m[0];
    const cleanLower = tok.toLowerCase().replace(/\.$/u, '');
    if (tok === '|' || WI_STOP_WORDS.has(cleanLower) || !/^[A-Z]/.test(tok)) {
      flush();
    } else {
      run.push(tok);
    }
  }
  flush();
  return out;
}

const CAUCUS_HELD_ON_RE =
  /\bcaucus\b[^.]{0,120}\bwill\s+be\s+held\s+on\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})\b/iu;

const WI_NONCAND_SIGNAL_RE =
  /\b(?:non[-\s]?candidac(?:y|ies)|EL[-\s]?163|will\s+not\s+be\s+seeking\s+re[-\s]?election|does\s+not\s+(?:plan|intend)\s+to\s+(?:seek\s+re[-\s]?election|run\s+for|be\s+a\s+candidate)|do\s+not\s+(?:presently\s+)?intend\s+to\s+(?:be\s+a\s+candidate|run\s+for))\b/iu;

const WI_PURE_NONCAND_HEADER_RE =
  /\b(?:(?:public\s+|official\s+)?notice\s+of\s+(?:incumbents?\s+who\s+have\s+filed\s+a\s+notification\s+of\s+|incumbent\s+)?non[-\s]?candidacy|notification\s+of\s+non[-\s]?candidacy|declaration\s+of\s+non[-\s]?candidacy|filing\s+of\s+non[-\s]?candidacy\s+form|files\s+a\s+notification\s+of\s+non[-\s]?candidacy|positions\s+open\s+for\s+2027\s+spring\s+election)\b/iu;

/**
 * Extracts Wisconsin Notification of Noncandidacy (`EL-163`, Wis. Stat. § 8.10(2)(am) and
 * § 120.06(6)(b)3) filings from an official municipal or school notice.
 *
 * Distinguishes actual filed noncandidacy notices (naming an incumbent who will not seek
 * re-election in April 2027) from boilerplate reminders of the December 28 deadline, strips all
 * personal contact details, rejects clerk signature lines, and records `incumbentSeatedUntil`
 * (`2027-04-20` / `2027-04-26`) so the current seat is never falsely emptied before April 2027.
 */
export function extractWisconsinNoncandidacyNotices(
  rawText: string,
  options: ExtractWisconsinNoticeOptions = {},
): readonly WisconsinNoncandidacyNotice[] {
  const plainLines = htmlToNoticeLines(rawText);
  const scrubbed = stripNoticePii(plainLines);
  const text = scrubbed.cleaned;
  if (!WI_NONCAND_SIGNAL_RE.test(text)) {
    return [];
  }
  if (isWisconsinFallNotice(text)) {
    return [];
  }

  const schoolFlag = isWisconsinSchoolNoticeText(text) || options.fallbackUnit?.kind === 'school';
  const unit = parseWisconsinUnit(text.slice(0, 1200), schoolFlag) ?? options.fallbackUnit ?? null;
  const unitKind = unit?.kind ?? (schoolFlag ? 'school' : null);
  const dates = extractWisconsinDates(plainLines, schoolFlag);

  const citationMatch =
    /\b(?:Wis\.?\s*Stat\.?\s*§+\s*|section\s+)((?:8\.10|120\.06)(?:\([^)]+\)|[0-9a-zA-Z.])*)/iu.exec(
      text,
    );
  const statutoryCitation = citationMatch?.[1]
    ? `Wis. Stat. § ${citationMatch[1].replace(/\.+$/u, '').trim()}`
    : null;

  const filingDeadlineMatch =
    /(?:no\s+later\s+than|by|deadline[^.\n]{0,40})\s*(?:5(?::00)?\s*p\.?m\.?\s+on\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(Jan(?:uary)?\.?\s+\d{1,2},?\s+20\d{2})/iu.exec(
      text,
    );
  const filingDeadlineDate =
    filingDeadlineMatch !== null
      ? parseUsDateToIso(filingDeadlineMatch[1] ?? '')
      : dates.electionDate === WI_SPRING_2027_ELECTION_DATE
        ? WI_SPRING_2027_FILING_DEADLINE
        : null;
  const extendedDeadlineDate =
    filingDeadlineDate === WI_SPRING_2027_FILING_DEADLINE
      ? WI_SPRING_2027_EXTENDED_FILING_DEADLINE
      : null;

  // Trim signature / contact / boilerplate tail so clerk names at the bottom are never parsed
  const tailMatch = WI_NONCAND_TAIL_RE.exec(text);
  const body = tailMatch !== null ? text.slice(0, tailMatch.index) : text;

  const filings: WisconsinNoncandidacyFiling[] = [];
  const seen = new Set<string>();
  const addFiling = (
    rawName: string,
    rawOffice: string,
    seatOverride: string | null,
    filedDate: IsoDate | null,
    explicitTermEnd: IsoDate | null = null,
  ): void => {
    const cleanName = cleanWisconsinIncumbentName(rawName);
    if (cleanName === null) return;
    const parsedOffice =
      parseWisconsinOfficeAndSeat(rawOffice, unitKind) ??
      (schoolFlag
        ? { office: 'School Board Member', seatLabel: null, isStaffClerk: false, isJudge: false }
        : null);
    if (parsedOffice === null || parsedOffice.isStaffClerk) return;
    const seatLabel = seatOverride ?? parsedOffice.seatLabel;
    const incumbentSeatedUntil =
      explicitTermEnd ?? (parsedOffice.isJudge ? dates.judgeTermEndDate : dates.termEndDate);
    const key = `${cleanName.toLowerCase()}|${parsedOffice.office.toLowerCase()}|${(seatLabel ?? '').toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    filings.push({
      incumbent: cleanName,
      office: parsedOffice.office,
      seatLabel,
      filedDate,
      electionDate: dates.electionDate,
      incumbentSeatedUntil,
      seekingReelection: false,
      raceStatus: 'open_next_election',
    });
  };

  // Pattern A: Key-Value blocks ("Office: Supervisor #2\nIncumbent: Chad Hoffman\nTerm Expiring: ...\nNoncandidacy filed: ...")
  const kvBlockRe =
    /Office\s*:\s*([^\n]+)\nIncumbent\s*:\s*([^\n]+)(?:\nTerm\s+Expiring\s*:\s*([^\n]+))?(?:\n(?:Non[-\s]?candidacy\s+filed|Date\s+(?:Notification\s+)?Filed)\s*:\s*([^\n]+))?/giu;
  for (const m of body.matchAll(kvBlockRe)) {
    const officeVal = (m[1] ?? '').trim();
    const nameVal = (m[2] ?? '').trim();
    const termExpVal = m[3] ? parseUsDateToIso(m[3]) : null;
    const filedVal = m[4] ? parseUsDateToIso(m[4]) : null;
    addFiling(nameVal, officeVal, null, filedVal, termExpVal);
  }

  // Pattern B: Hayward-style table ("Name of Incumbent | Description of Office/Seat Held | Date Notification Filed")
  const haywardHeader =
    /Name\s+of\s+Incumbent[\s\S]{0,120}?(?:Description\s+of\s+Office|Office\/Seat)[\s\S]{0,80}?Date\s+Notification[\s\n]+Filed\s*\n([\s\S]{10,600})/iu.exec(
      body,
    );
  if (haywardHeader !== null) {
    const blockLines = (haywardHeader[1] ?? '').split('\n');
    for (const line of blockLines) {
      if (/^The\s+above\s+list\b|^By\s+filing\b|^The\s+deadline\b/iu.test(line)) break;
      const rowMatch =
        /^([A-Z][A-Za-z'’.-]+(?:\s+[A-Z][A-Za-z'’.-]+){1,4}?)\s+((?:School\s+Board\s+Member|Board\s+Member|Village\s+(?:President|Trustee)|Town\s+(?:Board\s+)?(?:Chair(?:person|man|woman)?|Supervisor|Clerk|Treasurer)|Mayor|Alder(?:person|man|woman)?|Trustee|Supervisor|Chairperson|Chair)[^0-9\n]{0,60}?)(?:\s+(\d{1,2}\/\d{1,2}\/\d{2,4}|[A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}))?$/iu.exec(
          line,
        );
      if (rowMatch !== null) {
        addFiling(
          rowMatch[1] ?? '',
          rowMatch[2] ?? '',
          null,
          rowMatch[3] ? parseUsDateToIso(rowMatch[3]) : null,
        );
      }
    }
  }

  // Pattern C: Kinnickinnic-style "Office Incumbent" table inside a Notification of Noncandidacy
  if (WI_PURE_NONCAND_HEADER_RE.test(body)) {
    const tableMatch = /\bOffice\s+Incumbents?\s*\n([\s\S]{5,500})/iu.exec(body);
    if (tableMatch !== null) {
      const filedDateHint =
        /filed\s+a\s+Notification\s+of\s+Non[-\s]?candidacy[^.]{0,100}?\bon\s+([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4})/iu.exec(
          body,
        );
      const defaultFiled = filedDateHint ? parseUsDateToIso(filedDateHint[1] ?? '') : null;
      for (const line of (tableMatch[1] ?? '').split('\n')) {
        const pm = WI_ROW_OFFICE_PREFIX_RE.exec(line);
        if (pm !== null) {
          const rest = line
            .slice(pm[0].length)
            .replace(/^[\s–—:-]+/u, '')
            .trim();
          if (rest !== '') {
            addFiling(rest, pm[1] ?? '', null, defaultFiled);
          }
        }
      }
    }
  }

  // Pattern D: "Name – Office, received 12/4/2026" or "Name, Office" list after filing intro
  const listIntroRe =
    /(?:has|have)\s+(?:received\s+a\s+Notification\s+of\s+Non[-\s]?candidacy(?:\s*\(Form\s+EL-163\))?\s+from\s+the\s+following\s+incumbents?|filed\s+a\s+(?:Notice|Notification)\s+of\s+Non[-\s]?candidacy[^:\n]{0,120})\s*:\s*\n([\s\S]{5,600})/iu.exec(
      body,
    );
  if (listIntroRe !== null) {
    const introSentence = body.slice(Math.max(0, listIntroRe.index - 280), listIntroRe.index + 80);
    const introOfficeMatch =
      /\bfor\s+the\s+office\s+of\s+([^.\n]{3,120}?)(?:,\s*whose\s+term|\s+whose\s+term|\s+for\s+the|\s+at\s+the|$)/iu.exec(
        introSentence,
      );
    const introOffice = introOfficeMatch?.[1]?.trim() ?? null;

    for (const rawLine of (listIntroRe[1] ?? '').split('\n')) {
      const line = rawLine.trim();
      if (line === '') continue;
      if (
        /\bwill\s+not\s+be\s+seeking\b|^By\s+filing\b|^This\s+information\b|^A\s+qualified\b/iu.test(
          line,
        )
      ) {
        break;
      }
      // "Robin Billings – Village Trustee, received 12/4/2026" or "Jerry Marx, Town Chair"
      const nameOfficeDash =
        /^([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,4})\s*(?:[–—-]|,)\s*([^,\n]+?)(?:,\s*(?:received|filed)\s+([^\n]+))?$/iu.exec(
          line,
        );
      if (nameOfficeDash !== null) {
        const maybeName = nameOfficeDash[1] ?? '';
        const maybeOffice = nameOfficeDash[2] ?? '';
        const maybeDate = nameOfficeDash[3] ? parseUsDateToIso(nameOfficeDash[3]) : null;
        if (parseWisconsinOfficeAndSeat(maybeOffice, unitKind) !== null) {
          addFiling(maybeName, maybeOffice, null, maybeDate);
          continue;
        }
      }
      // Darlington style: intro sentence gave the office, line has just the incumbent name ("John A. Sonsalla")
      if (introOffice !== null) {
        addFiling(line, introOffice, null, null);
      }
    }
  }

  // Pattern E: Prose "received a Notification of Noncandidacy from <Office> <Name> on <Date>" (Blooming Grove)
  const receivedFromRe =
    /received\s+a\s+(?:Notification|Notice)\s+of\s+Non[-\s]?candidacy(?:\s*\(Form\s+EL-163\))?\s+from\s+((?:Town(?:\s+Board)?|Village|City|School\s+Board|Board)\s+(?:Chair(?:person|man|woman)?|Supervisor(?:\s*#?\d+)?|Trustee|President|Mayor|Alder(?:person|man|woman)?|Member))\s+([A-Z][A-Za-z'’.-]+(?:\s+(?!on\b|in\b|at\b|for\b|with\b|who\b|has\b)[A-Za-z'’.-]+){1,3}?)(?:\s+on\s+([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}))?(?=[.,;\n]|$|\s+(?:on|in|for|who)\b)/giu;
  for (const m of body.matchAll(receivedFromRe)) {
    addFiling(m[2] ?? '', m[1] ?? '', null, m[3] ? parseUsDateToIso(m[3]) : null);
  }

  // Pattern F: Prose "Incumbent <Office> <Name> has filed a Notice/Notification of Non-Candidacy" (Neenah)
  const incumbentFiledRe =
    /\bIncumbent\s+((?:(?:Town(?:\s+Board)?|Village|City|School\s+Board|Board)\s+)?(?:Chair(?:person|man|woman)?|Supervisor(?:\s*#?\d+)?|Trustee|President|Mayor|Alder(?:person|man|woman)?|Council\s*Member|Member))\s+([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})\s+has\s+filed\s+a\s+(?:Notice|Notification)\s+of\s+Non[-\s]?candidacy/giu;
  for (const m of body.matchAll(incumbentFiledRe)) {
    addFiling(m[2] ?? '', m[1] ?? '', null, null);
  }

  // Pattern G: Prose "incumbent Common Council members, Anthony DeBaker (Ward 1) and Jason Buske (Ward 5), will not be seeking re-election" (Mayville)
  const notSeekingListRe =
    /\bincumbent\s+((?:Common\s+Council|City\s+Council|Village\s+Board|Town\s+Board|School\s+Board)\s+members?|(?:Alder(?:person|man|woman)s?|Trustees?|Supervisors?|Board\s+Members?))\s*,\s*([^.\n]{5,220}?)\s*,?\s+will\s+not\s+be\s+seeking\s+re[-\s]?election/giu;
  for (const m of body.matchAll(notSeekingListRe)) {
    const officeStr = (m[1] ?? '').trim();
    const listStr = (m[2] ?? '').replace(/,\s+and\s+|\s+and\s+/giu, ', ');
    for (const item of listStr.split(/,\s*/u)) {
      const withParen = /^([^(]+?)\s*\(([^)]+)\)\s*$/u.exec(item.trim());
      if (withParen !== null) {
        addFiling(withParen[1] ?? '', officeStr, normalizeSeatLabel(withParen[2] ?? ''), null);
      } else {
        addFiling(item.trim(), officeStr, null, null);
      }
    }
  }

  // Pattern H: Footnote style "*Bill Hurtley has filed his Noncandidacy paperwork December 9, 2026." (Evansville)
  const footnoteRe =
    /\*?\s*([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})\s+has\s+filed\s+(?:his|her|their|a)\s+Non[-\s]?candidacy\s+(?:paperwork|form|notice|notification)(?:\s+(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}))?/giu;
  for (const m of text.matchAll(footnoteRe)) {
    const personName = (m[1] ?? '').trim();
    const filedDate = m[2] ? parseUsDateToIso(m[2]) : null;
    // Try to locate the office/seat line immediately preceding this name in the notice text
    const namePos = text.indexOf(personName);
    let inferredOffice = schoolFlag ? 'School Board Member' : 'Governing Body Member';
    let inferredSeat: string | null = null;
    if (namePos > 0) {
      const beforeName = text.slice(Math.max(0, namePos - 140), namePos).trim();
      const prevLine = beforeName.split('\n').at(-1)?.trim() ?? '';
      const parsedPrev = parseWisconsinOfficeAndSeat(prevLine, unitKind);
      if (parsedPrev !== null && !parsedPrev.isStaffClerk) {
        inferredOffice = parsedPrev.office;
        inferredSeat = parsedPrev.seatLabel;
      }
    }
    const cleanName = cleanWisconsinIncumbentName(personName);
    if (cleanName !== null) {
      const incumbentSeatedUntil = dates.termEndDate;
      const key = `${cleanName.toLowerCase()}|${inferredOffice.toLowerCase()}|${(inferredSeat ?? '').toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        filings.push({
          incumbent: cleanName,
          office: inferredOffice,
          seatLabel: inferredSeat,
          filedDate,
          electionDate: dates.electionDate,
          incumbentSeatedUntil,
          seekingReelection: false,
          raceStatus: 'open_next_election',
        });
      }
    }
  }

  // Pattern I: Chippewa Falls-style HTML tables (require actual <th> headers, M.D.YYYY dates, ignore candidate PDF links)
  if (/<table\b/iu.test(rawText)) {
    const $ = loadHtml(normalizeNoticeLigatures(rawText));
    $('script, style, noscript').remove();
    for (const table of $('table').toArray()) {
      const headerRows = $(table).find('tr').toArray();
      const firstTr = headerRows[0];
      if (firstTr === undefined) continue;
      const thCells = $(firstTr).find('th').toArray();
      // Require actual table headers (`<th>`) so headerless layout tables are never misparsed.
      if (thCells.length < 2) continue;
      const headers = thCells.map((th) => $(th).text().replace(/\s+/gu, ' ').trim().toLowerCase());
      const headingBefore = $(table)
        .prevAll('h1, h2, h3, h4, h5, p, strong, caption')
        .first()
        .text();
      const captionText = $(table).find('caption').text();
      const tableContext = `${captionText} ${headingBefore} ${headers.join(' ')}`;
      const isNoncandTable =
        /\b(?:non[-\s]?candidac|el-?163|not\s+seeking)\b/iu.test(tableContext) ||
        (headers.some((h) => /\bincumbent\b/iu.test(h)) && !/\bcandidate\b/iu.test(tableContext));
      if (!isNoncandTable) continue;

      const nameCol = headers.findIndex((h) => /\b(?:incumbent|name)\b/iu.test(h));
      const seatCol = headers.findIndex((h) =>
        /\b(?:office|seat|area|zone|district|ward|position)\b/iu.test(h),
      );
      const dateCol = headers.findIndex((h) => /\b(?:date|filed|received|submitted)\b/iu.test(h));
      if (nameCol === -1) continue;

      for (const tr of headerRows.slice(1)) {
        const tds = $(tr).find('td').toArray();
        if (tds.length < 2) continue;
        // Strip candidate PDF links carrying private fields while preserving visible cell text
        const cellText = (idx: number): string => {
          const td = tds[idx];
          if (td === undefined) return '';
          const clone = $(td).clone();
          clone.find('a[href$=".pdf"], a[href*=".pdf?"]').each((_, a) => {
            const label = $(a).text().trim();
            if (
              /^(?:view|download|pdf|form|link|file|declaration|nomination)$/iu.test(label) ||
              /\.pdf$/iu.test(label)
            ) {
              $(a).remove();
            } else {
              $(a).replaceWith(label);
            }
          });
          return stripNoticePii(clone.text().replace(/\s+/gu, ' ').trim()).cleaned;
        };

        const rawName = cellText(nameCol);
        const rawSeat = seatCol >= 0 ? cellText(seatCol) : '';
        const rawDate = dateCol >= 0 ? cellText(dateCol) : '';
        const parsedDate = rawDate !== '' ? parseUsDateToIso(rawDate) : null;
        const parsedFromSeat =
          rawSeat !== '' ? parseWisconsinOfficeAndSeat(rawSeat, unitKind) : null;
        const parsedSeat =
          parsedFromSeat !== null
            ? parsedFromSeat.seatLabel
            : rawSeat !== ''
              ? normalizeSeatLabel(rawSeat)
              : null;
        const officeInput =
          parsedFromSeat !== null
            ? rawSeat
            : schoolFlag
              ? 'School Board Member'
              : 'Governing Body Member';
        addFiling(rawName, officeInput, parsedSeat, parsedDate);
      }
    }
  }

  // Pattern J: Pulaski-style repeated-date noncandidacy blocks
  // (e.g., "At Large - Alex Mercer - December 2, 2026" or "December 2, 2026\nAt-Large: Alex Mercer\nZone 5: Jordan Vance"
  // or "Seat: Zone 5\nIncumbent: Jordan Vance\nDate Filed: December 2, 2026").
  {
    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    let inNoncandSection = WI_PURE_NONCAND_HEADER_RE.test(body.slice(0, 600));
    let activeBlockDate: IsoDate | null = null;
    let pendingSeat: string | null = null;
    let pendingIncumbent: string | null = null;

    const SEAT_TOKEN_RE =
      /\b(At[-\s]Large|Zone\s*[A-Z0-9]+|Area\s*[A-Z0-9]+|Seat\s*#?\s*\d+|District\s*#?\s*\d+|Ward\s*#?\s*\d+)\b/iu;

    for (const line of lines) {
      if (/\b(?:non[-\s]?candidac|el-?163|not\s+seeking\s+re[-\s]?election)\b/iu.test(line)) {
        inNoncandSection = true;
      }
      if (
        /\b(?:declaration\s+of\s+candidacy|candidates?\s+who\s+have\s+filed|candidate\s+filings?)\b/iu.test(
          line,
        ) &&
        !/\bnon[-\s]?candidac/iu.test(line)
      ) {
        inNoncandSection = false;
        activeBlockDate = null;
        pendingSeat = null;
        pendingIncumbent = null;
        continue;
      }
      if (!inNoncandSection) continue;

      // Standalone date heading for a multi-seat block (e.g. "December 2, 2026" or "Filed December 2, 2026:")
      const lineDate = parseUsDateToIso(line);
      if (
        lineDate !== null &&
        !/\b(?:april\s+\d|january\s+5|january\s+8|published|posted)\b/iu.test(line) &&
        line
          .replace(/\b(?:filed|received|date|on|notification\s+of\s+non[-\s]?candidacy|:)\b/giu, '')
          .trim().length <= 24
      ) {
        activeBlockDate = lineDate;
        continue;
      }

      // Key-value seat block ("Seat: At Large" / "Zone: Zone 5" followed by "Incumbent: ..." and "Date Filed: ...")
      const kvSeat = /^(?:Seat|Zone|Area|Position|District)\s*:\s*(.+)$/iu.exec(line);
      if (kvSeat?.[1] !== undefined) {
        pendingSeat = normalizeSeatLabel(kvSeat[1]);
        continue;
      }
      const kvInc = /^Incumbent\s*:\s*(.+)$/iu.exec(line);
      if (kvInc?.[1] !== undefined) {
        pendingIncumbent = kvInc[1].trim();
        continue;
      }
      const kvDate =
        /^(?:Date\s+(?:Notification\s+)?Filed|Non[-\s]?candidacy\s+Filed|Filed|Received)\s*:\s*(.+)$/iu.exec(
          line,
        );
      if (kvDate?.[1] !== undefined && pendingIncumbent !== null) {
        const dt = parseUsDateToIso(kvDate[1]) ?? activeBlockDate;
        addFiling(
          pendingIncumbent,
          schoolFlag ? 'School Board Member' : 'Governing Body Member',
          pendingSeat,
          dt,
        );
        pendingSeat = null;
        pendingIncumbent = null;
        continue;
      }

      // Inline seat + name + optional date ("At Large - Alex Mercer - December 2, 2026" or "Zone 5: Jordan Vance (12/2/2026)")
      const seatMatch = SEAT_TOKEN_RE.exec(line);
      if (seatMatch?.[1] !== undefined) {
        const seatLbl = normalizeSeatLabel(seatMatch[1]);
        const inlineDate = !/\b(?:april\s+\d|january\s+5|january\s+8|published|posted)\b/iu.test(
          line,
        )
          ? parseUsDateToIso(line)
          : null;
        const withoutSeatAndDate = line
          .replace(seatMatch[0], ' ')
          .replace(
            /\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2}\b/giu,
            ' ',
          )
          .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/gu, ' ')
          .replace(
            /\b(?:notification\s+of\s+non[-\s]?candidacy|non[-\s]?candidacy|form\s+el-?163|filed|received|on|school\s+board\s+member|board\s+member)\b/giu,
            ' ',
          )
          .replace(/[()[\]:–—-]+/gu, ' ')
          .replace(/\s+/gu, ' ')
          .trim();
        const candidate = cleanWisconsinIncumbentName(withoutSeatAndDate);
        const effectiveDate = inlineDate ?? activeBlockDate;
        if (
          candidate !== null &&
          (inlineDate !== null || activeBlockDate !== null || /\bnon[-\s]?candidac/iu.test(line))
        ) {
          addFiling(
            candidate,
            schoolFlag ? 'School Board Member' : 'Governing Body Member',
            seatLbl,
            effectiveDate,
          );
        }
      }
    }
  }

  // Pattern K: Belleville / Spring Valley prose noncandidacy sentences
  // ("Alex Mercer[, School Board Member,] filed a Notification of Noncandidacy on December 4, 2026"
  // or "Notification of Noncandidacy received December 4, 2026 from Alex Mercer")
  const proseSubjectFiledRe =
    /\b([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})(?:,\s*([^,\n]{3,60}?),?)?\s+(?:has\s+)?filed\s+a\s+(?:Notice|Notification)\s+of\s+Non[-\s]?candidacy(?:\s*\(Form\s+EL-163\))?(?:[^.\n]{0,80}?\bon\s+([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}))?/giu;
  for (const m of body.matchAll(proseSubjectFiledRe)) {
    const rawName = (m[1] ?? '').trim();
    const rawRole = (m[2] ?? '').trim();
    const filedDt = m[3] ? parseUsDateToIso(m[3]) : null;
    const officeVal =
      rawRole !== '' && parseWisconsinOfficeAndSeat(rawRole, unitKind) !== null
        ? rawRole
        : schoolFlag
          ? 'School Board Member'
          : 'Governing Body Member';
    addFiling(rawName, officeVal, null, filedDt);
  }

  const proseReceivedDateFromRe =
    /(?:Notice|Notification)\s+of\s+Non[-\s]?candidacy(?:\s*\(Form\s+EL-163\))?\s+(?:was\s+)?(?:received|filed)\s+(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\s+from\s+([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})(?:,\s*([^.\n]{3,60}))?/giu;
  for (const m of body.matchAll(proseReceivedDateFromRe)) {
    const filedDt = parseUsDateToIso(m[1] ?? '');
    const rawName = (m[2] ?? '').trim();
    const rawRole = (m[3] ?? '').trim();
    const officeVal =
      rawRole !== '' && parseWisconsinOfficeAndSeat(rawRole, unitKind) !== null
        ? rawRole
        : schoolFlag
          ? 'School Board Member'
          : 'Governing Body Member';
    addFiling(rawName, officeVal, null, filedDt);
  }

  const deadlineMentionOnly =
    filings.length === 0 &&
    /\b(?:deadline\s+for\s+incumbents|must\s+file\s+a\s+Notification\s+of\s+Non[-\s]?candidacy|December\s+28,\s+2026|Dec\.\s+28,\s+2026|EL[-\s]?163)\b/iu.test(
      text,
    );

  if (filings.length === 0 && !deadlineMentionOnly) {
    return [];
  }

  return [
    {
      unit,
      isSchoolNotice: schoolFlag,
      electionDate: dates.electionDate,
      statutoryCitation,
      filingDeadlineDate,
      extendedDeadlineDate,
      filings,
      deadlineMentionOnly,
      piiTokensStripped: scrubbed.strippedCount,
    },
  ];
}

function attachInlineNoncandidacyFlags(
  seats: readonly WisconsinTypeASeat[],
  noncandFilings: readonly WisconsinNoncandidacyFiling[],
): readonly WisconsinTypeASeat[] {
  if (noncandFilings.length === 0) return seats;
  const filedNames = new Set(noncandFilings.map((f) => f.incumbent.toLowerCase()));
  return seats.map((seat) =>
    seat.incumbent !== null && filedNames.has(seat.incumbent.toLowerCase())
      ? { ...seat, filedNoncandidacy: true }
      : seat,
  );
}

/**
 * Extracts Wisconsin Type A spring-election incumbent notices and dated caucus notices from
 * newspaper feeds (eclipping XML / Column feed text) or official municipal/school websites.
 *
 * Enforces:
 * - School-vs-municipality disambiguation (a school notice is never attributed to a city/town)
 * - In-memory PII stripping (emails, phones, street/PO-box addresses)
 * - Clerk signature and contact-block exclusion (never emits bottom clerk signatures as holders)
 * - Structured office title, seat/ward/district label, vacant-seat detection, and April/May 2027
 *   term-end dates (`2027-04-20` municipal, `2027-04-26` school board, `2027-05-01` judge)
 * - Clean separation from standalone Notification of Noncandidacy (EL-163) notices
 */
export function extractWisconsinTypeANotices(
  rawText: string,
  options: ExtractWisconsinNoticeOptions = {},
): readonly WisconsinTypeANotice[] {
  const plainLines = htmlToNoticeLines(rawText);
  const scrubbed = stripNoticePii(plainLines);
  const cleanLinesText = scrubbed.cleaned;

  if (isWisconsinFallNotice(cleanLinesText)) {
    return [];
  }

  // Inline noncandidacy filings (e.g. Evansville footnote) for cross-tagging Type A seats
  const noncandNotices = extractWisconsinNoncandidacyNotices(rawText, options);
  const inlineNoncandFilings = noncandNotices.flatMap((n) => n.filings);

  // If this is a standalone Notification of Noncandidacy without a Type A incumbent roster, keep it
  // cleanly separated in `extractWisconsinNoncandidacyNotices`.
  const hasTypeAHeader =
    /(?:present|current)\s+incum-?\s?bents?|the\s+following\s+(?:municipal\s+)?officers?\s+are\s+to\s+be\s+elected|positions\s+are\s+up\s+for\s+election|up\s+for\s+re-?election/iu.test(
      cleanLinesText,
    );
  if (
    !hasTypeAHeader &&
    WI_PURE_NONCAND_HEADER_RE.test(cleanLinesText) &&
    inlineNoncandFilings.length > 0
  ) {
    return [];
  }

  const out: WisconsinTypeANotice[] = [];
  const linePreservedRe = /(?:present|current)\s+incum-?\s?bents?/giu;
  const matches = [...cleanLinesText.matchAll(linePreservedRe)];

  const noticeStarts: number[] = [0];
  for (const startMatch of cleanLinesText.matchAll(WI_NOTICE_START_RE)) {
    const pos = startMatch.index;
    const prev = noticeStarts[noticeStarts.length - 1] ?? 0;
    if (pos - prev > 350) {
      noticeStarts.push(pos);
    }
  }

  if (matches.length > 0) {
    type NoticeAcc = {
      readonly noticeStart: number;
      readonly unit: WisconsinTypeAUnit | null;
      readonly isSchoolNotice: boolean;
      readonly seats: WisconsinTypeASeat[];
      readonly incumbents: string[];
      vacantCount: number;
      officeCount: number;
      hasCaucusMention: boolean;
      caucusDate: string | null;
      electionDate: IsoDate | null;
      termEndDate: IsoDate | null;
    };
    const byNoticeStart = new Map<number, NoticeAcc>();

    for (const m of matches) {
      const idx = m.index;
      let noticeStart = 0;
      for (const sPos of noticeStarts) {
        if (sPos <= idx) noticeStart = sPos;
        else break;
      }
      const headerSlice = cleanLinesText.slice(noticeStart, Math.min(idx, noticeStart + 1400));
      const prefix = cleanLinesText.slice(Math.max(noticeStart, idx - 700), idx);
      const suffix = cleanLinesText.slice(idx + m[0].length, idx + m[0].length + 2200);
      const around = prefix.slice(-160) + suffix.slice(0, 200);
      if (
        /\b(?:judge|justice|branch)\b/iu.test(prefix.slice(-160) + suffix.slice(0, 90)) &&
        !/\bmunicipal\s+judge\b/iu.test(around)
      ) {
        continue;
      }
      const endMatch = WI_END_RE.exec(suffix.slice(25));
      const body = endMatch !== null ? suffix.slice(0, 25 + endMatch.index) : suffix.slice(0, 1200);
      const schoolFlag =
        isWisconsinSchoolNoticeText(headerSlice) ||
        isSchoolBoardNotice(prefix + suffix.slice(0, 300)) ||
        options.fallbackUnit?.kind === 'school';
      const unit =
        parseWisconsinUnit(headerSlice, prefix, schoolFlag) ?? options.fallbackUnit ?? null;
      const fullSlice = headerSlice + ' ' + prefix + ' ' + suffix;
      const dates = extractWisconsinDates(fullSlice, schoolFlag);
      const defaultTermYears = parseTermYears(fullSlice);
      const rawSeats = parseTypeASeatsFromSection(
        body,
        unit?.kind ?? (schoolFlag ? 'school' : null),
        schoolFlag,
        dates.termEndDate,
        dates.judgeTermEndDate,
        defaultTermYears,
        dates.judgeTermYears,
      );
      const seats = attachInlineNoncandidacyFlags(rawSeats, inlineNoncandFilings);
      const seatIncumbents = seats
        .map((seat) => seat.incumbent)
        .filter((name): name is string => name !== null);
      const bodyNames = extractWisconsinNamesFromBody(body);
      const incumbents: string[] =
        bodyNames.length > seatIncumbents.length ? [...bodyNames] : [...seatIncumbents];
      for (const name of bodyNames.length > seatIncumbents.length ? seatIncumbents : bodyNames) {
        if (!incumbents.includes(name)) {
          incumbents.push(name);
        }
      }
      const vacantCount = Math.max(
        seats.filter((seat) => seat.vacant).length,
        [...body.matchAll(WI_VACANT_TOKEN_RE)].length,
      );
      if (seats.length === 0 && incumbents.length === 0 && vacantCount === 0) {
        continue;
      }
      const officeCount = seats.length > 0 ? seats.length : [...body.matchAll(WI_OFFICE_RE)].length;
      const caucusWindow = prefix.slice(-600) + suffix.slice(0, 900);
      const hasCaucusMention = /\bcaucus\b/iu.test(caucusWindow);
      const caucusDate = CAUCUS_HELD_ON_RE.exec(caucusWindow)?.[1]?.trim() ?? null;

      const existing = byNoticeStart.get(noticeStart);
      if (existing !== undefined) {
        for (const seat of seats) {
          const dupSeat = existing.seats.some(
            (e) =>
              e.office === seat.office &&
              e.seatLabel === seat.seatLabel &&
              e.incumbent === seat.incumbent,
          );
          if (!dupSeat) existing.seats.push(seat);
        }
        for (const name of incumbents) {
          if (!existing.incumbents.includes(name)) existing.incumbents.push(name);
        }
        existing.vacantCount = Math.max(existing.vacantCount, vacantCount);
        existing.officeCount += officeCount;
        if (hasCaucusMention) existing.hasCaucusMention = true;
        if (existing.caucusDate === null && caucusDate !== null) existing.caucusDate = caucusDate;
        if (existing.electionDate === null && dates.electionDate !== null) {
          existing.electionDate = dates.electionDate;
        }
        if (existing.termEndDate === null && dates.termEndDate !== null) {
          existing.termEndDate = dates.termEndDate;
        }
      } else {
        byNoticeStart.set(noticeStart, {
          noticeStart,
          unit,
          isSchoolNotice: schoolFlag,
          seats: [...seats],
          incumbents: [...incumbents],
          vacantCount,
          officeCount,
          hasCaucusMention,
          caucusDate,
          electionDate: dates.electionDate,
          termEndDate: dates.termEndDate,
        });
      }
    }

    for (const acc of byNoticeStart.values()) {
      out.push({
        unit: acc.unit,
        unitSure: acc.unit !== null,
        isSchoolNotice: acc.isSchoolNotice,
        incumbents: acc.incumbents,
        vacantCount: acc.vacantCount,
        officeCount: acc.officeCount,
        hasCaucusMention: acc.hasCaucusMention,
        caucusDate: acc.caucusDate,
        printTimeIncumbents: true,
        termEndMonth: '04',
        electionDate: acc.electionDate,
        termEndDate: acc.termEndDate,
        termEnd: acc.termEndDate,
        seats: acc.seats,
        noncandidacyFilings: inlineNoncandFilings,
        piiTokensStripped: scrubbed.strippedCount,
      });
    }
    return out;
  }

  // Fallback for own-site Spring Election notices that omit the literal phrase "present incumbents"
  // (e.g. City of Kaukauna "The following officers are to be elected: ... to succeed ...",
  // City of Evansville "Alderperson up for re-election: Office / Incumbent",
  // Village of Cottage Grove "The incumbents are Village President ...")
  const altStartMatch =
    /(?:the\s+following\s+(?:municipal\s+)?officers?\s+are\s+to\s+be\s+elected|up\s+for\s+re-?election|the\s+incumbents?\s+(?:are|is)\b)/iu.exec(
      cleanLinesText,
    );
  if (altStartMatch !== null) {
    const startIdx = altStartMatch.index;
    const prefix = cleanLinesText.slice(Math.max(0, startIdx - 1200), startIdx);
    const suffix = cleanLinesText.slice(startIdx, startIdx + 2400);
    const schoolFlag =
      isWisconsinSchoolNoticeText(cleanLinesText) || options.fallbackUnit?.kind === 'school';
    const unit =
      parseWisconsinUnit(prefix, schoolFlag) ??
      parseWisconsinUnit(cleanLinesText.slice(0, 1200), schoolFlag) ??
      options.fallbackUnit ??
      null;
    const dates = extractWisconsinDates(plainLines, schoolFlag);
    const defaultTermYears = parseTermYears(plainLines);
    const body = trimWisconsinNoticeTail(suffix);
    const rawSeats = parseTypeASeatsFromSection(
      body,
      unit?.kind ?? (schoolFlag ? 'school' : null),
      schoolFlag,
      dates.termEndDate,
      dates.judgeTermEndDate,
      defaultTermYears,
      dates.judgeTermYears,
    );
    const seats = attachInlineNoncandidacyFlags(rawSeats, inlineNoncandFilings);
    const incumbents = seats
      .map((s) => s.incumbent)
      .filter((name): name is string => name !== null);
    if (seats.length > 0) {
      const hasCaucusMention = /\bcaucus\b/iu.test(cleanLinesText);
      const caucusDate = CAUCUS_HELD_ON_RE.exec(cleanLinesText)?.[1]?.trim() ?? null;
      out.push({
        unit,
        unitSure: unit !== null,
        isSchoolNotice: schoolFlag,
        incumbents,
        vacantCount: seats.filter((s) => s.vacant).length,
        officeCount: seats.length,
        hasCaucusMention,
        caucusDate,
        printTimeIncumbents: true,
        termEndMonth: '04',
        electionDate: dates.electionDate,
        termEndDate: dates.termEndDate,
        termEnd: dates.termEndDate,
        seats,
        noncandidacyFilings: inlineNoncandFilings,
        piiTokensStripped: scrubbed.strippedCount,
      });
    }
  }

  return out;
}

function parseClockTime24h(raw: string): string | null {
  const lower = raw.toLowerCase().trim();
  if (/\bnoon\b/u.test(lower)) return '12:00';
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(lower);
  if (m === null) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? '0');
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  const isPm = (m[3] ?? '').startsWith('p');
  if (isPm && hour < 12) hour += 12;
  if (!isPm && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function extractFilenameElectionDate(sourceOrFilename: string | null | undefined): IsoDate | null {
  if (!sourceOrFilename) return null;
  const normalized = sourceOrFilename.replace(/(?:_|%20)+/gu, ' ');
  const named = /\b(April|Apr)[-\s]+(\d{1,2})[-\s,]+(20\d{2})\b/iu.exec(normalized);
  if (named?.[2] !== undefined && named[3] !== undefined) {
    const iso = `${named[3]}-04-${String(Number(named[2])).padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  const num = /\b0?4[-./](\d{1,2})[-./](20\d{2})\b/u.exec(normalized);
  if (num?.[1] !== undefined && num[2] !== undefined) {
    const iso = `${num[2]}-04-${String(Number(num[1])).padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

/**
 * Extracts Wisconsin local filing calendar milestones (Jan 5 deadline, conditional Jan 8 extension
 * including earlier local time cutoffs, Jan 4 office reopening cues, Feb 16 spring primary,
 * April 2 noon write-in cutoff, and Spring Valley filename-vs-body date discrepancy review flags).
 */
export function extractWisconsinLocalFilingCalendar(
  rawText: string,
  options: ExtractWisconsinNoticeOptions = {},
): WisconsinLocalFilingCalendar {
  const plainLines = htmlToNoticeLines(rawText);
  const schoolFlag =
    isWisconsinSchoolNoticeText(plainLines) || options.fallbackUnit?.kind === 'school';
  const dates = extractWisconsinDates(plainLines, schoolFlag);
  const reviewFlags: string[] = [];

  // Always trust body election date over filename/URL when they disagree (Spring Valley rule).
  const filenameDate =
    extractFilenameElectionDate(options.filename) ?? extractFilenameElectionDate(options.sourceUrl);
  const electionDate = dates.electionDate ?? filenameDate;
  if (dates.electionDate !== null && filenameDate !== null && dates.electionDate !== filenameDate) {
    reviewFlags.push('filename_body_election_date_mismatch');
  }

  // Flag holiday dates (e.g., Dec 25 deadline) or stale prior-year headings (e.g., 2026 on 2027 notice)
  if (/\b(?:December|Dec\.?)\s+25,?\s+2026\b/iu.test(plainLines)) {
    reviewFlags.push('holiday_date_review');
  }
  const head = plainLines.slice(0, 300);
  if (electionDate?.startsWith('2027-') && /\b2026\s+(?:Spring\s+)?Election\b/iu.test(head)) {
    reviewFlags.push('stale_prior_year_heading');
  }

  const noncandidacyDeadline =
    /\b(?:Dec(?:ember)?\.?\s+28,?\s+2026|12[/.-]28[/.-]2026)\b/iu.test(plainLines) ||
    electionDate === WI_SPRING_2027_ELECTION_DATE
      ? WI_SPRING_2027_NONCANDIDACY_DEADLINE
      : null;

  const filingDeadline =
    /\b(?:Jan(?:uary)?\.?\s+5,?\s+2027|1[/.-]5[/.-]2027|01[/.-]05[/.-]2027)\b/iu.test(plainLines) ||
    electionDate === WI_SPRING_2027_ELECTION_DATE
      ? WI_SPRING_2027_FILING_DEADLINE
      : null;

  // Conditional extension (Jan 8, with optional earlier local cutoff time e.g. 4:30 p.m.)
  const extMatch =
    /(?:extend(?:ed|s)?|72\s+hours?|January\s+8,?\s+2027|Jan\.?\s+8,?\s+2027)[^.\n]{0,120}/iu.exec(
      plainLines,
    );
  const conditionalExtensionApplicable =
    extMatch !== null &&
    /\b(?:Jan(?:uary)?\.?\s+8|72\s+hours?|exten(?:d|sion))\b/iu.test(extMatch[0]);
  const conditionalExtensionDeadline =
    conditionalExtensionApplicable || filingDeadline === WI_SPRING_2027_FILING_DEADLINE
      ? WI_SPRING_2027_EXTENDED_FILING_DEADLINE
      : null;
  const extTimeContext =
    /Jan(?:uary)?\.?\s+8(?:,?\s+2027)?[^\n]{0,45}/iu.exec(plainLines)?.[0] ??
    /[^\n]{0,45}Jan(?:uary)?\.?\s+8(?:,?\s+2027)?/iu.exec(plainLines)?.[0] ??
    '';
  const conditionalExtensionCutoffTime =
    parseClockTime24h(extTimeContext) ?? (conditionalExtensionDeadline !== null ? '17:00' : null);

  // Office reopening cue (e.g., Belleville "reopens Monday, January 4, 2027 at 8:00 a.m.")
  let reopeningCue: string | null = null;
  const reopenMatch =
    /\bre-?open(?:s|ing)?\b[^.\n]{0,90}?(Jan(?:uary)?\.?\s+\d{1,2}(?:,?\s+2027)?)(?:[^.\n]{0,30}?\bat\s+(\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?|noon))?/iu.exec(
      plainLines,
    );
  if (reopenMatch !== null) {
    const rawDate = /20\d{2}/u.test(reopenMatch[1] ?? '')
      ? (reopenMatch[1] ?? '')
      : `${reopenMatch[1] ?? ''}, 2027`;
    const iso = parseUsDateToIso(rawDate);
    if (iso !== null) {
      const time = reopenMatch[2] ? parseClockTime24h(reopenMatch[2]) : null;
      reopeningCue = time !== null ? `${iso}T${time}` : iso;
    }
  }

  // Spring primary (Feb 16, 2027 if required)
  const springPrimaryDate = /\b(?:Feb(?:ruary)?\.?\s+16,?\s+2027|spring\s+primary)\b/iu.test(
    plainLines,
  )
    ? WI_SPRING_2027_PRIMARY_DATE
    : null;

  // Write-in registration cutoff (e.g., April 2, 2027 at noon / 12:00 p.m.)
  let writeInDeadlineDate: IsoDate | null = null;
  let writeInDeadlineTime: string | null = null;
  const writeInMatch = /\bwrite[-\s]?in\b[^\n]{0,140}/iu.exec(plainLines);
  if (writeInMatch !== null) {
    const seg = writeInMatch[0];
    const wiDateRaw =
      /(Apr(?:il)?\.?\s+\d{1,2}(?:,?\s+2027)?|\d{1,2}[/.-]\d{1,2}[/.-]2027)/iu.exec(seg)?.[1] ??
      null;
    if (wiDateRaw !== null) {
      const withYear = /20\d{2}/u.test(wiDateRaw) ? wiDateRaw : `${wiDateRaw}, 2027`;
      writeInDeadlineDate = parseUsDateToIso(withYear);
      writeInDeadlineTime = parseClockTime24h(seg) ?? '12:00';
    }
  }

  return {
    electionDate,
    noncandidacyDeadline,
    filingDeadline,
    conditionalExtensionDeadline,
    conditionalExtensionCutoffTime,
    conditionalExtensionApplicable,
    reopeningCue,
    springPrimaryDate,
    writeInDeadlineDate,
    writeInDeadlineTime,
    reviewFlags,
  };
}

const ORDINAL_WORD_MAP: Readonly<Record<string, number>> = Object.freeze({
  '1st': 1,
  first: 1,
  '2nd': 2,
  second: 2,
  '3rd': 3,
  third: 3,
  '4th': 4,
  fourth: 4,
  '5th': 5,
  fifth: 5,
});

/**
 * Extracts direct Wisconsin school-district candidate filing events (Chippewa Falls HTML tables
 * with filed-date-first `M-D-YYYY` ignoring candidate PDF links, Belleville declarations never
 * joined by surname-only to older incumbents, and Elkhart Lake-Glenbeulah anonymous ordinal-only
 * filings that never guess which incumbent filed).
 */
export function extractWisconsinSchoolFilingEvents(
  rawText: string,
  options: ExtractWisconsinNoticeOptions = {},
): readonly WisconsinCandidateFilingEvent[] {
  const plainLines = htmlToNoticeLines(rawText);
  const scrubbed = stripNoticePii(plainLines);
  const text = scrubbed.cleaned;
  if (isWisconsinFallNotice(text)) return [];

  const schoolFlag = isWisconsinSchoolNoticeText(text) || options.fallbackUnit?.kind === 'school';
  const unit = parseWisconsinUnit(text.slice(0, 1200), schoolFlag) ?? options.fallbackUnit ?? null;
  const unitKind = unit?.kind ?? (schoolFlag ? 'school' : null);
  const calendar = extractWisconsinLocalFilingCalendar(rawText, options);
  const electionDate = calendar.electionDate;
  const defaultOffice = schoolFlag ? 'School Board Member' : 'Governing Body Member';

  const events: WisconsinCandidateFilingEvent[] = [];
  const seen = new Set<string>();

  const pushNamed = (
    rawName: string,
    rawOffice: string,
    seatOverride: string | null,
    filedDate: IsoDate | null,
  ): void => {
    const cleanName = cleanWisconsinIncumbentName(rawName);
    if (cleanName === null) return;
    const parsedOffice = parseWisconsinOfficeAndSeat(rawOffice, unitKind) ?? {
      office: defaultOffice,
      seatLabel: null,
      isStaffClerk: false,
      isJudge: false,
    };
    if (parsedOffice.isStaffClerk) return;
    const seatLabel = seatOverride ?? parsedOffice.seatLabel;
    const key = `named|${cleanName.toLowerCase()}|${parsedOffice.office.toLowerCase()}|${(seatLabel ?? '').toLowerCase()}|${filedDate ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push({
      kind: 'candidate_declaration',
      unit,
      isSchoolNotice: schoolFlag,
      office: parsedOffice.office,
      seatLabel,
      candidateName: cleanName,
      ordinal: null,
      filedDate,
      electionDate,
      matchedToIncumbent: false,
      party: null,
      filingStage: 'declared_or_filed',
    });
  };

  const pushOrdinal = (
    ordinal: number,
    rawOffice: string,
    seatOverride: string | null,
    filedDate: IsoDate | null,
  ): void => {
    const parsedOffice = parseWisconsinOfficeAndSeat(rawOffice, unitKind) ?? {
      office: defaultOffice,
      seatLabel: null,
      isStaffClerk: false,
      isJudge: false,
    };
    if (parsedOffice.isStaffClerk) return;
    const seatLabel = seatOverride ?? parsedOffice.seatLabel;
    const key = `ordinal|${String(ordinal)}|${parsedOffice.office.toLowerCase()}|${(seatLabel ?? '').toLowerCase()}|${filedDate ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    events.push({
      kind: 'anonymous_ordinal_filing',
      unit,
      isSchoolNotice: schoolFlag,
      office: parsedOffice.office,
      seatLabel,
      candidateName: null,
      ordinal,
      filedDate,
      electionDate,
      matchedToIncumbent: false,
      party: null,
      filingStage: 'declared_or_filed',
    });
  };

  // 1. Chippewa Falls-style HTML candidate-filed tables (require actual <th> headers,
  //    accept filed date column FIRST with M-D-YYYY, ignore candidate PDF links carrying private data).
  if (/<table\b/iu.test(rawText)) {
    const $ = loadHtml(normalizeNoticeLigatures(rawText));
    $('script, style, noscript').remove();
    for (const table of $('table').toArray()) {
      const trs = $(table).find('tr').toArray();
      const firstTr = trs[0];
      if (firstTr === undefined) continue;
      const thCells = $(firstTr).find('th').toArray();
      if (thCells.length < 2) continue;
      const headers = thCells.map((th) => $(th).text().replace(/\s+/gu, ' ').trim().toLowerCase());
      const headingBefore = $(table)
        .prevAll('h1, h2, h3, h4, h5, p, strong, caption')
        .first()
        .text();
      const captionText = $(table).find('caption').text();
      const tableContext = `${captionText} ${headingBefore} ${headers.join(' ')}`;

      // Skip noncandidacy tables (handled by extractWisconsinNoncandidacyNotices) and plain Type A tables
      if (/\b(?:non[-\s]?candidac|el-?163)\b/iu.test(tableContext)) continue;
      const isCandidateTable =
        headers.some((h) => /\bcandidate\b/iu.test(h)) ||
        (/\b(?:candidate|declaration|filed)\b/iu.test(tableContext) &&
          headers.some((h) => /\b(?:date|filed|received)\b/iu.test(h)));
      if (!isCandidateTable) continue;

      const nameCol = headers.findIndex((h) => /\b(?:candidate|name)\b/iu.test(h));
      const dateCol = headers.findIndex((h) => /\b(?:date|filed|received|submitted)\b/iu.test(h));
      const seatCol = headers.findIndex((h) =>
        /\b(?:office|seat|area|zone|district|ward|position)\b/iu.test(h),
      );
      if (nameCol === -1) continue;

      for (const tr of trs.slice(1)) {
        const tds = $(tr).find('td').toArray();
        if (tds.length < 2) continue;
        const cellText = (idx: number): string => {
          const td = tds[idx];
          if (td === undefined) return '';
          const clone = $(td).clone();
          // Ignore candidate PDF links containing private fields (addresses, signatures, phones)
          clone.find('a[href$=".pdf"], a[href*=".pdf?"]').each((_, a) => {
            const label = $(a).text().trim();
            if (
              /^(?:view|download|pdf|form|link|file|declaration|nomination|papers)$/iu.test(
                label,
              ) ||
              /\.pdf$/iu.test(label)
            ) {
              $(a).remove();
            } else {
              $(a).replaceWith(label);
            }
          });
          return stripNoticePii(clone.text().replace(/\s+/gu, ' ').trim()).cleaned;
        };

        const rawName = cellText(nameCol);
        const rawDate = dateCol >= 0 ? cellText(dateCol) : '';
        const rawSeat = seatCol >= 0 ? cellText(seatCol) : '';
        const filedDate = rawDate !== '' ? parseUsDateToIso(rawDate) : null;
        const parsedFromSeat =
          rawSeat !== '' ? parseWisconsinOfficeAndSeat(rawSeat, unitKind) : null;
        const seatLbl =
          parsedFromSeat !== null
            ? parsedFromSeat.seatLabel
            : rawSeat !== ''
              ? normalizeSeatLabel(rawSeat)
              : null;
        const officeInput = parsedFromSeat !== null ? rawSeat : defaultOffice;

        // Check if the candidate cell is an anonymous ordinal entry instead of a named candidate
        const ordMatch =
          /^(?:(?:incumbent|candidate|filing)\s*#?\s*(\d{1,2})|(1st|2nd|3rd|4th|5th|first|second|third)\s+(?:incumbent|candidate|filing))\b/iu.exec(
            rawName,
          );
        if (ordMatch !== null) {
          const ordNum =
            ordMatch[1] !== undefined
              ? Number(ordMatch[1])
              : (ORDINAL_WORD_MAP[(ordMatch[2] ?? '').toLowerCase()] ?? null);
          if (ordNum !== null) {
            pushOrdinal(ordNum, officeInput, seatLbl, filedDate);
            continue;
          }
        }
        pushNamed(rawName, officeInput, seatLbl, filedDate);
      }
    }
  }

  // 2. Belleville-style prose candidate declarations
  //    ("Jordan Mercer filed a Declaration of Candidacy on December 22, 2026" or
  //     "Declaration of Candidacy received December 22, 2026: Jordan Mercer")
  const tailMatch = WI_NONCAND_TAIL_RE.exec(text);
  const body = tailMatch !== null ? text.slice(0, tailMatch.index) : text;

  const declSubjectRe =
    /\b([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})\s+(?:has\s+)?filed\s+a\s+Declaration\s+of\s+Candidacy(?:\s*\(Form\s+EL-162\))?(?:[^.\n]{0,80}?\bon\s+([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}))?/giu;
  for (const m of body.matchAll(declSubjectRe)) {
    pushNamed(m[1] ?? '', defaultOffice, null, m[2] ? parseUsDateToIso(m[2]) : null);
  }

  const declReceivedRe =
    /Declaration\s+of\s+Candidacy(?:\s*\(Form\s+EL-162\))?\s+(?:was\s+)?(?:received|filed)\s+(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})\s*(?:from|:)\s*([A-Z][A-Za-z'’.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'’.-]+){1,3})/giu;
  for (const m of body.matchAll(declReceivedRe)) {
    pushNamed(m[2] ?? '', defaultOffice, null, parseUsDateToIso(m[1] ?? ''));
  }

  // 3. Elkhart Lake-Glenbeulah-style anonymous/unsigned ordinal-only filings
  //    ("Incumbent #1 filed on December 21, 2026", "2nd Incumbent filing - 12/21/2026",
  //     "Filing #1 (Incumbent) received 12/21/2026")
  //    NEVER guess which named incumbent on the election notice filed!
  const ordinalLinePatterns: readonly RegExp[] = [
    /\b(?:Incumbent|Candidate|Filing)\s*#\s*(\d{1,2})(?:\s*\([^)]*\))?[^.\n]{0,60}?(?:filed|received|submitted|[-–—:])\s*(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/giu,
    /\b(?:Incumbent|Candidate|Filing)\s+(\d{1,2})\s*(?:\([^)]*\))?\s*(?:filed|received|submitted|[-–—:])\s*(?:on\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/giu,
    /\b(1st|2nd|3rd|4th|5th|first|second|third)\s+(?:incumbent|candidate)\s+(?:filing|declaration)[^.\n]{0,50}?(?:on\s+|[-–—:]\s*)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})/giu,
  ];
  for (const re of ordinalLinePatterns) {
    for (const m of body.matchAll(re)) {
      const ordTok = (m[1] ?? '').toLowerCase();
      const ordNum = ORDINAL_WORD_MAP[ordTok] ?? Number(ordTok);
      const filedDt = parseUsDateToIso(m[2] ?? '');
      if (Number.isInteger(ordNum) && ordNum >= 1 && ordNum <= 20 && filedDt !== null) {
        pushOrdinal(ordNum, defaultOffice, null, filedDt);
      }
    }
  }

  return events;
}

/**
 * Combined Wisconsin spring-election notice extractor cleanly distinguishing Type A incumbent
 * notices from Notification of Noncandidacy (EL-163) notices, or returning both when a single
 * municipal/school election page carries both an incumbent roster and filed noncandidacies,
 * alongside direct school candidate filing events and the local filing calendar.
 */
export function extractWisconsinSpringNotice(
  rawText: string,
  options: ExtractWisconsinNoticeOptions = {},
): WisconsinSpringNoticeExtraction {
  const typeANotices = extractWisconsinTypeANotices(rawText, options);
  const noncandidacyNotices = extractWisconsinNoncandidacyNotices(rawText, options);
  const candidateFilings = extractWisconsinSchoolFilingEvents(rawText, options);
  const filingCalendar = extractWisconsinLocalFilingCalendar(rawText, options);
  const hasTypeA = typeANotices.some((n) => n.seats.length > 0 || n.incumbents.length > 0);
  const hasFiledNoncand = noncandidacyNotices.some((n) => n.filings.length > 0);

  let noticeKind: WisconsinSpringNoticeExtraction['noticeKind'] = 'none';
  if (hasTypeA && hasFiledNoncand) {
    noticeKind = 'type_a_and_noncandidacy';
  } else if (hasTypeA) {
    noticeKind = 'type_a';
  } else if (hasFiledNoncand || noncandidacyNotices.some((n) => n.deadlineMentionOnly)) {
    noticeKind = 'noncandidacy';
  }

  return {
    noticeKind,
    typeANotices,
    noncandidacyNotices,
    candidateFilings,
    filingCalendar,
  };
}

function extractTypeAIncumbentsPass(cleanedBody: string): ExtractionPassOutput {
  const notices = extractWisconsinTypeANotices(cleanedBody);
  const candidates: RawExtractionCandidate[] = [];
  const preRejected: RejectedCandidateEntry[] = [];
  for (const item of notices) {
    // Never place a Wisconsin Type A incumbent without an unambiguous local unit.
    if (!item.unitSure || item.unit === null) {
      for (const fullName of item.incumbents) {
        preRejected.push({ rawText: fullName, reason: 'invalid_name' });
      }
      continue;
    }
    if (item.seats.length > 0) {
      for (const seat of item.seats) {
        if (seat.vacant || seat.incumbent === null) continue;
        const officeLabel =
          seat.seatLabel !== null ? `${seat.office} (${seat.seatLabel})` : seat.office;
        candidates.push({
          rawName: seat.incumbent,
          office: officeLabel,
          votePosition: null,
          votesReceived: null,
          rawText: `${officeLabel}: ${seat.incumbent}`,
        });
      }
      continue;
    }
    const officeLabel = item.isSchoolNotice ? 'School Board Member' : 'Governing Body Member';
    for (const fullName of item.incumbents) {
      candidates.push({
        rawName: fullName,
        office: officeLabel,
        votePosition: null,
        votesReceived: null,
        rawText: fullName,
      });
    }
  }
  return { candidates, preRejected };
}

// --- New York Fire Districts, New York Villages, Georgia Fees, Vacancies -------------------------

export type NyFireDistrictNotice = {
  readonly districtName: string | null;
  readonly electionDateText: string | null;
  readonly termYears: number | null;
  readonly ballotAccess: 'petition_25_signatures' | 'letter_or_name' | 'unknown';
  readonly filingDeadlineText: string | null;
  readonly filingClosingTime: string | null;
};

export type NyFireDistrictCensusUnit = {
  readonly censusId: string;
  readonly name: string;
  readonly county: string;
};

export type NyFireDistrictNoticeDetails = NyFireDistrictNotice & {
  readonly county: string | null;
  readonly countySource: 'notice_text' | 'metadata' | null;
  readonly isSpecialElection: boolean;
  readonly electionDate: IsoDate | null;
  readonly hasFiveYearSeat: boolean;
  readonly hasUnexpiredSeat: boolean;
  readonly shortOrUnexpiredTermYears: readonly number[];
  readonly hasTreasurerSeat: boolean;
  readonly filingDeadlineDate: IsoDate | null;
  /** Normalized 24-hour `HH:MM` closing time when printed in the filing clause, else `null`. */
  readonly filingClosingTime24: string | null;
  /** Annual election notices never name winners (Town Law § 175(1), § 176(7)). */
  readonly namesWinner: false;
  /** A prior year's notice establishes local rules/pattern for next year, never a hardcoded next-year date. */
  readonly isHistoricalPatternOnly: true;
  readonly piiTokensStripped: number;
};

export type NyFireDistrictMatchResult =
  | {
      readonly matched: true;
      readonly unit: NyFireDistrictCensusUnit;
      readonly countyKey: string;
      readonly jurisdictionScopeKey: string;
      readonly details: NyFireDistrictNoticeDetails;
    }
  | {
      readonly matched: false;
      readonly reason:
        | 'not_fire_district_notice'
        | 'special_election_excluded'
        | 'missing_district_name'
        | 'county_conflict'
        | 'unmatched_census_unit'
        | 'ambiguous_census_unit';
      readonly districtName: string | null;
      readonly county: string | null;
    };

export type MatchedNyFireDistrictNotice = Extract<NyFireDistrictMatchResult, { matched: true }>;

const NY_COUNTIES: ReadonlySet<string> = new Set([
  'ALBANY',
  'ALLEGANY',
  'BRONX',
  'BROOME',
  'CATTARAUGUS',
  'CAYUGA',
  'CHAUTAUQUA',
  'CHEMUNG',
  'CHENANGO',
  'CLINTON',
  'COLUMBIA',
  'CORTLAND',
  'DELAWARE',
  'DUTCHESS',
  'ERIE',
  'ESSEX',
  'FRANKLIN',
  'FULTON',
  'GENESEE',
  'GREENE',
  'HAMILTON',
  'HERKIMER',
  'JEFFERSON',
  'KINGS',
  'LEWIS',
  'LIVINGSTON',
  'MADISON',
  'MONROE',
  'MONTGOMERY',
  'NASSAU',
  'NEW YORK',
  'NIAGARA',
  'ONEIDA',
  'ONONDAGA',
  'ONTARIO',
  'ORANGE',
  'ORLEANS',
  'OSWEGO',
  'OTSEGO',
  'PUTNAM',
  'QUEENS',
  'RENSSELAER',
  'RICHMOND',
  'ROCKLAND',
  'ST LAWRENCE',
  'SARATOGA',
  'SCHENECTADY',
  'SCHOHARIE',
  'SCHUYLER',
  'SENECA',
  'STEUBEN',
  'SUFFOLK',
  'SULLIVAN',
  'TIOGA',
  'TOMPKINS',
  'ULSTER',
  'WARREN',
  'WASHINGTON',
  'WAYNE',
  'WESTCHESTER',
  'WYOMING',
  'YATES',
]);

const NOTICE_MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const WORD_TO_SMALL_INT: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
});

function parseNoticeMonthDayYear(raw: string | null | undefined): IsoDate | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/gu, ' ').trim();
  const ordinalFirst =
    /\b(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+([A-Za-z]{3,9})\.?,?\s*(\d{4})\b/iu.exec(
      cleaned,
    );
  if (ordinalFirst?.[1] && ordinalFirst[2] && ordinalFirst[3]) {
    const month = NOTICE_MONTHS[ordinalFirst[2].toLowerCase()];
    const day = Number(ordinalFirst[1]);
    const year = Number(ordinalFirst[3]);
    if (month && year >= 2020 && year <= 2100 && day >= 1 && day <= 31) {
      const iso = `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
      return isValidIsoDate(iso) ? iso : null;
    }
  }
  const monthFirst = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})\b/iu.exec(
    cleaned,
  );
  if (monthFirst?.[1] && monthFirst[2] && monthFirst[3]) {
    const month = NOTICE_MONTHS[monthFirst[1].toLowerCase()];
    const day = Number(monthFirst[2]);
    const year = Number(monthFirst[3]);
    if (month && year >= 2020 && year <= 2100 && day >= 1 && day <= 31) {
      const iso = `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
      return isValidIsoDate(iso) ? iso : null;
    }
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(cleaned);
  if (slash?.[1] && slash[2] && slash[3]) {
    const iso = `${slash[3]}-${String(Number(slash[1])).padStart(2, '0')}-${String(Number(slash[2])).padStart(2, '0')}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return null;
}

function parseNoticeTimeTo24Hour(raw: string | null | undefined): string | null {
  if (!raw) return null;
  if (/\bnoon\b/iu.test(raw)) return '12:00';
  if (/\bmidnight\b/iu.test(raw)) return '23:59';
  const m = /(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/iu.exec(raw);
  if (!m?.[1] || !m[3]) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3].toLowerCase().replace(/\./gu, '');
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (meridiem === 'pm' && hour !== 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function repairLineBreakHyphens(raw: string): string {
  return raw.replace(/([A-Za-z]{2,})-\s+([a-z]{2,})/gu, '$1$2');
}

function normalizeNyCountyName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .toUpperCase()
    .replace(/\bCOUNT(?:Y|IES)\b/gu, '')
    .replace(/\bST\.\s*/gu, 'ST ')
    .replace(/\bSAINT\s+/gu, 'ST ')
    .replace(/[^A-Z ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return NY_COUNTIES.has(cleaned) ? cleaned : null;
}

function extractNyCountyFromText(text: string): string | null {
  for (const m of text.matchAll(/\b([A-Za-z. ]{3,28})\s+County\b/giu)) {
    const words = (m[1] ?? '').trim().split(/\s+/u).filter(Boolean);
    for (const k of [2, 1]) {
      const candidate = normalizeNyCountyName(words.slice(-k).join(' '));
      if (candidate !== null) return candidate;
    }
  }
  for (const m of text.matchAll(/\bCounty\s+of\s+([A-Za-z. ]{3,24})\b/giu)) {
    const words = (m[1] ?? '').trim().split(/\s+/u).filter(Boolean);
    for (const k of [2, 1]) {
      const candidate = normalizeNyCountyName(words.slice(0, k).join(' '));
      if (candidate !== null) return candidate;
    }
  }
  return null;
}

const NY_FIRE_BOILERPLATE_PREFIX: ReadonlySet<string> = new Set([
  'ANNUAL',
  'ELECTION',
  'ELECTIONS',
  'OF',
  'THE',
  'IN',
  'FOR',
  'TO',
  'A',
  'AN',
  'AT',
  'NOTICE',
  'NOTICES',
  'LEGAL',
  'PUBLIC',
  'COMMISSIONER',
  'COMMISSIONERS',
  'BOARD',
  'QUALIFIED',
  'VOTERS',
  'ELECTORS',
  'RESIDENTS',
  'SECRETARY',
  'DISTRICT',
  'OFFICE',
  'REGULAR',
  'SPECIAL',
  'FIRE',
  'HEREBY',
  'GIVEN',
  'THAT',
  'ON',
  'BY',
  'WITH',
  'IS',
  'WILL',
  'BE',
  'HELD',
]);

function normalizeNyFireDistrictKey(raw: string, dropTrailingOne = false): string {
  let out = raw
    .toUpperCase()
    .replace(/\bJOINT\b/gu, ' ')
    .replace(/\bNO\.?\s*/gu, '')
    .replace(/#\s*/gu, '')
    .replace(/\bMT\.?\s+/gu, 'MOUNT ')
    .replace(/\bST\.?\s+/gu, 'SAINT ')
    .replace(/\bFIRE\s+AND\s+WATER\s+DISTR?I?C?T\b/gu, 'FIRE DISTRICT')
    .replace(/\bFIRE\s+DISTR?I?C?T\b/gu, 'FIRE DISTRICT')
    .replace(/\bFIRE\s+DIST\.?\b/gu, 'FIRE DISTRICT')
    .replace(/[^A-Z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (dropTrailingOne) {
    out = out.replace(/ 1$/u, '');
  }
  return out;
}

function stripNyFireBoilerplateLead(phrase: string): string {
  const words = phrase.trim().split(/\s+/u).filter(Boolean);
  let start = 0;
  while (start < words.length - 2) {
    const clean = (words[start] ?? '').toUpperCase().replace(/[^A-Z]/gu, '');
    if (!NY_FIRE_BOILERPLATE_PREFIX.has(clean)) break;
    start += 1;
  }
  return words.slice(start).join(' ');
}

/**
 * Extracts full structured details (district name, county, election date, 5-year vs. unexpired/short
 * seats, Treasurer seat, 25-signature petition vs. written-name ballot access, filing deadline, and
 * closing hour) from a New York Fire District election notice (Town Law §§ 175(1), 176(7)).
 * Never mistakes voter-registration deadlines or Board of Registration hours for candidate filing
 * deadlines, and never extracts winners from pre-election notices.
 */
export function extractNyFireDistrictNoticeDetails(
  rawText: string,
  meta?: { readonly county?: string | null },
): NyFireDistrictNoticeDetails | null {
  const scrubbed = stripNoticePii(unglueNoticeText(repairLineBreakHyphens(rawText)));
  const text = scrubbed.cleaned.replace(/\s+/gu, ' ');
  if (
    !/\bfire(?:\s+and\s+water)?\s+dist(?:rict|\.?)\b/iu.test(text) ||
    !/\b(?:commissioners?|fire\s+district\s+officers?|annual\s+elections?)\b/iu.test(text)
  ) {
    return null;
  }

  const isSpecialElection =
    /\bSPECIAL\s+(?:FIRE\s+DISTRICT\s+)?(?:COMMISSIONER\s+)?ELECTION\b/iu.test(text.slice(0, 350));

  // Extract district name from the notice header/opening lines without stripping geographic prefixes
  const lead = text
    .slice(0, 900)
    .replace(
      /\b(?:ANNUAL|SPECIAL|REGULAR)\s+(?:COMMISSIONERS?\s+)?ELECTION\s+(?:OF\s+(?:THE\s+)?)?/giu,
      ' | ',
    )
    .replace(/\b(?:PURSUANT\s+TO\s+[^,.;|]{1,45}|NOTICE\s+IS\s+HEREBY\s+GIVEN\s+THAT)\b/giu, ' | ');
  const districtMatches = [
    ...lead.matchAll(
      /\b([A-Za-z0-9'.-]+(?:[ \t/-]+(?:of|and|&|[A-Za-z0-9'.-]+)){0,5}[ \t]+Fire(?:\s+and\s+Water)?[ \t]+Dist(?:rict|\.?)(?:[ \t]+(?:No\.?[ \t]*|#[ \t]*)?\d+)?)\b(?!\s+(?:Commissioner|Officer|Treasurer|Secretary|Office)\b)/giu,
    ),
  ];
  let districtName: string | null = null;
  for (const dm of districtMatches) {
    const stripped = stripNyFireBoilerplateLead(dm[1] ?? '');
    if (
      stripped.length >= 10 &&
      !/^(?:fire\s+district|electing\s+|one\s+|any\s+|each\s+|such\s+|said\s+)/iu.test(stripped)
    ) {
      const cleaned = stripped.replace(/^The\s+/iu, '').trim();
      if (districtName === null) {
        districtName = cleaned;
      } else if (
        /[a-z]/u.test(cleaned) &&
        normalizeNyFireDistrictKey(cleaned) === normalizeNyFireDistrictKey(districtName)
      ) {
        // Prefer mixed-case form only when it names the same district as an ALL-CAPS header
        districtName = cleaned;
        break;
      }
    }
  }

  const countyFromText = extractNyCountyFromText(text);
  const countyFromMeta =
    countyFromText === null && meta?.county
      ? (meta.county
          .split(/,|&|\band\b/iu)
          .map((part) => normalizeNyCountyName(part))
          .find((c) => c !== null) ?? null)
      : null;
  const county = countyFromText ?? countyFromMeta;
  const countySource: 'notice_text' | 'metadata' | null =
    countyFromText !== null ? 'notice_text' : countyFromMeta !== null ? 'metadata' : null;

  const electionDateMatch =
    /\b(?:annual\s+(?:commissioner\s+)?election(?:\s+(?:of|in)\s+[^.]{0,80})?|special\s+(?:fire\s+district\s+)?(?:commissioner\s+)?election)\s+(?:will\s+(?:be\s+held|take\s+place)|be\s+held|held|is\s+proposed\s+to\s+be\s+held)[^.]{0,90}?\bon\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(?:the\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of\s+[A-Z][a-z]+,?\s+20\d{2}|[A-Z][a-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/iu.exec(
      text,
    ) ??
    /\b(?:annual\s+election|commissioner\s+election)\b[^.]{0,60}?\bon\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})\b/iu.exec(
      text,
    ) ??
    /\b(?:will\s+(?:be\s+held|take\s+place)|held)\s+on\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?((?:the\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of\s+)?[A-Z][a-z]+(?:\s+\d{1,2}(?:st|nd|rd|th)?)?,?\s+20\d{2})\b/iu.exec(
      text,
    );
  const electionDateRawMatch =
    electionDateMatch !== null
      ? /(?:the\s+\d{1,2}(?:st|nd|rd|th)?\s+day\s+of\s+[A-Z][a-z]+,?\s+20\d{2}|[A-Z][a-z]+\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})/iu.exec(
          electionDateMatch[0],
        )
      : null;
  const electionDateText = electionDateRawMatch?.[0]?.trim() ?? null;
  const electionDate = parseNoticeMonthDayYear(electionDateText);

  const hasFiveYearSeat =
    /\b(?:five|5)\s*(?:\(\s*5\s*\)\s*)?[-\s]*year\s+(?:full\s+)?term|\(\s*5\s*\)\s*five[-\s]*year\s+term|\bterm\s+of\s+(?:five|5)\s*(?:\(\s*5\s*\)\s*)?years?\b/iu.test(
      text,
    );

  const shortTermYearsSet = new Set<number>();
  const shortTermRe =
    /\b(one|two|three|four|[1-4])\s*(?:\(\s*[1-4]\s*\)\s*)?[-\s]*year\s+(?:unexpired\s+|remaining\s+|balance\s+of\s+)?(?:commissioner\s+)?term\b/giu;
  for (const sm of text.matchAll(shortTermRe)) {
    const before = text.slice(Math.max(0, sm.index - 45), sm.index);
    if (/\btreasurer\b/iu.test(before)) continue;
    const rawNum = (sm[1] ?? '').toLowerCase();
    const n = WORD_TO_SMALL_INT[rawNum] ?? Number(rawNum);
    if (Number.isInteger(n) && n >= 1 && n <= 4) {
      shortTermYearsSet.add(n);
    }
  }
  const hasUnexpiredSeat =
    shortTermYearsSet.size > 0 || /\b(?:unexpired|vacant|remaining)\s+term\b/iu.test(text);
  const hasTreasurerSeat =
    /\belecting\b[^.]{0,180}\btreasurer\b|\bfire\s+district\s+treasurer\b[^.]{0,80}\b(?:three|3)\s*(?:\(\s*3\s*\)\s*)?[-\s]*year\b/iu.test(
      text,
    );

  const primaryTermYears = hasFiveYearSeat
    ? 5
    : shortTermYearsSet.size > 0
      ? Math.max(...shortTermYearsSet)
      : null;

  const needs25 =
    /\b(?:25|twenty[-\s]?five)\s*(?:\(\s*25\s*\)\s*)?(?:registered\s+|qualified\s+|resident\s+|valid\s+)?(?:voters|electors|signatures|residents)\b/iu.test(
      text,
    ) ||
    /\bpetition\s+(?:signed|subscribed)\s+by\s+(?:at\s+least\s+|not\s+less\s+than\s+|a\s+minimum\s+of\s+)?(?:25|twenty[-\s]?five)\b/iu.test(
      text,
    ) ||
    /\bminimum\s+of\s+(?:25|twenty[-\s]?five)\s+(?:qualified\s+|registered\s+|resident\s+|valid\s+)?(?:registered\s+)?(?:voters|electors|signatures)\b/iu.test(
      text,
    );
  const needsLetter =
    !needs25 &&
    !/\bpetition\b/iu.test(text.replace(/petition\s+in\s+writing/giu, 'letter in writing')) &&
    (/\b(?:shall\s+have\s+filed|must\s+file|shall\s+file|file|submit|deliver|notify|send|present|give)\s+[^.]{0,100}(?:names?|letter|writing|written\s+(?:request|notice|notification|intent|statement))[^.]{0,100}secretary\b/iu.test(
      text,
    ) ||
      /\bin\s+writing\s+to\s+the\s+(?:fire\s+district\s+)?secretary\b/iu.test(text) ||
      /\bnames?\s+(?:must|shall|should)\s+be\s+(?:filed|submitted|received)\s+[^.]{0,60}secretary\b/iu.test(
        text,
      ));

  let filingDeadlineText: string | null = null;
  let filingClosingTime: string | null = null;
  const clauses = text
    .replace(/\b([ap])\.m\./giu, '$1__m__')
    .replace(
      /\b(PLEASE\s+TAKE\s+FURTHER\s+NOTICE|NOTICE\s+IS\s+HEREBY\s+FURTHER\s+GIVEN)\b/gu,
      '. $1',
    )
    .split(/(?<=[.!?\n])\s+/u)
    .map((s) => s.replace(/([ap])__m__/giu, '$1.m.'));

  for (const clause of clauses) {
    if (
      /\bvoter\s+registration\b|\bregister\s+to\s+vote\b|\bregistered\s+(?:to\s+vote\s+)?with\s+the\s+[^.]{0,35}board\s+of\s+elections\b|\bpersonal\s+registration\b|\bbooks\s+of\s+registration\b|\bboard\s+of\s+registration\b|\bboard\s+of\s+elections\s+[^.]{0,40}\bshall\s+meet\b/iu.test(
        clause,
      )
    ) {
      continue;
    }
    if (
      !/\b(?:petition|nominat|candidat|submit\s+[^.]{0,40}name|fil(?:e|ed|ings?)\s+[^.]{0,40}(?:name|with|by)|secretary|writings?\s+must\s+be)\b/iu.test(
        clause,
      )
    ) {
      continue;
    }
    const noPolls = clause.replace(/\bbetween\s+the\s+hours\s+of\s+[^.,;]{5,50}/giu, '');
    const timeFirst =
      /\b(?:on\s+or\s+before|no\s+later\s+than|not\s+later\s+than|by|prior\s+to|before|received\s+by)\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|noon|midnight)|noon|midnight)\s+(?:on\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(?:the\s+(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s*(\d{1,2})?(?:st|nd|rd|th)?,?\s*(20\d{2})\b/iu.exec(
        noPolls,
      );
    if (timeFirst?.[3] && timeFirst[5]) {
      const day = timeFirst[2] || timeFirst[4];
      if (day) {
        filingDeadlineText = `${timeFirst[3]} ${day}, ${timeFirst[5]}`;
        filingClosingTime = timeFirst[1]?.trim() ?? null;
        break;
      }
    }
    const dateFirst =
      /\b(?:on\s+or\s+before|no\s+later\s+than|not\s+later\s+than|by|prior\s+to|before|received\s+by)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(?:the\s+(\d{1,2})(?:st|nd|rd|th)?\s+day\s+of\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s*(\d{1,2})?(?:st|nd|rd|th)?,?\s*(20\d{2})(?:\s*,?\s*(?:at|by|before)\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|noon|midnight)|noon|midnight))?\b/iu.exec(
        noPolls,
      );
    if (dateFirst?.[2] && dateFirst[4]) {
      const day = dateFirst[1] || dateFirst[3];
      if (day) {
        filingDeadlineText = `${dateFirst[2]} ${day}, ${dateFirst[4]}`;
        filingClosingTime = dateFirst[5]?.trim() ?? null;
        break;
      }
    }
    // Handles "...no later than twenty days before the election, November 18, 2026."
    const trailingDate =
      /\b(?:(?:twenty(?:\s*\(\s*20\s*\))?|20)\s*days\s+(?:prior\s+to|before)\s+[^,.;]{3,35}),\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(20\d{2})(?:\s*,?\s*(?:at|by|before)\s+(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|noon|midnight)|noon|midnight))?\b/iu.exec(
        noPolls,
      );
    if (trailingDate?.[1] && trailingDate[2] && trailingDate[3]) {
      filingDeadlineText = `${trailingDate[1]} ${trailingDate[2]}, ${trailingDate[3]}`;
      filingClosingTime = trailingDate[4]?.trim() ?? null;
      break;
    }
  }

  return {
    districtName,
    county,
    countySource,
    isSpecialElection,
    electionDateText,
    electionDate,
    termYears: primaryTermYears,
    hasFiveYearSeat,
    hasUnexpiredSeat,
    shortOrUnexpiredTermYears: [...shortTermYearsSet].sort((a, b) => a - b),
    hasTreasurerSeat,
    ballotAccess: needs25 ? 'petition_25_signatures' : needsLetter ? 'letter_or_name' : 'unknown',
    filingDeadlineText,
    filingDeadlineDate: parseNoticeMonthDayYear(filingDeadlineText),
    filingClosingTime,
    filingClosingTime24: parseNoticeTimeTo24Hour(filingClosingTime),
    namesWinner: false,
    isHistoricalPatternOnly: true,
    piiTokensStripped: scrubbed.strippedCount,
  };
}

/**
 * Extracts seat term, ballot access requirement (25-signature petition vs written letter/name),
 * and last filing day/hour from a New York Fire District Annual Election notice. Deliberately
 * avoids mistaking voter-registration deadlines for candidate filing deadlines.
 */
export function extractNyFireDistrictNotice(rawText: string): NyFireDistrictNotice | null {
  const details = extractNyFireDistrictNoticeDetails(rawText);
  if (details === null) return null;
  return {
    districtName: details.districtName,
    electionDateText: details.electionDateText,
    termYears: details.termYears,
    ballotAccess: details.ballotAccess,
    filingDeadlineText: details.filingDeadlineText,
    filingClosingTime: details.filingClosingTime,
  };
}

/**
 * Strictly matches a parsed New York fire district annual election notice to a unique Census
 * fire district unit. Never strips geographic prefixes (so "Mt. Marion Fire District" in Ulster
 * County never collides with "Marion Fire District" in Wayne County) and enforces county agreement
 * whenever the notice text names a New York county.
 */
export function matchNyFireDistrictUnit(
  details: NyFireDistrictNoticeDetails | null,
  units: readonly NyFireDistrictCensusUnit[],
): NyFireDistrictMatchResult {
  if (details === null) {
    return {
      matched: false,
      reason: 'not_fire_district_notice',
      districtName: null,
      county: null,
    };
  }
  if (details.isSpecialElection) {
    return {
      matched: false,
      reason: 'special_election_excluded',
      districtName: details.districtName,
      county: details.county,
    };
  }
  if (details.districtName === null || details.districtName.trim() === '') {
    return {
      matched: false,
      reason: 'missing_district_name',
      districtName: null,
      county: details.county,
    };
  }

  const noticeCounty = normalizeNyCountyName(details.county);
  for (const dropOne of [false, true]) {
    const targetNorm = normalizeNyFireDistrictKey(details.districtName, dropOne);
    const candidates = units.filter(
      (u) => normalizeNyFireDistrictKey(u.name, dropOne) === targetNorm,
    );
    if (candidates.length === 0) continue;

    if (candidates.length === 1 && candidates[0] !== undefined) {
      const unitCounty = normalizeNyCountyName(candidates[0].county);
      // Reject cross-county collisions when notice text explicitly names a different NY county.
      if (
        details.countySource === 'notice_text' &&
        noticeCounty !== null &&
        unitCounty !== null &&
        unitCounty !== noticeCounty
      ) {
        return {
          matched: false,
          reason: 'county_conflict',
          districtName: details.districtName,
          county: noticeCounty,
        };
      }
      const scope = normalizeCountyScope('NY', candidates[0].county);
      const countyKey = scope?.countyKey ?? `NY:${slugify(candidates[0].county)}`;
      return {
        matched: true,
        unit: candidates[0],
        countyKey,
        jurisdictionScopeKey: `${countyKey}:${slugify(candidates[0].name)}`,
        details,
      };
    }

    if (noticeCounty !== null) {
      const byCounty = candidates.filter((u) => normalizeNyCountyName(u.county) === noticeCounty);
      if (byCounty.length === 1 && byCounty[0] !== undefined) {
        const scope = normalizeCountyScope('NY', byCounty[0].county);
        const countyKey = scope?.countyKey ?? `NY:${slugify(byCounty[0].county)}`;
        return {
          matched: true,
          unit: byCounty[0],
          countyKey,
          jurisdictionScopeKey: `${countyKey}:${slugify(byCounty[0].name)}`,
          details,
        };
      }
    }

    return {
      matched: false,
      reason: 'ambiguous_census_unit',
      districtName: details.districtName,
      county: noticeCounty,
    };
  }

  return {
    matched: false,
    reason: 'unmatched_census_unit',
    districtName: details.districtName,
    county: noticeCounty,
  };
}

/**
 * Additive-only merge for matched New York fire district notices: failed or empty reads never
 * remove previously confirmed districts, terms, ballot-access rules, or closing hours.
 */
export function mergeNyFireDistrictNotices(
  previous: readonly MatchedNyFireDistrictNotice[],
  incoming: readonly MatchedNyFireDistrictNotice[] | null,
): readonly MatchedNyFireDistrictNotice[] {
  if (incoming === null || incoming.length === 0) return previous;
  const byId = new Map<string, MatchedNyFireDistrictNotice>();
  for (const row of previous) {
    byId.set(row.unit.censusId, row);
  }
  for (const row of incoming) {
    const existing = byId.get(row.unit.censusId);
    if (existing === undefined) {
      byId.set(row.unit.censusId, row);
      continue;
    }
    const mergedShortYears = [
      ...new Set([
        ...existing.details.shortOrUnexpiredTermYears,
        ...row.details.shortOrUnexpiredTermYears,
      ]),
    ].sort((a, b) => a - b);
    byId.set(row.unit.censusId, {
      ...existing,
      details: {
        ...existing.details,
        electionDateText: existing.details.electionDateText ?? row.details.electionDateText,
        electionDate: existing.details.electionDate ?? row.details.electionDate,
        termYears: existing.details.termYears ?? row.details.termYears,
        hasFiveYearSeat: existing.details.hasFiveYearSeat || row.details.hasFiveYearSeat,
        hasUnexpiredSeat: existing.details.hasUnexpiredSeat || row.details.hasUnexpiredSeat,
        shortOrUnexpiredTermYears: mergedShortYears,
        hasTreasurerSeat: existing.details.hasTreasurerSeat || row.details.hasTreasurerSeat,
        ballotAccess:
          existing.details.ballotAccess === 'petition_25_signatures' ||
          row.details.ballotAccess === 'petition_25_signatures'
            ? 'petition_25_signatures'
            : existing.details.ballotAccess !== 'unknown'
              ? existing.details.ballotAccess
              : row.details.ballotAccess,
        filingDeadlineText: existing.details.filingDeadlineText ?? row.details.filingDeadlineText,
        filingDeadlineDate: existing.details.filingDeadlineDate ?? row.details.filingDeadlineDate,
        filingClosingTime: existing.details.filingClosingTime ?? row.details.filingClosingTime,
        filingClosingTime24:
          existing.details.filingClosingTime24 ?? row.details.filingClosingTime24,
        piiTokensStripped: existing.details.piiTokensStripped + row.details.piiTokensStripped,
      },
    });
  }
  return [...byId.values()].sort((a, b) => a.unit.censusId.localeCompare(b.unit.censusId));
}

// --- Minnesota March Township Filing Notices (`mnpublicnotice.com`) ------------------------------

export type MnTownshipAspxQuerySpec = {
  readonly id: string;
  readonly query: string;
  readonly matchType: 'AND' | 'EXACT';
  readonly days: number;
};

/**
 * Verified `www.mnpublicnotice.com` ASPX GridView1 search queries for March township filing
 * notices. Uses list-row previews ONLY — never opens CAPTCHA-gated `Details.aspx` pages.
 */
export const MN_TOWNSHIP_ASPX_QUERIES: readonly MnTownshipAspxQuerySpec[] = Object.freeze([
  { id: 'mn-candidacy', query: 'candidacy', matchType: 'AND', days: 35 },
  { id: 'mn-township-election', query: 'township election', matchType: 'EXACT', days: 35 },
  { id: 'mn-filing-town-office', query: 'filing for town office', matchType: 'EXACT', days: 35 },
  { id: 'mn-township-filing', query: 'township filing', matchType: 'EXACT', days: 35 },
  { id: 'mn-notice-of-filing', query: 'notice of filing', matchType: 'EXACT', days: 35 },
]);

/** All 87 Minnesota counties in normalized uppercase form. */
export const MN_COUNTIES: ReadonlySet<string> = new Set([
  'AITKIN',
  'ANOKA',
  'BECKER',
  'BELTRAMI',
  'BENTON',
  'BIG STONE',
  'BLUE EARTH',
  'BROWN',
  'CARLTON',
  'CARVER',
  'CASS',
  'CHIPPEWA',
  'CHISAGO',
  'CLAY',
  'CLEARWATER',
  'COOK',
  'COTTONWOOD',
  'CROW WING',
  'DAKOTA',
  'DODGE',
  'DOUGLAS',
  'FARIBAULT',
  'FILLMORE',
  'FREEBORN',
  'GOODHUE',
  'GRANT',
  'HENNEPIN',
  'HOUSTON',
  'HUBBARD',
  'ISANTI',
  'ITASCA',
  'JACKSON',
  'KANABEC',
  'KANDIYOHI',
  'KITTSON',
  'KOOCHICHING',
  'LAC QUI PARLE',
  'LAKE',
  'LAKE OF THE WOODS',
  'LE SUEUR',
  'LINCOLN',
  'LYON',
  'MCLEOD',
  'MAHNOMEN',
  'MARSHALL',
  'MARTIN',
  'MEEKER',
  'MILLE LACS',
  'MORRISON',
  'MOWER',
  'MURRAY',
  'NICOLLET',
  'NOBLES',
  'NORMAN',
  'OLMSTED',
  'OTTER TAIL',
  'PENNINGTON',
  'PINE',
  'PIPESTONE',
  'POLK',
  'POPE',
  'RAMSEY',
  'RED LAKE',
  'REDWOOD',
  'RENVILLE',
  'RICE',
  'ROCK',
  'ROSEAU',
  'ST LOUIS',
  'SCOTT',
  'SHERBURNE',
  'SIBLEY',
  'STEARNS',
  'STEELE',
  'STEVENS',
  'SWIFT',
  'TODD',
  'TRAVERSE',
  'WABASHA',
  'WADENA',
  'WASECA',
  'WASHINGTON',
  'WATONWAN',
  'WILKIN',
  'WINONA',
  'WRIGHT',
  'YELLOW MEDICINE',
]);

/**
 * Unambiguous single-county Minnesota newspapers published on `mnpublicnotice.com`.
 * Multi-county papers (e.g. Cambridge/North Branch, St. Cloud Times, Hinckley/Sandstone) are
 * intentionally omitted here unless the notice text itself names the county, preventing false
 * cross-county matches when a neighbor-county newspaper prints a township notice.
 */
export const MN_NEWSPAPER_TO_COUNTY: Readonly<Record<string, string>> = Object.freeze({
  'aitkin independent age': 'AITKIN',
  'albert lea tribune': 'FREEBORN',
  'annandale advocate': 'WRIGHT',
  'arlington enterprise': 'SIBLEY',
  'austin daily herald': 'MOWER',
  'battle lake review': 'OTTER TAIL',
  'becker patriot news': 'SHERBURNE',
  'bemidji pioneer': 'BELTRAMI',
  'the bemidji pioneer': 'BELTRAMI',
  'benton county herald': 'BENTON',
  'brainerd dispatch': 'CROW WING',
  'burnsville/eagan sun thisweek': 'DAKOTA',
  'caledonia argus, the': 'HOUSTON',
  'canby news': 'YELLOW MEDICINE',
  "citizen's advocate (henning)": 'OTTER TAIL',
  'cold spring record': 'STEARNS',
  'cook county news-herald (grand marais)': 'COOK',
  'country messenger (scandia)': 'WASHINGTON',
  'dawson sentinel': 'LAC QUI PARLE',
  'delano herald journal': 'WRIGHT',
  'detroit lakes tribune': 'BECKER',
  'dodge center - claremont - west concord messenger': 'DODGE',
  'duluth news tribune': 'ST LOUIS',
  'echo press (alexandria)': 'DOUGLAS',
  'faribault daily news': 'RICE',
  'farmers independent (bagley)': 'CLEARWATER',
  'fergus falls daily journal': 'OTTER TAIL',
  'frazee vergas forum': 'BECKER',
  'free press, the (mankato)': 'BLUE EARTH',
  'gazette, red lake county': 'RED LAKE',
  'grant county herald (elbow lake)': 'GRANT',
  'hibbing mesabi tribune': 'ST LOUIS',
  'independent news herald (clarissa)': 'TODD',
  'kanabec county times (mora)': 'KANABEC',
  'kasson dodge county independent': 'DODGE',
  'kenyon leader': 'GOODHUE',
  'lake city graphic': 'WABASHA',
  'lakes area review (new london/spicer)': 'KANDIYOHI',
  'lamberton news': 'REDWOOD',
  'lifeenterprise (waterville)': 'LE SUEUR',
  'lonsdale area news-review': 'RICE',
  'mahnomen pioneer': 'MAHNOMEN',
  'martin county star (sherburn)': 'MARTIN',
  'mcleod county chronicle, the (glencoe)': 'MCLEOD',
  'mille lacs messenger (isle)': 'MILLE LACS',
  'minneota mascot': 'LYON',
  'montgomery messenger': 'LE SUEUR',
  'monticello times': 'WRIGHT',
  'morrison county record (little falls)': 'MORRISON',
  'new york mills dispatch': 'OTTER TAIL',
  'news*mirror (hector)': 'RENVILLE',
  'news-record (office in zumbrota)': 'GOODHUE',
  'northfield news': 'RICE',
  "owatonna people's press": 'STEELE',
  'park rapids enterprise': 'HUBBARD',
  'paynesville press, the': 'STEARNS',
  'pelican rapids press': 'OTTER TAIL',
  'perham focus': 'OTTER TAIL',
  'pine city pioneer': 'PINE',
  'pine knot news (cloquet)': 'CARLTON',
  'pineandlakes echo journal (pequot lakes)': 'CROW WING',
  'pope county tribune (glenwood)': 'POPE',
  'post-bulletin (rochester)': 'OLMSTED',
  'princeton union-times': 'MILLE LACS',
  'proctor journal': 'ST LOUIS',
  'renville county register': 'RENVILLE',
  'review messenger, the (sebeka)': 'WADENA',
  'roseau times-region': 'ROSEAU',
  'saint paul pioneer press': 'RAMSEY',
  'sauk centre herald': 'STEARNS',
  'sleepy eye herald-dispatch': 'BROWN',
  'standard-gazette & messenger (fairfax)': 'RENVILLE',
  'star post, the (albany/melrose)': 'STEARNS',
  'thirteen towns, the (fosston)': 'POLK',
  'tower/ely/cook/orr timberjay': 'ST LOUIS',
  'verndale sun': 'WADENA',
  'voyageur press, the (mcgregor)': 'AITKIN',
  'wadena pioneer journal': 'WADENA',
  'west central tribune (willmar)': 'KANDIYOHI',
  'westbrook sentinel/tribune': 'COTTONWOOD',
  'western guard, the (madison)': 'LAC QUI PARLE',
  'wright county journal-press (buffalo)': 'WRIGHT',
});

export type MnTownshipCensusUnit = {
  readonly censusId: string;
  readonly name: string;
  readonly county: string;
};

export type MnTownshipSeatOffice = 'Supervisor' | 'Clerk' | 'Treasurer' | 'Clerk-Treasurer';

export type MnTownshipSeatUp = {
  readonly office: MnTownshipSeatOffice;
  readonly seatCount: number;
  readonly seatLabel: string | null;
  readonly termYears: number | null;
  readonly isShortTerm: boolean;
};

export type MnTownshipFilingNoticeInput = {
  readonly noticeId?: string | null;
  readonly newspaper?: string | null;
  readonly countyHint?: string | null;
  readonly townshipHint?: string | null;
  readonly publishedDate?: IsoDate | null;
  readonly text: string;
  readonly sourceUrl?: string | null;
};

export type MnTownshipDateConflict = {
  readonly field: 'election_date' | 'filing_open_date' | 'filing_close_date';
  readonly values: readonly IsoDate[];
};

export type MnTownshipSeatConflict = {
  readonly kind: 'term_conflict' | 'seat_count_change';
  readonly office: MnTownshipSeatOffice;
  readonly seatLabel: string | null;
  readonly details: string;
};

export type MnTownshipCanvassOrder = 'immediate' | 'before_annual_meeting' | 'after_annual_meeting';

export type MnTownshipFilingNotice = {
  readonly townshipName: string;
  readonly county: string | null;
  readonly countySource: 'notice_text' | 'metadata' | 'newspaper' | null;
  readonly electionDate: IsoDate | null;
  /** Statutory second Tuesday in March for `targetElectionYear` (Minn. Stat. § 205.075, subd. 1). */
  readonly statutoryElectionDate: IsoDate;
  readonly filingOpenDate: IsoDate | null;
  readonly filingOpenTime24?: string | null;
  readonly filingCloseDate: IsoDate | null;
  readonly filingCloseTime24?: string | null;
  readonly withdrawalDeadlineDate?: IsoDate | null;
  readonly withdrawalDeadlineTime24?: string | null;
  readonly filingFeeUsd?: number | null;
  readonly weatherContingencyDate?: IsoDate | null;
  readonly canvassOrder?: MnTownshipCanvassOrder | null;
  /** Statutory filing open date, 70 days prior (Minn. Stat. § 205.13, subd. 1a). */
  readonly statutoryFilingOpenDate: IsoDate;
  /** Statutory filing close date, 56 days prior (Minn. Stat. § 205.13, subd. 1a). */
  readonly statutoryFilingCloseDate: IsoDate;
  readonly hasPrintedDates?: boolean;
  readonly printedDatesMatchStatute: boolean;
  readonly dateHoldReasons?: readonly string[];
  readonly seats: readonly MnTownshipSeatUp[];
  /** Sanitized institutional filing place (`Town Clerk`, `Town Hall`, `County Auditor`) — never a home address. */
  readonly placeToFile: string | null;
  readonly filingHours: string | null;
  readonly newspaper: string | null;
  readonly publishedDate: IsoDate | null;
  readonly noticeId: string | null;
  readonly sourceUrl: string | null;
  readonly piiTokensStripped: number;
  readonly dateConflicts?: readonly MnTownshipDateConflict[];
  readonly seatConflicts?: readonly MnTownshipSeatConflict[];
  readonly bodyDigests?: readonly string[];
};

export type MnTownshipMatchResult =
  | {
      readonly matched: true;
      readonly unit: MnTownshipCensusUnit;
      readonly countyKey: string;
      readonly jurisdictionScopeKey: string;
      readonly notice: MnTownshipFilingNotice;
    }
  | {
      readonly matched: false;
      readonly reason:
        | 'not_township_filing_notice'
        | 'missing_county_disambiguation'
        | 'unmatched_census_unit'
        | 'ambiguous_census_unit';
      readonly townshipName: string | null;
      readonly county: string | null;
    };

export type MatchedMnTownshipFilingNotice = Extract<MnTownshipMatchResult, { matched: true }>;

/** Second Tuesday in March (Minn. Stat. § 205.075, subd. 1). For 2027, returns `'2027-03-09'`. */
export function mnTownshipMarchElectionDate(year: number): IsoDate {
  const mar1 = new Date(Date.UTC(year, 2, 1));
  const dow = mar1.getUTCDay(); // 0=Sun, 2=Tue
  const firstTue = dow <= 2 ? 1 + (2 - dow) : 1 + (9 - dow);
  const secondTue = firstTue + 7;
  return `${String(year)}-03-${String(secondTue).padStart(2, '0')}`;
}

/**
 * Minnesota March town filing period (Minn. Stat. § 205.13, subd. 1a): opens 70 days before and
 * closes 56 days before the March town general election (`2026-12-29` to `2027-01-12` for 2027).
 */
export function mnTownshipMarchFilingWindow(electionDate: IsoDate): {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
} {
  const ms = Date.parse(`${electionDate}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) {
    throw new RangeError(`Invalid Minnesota election ISO date: ${electionDate}`);
  }
  const dayMs = 86_400_000;
  return {
    opensOn: new Date(ms - 70 * dayMs).toISOString().slice(0, 10),
    closesOn: new Date(ms - 56 * dayMs).toISOString().slice(0, 10),
  };
}

/** Normalizes a Minnesota county label against the official 87-county list. */
export function normalizeMnCountyName(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .toUpperCase()
    .replace(/\bCOUNT(?:Y|IES)\b/gu, '')
    .replace(/\bST\.\s*/gu, 'ST ')
    .replace(/\bSAINT\s+/gu, 'ST ')
    .replace(/[^A-Z ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return MN_COUNTIES.has(cleaned) ? cleaned : null;
}

/** Normalizes a Minnesota township name for exact county-scoped matching. */
export function normalizeMnTownshipName(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/^TOWN\s+OF\s+/u, '')
    .replace(/\b(?:TOWNSHIP|TWP\.?|TOWN)\b/gu, '')
    .replace(/\bMT\.?\s+/gu, 'MOUNT ')
    .replace(/\bST\.?\s+/gu, 'ST ')
    .replace(/\bSAINT\s+/gu, 'ST ')
    .replace(/[^A-Z0-9]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Infers a Minnesota county from an unambiguous single-county newspaper title, or returns null. */
export function inferMnCountyFromNewspaper(newspaper: string | null | undefined): string | null {
  if (!newspaper) return null;
  const key = newspaper.replace(/\s+/gu, ' ').trim().toLowerCase();
  const mapped = MN_NEWSPAPER_TO_COUNTY[key];
  if (mapped !== undefined) return mapped;
  // Also recognize explicit single-county titles like "Dakota County Tribune", skipping multi-county titles.
  if (/\b(?:isanti-chisago|tri-county|north\s+pine)\b/iu.test(key)) return null;
  const countyMatch = /\b([A-Za-z. ]{3,24})\s+County\b/iu.exec(newspaper);
  if (countyMatch?.[1]) {
    const words = countyMatch[1].trim().split(/\s+/u).filter(Boolean);
    for (const k of [3, 2, 1]) {
      const candidate = normalizeMnCountyName(words.slice(-k).join(' '));
      if (candidate !== null) return candidate;
    }
  }
  return null;
}

function extractMnCountyFromText(text: string): string | null {
  for (const m of text.matchAll(/\bCounty\s+of\s+([A-Za-z. ]{3,26})\b/giu)) {
    const words = (m[1] ?? '').trim().split(/\s+/u).filter(Boolean);
    for (const k of [3, 2, 1]) {
      const candidate = normalizeMnCountyName(words.slice(0, k).join(' '));
      if (candidate !== null) return candidate;
    }
  }
  for (const m of text.matchAll(/\b([A-Za-z. ]{3,26})\s+County\b/giu)) {
    const words = (m[1] ?? '').trim().split(/\s+/u).filter(Boolean);
    for (const k of [3, 2, 1]) {
      const candidate = normalizeMnCountyName(words.slice(-k).join(' '));
      if (candidate !== null) return candidate;
    }
  }
  return null;
}

const MN_NON_ELECTION_RE =
  /\b(?:mortgage\s+foreclosure|notice\s+of\s+mortgage|sheriff['’]?s\s+sale|deed\s+of\s+trust|probate\s+court|letters\s+testamentary|estate\s+of|sealed\s+bids?|advertisement\s+for\s+bids?)\b/iu;

const MN_TOWNSHIP_FILING_SIGNAL_RE =
  /\b(?:aff?i[cd]avits?\s+of\s+candidacy|annual\s+filing|filing\s+(?:notice|for\s+(?:town(?:ship)?\s+)?offic(?:e|ers?)|period|dates?)|notice\s+of\s+(?:filing|expiration\s+of\s+office)|expiration\s+of\s+(?:town(?:ship)?\s+)?offices?|candidacy\s+for\s+town|offices?\s+to\s+be\s+elected|town(?:ship)?\s+election|candidate\s+affidavits?)\b/iu;

const MN_HOME_PII_RE =
  /\bat\s+(?:the\s+)?(?:(?:town|township)\s+)?(?:clerk['’]s|her|his)\s+home(?:(?!(?:,\s*)?\b(?:from|between|starting|beginning|opening|for\s+the\s+following|filing\s+period)\b)[^.;\n]){0,90}/giu;

const MN_TOWNSHIP_PREFIX_STOP: ReadonlySet<string> = new Set([
  'OF',
  'FOR',
  'IN',
  'THE',
  'A',
  'AN',
  'TO',
  'NOTICE',
  'NOTICES',
  'FILING',
  'ELECTION',
  'ANNUAL',
  'MARCH',
  'CANDIDACY',
  'AFFIDAVITS',
  'AFFIDAVIT',
  'DATES',
  'RESIDENTS',
  'VOTERS',
  'QUALIFIED',
  'PUBLIC',
  'LEGAL',
  'CLERK',
  'OFFICE',
  'OFFICES',
  'EXPIRATION',
  'BE',
  'ELECTED',
  'FOLLOWING',
  'HAVE',
  'LIVED',
  'RESIDENCY',
]);

const MN_TOWNSHIP_NOISE_PREFIX_RE =
  /^(?:(?:clerk\s+of|be\s+elected(?:\s+(?:in|for|of))?|following|have\s+lived\s+in|residency\s+in)\s+)+/iu;

const MN_INVALID_TOWNSHIP_NAMES: ReadonlySet<string> = new Set([
  'THE',
  'A',
  'AN',
  'FOR',
  'OF',
  'IN',
  'TO',
  'ON',
  'AT',
  'BY',
  'WITH',
  'FROM',
  'AND',
  'OR',
  'ALL',
  'ANY',
  'ARE',
  'OUR',
  'YOUR',
  'THIS',
  'SUCH',
  'SAID',
  'MARCH',
  'ANNUAL',
  'REGULAR',
  'GENERAL',
  'TOWNSHIP',
  'TOWN',
  'MUNICIPAL',
  'LOCAL',
  'EACH',
  'EVERY',
  'QUALIFIED',
  'RESIDENTS',
  'VOTERS',
  'FILING',
  'ELECTION',
  'CANDIDACY',
  'AFFIDAVITS',
  'NOTICE',
]);

function extractMnTownshipName(text: string): string | null {
  const unglued = text
    .replace(/([a-z])Township\b/gu, '$1 Township')
    .replace(/\/{3,}/gu, ' ')
    .replace(/\bCity:\s*County:\s*/giu, '');

  const candidates: string[] = [];
  for (const m of unglued.matchAll(
    /\b([A-Za-z][A-Za-z'.-]*(?:[ \t]+[A-Za-z][A-Za-z'.-]*){0,3})[ \t]+Township\b/giu,
  )) {
    const raw = (m[1] ?? '').trim().replace(MN_TOWNSHIP_NOISE_PREFIX_RE, '');
    const words = raw.split(/\s+/u).filter(Boolean);
    let start = 0;
    while (start < words.length - 1) {
      const upper = (words[start] ?? '').toUpperCase().replace(/[^A-Z]/gu, '');
      if (!MN_TOWNSHIP_PREFIX_STOP.has(upper)) break;
      start += 1;
    }
    const trimmed = words
      .slice(start)
      .join(' ')
      .trim()
      .replace(MN_TOWNSHIP_NOISE_PREFIX_RE, '')
      .trim();
    const norm = normalizeMnTownshipName(trimmed);
    if (norm.length >= 2 && !MN_INVALID_TOWNSHIP_NAMES.has(norm)) {
      candidates.push(toTitleCase(trimmed));
    }
  }
  if (candidates.length > 0 && candidates[0] !== undefined) {
    return `${candidates[0]} Township`;
  }

  const townOf =
    /\b(?:Town|Township)\s+of\s+([A-Z][A-Za-z'.-]+(?:[ \t]+[A-Z][A-Za-z'.-]+){0,2})(?=\s*(?:,|;|\.|County|State|Stats|Minnesota|MN|\bwill\b|\bnotice\b|\bfiling\b|\belection\b|\bon\b|$))/u.exec(
      unglued,
    );
  if (townOf?.[1]) {
    const cleanedTownOf = townOf[1].trim().replace(MN_TOWNSHIP_NOISE_PREFIX_RE, '').trim();
    const norm = normalizeMnTownshipName(cleanedTownOf);
    if (norm.length >= 2 && !MN_INVALID_TOWNSHIP_NAMES.has(norm)) {
      return `${toTitleCase(cleanedTownOf)} Township`;
    }
  }
  return null;
}

const MN_WEEKDAY_TO_NUM: Readonly<Record<string, number>> = {
  sunday: 0,
  sun: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  wed: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
  sat: 6,
};

function parseMnClockTime24(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/gu, ' ').trim().toLowerCase();
  if (cleaned === 'noon' || cleaned === '12 noon') return '12:00';
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)$/u.exec(cleaned);
  if (!m?.[1] || !m[3]) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  if (!Number.isInteger(hour) || hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  const isPm = m[3].startsWith('p');
  if (isPm && hour < 12) hour += 12;
  if (!isPm && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function hasWeekdayCalendarMismatch(
  weekdayToken: string | undefined,
  isoDate: IsoDate | null,
): boolean {
  if (!weekdayToken || !isoDate) return false;
  const expected = MN_WEEKDAY_TO_NUM[weekdayToken.replace(/[.,\s]+/gu, '').toLowerCase()];
  if (expected === undefined) return false;
  const ms = Date.parse(`${isoDate}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).getUTCDay() !== expected;
}

/**
 * Isolates the local township filing/election block from whole municipal webpages so unrelated
 * board meeting calendars or federal/congressional special-election blocks (e.g., Cokato's
 * January 4 board meeting / federal special election or Homer's March 9 board calendar) do not
 * pollute township election dates or open-seat extraction.
 */
export function isolateMnTownshipNoticeBlock(rawText: string): string {
  const blocks = rawText
    .split(/\r?\n\s*\r?\n/u)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length <= 1) return rawText;

  const isUnrelatedBlock = (b: string): boolean => {
    const hasTownFilingSignal =
      /\b(?:aff?i[cd]avits?\s+of\s+candidacy|notice\s+of\s+(?:filing|expiration)|filing\s+(?:period|for\s+(?:town(?:ship)?\s+)?office|opens?|closes?)|town(?:ship)?\s+(?:general\s+)?election|annual\s+town(?:ship)?\s+election|board\s+of\s+canvass|supervisor|treasurer|clerk\s*\/\s*treasurer)\b/iu.test(
        b,
      );
    if (hasTownFilingSignal) return false;
    return /\b(?:federal\s+special|congressional|u\.?s\.?\s+(?:house|senate|representative)|regular\s+board\s+meeting|monthly\s+board\s+meeting|town\s+board\s+meets|board\s+meeting\s+(?:calendar|schedule)|transfer\s+station|minutes\s+archive)\b/iu.test(
      b,
    );
  };

  const kept = blocks.filter((b) => !isUnrelatedBlock(b));
  return kept.length > 0 ? kept.join('\n\n') : rawText;
}

function extractMnTownshipSeats(text: string): readonly MnTownshipSeatUp[] {
  const seats: MnTownshipSeatUp[] = [];
  const seen = new Set<string>();
  const addSeat = (seat: MnTownshipSeatUp): void => {
    const key = `${seat.office}|${seat.seatLabel ?? ''}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`;
    if (seen.has(key)) return;
    seen.add(key);
    seats.push(seat);
  };

  // Strip narrative board-composition sentences (e.g., "The town board consists of three supervisors")
  // so they never inflate advertised openings (such as Palmer Township's 1 opening).
  const withoutComposition = text
    .replace(
      /\b(?:the\s+)?(?:town(?:ship)?\s+)?board\s+(?:consists\s+of|is\s+composed\s+of|has)\s+(?:three|five|3|5)\s+supervisors?\b[^.;\n]*/giu,
      ' ',
    )
    .replace(/\b(?:three|five)[-\s]+member\s+(?:town(?:ship)?\s+)?board\b/giu, ' ');

  // Split into role-bounded clauses so a term length on Treasurer (e.g. "2-year term") can NEVER
  // bleed onto the preceding Supervisor (Glenwood / Moose Lake bug) and combined "Clerk/Treasurer"
  // stays a single contest (Isle Harbor).
  const clauses = withoutComposition
    .split(
      /\r?\n|[;•·|]|(?<=\.)\s+(?=[A-Z0-9])|\b(?:and\s+)(?=(?:one|two|three|[1-3])(?:\s*\(\s*\d\s*\))?\s+(?:town(?:ship)?\s+)?(?:clerk\s*(?:\/|-|and|&)\s*treasurer|supervisors?|treasurer|clerk)\b)|,\s*(?=(?:one|two|three|[1-3])(?:\s*\(\s*\d\s*\))?\s+(?:town(?:ship)?\s+)?(?:clerk\s*(?:\/|-|and|&)\s*treasurer|supervisors?|treasurer|clerk)\b)/giu,
    )
    .map((c) => c.trim())
    .filter(Boolean);

  const seatRe =
    /\b(?:(?<count>one|two|three|[1-3])\s*(?:\(\s*\d\s*\)\s*)?)?(?:town(?:ship)?\s+)?(?<role>clerk\s*(?:\/|-|&|\band\b)\s*treasurer|supervisors?|treasurer|clerk)\b(?:\s*[,:\-–—]?\s*(?:(?<explicitSeat>seat|position|pos\.?|office)\s*#?\s*)?(?:["'“”‘’]\s*(?<labelQ>[A-E]|[1-5])\s*["'“”‘’]|\(\s*(?<labelP>[A-E]|[1-5])\s*\)|(?<labelExplicit>[A-E]|[1-5])\b(?!\s*(?:[-\s]*(?:years?|yrs?)\b|\(\s*\d\s*\)\s*[-\s]*years?\b))))?/giu;

  const termForwardRe =
    /(?:\(\s*)?(?<term>one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\)\s*)?[-\s]*years?\s*(?<unexp>unexpired\s+|short\s+|remaining\s+|partial\s+)?(?:term\b)?|\bterm\s+of\s+(?<termOf>one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\)\s*)?years?\b|\b(?<unexpOnly>unexpired|short|remaining|partial)\s+term(?:\s+(?:of\s+(?<termUnexp>one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\)\s*)?years?|(?:ending|through|to)\s+[A-Za-z]+\s+20\d{2}))?/iu;

  const nextOfficeRe =
    /\b(?:clerk\s*(?:\/|-|&|\band\b)\s*treasurer|supervisors?|treasurer|clerk)\b/iu;

  for (const clause of clauses) {
    // Skip non-filing clauses mentioning current board contacts or election judges.
    if (
      /\b(?:board\s+members?\s+are|current\s+(?:officers|board)|contact\s+the\s+(?:town\s+)?clerk)\b/iu.test(
        clause,
      )
    ) {
      continue;
    }

    for (const m of clause.matchAll(seatRe)) {
      const rawRole = (m.groups?.['role'] ?? '').toLowerCase();
      const idx = m.index;
      const before = clause.slice(Math.max(0, idx - 48), idx).toLowerCase();
      const afterFull = clause.slice(idx + m[0].length);

      // Skip filing-place mentions like "filed with the Town Clerk" or "at the Clerk's office".
      if (
        /clerk/u.test(rawRole) &&
        !/clerk\s*(?:\/|-|&|\band\b)\s*treasurer/u.test(rawRole) &&
        /\b(?:with\s+(?:the\s+)?(?:town(?:ship)?\s+)?|office\s+of\s+(?:the\s+)?|contact\s+(?:the\s+)?|at\s+(?:the\s+)?|to\s+(?:the\s+)?|call\s+(?:the\s+)?|from\s+(?:the\s+)?)$/u.test(
          before,
        )
      ) {
        continue;
      }
      const afterRole = clause.slice(idx, idx + m[0].length + 24).toLowerCase();
      if (/clerk/u.test(rawRole) && /^clerk['’]s\s+(?:home|office|phone|email)/u.test(afterRole)) {
        continue;
      }
      if (/\b(?:deputy|assistant|appointed)\s*$/u.test(before)) {
        continue;
      }

      // Bound the term scan strictly BEFORE any subsequent office keyword in the same clause!
      const nextOfficeHit = nextOfficeRe.exec(afterFull);
      const localTail =
        nextOfficeHit !== null ? afterFull.slice(0, nextOfficeHit.index) : afterFull.slice(0, 75);
      // Also check a short preceding modifier like "3-year Supervisor" or "one-year partial Supervisor"
      const termMatch = termForwardRe.exec(localTail) ?? termForwardRe.exec(before.slice(-30));

      const rawCount = m.groups?.['count']?.toLowerCase();
      const seatCount = rawCount ? (WORD_TO_SMALL_INT[rawCount] ?? Number(rawCount)) : 1;
      const rawTerm = (
        termMatch?.groups?.['term'] ??
        termMatch?.groups?.['termOf'] ??
        termMatch?.groups?.['termUnexp']
      )?.toLowerCase();
      const termYears = rawTerm ? (WORD_TO_SMALL_INT[rawTerm] ?? Number(rawTerm)) : null;
      const hasExplicitUnexpired = Boolean(
        termMatch?.groups?.['unexp'] || termMatch?.groups?.['unexpOnly'],
      );

      const hasExplicitSeatToken = m.groups?.['explicitSeat'] !== undefined;
      const rawBareLabel = m.groups?.['labelExplicit'];
      // Only accept a bare numeric label when explicitly introduced by Seat/Position/Pos. (or
      // quoted/parenthesized), NEVER from an adjacent "3-year" / "2 year" duration!
      const rawLabel =
        m.groups?.['labelQ'] ??
        m.groups?.['labelP'] ??
        (rawBareLabel !== undefined && (hasExplicitSeatToken || /^[A-E]$/u.test(rawBareLabel))
          ? rawBareLabel
          : undefined);

      // Avoid matching generic prose like "Clerk or Treasurer" without a seat/term/count/context qualifier.
      if (
        termYears === null &&
        !hasExplicitUnexpired &&
        rawCount === undefined &&
        rawLabel === undefined &&
        !/\b(?:positions?\s+of|offices?\s+(?:of|open\s+are|to\s+be\s+elected)|elect(?:ing|ed)?\s+(?:a\s+)?)\b/iu.test(
          before,
        ) &&
        !/\b(?:to\s+be\s+elected|for\s+election|is\s+open|up\s+for\s+election)\b/iu.test(localTail)
      ) {
        continue;
      }

      let office: MnTownshipSeatOffice;
      if (/clerk\s*(?:\/|-|&|\band\b)\s*treasurer/u.test(rawRole)) office = 'Clerk-Treasurer';
      else if (/supervisor/u.test(rawRole)) office = 'Supervisor';
      else if (/treasurer/u.test(rawRole)) office = 'Treasurer';
      else office = 'Clerk';

      // Under Minn. Stat. § 367.03, regular March town terms are 3 years for Supervisor and 2 years
      // for Clerk/Treasurer (so a 1- or 2-year Supervisor term or 1-year Clerk/Treasurer term is a short term).
      const isShortTerm =
        hasExplicitUnexpired ||
        (office === 'Supervisor' && termYears !== null && termYears < 3) ||
        (office !== 'Supervisor' && termYears !== null && termYears < 2);

      const seatLabel = rawLabel !== undefined ? `Seat ${rawLabel.toUpperCase()}` : null;
      addSeat({
        office,
        seatCount: Number.isInteger(seatCount) && seatCount >= 1 ? seatCount : 1,
        seatLabel,
        termYears: termYears !== null && Number.isInteger(termYears) ? termYears : null,
        isShortTerm,
      });
    }
  }

  return seats;
}

function extractMnWithdrawalDeadline(text: string): {
  readonly withdrawalDeadlineDate: IsoDate | null;
  readonly withdrawalDeadlineTime24: string | null;
} {
  const dateTok = '([A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*20\\d{2})';
  const timeTok = '(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?)|noon)';
  const patterns = [
    new RegExp(
      `\\b(?:withdraw(?:al|s|n)?|last\\s+day\\s+to\\s+withdraw)[^.;\\n]{0,80}?\\b(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${dateTok}(?:[^.;\\n]{0,35}?(?:at|by|until)\\s+${timeTok})?`,
      'iu',
    ),
    new RegExp(
      `\\b(?:withdraw(?:al|s|n)?|last\\s+day\\s+to\\s+withdraw)[^.;\\n]{0,60}?(?:at|by|until)\\s+${timeTok}[^.;\\n]{0,30}?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${dateTok}`,
      'iu',
    ),
  ];

  const m1 = patterns[0]?.exec(text);
  if (m1?.[1]) {
    return {
      withdrawalDeadlineDate: parseNoticeMonthDayYear(m1[1]),
      withdrawalDeadlineTime24: parseMnClockTime24(m1[2]),
    };
  }
  const m2 = patterns[1]?.exec(text);
  if (m2?.[2]) {
    return {
      withdrawalDeadlineDate: parseNoticeMonthDayYear(m2[2]),
      withdrawalDeadlineTime24: parseMnClockTime24(m2[1]),
    };
  }
  return { withdrawalDeadlineDate: null, withdrawalDeadlineTime24: null };
}

function extractMnCanvassOrder(text: string): MnTownshipCanvassOrder | null {
  if (
    /\bcanvass(?:es|ing)?\s+(?:immediately|right\s+after\s+(?:the\s+)?(?:polls|tally))\b/iu.test(
      text,
    ) ||
    /\bimmediate\s+canvass\b/iu.test(text)
  ) {
    return 'immediate';
  }
  if (/\bcanvass[^.;\n]{0,60}?\bbefore\s+(?:the\s+)?annual\s+(?:town\s+)?meeting\b/iu.test(text)) {
    return 'before_annual_meeting';
  }
  if (/\bcanvass[^.;\n]{0,60}?\bafter\s+(?:the\s+)?annual\s+(?:town\s+)?meeting\b/iu.test(text)) {
    return 'after_annual_meeting';
  }
  return null;
}

function extractMnFilingFeeUsd(text: string): number | null {
  const m =
    /\b(?:filing\s+fee|fee\s+(?:for\s+filing|of|is))\s*(?:is|of|:)?\s*\$\s*(\d+(?:\.\d{2})?)\b|\$\s*(\d+(?:\.\d{2})?)\s*(?:filing\s+fee|non-?refundable\s+fee)\b/iu.exec(
      text,
    );
  const raw = m?.[1] ?? m?.[2];
  if (!raw) return null;
  const val = Number(raw);
  return Number.isFinite(val) ? val : null;
}

function extractMnPlaceToFile(text: string): {
  readonly placeToFile: string | null;
  readonly filingHours: string | null;
} {
  let placeToFile: string | null = null;
  if (/\bcounty\s+auditor\b/iu.test(text) && /\b(?:file|filed|filing)\b/iu.test(text)) {
    placeToFile = 'County Auditor';
  } else if (/\btown(?:ship)?\s+hall\b/iu.test(text)) {
    placeToFile = 'Town Hall';
  } else if (
    /\b(?:filed|file|accept(?:ed)?)\s+[^.;\n]{0,30}\b(?:with\s+(?:the\s+)?)?(?:town(?:ship)?\s+)?clerk\b/iu.test(
      text,
    )
  ) {
    placeToFile = 'Town Clerk';
  }

  const hoursMatch =
    /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|am|pm)\s*(?:to|-|–|through|and)\s*(?:\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|am|pm)|noon))/iu.exec(
      text,
    );
  const filingHours = hoursMatch?.[1]?.replace(/\s+/gu, ' ').trim() ?? null;
  return { placeToFile, filingHours };
}

/**
 * Parses one Minnesota March township filing notice (`mnpublicnotice.com` ASPX preview or Column
 * notice). Strips residential home-address/phone/email PII in memory, extracts county from notice
 * text BEFORE falling back to newspaper metadata, extracts seats/terms/short terms, and checks
 * printed filing dates against Minn. Stat. § 205.13, subd. 1a (2026-12-29 to 2027-01-12 for the
 * March 9, 2027 town election).
 */
export function extractMnTownshipFilingNotice(
  input: MnTownshipFilingNoticeInput,
  opts: {
    readonly targetElectionYear?: number;
    readonly allowFutureCycle?: boolean;
  } = {},
): MnTownshipFilingNotice | null {
  const targetYear = opts.targetElectionYear ?? 2027;
  const statutoryElectionDate = mnTownshipMarchElectionDate(targetYear);
  const statutoryWindow = mnTownshipMarchFilingWindow(statutoryElectionDate);

  const isolatedRaw = isolateMnTownshipNoticeBlock(input.text);
  const scrubbed = stripNoticePii(isolatedRaw);
  let homeStripped = 0;
  const withoutHome = scrubbed.cleaned.replace(MN_HOME_PII_RE, () => {
    homeStripped += 1;
    return ' at the Town Clerk office ';
  });
  const cleaned = withoutHome.replace(/\s+/gu, ' ').trim();
  const piiTokensStripped = homeStripped + scrubbed.strippedCount;

  if (MN_NON_ELECTION_RE.test(cleaned) || !MN_TOWNSHIP_FILING_SIGNAL_RE.test(cleaned)) {
    return null;
  }

  const hintedTownship =
    input.townshipHint && normalizeMnTownshipName(input.townshipHint).length >= 2
      ? `${toTitleCase(normalizeMnTownshipName(input.townshipHint))} Township`
      : null;
  const townshipName = extractMnTownshipName(cleaned) ?? hintedTownship;
  if (townshipName === null) {
    return null;
  }

  const dateHoldReasons: string[] = [];

  // Filing open & close dates (covers "opens/starts/beginning/from/between ... through/thru/to/until/and ending/and continues through ...")
  const timeCap =
    '(?:(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|am|pm)|noon),?\\s*(?:on\\s+)?)?';
  const weekdayCap = '(?:((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day),?\\s+)?';
  const dateTok = '([A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*20\\d{2})';
  const rangeRe = new RegExp(
    `\\b(?:filing(?:\\s+(?:opens?(?:\\s+on)?|starts?(?:\\s+(?:at|on))?|runs?|is|from|period(?:\\s+(?:is|runs?|from))?))?|from|opens?(?:\\s+on)?|starts?(?:\\s+(?:at|on))?|starting(?:\\s+(?:at|on))?|beginning(?:\\s+(?:at|on))?|are|between)\\s+${timeCap}${weekdayCap}${dateTok}(?:\\s+(?:at\\s+)?(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|am|pm)))?\\s*,?\\s*(?:and\\s+(?:runs?\\s+through|continues?\\s+through|ends?(?:\\s+(?:at|on))?|ending(?:\\s+(?:at|on))?|closes?(?:\\s+(?:at|on))?)|through|thru|to|until|and|[-–—])\\s*(?:(?:at|on)\\s+)?${timeCap}(?:on\\s+)?${weekdayCap}${dateTok}(?:\\s+(?:at\\s+)?(\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|am|pm)))?\\b`,
    'iu',
  );
  const rangeMatch = rangeRe.exec(cleaned);
  let filingOpenDate = parseNoticeMonthDayYear(rangeMatch?.[3]);
  let filingCloseDate = parseNoticeMonthDayYear(rangeMatch?.[7]);
  const filingOpenTime24 = parseMnClockTime24(rangeMatch?.[1] ?? rangeMatch?.[4]);
  const filingCloseTime24 = parseMnClockTime24(rangeMatch?.[5] ?? rangeMatch?.[8]);

  // Check weekday-vs-calendar conflict on printed open/close dates (e.g. Rock Dell "Tuesday, January 13, 2027" where Jan 13 is Wednesday).
  if (hasWeekdayCalendarMismatch(rangeMatch?.[2], filingOpenDate)) {
    dateHoldReasons.push(
      `filing_open_weekday_mismatch:${rangeMatch?.[2] ?? ''}:${filingOpenDate ?? ''}`,
    );
    filingOpenDate = null;
  }
  if (hasWeekdayCalendarMismatch(rangeMatch?.[6], filingCloseDate)) {
    dateHoldReasons.push(
      `filing_close_weekday_mismatch:${rangeMatch?.[6] ?? ''}:${filingCloseDate ?? ''}`,
    );
    filingCloseDate = null;
  }

  // Election date check: extract local township election date (avoiding unrelated board meetings).
  const elecMatch =
    /\b(?:for\s+the\s+|at\s+the\s+)?(?:((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day),?\s+)?([A-Z][a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*20\d{2}),?\s+(?:[A-Za-z'.-]+\s+){0,4}(?:town(?:ship)?\s+)?election\b/iu.exec(
      cleaned,
    ) ??
    /\b(?:town(?:ship)?\s+election|general\s+election|election\s+of\s+town\s+officers|annual\s+town(?:ship)?\s+election|the\s+election)\b[^.;]{0,120}?\b(?:will\s+be\s+held|to\s+be\s+held|be\s+held|held|on)\b[^.;]{0,60}?\b(?:((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day),?\s+)?([A-Z][a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  let electionDate = parseNoticeMonthDayYear(elecMatch?.[2]);
  if (hasWeekdayCalendarMismatch(elecMatch?.[1], electionDate)) {
    dateHoldReasons.push(`election_weekday_mismatch:${elecMatch?.[1] ?? ''}:${electionDate ?? ''}`);
    electionDate = null;
  }

  const hasTargetYearFiling =
    (filingCloseDate !== null && Number(filingCloseDate.slice(0, 4)) === targetYear) ||
    (filingOpenDate !== null &&
      Number(filingOpenDate.slice(0, 4)) >= targetYear - 1 &&
      cleaned.includes(String(targetYear)));

  const electionYear = electionDate !== null ? Number(electionDate.slice(0, 4)) : null;
  if (electionYear !== null && electionYear < targetYear) {
    // Money Creek guard: if the notice clearly carries target-year filing dates beside a stale
    // prior-year body election date, keep the parsed seats & filing dates and hold electionDate!
    if (hasTargetYearFiling && electionDate !== null) {
      dateHoldReasons.push(`mixed_cycle_body_election_date_hold:${electionDate}`);
      electionDate = null;
    } else {
      return null;
    }
  }
  if (electionYear !== null && electionYear > targetYear && opts.allowFutureCycle !== true) {
    return null;
  }

  // Quarantine internally inconsistent dates (open after close, or filing after election) so they
  // can never override current target-year records.
  if (hasMnTownshipInconsistentDates(filingOpenDate, filingCloseDate, electionDate)) {
    return null;
  }

  // Weather contingency date (e.g., Canosia March 16, 2027 only if weather triggers postponement)
  const weatherMatch =
    /\b(?:weather|inclement\s+weather|bad\s+weather|postponed)[^.;\n]{0,80}?\b([A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  const weatherContingencyDate = parseNoticeMonthDayYear(weatherMatch?.[1]);

  // County resolution: notice text ALWAYS takes priority over newspaper/metadata!
  const textCounty = extractMnCountyFromText(cleaned);
  const metaCounty = textCounty === null ? normalizeMnCountyName(input.countyHint) : null;
  const paperCounty =
    textCounty === null && metaCounty === null ? inferMnCountyFromNewspaper(input.newspaper) : null;
  const county = textCounty ?? metaCounty ?? paperCounty;
  const countySource: 'notice_text' | 'metadata' | 'newspaper' | null =
    textCounty !== null
      ? 'notice_text'
      : metaCounty !== null
        ? 'metadata'
        : paperCounty !== null
          ? 'newspaper'
          : null;

  const effectiveStatutoryElectionDate =
    electionYear !== null && electionYear > targetYear
      ? mnTownshipMarchElectionDate(electionYear)
      : statutoryElectionDate;
  const effectiveStatutoryWindow =
    electionYear !== null && electionYear > targetYear
      ? mnTownshipMarchFilingWindow(effectiveStatutoryElectionDate)
      : statutoryWindow;

  const seats = extractMnTownshipSeats(isolatedRaw);
  const { placeToFile, filingHours } = extractMnPlaceToFile(cleaned);
  const { withdrawalDeadlineDate, withdrawalDeadlineTime24 } = extractMnWithdrawalDeadline(cleaned);
  const filingFeeUsd = extractMnFilingFeeUsd(cleaned);
  const canvassOrder = extractMnCanvassOrder(cleaned);

  const hasPrintedDates =
    filingOpenDate !== null || filingCloseDate !== null || electionDate !== null;
  const printedDatesMatchStatute =
    hasPrintedDates &&
    dateHoldReasons.length === 0 &&
    (filingOpenDate === null || filingOpenDate === effectiveStatutoryWindow.opensOn) &&
    (filingCloseDate === null || filingCloseDate === effectiveStatutoryWindow.closesOn) &&
    (electionDate === null || electionDate === effectiveStatutoryElectionDate);

  return {
    townshipName,
    county,
    countySource,
    electionDate,
    statutoryElectionDate: effectiveStatutoryElectionDate,
    filingOpenDate,
    ...(filingOpenTime24 !== null ? { filingOpenTime24 } : {}),
    filingCloseDate,
    ...(filingCloseTime24 !== null ? { filingCloseTime24 } : {}),
    ...(withdrawalDeadlineDate !== null ? { withdrawalDeadlineDate } : {}),
    ...(withdrawalDeadlineTime24 !== null ? { withdrawalDeadlineTime24 } : {}),
    ...(filingFeeUsd !== null ? { filingFeeUsd } : {}),
    ...(weatherContingencyDate !== null ? { weatherContingencyDate } : {}),
    ...(canvassOrder !== null ? { canvassOrder } : {}),
    statutoryFilingOpenDate: effectiveStatutoryWindow.opensOn,
    statutoryFilingCloseDate: effectiveStatutoryWindow.closesOn,
    hasPrintedDates,
    printedDatesMatchStatute,
    ...(dateHoldReasons.length > 0 ? { dateHoldReasons } : {}),
    seats,
    placeToFile,
    filingHours,
    newspaper: input.newspaper?.trim() || null,
    publishedDate: input.publishedDate ?? null,
    noticeId: input.noticeId ?? null,
    sourceUrl: input.sourceUrl ?? null,
    piiTokensStripped,
  };
}

export type MnTownshipBoardRoleMethod =
  'elected' | 'appointed' | 'interim_appointed_facing_election';

export type MnTownshipBoardRoleAssessment = {
  readonly role: string;
  readonly currentServiceMethod: MnTownshipBoardRoleMethod;
  readonly seatRemainsElective: boolean;
  readonly generatesCandidacyFromRoster: false;
  readonly seatAssignmentAllowed: boolean;
  readonly reason: string;
};

/**
 * Evaluates a Minnesota township board roster line so the engine tracks BOTH the seat's
 * elective status AND the current incumbent's method of service (e.g., Hayland's appointed
 * treasurer facing a 2027 election, interim Supervisor 2 through March 2027, appointed clerk;
 * Birchdale & Forest appointed clerk/treasurer). Enforces that a town officer listing is NEVER
 * treated as a list of candidacies, and unlabeled 5-member boards (Ten Lake) or chair expiries
 * (Kandota) never guess seat letters without an explicit printed seat link.
 */
export function classifyMnTownshipBoardRole(input: {
  readonly role: string;
  readonly isAppointedPosition: boolean;
  readonly isInterimOrFacingUpcomingElection?: boolean;
  readonly hasPrintedSeatLabel?: boolean;
  readonly targetSeatLetter?: string | null;
}): MnTownshipBoardRoleAssessment {
  if (input.isAppointedPosition && !input.isInterimOrFacingUpcomingElection) {
    return {
      role: input.role,
      currentServiceMethod: 'appointed',
      seatRemainsElective: false,
      generatesCandidacyFromRoster: false,
      seatAssignmentAllowed: false,
      reason: 'Statutory appointed office (not elected).',
    };
  }
  if (input.isInterimOrFacingUpcomingElection) {
    return {
      role: input.role,
      currentServiceMethod: 'interim_appointed_facing_election',
      seatRemainsElective: true,
      generatesCandidacyFromRoster: false,
      seatAssignmentAllowed: input.targetSeatLetter ? Boolean(input.hasPrintedSeatLabel) : true,
      reason:
        'Seat is elected but currently filled by interim/2026 appointment facing upcoming election.',
    };
  }
  return {
    role: input.role,
    currentServiceMethod: 'elected',
    seatRemainsElective: true,
    generatesCandidacyFromRoster: false,
    seatAssignmentAllowed: input.targetSeatLetter ? Boolean(input.hasPrintedSeatLabel) : true,
    reason:
      input.targetSeatLetter && !input.hasPrintedSeatLabel
        ? 'Require an explicit printed seat label before linking an incumbent to a lettered seat.'
        : 'Elected seat on current board roster (never treated as a 2027 candidacy).',
  };
}

/** True when parsed notice dates are internally contradictory (open > close or filing > election). */
export function hasMnTownshipInconsistentDates(
  filingOpenDate: IsoDate | null,
  filingCloseDate: IsoDate | null,
  electionDate: IsoDate | null,
): boolean {
  if (filingOpenDate !== null && filingCloseDate !== null && filingOpenDate > filingCloseDate) {
    return true;
  }
  if (filingCloseDate !== null && electionDate !== null && filingCloseDate > electionDate) {
    return true;
  }
  if (filingOpenDate !== null && electionDate !== null && filingOpenDate > electionDate) {
    return true;
  }
  return false;
}

/**
 * Matches a parsed Minnesota township filing notice strictly on `(townshipName, county)` together.
 * NEVER matches on township name alone so namesake townships across Minnesota counties (such as
 * Alden, Chester, Deerfield, Fleming, Greenwood, Island Lake, Lake, Lakeside, Liberty, Norman,
 * Pine Lake, and Ripley) never collide.
 */
export function matchMnTownshipFilingNotice(
  notice: MnTownshipFilingNotice | null,
  units: readonly MnTownshipCensusUnit[],
): MnTownshipMatchResult {
  if (notice === null) {
    return {
      matched: false,
      reason: 'not_township_filing_notice',
      townshipName: null,
      county: null,
    };
  }
  const county = normalizeMnCountyName(notice.county);
  if (county === null) {
    return {
      matched: false,
      reason: 'missing_county_disambiguation',
      townshipName: notice.townshipName,
      county: null,
    };
  }

  const targetName = normalizeMnTownshipName(notice.townshipName);
  const matches = units.filter(
    (u) =>
      normalizeMnTownshipName(u.name) === targetName && normalizeMnCountyName(u.county) === county,
  );
  if (matches.length === 1 && matches[0] !== undefined) {
    const scope = normalizeCountyScope('MN', matches[0].county);
    const countyKey = scope?.countyKey ?? `MN:${slugify(county)}`;
    return {
      matched: true,
      unit: matches[0],
      countyKey,
      jurisdictionScopeKey: `${countyKey}:${slugify(matches[0].name)}`,
      notice,
    };
  }
  if (matches.length > 1) {
    return {
      matched: false,
      reason: 'ambiguous_census_unit',
      townshipName: notice.townshipName,
      county,
    };
  }
  return {
    matched: false,
    reason: 'unmatched_census_unit',
    townshipName: notice.townshipName,
    county,
  };
}

function compareMnDates(a: IsoDate | null, b: IsoDate | null): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a.localeCompare(b);
}

function sortMnSeats(seats: readonly MnTownshipSeatUp[]): MnTownshipSeatUp[] {
  return [...seats].sort(
    (a, b) =>
      a.office.localeCompare(b.office) ||
      (a.seatLabel ?? '').localeCompare(b.seatLabel ?? '') ||
      (a.termYears ?? 0) - (b.termYears ?? 0) ||
      Number(a.isShortTerm) - Number(b.isShortTerm) ||
      a.seatCount - b.seatCount,
  );
}

function mergeDateField(
  field: 'election_date' | 'filing_open_date' | 'filing_close_date',
  older: IsoDate | null,
  newer: IsoDate | null,
  newerIsStrictlyNewer: boolean,
  existingConflicts: readonly MnTownshipDateConflict[],
): {
  readonly value: IsoDate | null;
  readonly conflict: MnTownshipDateConflict | null;
} {
  const prior = existingConflicts.find((c) => c.field === field);
  const valueSet = new Set<IsoDate>(prior?.values ?? []);
  if (older !== null) valueSet.add(older);
  if (newer !== null) valueSet.add(newer);
  const allValues = [...valueSet].sort((a, b) => a.localeCompare(b));
  const conflict: MnTownshipDateConflict | null =
    allValues.length > 1 ? { field, values: allValues } : null;

  if (older === null && newer === null) return { value: null, conflict };
  if (older === null) return { value: newer, conflict };
  if (newer === null) return { value: older, conflict };
  if (older === newer) return { value: older, conflict };
  // Never let an older edition reverse a newer date; break equal-date ties deterministically.
  if (newerIsStrictlyNewer) return { value: newer, conflict };
  return { value: older < newer ? older : newer, conflict };
}

function pickPreferredText(
  older: string | null,
  newer: string | null,
  newerIsStrictlyNewer: boolean,
): string | null {
  if (older === null) return newer;
  if (newer === null) return older;
  if (older === newer) return older;
  if (newerIsStrictlyNewer) return newer;
  return older < newer ? older : newer;
}

/**
 * Deterministic, order-independent merge of two `MnTownshipFilingNotice` records for the same
 * township unit and election cycle:
 * - Preserves disjoint, independently proved seats regardless of input order.
 * - Never lets an older notice reverse a newer update or an undated notice wipe dates/seats.
 * - Tracks competing dates (`dateConflicts`) and recomputes `printedDatesMatchStatute` after merge.
 * - Preserves unlabeled seat-count increases (`1 -> 2`) and flags incompatible terms on the same
 *   seat letter in `seatConflicts` instead of silently dropping changes or duplicating the seat.
 */
export function mergeMnTownshipFilingNoticePair(
  left: MnTownshipFilingNotice,
  right: MnTownshipFilingNotice,
): MnTownshipFilingNotice {
  const pubCmp = compareMnDates(left.publishedDate, right.publishedDate);
  // Orient `(older, newer)` strictly by `publishedDate` so input order never changes the result.
  const older = pubCmp <= 0 ? left : right;
  const newer = pubCmp <= 0 ? right : left;
  const newerIsStrictlyNewer = compareMnDates(older.publishedDate, newer.publishedDate) < 0;

  const combinedDateConflicts = [...(older.dateConflicts ?? []), ...(newer.dateConflicts ?? [])];
  const mergedElection = mergeDateField(
    'election_date',
    older.electionDate,
    newer.electionDate,
    newerIsStrictlyNewer,
    combinedDateConflicts,
  );
  const mergedOpen = mergeDateField(
    'filing_open_date',
    older.filingOpenDate,
    newer.filingOpenDate,
    newerIsStrictlyNewer,
    combinedDateConflicts,
  );
  const mergedClose = mergeDateField(
    'filing_close_date',
    older.filingCloseDate,
    newer.filingCloseDate,
    newerIsStrictlyNewer,
    combinedDateConflicts,
  );
  const dateConflicts: MnTownshipDateConflict[] = [];
  for (const c of [mergedElection.conflict, mergedOpen.conflict, mergedClose.conflict]) {
    if (c !== null) dateConflicts.push(c);
  }

  // Merge seats scoped by `(office, seatLabel)` for labeled seats and `(office, null, termYears, isShortTerm)`
  // for unlabeled seats. Disjoint seats always survive; conflicts are recorded without inflating seats.
  const seatConflictsByKey = new Map<string, MnTownshipSeatConflict>();
  for (const sc of [...(older.seatConflicts ?? []), ...(newer.seatConflicts ?? [])]) {
    seatConflictsByKey.set(`${sc.kind}|${sc.office}|${sc.seatLabel ?? ''}|${sc.details}`, sc);
  }

  const labeledByScope = new Map<string, MnTownshipSeatUp>();
  const unlabeledByScope = new Map<string, MnTownshipSeatUp>();

  for (const seat of older.seats) {
    if (seat.seatLabel !== null) {
      labeledByScope.set(`${seat.office}|${seat.seatLabel}`, seat);
    } else {
      unlabeledByScope.set(
        `${seat.office}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`,
        seat,
      );
    }
  }

  for (const seat of newer.seats) {
    if (seat.seatLabel !== null) {
      const scopeKey = `${seat.office}|${seat.seatLabel}`;
      const prev = labeledByScope.get(scopeKey);
      if (prev === undefined) {
        labeledByScope.set(scopeKey, seat);
        continue;
      }
      const sameTerm = prev.termYears === seat.termYears && prev.isShortTerm === seat.isShortTerm;
      if (sameTerm) {
        labeledByScope.set(scopeKey, {
          ...prev,
          seatCount: newerIsStrictlyNewer
            ? seat.seatCount
            : Math.max(prev.seatCount, seat.seatCount),
        });
      } else if (prev.termYears === null && seat.termYears !== null) {
        labeledByScope.set(scopeKey, seat);
      } else if (seat.termYears === null && prev.termYears !== null) {
        // Keep known term; partial notice without term does not wipe it.
      } else {
        // Incompatible term lengths on the same seat letter: record conflict, do not duplicate seat.
        const terms = [
          `${String(prev.termYears ?? '?')}y${prev.isShortTerm ? ' short' : ''}`,
          `${String(seat.termYears ?? '?')}y${seat.isShortTerm ? ' short' : ''}`,
        ].sort((a, b) => a.localeCompare(b));
        const details = `conflicting terms (${terms.join(' vs ')})`;
        seatConflictsByKey.set(`term_conflict|${seat.office}|${seat.seatLabel}|${details}`, {
          kind: 'term_conflict',
          office: seat.office,
          seatLabel: seat.seatLabel,
          details,
        });
        const chosen = newerIsStrictlyNewer
          ? seat
          : (prev.termYears ?? 99) <= (seat.termYears ?? 99)
            ? prev
            : seat;
        labeledByScope.set(scopeKey, chosen);
      }
    } else {
      const scopeKey = `${seat.office}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`;
      const prev = unlabeledByScope.get(scopeKey);
      if (prev === undefined) {
        unlabeledByScope.set(scopeKey, seat);
        continue;
      }
      if (prev.seatCount !== seat.seatCount) {
        const counts = [prev.seatCount, seat.seatCount].sort((a, b) => a - b);
        const details = `count observed as ${String(counts[0])} and ${String(counts[1])}`;
        seatConflictsByKey.set(`seat_count_change|${seat.office}||${details}`, {
          kind: 'seat_count_change',
          office: seat.office,
          seatLabel: null,
          details,
        });
        unlabeledByScope.set(scopeKey, {
          ...prev,
          seatCount: newerIsStrictlyNewer
            ? seat.seatCount
            : Math.max(prev.seatCount, seat.seatCount),
        });
      }
    }
  }

  const mergedSeats = sortMnSeats([...labeledByScope.values(), ...unlabeledByScope.values()]);
  const seatConflicts = [...seatConflictsByKey.values()].sort(
    (a, b) =>
      a.office.localeCompare(b.office) ||
      (a.seatLabel ?? '').localeCompare(b.seatLabel ?? '') ||
      a.kind.localeCompare(b.kind) ||
      a.details.localeCompare(b.details),
  );

  const printedDatesMatchStatute =
    dateConflicts.length === 0 &&
    (mergedOpen.value === null || mergedOpen.value === newer.statutoryFilingOpenDate) &&
    (mergedClose.value === null || mergedClose.value === newer.statutoryFilingCloseDate) &&
    (mergedElection.value === null || mergedElection.value === newer.statutoryElectionDate);

  const digestSet = new Set<string>([...(older.bodyDigests ?? []), ...(newer.bodyDigests ?? [])]);
  const bodyDigests = [...digestSet].sort((a, b) => a.localeCompare(b));

  return {
    townshipName: newer.townshipName,
    county: newer.county ?? older.county,
    countySource: newer.countySource ?? older.countySource,
    electionDate: mergedElection.value,
    statutoryElectionDate: newer.statutoryElectionDate,
    filingOpenDate: mergedOpen.value,
    filingCloseDate: mergedClose.value,
    statutoryFilingOpenDate: newer.statutoryFilingOpenDate,
    statutoryFilingCloseDate: newer.statutoryFilingCloseDate,
    printedDatesMatchStatute,
    seats: mergedSeats,
    placeToFile: pickPreferredText(older.placeToFile, newer.placeToFile, newerIsStrictlyNewer),
    filingHours: pickPreferredText(older.filingHours, newer.filingHours, newerIsStrictlyNewer),
    newspaper: pickPreferredText(older.newspaper, newer.newspaper, newerIsStrictlyNewer),
    publishedDate: newer.publishedDate ?? older.publishedDate,
    noticeId: pickPreferredText(older.noticeId, newer.noticeId, newerIsStrictlyNewer),
    sourceUrl: pickPreferredText(older.sourceUrl, newer.sourceUrl, newerIsStrictlyNewer),
    piiTokensStripped: older.piiTokensStripped + newer.piiTokensStripped,
    ...(dateConflicts.length > 0 ? { dateConflicts } : {}),
    ...(seatConflicts.length > 0 ? { seatConflicts } : {}),
    ...(bodyDigests.length > 0 ? { bodyDigests } : {}),
  };
}

/**
 * Additive-only, order-independent merge for matched Minnesota township filing notices: failed or
 * empty reads never remove previously confirmed townships, seats, short terms, or filing windows,
 * older notices never reverse newer updates, and date/term conflicts recompute statutory status.
 */
export function mergeMnTownshipFilingNotices(
  previous: readonly MatchedMnTownshipFilingNotice[],
  incoming: readonly MatchedMnTownshipFilingNotice[] | null,
): readonly MatchedMnTownshipFilingNotice[] {
  if (incoming === null || incoming.length === 0) return previous;
  const byId = new Map<string, MatchedMnTownshipFilingNotice>();
  for (const row of previous) {
    const existing = byId.get(row.unit.censusId);
    byId.set(
      row.unit.censusId,
      existing === undefined
        ? row
        : { ...existing, notice: mergeMnTownshipFilingNoticePair(existing.notice, row.notice) },
    );
  }
  for (const row of incoming) {
    const existing = byId.get(row.unit.censusId);
    if (existing === undefined) {
      byId.set(row.unit.censusId, row);
      continue;
    }
    byId.set(row.unit.censusId, {
      ...existing,
      notice: mergeMnTownshipFilingNoticePair(existing.notice, row.notice),
    });
  }
  return [...byId.values()].sort((a, b) => a.unit.censusId.localeCompare(b.unit.censusId));
}

export type NyVillageOfficeUp = {
  readonly office: string;
  readonly seats: number;
  readonly termYears: number | null;
  readonly shortTerm: boolean;
};

export type NyVillageNotice = {
  readonly villageName: string | null;
  readonly electionDateText: string | null;
  readonly offices: readonly NyVillageOfficeUp[];
};

/**
 * Parses a New York Election Law 15-104(3)(a) Village Election notice. Extracts the village name
 * strictly from the notice title/header (never from a village hall street address) and reads
 * offices up, seat counts, term lengths, and unexpired/short terms.
 */
export function extractNyVillageNotice(title: string, rawBody: string): NyVillageNotice | null {
  const cleanTitle = stripNoticePii(unglueNoticeText(title)).cleaned;
  const body = stripNoticePii(unglueNoticeText(rawBody)).cleaned;
  const combinedHead = `${cleanTitle}\n${body.slice(0, 300)}`;
  if (!/\bvillage\b/iu.test(combinedHead) || !/\belection\b/iu.test(combinedHead)) return null;

  const titleVillage =
    /\b(?:Incorporated\s+)?Village\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,3})\b/u.exec(
      cleanTitle,
    ) ??
    /\b(?:Incorporated\s+)?Village\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,3})\b/u.exec(
      body.slice(0, 220),
    );

  const electionDate =
    /\b(?:held\s+on|election\s+(?:date|on))\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2})\b/iu
      .exec(body)?.[1]
      ?.trim() ?? null;

  const wordNum: Readonly<Record<string, number>> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
  };
  const offices: NyVillageOfficeUp[] = [];
  const officeRe =
    /\b(?:(one|two|three|four|five|six|[1-6])\s*(?:\(\d+\)\s*)?)?(Mayor|Village\s+Justice|Justice|Trustees?)\b[^.\n;]{0,90}/giu;
  for (const m of body.matchAll(officeRe)) {
    const rawCount = m[1]?.toLowerCase();
    const seats = rawCount ? (wordNum[rawCount] ?? Number(rawCount)) : 1;
    const rawOffice = (m[2] ?? '').trim();
    const clause = m[0];
    const termM = /\b(one|two|three|four|five|[1-5])[-\s]+year\s+term\b/iu.exec(clause);
    const termYears = termM?.[1] ? (wordNum[termM[1].toLowerCase()] ?? Number(termM[1])) : null;
    const shortTerm = /\b(?:unexpired|remaining|balance\s+of|vacancy|short\s+term)\b/iu.test(
      clause,
    );
    if (termYears === null && !shortTerm && rawCount === undefined) continue;
    offices.push({
      office: /^trustees?$/iu.test(rawOffice) ? 'Trustee' : rawOffice,
      seats: Number.isFinite(seats) && seats >= 1 ? seats : 1,
      termYears: termYears !== null && Number.isFinite(termYears) ? termYears : null,
      shortTerm,
    });
  }

  return {
    villageName: titleVillage?.[1]?.trim() ?? null,
    electionDateText: electionDate,
    offices,
  };
}

export type GaQualifyingFeeEntry = {
  readonly office: string;
  readonly feeDollars: number;
};

export type GaQualifyingFeeNotice = {
  readonly cityName: string | null;
  readonly fees: readonly GaQualifyingFeeEntry[];
  readonly qualifyingWindowText: string | null;
};

/**
 * Extracts Georgia O.C.G.A. 21-2-131 municipal qualifying fee notices (dollar fee per office and
 * qualifying window). Deliberately never loads incumbent holders from historical fee notices.
 */
export function extractGaQualifyingFeeNotice(rawText: string): GaQualifyingFeeNotice | null {
  const text = stripNoticePii(unglueNoticeText(rawText)).cleaned;
  if (!/\bqualifying\s+fees?\b/iu.test(text)) return null;
  if (
    /\b(?:estate\s+of|letters\s+testamentary|probate\s+court|debtors\s+and\s+creditors)\b/iu.test(
      text,
    )
  ) {
    return null;
  }

  const cityMatch =
    /\b(?:City|Town)[ \t]+of[ \t]+([A-Z][A-Za-z'.-]+(?:[ \t]+(?!qualifying\b|fees?\b|notice\b|election\b|municipal\b)[A-Z][A-Za-z'.-]+){0,2})\b/iu.exec(
      text,
    );
  const rawCity = cityMatch?.[1]?.trim() ?? null;
  const cityName = rawCity !== null ? toTitleCase(rawCity) : null;
  const fees: GaQualifyingFeeEntry[] = [];
  const feeRe =
    /\b(Mayor|Council\s*(?:member|man|woman|person)?(?:\s+(?:Post|District|Ward|Seat)\s*[0-9A-Za-z]+)?|Commissioner(?:\s+(?:Post|District)\s*[0-9A-Za-z]+)?|Alder(?:man|woman|person)(?:\s+(?:Post|District|Ward)\s*[0-9A-Za-z]+)?)\s*[:–—-]?\s*\$\s*([\d,]+(?:\.\d{2})?)\b/giu;
  for (const m of text.matchAll(feeRe)) {
    const office = (m[1] ?? '').replace(/\s+/gu, ' ').trim();
    const dollars = Number((m[2] ?? '').replace(/,/gu, ''));
    if (office !== '' && Number.isFinite(dollars) && dollars >= 0) {
      fees.push({ office, feeDollars: dollars });
    }
  }
  const windowMatch =
    /\bqualifying\s+(?:will\s+(?:begin|open|be\s+held)|dates?|period)\b[^.\n]{0,120}/iu.exec(text);

  return {
    cityName,
    fees,
    qualifyingWindowText: windowMatch?.[0]?.trim() ?? null,
  };
}

export type VacancyCause =
  | 'resigned'
  | 'died'
  | 'moved_to_another_office'
  | 'removed'
  | 'nobody_filed'
  | 'term_expired'
  | 'unspecified';

export type VacancyOrSpecialElectionNotice = {
  readonly kind: 'vacancy' | 'special_seat_election' | 'recall_question';
  readonly office: string | null;
  readonly electionDateText: string | null;
  readonly appointedBoardExcluded: boolean;
  readonly nonSeatMeasureExcluded: boolean;
  readonly since?: IsoDate | null;
  readonly reason?: VacancyCause;
  readonly applyUntil?: IsoDate | null;
  readonly fillMeetingDate?: IsoDate | null;
  readonly termEnd?: string | null;
  readonly provisionalAppointment?: boolean;
};

const APPOINTED_BOARD_STOP_RE =
  /\b(?:planning\s+(?:and\s+zoning\s+)?(?:board|commission|committee)|zoning\s+(?:board|commission|appeals|committee)|housing\s+authority|flood\s+(?:control\s+)?advisory|historic\s+preservation|parks?\s+(?:and\s+recreation\s+)?(?:board|commission|committee|advisory)|library\s+(?:board(?:\s+of\s+trustees)?|commission|committee|advisory)|budget\s+committee|board\s+of\s+adjustment|ethics\s+(?:board|commission)|utility\s+(?:board|commission|advisory)|airport\s+(?:board|commission|authority)|civil\s+service\s+(?:board|commission)|tree\s+board|arts?\s+(?:board|commission)|recreation\s+(?:board|commission|committee)|advisory\s+(?:board|commission|committee))\b/iu;

const NON_SEAT_VOTE_RE =
  /\b(?:bond\s+(?:issue|election|referendum)|millage|sales\s+tax|property\s+tax|ad\s+valorem|parcel\s+tax|budget\s+election|levy\s+election|drainage\s+district\s+(?:election|trustee))\b/iu;

const NOTICE_BOARD_MEMBER_OFFICE_RE = /\b(?:board\s+member|member\s+of\s+the\s+board)\b/iu;

const RECALLED_FROM_OFFICE_RE =
  /\brecalled\s+from\s+(?:the\s+)?office\s+of\s+([A-Za-z][A-Za-z0-9\s'.-]{2,60}?)(?=[?"”.,;\n]|$)/iu;

const BARE_SEAT_NUMBER_RE = /^(?:ward|district|seat|position|zone)\s+\d+$/iu;

const NOTICE_ELECTION_DATE_RE =
  /\b(?:held(?:\s+on)?|election\s+(?:date|on)|open\s+on|conducted\s+on|scheduled\s+for|set\s+for)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2})\b/iu;

function extractNoticeOffice(combined: string, preferRecallClause: boolean): string | null {
  if (preferRecallClause) {
    const clause = RECALLED_FROM_OFFICE_RE.exec(combined);
    if (clause?.[1] !== undefined) {
      const cleaned = clause[1].replace(/\s+/gu, ' ').trim();
      if (cleaned !== '') return cleaned;
    }
  }
  const roleMatches = [...combined.matchAll(new RegExp(OFFICE_ROLE_RE.source, 'giu'))]
    .map((m) => m[0].trim())
    .filter((m) => m !== '');
  const namedRole = roleMatches.find((m) => !BARE_SEAT_NUMBER_RE.test(m));
  if (namedRole !== undefined) return namedRole;
  const boardMember = NOTICE_BOARD_MEMBER_OFFICE_RE.exec(combined);
  if (boardMember?.[0] !== undefined) return boardMember[0].trim();
  return roleMatches[0] ?? null;
}

/**
 * Classifies a recall question, vacancy, or special-election notice. Recall elections and recall
 * questions are tested first and returned as `recall_question` so they never look like an open
 * seat or vacancy. Excludes appointed advisory/planning/housing boards and separates
 * bond/tax/budget votes and landowner drainage votes from elected seats.
 */
export function extractVacancyOrSpecialElectionNotice(
  title: string,
  rawBody: string,
): VacancyOrSpecialElectionNotice | null {
  const combined = stripNoticePii(`${title}\n${rawBody}`).cleaned;

  if (RECALL_ELECTION_OR_QUESTION_RE.test(combined)) {
    const dateMatch = NOTICE_ELECTION_DATE_RE.exec(combined);
    return {
      kind: 'recall_question',
      office: extractNoticeOffice(combined, true),
      electionDateText: dateMatch?.[1]?.trim() ?? null,
      appointedBoardExcluded: false,
      nonSeatMeasureExcluded: false,
    };
  }

  const isVacancy =
    /\b(?:notice\s+of\s+vacancy|vacant\s+seat|unexpired\s+term|to\s+fill\s+(?:a\s+)?vacancy|provisional\s+appointment|vacancy\s+on\s+the\b|(?:council|school\s+board|board|mayor|supervisor|trustee|commissioner)\s+vacancy)\b/iu.test(
      combined,
    );
  const isSpecial = /\bspecial\s+election\b/iu.test(combined);
  if (!isVacancy && !isSpecial) return null;

  if (APPOINTED_BOARD_STOP_RE.test(combined)) {
    return {
      kind: isVacancy ? 'vacancy' : 'special_seat_election',
      office: null,
      electionDateText: null,
      appointedBoardExcluded: true,
      nonSeatMeasureExcluded: false,
    };
  }

  const office = extractNoticeOffice(combined, false);
  if (NON_SEAT_VOTE_RE.test(combined) && office === null) {
    return {
      kind: 'special_seat_election',
      office: null,
      electionDateText: null,
      appointedBoardExcluded: false,
      nonSeatMeasureExcluded: true,
    };
  }

  const dateMatch = NOTICE_ELECTION_DATE_RE.exec(combined);
  const details = extractVacancyTimingAndCause(combined);

  return {
    kind: isVacancy ? 'vacancy' : 'special_seat_election',
    office,
    electionDateText: dateMatch?.[1]?.trim() ?? null,
    appointedBoardExcluded: false,
    nonSeatMeasureExcluded: false,
    ...(details.since !== null ? { since: details.since } : {}),
    ...(details.reason !== 'unspecified' ? { reason: details.reason } : {}),
    ...(details.applyUntil !== null ? { applyUntil: details.applyUntil } : {}),
    ...(details.fillMeetingDate !== null ? { fillMeetingDate: details.fillMeetingDate } : {}),
    ...(details.termEnd !== null ? { termEnd: details.termEnd } : {}),
    ...(details.provisionalAppointment ? { provisionalAppointment: true } : {}),
  };
}

// --- Multi-State Statutory Vacancy Notice Extractor & Portal Readers --------------------------

/** Default daily search lookback window (days) for statewide public-notice vacancy portals. */
export const DEFAULT_VACANCY_WINDOW_DAYS = 3;

/** Weekly search lookback window (days) for Utah Public Notice Website vacancy queries. */
export const UTAH_PMN_VACANCY_WINDOW_DAYS = 7;

export type AspxVacancyPortalSpec = {
  readonly portalId: StatutoryNoticePortalId;
  readonly state: string;
  readonly host: string;
  readonly queries: readonly string[];
};

const GENERAL_ASPX_VACANCY_QUERIES: readonly string[] = Object.freeze([
  'fill vacancy',
  'council vacancy',
  'school vacancy',
  'vacancy commissioner',
  'board of education vacancy',
  'village vacancy trustees',
  'supervisors vacancy',
]);

/**
 * Statewide ASPX public-notice portals supporting form-POST vacancy search with `dateRange=rbRange`
 * and empty `btnGo` text field (Iowa, Nebraska, plus 19 additional statewide hosts).
 * Queries are intentionally limited to two or three words because five-word queries return zero
 * hits on most hosts.
 */
export const ASPX_VACANCY_PORTALS: readonly AspxVacancyPortalSpec[] = Object.freeze([
  {
    portalId: 'ia-public-notices',
    state: 'IA',
    host: 'www.iowapublicnotices.com',
    queries: [
      'vacancy appointment',
      'vacancy petition',
      'vacancy special election',
      'fill vacancy',
    ],
  },
  {
    portalId: 'ne-public-notices',
    state: 'NE',
    host: 'www.nepublicnotices.com',
    queries: [
      'council vacancy',
      'school board vacancy',
      'village vacancy trustees',
      'fill vacancy',
    ],
  },
  {
    portalId: 'mo-public-notices',
    state: 'MO',
    host: 'www.mopublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'il-public-notices',
    state: 'IL',
    host: 'www.publicnoticeillinois.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'mn-public-notices',
    state: 'MN',
    host: 'www.mnpublicnotice.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'id-public-notices',
    state: 'ID',
    host: 'www.idahopublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'pa-public-notices',
    state: 'PA',
    host: 'www.publicnoticepa.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'tn-public-notices',
    state: 'TN',
    host: 'www.tnpublicnotice.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'sc-public-notices',
    state: 'SC',
    host: 'www.scpublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'nc-public-notices',
    state: 'NC',
    host: 'www.ncnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'ga-public-notices',
    state: 'GA',
    host: 'www.georgiapublicnotice.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'va-public-notices',
    state: 'VA',
    host: 'www.publicnoticevirginia.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'wa-public-notices',
    state: 'WA',
    host: 'www.wapublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'or-public-notices',
    state: 'OR',
    host: 'www.publicnoticeoregon.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'tx-public-notices',
    state: 'TX',
    host: 'www.texaspublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'al-public-notices',
    state: 'AL',
    host: 'www.alabamapublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'ms-public-notices',
    state: 'MS',
    host: 'www.mspublicnotices.org',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'nj-public-notices',
    state: 'NJ',
    host: 'www.njpublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'ma-public-notices',
    state: 'MA',
    host: 'www.masspublicnotices.org',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'az-public-notices',
    state: 'AZ',
    host: 'www.arizonapublicnotices.com',
    queries: GENERAL_ASPX_VACANCY_QUERIES,
  },
  {
    portalId: 'co-public-notices',
    state: 'CO',
    host: 'www.publicnoticecolorado.com',
    queries: [
      'vacancy board of directors 32-1-808',
      'fill vacancy',
      'council vacancy',
      'school vacancy',
    ],
  },
]);

/** Quoted search phrases for California Public Notice (Education Code 5092 & local vacancies). */
export const CA_VACANCY_PHRASES: readonly string[] = Object.freeze([
  'provisional appointment',
  'notice of vacancy',
  'vacancy on the',
  'council vacancy',
]);

export type NewzVacancyPortalSpec = {
  readonly portalId: StatutoryNoticePortalId;
  readonly state: string;
  readonly searchUrl: string;
  readonly queries: readonly string[];
};

/**
 * Newz-platform portals using bare hostnames (no `www.` prefix, which serves a mismatched TLS
 * certificate). Kansas includes K.S.A. `25-2022` for school board vacancy notices.
 */
export const NEWZ_VACANCY_PORTALS: readonly NewzVacancyPortalSpec[] = Object.freeze([
  {
    portalId: 'ks-public-notices',
    state: 'KS',
    searchUrl: 'https://kansaspublicnotices.com/index.php/main/search',
    queries: ['25-2022', 'notice of vacancy', 'council vacancy', 'school board vacancy'],
  },
  {
    portalId: 'nd-public-notices',
    state: 'ND',
    searchUrl: 'https://ndpublicnotices.com/index.php/main/search',
    queries: ['notice of vacancy', 'council vacancy', 'school board vacancy'],
  },
]);

/** Search terms for Utah Public Notice Website (`https://www.utah.gov/pmn/`) one-week windows. */
export const UTAH_PMN_VACANCY_QUERIES = Object.freeze({
  titleQueries: Object.freeze(['vacancy']),
  bodyQueries: Object.freeze([
    'council vacancy',
    'midterm vacancy',
    'resignation',
    'oath of office',
  ]),
});

/** Computes an inclusive `[startDate, endDate]` ISO date window ending on `today`. */
export function vacancyNoticeWindow(
  today: IsoDate,
  days: number = DEFAULT_VACANCY_WINDOW_DAYS,
): { readonly startDate: IsoDate; readonly endDate: IsoDate } {
  const safeDays = Math.max(1, Math.min(90, Math.floor(days)));
  const endMs = Date.parse(`${today}T00:00:00Z`);
  if (!Number.isFinite(endMs)) {
    throw new RangeError(`Invalid ISO date for vacancyNoticeWindow: ${today}`);
  }
  const startMs = endMs - (safeDays - 1) * 86_400_000;
  return {
    startDate: new Date(startMs).toISOString().slice(0, 10),
    endDate: today,
  };
}

function isoToUsDate(iso: IsoDate): string {
  const match = ISO_DATE_RE.exec(iso.trim());
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) return iso;
  return `${match[2]}/${match[3]}/${match[1]}`;
}

/**
 * Builds the ASPX public-notice search POST payload for a date range.
 * Always submits `btnGo` as an empty text field and `dateRange` as `rbRange`; never sends
 * `btnGo.x` or `btnGo.y`, which return `"No public notices found"` with HTTP 200.
 */
export function buildAspxVacancySearchForm(params: {
  readonly query: string;
  readonly startDate: IsoDate;
  readonly endDate: IsoDate;
  readonly hiddenFields?: Readonly<Record<string, string>>;
}): URLSearchParams {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params.hiddenFields ?? {})) {
    form.set(k, v);
  }
  form.set('ctl00$ContentPlaceHolder1$as1$txtSearch', params.query.trim());
  form.set('ctl00$ContentPlaceHolder1$as1$rdoAnd', 'rdoAnd');
  form.set('ctl00$ContentPlaceHolder1$as1$divDateRange', 'rbRange');
  form.set('dateRange', 'rbRange');
  form.set('ctl00$ContentPlaceHolder1$as1$txtDateFrom', isoToUsDate(params.startDate));
  form.set('ctl00$ContentPlaceHolder1$as1$txtDateTo', isoToUsDate(params.endDate));
  // Empty btnGo text field is required by the ASPX search handler (never btnGo.x/btnGo.y).
  form.set('ctl00$ContentPlaceHolder1$as1$btnGo', '');
  form.set('btnGo', '');
  return form;
}

/** Builds the ASPX next-page pagination POST payload using `btnNext.x` and `btnNext.y`. */
export function buildAspxNextPageForm(
  params: {
    readonly hiddenFields?: Readonly<Record<string, string>>;
  } = {},
): URLSearchParams {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(params.hiddenFields ?? {})) {
    form.set(k, v);
  }
  form.set('ctl00$ContentPlaceHolder1$WSExtendedGridView1$ctl01$btnNext.x', '1');
  form.set('ctl00$ContentPlaceHolder1$WSExtendedGridView1$ctl01$btnNext.y', '1');
  form.set('btnNext.x', '1');
  form.set('btnNext.y', '1');
  return form;
}

/**
 * Builds a plain-GET California Public Notice search URL with the phrase strictly enclosed in
 * double quotes and without the empty `"Notice of Vacancy"` category filter.
 */
export function buildCaVacancySearchUrl(params: {
  readonly phrase: string;
  readonly startDate: IsoDate;
  readonly endDate: IsoDate;
  readonly page?: number;
  readonly size?: number;
}): string {
  const trimmed = params.phrase.trim().replace(/^"+|"+$/gu, '');
  const quoted = `"${trimmed}"`;
  const url = new URL('https://www.capublicnotice.com/search/query');
  url.searchParams.set('firstDate', isoToUsDate(params.startDate));
  url.searchParams.set('lastDate', isoToUsDate(params.endDate));
  url.searchParams.set('size', String(params.size ?? 96));
  url.searchParams.set('page', String(Math.max(1, params.page ?? 1)));
  url.searchParams.set('ordering', 'BY_DATE_DEC');
  url.searchParams.set('view', 'list');
  url.searchParams.set('keywords', quoted);
  return url.href;
}

/** Builds the Newz POST search payload for Kansas and North Dakota public-notice portals. */
export function buildNewzVacancySearchForm(params: {
  readonly searchTerm: string;
  readonly startDate: IsoDate;
  readonly endDate: IsoDate;
  readonly rowsPerPage?: number;
}): URLSearchParams {
  const form = new URLSearchParams();
  form.set('rowsPerPage', String(params.rowsPerPage ?? 100));
  form.set('searchTerm', params.searchTerm.trim());
  form.set('counties', 'Any');
  form.set('cities', 'Any');
  form.set('pubs', 'Any');
  form.set('startDate', params.startDate);
  form.set('endDate', params.endDate);
  return form;
}

export type VacancyNoticeInput = {
  readonly portalId: StatutoryNoticePortalId;
  readonly noticeId?: string | null;
  readonly state: string;
  readonly county?: string | null;
  readonly entityName?: string | null;
  readonly title?: string | null;
  readonly body: string;
  readonly publishedDate?: IsoDate | null;
  readonly sourceUrl?: string | null;
};

/**
 * Structured vacancy notice extracted from a statutory public-notice portal.
 * Represents an announced or active empty seat — never creates or seats a new officeholder.
 */
export type VacancyNoticeRecord = {
  readonly portalId: StatutoryNoticePortalId;
  readonly noticeIds: readonly string[];
  readonly state: string;
  readonly county: string | null;
  readonly entityName: string;
  readonly office: string;
  readonly seatLabel: string | null;
  readonly seatCount: number;
  /** Effective date when the seat became or becomes empty (`YYYY-MM-DD`), when stated. */
  readonly since: IsoDate | null;
  /** Cause of the vacancy (resignation, death, moved to another office, etc.). */
  readonly reason: VacancyCause;
  /** Deadline by which applicants may submit letters of interest or applications (`YYYY-MM-DD`). */
  readonly applyUntil: IsoDate | null;
  /** Scheduled meeting date when the governing body plans to fill the vacancy (`YYYY-MM-DD`). */
  readonly fillMeetingDate: IsoDate | null;
  /** Remainder of the unexpired term end (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`), when stated. */
  readonly termEnd: string | null;
  /** True for provisional-appointment notices (e.g. CA Ed. Code § 5092) — never seats from preview. */
  readonly provisionalAppointment: boolean;
  readonly publishedDate: IsoDate | null;
  readonly sourceUrl: string | null;
  readonly quote: string;
  readonly piiTokensStripped: number;
};

const VACANCY_STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
});

const VACANCY_DATE_CAPTURE =
  '([A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d{2}|\\d{1,2}\\/\\d{1,2}\\/20\\d{2}|20\\d{2}-\\d{2}-\\d{2})';

function parseFlexibleVacancyDate(raw: string | undefined | null): IsoDate | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (isValidIsoDate(trimmed)) return trimmed;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(trimmed);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const mm = String(Number(slash[1])).padStart(2, '0');
    const dd = String(Number(slash[2])).padStart(2, '0');
    const iso = `${slash[3]}-${mm}-${dd}`;
    return isValidIsoDate(iso) ? iso : null;
  }
  return parseNoticeMonthDayYear(trimmed);
}

function parseVacancyMonthYear(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const full = parseFlexibleVacancyDate(raw);
  if (full !== null) return full;
  const monthNames: Readonly<Record<string, string>> = {
    jan: '01',
    january: '01',
    feb: '02',
    february: '02',
    mar: '03',
    march: '03',
    apr: '04',
    april: '04',
    may: '05',
    jun: '06',
    june: '06',
    jul: '07',
    july: '07',
    aug: '08',
    august: '08',
    sep: '09',
    sept: '09',
    september: '09',
    oct: '10',
    october: '10',
    nov: '11',
    november: '11',
    dec: '12',
    december: '12',
  };
  const my = /\b([A-Za-z]{3,9})\.?,?\s+(20\d{2})\b/u.exec(raw.trim());
  if (my?.[1] && my[2]) {
    const mm = monthNames[my[1].toLowerCase()];
    if (mm !== undefined) return `${my[2]}-${mm}`;
  }
  const yr = /\b(20\d{2})\b/u.exec(raw.trim());
  return yr?.[1] ?? null;
}

const SINCE_DATE_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `\\b(?:effective(?:\\s+on)?|vacant\\s+(?:effective|since|as\\s+of|on)|vacated\\s+(?:on|effective)|resign(?:ed|ation)?\\s+(?:effective(?:\\s+on)?|on|as\\s+of)|stepp?(?:ed|ing)\\s+down\\s+(?:effective|on)|retir(?:ed|ing|ement)\\s+(?:effective|on)|occurred\\s+(?:on)?|since|as\\s+of)\\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
  new RegExp(
    `\\b(?:passed\\s+away|died|death\\s+of)\\b[^.;\\n]{0,65}?\\b(?:on\\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
  new RegExp(
    `\\b(?:resign(?:ed|ation)?|stepp?(?:ed|ing)\\s+down|retir(?:ed|ing|ement)|vacated|occurred)\\b[^.;\\n]{0,65}?\\b(?:effective(?:\\s+on)?|on|since|as\\s+of)?\\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
];

const APPLY_UNTIL_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `\\b(?:applications?|letters?\\s+of\\s+interest|statements?\\s+of\\s+interest|resumes?|interested\\s+(?:persons?|residents?|citizens?|electors?|candidates?|voters?)|apply|submit(?:ted)?|filing\\s+deadline|deadline\\s+to\\s+apply|petitions?)\\b[^.;\\n]{0,95}?\\b(?:by|before|until|no\\s+later\\s+than|on\\s+or\\s+before|due(?:\\s+by)?|close[sd]?(?:\\s+on)?|deadline(?:\\s+is|\\s+of|:)?)\\s*(?:\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|noon),?\\s*(?:on\\s+)?)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
  new RegExp(
    `\\b(?:apply\\s+until|application\\s+deadline|deadline\\s+for\\s+(?:applications?|submissions?))\\s*[:–—-]?\\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
];

const FILL_MEETING_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `\\b(?:fill\\s+(?:the\\s+|this\\s+|a\\s+)?vacanc(?:y|ies)|make\\s+(?:the\\s+|an\\s+)?appointment|appoint\\s+(?:a\\s+|an\\s+)?(?:successor|replacement|member|trustee|council\\s*member|director|commissioner|supervisor)|intent\\s+to\\s+appoint|intends?\\s+to\\s+fill)\\b[^.;\\n]{0,95}?\\b(?:on|at\\s+its\\s+[^.;\\n]{0,40}?meeting\\s+(?:on|of)|scheduled\\s+for|set\\s+for)\\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?${VACANCY_DATE_CAPTURE}\\b`,
    'iu',
  ),
];

const TERM_END_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `\\b(?:unexpired\\s+term|term\\s+(?:of\\s+office\\s+)?(?:ends?|ending|expir(?:es|ing)|runs?\\s+(?:through|thru|until)))\\b[^.;\\n]{0,45}?\\b(?:on|in|through|thru|until)?\\s*(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?(${VACANCY_DATE_CAPTURE.slice(1, -1)}|[A-Za-z]{3,9}\\.?,?\\s+20\\d{2}|20\\d{2})\\b`,
    'iu',
  ),
];

function extractVacancyCause(text: string): VacancyCause {
  if (
    /\b(?:passed\s+away|passing\s+of|death\s+of|deceased|died|untimely\s+passing|due\s+to\s+death)\b/iu.test(
      text,
    )
  ) {
    return 'died';
  }
  if (
    /\b(?:elected\s+(?:as\s+)?(?:mayor|county|state|senator|representative|commissioner|supervisor|judge|governor)|assumed\s+(?:the\s+)?office\s+of|became\s+mayor|moved\s+to\s+another\s+office|took\s+office\s+as|sworn\s+in\s+as\s+mayor)\b/iu.test(
      text,
    )
  ) {
    return 'moved_to_another_office';
  }
  if (
    /\b(?:no\s+(?:candidate|person|one)\s+filed|nobody\s+filed|lack\s+of\s+candidates|no\s+filings?\s+received|failure\s+to\s+elect|no\s+nominations?\s+filed)\b/iu.test(
      text,
    )
  ) {
    return 'nobody_filed';
  }
  if (
    /\b(?:removed\s+from\s+office|forfeiture\s+of\s+office|disqualified|moved\s+out\s+of\s+(?:the\s+)?(?:district|ward|city|town|village)|no\s+longer\s+resides)\b/iu.test(
      text,
    )
  ) {
    return 'removed';
  }
  if (
    /\b(?:resign(?:ed|ation|ing)?|stepp?(?:ed|ing)\s+down|retir(?:ed|ement|ing))\b/iu.test(text)
  ) {
    return 'resigned';
  }
  if (/\b(?:term\s+expired|expiration\s+of\s+term)\b/iu.test(text)) {
    return 'term_expired';
  }
  return 'unspecified';
}

function extractVacancyTimingAndCause(text: string): {
  readonly since: IsoDate | null;
  readonly reason: VacancyCause;
  readonly applyUntil: IsoDate | null;
  readonly fillMeetingDate: IsoDate | null;
  readonly termEnd: string | null;
  readonly provisionalAppointment: boolean;
} {
  let since: IsoDate | null = null;
  for (const re of SINCE_DATE_PATTERNS) {
    const m = re.exec(text);
    const parsed = parseFlexibleVacancyDate(m?.[1]);
    if (parsed !== null) {
      since = parsed;
      break;
    }
  }

  let applyUntil: IsoDate | null = null;
  for (const re of APPLY_UNTIL_PATTERNS) {
    const m = re.exec(text);
    const parsed = parseFlexibleVacancyDate(m?.[1]);
    if (parsed !== null) {
      applyUntil = parsed;
      break;
    }
  }

  let fillMeetingDate: IsoDate | null = null;
  for (const re of FILL_MEETING_PATTERNS) {
    const m = re.exec(text);
    const parsed = parseFlexibleVacancyDate(m?.[1]);
    if (parsed !== null) {
      fillMeetingDate = parsed;
      break;
    }
  }

  let termEnd: string | null = null;
  for (const re of TERM_END_PATTERNS) {
    const m = re.exec(text);
    const parsed = parseVacancyMonthYear(m?.[1]);
    if (parsed !== null) {
      termEnd = parsed;
      break;
    }
  }

  const provisionalAppointment =
    /\b(?:provisional\s+appointment|education\s+code\s*(?:section|§|sec\.?)?\s*509[12])\b/iu.test(
      text,
    );

  return {
    since,
    reason: extractVacancyCause(text),
    applyUntil,
    fillMeetingDate,
    termEnd,
    provisionalAppointment,
  };
}

const VACANCY_SIGNAL_RE =
  /\b(?:notice\s+of\s+(?:a\s+)?vacanc(?:y|ies)|vacant\s+(?:seat|position|office)|midterm\s+vacancy|provisional\s+appointment|(?:to\s+fill|filling)\s+(?:a\s+|the\s+|an\s+|two\s+|three\s+)?(?:unexpired\s+)?vacanc(?:y|ies)|(?:council|school\s+board|board|mayor|trustee|supervisor|commissioner|alderman|village|township|auditor|sheriff|clerk|constable)\s+vacanc(?:y|ies)|vacancy\s+(?:on|in)\s+(?:the\s+)?(?:city|town|village|borough|county|school|board|council|fire|water|hospital|metropolitan|special|conservation)|unexpired\s+term|25-2022|32-1-808|5092)\b/iu;

const NEWS_ARTICLE_OR_NON_NOTICE_RE =
  /^\s*(?:by\s+[A-Z][a-z]+\s+[A-Z][a-z]+\s*[|—-]|staff\s+report|editorial|opinion|letter\s+to\s+the\s+editor|sports|obituaries)\b/iu;

const MINUTES_WITHOUT_OPEN_VACANCY_RE =
  /\b(?:called\s+to\s+order|motion\s+carried|adjourned\s+at)\b/iu;

function inferStateFromVacancyText(text: string, fallbackState: string): string {
  const cleanFallback = fallbackState.trim().toUpperCase();
  const explicitHits = new Set<string>();
  for (const [code, full] of Object.entries(VACANCY_STATE_NAMES)) {
    const fullRe = new RegExp(`\\b(?:State\\s+of\\s+${full}|,\\s*${full})\\b`, 'iu');
    const codeZipRe = new RegExp(`,\\s*${code}\\s+\\d{5}\\b`, 'u');
    if (fullRe.test(text) || codeZipRe.test(text)) {
      explicitHits.add(code);
    }
  }
  if (explicitHits.size === 1) {
    const [only] = explicitHits;
    if (only !== undefined) return only;
  }
  return STATE_CODE_RE.test(cleanFallback) ? cleanFallback : 'US';
}

function extractVacancySeatLabelAndCount(text: string): {
  readonly seatLabel: string | null;
  readonly seatCount: number;
} {
  const multiSeats =
    /\b(seats?|wards?|districts?|positions?|zones?|trustee\s+areas?|subdistricts?|regions?)\s+(\d+|[A-Z])\s+(?:and|&)\s+(\d+|[A-Z])\b/iu.exec(
      text,
    );
  if (multiSeats?.[1] && multiSeats[2] && multiSeats[3]) {
    return {
      seatLabel: `${toTitleCase(multiSeats[1])} ${multiSeats[2]} and ${multiSeats[3]}`,
      seatCount: 2,
    };
  }

  const singleSeat =
    /\b((?:ward|district|subdistrict|seat|position|zone|region|trustee\s+area|place)\s+(?:#|no\.?\s*)?(?:\d+|[A-Z]|east|west|north|south)|at[-\s]large)\b/iu.exec(
      text,
    );
  const seatLabel = singleSeat?.[1] ? singleSeat[1].replace(/\s+/gu, ' ').trim() : null;

  const countWordMap: Readonly<Record<string, number>> = {
    two: 2,
    three: 3,
    four: 4,
    '2': 2,
    '3': 3,
    '4': 4,
  };
  const multiCount =
    /\b(two|three|four|[2-4])\s*(?:\(\d+\)\s*)?(?:vacan(?:t\s+)?(?:seats?|positions?|vacancies|trustees?|directors?|members?|council\s*seats?)|vacancies)\b/iu.exec(
      text,
    );
  const rawCount = multiCount?.[1]?.toLowerCase();
  const seatCount = rawCount ? (countWordMap[rawCount] ?? 1) : 1;
  return { seatLabel, seatCount };
}

function extractVacancyEntityName(
  title: string,
  body: string,
  provided: string | null | undefined,
): string | null {
  if (provided && provided.trim() !== '') {
    return provided.replace(/\s+/gu, ' ').trim();
  }
  const combined = `${title}\n${body.slice(0, 700)}`;
  const patterns: readonly RegExp[] = [
    /\b((?:City|Town|Village|Borough)\s+of\s+[A-Z][A-Za-z'.-]+(?:\s+(?!City\b|Town\b|Village\b|Borough\b|Council\b|Board\b|Mayor\b|Ward\b|District\b|Seat\b|Position\b|Supervisor\b|Trustee\b|Commissioner\b|Notice\b|Vacancy\b)[A-Z][A-Za-z'.-]+){0,3})\b/u,
    /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,4}\s+(?:Community\s+School\s+District|Unified\s+School\s+District|Consolidated\s+School\s+District|Union\s+(?:Elementary\s+)?School\s+District|Public\s+Schools?|Area\s+School\s+District|School\s+District(?:\s+(?:No\.?\s*)?\d+)?|Community\s+College\s+District|Educational\s+Service\s+Unit\s+\d+|Fire\s+(?:Protection\s+)?District(?:\s+(?:No\.?\s*)?\d+)?|Water\s+District(?:\s+(?:No\.?\s*)?\d+)?|Public\s+Hospital\s+District(?:\s+(?:No\.?\s*)?\d+)?|Conservation\s+District|Metropolitan\s+District(?:\s+Nos?\.?\s*[\d-]+)?|Township|Borough|County))\b/u,
  ];
  for (const re of patterns) {
    const m = re.exec(combined);
    if (m?.[1]) {
      return m[1].replace(/\s+/gu, ' ').trim();
    }
  }
  return null;
}

/**
 * Extracts a structured vacancy record (`since`, `reason`, `applyUntil`, `fillMeetingDate`,
 * `termEnd`, `provisionalAppointment`, `seatCount`, `seatLabel`, `office`) from a public notice
 * list preview or detail text. Strips all personal contacts in memory, drops recall questions,
 * appointed advisory/planning/library/parks/budget/utility boards, non-notice news items, and
 * meeting minutes that do not announce an open vacancy. Never seats a new officeholder.
 */
export function extractVacancyNotice(input: VacancyNoticeInput): VacancyNoticeRecord | null {
  const title = unglueNoticeText(input.title ?? '').trim();
  const rawCombined = `${title}\n${unglueNoticeText(input.body)}`;
  const scrubbed = stripNoticePii(rawCombined);
  const cleaned = scrubbed.cleaned;

  if (cleaned === '') return null;
  if (RECALL_ELECTION_OR_QUESTION_RE.test(cleaned)) return null;
  if (APPOINTED_BOARD_STOP_RE.test(cleaned)) return null;
  if (!VACANCY_SIGNAL_RE.test(cleaned)) return null;
  if (
    NEWS_ARTICLE_OR_NON_NOTICE_RE.test(cleaned) &&
    !/\b(?:public\s+notice|legal\s+notice|notice\s+of\s+vacancy|25-2022|5092|32-1-808)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (
    MINUTES_WITHOUT_OPEN_VACANCY_RE.test(cleaned) &&
    !/\b(?:notice\s+of\s+vacancy|applications?|letters?\s+of\s+interest|intent\s+to\s+appoint|provisional\s+appointment|petition\s+for\s+special\s+election|32-1-808|25-2022|5092)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }

  const office = extractNoticeOffice(cleaned, false);
  if (office === null) return null;

  const entityName = extractVacancyEntityName(title, scrubbed.cleaned, input.entityName);
  if (entityName === null) return null;

  const timing = extractVacancyTimingAndCause(cleaned);
  const { seatLabel, seatCount } = extractVacancySeatLabelAndCount(cleaned);
  const state = inferStateFromVacancyText(rawCombined, input.state);
  const noticeIds = input.noticeId && input.noticeId.trim() !== '' ? [input.noticeId.trim()] : [];
  const publishedDate =
    input.publishedDate && isValidIsoDate(input.publishedDate) ? input.publishedDate : null;

  const quoteParts = [
    entityName,
    office,
    seatLabel,
    timing.since ? `since ${timing.since}` : null,
    timing.reason !== 'unspecified' ? timing.reason : null,
    timing.applyUntil ? `apply until ${timing.applyUntil}` : null,
  ].filter((p): p is string => p !== null && p !== '');

  return {
    portalId: input.portalId,
    noticeIds,
    state,
    county: input.county?.trim() || null,
    entityName,
    office,
    seatLabel,
    seatCount,
    since: timing.since,
    reason: timing.reason,
    applyUntil: timing.applyUntil,
    fillMeetingDate: timing.fillMeetingDate,
    termEnd: timing.termEnd,
    provisionalAppointment: timing.provisionalAppointment,
    publishedDate,
    sourceUrl: input.sourceUrl ?? null,
    quote: quoteParts.join(' | ').slice(0, 300),
    piiTokensStripped: scrubbed.strippedCount,
  };
}

/**
 * Parses an ASPX public-notice search result list HTML (Iowa, Nebraska, and the 19 additional
 * ASPX statewide portals) using list preview text and notice record IDs without opening detail
 * pages (which frequently gate behind a bot challenge).
 */
export function parseAspxVacancyListHtml(
  html: string,
  portalId: StatutoryNoticePortalId,
): readonly VacancyNoticeRecord[] {
  const portal = getStatutoryNoticePortal(portalId);
  const $ = load(html);
  const out: VacancyNoticeRecord[] = [];

  $('tr, .notice-item, .search-result').each((_, el) => {
    const row = $(el);
    const text = row.text().replace(/\s+/gu, ' ').trim();
    if (text.length < 30 || !VACANCY_SIGNAL_RE.test(text)) return;

    const idAttr =
      row.attr('data-notice-id') ??
      row.find('[data-notice-id]').attr('data-notice-id') ??
      row.find('input[name*="hdnId"], input[id*="hdnId"]').attr('value') ??
      /Details\.aspx\?(?:[^"'\s]*&)?ID=(\d+)/iu.exec(row.html() ?? '')?.[1] ??
      /\b(?:Notice\s*ID|Record\s*ID)\s*[:#]?\s*(\d{4,10})\b/iu.exec(text)?.[1] ??
      null;

    const dateText =
      row.find('.notice-date, .pub-date, td:nth-child(2)').first().text().trim() ||
      /\b(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2})\b/u.exec(text)?.[1] ||
      null;
    const publishedDate = parseFlexibleVacancyDate(dateText);

    const countyText =
      row.find('.notice-county, .county').first().text().trim() ||
      /\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\s+County\b/u.exec(text)?.[1] ||
      null;

    const record = extractVacancyNotice({
      portalId,
      noticeId: idAttr,
      state: portal.state,
      county: countyText,
      body: text,
      publishedDate,
      sourceUrl: portal.baseUrl,
    });
    if (record !== null) out.push(record);
  });

  return deduplicateVacancyNotices(out);
}

/**
 * Parses California Public Notice (`capublicnotice.com/search/query`) list HTML, extracting
 * Education Code 5092 provisional-appointment and vacancy notices while never seating from a
 * truncated preview.
 */
export function parseCaVacancyListHtml(html: string): readonly VacancyNoticeRecord[] {
  const $ = load(html);
  const out: VacancyNoticeRecord[] = [];

  $('.notice, .notice-row, .search-result, article, tr').each((_, el) => {
    const node = $(el);
    const text = node.text().replace(/\s+/gu, ' ').trim();
    if (text.length < 30 || !VACANCY_SIGNAL_RE.test(text)) return;

    const href = node.find('a[href]').first().attr('href') ?? null;
    let sourceUrl = 'https://www.capublicnotice.com/search/query';
    let noticeId: string | null = null;
    if (href !== null) {
      try {
        const resolved = new URL(href, 'https://www.capublicnotice.com/');
        sourceUrl = resolved.href;
        noticeId =
          resolved.searchParams.get('id') ??
          /\/(\d{4,12})(?:\/|$)/u.exec(resolved.pathname)?.[1] ??
          null;
      } catch {
        // Keep fallback URL
      }
    }

    const title = node.find('h2, h3, h4, .notice-title, a').first().text().trim();
    const dateMatch =
      /\b(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|[A-Z][a-z]+\s+\d{1,2},\s+20\d{2})\b/u.exec(
        text,
      )?.[1] ?? null;
    const record = extractVacancyNotice({
      portalId: 'ca-public-notices',
      noticeId,
      state: 'CA',
      title,
      body: text,
      publishedDate: parseFlexibleVacancyDate(dateMatch),
      sourceUrl,
    });
    if (record !== null) out.push(record);
  });

  return deduplicateVacancyNotices(out);
}

/**
 * Parses Newz-platform search result HTML for Kansas (`kansaspublicnotices.com`) and North Dakota
 * (`ndpublicnotices.com`), filtering out plain newspaper articles and extracting statutory vacancy
 * notices (such as K.S.A. 25-2022 school board vacancies).
 */
export function parseNewzVacancyListHtml(
  html: string,
  portalId: 'ks-public-notices' | 'nd-public-notices',
): readonly VacancyNoticeRecord[] {
  const portal = getStatutoryNoticePortal(portalId);
  const $ = load(html);
  const out: VacancyNoticeRecord[] = [];

  $('.notice, .search-result, .result-row, article, tr').each((_, el) => {
    const node = $(el);
    const text = node.text().replace(/\s+/gu, ' ').trim();
    if (text.length < 30 || !VACANCY_SIGNAL_RE.test(text)) return;

    const href = node.find('a[href]').first().attr('href') ?? null;
    let sourceUrl = portal.baseUrl;
    let noticeId: string | null = null;
    if (href !== null) {
      try {
        const resolved = new URL(href, portal.baseUrl);
        sourceUrl = resolved.href;
        noticeId = /\/(\d{4,12})(?:\/|$)/u.exec(resolved.pathname)?.[1] ?? null;
      } catch {
        // Keep base URL
      }
    }

    const title = node.find('h2, h3, h4, .title, a').first().text().trim();
    const dateMatch =
      /\b(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|[A-Z][a-z]+\s+\d{1,2},\s+20\d{2})\b/u.exec(
        text,
      )?.[1] ?? null;
    const record = extractVacancyNotice({
      portalId,
      noticeId,
      state: portal.state,
      title,
      body: text,
      publishedDate: parseFlexibleVacancyDate(dateMatch),
      sourceUrl,
    });
    if (record !== null) out.push(record);
  });

  return deduplicateVacancyNotices(out);
}

/**
 * Parses a Utah Public Notice Website (`https://www.utah.gov/pmn/sitemap/notice/<id>.html`)
 * detail page using its fixed labels (`Entity`, `Public Body`, `Notice Title`, `Notice Tags`,
 * `Event Start Date`, `Event End Date`, `Description` / body). Handles generic titles such as
 * `"Public Notice"` by inspecting the body and public-body labels.
 */
export function parseUtahPmnNoticeHtml(
  html: string,
  sourceUrl: string,
): VacancyNoticeRecord | null {
  const $ = load(html);
  const labels = new Map<string, string>();

  $('dt').each((_, dt) => {
    const key = $(dt)
      .text()
      .replace(/[:\s]+$/u, '')
      .trim()
      .toLowerCase();
    const val = $(dt).next('dd').text().replace(/\s+/gu, ' ').trim();
    if (key !== '' && val !== '') labels.set(key, val);
  });
  $('tr').each((_, tr) => {
    const cells = $(tr).children('th, td');
    if (cells.length >= 2) {
      const key = cells
        .eq(0)
        .text()
        .replace(/[:\s]+$/u, '')
        .trim()
        .toLowerCase();
      const val = cells.eq(1).text().replace(/\s+/gu, ' ').trim();
      if (key !== '' && val !== '' && !labels.has(key)) labels.set(key, val);
    }
  });

  const bodyText = $('body').text().replace(/\s+/gu, ' ').trim();
  const pickLabel = (name: string): string | null => {
    const direct = labels.get(name.toLowerCase());
    if (direct) return direct;
    const re = new RegExp(`\\b${name}\\s*:\\s*([^\\n|]{2,140})`, 'iu');
    return re.exec(bodyText)?.[1]?.trim() ?? null;
  };

  const entity = pickLabel('Entity');
  const publicBody = pickLabel('Public Body');
  const noticeTitle = pickLabel('Notice Title') ?? $('h1, h2').first().text().trim();
  const eventStart = pickLabel('Event Start Date');
  const description = pickLabel('Description') ?? bodyText;
  const noticeId = /\/notice\/(\d+)\.html/iu.exec(sourceUrl)?.[1] ?? null;

  const combinedBody = [publicBody, noticeTitle, description].filter(Boolean).join('\n');
  return extractVacancyNotice({
    portalId: 'utah-pmn',
    noticeId,
    state: 'UT',
    entityName: entity,
    title: [noticeTitle, publicBody].filter(Boolean).join(' — '),
    body: combinedBody,
    publishedDate: parseFlexibleVacancyDate(eventStart),
    sourceUrl,
  });
}

function vacancyDedupeKey(record: VacancyNoticeRecord): string {
  const norm = (s: string | null) =>
    (s ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, ' ')
      .trim();
  return [
    record.state,
    norm(record.entityName),
    norm(record.office),
    norm(record.seatLabel),
    record.since ?? '',
  ].join('|');
}

/**
 * Deduplicates repeated vacancy notices printed 2 to 4 times across days or queries for the same
 * seat, keeping the earliest publication date, richest `since`/`reason`/`applyUntil`/`termEnd`,
 * and every observed portal record ID.
 */
export function deduplicateVacancyNotices(
  records: readonly VacancyNoticeRecord[],
): readonly VacancyNoticeRecord[] {
  const byKey = new Map<string, VacancyNoticeRecord>();
  for (const record of records) {
    const key = vacancyDedupeKey(record);
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, record);
      continue;
    }
    const mergedIds = [...new Set([...existing.noticeIds, ...record.noticeIds])].sort();
    const earliestPublished =
      existing.publishedDate !== null && record.publishedDate !== null
        ? existing.publishedDate <= record.publishedDate
          ? existing.publishedDate
          : record.publishedDate
        : (existing.publishedDate ?? record.publishedDate);
    byKey.set(key, {
      ...existing,
      noticeIds: mergedIds,
      county: existing.county ?? record.county,
      seatCount: Math.max(existing.seatCount, record.seatCount),
      since: existing.since ?? record.since,
      reason: existing.reason !== 'unspecified' ? existing.reason : record.reason,
      applyUntil: existing.applyUntil ?? record.applyUntil,
      fillMeetingDate: existing.fillMeetingDate ?? record.fillMeetingDate,
      termEnd: existing.termEnd ?? record.termEnd,
      provisionalAppointment: existing.provisionalAppointment || record.provisionalAppointment,
      publishedDate: earliestPublished,
      sourceUrl: existing.sourceUrl ?? record.sourceUrl,
      piiTokensStripped: existing.piiTokensStripped + record.piiTokensStripped,
    });
  }
  return [...byKey.values()].sort((a, b) => {
    const cmpState = a.state.localeCompare(b.state);
    if (cmpState !== 0) return cmpState;
    const cmpEntity = a.entityName.localeCompare(b.entityName);
    if (cmpEntity !== 0) return cmpEntity;
    return a.office.localeCompare(b.office);
  });
}

export type FetchVacancyNoticesResult = {
  readonly portalId: StatutoryNoticePortalId;
  readonly state: string;
  readonly startDate: IsoDate;
  readonly endDate: IsoDate;
  readonly records: readonly VacancyNoticeRecord[];
  readonly requestsMade: number;
  readonly refused: boolean;
};

/**
 * Fetches California Public Notice vacancy queries over a lookback window strictly in memory
 * (`transientStream: true`) using quoted phrases and plain GET requests.
 */
export async function fetchCaVacancyNotices(
  ctx: RunContext,
  opts: {
    readonly windowDays?: number;
    readonly phrases?: readonly string[];
  } = {},
): Promise<FetchVacancyNoticesResult> {
  const { startDate, endDate } = vacancyNoticeWindow(
    ctx.today,
    opts.windowDays ?? DEFAULT_VACANCY_WINDOW_DAYS,
  );
  const phrases = opts.phrases ?? CA_VACANCY_PHRASES;
  const collected: VacancyNoticeRecord[] = [];
  let requestsMade = 0;
  let refused = false;

  for (const phrase of phrases) {
    const url = buildCaVacancySearchUrl({ phrase, startDate, endDate, page: 1 });
    const chunks: Uint8Array[] = [];
    const res = await ctx.fetcher.stream(
      {
        url,
        class: 'adapter',
        state: 'CA',
        maxBytes: 4_000_000,
        transientStream: true,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    requestsMade += 1;
    if (res.kind === 'challenge' || res.kind === 'disallowed') {
      refused = true;
      break;
    }
    if (res.kind !== 'streamed' || res.aborted || res.status !== 200) continue;
    const html = Buffer.concat(chunks).toString('utf8');
    collected.push(...parseCaVacancyListHtml(html));
  }

  return {
    portalId: 'ca-public-notices',
    state: 'CA',
    startDate,
    endDate,
    records: deduplicateVacancyNotices(collected),
    requestsMade,
    refused,
  };
}

// --- Minnesota Full-Notice Newspaper Township Clerk Extractor -----------------------------------

/** Date of the March 2026 Minnesota annual town election (Minn. Stat. 205.075, subd. 1). */
export const MN_MARCH_2026_ELECTION_DATE: IsoDate = '2026-03-10';

/** Next even-year March town election date ending the two-year clerk term elected in March 2026. */
export const MN_MARCH_2026_CLERK_TERM_END: IsoDate = '2028-03-14';

export type MnPaperTownNoticeInput = {
  readonly county: string;
  readonly allowedTowns: ReadonlyMap<string, { readonly town: string; readonly censusKey: string }>;
  readonly title: string;
  readonly body: string;
  readonly publishedDate: IsoDate | null | undefined;
  readonly url: string | null;
};

export type MnPaperTownNoticeClerk = {
  readonly state: 'MN';
  readonly county: string;
  readonly town: string;
  readonly censusKey: string;
  readonly office: 'Clerk' | 'Clerk-Treasurer';
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly publishedDate: IsoDate;
  readonly termEnd: IsoDate;
  readonly sourceUrl: string | null;
  readonly quote: string;
};

export type MnPaperTownNoticeHeld = {
  readonly town: string;
  readonly county: string;
  readonly publishedDate: IsoDate | null;
  readonly reason: 'printed_before_march_2026_election' | 'appointed_or_non_elected';
};

export type MnPaperTownNoticeResult = {
  readonly records: readonly MnPaperTownNoticeClerk[];
  readonly held: readonly MnPaperTownNoticeHeld[];
};

const MN_CLERK_SKIP_ROLE_RE =
  /\b(?:deputy|assistant|acting|interim|appointed|planning|zoning|road|maintenance|attorney|notary|publisher|editor|chair(?:man|woman|person)?|supervisor|treasurer\s+only)\b/iu;

const MN_CLERK_BEFORE_RE =
  /(?:(?:[Tt]own(?:ship)?|TOWN(?:SHIP)?)\s+)?((?:[Cc]lerk|CLERK)(?:\s*\/\s*(?:[Tt]reasurer|TREASURER)|-(?:[Tt]reasurer|TREASURER))?)\s*[,:\-–—]?\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})/gu;

const MN_CLERK_AFTER_RE =
  /([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s*(?:,|\s+-|\s+–|\s+—|\s+)\s*(?:(?:[Tt]own(?:ship)?|TOWN(?:SHIP)?)\s+)?((?:[Cc]lerk|CLERK)(?:\s*\/\s*(?:[Tt]reasurer|TREASURER)|-(?:[Tt]reasurer|TREASURER))?)\b/gu;

const MN_TOWN_KEY = (value: string): string =>
  value
    .toLowerCase()
    .replace(/\b(?:township|town\s+of|twp\.?)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

function matchAllowedMnTown(
  heading: string,
  allowedTowns: ReadonlyMap<string, { readonly town: string; readonly censusKey: string }>,
): { readonly town: string; readonly censusKey: string } | null {
  const normalized = heading.toLowerCase().replace(/[^a-z0-9]+/gu, ' ');
  const matches: { readonly town: string; readonly censusKey: string; readonly len: number }[] = [];
  for (const [key, spec] of allowedTowns) {
    const cleanKey = MN_TOWN_KEY(key);
    if (cleanKey === '') continue;
    const escaped = cleanKey.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    const townRe = new RegExp(`\\b${escaped}(?:\\s+(?:township|twp|town))?\\b`, 'iu');
    if (townRe.test(normalized)) {
      matches.push({ ...spec, len: cleanKey.length });
    }
  }
  if (matches.length === 0) return null;
  matches.sort((a, b) => b.len - a.len);
  const best = matches[0];
  if (best === undefined) return null;
  // Require a unique longest match so overlapping fragments never misassign a township.
  const tied = matches.filter((m) => m.len === best.len && m.censusKey !== best.censusKey);
  return tied.length === 0 ? { town: best.town, censusKey: best.censusKey } : null;
}

function cleanClerkCandidate(rawName: string): {
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
} | null {
  const trimmed = rawName
    .replace(/^(?:signed|submitted|by|contact|attn|attention|clerk|township|town)\s+/giu, '')
    .replace(/\s+(?:clerk|township|town|notice|meeting|at|on|for|the|is|will|has|of)$/giu, '')
    .replace(/(?<!\b(?:Jr|Sr))\.+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '' || trimmed.length > 80) return null;
  if (looksPersonal(trimmed) || hasOrganisationWord(trimmed)) return null;
  if (EXCLUDED_NON_ELECTED_ROLE_RE.test(trimmed) || MN_CLERK_SKIP_ROLE_RE.test(trimmed))
    return null;
  if (!PERSON_NAME_RE.test(trimmed)) return null;
  const parts = parseName(trimmed, 'first_last');
  if (!parts.first || !parts.last) return null;
  // Reject month names, street suffixes, or notice words mistaken for a person name.
  if (
    /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Notice|Annual|Meeting|Election|Board|Supervisors|County|State|Minnesota|Public|Township|Town\s+Hall|Road|Street|Avenue|Filing|Office|Polling|Place|Ballot|Voters|Tax|Levy|Equalization)\b/iu.test(
      trimmed,
    )
  ) {
    return null;
  }
  return {
    name: trimmed,
    first: parts.first,
    middle: parts.middle ?? null,
    last: parts.last,
  };
}

/**
 * Extracts sitting Minnesota town clerks from full-text newspaper township notices (such as Pope
 * County Tribune WordPress posts and Lake City Graphic weekly township notice pages).
 *
 * Enforces:
 * - Strict county-scoped township matching against `allowedTowns` (excluding neighboring-county
 *   towns printed on the same regional page).
 * - Strict post-election freshness guard: notices printed before `2026-03-10` (the March 2026
 *   Minnesota annual town election) are returned in `held` and never seated.
 * - Matches full clerk names printed either before or after the word `Clerk` (including
 *   `Name, Clerk` and `Clerk: Name`), skipping deputy/interim/appointed roles and stripping PII.
 * - Keeps the newest post-election notice per township when a clerk changes during the year.
 */
export function extractMnPaperTownNoticeClerks(
  notices: readonly MnPaperTownNoticeInput[],
  minPublishedDate: IsoDate = MN_MARCH_2026_ELECTION_DATE,
): MnPaperTownNoticeResult {
  const newestByTown = new Map<string, MnPaperTownNoticeClerk>();
  const held: MnPaperTownNoticeHeld[] = [];

  for (const notice of notices) {
    const cleanTitle = stripNoticePii(unglueNoticeText(notice.title)).cleaned;
    const cleanBody = stripNoticePii(unglueNoticeText(notice.body)).cleaned;
    const matchedTown = matchAllowedMnTown(cleanTitle, notice.allowedTowns);
    if (matchedTown === null) continue;

    const pubDate = notice.publishedDate?.trim() ?? null;
    if (pubDate === null || !isValidIsoDate(pubDate) || pubDate < minPublishedDate) {
      held.push({
        town: matchedTown.town,
        county: notice.county,
        publishedDate: pubDate !== null && isValidIsoDate(pubDate) ? pubDate : null,
        reason: 'printed_before_march_2026_election',
      });
      continue;
    }

    if (/\b(?:clerk\s+is\s+appointed|appointed\s+(?:town(?:ship)?\s+)?clerk)\b/iu.test(cleanBody)) {
      held.push({
        town: matchedTown.town,
        county: notice.county,
        publishedDate: pubDate,
        reason: 'appointed_or_non_elected',
      });
      continue;
    }

    const candidates: {
      readonly parsed: NonNullable<ReturnType<typeof cleanClerkCandidate>>;
      readonly office: 'Clerk' | 'Clerk-Treasurer';
      readonly offset: number;
    }[] = [];

    const scan = (pattern: RegExp, nameIdx: 1 | 2, roleIdx: 1 | 2) => {
      pattern.lastIndex = 0;
      for (const match of cleanBody.matchAll(pattern)) {
        const offset = match.index;
        const start = Math.max(0, offset - 24);
        const end = Math.min(cleanBody.length, offset + match[0].length + 24);
        const context = cleanBody.slice(start, end);
        if (
          /\b(?:deputy|assistant|acting|interim|appointed)\s+(?:town(?:ship)?\s+)?clerk\b/iu.test(
            context,
          )
        ) {
          continue;
        }
        const rawName = match[nameIdx] ?? '';
        const rawRole = match[roleIdx] ?? '';
        const parsed = cleanClerkCandidate(rawName);
        if (parsed === null) continue;
        const office: 'Clerk' | 'Clerk-Treasurer' = /treasurer/iu.test(rawRole)
          ? 'Clerk-Treasurer'
          : 'Clerk';
        candidates.push({ parsed, office, offset });
      }
    };

    // Signature lines appear near the end of full township notices; order by text offset so the
    // final valid signature occurrence wins regardless of whether "Clerk" comes before or after.
    scan(MN_CLERK_AFTER_RE, 1, 2);
    scan(MN_CLERK_BEFORE_RE, 2, 1);
    candidates.sort((a, b) => a.offset - b.offset);

    const chosen = candidates.at(-1);
    if (chosen === undefined) continue;

    const record: MnPaperTownNoticeClerk = {
      state: 'MN',
      county: notice.county,
      town: matchedTown.town,
      censusKey: matchedTown.censusKey,
      office: chosen.office,
      name: chosen.parsed.name,
      first: chosen.parsed.first,
      middle: chosen.parsed.middle,
      last: chosen.parsed.last,
      publishedDate: pubDate,
      termEnd: MN_MARCH_2026_CLERK_TERM_END,
      sourceUrl: notice.url,
      quote: `${matchedTown.town} Township | ${chosen.office} | ${chosen.parsed.name} | ${pubDate}`,
    };

    const existing = newestByTown.get(matchedTown.censusKey);
    if (existing === undefined || record.publishedDate >= existing.publishedDate) {
      newestByTown.set(matchedTown.censusKey, record);
    }
  }

  return {
    records: [...newestByTown.values()].sort((a, b) => a.town.localeCompare(b.town)),
    held,
  };
}

// --- Missouri & Arkansas County Election Notice Board-Member Extractor ---------------------------

export const COLUMN_TRUNCATION_LIMIT = 8950;

export type CountyElectionNoticeScope = 'county' | 'municipal' | 'township' | 'district' | 'state';

export type CountyElectionNoticeInput = {
  readonly state: 'MO' | 'AR';
  readonly county: string | null;
  readonly title?: string | null;
  readonly body: string;
  readonly publishedDate?: IsoDate | null;
  readonly electionDate?: IsoDate | null;
  readonly asOfDate?: IsoDate | null;
  readonly sourceUrl?: string | null;
  /** Set true when the feed text was cut at the 9,000-character limit. */
  readonly textTruncated?: boolean;
  /** When true (default), Arkansas extraction keeps county/municipal/township/district offices only. */
  readonly localOnly?: boolean;
};

export type CountyElectionNoticeHolder = {
  readonly state: 'MO' | 'AR';
  readonly county: string | null;
  readonly entityName: string;
  readonly scope: CountyElectionNoticeScope;
  readonly office: string;
  readonly seat: string | null;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly party: string | null;
  readonly voteFor: number;
  readonly candidateCount: number;
  readonly termYears: number | null;
  readonly electionDate: IsoDate | null;
  readonly termEnd: IsoDate | null;
  readonly sourceUrl: string | null;
  readonly quote: string;
};

export type CountyElectionNoticeHeldReason =
  | 'contested'
  | 'truncated_final_contest'
  | 'mixed_column_ambiguous'
  | 'missing_office_or_vote_for'
  | 'term_ended'
  | 'no_candidates_filed';

export type CountyElectionNoticeHeld = {
  readonly entityName: string | null;
  readonly office: string | null;
  readonly reason: CountyElectionNoticeHeldReason;
  readonly detail: string;
};

export type CountyElectionNoticeResult = {
  readonly holders: readonly CountyElectionNoticeHolder[];
  readonly held: readonly CountyElectionNoticeHeld[];
  readonly textTruncated: boolean;
  readonly truncatedFinalContestDropped: boolean;
  readonly strippedPiiCount: number;
};

const WORD_TO_COUNT: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
});

const MONTH_NAME_TO_NUM: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

function parseElectionDateFromText(text: string): IsoDate | null {
  const m =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      text.slice(0, 1200),
    );
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  const month = MONTH_NAME_TO_NUM[m[1].toLowerCase()];
  if (month === undefined) return null;
  const iso = `${m[3]}-${month}-${String(Number(m[2])).padStart(2, '0')}`;
  return isValidIsoDate(iso) ? iso : null;
}

/** First Tuesday after the first Monday in April (Mo. Rev. Stat. 115.121). */
function moAprilMunicipalElectionDate(year: number): IsoDate {
  const apr1 = new Date(Date.UTC(year, 3, 1));
  const firstMonday = 1 + ((8 - apr1.getUTCDay()) % 7);
  const electionDay = firstMonday + 1;
  return `${String(year)}-04-${String(electionDay).padStart(2, '0')}`;
}

function computeMoTermEnd(electionDate: IsoDate | null, termYears: number | null): IsoDate | null {
  if (electionDate === null || termYears === null || termYears < 1 || termYears > 6) return null;
  const year = Number(electionDate.slice(0, 4));
  if (!Number.isInteger(year)) return null;
  return moAprilMunicipalElectionDate(year + termYears);
}

function normalizePersonDisplay(raw: string): string {
  const cleaned = raw
    .replace(/[“”"]/gu, '"')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/"[^"]*"/gu, ' ')
    .replace(/'[^']*'/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return '';
  const isAllCaps = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
  if (!isAllCaps) return cleaned;
  return cleaned
    .split(/\s+/u)
    .map((tok) => {
      if (/^(?:II|III|IV|V)$/u.test(tok)) return tok;
      if (/^(?:JR|SR)\.?$/u.test(tok)) {
        return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
      }
      if (/^MC[A-Z]{2,}$/u.test(tok)) {
        return `Mc${tok.charAt(2).toUpperCase()}${tok.slice(3).toLowerCase()}`;
      }
      if (/^O'[A-Z]+$/u.test(tok)) {
        return `O'${tok.charAt(2).toUpperCase()}${tok.slice(3).toLowerCase()}`;
      }
      if (tok.includes('-')) {
        return tok
          .split('-')
          .map((p) => (p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''))
          .join('-');
      }
      return tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase();
    })
    .join(' ');
}

function parseVoteForCount(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (WORD_TO_COUNT[cleaned] !== undefined) return WORD_TO_COUNT[cleaned];
  if (/^\d{1,2}$/.test(cleaned)) {
    const n = Number(cleaned);
    return n >= 1 && n <= 15 ? n : null;
  }
  return null;
}

function parseCountyNoticeTermYears(raw: string): number | null {
  const m = /\b(one|two|three|four|five|six|[1-6])[-\s]+year\s+term\b/iu.exec(raw);
  if (m?.[1] === undefined) return null;
  const lower = m[1].toLowerCase();
  return WORD_TO_COUNT[lower] ?? Number(lower);
}

const MO_ENTITY_HEADER_RE =
  /\b((?:CITY|TOWN|VILLAGE)\s+OF\s+(?!\b(?:CITY|TOWN|VILLAGE)\s+OF\b)[A-Z][A-Za-z'.-]+(?:[ \t]+(?!\b(?:CITY|TOWN|VILLAGE)\s+OF\b)[A-Za-z'.-]+){0,3}|[A-Z][A-Za-z0-9'.&-]+(?:[ \t]+[A-Za-z0-9'.&-]+){0,4}[ \t]+(?:(?:R-[IVX\d]+|C-\d+|REORGANIZED)[ \t]+)?(?:SCHOOL|FIRE\s+PROTECTION|PUBLIC\s+WATER\s+SUPPLY|WATER\s+SUPPLY|WATER|SPECIAL\s+ROAD|ROAD|NURSING\s+HOME|AMBULANCE|HOSPITAL)\s+DISTRICT(?:\s+(?:NO\.?|#)\s*\d+)?|[A-Z][A-Za-z'.-]+(?:[ \t]+[A-Za-z'.-]+){0,2}[ \t]+TOWNSHIP)\b/gu;

const MO_VOTE_FOR_RE = /\(?\bVOTE\s+FOR\s+(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|\d{1,2})\b\)?/iu;

const MO_OFFICE_HEADING_RE =
  /\b(?:MAYOR|ALDER(?:MAN|WOMAN|PERSON)|COUNCIL\s*(?:MEMBER|MAN|WOMAN|PERSON)?|TRUSTEE|DIRECTOR|BOARD\s+MEMBER|BOARD\s+OF\s+EDUCATION|COMMISSIONER|COLLECTOR|TREASURER|CLERK|MARSHAL|ASSESSOR|SUPERVISOR|ROAD\s+COMMISSIONER)\b/iu;

const MO_BALLOT_MEASURE_RE =
  /^(?:QUESTION|PROPOSITION|ISSUE|AMENDMENT|SPECIAL\s+SCHOOL\s+LEVY|SHALL\s+THE\b|YES\s+NO$|O?YES$|O?NO$)/iu;

const MO_NON_CANDIDATE_LINE_RE =
  /^(?:WRITE[\s-]*IN|NONE|NO\s+CANDIDATES?\s+FILED|SAMPLE\s+BALLOT|OFFICIAL\s+BALLOT|NOTICE\s+OF\s+ELECTION|GENERAL\s+MUNICIPAL\s+ELECTION|PUBLISHED\s+IN|PAGE\s*:?\s*\d+|POLLING\s+PLACES?|ABSENTEE|VOTER|INSTRUCTIONS?)/iu;

function classifyMoEntityScope(entity: string): CountyElectionNoticeScope {
  if (/^(?:CITY|TOWN|VILLAGE)\s+OF\b/iu.test(entity)) return 'municipal';
  if (/\bTOWNSHIP\b/iu.test(entity)) return 'township';
  return 'district';
}

function cleanMoEntityName(raw: string): string {
  const cleaned = raw
    .replace(
      /\s+(?:TUESDAY|WEDNESDAY|MONDAY|THURSDAY|FRIDAY|APRIL|NOVEMBER|GENERAL|MUNICIPAL|ELECTION|MISSOURI|SAMPLE|BALLOT)\b.*$/iu,
      '',
    )
    .replace(/\s+FOR\s+.*$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (/^(?:GENERAL|MUNICIPAL|SPECIAL|ELECTION|COUNTY|STATE|OFFICIAL|SAMPLE)$/iu.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function splitMoCandidateChunk(rawLine: string): readonly string[] {
  const withoutWriteIn = rawLine
    .replace(/\bWRITE[\s-]*IN\b/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (withoutWriteIn === '' || MO_NON_CANDIDATE_LINE_RE.test(withoutWriteIn)) return [];
  if (
    /\b(?:SHALL|TAX|LEVY|BONDS?|POLLS|HOURS|PRECINCT|TOWNSHIP|LIBRARY|HALL|CHURCH|BASEMENT|STREET|AVENUE|HIGHWAY|PUBLISHED|MISSOURI|COUNTY)\b/iu.test(
      withoutWriteIn,
    )
  ) {
    return [];
  }
  const normalized = normalizePersonDisplay(withoutWriteIn);
  if (normalized === '' || looksPersonal(normalized) || hasOrganisationWord(normalized)) return [];
  const tokens = normalized.split(/\s+/u).filter(Boolean);
  if (tokens.length < 2) return [];
  // Detect multiple ALL-CAPS/Title-Case candidate names concatenated onto one line
  // (e.g. "SCOTTY MCMASTERS BOB HEADLEY" or "SHARI WILLIAMS FRAZIER WILL KRAUS") so a
  // multi-candidate contested line can never be mistaken for one unopposed candidate.
  const nonInitialTokens = tokens.filter((t) => !/^(?:[A-Z]\.|Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(t));
  if (nonInitialTokens.length >= 4) {
    const splitNames: string[] = [];
    for (let i = 0; i + 1 < nonInitialTokens.length; i += 2) {
      const pair = `${nonInitialTokens[i] ?? ''} ${nonInitialTokens[i + 1] ?? ''}`.trim();
      if (isExplicitFullName(pair)) splitNames.push(pair);
    }
    if (splitNames.length >= 2) return splitNames;
  }
  return isExplicitFullName(normalized) ? [normalized] : [];
}

function extractMoCountyElectionHolders(
  input: CountyElectionNoticeInput,
  cleanedBody: string,
  textTruncated: boolean,
  strippedPiiCount: number,
): CountyElectionNoticeResult {
  const electionDate = input.electionDate ?? parseElectionDateFromText(cleanedBody);
  const holders: CountyElectionNoticeHolder[] = [];
  const held: CountyElectionNoticeHeld[] = [];

  type PendingContest = {
    readonly entityName: string;
    readonly scope: CountyElectionNoticeScope;
    readonly office: string;
    readonly seat: string | null;
    readonly voteFor: number;
    readonly termYears: number | null;
    readonly candidates: string[];
    sawNoCandidatesFiled: boolean;
  };

  const completedContests: PendingContest[] = [];
  let currentEntity: string | null = null;
  let entityAmbiguous = false;
  let pendingOfficeLines: string[] = [];
  let activeContest: PendingContest | null = null;
  let inBallotMeasure = false;

  const closeContest = (): void => {
    if (activeContest !== null) {
      completedContests.push(activeContest);
      activeContest = null;
    }
  };

  // Expand lines where multiple entities or inline "OFFICE (VOTE FOR ONE) NAME WRITE-IN" appear.
  const rawLines = cleanedBody
    .split('\n')
    .map((l) => l.replace(/\s+/gu, ' ').trim())
    .filter((l) => l !== '');

  for (const line of rawLines) {
    if (MO_BALLOT_MEASURE_RE.test(line)) {
      closeContest();
      pendingOfficeLines = [];
      inBallotMeasure = true;
      continue;
    }

    // Handle inline entity + office + Vote For (e.g. "CITY OF BUNCETON FOR CITY COUNCILMAN (VOTE FOR TWO)")
    const inlineEntityVote =
      /^((?:CITY|TOWN|VILLAGE)\s+OF\s+[A-Z][A-Za-z'.-]+(?:[ \t]+[A-Za-z'.-]+){0,2})\s+(FOR\s+.+)$/iu.exec(
        line,
      );
    let workingLine = line;
    if (inlineEntityVote?.[1] !== undefined && inlineEntityVote[2] !== undefined) {
      const cleanedEnt = cleanMoEntityName(inlineEntityVote[1]);
      if (cleanedEnt.length >= 6) {
        closeContest();
        currentEntity = cleanedEnt;
        entityAmbiguous = false;
        inBallotMeasure = false;
        pendingOfficeLines = [];
        workingLine = inlineEntityVote[2].trim();
      }
    }

    // Check for entity header(s) on this line.
    const entityMatches = [...workingLine.matchAll(MO_ENTITY_HEADER_RE)]
      .map((m) => cleanMoEntityName(m[1] ?? ''))
      .filter((e) => e.length >= 6 && !/\bPOLLING\b|\bHALL\b|\bLIBRARY\b|\bCHURCH\b/iu.test(e));

    // Ignore polling-place directory lines containing addresses or "Township ... Township" lists.
    const looksLikePollingOrPrecinctList =
      /\b(?:COMMUNITY\s+HALL|CITY\s+HALL|PUBLIC\s+LIBRARY|COURTHOUSE|BAPTIST\s+CHURCH|COMMUNITY\s+CENTER|POLLING\s+PLACES?)\b/iu.test(
        workingLine,
      ) ||
      (entityMatches.length >= 2 &&
        entityMatches.every((e) => /\bTOWNSHIP\b/iu.test(e)) &&
        !MO_OFFICE_HEADING_RE.test(workingLine));

    if (
      entityMatches.length > 0 &&
      !looksLikePollingOrPrecinctList &&
      !MO_VOTE_FOR_RE.test(workingLine)
    ) {
      const uniqueEntities = [...new Set(entityMatches.map((e) => e.toUpperCase()))];
      const lineWithoutEntities = workingLine
        .replace(MO_ENTITY_HEADER_RE, '')
        .replace(
          /(?:TUESDAY|MONDAY|WEDNESDAY|APRIL|NOVEMBER|\d{1,2},?\s*20\d{2}|GENERAL\s+MUNICIPAL\s+ELECTION|SPECIAL\s+ELECTION)/giu,
          '',
        )
        .replace(/[^A-Za-z]/gu, '');

      if (lineWithoutEntities.length <= 12) {
        closeContest();
        pendingOfficeLines = [];
        inBallotMeasure = false;
        if (uniqueEntities.length > 1) {
          // Mixed-column layout (e.g. Laclede and Linneus running together): refuse to guess.
          currentEntity = entityMatches.join(' / ');
          entityAmbiguous = true;
          held.push({
            entityName: currentEntity,
            office: null,
            reason: 'mixed_column_ambiguous',
            detail: 'Multiple municipal/district headers share one line (mixed columns).',
          });
        } else {
          const nextEntity = entityMatches[0] ?? null;
          // If the previous entity had zero contests before another entity immediately appeared on
          // the very next header line (no ballot measure in between), flag mixed columns only when
          // candidates later mix; otherwise cleanly switch to the new entity.
          currentEntity = nextEntity;
          entityAmbiguous = false;
        }
        continue;
      }
    }

    if (currentEntity === null) continue;
    if (entityAmbiguous) continue;

    // Detect "Vote For N" (either on its own line or inline with office and/or candidate)
    const voteForMatch = MO_VOTE_FOR_RE.exec(workingLine);
    if (voteForMatch !== null) {
      inBallotMeasure = false;
      closeContest();
      const voteFor = parseVoteForCount(voteForMatch[1] ?? '');
      const rawBeforeVoteFor = workingLine.slice(0, voteForMatch.index).trim();
      const beforeVoteFor = rawBeforeVoteFor.split(/\.\s+/u).at(-1)?.trim() ?? '';
      const afterVoteFor = workingLine.slice(voteForMatch.index + voteForMatch[0].length).trim();

      const headerParts = [...pendingOfficeLines, ...(beforeVoteFor !== '' ? [beforeVoteFor] : [])];
      pendingOfficeLines = [];
      const combinedHeader = headerParts
        .join(' ')
        .replace(/^FOR\s+/iu, '')
        .replace(/\s+/gu, ' ')
        .trim();

      if (voteFor === null || combinedHeader === '' || !MO_OFFICE_HEADING_RE.test(combinedHeader)) {
        held.push({
          entityName: currentEntity,
          office: combinedHeader || null,
          reason: 'missing_office_or_vote_for',
          detail: 'Contest header missing recognized office title between entity and candidate.',
        });
        continue;
      }

      const termYears = parseCountyNoticeTermYears(combinedHeader);
      const seatMatch =
        /\b((?:WARD|DISTRICT|DIST\.?|SEAT|POSITION|POS\.?|SUBDISTRICT|AREA|ZONE)\s*(?:NO\.?\s*)?(?:[IVX]{1,4}|\d+[A-Za-z]?)|AT[-\s]LARGE)\b/iu.exec(
          combinedHeader,
        );
      const cleanOffice = combinedHeader
        .replace(/\b(?:ONE|TWO|THREE|FOUR|FIVE|SIX|[1-6])[-\s]+YEAR\s+TERM\b/giu, '')
        .replace(/\bUNEXPIRED\s+TERM\b/giu, '')
        .replace(/\s*[-–—:]\s*$/u, '')
        .replace(/\s+/gu, ' ')
        .trim();

      activeContest = {
        entityName: currentEntity,
        scope: classifyMoEntityScope(currentEntity),
        office: cleanOffice,
        seat: seatMatch?.[1]?.trim() ?? null,
        voteFor,
        termYears,
        candidates: [],
        sawNoCandidatesFiled: false,
      };

      if (afterVoteFor !== '') {
        if (/\bNO\s+CANDIDATES?\s+FILED\b/iu.test(afterVoteFor)) {
          activeContest.sawNoCandidatesFiled = true;
        } else {
          for (const cand of splitMoCandidateChunk(afterVoteFor)) {
            if (!activeContest.candidates.includes(cand)) activeContest.candidates.push(cand);
          }
        }
      }
      continue;
    }

    if (inBallotMeasure) continue;

    // Office heading line preceding "Vote For N"
    if (
      (MO_OFFICE_HEADING_RE.test(workingLine) || /^FOR\s+/iu.test(workingLine)) &&
      workingLine.length <= 120 &&
      !/\b(?:notice\s+is\s+hereby|polls\s+will|official\s+ballot|certified\s+to)\b/iu.test(
        workingLine,
      )
    ) {
      if (activeContest !== null) {
        closeContest();
      }
      pendingOfficeLines.push(workingLine);
      continue;
    }

    if (activeContest !== null) {
      if (/\bNO\s+CANDIDATES?\s+FILED\b/iu.test(line)) {
        activeContest.sawNoCandidatesFiled = true;
        continue;
      }
      if (/^WRITE[\s-]*IN$/iu.test(line)) {
        continue;
      }
      if (MO_NON_CANDIDATE_LINE_RE.test(line)) {
        closeContest();
        continue;
      }
      const cands = splitMoCandidateChunk(line);
      for (const cand of cands) {
        if (!activeContest.candidates.includes(cand)) activeContest.candidates.push(cand);
      }
    }
  }
  closeContest();

  // Critical truncation guard: when the Column feed cut the notice at 9,000 chars, ALWAYS drop
  // the final contest so a contested race cut after candidate #1 never looks unopposed!
  let truncatedFinalContestDropped = false;
  let evaluableContests = completedContests;
  if (textTruncated && completedContests.length > 0) {
    const dropped = completedContests[completedContests.length - 1];
    evaluableContests = completedContests.slice(0, -1);
    truncatedFinalContestDropped = true;
    if (dropped !== undefined) {
      held.push({
        entityName: dropped.entityName,
        office: dropped.office,
        reason: 'truncated_final_contest',
        detail:
          'Final contest dropped because notice hit the 9,000-character feed truncation limit.',
      });
    }
  }

  for (const contest of evaluableContests) {
    if (contest.candidates.length === 0) {
      held.push({
        entityName: contest.entityName,
        office: contest.office,
        reason: 'no_candidates_filed',
        detail: contest.sawNoCandidatesFiled
          ? 'No candidates filed for this contest.'
          : 'No named candidates found under Vote For line.',
      });
      continue;
    }
    if (contest.candidates.length > contest.voteFor) {
      held.push({
        entityName: contest.entityName,
        office: contest.office,
        reason: 'contested',
        detail: `${String(contest.candidates.length)} candidates exceed Vote For ${String(contest.voteFor)}.`,
      });
      continue;
    }
    const termEnd = computeMoTermEnd(electionDate, contest.termYears);
    if (
      input.asOfDate !== undefined &&
      input.asOfDate !== null &&
      termEnd !== null &&
      termEnd < input.asOfDate
    ) {
      held.push({
        entityName: contest.entityName,
        office: contest.office,
        reason: 'term_ended',
        detail: `Term ended on ${termEnd} before asOfDate ${input.asOfDate}.`,
      });
      continue;
    }
    for (const name of contest.candidates) {
      const parts = parseName(name, 'first_last');
      if (!parts.first || !parts.last) continue;
      holders.push({
        state: 'MO',
        county: input.county,
        entityName: contest.entityName,
        scope: contest.scope,
        office: contest.office,
        seat: contest.seat,
        name,
        first: parts.first,
        middle: parts.middle ?? null,
        last: parts.last,
        party: null,
        voteFor: contest.voteFor,
        candidateCount: contest.candidates.length,
        termYears: contest.termYears,
        electionDate,
        termEnd,
        sourceUrl: input.sourceUrl ?? null,
        quote: `${contest.entityName} | ${contest.office} (Vote For ${String(contest.voteFor)}) | ${name}`,
      });
    }
  }

  return {
    holders,
    held,
    textTruncated,
    truncatedFinalContestDropped,
    strippedPiiCount,
  };
}

const AR_STATE_OFFICE_RE =
  /^(?:U\.?S\.?\s+(?:SENATE|CONGRESS)|FEDERAL|STATE\s+(?:GOVERNOR|TREASURER|AUDITOR|SENATE|REPRESENTATIVE)|GOVERNOR|LIEUTENANT\s+GOVERNOR|ATTORNEY\s+GENERAL|SECRETARY\s+OF\s+STATE|AUDITOR\s+OF\s+STATE|COMMISSIONER\s+OF\s+STATE\s+LANDS)\b/iu;

const AR_PARTY_TAIL_RE = /,?\s*\(\s*(DEM|REP|IND|LIB|GRN|D|R|I|L)\s*\)\s*$/iu;

const AR_TITLE_PREFIX_RE =
  /^(?:Mayor|Council(?:man|woman|member|person)|Alder(?:man|woman|person)|Senator|Representative|Circuit\s+Clerk|County\s+Judge|Sheriff|Clerk|Treasurer|Assessor|Collector|Coroner|Surveyor|Constable|Justice\s+of\s+the\s+Peace)\s+/iu;

const AR_UNOPPOSED_STOP_RE =
  /\b(?:BALLOT\s+ISSUES|STATEWIDE\s+BALLOT|SPECIAL\s+ELECTION|ELECTION\s+COMMISSIONERS|YOU\s+MAY\s+VIEW\s+YOUR\s+BALLOT|SAMPLE\s+BALLOTS\s+WILL|PAID\s+FOR\s+BY|THIS\s+LEGAL\s+PUBLISHED|VIEWING\s+YOUR\s+BALLOT)\b/iu;

function classifyArScope(groupOrOffice: string): CountyElectionNoticeScope {
  if (AR_STATE_OFFICE_RE.test(groupOrOffice)) return 'state';
  if (/\b(?:CITY\s+COUNCIL|CITY\s+OF|TOWN\s+OF|MAYOR|ALDERMAN|RECORDER)\b/iu.test(groupOrOffice)) {
    return 'municipal';
  }
  if (/\b(?:CONSTABLE|TOWNSHIP)\b/iu.test(groupOrOffice)) return 'township';
  if (/\b(?:LEVEE|SCHOOL|FIRE|WATER|DRAINAGE|DISTRICT\s+COMMISSIONER)\b/iu.test(groupOrOffice)) {
    return 'district';
  }
  return 'county';
}

function cleanArCandidateAndParty(
  raw: string,
): { readonly name: string; readonly party: string | null } | null {
  let text = raw.replace(/\.+$/u, '').trim();
  let party: string | null = null;
  const partyMatch = AR_PARTY_TAIL_RE.exec(text);
  if (partyMatch?.[1] !== undefined) {
    party = partyMatch[1].toUpperCase();
    text = text.slice(0, partyMatch.index).trim();
  }
  text = text.replace(AR_TITLE_PREFIX_RE, '').trim();
  const normalized = normalizePersonDisplay(text);
  if (
    normalized === '' ||
    looksPersonal(normalized) ||
    hasOrganisationWord(normalized) ||
    !isExplicitFullName(normalized)
  ) {
    return null;
  }
  return { name: normalized, party };
}

function extractArCountyElectionHolders(
  input: CountyElectionNoticeInput,
  cleanedBody: string,
  textTruncated: boolean,
  strippedPiiCount: number,
): CountyElectionNoticeResult {
  const localOnly = input.localOnly !== false;
  const electionDate = input.electionDate ?? parseElectionDateFromText(cleanedBody);
  const countyLabel = input.county
    ? `${input.county.replace(/\s+County$/iu, '')} County`
    : 'County';
  const holders: CountyElectionNoticeHolder[] = [];
  const held: CountyElectionNoticeHeld[] = [];

  const parsedEntries: {
    readonly entityName: string;
    readonly scope: CountyElectionNoticeScope;
    readonly office: string;
    readonly seat: string | null;
    readonly name: string;
    readonly party: string | null;
  }[] = [];

  // Format 1 (Chicot-style): explicit "UNOPPOSED CANDIDATES" section with "Group: Seat - Name (PARTY); ..."
  const unopposedHeading = /\bUNOPPOSED\s+CANDIDATES\b/iu.exec(cleanedBody);
  if (unopposedHeading !== null) {
    const after = cleanedBody.slice(unopposedHeading.index + unopposedHeading[0].length);
    const stop = AR_UNOPPOSED_STOP_RE.exec(after);
    const section = (stop !== null ? after.slice(0, stop.index) : after).trim();

    for (const rawLine of section.split('\n')) {
      const line = rawLine.trim();
      if (line === '' || /^All\s+Unopposed\s+Candidates$/iu.test(line)) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0 || colonIdx > 60) continue;
      const group = line.slice(0, colonIdx).trim();
      const rest = line.slice(colonIdx + 1).trim();
      if (group === '' || rest === '') continue;

      for (const item of rest.split(';')) {
        const piece = item.trim().replace(/\.+$/u, '');
        if (piece === '') continue;
        const dashMatch = /^(.+?)\s+[-–—]\s+(.+)$/u.exec(piece);
        if (dashMatch?.[1] === undefined || dashMatch[2] === undefined) continue;
        const rolePart = dashMatch[1].trim();
        const cand = cleanArCandidateAndParty(dashMatch[2]);
        if (cand === null) continue;

        let entityName = countyLabel;
        let office = `${group} ${rolePart}`.trim();
        let seat: string | null = null;
        if (/^County$/iu.test(group)) {
          office = `County ${rolePart}`;
        } else if (/^Justice\s+of\s+the\s+Peace$/iu.test(group)) {
          office = 'Justice of the Peace';
          seat = rolePart;
        } else if (/^Other$/iu.test(group)) {
          office = rolePart;
          const seatM = /,\s*(.+)$/u.exec(rolePart);
          if (seatM?.[1]) seat = seatM[1].trim();
        } else if (/\bCity\s+Council$/iu.test(group)) {
          entityName = group.replace(/\s+City\s+Council$/iu, '').trim();
          office = 'City Council';
          seat = rolePart;
        }
        const scope = classifyArScope(`${group} ${rolePart}`);
        if (localOnly && scope === 'state') continue;
        parsedEntries.push({
          entityName,
          scope,
          office,
          seat,
          name: cand.name,
          party: cand.party,
        });
      }
    }
  }

  // Format 2 (Van Buren-style): inline "UNOPPOSED <Office> <Name> [(Party)] * <Office> <Name> ..."
  if (parsedEntries.length === 0 && /\bUNOPPOSED\b/iu.test(cleanedBody)) {
    const firstLocalUnopposed =
      /\bUNOPPOSED\s+(?:CIRCUIT\s+CLERK|CITY\s+OF|TOWN\s+OF|COUNTY\s+JUDGE|JUSTICE\s+OF\s+THE\s+PEACE)/iu.exec(
        cleanedBody,
      );
    const startIdx = firstLocalUnopposed?.index ?? /\bUNOPPOSED\b/iu.exec(cleanedBody)?.index ?? -1;
    if (startIdx >= 0) {
      const tail = cleanedBody.slice(startIdx);
      const stop = AR_UNOPPOSED_STOP_RE.exec(tail);
      const section = (stop !== null ? tail.slice(0, stop.index) : tail).replace(/\s+/gu, ' ');

      // Split on explicit `UNOPPOSED ` markers or `*` delimiters ONLY inside unopposed runs
      // (stop if a contested section heading like `MUNICIPAL` appears before the municipal unopposed run).
      const segments = section
        .split(/\s*\*\s*|\s+(?=UNOPPOSED\s+)/iu)
        .map((s) => s.trim())
        .filter(Boolean);

      let inUnopposedRun = false;
      const officeSplitRe =
        /^(?:UNOPPOSED\s+)?((?:CITY|TOWN)\s+OF\s+[A-Z][A-Za-z'. -]+?\s+(?:MAYOR|ALDERMAN\s+POSITION\s+\d+|RECORDER)|[A-Z][A-Za-z'. -]+?\s+City\s+Council\s+(?:Ward\s+\d+\s+)?(?:Pos(?:ition)?\.?\s+\d+|Ward\s+\d+)|County\s+(?:Judge|Sheriff|Clerk|Treasurer|Assessor|Collector|Coroner|Surveyor)|Circuit\s+Clerk|Justice\s+of\s+the\s+Peace\s+District\s+\d+|Constable\s+[A-Z][A-Za-z'. -]+?\s+Township)\s+(.+)$/iu;

      for (const seg of segments) {
        if (/^UNOPPOSED\b/iu.test(seg)) {
          inUnopposedRun = true;
        }
        // A contested block starts if we hit a non-UNOPPOSED race header like "JUSTICE OF THE PEACE DISTRICT 9 ... MUNICIPAL ..."
        if (/\bMUNICIPAL\b/iu.test(seg) && !/^UNOPPOSED\b/iu.test(seg)) {
          inUnopposedRun = false;
          continue;
        }
        if (!inUnopposedRun) continue;
        const m = officeSplitRe.exec(seg);
        if (m?.[1] === undefined || m[2] === undefined) continue;
        const rawOffice = m[1].trim();
        const cand = cleanArCandidateAndParty(m[2]);
        if (cand === null) continue;
        const scope = classifyArScope(rawOffice);
        if (localOnly && scope === 'state') continue;

        let entityName = countyLabel;
        const muniM =
          /^(?:CITY|TOWN)\s+OF\s+([A-Z][A-Za-z'. -]+?)\s+(?:MAYOR|ALDERMAN|RECORDER)/iu.exec(
            rawOffice,
          );
        const councilM = /^([A-Z][A-Za-z'. -]+?)\s+City\s+Council\b/iu.exec(rawOffice);
        if (muniM?.[1]) entityName = toTitleCase(muniM[1].trim());
        else if (councilM?.[1]) entityName = toTitleCase(councilM[1].trim());

        const seatM =
          /\b((?:Ward\s+\d+\s*,?\s*)?(?:Pos(?:ition)?\.?\s+\d+|District\s+\d+|Ward\s+\d+)|[A-Z][A-Za-z'. -]+?\s+Township)\b/iu.exec(
            rawOffice,
          );
        parsedEntries.push({
          entityName,
          scope,
          office: rawOffice,
          seat: seatM?.[1]?.trim() ?? null,
          name: cand.name,
          party: cand.party,
        });
      }
    }
  }

  let truncatedFinalContestDropped = false;
  let evaluable = parsedEntries;
  if (textTruncated && parsedEntries.length > 0) {
    const dropped = parsedEntries[parsedEntries.length - 1];
    evaluable = parsedEntries.slice(0, -1);
    truncatedFinalContestDropped = true;
    if (dropped !== undefined) {
      held.push({
        entityName: dropped.entityName,
        office: dropped.office,
        reason: 'truncated_final_contest',
        detail: 'Final unopposed entry dropped because notice hit the 9,000-character feed limit.',
      });
    }
  }

  for (const item of evaluable) {
    const parts = parseName(item.name, 'first_last');
    if (!parts.first || !parts.last) continue;
    holders.push({
      state: 'AR',
      county: input.county,
      entityName: item.entityName,
      scope: item.scope,
      office: item.office,
      seat: item.seat,
      name: item.name,
      first: parts.first,
      middle: parts.middle ?? null,
      last: parts.last,
      party: item.party,
      voteFor: 1,
      candidateCount: 1,
      termYears: null,
      electionDate,
      termEnd: null,
      sourceUrl: input.sourceUrl ?? null,
      quote: `${item.entityName} | ${item.office} (Unopposed) | ${item.name}`,
    });
  }

  return {
    holders,
    held,
    textTruncated,
    truncatedFinalContestDropped,
    strippedPiiCount,
  };
}

/**
 * Extracts sitting/unopposed board members from Missouri and Arkansas county election notices
 * published in the Column public-notice feed.
 *
 * Enforces:
 * - Names <= seats (`Vote For N`) rule in Missouri sample ballots, requiring an explicit office
 *   and `Vote For` header between entity and candidate names.
 * - Mixed-column guard preventing neighboring municipalities printed side-by-side from swapping
 *   candidates.
 * - Arkansas `UNOPPOSED` section scoping so contested ballot races are never seated.
 * - Column 9,000-character truncation guard: drops the trailing partial contest when truncated so
 *   a cut contested race can never appear unopposed.
 */
export function extractCountyElectionNoticeHolders(
  input: CountyElectionNoticeInput,
): CountyElectionNoticeResult {
  const rawTrimmed = input.body.trim();
  const textTruncated =
    input.textTruncated === true || rawTrimmed.length >= COLUMN_TRUNCATION_LIMIT;
  const safeBody = textTruncated ? trimTruncatedTail(rawTrimmed) : rawTrimmed;
  const scrubbed = stripNoticePii(unglueNoticeText(safeBody));

  if (input.state === 'MO') {
    return extractMoCountyElectionHolders(
      input,
      scrubbed.cleaned,
      textTruncated,
      scrubbed.strippedCount,
    );
  }
  return extractArCountyElectionHolders(
    input,
    scrubbed.cleaned,
    textTruncated,
    scrubbed.strippedCount,
  );
}

function trimTruncatedTail(text: string): string {
  // Drop any incomplete trailing line/sentence cut mid-token at the 9,000-char Column boundary.
  const lastNewline = text.lastIndexOf('\n');
  if (lastNewline > text.length * 0.6) {
    return text.slice(0, lastNewline).trimEnd();
  }
  const lastSentence = Math.max(text.lastIndexOf('. '), text.lastIndexOf('; '));
  if (lastSentence > text.length * 0.6) {
    return text.slice(0, lastSentence + 1).trimEnd();
  }
  const lastSpace = text.lastIndexOf(' ');
  return lastSpace > 0 ? text.slice(0, lastSpace).trimEnd() : '';
}

// --- Pennsylvania Elected Tax Collector Appointment-Fill Vacancy Extractor -----------------------

export type PaTaxCollectorVacancyStatus = 'confirmed_appointed_vacancy' | 'needs_confirmation';

export type PaTaxCollectorVacancyNotice = {
  readonly state: 'PA';
  readonly municipality: string | null;
  readonly county: string | null;
  readonly office: 'Tax Collector';
  readonly status: PaTaxCollectorVacancyStatus;
  readonly publishedDate: IsoDate | null;
  readonly sourceUrl: string | null;
  readonly quote: string;
};

const PA_TAX_COLLECTOR_PHRASE_RE = /\btax\s+collector\b/iu;
const PA_DELINQUENT_COLLECTOR_FIRM_RE =
  /\b(?:delinquent\s+(?:real\s+estate\s+)?tax\s+collector|delinquent\s+tax\s+collection|tax\s+claim\s+bureau|berkheimer|keystone\s+collections|jordan\s+tax|portnoff|collection\s+agency|llc|inc\.|corp\.)\b/iu;
const PA_TAX_ORDINANCE_NOISE_RE =
  /\b(?:tax\s+(?:levy\s+)?ordinance|real\s+estate\s+tax\s+rate|millage\s+rate|earned\s+income\s+tax|local\s+services\s+tax|per\s+capita\s+tax|proposed\s+budget|adoption\s+of\s+(?:the\s+)?(?:20\d{2}\s+)?budget)\b/iu;
const PA_VACANCY_APPLICATION_SIGNAL_RE =
  /\b(?:applications?|resum[eé]s?|letters?\s+of\s+interest|appoint(?:ed|ment|ing)?|vacan(?:cy|t)|unexpired\s+term|resign(?:ed|ation)?)\b/iu;
const PA_EXPLICIT_ELECTED_APPOINTMENT_RE =
  /\b(?:elected\s+(?:office\s+of\s+)?tax\s+collector[^.]{0,120}(?:appoint(?:ed|ment)|vacan(?:cy|t)|resign)|vacan(?:cy|t)[^.]{0,100}(?:elected\s+)?tax\s+collector|fill\s+(?:a\s+|the\s+)?vacan(?:cy|t)[^.]{0,80}tax\s+collector|tax\s+collector[^.]{0,100}(?:unexpired\s+term|filled\s+by\s+appointment|now\s+appointed|appointed\s+to\s+fill))\b/iu;
const PA_MUNI_NAME_RE =
  /\b([A-Z][A-Za-z'.-]+(?:[ \t]+[A-Z][A-Za-z'.-]+){0,3}[ \t]+(?:Township|Borough|City))\b/u;

/**
 * Classifies a Pennsylvania public notice mentioning "tax collector" to detect elected municipal
 * tax collector offices being filled by appointment. Rejects tax levy ordinances and delinquent
 * tax collector firms, marks notices that explicitly state an elected vacancy/appointment as
 * `confirmed_appointed_vacancy`, and holds routine annual application calls as
 * `needs_confirmation` until minutes or county records confirm an elected vacancy.
 */
export function extractPaTaxCollectorVacancyNotice(
  title: string,
  rawBody: string,
  meta?: {
    readonly county?: string | null;
    readonly publishedDate?: IsoDate | null;
    readonly url?: string | null;
  },
): PaTaxCollectorVacancyNotice | null {
  const combined = stripNoticePii(`${title}\n${rawBody}`).cleaned;
  if (!PA_TAX_COLLECTOR_PHRASE_RE.test(combined)) return null;
  if (!PA_VACANCY_APPLICATION_SIGNAL_RE.test(combined)) return null;
  if (PA_DELINQUENT_COLLECTOR_FIRM_RE.test(combined)) return null;

  const isConfirmed = PA_EXPLICIT_ELECTED_APPOINTMENT_RE.test(combined);
  if (!isConfirmed && PA_TAX_ORDINANCE_NOISE_RE.test(combined)) return null;

  const muniMatch = PA_MUNI_NAME_RE.exec(combined);
  const municipality = muniMatch?.[1]?.trim() ?? null;
  const county = meta?.county?.trim() || null;
  const publishedDate =
    meta?.publishedDate && isValidIsoDate(meta.publishedDate) ? meta.publishedDate : null;

  return {
    state: 'PA',
    municipality,
    county,
    office: 'Tax Collector',
    status: isConfirmed ? 'confirmed_appointed_vacancy' : 'needs_confirmation',
    publishedDate,
    sourceUrl: meta?.url?.trim() || null,
    quote: combined.replace(/\s+/gu, ' ').trim().slice(0, 320),
  };
}

/**
 * Verified Pennsylvania elected tax collector appointment-fill watch records from Public Notice PA:
 * - Lackawannock Township (Mercer County): confirmed elected Tax Collector office being filled by
 *   appointment (notice published December 17-23, 2026).
 * - Doylestown Township (Bucks County): held as `needs_confirmation` because the notice requests
 *   2027 applications without explicitly stating an elected post is vacant.
 */
export const VERIFIED_PA_TAX_COLLECTOR_APPOINTMENT_MARKS: readonly PaTaxCollectorVacancyNotice[] =
  Object.freeze([
    {
      state: 'PA',
      municipality: 'Lackawannock Township',
      county: 'Mercer',
      office: 'Tax Collector',
      status: 'confirmed_appointed_vacancy',
      publishedDate: '2026-12-23',
      sourceUrl: 'https://www.publicnoticepa.com/',
      quote:
        'Lackawannock Township (Mercer County) notice stating that the elected office of Tax Collector is being filled by appointment (published December 17-23, 2026).',
    },
    {
      state: 'PA',
      municipality: 'Doylestown Township',
      county: 'Bucks',
      office: 'Tax Collector',
      status: 'needs_confirmation',
      publishedDate: '2026-12-23',
      sourceUrl: 'https://www.publicnoticepa.com/',
      quote:
        'Doylestown Township (Bucks County) notice requesting Tax Collector applications for 2027 without stating an elected seat vacancy; held pending confirmation from minutes or county records.',
    },
  ]);

// --- Utah PMN Cancelled-Election Notice Extractor (Utah Code 20A-1-206) -------------------------

export type UtahCancelledBodyKind = 'city' | 'town' | 'special_district';

export type UtahCancelledElectionWinner = {
  readonly state: 'UT';
  readonly body: string;
  readonly bodyKind: UtahCancelledBodyKind;
  readonly office: string;
  readonly seat: string | null;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly electionYear: number;
  readonly termYears: 2 | 4 | null;
  readonly termEnd: IsoDate | null;
  readonly sourceUrl: string | null;
  readonly publishedDate: IsoDate | null;
  readonly quote: string;
};

export type UtahCancelledElectionStatus =
  | 'extracted'
  | 'no_candidates_named'
  | 'scan_attachment_only'
  | 'draft_or_unconfirmed'
  | 'not_cancellation';

export type UtahCancelledElectionResult = {
  readonly status: UtahCancelledElectionStatus;
  readonly body: string;
  readonly bodyKind: UtahCancelledBodyKind;
  readonly electionYear: number | null;
  readonly winners: readonly UtahCancelledElectionWinner[];
  readonly droppedExpiredCount: number;
  readonly piiTokensStripped: number;
  readonly sourceUrl: string | null;
};

const UT_CANCEL_TRIGGER_RE =
  /\b(?:20A-1-206|cancell?(?:ed|ation)\s+of\s+(?:the\s+)?(?:20\d{2}\s+)?(?:municipal|general|local|regular|special\s+district|board|trustee)?\s*election|election\s+(?:has\s+been\s+|is\s+(?:hereby\s+)?)?cancell?ed|considered\s+(?:to\s+be\s+)?elected|declared\s+elected\s+without\s+(?:an\s+)?election|unopposed\s+candidates?\s+(?:are\s+)?(?:considered|declared|deemed)\s+elected)\b/iu;

const UT_CANCEL_DRAFT_RE =
  /\b(?:draft\s+resolution|proposed\s+resolution|to\s+consider\s+cancell?(?:ing|ation)|discussion\s+and\s+possible\s+action\s+to\s+cancel|public\s+hearing\s+to\s+consider\s+cancell?ing)\b/iu;

const UT_CANCEL_ENACTED_RE =
  /\b(?:hereby\s+cancell?(?:s|ed)|has\s+been\s+cancell?ed|is\s+(?:hereby\s+)?cancell?ed|declared\s+elected|considered\s+(?:to\s+be\s+)?elected|deemed\s+elected|will\s+be\s+filled\s+(?:on\s+[^.\n]{0,40}\s+)?by\b)\b/iu;

const UT_CANCEL_CONTESTED_SPLIT_RE =
  /\b(?:contested\s+(?:races?|offices?|elections?)|remaining\s+on\s+the\s+ballot|offices?\s+on\s+the\s+ballot|election\s+will\s+(?:still\s+)?be\s+held\s+for)\b/iu;

const UT_CANCEL_STAFF_RE =
  /\b(?:(?:city|town|village|district|board|deputy|county)\s+(?:clerk|recorder|secretary|attorney|manager|administrator)|clerk\s*\/\s*recorder|recorder\s*\/\s*clerk|elections?\s+officer|attest(?:ed)?\s*:|posted\s+by|published\s+by|submitted\s+by|signed\s+by|certified\s+by|for\s+(?:questions|information|accommodations)\s+contact)\b/iu;

const UT_CANCEL_HEADING_RE =
  /^(?:(?:CANDIDATES?\s+)?(?:DECLARED\s+ELECTED|CONSIDERED\s+ELECTED|ELECTED\s+UNOPPOSED|UNOPPOSED)\s+(?:TO\s+)?(?:THE\s+)?(?:OFFICE\s+OF\s+)?(?<off1>[A-Za-z0-9 /&#-]{3,75})|(?:THE\s+)?OFFICE\s+OF\s+(?<off2>[A-Za-z0-9 /&#-]{3,75})|(?<off3>(?:MAYOR|TOWN\s+COUNCIL(?:\s+MEMBERS?)?|CITY\s+COUNCIL(?:\s+MEMBERS?)?|COUNCIL\s*MEMBERS?|BOARD\s+OF\s+TRUSTEES|TRUSTEES?|BOARD\s+MEMBERS?|DIRECTORS?)(?:\s*\([^)]*\))?))\s*:?\s*$/iu;

const UT_CANCEL_INLINE_OFFICE_NAME_RE =
  /^(?:[-*•]\s*)?(?<office>Mayor|City\s+Council\s+Member|Town\s+Council\s+Member|Council\s*Member|Town\s+Council|City\s+Council|Board\s+of\s+Trustees|Board\s+Member|Board\s+Trustee|Trustee(?:\s+(?:District|Division|Seat)\s+[A-Z0-9-]+)?)\s*[:–—-]?\s+(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})(?:\s*\((?<term>\d)[-\s]?year(?:\s+term)?\))?\.?$/u;

const UT_CANCEL_NAME_DASH_OFFICE_RE =
  /^(?:[-*•]\s*)?(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s*[-–—:,|]\s*(?<office>Mayor|City\s+Council(?:\s+Member)?|Town\s+Council(?:\s+Member)?|Council\s*Member|Council|Board\s+of\s+Trustees|Board\s+Member|Board\s+Trustee|Trustee(?:\s+(?:District|Division|Seat)\s+[A-Z0-9-]+)?)(?:\s*[-–—,(]\s*(?<term>\d|two|four)[-\s]?year(?:\s+term)?\)?)?[^.\n]*$/iu;

const UT_CANCEL_TERM_PREFIX_RE =
  /^(?:[-*•]\s*)?(?<years>\d|two|four)\s*[-\s]?year(?:\s+term)?\s*[:–—-]\s*(?<rest>.+)$/iu;

const UT_CANCEL_PAREN_LIST_RE =
  /(?:considered\s+(?:to\s+be\s+)?elected|declared\s+elected|elected\s+unopposed|deemed\s+elected)[^:\n]{0,70}:\s*(?<list>[^\n]+)/giu;

const UT_CANCEL_PAREN_ITEM_RE =
  /(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s*\(\s*(?<office>[A-Za-z0-9 /&#-]{3,55})\s*\)/gu;

const UT_CANCEL_PROSE_ELECTED_RE =
  /\b(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s+(?:is|has\s+been)\s+(?:hereby\s+)?(?:declared|considered|deemed)\s+(?:to\s+be\s+)?elected\s+(?:to\s+)?(?:the\s+)?(?:office\s+of\s+)?(?<office>Mayor|City\s+Council(?:\s+Member)?|Town\s+Council(?:\s+Member)?|Council\s*Member|Board\s+of\s+Trustees|Board\s+Member|Trustee(?:\s+(?:District|Division|Seat)\s+[A-Z0-9-]+)?)\b/gu;

const UT_CANCEL_FILLED_BY_RE =
  /\b(?:The\s+|One\s+|Two\s+|Three\s+|Four\s+|\d+\s+)?(?<office>Mayoral|Mayor|Council\s*Member|Town\s+Council|City\s+Council|Board\s+Member|Trustee)\s+seats?\s+will\s+be\s+filled\s+(?:on\s+[A-Z][a-z]+\.?\s+\d{1,2},?\s+20\d{2}\s+)?by\s*:\s*(?<names>(?:\b[A-Z]\.|[^.\n])+)/giu;

function inferUtahBodyKind(body: string, text: string): UtahCancelledBodyKind {
  if (
    /\b(?:district|service\s+area|authority|reclamation|sanitation|sewer|water|fire|parks?\s+and\s+recreation|improvement)\b/iu.test(
      body,
    )
  ) {
    return 'special_district';
  }
  if (/\btown\b/iu.test(body) || /\btown\s+(?:council|of)\b/iu.test(text.slice(0, 600))) {
    return 'town';
  }
  return 'city';
}

function parseTermYears2Or4(raw: string | undefined): 2 | 4 | null {
  if (raw === undefined) return null;
  const low = raw.trim().toLowerCase();
  if (low === '2' || low === 'two') return 2;
  if (low === '4' || low === 'four') return 4;
  return null;
}

function normalizeUtahCancelledOffice(raw: string): {
  readonly office: string;
  readonly seat: string | null;
} | null {
  const cleaned = raw
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\b(?:\d|two|four)[-\s]+year\s+term\b/giu, ' ')
    .replace(/^the\s+office\s+of\s+/iu, '')
    .replace(/^office\s+of\s+/iu, '')
    .replace(/\s+/gu, ' ')
    .replace(/[:;.,-]+$/u, '')
    .trim();
  if (cleaned === '' || UT_CANCEL_STAFF_RE.test(cleaned)) return null;

  const seatMatch = /\b((?:District|Division|Seat|Ward)\s+[A-Z0-9-]+|At[-\s]Large)\b/iu.exec(
    cleaned,
  );
  const seat = seatMatch?.[1]?.replace(/\s+/gu, ' ').trim() ?? null;

  if (/\bmayor(?:al)?\b/iu.test(cleaned)) return { office: 'Mayor', seat: null };
  if (/\b(?:city\s+council|town\s+council|council\s*members?|council)\b/iu.test(cleaned)) {
    return { office: 'Council Member', seat };
  }
  if (
    /\b(?:board\s+of\s+trustees|board\s+trustee|trustees?|board\s+members?|directors?)\b/iu.test(
      cleaned,
    )
  ) {
    return { office: 'Board of Trustees', seat };
  }
  return null;
}

function sliceUtahPmnDescription(raw: string): string {
  let text = raw;
  const startIdx = text.search(/\bDescription\s*\/\s*Agenda\b/iu);
  if (startIdx !== -1) {
    text = text.slice(startIdx).replace(/^Description\s*\/\s*Agenda\s*:?\s*/iu, '');
  }
  const endIdx = text.search(
    /\b(?:Notice\s+of\s+Special\s+Accommodations|Notice\s+of\s+Electronic\s+or\s+Telephone\s+Participation|Notice\s+of\s+Public\s+Notice\s+Website|Contact\s+Information)\b/iu,
  );
  if (endIdx !== -1) {
    text = text.slice(0, endIdx);
  }
  return text;
}

function inferUtahElectionYear(
  title: string,
  body: string,
  publishedDate: IsoDate | null | undefined,
  explicitYear?: number | null,
): number | null {
  if (
    explicitYear !== undefined &&
    explicitYear !== null &&
    explicitYear >= 2019 &&
    explicitYear <= 2099
  ) {
    return explicitYear;
  }
  const headerYear =
    /\b(202[13579]|203[13579])\s+(?:municipal|general|local|regular|special\s+district)?\s*election\b/iu.exec(
      `${title}\n${body.slice(0, 600)}`,
    );
  if (headerYear?.[1] !== undefined) return Number(headerYear[1]);
  const novYear = /\bNovember\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(body);
  if (novYear?.[1] !== undefined) return Number(novYear[1]);
  if (publishedDate && isValidIsoDate(publishedDate)) {
    return Number(publishedDate.slice(0, 4));
  }
  return null;
}

function cleanUtahCandidateToken(raw: string): {
  readonly full: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
} | null {
  const cleaned = raw
    .replace(HONORIFIC_OR_TITLE_PREFIX_RE, '')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(
      /\b(?:unopposed|incumbent|write[-\s]?in|4[-\s]?year\s+term|2[-\s]?year\s+term)\b/giu,
      ' ',
    )
    .replace(/^[-*•\d.)\s]+/u, '')
    .replace(/[,;:\s-]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (
    cleaned === '' ||
    cleaned.length > 70 ||
    /\d/u.test(cleaned) ||
    looksPersonal(cleaned) ||
    hasOrganisationWord(cleaned) ||
    UT_CANCEL_STAFF_RE.test(cleaned) ||
    /\b(?:notice|election|cancel|pursuant|resolution|dated|posted|signed|hereby|utah|code|accommodations|vacant|none|no\s+candidates?)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (!PERSON_NAME_RE.test(cleaned)) return null;
  const tokens = cleaned.split(' ');
  if (tokens.length < 2 || tokens.length > 5) return null;
  const parts = parseName(cleaned, 'first_last');
  if (!parts.first || !parts.last) return null;
  return { full: cleaned, first: parts.first, middle: parts.middle, last: parts.last };
}

/**
 * Extracts cancelled-election winners from a Utah Public Notice Website (PMN) notice under
 * Utah Code 20A-1-206 (2025 and 2023 elections across towns, cities, and special districts).
 *
 * Enforces:
 * - Strips residential home addresses (including Utah grid addresses like Maeser UT) and clerk
 *   contact tokens at parse time before extraction.
 * - Rejects draft/proposed resolutions and contested-race sections.
 * - Returns `no_candidates_named` for notices cancelling an election without listing names, and
 *   `scan_attachment_only` when names live only in a scanned PDF attachment.
 * - Computes statutory Utah term ends (`YYYY-12-31`) and drops expired terms beyond the one-year
 *   reader floor (`isTermEndBeyondReaderFloor`).
 */
export function extractUtahCancelledElectionNotice(input: {
  readonly bodyName: string;
  readonly bodyKind?: UtahCancelledBodyKind;
  readonly title: string;
  readonly text: string;
  readonly electionYear?: number | null;
  readonly publishedDate?: IsoDate | null;
  readonly readOn?: IsoDate | null;
  readonly sourceUrl?: string | null;
  readonly hasScanAttachment?: boolean;
}): UtahCancelledElectionResult {
  const scoped = sliceUtahPmnDescription(input.text);
  const { cleaned: scrubbed, strippedCount } = stripNoticePii(`${input.title}\n${scoped}`);
  const bodyKind = input.bodyKind ?? inferUtahBodyKind(input.bodyName, scrubbed);
  const electionYear = inferUtahElectionYear(
    input.title,
    scrubbed,
    input.publishedDate,
    input.electionYear,
  );
  const sourceUrl = input.sourceUrl?.trim() || null;

  if (!UT_CANCEL_TRIGGER_RE.test(scrubbed)) {
    return {
      status: 'not_cancellation',
      body: input.bodyName,
      bodyKind,
      electionYear,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  if (UT_CANCEL_DRAFT_RE.test(scrubbed) && !UT_CANCEL_ENACTED_RE.test(scrubbed)) {
    return {
      status: 'draft_or_unconfirmed',
      body: input.bodyName,
      bodyKind,
      electionYear,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  if (electionYear === null) {
    return {
      status: 'draft_or_unconfirmed',
      body: input.bodyName,
      bodyKind,
      electionYear: null,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  const cancelPortion = scrubbed.split(UT_CANCEL_CONTESTED_SPLIT_RE)[0] ?? scrubbed;
  const noticeWideTermMatch = /\bfor\s+a\s+(2|4|two|four)[-\s]?year\s+term\b/iu.exec(cancelPortion);
  const defaultTermYears: 2 | 4 = parseTermYears2Or4(noticeWideTermMatch?.[1]) ?? 4;

  const winners: UtahCancelledElectionWinner[] = [];
  const seen = new Set<string>();
  let droppedExpiredCount = 0;

  const pushWinner = (
    rawOffice: string,
    rawName: string,
    termYears: 2 | 4 | null,
    quoteLine: string,
  ): void => {
    const normOffice = normalizeUtahCancelledOffice(rawOffice);
    if (normOffice === null) return;
    const person = cleanUtahCandidateToken(rawName);
    if (person === null) return;
    const effectiveTerm: 2 | 4 = termYears ?? defaultTermYears;
    const termEnd: IsoDate = `${String(electionYear + effectiveTerm)}-12-31`;
    if (
      input.readOn &&
      !isTermEndBeyondReaderFloor(termEnd, input.readOn, { state: 'UT', unitKind: bodyKind })
    ) {
      droppedExpiredCount += 1;
      return;
    }
    const dedupeKey = `${normOffice.office.toLowerCase()}|${(normOffice.seat ?? '').toLowerCase()}|${person.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    const safeQuote = stripNoticePii(quoteLine).cleaned.replace(/\s+/gu, ' ').trim().slice(0, 220);
    if (looksPersonal(safeQuote)) return;
    winners.push({
      state: 'UT',
      body: input.bodyName,
      bodyKind,
      office: normOffice.office,
      seat: normOffice.seat,
      name: person.full,
      first: person.first,
      middle: person.middle,
      last: person.last,
      electionYear,
      termYears: effectiveTerm,
      termEnd,
      sourceUrl,
      publishedDate:
        input.publishedDate && isValidIsoDate(input.publishedDate) ? input.publishedDate : null,
      quote: safeQuote,
    });
  };

  // Running-text parenthesized lists: `considered elected: Jane Sample (Mayor), Alex Sample (Council)`
  UT_CANCEL_PAREN_LIST_RE.lastIndex = 0;
  for (const m of cancelPortion.matchAll(UT_CANCEL_PAREN_LIST_RE)) {
    const list = m.groups?.['list'] ?? '';
    UT_CANCEL_PAREN_ITEM_RE.lastIndex = 0;
    for (const item of list.matchAll(UT_CANCEL_PAREN_ITEM_RE)) {
      if (item.groups?.['name'] && item.groups['office']) {
        pushWinner(item.groups['office'], item.groups['name'], defaultTermYears, m[0]);
      }
    }
  }

  // Running-text `filled by:` declarations
  UT_CANCEL_FILLED_BY_RE.lastIndex = 0;
  for (const m of cancelPortion.matchAll(UT_CANCEL_FILLED_BY_RE)) {
    const off = m.groups?.['office'];
    const namesRaw = m.groups?.['names'];
    if (!off || !namesRaw) continue;
    for (const piece of namesRaw.split(/\s*(?:,|;|\band\b)\s*/iu)) {
      if (piece.trim() !== '') {
        pushWinner(off, piece.trim(), defaultTermYears, m[0]);
      }
    }
  }

  // Prose sentences (`Jane Sample is hereby declared elected to the office of Mayor`)
  UT_CANCEL_PROSE_ELECTED_RE.lastIndex = 0;
  for (const m of cancelPortion.matchAll(UT_CANCEL_PROSE_ELECTED_RE)) {
    if (m.groups?.['name'] && m.groups['office']) {
      const termM = /\b(2|4|two|four)[-\s]?year\b/iu.exec(m[0]);
      pushWinner(m.groups['office'], m.groups['name'], parseTermYears2Or4(termM?.[1]), m[0]);
    }
  }

  let currentHeadingOffice: string | null = null;
  let currentHeadingTerm: 2 | 4 | null = defaultTermYears;

  for (const rawLine of cancelPortion.split('\n')) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (UT_CANCEL_STAFF_RE.test(line)) {
      currentHeadingOffice = null;
      continue;
    }

    const headingMatch = UT_CANCEL_HEADING_RE.exec(line);
    if (headingMatch?.groups !== undefined) {
      const rawOff =
        headingMatch.groups['off1'] ?? headingMatch.groups['off2'] ?? headingMatch.groups['off3'];
      if (rawOff !== undefined && normalizeUtahCancelledOffice(rawOff) !== null) {
        const termInHeading = /\b(2|4|two|four)[-\s]?year\b/iu.exec(rawOff);
        currentHeadingTerm = parseTermYears2Or4(termInHeading?.[1]) ?? defaultTermYears;
        currentHeadingOffice = rawOff;
        continue;
      }
    }

    const termPrefix = UT_CANCEL_TERM_PREFIX_RE.exec(line);
    if (
      termPrefix?.groups?.['years'] !== undefined &&
      termPrefix.groups['rest'] !== undefined &&
      currentHeadingOffice !== null
    ) {
      const years = parseTermYears2Or4(termPrefix.groups['years']);
      for (const piece of termPrefix.groups['rest'].split(/\s*(?:;|,\s*(?=[A-Z])|\band\b)\s*/iu)) {
        pushWinner(currentHeadingOffice, piece, years, line);
      }
      continue;
    }

    const nameDash = UT_CANCEL_NAME_DASH_OFFICE_RE.exec(line);
    if (nameDash?.groups?.['name'] && nameDash.groups['office']) {
      pushWinner(
        nameDash.groups['office'],
        nameDash.groups['name'],
        parseTermYears2Or4(nameDash.groups['term']),
        line,
      );
      continue;
    }

    const inlineOffice = UT_CANCEL_INLINE_OFFICE_NAME_RE.exec(line);
    if (inlineOffice?.groups?.['office'] && inlineOffice.groups['name']) {
      pushWinner(
        inlineOffice.groups['office'],
        inlineOffice.groups['name'],
        parseTermYears2Or4(inlineOffice.groups['term']),
        line,
      );
      continue;
    }

    if (currentHeadingOffice !== null && !line.includes(':')) {
      const termM = /\b(2|4|two|four)[-\s]?year\b/iu.exec(line);
      pushWinner(
        currentHeadingOffice,
        line,
        parseTermYears2Or4(termM?.[1]) ?? currentHeadingTerm,
        line,
      );
    }
  }

  if (winners.length === 0 && droppedExpiredCount === 0) {
    return {
      status: input.hasScanAttachment ? 'scan_attachment_only' : 'no_candidates_named',
      body: input.bodyName,
      bodyKind,
      electionYear,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  return {
    status: 'extracted',
    body: input.bodyName,
    bodyKind,
    electionYear,
    winners,
    droppedExpiredCount,
    piiTokensStripped: strippedCount,
    sourceUrl,
  };
}

// --- Colorado School-Board Cancellation Notice Extractor & Watch Window (C.R.S. 1-5-208) -------

export type CoSchoolCancellationWinner = {
  readonly state: 'CO';
  readonly district: string;
  readonly office: 'Board of Education';
  readonly seatLabel: string | null;
  readonly name: string;
  readonly first: string;
  readonly middle: string | null;
  readonly last: string;
  readonly electionYear: number;
  readonly termYears: 2 | 4;
  readonly termEnd: IsoDate;
  readonly statute: 'C.R.S. 1-5-208';
  readonly sourceUrl: string | null;
  readonly publishedDate: IsoDate | null;
  readonly quote: string;
};

export type CoSchoolCancellationResult = {
  readonly accepted: boolean;
  readonly district: string | null;
  readonly electionYear: number | null;
  readonly winners: readonly CoSchoolCancellationWinner[];
  readonly droppedExpiredCount: number;
  readonly piiTokensStripped: number;
  readonly sourceUrl: string | null;
};

const CO_CRS_15208_TRIGGER_RE =
  /\b(?:1-5-208|notice\s+of\s+cancell?ation\s+of\s+(?:regular\s+)?(?:biennial\s+)?(?:school\s+)?election|regular\s+biennial\s+school\s+election\s+(?:is\s+)?(?:hereby\s+)?cancell?ed|cancell?ation\s+of\s+election\s+and\s+declaration\s+deeming\s+candidates?\s+elected)\b/iu;

const CO_SCHOOL_DISTRICT_IN_NOTICE_RE =
  /(?:^|[\n:–—]| - )\s*([A-Z][A-Za-z0-9'.&]*(?:(?:\s+|-(?=[A-Za-z0-9]))[A-Za-z0-9'.&]+){0,6}\s+School\s+District(?:\s+(?:No\.?\s*)?[A-Z0-9-]+)?)\b/u;

const CO_DEO_OR_STAFF_RE =
  /\b(?:designated\s+election\s+official|\bDEO\b|county\s+clerk|clerk\s+and\s+recorder|superintendent|board\s+secretary|secretary\s+to\s+the\s+board|notary\s+public|attested\s+by|signed\s+by|posted\s+by|published\s+by)\b/iu;

const CO_DECLARED_LINE_RE =
  /^(?:[-*•\d.)]+\s*)?(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})(?:\s*[-–—,:]\s*(?<detail>.+))?$/u;

const CO_PROSE_DEEMED_ELECTED_RE =
  /\b(?<name>[A-Z][A-Za-z.'’-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z.'’-]+){1,3})\s+(?:is|has\s+been)\s+(?:hereby\s+)?(?:deemed|declared)\s+elected(?:\s+to\s+(?:the\s+)?(?:board\s+of\s+education|school\s+board|office\s+of\s+(?:school\s+)?director))?(?:[^.\n]{0,80})/gu;

/**
 * Extracts unopposed school-board directors declared elected in a Colorado `C.R.S. 1-5-208`
 * Notice of Cancellation of Regular Biennial School Election (such as Dolores School District
 * RE-4A's September 2025 cancellation notice declaring two directors elected to 2025-2029 terms).
 *
 * Excludes Designated Election Officials (DEOs), superintendents, clerks, and secretaries, strips
 * all personal contact tokens at parse time, and applies the one-year reader floor
 * (`isTermEndBeyondReaderFloor`).
 */
export function extractCoSchoolBoardCancellationNotice(input: {
  readonly title: string;
  readonly text: string;
  readonly districtHint?: string | null;
  readonly electionYear?: number | null;
  readonly publishedDate?: IsoDate | null;
  readonly readOn?: IsoDate | null;
  readonly sourceUrl?: string | null;
}): CoSchoolCancellationResult {
  const { cleaned: scrubbed, strippedCount } = stripNoticePii(`${input.title}\n${input.text}`);
  const sourceUrl = input.sourceUrl?.trim() || null;

  if (!CO_CRS_15208_TRIGGER_RE.test(scrubbed)) {
    return {
      accepted: false,
      district: input.districtHint ?? null,
      electionYear: null,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  const districtMatch = CO_SCHOOL_DISTRICT_IN_NOTICE_RE.exec(scrubbed);
  const district = input.districtHint?.trim() || districtMatch?.[1]?.trim() || null;
  if (district === null) {
    return {
      accepted: false,
      district: null,
      electionYear: null,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  const yearMatch =
    /\bNovember\s+\d{1,2},?\s+(20\d{2})\b/iu.exec(scrubbed) ??
    /\b(202[13579]|203[13579])\s+(?:regular\s+)?(?:biennial\s+)?school\s+election\b/iu.exec(
      scrubbed,
    ) ??
    /\b(202[13579]|203[13579])\s*[-–—]\s*(202[579]|203[13579])\b/u.exec(scrubbed);
  const electionYear =
    input.electionYear ??
    (yearMatch?.[1] !== undefined
      ? Number(yearMatch[1])
      : input.publishedDate && isValidIsoDate(input.publishedDate)
        ? Number(input.publishedDate.slice(0, 4))
        : null);

  if (electionYear === null) {
    return {
      accepted: false,
      district,
      electionYear: null,
      winners: [],
      droppedExpiredCount: 0,
      piiTokensStripped: strippedCount,
      sourceUrl,
    };
  }

  const defaultTermYears: 2 | 4 =
    /\b(?:2|two)[-\s]+year\s+term\b/iu.test(scrubbed) &&
    !/\b(?:4|four)[-\s]+year\s+term\b/iu.test(scrubbed)
      ? 2
      : 4;

  const winners: CoSchoolCancellationWinner[] = [];
  const seen = new Set<string>();
  let droppedExpiredCount = 0;

  const pushDirector = (rawName: string, detail: string, quoteLine: string): void => {
    if (CO_DEO_OR_STAFF_RE.test(rawName) || CO_DEO_OR_STAFF_RE.test(detail)) return;
    const person = cleanUtahCandidateToken(rawName);
    if (person === null) return;
    const termM = /\b(2|4|two|four)[-\s]+year(?:\s+term)?\b/iu.exec(detail);
    const spanM = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(detail);
    let termYears: 2 | 4 = parseTermYears2Or4(termM?.[1]) ?? defaultTermYears;
    let endYear = electionYear + termYears;
    if (spanM?.[1] !== undefined && spanM[2] !== undefined) {
      const diff = Number(spanM[2]) - Number(spanM[1]);
      if (diff === 2 || diff === 4) {
        termYears = diff;
        endYear = Number(spanM[2]);
      }
    }
    const termEnd: IsoDate = `${String(endYear)}-11-30`;
    if (
      input.readOn &&
      !isTermEndBeyondReaderFloor(termEnd, input.readOn, {
        state: 'CO',
        unitKind: 'school_district',
      })
    ) {
      droppedExpiredCount += 1;
      return;
    }
    const seatM = /\b((?:Director\s+)?District\s+[A-Z0-9-]+|At[-\s]Large)\b/iu.exec(detail);
    const seatLabel =
      seatM?.[1]
        ?.replace(/^Director\s+/iu, '')
        .replace(/\s+/gu, ' ')
        .trim() ?? null;
    const key = person.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    const safeQuote = stripNoticePii(quoteLine).cleaned.replace(/\s+/gu, ' ').trim().slice(0, 220);
    if (looksPersonal(safeQuote)) return;
    winners.push({
      state: 'CO',
      district,
      office: 'Board of Education',
      seatLabel,
      name: person.full,
      first: person.first,
      middle: person.middle,
      last: person.last,
      electionYear,
      termYears,
      termEnd,
      statute: 'C.R.S. 1-5-208',
      sourceUrl,
      publishedDate:
        input.publishedDate && isValidIsoDate(input.publishedDate) ? input.publishedDate : null,
      quote: safeQuote,
    });
  };

  // Prose `Jane Sample is hereby deemed elected ...`
  CO_PROSE_DEEMED_ELECTED_RE.lastIndex = 0;
  for (const m of scrubbed.matchAll(CO_PROSE_DEEMED_ELECTED_RE)) {
    if (m.groups?.['name']) {
      pushDirector(m.groups['name'], m[0], m[0]);
    }
  }

  let inDeclaredBlock = false;
  for (const rawLine of scrubbed.split('\n')) {
    const line = rawLine.replace(/\s+/gu, ' ').trim();
    if (line === '') continue;
    if (CO_DEO_OR_STAFF_RE.test(line)) {
      inDeclaredBlock = false;
      continue;
    }
    if (
      /\b(?:following\s+(?:candidates?|persons?|individuals?)[^:\n]{0,80}(?:deemed|declared)\s+elected|candidates?\s+(?:deemed|declared)\s+elected|elected\s+by\s+acclamation)\b/iu.test(
        line,
      )
    ) {
      inDeclaredBlock = true;
      const afterColon = line.split(':').slice(1).join(':').trim();
      if (afterColon !== '') {
        for (const piece of afterColon.split(/\s*(?:;|,\s*(?=[A-Z])|\band\b)\s*/iu)) {
          const itemMatch = CO_DECLARED_LINE_RE.exec(piece.trim());
          if (itemMatch?.groups?.['name']) {
            pushDirector(itemMatch.groups['name'], itemMatch.groups['detail'] ?? line, line);
          }
        }
      }
      continue;
    }
    if (inDeclaredBlock) {
      if (
        /^(?:dated|signed|posted|published|attested|pursuant|whereas|notice\s+is\s+hereby)\b/iu.test(
          line,
        )
      ) {
        inDeclaredBlock = false;
        continue;
      }
      const itemMatch = CO_DECLARED_LINE_RE.exec(line);
      if (itemMatch?.groups?.['name']) {
        pushDirector(itemMatch.groups['name'], itemMatch.groups['detail'] ?? '', line);
      }
    }
  }

  return {
    accepted: winners.length > 0 || droppedExpiredCount > 0,
    district,
    electionYear,
    winners,
    droppedExpiredCount,
    piiTokensStripped: strippedCount,
    sourceUrl,
  };
}

export type CoSchoolCancellationWatchWindow = {
  readonly id: 'co-crs-1-5-208-school-cancellations';
  readonly state: 'CO';
  readonly statute: 'C.R.S. 1-5-208';
  readonly cadence: 'daily';
  readonly oddYearsOnly: true;
  readonly startMonthDay: '08-25';
  readonly endMonthDay: '09-30';
  readonly firstWindowStart: '2027-08-25';
  readonly firstWindowEnd: '2027-09-30';
  readonly targets: readonly ['county_clerks', 'school_districts'];
  readonly purpose: string;
};

/**
 * Scheduled daily watch window for Colorado school-board election cancellation notices under
 * C.R.S. 1-5-208 (`Aug 25` through `Sep 30` in odd-numbered years, starting 2027). Newspapers
 * remove cancellation notices within a year, so county clerk and district notice pages must be
 * archived daily during the 63-day pre-election cancellation period.
 */
export const CO_SCHOOL_CANCELLATION_WATCH_WINDOW: CoSchoolCancellationWatchWindow = Object.freeze({
  id: 'co-crs-1-5-208-school-cancellations',
  state: 'CO',
  statute: 'C.R.S. 1-5-208',
  cadence: 'daily',
  oddYearsOnly: true,
  startMonthDay: '08-25',
  endMonthDay: '09-30',
  firstWindowStart: '2027-08-25',
  firstWindowEnd: '2027-09-30',
  targets: ['county_clerks', 'school_districts'] as const,
  purpose:
    'Capture Colorado county clerk and school district C.R.S. 1-5-208 election cancellation notices daily in odd years before newspapers remove them.',
});

/** Returns the `[start, end]` ISO dates of the Colorado school cancellation watch window for an odd year >= 2027, or null. */
export function coSchoolCancellationWatchWindowForYear(
  year: number,
): { readonly start: IsoDate; readonly end: IsoDate } | null {
  if (!Number.isInteger(year) || year < 2027 || year % 2 === 0) return null;
  return {
    start: `${String(year)}-${CO_SCHOOL_CANCELLATION_WATCH_WINDOW.startMonthDay}`,
    end: `${String(year)}-${CO_SCHOOL_CANCELLATION_WATCH_WINDOW.endMonthDay}`,
  };
}

/** True when `dateIso` falls inside an active odd-year Colorado C.R.S. 1-5-208 cancellation watch window (starting 2027-08-25). */
export function isCoSchoolCancellationWatchActive(dateIso: IsoDate): boolean {
  if (!isValidIsoDate(dateIso)) return false;
  const year = Number(dateIso.slice(0, 4));
  const window = coSchoolCancellationWatchWindowForYear(year);
  if (window === null) return false;
  return dateIso >= window.start && dateIso <= window.end;
}
