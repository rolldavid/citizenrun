// High-signal statutory public-notice extractor for statewide public-notice portals.
// Targets only full-name statutory notice types (Notice of Non-Election, Certificate of Election,
// Official Canvass, Organizational Meeting, Revenue Neutral Rate roll-call, Oath of Office,
// Incumbent Directors) with strict full-name/surname-only rejection, county+state disambiguation,
// freshness enforcement (publishedDate >= lastElectionDate), and in-memory PII stripping.
import { hasOrganisationWord, looksPersonal, parseName } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';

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
    baseUrl: 'https://opa.eclipping.org/',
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
      /\b(?:notice\s+of\s+non[-\s]?election|certificate\s+of\s+non[-\s]?election|notice\s+of\s+no\s+election|notice\s+of\s+cancellation\s+of\s+election|election\s+cancel(?:l)?ed\s+.*deemed\s+elected|declared\s+elected\s+without\s+(?:an\s+)?election)\b/iu,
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
  /\b(?:superintendent|business\s+manager|notary\s+public|publisher|newspaper|editor|attorney|solicitor|bond\s+counsel|general\s+counsel|municipal\s+advisor|city\s+manager|village\s+administrator|town\s+administrator|district\s+manager|executive\s+director|deputy\s+clerk|district\s+clerk|board\s+clerk|recording\s+secretary|secretary\s+to\s+the\s+board|administrative\s+assistant|election\s+judge|poll\s+worker|student\s+representative)\b/iu;

/**
 * Restores spaces lost when table cells are concatenated in public-notice feeds
 * (e.g. `"OfficeIncumbentVillage TrusteeAnn Bee"` -> `"Office Incumbent Village Trustee Ann Bee"`).
 */
export function unglueNoticeText(raw: string): string {
  const step1 = raw.replace(
    /(?<=[a-z.])(?=(?:Office|Incumbent|Village|Town|Mayor|Trustee|President|Alder|Supervisor|Clerk|Treasurer|Board|Open|Municipal))/gu,
    ' ',
  );
  return step1.replace(
    /(Trustee|President|Mayor|Chairperson|Chairman|Supervisor|Clerk|Treasurer|Judge|Incumbent|Member)(?=[A-Z])/gu,
    '$1 ',
  );
}

/**
 * True when a notice is about a school-board or school-district election. Callers must NEVER
 * place such notices on a city, village, or town of the same name.
 */
export function isSchoolBoardNotice(text: string): boolean {
  return /school\s+(?:board|district)\s+election|election\s+of\s+school|SCHOOL\s+BOARD/iu.test(
    text.slice(0, 700),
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
  for (const rawLine of lines) {
    const line = rawLine.replace(/^\s*(?:[-•*]|\d+[.)])\s+/u, '').trim();
    if (line === '' || line.length < 4) {
      continue;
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

// --- Wisconsin Type A Incumbents & Caucus Extractor ----------------------------------------------

const WI_OFFICE_RE =
  /(?:(?:Town|Township|Village|City|County|School|Municipal|Common|District|Board|Council|Sanitary|Education|of)\s+)*(?:Chair(?:person|man|woman)?|Supervisors?|Trustees?|President|Mayor|Alder(?:person|man|woman|men)?s?|Council\s?(?:person|member|man|woman|or)s?|Clerk(?:\s?\/?\s?Treasurer)?|Treasurer|Assessor|Constable|Municipal\s+Judge|Judge|(?:School\s+)?Board\s+Mem(?:bers?)?|Members?|Commissioners?|Directors?|Comptroller)/giu;

const WI_STOP_WORDS: ReadonlySet<string> = new Set(
  `town village city april march february january december november tuesday monday sunday board term terms school district districts office offices incumbent incumbents notice election elections wisconsin county state street road hall ward wards public highway avenue all seat seats at large year years yr number no numbered expires expiring expire expiration position positions area zone branch court the vacant appointed lane drive name two one three four five six seven circuit education justice supreme appeals spring party legal of and for to in is are on by with rural regular unexpired full listed will begin beginning begins ending held currently there this that which candidates candidate individuals who person persons up if each member supervisor trustee clerk treasurer north south east west joint unified i ii iii iv v below above as following unless otherwise stated indicated whose have submitted non candidacy forms caucus between description or from length ce o`.split(
    ' ',
  ),
);

const WI_UNIT_STOP_WORDS: ReadonlySet<string> = new Set(
  'april on in will notice spring november the at wisconsin county dated tuesday this clerk of school board election for february january december monday state submitted pub st parcel is type town'.split(
    ' ',
  ),
);

const WI_UNIT_RE =
  /\b((?:TOWN|VILLAGE|CITY) OF ((?:[A-Z][\w.'-]+)(?: [A-Z][\w.'-]+){0,2})|SCHOOL DISTRICT OF ((?:[A-Z][\w.'-]+ ?){1,4})|((?:[A-Z][a-zA-Z.'-]+ ){1,5})(?:SCHOOL|SCHOOLS) DISTRICTS?(?!\s+of\b))\b/giu;

const WI_END_RE =
  /FURTHER GIVEN|If a primary|first day to circulate|DONE in|A description of|INFORMATION|WNAXLP|NOTICE (?:OF|IS|TOWN|VILLAGE|CITY|HEREBY)|foregoing|For Candidates|Caucus for|(?:who have|have) submitted non|Voters may|candidates (?:who )?receiv|individuals who receive|The caucus|Incumbents not/iu;

const WI_TOK_RE = /[A-Z][A-Za-z'’.-]*|\||[^\sA-Z][^\s]*/gu;

export type WisconsinTypeAUnit = {
  readonly kind: 'town' | 'village' | 'city' | 'school';
  readonly name: string;
};

export type WisconsinTypeANotice = {
  readonly unit: WisconsinTypeAUnit | null;
  readonly isSchoolNotice: boolean;
  readonly incumbents: readonly string[];
  readonly officeCount: number;
  readonly hasCaucusMention: boolean;
  readonly caucusDate: string | null;
  /** Wisconsin Type A notices list print-time incumbents; load only into empty seats. */
  readonly printTimeIncumbents: true;
  readonly termEndMonth: '04';
};

function toTitleCase(value: string): string {
  return value
    .split(/\s+/u)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function parseWisconsinUnit(prefixText: string, schoolOnly: boolean): WisconsinTypeAUnit | null {
  let best: WisconsinTypeAUnit | null = null;
  for (const m of prefixText.matchAll(WI_UNIT_RE)) {
    const whole = m[1] ?? '';
    const muniKind = /^(town|village|city)/iu.exec(whole);
    const kindWord = muniKind?.[1];
    if (kindWord !== undefined && m[2]) {
      if (schoolOnly) continue;
      const wordsOut: string[] = [];
      for (const word of m[2].split(/\s+/u)) {
        if (wordsOut.length > 0 && WI_UNIT_STOP_WORDS.has(word.toLowerCase())) break;
        wordsOut.push(word);
      }
      if (wordsOut.length > 0 && !['on', 'in', 'the'].includes((wordsOut[0] ?? '').toLowerCase())) {
        best = {
          kind: kindWord.toLowerCase() as 'town' | 'village' | 'city',
          name: toTitleCase(wordsOut.join(' ')),
        };
      }
    } else if (m[3] || m[4]) {
      const tokens = (m[3] ?? m[4] ?? '').trim().split(/\s+/u).filter(Boolean);
      const iter = m[3] ? tokens : [...tokens].reverse();
      const kept: string[] = [];
      for (const tok of iter) {
        const lower = tok.toLowerCase();
        if (
          lower !== 'area' &&
          (WI_UNIT_STOP_WORDS.has(lower) ||
            ['the', 'held', 'be', 'to', 'notice', 'district', 'members', 's'].includes(lower))
        ) {
          break;
        }
        kept.push(tok);
      }
      if (!m[3]) kept.reverse();
      const cleaned = kept.map((w) => w.replace(/[.,;:]+$/u, '')).filter(Boolean);
      if (cleaned.length > 0) {
        best = { kind: 'school', name: toTitleCase(cleaned.join(' ')) };
      }
    }
  }
  return best;
}

function extractWisconsinNamesFromBody(body: string): readonly string[] {
  const unglued = unglueNoticeText(body);
  const replaced = unglued
    .replace(/\b(?:Incumbents?|Office)\b/giu, ' | ')
    .replace(WI_OFFICE_RE, ' | ');

  const out: string[] = [];
  let run: string[] = [];
  const flush = (): void => {
    const clean = run
      .map((tok, idx, arr) =>
        idx === arr.length - 1 && !/^(?:[A-Z]|Jr|Sr)\.$/u.test(tok)
          ? tok.replace(/\.+$/u, '')
          : tok,
      )
      .filter(Boolean);
    if (
      clean.length >= 2 &&
      clean.length <= 5 &&
      clean.filter((tok) => tok.replace(/\.$/u, '').length > 1).length >= 2
    ) {
      const candidate = clean.join(' ');
      if (!looksPersonal(candidate) && !out.includes(candidate)) {
        out.push(candidate);
      }
    }
    run = [];
  };

  for (const m of replaced.matchAll(WI_TOK_RE)) {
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
  /\bcaucus\b[^.]{0,120}\bwill\s+be\s+held\s+on\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2})\b/iu;

/**
 * Extracts Wisconsin Type A spring-election incumbent notices and dated caucus notices from a
 * newspaper page text (eclipping XML or Column feed text). Enforces school-vs-municipality
 * disambiguation so a school notice is never attributed to a city or village of the same name.
 */
export function extractWisconsinTypeANotices(rawText: string): readonly WisconsinTypeANotice[] {
  const normalized = unglueNoticeText(
    rawText
      .replace(/<[^>]+>/gu, ' ')
      .replace(/&amp;/gu, '&')
      .replace(/&nbsp;/gu, ' ')
      .replace(/\s+/gu, ' '),
  );
  const out: WisconsinTypeANotice[] = [];
  const re = /(?:present|current)\s+incum-?\s?bents?/giu;
  for (const m of normalized.matchAll(re)) {
    const idx = m.index;
    const prefix = normalized.slice(Math.max(0, idx - 700), idx);
    const suffix = normalized.slice(idx + m[0].length, idx + m[0].length + 1500);
    const around = prefix.slice(-160) + suffix.slice(0, 200);
    if (
      /\b(?:judge|justice|branch)\b/iu.test(prefix.slice(-160) + suffix.slice(0, 90)) &&
      !/\bmunicipal\s+judge\b/iu.test(around)
    ) {
      continue;
    }
    const endMatch = WI_END_RE.exec(suffix.slice(40));
    const body = endMatch !== null ? suffix.slice(0, 40 + endMatch.index) : suffix.slice(0, 700);
    const windowText = prefix + suffix.slice(0, 300);
    const schoolFlag = isSchoolBoardNotice(windowText);
    const unit = parseWisconsinUnit(prefix, schoolFlag);
    const incumbents = extractWisconsinNamesFromBody(body);
    const officeCount = [...body.matchAll(WI_OFFICE_RE)].length;
    const caucusWindow = prefix.slice(-600) + suffix.slice(0, 900);
    const hasCaucusMention = /\bcaucus\b/iu.test(caucusWindow);
    const caucusDate = CAUCUS_HELD_ON_RE.exec(caucusWindow)?.[1]?.trim() ?? null;

    out.push({
      unit,
      isSchoolNotice: schoolFlag,
      incumbents,
      officeCount,
      hasCaucusMention,
      caucusDate,
      printTimeIncumbents: true,
      termEndMonth: '04',
    });
  }
  return out;
}

function extractTypeAIncumbentsPass(cleanedBody: string): ExtractionPassOutput {
  const notices = extractWisconsinTypeANotices(cleanedBody);
  const candidates: RawExtractionCandidate[] = [];
  for (const item of notices) {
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
  return { candidates, preRejected: [] };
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
  readonly publishedDate?: IsoDate | null;
  readonly text: string;
  readonly sourceUrl?: string | null;
};

export type MnTownshipFilingNotice = {
  readonly townshipName: string;
  readonly county: string | null;
  readonly countySource: 'notice_text' | 'metadata' | 'newspaper' | null;
  readonly electionDate: IsoDate | null;
  /** Statutory second Tuesday in March for `targetElectionYear` (Minn. Stat. § 205.075, subd. 1). */
  readonly statutoryElectionDate: IsoDate;
  readonly filingOpenDate: IsoDate | null;
  readonly filingCloseDate: IsoDate | null;
  /** Statutory filing open date, 70 days prior (Minn. Stat. § 205.13, subd. 1a). */
  readonly statutoryFilingOpenDate: IsoDate;
  /** Statutory filing close date, 56 days prior (Minn. Stat. § 205.13, subd. 1a). */
  readonly statutoryFilingCloseDate: IsoDate;
  readonly printedDatesMatchStatute: boolean;
  readonly seats: readonly MnTownshipSeatUp[];
  /** Sanitized institutional filing place (`Town Clerk`, `Town Hall`, `County Auditor`) — never a home address. */
  readonly placeToFile: string | null;
  readonly filingHours: string | null;
  readonly newspaper: string | null;
  readonly publishedDate: IsoDate | null;
  readonly noticeId: string | null;
  readonly sourceUrl: string | null;
  readonly piiTokensStripped: number;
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
  /\b(?:aff?i[cd]avits?\s+of\s+candidacy|annual\s+filing|filing\s+(?:notice|for\s+town(?:ship)?\s+offic(?:e|ers?)|period|dates?)|notice\s+of\s+filing|town(?:ship)?\s+election|candidate\s+affidavits?)\b/iu;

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
]);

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
    const raw = (m[1] ?? '').trim();
    const words = raw.split(/\s+/u).filter(Boolean);
    let start = 0;
    while (start < words.length - 1) {
      const upper = (words[start] ?? '').toUpperCase().replace(/[^A-Z]/gu, '');
      if (!MN_TOWNSHIP_PREFIX_STOP.has(upper)) break;
      start += 1;
    }
    const trimmed = words.slice(start).join(' ').trim();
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
    const norm = normalizeMnTownshipName(townOf[1]);
    if (norm.length >= 2 && !MN_INVALID_TOWNSHIP_NAMES.has(norm)) {
      return `${toTitleCase(townOf[1].trim())} Township`;
    }
  }
  return null;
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

  const seatRe =
    /\b(?:(?<count>one|two|three|[1-3])\s*(?:\(\s*\d\s*\)\s*)?)?(?:town(?:ship)?\s+)?(?<role>clerk\s*[/-]\s*treasurer|supervisors?|treasurer|clerk)\b(?:\s*(?:seat|position|pos\.?)?\s*(?<label>[A-E]|[1-5])\b)?(?:[^.;\n]{0,55}?(?:\(\s*)?(?<term>one|two|three|four|five|six|[1-6])\s*(?:\(\s*\d\s*\)\s*)?[-\s]*year\s*(?<unexp>unexpired\s+|short\s+|remaining\s+|partial\s+)?term|\(\s*(?<termParen>[1-6])\s*[-\s]*year\s*(?<unexpParen>unexpired\s+|short\s+)?term\s*\))?/giu;

  for (const m of text.matchAll(seatRe)) {
    const rawRole = (m.groups?.['role'] ?? '').toLowerCase();
    const idx = m.index;
    const before = text.slice(Math.max(0, idx - 42), idx).toLowerCase();
    // Skip filing-place mentions like "filed with the Town Clerk" or "at the Clerk's office".
    if (
      /clerk/u.test(rawRole) &&
      !/clerk\s*[/-]\s*treasurer/u.test(rawRole) &&
      /\b(?:with\s+(?:the\s+)?(?:town(?:ship)?\s+)?|office\s+of\s+(?:the\s+)?|contact\s+(?:the\s+)?|at\s+(?:the\s+)?|to\s+(?:the\s+)?)$/u.test(
        before,
      )
    ) {
      continue;
    }
    const after = text.slice(idx, idx + m[0].length + 24).toLowerCase();
    if (/clerk/u.test(rawRole) && /^clerk['’]s\s+(?:home|office)/u.test(after)) {
      continue;
    }

    const rawCount = m.groups?.['count']?.toLowerCase();
    const seatCount = rawCount ? (WORD_TO_SMALL_INT[rawCount] ?? Number(rawCount)) : 1;
    const rawTerm = (m.groups?.['term'] ?? m.groups?.['termParen'])?.toLowerCase();
    const termYears = rawTerm ? (WORD_TO_SMALL_INT[rawTerm] ?? Number(rawTerm)) : null;
    const hasExplicitUnexpired = Boolean(m.groups?.['unexp'] || m.groups?.['unexpParen']);
    // Avoid matching generic prose like "Clerk or Treasurer" without a seat/term qualifier unless preceded by count or "positions of".
    if (
      termYears === null &&
      rawCount === undefined &&
      !m.groups?.['label'] &&
      !/\b(?:positions?\s+of|offices?\s+(?:of|open\s+are))\b/iu.test(before)
    ) {
      continue;
    }

    let office: MnTownshipSeatOffice;
    if (/clerk\s*[/-]\s*treasurer/u.test(rawRole)) office = 'Clerk-Treasurer';
    else if (/supervisor/u.test(rawRole)) office = 'Supervisor';
    else if (/treasurer/u.test(rawRole)) office = 'Treasurer';
    else office = 'Clerk';

    // Under Minn. Stat. § 367.03, regular March town terms are 3 years for Supervisor and 2 years
    // for Clerk/Treasurer (so a 1- or 2-year Supervisor term or 1-year Clerk/Treasurer term is a short term).
    const isShortTerm =
      hasExplicitUnexpired ||
      (office === 'Supervisor' && termYears !== null && termYears < 3) ||
      (office !== 'Supervisor' && termYears !== null && termYears < 2);

    const seatLabel = m.groups?.['label'] ? `Seat ${m.groups['label'].toUpperCase()}` : null;
    addSeat({
      office,
      seatCount: Number.isInteger(seatCount) && seatCount >= 1 ? seatCount : 1,
      seatLabel,
      termYears: termYears !== null && Number.isInteger(termYears) ? termYears : null,
      isShortTerm,
    });
  }

  return seats;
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
  opts: { readonly targetElectionYear?: number } = {},
): MnTownshipFilingNotice | null {
  const targetYear = opts.targetElectionYear ?? 2027;
  const statutoryElectionDate = mnTownshipMarchElectionDate(targetYear);
  const statutoryWindow = mnTownshipMarchFilingWindow(statutoryElectionDate);

  const scrubbed = stripNoticePii(input.text);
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

  const townshipName = extractMnTownshipName(cleaned);
  if (townshipName === null) {
    return null;
  }

  // Election date check (reject stale prior-year notices; never mistake "filing will be held ... Dec 29, 2026" for an election date)
  const elecMatch =
    /\b(?:for\s+the\s+|at\s+the\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*20\d{2}),?\s+(?:[A-Za-z'.-]+\s+){0,4}(?:town(?:ship)?\s+)?election\b/iu.exec(
      cleaned,
    ) ??
    /\b(?:town(?:ship)?\s+election|general\s+election|election\s+of\s+town\s+officers|the\s+election)\b[^.;]{0,120}?\b(?:will\s+be\s+held|to\s+be\s+held|be\s+held|held|on)\b[^.;]{0,60}?\b(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  const electionDate = parseNoticeMonthDayYear(elecMatch?.[1]);
  if (electionDate !== null && Number(electionDate.slice(0, 4)) < targetYear) {
    return null;
  }

  // Filing open & close dates (covers "opens/starts/beginning/from/between ... through/thru/to/until/and ending/and continues through ...")
  const timeOpt = '(?:\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|am|pm),?\\s*(?:on\\s+)?)?';
  const weekdayOpt = '(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\\s+)?';
  const dateTok = '([A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*20\\d{2})';
  const rangeRe = new RegExp(
    `\\b(?:from|opens?(?:\\s+on)?|starts?(?:\\s+(?:at|on))?|starting(?:\\s+(?:at|on))?|beginning(?:\\s+(?:at|on))?|are|between)\\s+${timeOpt}${weekdayOpt}${dateTok}\\s*,?\\s*(?:and\\s+(?:runs?\\s+through|continues?\\s+through|ends?(?:\\s+(?:at|on))?|ending(?:\\s+(?:at|on))?|closes?(?:\\s+(?:at|on))?)|through|thru|to|until|and|[-–—])\\s*(?:(?:at|on)\\s+)?${timeOpt}(?:on\\s+)?${weekdayOpt}${dateTok}\\b`,
    'iu',
  );
  const rangeMatch = rangeRe.exec(cleaned);
  const filingOpenDate = parseNoticeMonthDayYear(rangeMatch?.[1]);
  const filingCloseDate = parseNoticeMonthDayYear(rangeMatch?.[2]);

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

  const seats = extractMnTownshipSeats(cleaned);
  const { placeToFile, filingHours } = extractMnPlaceToFile(cleaned);
  const printedDatesMatchStatute =
    (filingOpenDate === null || filingOpenDate === statutoryWindow.opensOn) &&
    (filingCloseDate === null || filingCloseDate === statutoryWindow.closesOn) &&
    (electionDate === null || electionDate === statutoryElectionDate);

  return {
    townshipName,
    county,
    countySource,
    electionDate,
    statutoryElectionDate,
    filingOpenDate,
    filingCloseDate,
    statutoryFilingOpenDate: statutoryWindow.opensOn,
    statutoryFilingCloseDate: statutoryWindow.closesOn,
    printedDatesMatchStatute,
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

/**
 * Additive-only merge for matched Minnesota township filing notices: failed or empty reads never
 * remove previously confirmed townships, seats, short terms, or filing windows.
 */
export function mergeMnTownshipFilingNotices(
  previous: readonly MatchedMnTownshipFilingNotice[],
  incoming: readonly MatchedMnTownshipFilingNotice[] | null,
): readonly MatchedMnTownshipFilingNotice[] {
  if (incoming === null || incoming.length === 0) return previous;
  const byId = new Map<string, MatchedMnTownshipFilingNotice>();
  for (const row of previous) {
    byId.set(row.unit.censusId, row);
  }
  for (const row of incoming) {
    const existing = byId.get(row.unit.censusId);
    if (existing === undefined) {
      byId.set(row.unit.censusId, row);
      continue;
    }
    const mergedSeats = [...existing.notice.seats];
    const seatKeys = new Set(
      mergedSeats.map(
        (s) =>
          `${s.office}|${s.seatLabel ?? ''}|${String(s.termYears ?? '')}|${String(s.isShortTerm)}`,
      ),
    );
    for (const seat of row.notice.seats) {
      const k = `${seat.office}|${seat.seatLabel ?? ''}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`;
      if (!seatKeys.has(k)) {
        seatKeys.add(k);
        mergedSeats.push(seat);
      }
    }
    byId.set(row.unit.censusId, {
      ...existing,
      notice: {
        ...existing.notice,
        electionDate: existing.notice.electionDate ?? row.notice.electionDate,
        filingOpenDate: existing.notice.filingOpenDate ?? row.notice.filingOpenDate,
        filingCloseDate: existing.notice.filingCloseDate ?? row.notice.filingCloseDate,
        seats: mergedSeats,
        placeToFile: existing.notice.placeToFile ?? row.notice.placeToFile,
        filingHours: existing.notice.filingHours ?? row.notice.filingHours,
        piiTokensStripped: existing.notice.piiTokensStripped + row.notice.piiTokensStripped,
      },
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
