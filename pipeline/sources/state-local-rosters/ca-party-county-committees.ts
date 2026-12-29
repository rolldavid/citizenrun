// Sitting California county central committee rosters and certified March 5, 2024
// presidential primary committee election results (Cal. Elec. Code §§ 7200 et seq.,
// 7400 et seq., 7900 et seq.).
//
// Combines:
//   - Table-driven parser for 15 current county party central committee pages
//     (including San Joaquin, San Mateo, and Kern Republican rosters in place of
//     older March 2024 ballot winner lists so resigned members are never seated)
//   - Orange County Republican and Democratic elected rosters (elected members only;
//     ex-officio officials, alternates, and associates strictly excluded)
//   - San Diego Republican roster cross-checked against the registrar's 2024 filing list
//   - Ventura County Republican roster (five supervisorial district lists; ex-officio excluded)
//   - Certified March 5, 2024 results for Riverside, Alameda (including Green Party
//     County Council), San Bernardino, and Kern Democratic central committee contests
//     (Kern Republican contests are intentionally omitted here because Kern Republicans
//     come from the sitting county party roster page)
//
// Zero personal contact data: emails, phone numbers, street addresses, alternates,
// associates, ex-officio officials, and single-letter redacted surnames are dropped
// at parse time before row construction and verified with rowCarriesContact / cleanRows.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { makeCaCentralCommitteeRow } from './ca-party-batch17.ts';
import type { CaPartyCode } from './ca-party-batch17.ts';
import {
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  streamDocumentBytes,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

const MAX_HTML_BYTES = 3_000_000;
const MAX_RIVERSIDE_PDF_BYTES = 20_000_000;
const MAX_SD_PDF_BYTES = 4_000_000;

const READ_DATE = '2026-12-27';

export type CaPartyPageMode =
  | 'district_lines'
  | 'sf_gop_cards'
  | 'stanislaus_table'
  | 'eldorado_dem_accordion'
  | 'lake_dem_regular';

export type CaPartyPageConfig = {
  readonly key: string;
  readonly county: string;
  readonly party: CaPartyCode;
  readonly publisher: string;
  readonly name: string;
  readonly url: string;
  readonly host: string;
  readonly mode: CaPartyPageMode;
  readonly siteCheck: RegExp;
  readonly notes: string;
};

export const CA_PARTY_PAGE_CONFIGS: readonly CaPartyPageConfig[] = [
  {
    key: 'ca-sacramento-republican-central-committee',
    county: 'Sacramento',
    party: 'republican',
    publisher: 'Sacramento County Republican Party',
    name: 'Central Committee — Sacramento County Republican Party',
    url: 'https://www.saccountygop.com/central-committee/',
    host: 'www.saccountygop.com',
    mode: 'district_lines',
    siteCheck: /Sacramento/iu,
    notes:
      'Sitting elected members of the Sacramento County Republican Central Committee across Supervisorial Districts 1-5; omits ex-officio officials, alternates, and contact details.',
  },
  {
    key: 'ca-santa-clara-republican-central-committee',
    county: 'Santa Clara',
    party: 'republican',
    publisher: 'Santa Clara County Republican Party',
    name: 'Central Committee — Santa Clara County Republican Party',
    url: 'https://svgop.com/the-team',
    host: 'svgop.com',
    mode: 'district_lines',
    siteCheck: /Santa Clara|SVGOP/iu,
    notes:
      'Sitting elected members of the Santa Clara County Republican Central Committee across Supervisorial Districts 1-5; excludes ex-officio officials and contact links.',
  },
  {
    key: 'ca-san-francisco-republican-central-committee',
    county: 'San Francisco',
    party: 'republican',
    publisher: 'San Francisco Republican Party',
    name: 'Elected Delegates — San Francisco Republican Party',
    url: 'https://sfgop.org/about',
    host: 'sfgop.org',
    mode: 'sf_gop_cards',
    siteCheck: /San Francisco/iu,
    notes:
      'Sitting elected delegates of the San Francisco Republican County Central Committee from Assembly Districts 17 and 19; stops before Ex Officio Delegates.',
  },
  {
    key: 'ca-stanislaus-republican-central-committee',
    county: 'Stanislaus',
    party: 'republican',
    publisher: 'Republican Party of Stanislaus County',
    name: 'Elected Members — Republican Party of Stanislaus County',
    url: 'https://stangop.org/about-us/',
    host: 'stangop.org',
    mode: 'stanislaus_table',
    siteCheck: /Stanislaus/iu,
    notes:
      'Sitting elected members of the Stanislaus County Republican Central Committee from the numbered district rows (Districts 1-5); drops Vacant, Ex-Officio, Associate, and Alternate columns.',
  },
  {
    key: 'ca-el-dorado-republican-central-committee',
    county: 'El Dorado',
    party: 'republican',
    publisher: 'El Dorado County Republican Party',
    name: 'Central Committee — El Dorado County Republican Party',
    url: 'https://www.edcgop.com/central-committee',
    host: 'www.edcgop.com',
    mode: 'district_lines',
    siteCheck: /El Dorado/iu,
    notes:
      'Sitting elected members of the El Dorado County Republican Central Committee across Supervisorial Districts I-V; excludes ex-officio and alternate members.',
  },
  {
    key: 'ca-tehama-republican-central-committee',
    county: 'Tehama',
    party: 'republican',
    publisher: 'Tehama County Republican Central Committee',
    name: 'Central Committee — Tehama County Republican Party',
    url: 'https://www.tehamagop.org/centralcommittee',
    host: 'www.tehamagop.org',
    mode: 'district_lines',
    siteCheck: /Tehama/iu,
    notes:
      'Sitting elected members of the Tehama County Republican Central Committee across Supervisorial Districts One-Five; omits open seats, ex-officio officials, and alternates.',
  },
  {
    key: 'ca-humboldt-republican-central-committee',
    county: 'Humboldt',
    party: 'republican',
    publisher: 'Humboldt County Republican Party',
    name: 'Central Committee — Humboldt County Republican Party',
    url: 'https://humboldtrepublicanparty.com/about-us/committee-members/',
    host: 'humboldtrepublicanparty.com',
    mode: 'district_lines',
    siteCheck: /Humboldt/iu,
    notes:
      'Sitting elected members of the Humboldt County Republican Central Committee by Supervisorial District; omits open seats and ex-officio officials.',
  },
  {
    key: 'ca-el-dorado-democratic-central-committee',
    county: 'El Dorado',
    party: 'democratic',
    publisher: 'El Dorado County Democratic Party',
    name: 'Central Committee — El Dorado County Democratic Party',
    url: 'https://edcdems.org/about/leadership/',
    host: 'edcdems.org',
    mode: 'eldorado_dem_accordion',
    siteCheck: /El Dorado/iu,
    notes:
      'Sitting elected members of the El Dorado County Democratic Central Committee across Districts 1-5 from Member lines; drops Alternate entries and role suffixes.',
  },
  {
    key: 'ca-imperial-democratic-central-committee',
    county: 'Imperial',
    party: 'democratic',
    publisher: 'Imperial County Democratic Party',
    name: 'Central Committee — Imperial County Democratic Party',
    url: 'https://www.imperialcountydems.com/about',
    host: 'www.imperialcountydems.com',
    mode: 'district_lines',
    siteCheck: /Imperial/iu,
    notes:
      'Sitting elected members of the Imperial County Democratic Central Committee across Supervisorial Districts 1-5; omits ex-officio officials and alternates.',
  },
  {
    key: 'ca-san-benito-democratic-central-committee',
    county: 'San Benito',
    party: 'democratic',
    publisher: 'San Benito County Democratic Central Committee',
    name: 'Central Committee — San Benito County Democratic Party',
    url: 'https://sanbenitodemocrats.org/about-us/',
    host: 'sanbenitodemocrats.org',
    mode: 'district_lines',
    siteCheck: /San Benito/iu,
    notes:
      'Sitting elected members of the San Benito County Democratic Central Committee across Supervisorial Districts 1-5; drops ex-officio officials and contact links.',
  },
  {
    key: 'ca-marin-democratic-central-committee',
    county: 'Marin',
    party: 'democratic',
    publisher: 'Marin County Democratic Party',
    name: 'Roster of Members — Marin County Democratic Central Committee',
    url: 'https://marindemocrats.org/roster-of-members/',
    host: 'marindemocrats.org',
    mode: 'district_lines',
    siteCheck: /Marin/iu,
    notes:
      'Sitting elected members of the Marin County Democratic Central Committee across Supervisorial Districts One-Five; omits vacant seats and ex-officio members.',
  },
  {
    key: 'ca-lake-democratic-central-committee',
    county: 'Lake',
    party: 'democratic',
    publisher: 'Lake County Democratic Party',
    name: 'Voting Members — Lake County Democratic Central Committee',
    url: 'https://lakecountydemocrats.org/about-us/dcc-members/',
    host: 'lakecountydemocrats.org',
    mode: 'lake_dem_regular',
    siteCheck: /Lake County/iu,
    notes:
      'Sitting regular voting members of the Lake County Democratic Central Committee from Regular Member Seats lines across Districts 1-5; excludes county supervisor heading labels, alternates, open seats, and ex-officio members.',
  },
  {
    key: 'ca-san-joaquin-republican-central-committee',
    county: 'San Joaquin',
    party: 'republican',
    publisher: 'San Joaquin County Republican Party',
    name: 'Central Committee — San Joaquin County Republican Party',
    url: 'https://www.sjgop.org/about',
    host: 'www.sjgop.org',
    mode: 'district_lines',
    siteCheck: /San Joaquin/iu,
    notes:
      'Current sitting elected members of the San Joaquin County Republican Central Committee across Supervisorial Districts 1-5, superseding older March 2024 ballot lists so former members are excluded.',
  },
  {
    key: 'ca-san-mateo-republican-central-committee',
    county: 'San Mateo',
    party: 'republican',
    publisher: 'San Mateo County Republican Party',
    name: 'Central Committee — San Mateo County Republican Party',
    url: 'https://smgop.org/about-us',
    host: 'smgop.org',
    mode: 'district_lines',
    siteCheck: /San Mateo/iu,
    notes:
      'Current sitting elected members of the San Mateo County Republican Central Committee across Supervisorial Districts 1-5, superseding older March 2024 ballot lists.',
  },
  {
    key: 'ca-kern-republican-central-committee',
    county: 'Kern',
    party: 'republican',
    publisher: 'Kern County Republican Party',
    name: 'Central Committee — Kern County Republican Party',
    url: 'https://thekerngop.org/?page_id=52',
    host: 'thekerngop.org',
    mode: 'district_lines',
    siteCheck: /Kern/iu,
    notes:
      'Current sitting elected members of the Kern County Republican Central Committee across Supervisorial Districts 1-5, replacing the Republican contests of the March 2024 primary results.',
  },
] as const;

const ORANGE_GOP_URL = 'https://ocgop.org/leadership/';
const ORANGE_DEM_PAGE_URL = 'https://www.orangecountydemocrats.com/governance';
const ORANGE_DEM_DEFAULT_CSV_URL =
  'https://docs.google.com/spreadsheets/d/1skAMAfkkLoyHux01buajijsFAajwZ7_DP5YS3W_97ns/export?format=csv';
const RIVERSIDE_CANVASS_URL =
  'https://media.rivcocob.org/proceeds/2024/p2024_04_09_files/02.03001.pdf';
const ALAMEDA_ROV_URL = 'https://alamedacountyca.gov/rovresults/251/';
const SAN_BERNARDINO_ROV_URL = 'https://results.rov.sbcounty.gov/Results/20240305';
const SAN_DIEGO_GOP_URL = 'https://www.sandiegorepublicans.org/leadership';
const SAN_DIEGO_CANDIDATES_PDF_URL =
  'https://www.sdvote.com/content/dam/rov/en/election/2024March/CandidateList.pdf';
const VENTURA_GOP_URL = 'https://www.venturagop.org/our-committee';
const KERN_ROV_URL = 'https://electionsapps.kerncounty.com/ElectionInformation/Results?ID=119';

const BASE_FIELDS = ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'] as const;

export const CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-orange-republican-central-committee',
  state: 'CA',
  name: 'Elected Members — Republican Party of Orange County Central Committee',
  publisher: 'Republican Party of Orange County',
  url: ORANGE_GOP_URL,
  hosts: ['ocgop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS],
  notes:
    'Sitting elected members of the Orange County Republican Central Committee across Assembly Districts 59, 64, 67, 68, 70, 71, 72, 73, and 74. Strictly excludes Ex-Officio Members, Elected Republican Leaders, alternates, and associates.',
};

export const CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-orange-democratic-central-committee',
  state: 'CA',
  name: 'Elected Members — Democratic Party of Orange County Central Committee',
  publisher: 'Democratic Party of Orange County',
  url: ORANGE_DEM_PAGE_URL,
  hosts: ['www.orangecountydemocrats.com', 'docs.google.com'],
  form: 'csv',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS],
  notes:
    'Sitting elected members of the Democratic Party of Orange County Central Committee from the public roster spreadsheet linked on orangecountydemocrats.com/governance. Stops strictly at Ex-Officio Members so all ex-officio and associate rows are omitted.',
};

export const CA_RIVERSIDE_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-riverside-central-committee',
  state: 'CA',
  name: 'Riverside County March 5, 2024 Certified Canvass — County Central Committees',
  publisher: 'Riverside County Board of Supervisors and Registrar of Voters',
  url: RIVERSIDE_CANVASS_URL,
  hosts: ['media.rivcocob.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS, 'termStart', 'termEnd', 'asOf'],
  notes:
    'Certified March 5, 2024 presidential primary canvass received by the Riverside County Board of Supervisors on April 9, 2024. Extracts deterministic top-N winners for contested Democratic and Republican County Central Committee districts.',
};

export const CA_ALAMEDA_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-alameda-central-committee',
  state: 'CA',
  name: 'Alameda County March 5, 2024 Certified Results — County Central Committees',
  publisher: 'Alameda County Registrar of Voters',
  url: ALAMEDA_ROV_URL,
  hosts: ['alamedacountyca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.alamedacountyca.gov/government/legal.htm',
    sentence: null,
    readOn: READ_DATE,
  },
  fields: [...BASE_FIELDS, 'termStart', 'termEnd'],
  notes:
    'Certified March 5, 2024 presidential primary election results for Alameda County Central Committee and Green Party County Council contests (Democratic, Republican, Green, and Peace and Freedom).',
};

export const CA_SAN_BERNARDINO_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-san-bernardino-central-committee',
  state: 'CA',
  name: 'San Bernardino County March 5, 2024 Certified Results — County Central Committees',
  publisher: 'San Bernardino County Registrar of Voters',
  url: SAN_BERNARDINO_ROV_URL,
  hosts: ['results.rov.sbcounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://main.sbcounty.gov/policy/',
    sentence: null,
    readOn: READ_DATE,
  },
  fields: [...BASE_FIELDS, 'termStart', 'termEnd'],
  notes:
    'Final certified March 5, 2024 presidential primary summary results for San Bernardino County Democratic and Republican Central Committee contests, verifying voting-channel sums match printed totals.',
};

export const CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-san-diego-republican-central-committee',
  state: 'CA',
  name: 'Elected Members — Republican Party of San Diego County Central Committee',
  publisher: 'Republican Party of San Diego County',
  url: SAN_DIEGO_GOP_URL,
  hosts: ['www.sandiegorepublicans.org', 'www.sdvote.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS],
  notes:
    'Sitting elected members of the San Diego County Republican Central Committee across Supervisorial Districts 1-5, capped at 9 elected seats per district and cross-checked against the San Diego Registrar March 2024 CandidateList.pdf so ex-officio legislators and non-filing appointees are excluded.',
};

export const CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-ventura-republican-central-committee',
  state: 'CA',
  name: 'Elected Members — Ventura County Republican Central Committee',
  publisher: 'Ventura County Republican Party',
  url: VENTURA_GOP_URL,
  hosts: ['www.venturagop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS],
  notes:
    'Sitting elected members of the Ventura County Republican Central Committee across Supervisorial Districts 1-5; stops strictly before Ex Officio Members.',
};

export const CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: 'ca-kern-democratic-central-committee',
  state: 'CA',
  name: 'Kern County March 5, 2024 Official Final Results — Democratic Central Committee',
  publisher: 'Kern County Elections Division',
  url: KERN_ROV_URL,
  hosts: ['electionsapps.kerncounty.com'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
  fields: [...BASE_FIELDS, 'termStart', 'termEnd', 'asOf'],
  notes:
    'Official final March 5, 2024 presidential primary results for Kern County Democratic Central Committee contests (Districts 3, 4, and 5). Republican contests are intentionally omitted because sitting Kern Republican members come from the county party roster page.',
};

export const CA_PARTY_PAGE_SOURCES: readonly DirectorySource[] = CA_PARTY_PAGE_CONFIGS.map(
  (cfg): DirectorySource => ({
    key: cfg.key,
    state: 'CA',
    name: cfg.name,
    publisher: cfg.publisher,
    url: cfg.url,
    hosts: [cfg.host],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: READ_DATE },
    fields: [...BASE_FIELDS],
    notes: cfg.notes,
  }),
);

export const CA_COUNTY_CENTRAL_COMMITTEE_SOURCES: readonly DirectorySource[] = [
  ...CA_PARTY_PAGE_SOURCES,
  CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE,
  CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_RIVERSIDE_CENTRAL_COMMITTEE,
  CA_ALAMEDA_CENTRAL_COMMITTEE,
  CA_SAN_BERNARDINO_CENTRAL_COMMITTEE,
  CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE,
  CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE,
  CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE,
] as const;

export const CA_COUNTY_CENTRAL_COMMITTEE_SOURCE_IDS: readonly string[] =
  CA_COUNTY_CENTRAL_COMMITTEE_SOURCES.map((s) => s.key);

export function caCountyCentralCommitteePeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-01-01' && day < '2028-09-01';
}

// --- Shared parsing helpers ---

const DIST_NUMBER_MAP: Readonly<Record<string, string>> = {
  '1': '1',
  '2': '2',
  '3': '3',
  '4': '4',
  '5': '5',
  ONE: '1',
  TWO: '2',
  THREE: '3',
  FOUR: '4',
  FIVE: '5',
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
};

const DIST_HEADING_RE =
  /^(?:supervis\w+\s+)?(?:district|area)\s*:?\s*(1|2|3|4|5|one|two|three|four|five|i{1,3}|iv|v)\b/iu;

const STOP_HEADING_RE =
  /^(?:ex\W{0,2}\s?officio|other\s*\(|associate|alternates?$|club rep|reasons include|headquarters|district [1-5] alternates|e\.?\s?officio|tehama county republican central|working closely|sub-?committees|download|reasons to|responsibilities include|board of supervisors rep)/iu;

const DROP_LINE_RE =
  /^(?:vacan\w*|open|\(?vacant\)?|\d*\s?(?:regular\s)?(?:member\s)?seats?\s?(?:open)?:?|\d+ open seats?|\W*|members?|chair,?|\(.*\)|\d+ vacancy|\(.*|alternate.*|.*[-–]\s?alternate.*|see map)$/iu;

const PERSON_LINE_RE =
  /^(?:chair:\s*|hon\.\s*|rev\.\s*|dr\.\s*|asm\.\s*|sen\.\s*)*[A-ZÀ-Ý][\w.,'’"“”\-À-ÿ]*(?:\s+["“(]?[A-ZÀ-Ýd][\w.,'’"“”)\-À-ÿ]*){1,4}(?:\s?[(\-–,].*)?$/iu;

const TITLE_PREFIX_RE =
  /^(?:Chairwoman|Chairman|Chair|Vice[- ]?Chair|Secretary|Treasurer|Caucus Chair|Mayor|Hon\.?|Honorable|Dr\.?|Rev\.?)\s*[:–—-]?\s+/iu;

const ROLE_SUFFIX_RE =
  /\s*[,–—-]\s*(?:Chair(?:man|woman|person)?|Vice[- ]?Chair|Secretary|Treasurer|Parliamentarian|Member|Caucus\s+\w+|District\s+\w+|Executive\s+\w+|At[- ]Large|Immediate Past Chair|Controller|Regional Director|AD\s*\d+|SD\s*\d+|Elected).*$/iu;

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&rsquo;|&#8217;|&#39;/giu, "'")
    .replace(/&ldquo;|&rdquo;|&#8220;|&#8221;|&quot;/giu, '"')
    .replace(/&ndash;|&#8211;/giu, '–')
    .replace(/&mdash;|&#8212;/giu, '—')
    .replace(/&ntilde;/gu, 'ñ')
    .replace(/&Ntilde;/gu, 'Ñ')
    .replace(/&aacute;/gu, 'á')
    .replace(/&eacute;/gu, 'é')
    .replace(/&iacute;/gu, 'í')
    .replace(/&oacute;/gu, 'ó')
    .replace(/&uacute;/gu, 'ú')
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/[\u200b-\u200f\ufeff\u00a0]/gu, ' ');
}

function htmlToLines(html: string): string[] {
  const withoutScripts = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, '');
  return withoutScripts
    .replace(/<[^>]+>/gu, '\n')
    .split('\n')
    .map((line) => words(decodeHtmlEntities(line)))
    .filter(Boolean);
}

/**
 * Cleans a person name from a California county party roster and rejects
 * privacy-redacted single-letter surnames (e.g. `Beth S.`).
 */
export function cleanCaPartyPerson(raw: string): HolderName | null {
  const cleaned = words(
    decodeHtmlEntities(raw)
      .replace(TITLE_PREFIX_RE, '')
      .replace(/\s*\([^)]{1,60}\)\s*$/gu, '')
      .replace(ROLE_SUFFIX_RE, '')
      .replace(/\*/gu, ''),
  );
  if (!cleaned) return null;
  const holder = cleanPartyHolder(cleaned);
  if (!holder || !holder.last) return null;
  // Never emit single-letter redacted surnames such as "Beth S.".
  const lastLetters = holder.last.replace(/[^\p{L}]/gu, '');
  if (lastLetters.length < 2) return null;
  return holder;
}

function dedupeAndBuildRows(input: {
  readonly key: string;
  readonly county: string;
  readonly party: CaPartyCode;
  readonly publisher: string;
  readonly url: string;
  readonly bodyPage?: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly asOf?: string;
  readonly readOn: string;
  readonly records: readonly { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant?: number;
}): DirectoryRead {
  const invalid = { kind: 'format', directory: input.key, url: input.url } as const;
  if (!input.records.length) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const rec of input.records) {
    const pid = partyPersonId(rec.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const rec of input.records) {
    if (duplicatePeople.has(partyPersonId(rec.holder))) continue;
    const row = makeCaCentralCommitteeRow({
      key: input.key,
      county: input.county,
      party: input.party,
      publisher: input.publisher,
      seat: rec.seat,
      holder: rec.holder,
      url: input.url,
      ...(input.bodyPage ? { bodyPage: input.bodyPage } : {}),
      ...(input.termStart ? { termStart: input.termStart } : {}),
      ...(input.termEnd ? { termEnd: input.termEnd } : {}),
      ...(input.asOf ? { asOf: input.asOf } : {}),
      readOn: input.readOn,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(input.key, input.url, candidates, input.vacant ?? 0);
}

// --- 1. Table-driven California county party page parsers ---

function extractDistrictLines(html: string): {
  readonly records: { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant: number;
} {
  const lines = htmlToLines(html);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;
  let currentDist: string | null = null;

  for (const line of lines) {
    const distMatch = DIST_HEADING_RE.exec(line);
    if (distMatch?.[1] && line.length < 60) {
      const mapped = DIST_NUMBER_MAP[distMatch[1].toUpperCase()];
      if (mapped) {
        currentDist = `Supervisorial District ${mapped}`;
        continue;
      }
    }
    if (currentDist && STOP_HEADING_RE.test(line)) break;
    if (!currentDist) continue;
    if (/^(?:vacan\w*|open|\(?vacant\)?|\d+\s+open\s+seats?|\d+\s+vacanc\w*)$/iu.test(line)) {
      vacant++;
      continue;
    }
    if (DROP_LINE_RE.test(line) || line.length >= 75 || !PERSON_LINE_RE.test(line)) continue;
    const holder = cleanCaPartyPerson(line);
    if (holder) records.push({ seat: currentDist, holder });
  }
  return { records, vacant };
}

function extractSfGopCards(html: string): {
  readonly records: { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant: number;
} {
  const $ = load(html);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let currentSeat: string | null = null;

  $('h2, h4[data-ux="ContentCardHeading"]').each((_, el) => {
    const text = words($(el).text());
    if (el.tagName.toLowerCase() === 'h2') {
      const adMatch = /^AD[- ]?(17|19)\b/iu.exec(text);
      if (adMatch?.[1]) {
        currentSeat = `Assembly District ${adMatch[1]}`;
      } else if (/Ex[- ]?Officio|Alternate/iu.test(text)) {
        currentSeat = null;
      }
      return;
    }
    if (!currentSeat) return;
    const holder = cleanCaPartyPerson(text);
    if (holder) records.push({ seat: currentSeat, holder });
  });
  return { records, vacant: 0 };
}

function extractStanislausTable(html: string): {
  readonly records: { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant: number;
} {
  const $ = load(html);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;

  $('table')
    .first()
    .find('tr')
    .slice(1)
    .each((_, tr) => {
      const cells = $(tr)
        .find('td')
        .toArray()
        .map((td) => words($(td).text()));
      const distRaw = cells[0] ?? '';
      const memberRaw = cells[1] ?? '';
      // Strictly keep numbered Supervisorial Districts 1-5; drop Ex-Officio and Associate rows.
      if (!/^[1-5]$/u.test(distRaw)) return;
      if (!memberRaw || /^vacant|open$/iu.test(memberRaw)) {
        vacant++;
        return;
      }
      const holder = cleanCaPartyPerson(memberRaw);
      if (holder) records.push({ seat: `Supervisorial District ${distRaw}`, holder });
    });

  return { records, vacant };
}

function extractElDoradoDemAccordion(html: string): {
  readonly records: { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant: number;
} {
  const $ = load(html);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;

  $('.accordion-item').each((_, item) => {
    const heading = words($(item).find('.accordion-title').first().text());
    const distMatch = /^District\s+([1-5])\b/iu.exec(heading);
    if (!distMatch?.[1]) return;
    const seat = `Supervisorial District ${distMatch[1]}`;

    $(item)
      .find('.accordion-inner li')
      .each((__, li) => {
        const clone = $(li).clone();
        // Drop Alternate sub-elements cleanly before reading text.
        clone.find('em').remove();
        const text = words(clone.text());
        const memberMatch = /^Member:\s*(.+)$/iu.exec(text);
        if (!memberMatch?.[1]) return;
        const rawName = words(memberMatch[1]);
        if (/^\(?vacant\)?|^open$/iu.test(rawName)) {
          vacant++;
          return;
        }
        const holder = cleanCaPartyPerson(rawName);
        if (holder) records.push({ seat, holder });
      });
  });

  return { records, vacant };
}

function extractLakeDemRegular(html: string): {
  readonly records: { readonly seat: string; readonly holder: HolderName }[];
  readonly vacant: number;
} {
  const $ = load(html);
  const root = $('.entry-content, main, article').first();
  const nodes = root.length ? root.find('p, li, h2, h3, h4') : $('p, li, h2, h3, h4');
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;
  let currentSeat: string | null = null;
  let stopped = false;

  nodes.each((_, el) => {
    if (stopped) return;
    const text = words($(el).text());
    if (!text) return;
    if (/^Ex[- ]?Officio\b/iu.test(text)) {
      stopped = true;
      return;
    }
    const distMatch = /^District\s+(One|Two|Three|Four|Five|[1-5])\s*:/iu.exec(text);
    if (distMatch?.[1]) {
      const mapped = DIST_NUMBER_MAP[distMatch[1].toUpperCase()];
      if (mapped) currentSeat = `Supervisorial District ${mapped}`;
      // Never parse the supervisor heading itself (names the County Supervisor, not a DCC member).
      return;
    }
    if (!currentSeat) return;
    const regularMatch = /^\d+\s+Regular\s+Member\s+seats?\s*:\s*(.+)$/iu.exec(text);
    if (!regularMatch?.[1]) return;
    for (const part of regularMatch[1].split(';')) {
      const trimmed = words(part);
      if (!trimmed) continue;
      const openMatch = /^(\d+)\s+open\s+seats?$/iu.exec(trimmed);
      if (openMatch?.[1]) {
        vacant += Number(openMatch[1]);
        continue;
      }
      if (/^vacant|open$/iu.test(trimmed)) {
        vacant++;
        continue;
      }
      const holder = cleanCaPartyPerson(trimmed);
      if (holder) records.push({ seat: currentSeat, holder });
    }
  });

  return { records, vacant };
}

export function parseCaPartyPageHtml(
  config: CaPartyPageConfig,
  html: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: config.key, url: config.url } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const $ = load(html);
  const siteBanner = words($('title').text() + ' ' + $('h1, h2').first().text());
  if (!config.siteCheck.test(siteBanner) && !config.siteCheck.test(html.slice(0, 8000))) {
    return invalid;
  }

  let extracted: {
    readonly records: { readonly seat: string; readonly holder: HolderName }[];
    readonly vacant: number;
  };
  switch (config.mode) {
    case 'sf_gop_cards':
      extracted = extractSfGopCards(html);
      break;
    case 'stanislaus_table':
      extracted = extractStanislausTable(html);
      break;
    case 'eldorado_dem_accordion':
      extracted = extractElDoradoDemAccordion(html);
      break;
    case 'lake_dem_regular':
      extracted = extractLakeDemRegular(html);
      break;
    case 'district_lines':
      extracted = extractDistrictLines(html);
      break;
  }

  return dedupeAndBuildRows({
    key: config.key,
    county: config.county,
    party: config.party,
    publisher: config.publisher,
    url: config.url,
    readOn: day,
    records: extracted.records,
    vacant: extracted.vacant,
  });
}

// --- 2. Orange County Republican & Democratic Central Committees ---

export function parseCaOrangeRepublicanHtml(html: string, day: string): DirectoryRead {
  const key = CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: ORANGE_GOP_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const $ = load(html);
  if (!/Orange County/iu.test(words($('title').text() + ' ' + $('h1, h2').text()))) return invalid;

  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let stopped = false;

  $('.elementor-widget-text-editor, h1, h2, h3, h4').each((_, el) => {
    if (stopped) return;
    const tag = el.tagName.toLowerCase();
    if (tag.startsWith('h')) {
      if (/^Ex[- ]?Officio\b|^Elected Republican Leaders\b/iu.test(words($(el).text()))) {
        stopped = true;
      }
      return;
    }
    const paragraphs = $(el).find('p').toArray();
    let currentSeat: string | null = null;
    for (const p of paragraphs) {
      const rawHtml = $(p).html() ?? '';
      const plain = words($(p).text());
      if (/^Ex[- ]?Officio\b/iu.test(plain)) {
        stopped = true;
        return;
      }
      const adMatch = /^(\d{2})(?:st|nd|rd|th)\s+Assembly\s+District$/iu.exec(plain);
      if (adMatch?.[1]) {
        currentSeat = `Assembly District ${adMatch[1]}`;
        continue;
      }
      if (!currentSeat) continue;
      const lines = rawHtml
        .replace(/<br\s*\/?>/giu, '\n')
        .replace(/<[^>]+>/gu, '')
        .split('\n');
      for (const line of lines) {
        const text = words(decodeHtmlEntities(line));
        if (!text || /^vacant|open$/iu.test(text)) continue;
        const holder = cleanCaPartyPerson(text);
        if (holder) records.push({ seat: currentSeat, holder });
      }
    }
  });

  return dedupeAndBuildRows({
    key,
    county: 'Orange',
    party: 'republican',
    publisher: CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE.publisher,
    url: ORANGE_GOP_URL,
    readOn: day,
    records,
  });
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? '';
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

export function orangeDemSheetCsvUrl(html: string): string | null {
  const m = /https:\/\/docs\.google\.com\/spreadsheets\/d\/([A-Za-z0-9_-]+)/iu.exec(html);
  if (!m?.[1]) return null;
  return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv`;
}

export function parseCaOrangeDemocraticCsv(
  csvText: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const lines = csvText.split(/\r?\n/u);
  if (!lines.length) return invalid;
  const header = parseCsvLine(lines[0] ?? '').map((c) => words(c).toLowerCase());
  if (header[0] !== 'ad' || !header[1]?.includes('first') || !header[2]?.includes('last')) {
    return invalid;
  }

  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;

  for (const rawLine of lines.slice(1)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const cols = parseCsvLine(trimmed).map((c) => words(c));
    const col0 = cols[0] ?? '';
    // Strictly stop at Ex-Officio Members or Associate Members section headings.
    if (/^Ex[- ]?Officio\b|^Associate\b|^Alternates?\b/iu.test(col0)) break;
    if (!/^\d{2}$/u.test(col0)) continue;

    const firstRaw = (cols[1] ?? '').replace(/\s*\([^)]*\)/gu, '').trim();
    const lastRaw = (cols[2] ?? '').replace(/\s*\([^)]*\)/gu, '').trim();
    if (!firstRaw && !lastRaw) continue;
    if (/^vacant|open$/iu.test(`${firstRaw} ${lastRaw}`)) {
      vacant++;
      continue;
    }
    const holder = cleanCaPartyPerson(`${firstRaw} ${lastRaw}`);
    if (holder) {
      records.push({ seat: `Assembly District ${col0}`, holder });
    }
  }

  return dedupeAndBuildRows({
    key,
    county: 'Orange',
    party: 'democratic',
    publisher: CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE.publisher,
    url: sourceUrl,
    bodyPage: ORANGE_DEM_PAGE_URL,
    readOn: day,
    records,
    vacant,
  });
}

// --- 3. Riverside County Certified March 5, 2024 Canvass PDF ---

export function parseCaRiversideCanvassLines(lines: readonly string[], day: string): DirectoryRead {
  const key = CA_RIVERSIDE_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: RIVERSIDE_CANVASS_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const candidatesOut: DirectoryRow[] = [];
  const partyCodeMap: Readonly<Record<string, CaPartyCode>> = {
    DEM: 'democratic',
    REP: 'republican',
  };

  for (let i = 0; i < lines.length; i++) {
    const m = /^Co Central Comm (\d+)(?:st|nd|rd|th) District (DEM|REP) \(Vote for (\d+)\)$/iu.exec(
      lines[i] ?? '',
    );
    if (!m?.[1] || !m[2] || !m[3]) continue;
    const seat = `Assembly District ${m[1]}`;
    const party = partyCodeMap[m[2].toUpperCase()];
    const voteFor = Number(m[3]);
    if (!party || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let pendingName: string | null = null;
    let j = i + 1;

    while (j < lines.length) {
      const line = lines[j] ?? '';
      if (/^Co Central Comm |^Total Votes|^Undervotes|^Overvotes|^Cast Votes/iu.test(line)) break;
      if (
        /^(?:DEM|REP|Total|Times Cast|Precincts Reported|Candidate Party|Page \d+|Statement of Votes|Riverside County|March 5, 2024|OFFICIAL|FINAL)(?:\s|$)/iu.test(
          line,
        ) &&
        !/^(?:DEM|REP)\s+[\d,]+\s+[\d.]+%$/iu.test(line)
      ) {
        pendingName = null;
        j++;
        continue;
      }

      const fullRow = /^(.+?)\s+(DEM|REP)\s+([\d,]+)\s+[\d.]+%$/iu.exec(line);
      if (fullRow?.[1] && fullRow[3]) {
        const holder = cleanCaPartyPerson(fullRow[1]);
        if (holder) {
          tallies.push({
            holder,
            votes: Number(fullRow[3].replaceAll(',', '')),
            rawName: fullRow[1],
          });
        }
        pendingName = null;
      } else {
        const contRow = /^(DEM|REP)\s+([\d,]+)\s+[\d.]+%$/iu.exec(line);
        if (contRow?.[2] && pendingName) {
          const holder = cleanCaPartyPerson(pendingName);
          if (holder) {
            tallies.push({
              holder,
              votes: Number(contRow[2].replaceAll(',', '')),
              rawName: pendingName,
            });
          }
          pendingName = null;
        } else if (!/\d/u.test(line) && line.length > 3 && line.length < 60) {
          pendingName = line;
        } else {
          pendingName = null;
        }
      }
      j++;
    }

    for (const winner of pickDeterministicWinners(tallies, voteFor)) {
      const row = makeCaCentralCommitteeRow({
        key,
        county: 'Riverside',
        party,
        publisher: CA_RIVERSIDE_CENTRAL_COMMITTEE.publisher,
        seat,
        holder: winner.holder,
        url: RIVERSIDE_CANVASS_URL,
        termStart: '2024',
        termEnd: '2028',
        asOf: '2024-04-09',
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidatesOut.push(row);
    }
  }

  return finalizePartyRead(key, RIVERSIDE_CANVASS_URL, candidatesOut);
}

// --- 4. Alameda County Certified March 5, 2024 Results HTML ---

const ALAMEDA_PARTY_MAP: Readonly<Record<string, CaPartyCode>> = {
  DEM: 'democratic',
  REP: 'republican',
  GRN: 'green',
  PF: 'peace_and_freedom',
  LIB: 'libertarian',
  AI: 'american_independent',
};

export function parseCaAlamedaResultsHtml(html: string, day: string): DirectoryRead {
  const key = CA_ALAMEDA_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: ALAMEDA_ROV_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const $ = load(html);
  const candidatesOut: DirectoryRow[] = [];

  $('button').each((_, btn) => {
    const heading = words($(btn).find('h3.racePanelHeading').text());
    if (!/(?:County Central Committee|Green Party County Council)/iu.test(heading)) return;

    const partyPrefix = /^(DEM|REP|GRN|PF|LIB|AI)\s*-\s*/iu.exec(heading);
    const party = partyPrefix?.[1] ? ALAMEDA_PARTY_MAP[partyPrefix[1].toUpperCase()] : undefined;
    if (!party) return;

    let seat = 'Countywide';
    const adMatch = /(\d{1,2})(?:st|nd|rd|th)\s+Assembly\s+District/iu.exec(heading);
    const sdMatch = /(\d)(?:st|nd|rd|th)\s+Supervisorial\s+District/iu.exec(heading);
    if (adMatch?.[1]) seat = `Assembly District ${adMatch[1]}`;
    else if (sdMatch?.[1]) seat = `Supervisorial District ${sdMatch[1]}`;

    const panel = $(btn).next('.panelDtl');
    const vfText = words(panel.find('.votefor').text());
    const nMatch = /\((\d+)\)/u.exec(vfText);
    const voteFor = nMatch?.[1] ? Number(nMatch[1]) : 0;
    if (voteFor <= 0) return;

    const tallies: CandidateTally[] = [];
    panel.find('tbody tr').each((__, tr) => {
      const rawName = words($(tr).find('th').text());
      const voteText = words($(tr).find('td').first().text()).replace(/[^\d]/gu, '');
      if (!rawName || !voteText || /write-?in|total/iu.test(rawName)) return;
      const holder = cleanCaPartyPerson(rawName);
      if (holder) tallies.push({ holder, votes: Number(voteText), rawName });
    });

    for (const winner of pickDeterministicWinners(tallies, voteFor)) {
      const row = makeCaCentralCommitteeRow({
        key,
        county: 'Alameda',
        party,
        publisher: CA_ALAMEDA_CENTRAL_COMMITTEE.publisher,
        seat,
        holder: winner.holder,
        url: ALAMEDA_ROV_URL,
        termStart: '2024',
        termEnd: '2028',
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidatesOut.push(row);
    }
  });

  return finalizePartyRead(key, ALAMEDA_ROV_URL, candidatesOut);
}

// --- 5. San Bernardino County Certified March 5, 2024 Dominion HTML ---

const SB_PARTY_MAP: Readonly<Record<string, CaPartyCode>> = {
  DEMOCRATIC: 'democratic',
  REPUBLICAN: 'republican',
  GREEN: 'green',
  LIBERTARIAN: 'libertarian',
  'PEACE AND FREEDOM': 'peace_and_freedom',
};

const SB_PARTY_CODES = new Set(['DEM', 'REP', 'GRN', 'LIB', 'PF']);

export function parseCaSanBernardinoResultsHtml(html: string, day: string): DirectoryRead {
  const key = CA_SAN_BERNARDINO_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: SAN_BERNARDINO_ROV_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const lines = htmlToLines(html);
  const candidatesOut: DirectoryRow[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const m =
      /(Democratic|Republican|Green|Libertarian|Peace and Freedom)\b.*Central Committee.*?(?:District\s+(\w+))?\s*\(Vote for\s+(\d+)\)/iu.exec(
        line,
      );
    if (!m?.[1] || !m[3]) continue;
    const party = SB_PARTY_MAP[m[1].toUpperCase()];
    const voteFor = Number(m[3]);
    if (!party || voteFor <= 0) continue;

    const distNum = m[2] ? m[2].replace(/(?:st|nd|rd|th)$/iu, '') : null;
    const seat = distNum
      ? party === 'democratic'
        ? `Assembly District ${distNum}`
        : `Supervisorial District ${distNum}`
      : 'Countywide';

    const tallies: CandidateTally[] = [];
    let j = i + 1;
    while (j < lines.length && !/\(Vote for\s+\d+\)/iu.test(lines[j] ?? '')) {
      const token = lines[j] ?? '';
      const prev = lines[j - 1] ?? '';
      if (SB_PARTY_CODES.has(token) && prev && !/^[\d,.%]+$/u.test(prev)) {
        const nums: number[] = [];
        let q = j + 1;
        while (q < lines.length && /^[\d,]+$/u.test(lines[q] ?? '')) {
          nums.push(Number((lines[q] ?? '').replaceAll(',', '')));
          q++;
        }
        const total = nums[nums.length - 1];
        const partsSum = nums.slice(0, -1).reduce((a, b) => a + b, 0);
        // Verify voting channels sum to the printed total (or single total column).
        if (total !== undefined && (nums.length === 1 || total === partsSum)) {
          const holder = cleanCaPartyPerson(prev);
          if (holder) tallies.push({ holder, votes: total, rawName: prev });
        }
      }
      j++;
    }

    for (const winner of pickDeterministicWinners(tallies, voteFor)) {
      const row = makeCaCentralCommitteeRow({
        key,
        county: 'San Bernardino',
        party,
        publisher: CA_SAN_BERNARDINO_CENTRAL_COMMITTEE.publisher,
        seat,
        holder: winner.holder,
        url: SAN_BERNARDINO_ROV_URL,
        termStart: '2024',
        termEnd: '2028',
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidatesOut.push(row);
    }
  }

  return finalizePartyRead(key, SAN_BERNARDINO_ROV_URL, candidatesOut);
}

// --- 6. San Diego County Republican Central Committee (Leadership + CandidateList PDF) ---

const SD_EX_OFFICIO_TITLE_RE =
  /^(?:Asm\.|Sen\.|Rep\.|Sup\.|Senator|Congressman|Congresswoman|Assemblymember)\s+/iu;

export function parseSanDiegoRepCandidateSurnames(
  lines: readonly string[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const byDist = new Map<string, Set<string>>();
  let currentDist: string | null = null;

  for (const line of lines) {
    const repHeader = /^REP CENTRAL COMM - ([1-5])(?:ST|ND|RD|TH) SUPERVISORIAL DISTRICT$/u.exec(
      line,
    );
    if (repHeader?.[1]) {
      currentDist = repHeader[1];
      if (!byDist.has(currentDist)) byDist.set(currentDist, new Set());
      continue;
    }
    // Only stop on ALL-CAPS contest headers (never on mixed-case candidate occupation lines).
    if (
      /^[A-Z0-9&.,\-\s]{8,}$/u.test(line) &&
      /CENTRAL COMM|ASSEMBLY|SENATE|CONGRESSIONAL|SUPERVISOR|JUDGE|COUNCIL|MAYOR|DISTRICT/u.test(
        line,
      ) &&
      !/^REP CENTRAL COMM/u.test(line)
    ) {
      currentDist = null;
      continue;
    }
    if (!currentDist) continue;
    const candMatch = /^([A-Z][A-Z'\- ]+),\s+([A-Z][A-Z.'"\- ]+?)\s+-\s+REP\b/u.exec(line);
    if (candMatch?.[1]) {
      const surnameKey = candMatch[1].replace(/[^A-Z]/gu, '');
      if (surnameKey.length >= 2) byDist.get(currentDist)?.add(surnameKey);
    }
  }

  return byDist;
}

export function parseCaSanDiegoRepublicanHtml(
  html: string,
  candidateSurnamesByDistrict: ReadonlyMap<string, ReadonlySet<string>>,
  day: string,
): DirectoryRead {
  const key = CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: SAN_DIEGO_GOP_URL } as const;
  if (!caCountyCentralCommitteePeriod(day) || candidateSurnamesByDistrict.size === 0)
    return invalid;

  const lines = htmlToLines(html);
  const byDist = new Map<string, string[]>();
  let currentDist: string | null = null;

  for (const line of lines) {
    const dm = /^Supervisorial District ([1-5])$/iu.exec(line);
    if (dm?.[1]) {
      currentDist = dm[1];
      byDist.set(currentDist, []);
      continue;
    }
    if (!currentDist) continue;
    if (/^Contribute|^Join the Movement|^\$/iu.test(line)) break;
    if (SD_EX_OFFICIO_TITLE_RE.test(line)) continue;
    const list = byDist.get(currentDist);
    // Each Supervisorial District elects at most 9 Republican Central Committee members;
    // District 5 has no trailing section heading before ex-officio officials.
    if (list && list.length < 9) {
      list.push(line);
    }
  }

  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  for (const [dist, names] of byDist) {
    const filedSurnames = candidateSurnamesByDistrict.get(dist);
    if (!filedSurnames) continue;
    for (const raw of names) {
      const holder = cleanCaPartyPerson(raw);
      if (!holder || !holder.last) continue;
      const surnameKey = holder.last.toUpperCase().replace(/[^A-Z]/gu, '');
      if (!surnameKey || !filedSurnames.has(surnameKey)) continue;
      records.push({ seat: `Supervisorial District ${dist}`, holder });
    }
  }

  return dedupeAndBuildRows({
    key,
    county: 'San Diego',
    party: 'republican',
    publisher: CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE.publisher,
    url: SAN_DIEGO_GOP_URL,
    readOn: day,
    records,
  });
}

// --- 7. Ventura County Republican Central Committee ---

export function parseCaVenturaRepublicanHtml(html: string, day: string): DirectoryRead {
  const key = CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: VENTURA_GOP_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const text = decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/giu, '')
      .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6])>/giu, '\n')
      .replace(/<[^>]+>/gu, ' '),
  );

  const startIdx = text.search(/\b1st\s+District\b/iu);
  if (startIdx < 0) return invalid;
  const tail = text.slice(startIdx);
  const relStop = tail.search(/Ex[- ]?Officio\s+Members/iu);
  const slice = words((relStop >= 0 ? tail.slice(0, relStop) : tail).replace(/\s+/gu, ' '));

  const parts = slice.split(/(?=\b[1-5](?:st|nd|rd|th)\s+District\b)/iu);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];

  for (const part of parts) {
    const m = /^([1-5])(?:st|nd|rd|th)\s+District[^:]*:\s*(.+)$/iu.exec(part.trim());
    if (!m?.[1] || !m[2]) continue;
    const seat = `Supervisorial District ${m[1]}`;
    for (const raw of m[2].split(',')) {
      const cleaned = words(raw.replace(/\*/gu, ''));
      if (!cleaned) continue;
      const holder = cleanCaPartyPerson(cleaned);
      if (holder) records.push({ seat, holder });
    }
  }

  return dedupeAndBuildRows({
    key,
    county: 'Ventura',
    party: 'republican',
    publisher: CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE.publisher,
    url: VENTURA_GOP_URL,
    readOn: day,
    records,
  });
}

// --- 8. Kern County Democratic Central Committee (March 5, 2024 Official Final Results) ---

export function parseCaKernDemocraticResultsHtml(html: string, day: string): DirectoryRead {
  const key = CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE.key;
  const invalid = { kind: 'format', directory: key, url: KERN_ROV_URL } as const;
  if (!caCountyCentralCommitteePeriod(day)) return invalid;

  const $ = load(html);
  const bodyText = words($('body').text());
  if (!/Official Final Results/iu.test(bodyText)) return invalid;

  const trs = $('table tr').toArray();
  const candidatesOut: DirectoryRow[] = [];

  for (let i = 0; i < trs.length; i++) {
    const headerText = words($(trs[i]).find('strong').text());
    // Intentionally read ONLY Democratic Central Committee contests so Kern Republicans
    // come exclusively from the current Kern GOP party roster without conflict.
    const m = /^Democratic Central Comm (\d)(?:st|nd|rd|th) District - Vote For (\d+)$/iu.exec(
      headerText,
    );
    if (!m?.[1] || !m[2]) continue;
    const seat = `Supervisorial District ${m[1]}`;
    const voteFor = Number(m[2]);
    if (voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let j = i + 2;
    while (j < trs.length) {
      const candCell = $(trs[j]).find('td.candidate');
      if (!candCell.length) break;
      const rawName = words(candCell.text());
      const voteRaw = words($(trs[j]).find('td').eq(1).text()).replace(/[^\d]/gu, '');
      if (rawName && voteRaw && !/write-?in|total/iu.test(rawName)) {
        const holder = cleanCaPartyPerson(rawName);
        if (holder) tallies.push({ holder, votes: Number(voteRaw), rawName });
      }
      j++;
    }

    for (const winner of pickDeterministicWinners(tallies, voteFor)) {
      const row = makeCaCentralCommitteeRow({
        key,
        county: 'Kern',
        party: 'democratic',
        publisher: CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE.publisher,
        seat,
        holder: winner.holder,
        url: KERN_ROV_URL,
        termStart: '2024',
        termEnd: '2028',
        asOf: '2024-04-01',
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidatesOut.push(row);
    }
  }

  return finalizePartyRead(key, KERN_ROV_URL, candidatesOut);
}

// --- Live Readers ---

export async function readCaPartyPage(
  ctx: RunContext,
  config: CaPartyPageConfig,
): Promise<DirectoryRead> {
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: config.key, url: config.url };
  }
  const fetched = await streamDocumentBytes(ctx, config.key, 'CA', config.url, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaPartyPageHtml(config, html, ctx.today);
}

export async function readCaOrangeRepublicanCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = CA_ORANGE_REPUBLICAN_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ORANGE_GOP_URL };
  }
  const fetched = await streamDocumentBytes(ctx, key, 'CA', ORANGE_GOP_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaOrangeRepublicanHtml(html, ctx.today);
}

export async function readCaOrangeDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = CA_ORANGE_DEMOCRATIC_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ORANGE_DEM_PAGE_URL };
  }
  const pageFetched = await streamDocumentBytes(
    ctx,
    key,
    'CA',
    ORANGE_DEM_PAGE_URL,
    MAX_HTML_BYTES,
  );
  let csvUrl = ORANGE_DEM_DEFAULT_CSV_URL;
  if (pageFetched.ok) {
    const html = new TextDecoder('utf-8', { fatal: false }).decode(pageFetched.bytes);
    csvUrl = orangeDemSheetCsvUrl(html) ?? ORANGE_DEM_DEFAULT_CSV_URL;
  }
  const csvFetched = await streamDocumentBytes(ctx, key, 'CA', csvUrl, MAX_HTML_BYTES);
  if (!csvFetched.ok) return csvFetched.read;
  const csvText = new TextDecoder('utf-8', { fatal: false }).decode(csvFetched.bytes);
  return parseCaOrangeDemocraticCsv(csvText, csvUrl, ctx.today);
}

export async function readCaRiversideCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = CA_RIVERSIDE_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: RIVERSIDE_CANVASS_URL };
  }
  const fetched = await fetchPdfPages(
    ctx,
    key,
    'CA',
    RIVERSIDE_CANVASS_URL,
    MAX_RIVERSIDE_PDF_BYTES,
  );
  if (!fetched.ok) return fetched.read;
  return parseCaRiversideCanvassLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readCaAlamedaCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = CA_ALAMEDA_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: ALAMEDA_ROV_URL };
  }
  const fetched = await streamDocumentBytes(ctx, key, 'CA', ALAMEDA_ROV_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaAlamedaResultsHtml(html, ctx.today);
}

export async function readCaSanBernardinoCentralCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = CA_SAN_BERNARDINO_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SAN_BERNARDINO_ROV_URL };
  }
  const fetched = await streamDocumentBytes(ctx, key, 'CA', SAN_BERNARDINO_ROV_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaSanBernardinoResultsHtml(html, ctx.today);
}

export async function readCaSanDiegoRepublicanCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = CA_SAN_DIEGO_REPUBLICAN_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SAN_DIEGO_GOP_URL };
  }
  const [pageFetched, pdfFetched] = await Promise.all([
    streamDocumentBytes(ctx, key, 'CA', SAN_DIEGO_GOP_URL, MAX_HTML_BYTES),
    fetchPdfPages(ctx, key, 'CA', SAN_DIEGO_CANDIDATES_PDF_URL, MAX_SD_PDF_BYTES),
  ]);
  if (!pageFetched.ok) return pageFetched.read;
  if (!pdfFetched.ok) return pdfFetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(pageFetched.bytes);
  const candidateSurnames = parseSanDiegoRepCandidateSurnames(pdfPagesToLines(pdfFetched.pages));
  return parseCaSanDiegoRepublicanHtml(html, candidateSurnames, ctx.today);
}

export async function readCaVenturaRepublicanCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = CA_VENTURA_REPUBLICAN_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: VENTURA_GOP_URL };
  }
  const fetched = await streamDocumentBytes(ctx, key, 'CA', VENTURA_GOP_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaVenturaRepublicanHtml(html, ctx.today);
}

export async function readCaKernDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = CA_KERN_DEMOCRATIC_CENTRAL_COMMITTEE.key;
  if (!caCountyCentralCommitteePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: KERN_ROV_URL };
  }
  const fetched = await streamDocumentBytes(ctx, key, 'CA', KERN_ROV_URL, MAX_HTML_BYTES);
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaKernDemocraticResultsHtml(html, ctx.today);
}
