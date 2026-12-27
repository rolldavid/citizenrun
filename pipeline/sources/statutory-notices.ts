// High-signal statutory public-notice extractor for statewide public-notice portals.
// Targets only full-name statutory notice types (Notice of Non-Election, Certificate of Election,
// Official Canvass, Organizational Meeting, Revenue Neutral Rate roll-call, Oath of Office,
// Incumbent Directors) with strict full-name/surname-only rejection, county+state disambiguation,
// freshness enforcement (publishedDate >= lastElectionDate), and in-memory PII stripping.
import { hasOrganisationWord, looksPersonal, parseName } from '@citizenrun/shared';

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
  /,?\s*\b\d{1,6} (?:[NSEW]\.? |(?:north|south|east|west) )?(?:(?:[A-Za-z'.-]+|\d+(?:st|nd|rd|th)) ){1,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?(?:,?\s*(?:suite|ste\.?|apt\.?|unit|#)\s*[A-Za-z0-9-]+)?(?:,\s*[A-Za-z.\s]+,?\s*[A-Z]{2}\s*\d{5}(?:-\d{4})?)?/giu;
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

/**
 * Extracts seat term, ballot access requirement (25-signature petition vs written letter/name),
 * and last filing day/hour from a New York Fire District Annual Election notice. Deliberately
 * avoids mistaking voter-registration deadlines for candidate filing deadlines.
 */
export function extractNyFireDistrictNotice(rawText: string): NyFireDistrictNotice | null {
  const text = stripNoticePii(unglueNoticeText(rawText)).cleaned;
  if (!/\bfire\s+district\b/iu.test(text) || !/\bcommissioner\b/iu.test(text)) return null;

  const districtMatch =
    /\b([A-Z][A-Za-z0-9'.-]+(?:[ \t]+(?:of|and|&|[A-Z][A-Za-z0-9'.-]+)){0,4}[ \t]+Fire[ \t]+District(?:[ \t]+(?:No\.?[ \t]*\d+|#\d+))?)\b/u.exec(
      text.replace(
        /\b(?:ANNUAL[ \t]+ELECTION[ \t]+OF[ \t]+THE|NOTICE[ \t]+OF[ \t]+ANNUAL[ \t]+ELECTION[ \t]+OF[ \t]+THE)[ \t]+/giu,
        '',
      ),
    );
  const electionDateMatch =
    /\b(?:annual\s+election\s+(?:of\s+the\s+[^.]{0,60})?will\s+be\s+held\s+on|election\s+on)\s+(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
      text,
    );
  const termMatch = /\b(five|four|three|two|one|[1-5])[-\s]+year\s+term\b/iu.exec(text);
  const wordToNum: Readonly<Record<string, number>> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
  };
  const termYears = termMatch?.[1]
    ? (wordToNum[termMatch[1].toLowerCase()] ?? Number(termMatch[1]))
    : null;

  const needs25 =
    /\b(?:25|twenty[-\s]?five)\s+(?:registered\s+)?(?:voters|electors|signatures)\b/iu.test(text);
  const needsLetter =
    /\b(?:submit\s+(?:their|his|her)\s+name\s+in\s+writing|written\s+(?:request|letter|notice)\s+to\s+the\s+(?:fire\s+district\s+)?secretary|file\s+(?:their|his|her)\s+name\s+with\s+the\s+secretary)\b/iu.test(
      text,
    );

  let filingDeadlineText: string | null = null;
  let filingClosingTime: string | null = null;
  const sentences = text
    .replace(/\b([ap])\.m\./giu, '$1__m__')
    .split(/(?<=[.!?\n])\s+/u)
    .map((s) => s.replace(/([ap])__m__/giu, '$1.m.'));
  for (const sentence of sentences) {
    if (/\bvoter\s+registration\b|\bregister\s+to\s+vote\b/iu.test(sentence)) continue;
    if (!/\b(?:petition|nominat|candidat|submit\s+.*name|secretary)\b/iu.test(sentence)) continue;
    const dl =
      /\b(?:on\s+or\s+before|no\s+later\s+than|by|prior\s+to)\s+(?:(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))\s+on\s+)?(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,?\s+)?([A-Z][a-z]+\s+\d{1,2},?\s+20\d{2})\b/iu.exec(
        sentence,
      );
    if (dl !== null) {
      filingDeadlineText = dl[2]?.trim() ?? null;
      filingClosingTime =
        dl[1]?.trim() ??
        /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))\b/iu.exec(sentence)?.[1]?.trim() ??
        null;
      break;
    }
  }

  return {
    districtName: districtMatch?.[1]?.replace(/^The\s+/iu, '').trim() ?? null,
    electionDateText: electionDateMatch?.[1]?.trim() ?? null,
    termYears: termYears !== null && Number.isFinite(termYears) ? termYears : null,
    ballotAccess: needs25 ? 'petition_25_signatures' : needsLetter ? 'letter_or_name' : 'unknown',
    filingDeadlineText,
    filingClosingTime,
  };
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

export type VacancyOrSpecialElectionNotice = {
  readonly kind: 'vacancy' | 'special_seat_election' | 'recall_question';
  readonly office: string | null;
  readonly electionDateText: string | null;
  readonly appointedBoardExcluded: boolean;
  readonly nonSeatMeasureExcluded: boolean;
};

const APPOINTED_BOARD_STOP_RE =
  /\b(?:planning\s+(?:board|commission)|zoning\s+(?:board|commission|appeals)|housing\s+authority|flood\s+(?:control\s+)?advisory|historic\s+preservation|parks?\s+(?:and\s+recreation\s+)?advisory|board\s+of\s+adjustment|ethics\s+board|library\s+advisory)\b/iu;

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
    /\b(?:notice\s+of\s+vacancy|vacant\s+seat|unexpired\s+term|to\s+fill\s+(?:a\s+)?vacancy)\b/iu.test(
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

  return {
    kind: isVacancy ? 'vacancy' : 'special_seat_election',
    office,
    electionDateText: dateMatch?.[1]?.trim() ?? null,
    appointedBoardExcluded: false,
    nonSeatMeasureExcluded: false,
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
