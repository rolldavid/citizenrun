// Utah Public Notice Website (PMN) Meeting Minutes roll-call reader
// (`https://www.utah.gov/pmn/list/entities.html?id=3` for municipalities, `id=5` for special
// districts).
//
// Reads the newest document marked `(Meeting Minutes)` on each open Utah town's or elected
// special district's PMN public body page, extracts elected council/mayor/trustee members from
// the top roll-call block with the meeting date (`asOf`), strictly excludes staff, clerks,
// attorneys, and guests/public attendees, holds surname-only (e.g. Lewiston) and first-name-only
// (e.g. Elmo) roll calls, and strips all contact info at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { stripNoticePii } from '../statutory-notices.ts';
import { pdfItems } from './va.ts';

type UtPmnPdfItem =
  | { readonly x: number; readonly y: number; readonly text: string }
  | { readonly x: number; readonly y: number; readonly str: string };
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  parseMonthDayYear,
  parseSlashDate,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
} from './types.ts';

export const SOURCE_IDS = ['ut-pmn-minutes'] as const;

export const UT_PMN_ORIGIN = 'https://www.utah.gov';
export const UT_PMN_MUNICIPAL_ENTITIES_URL = 'https://www.utah.gov/pmn/list/entities.html?id=3';
export const UT_PMN_DISTRICT_ENTITIES_URL = 'https://www.utah.gov/pmn/list/entities.html?id=5';

export function utPmnPublicBodiesUrl(entityId: number): string {
  return `${UT_PMN_ORIGIN}/pmn/list/publicBodies.html?id=${String(entityId)}`;
}

export function utPmnPublicBodyPageUrl(bodyId: number): string {
  return `${UT_PMN_ORIGIN}/pmn/sitemap/publicbody/${String(bodyId)}.html`;
}

export const UT_PMN_MINUTES: DirectorySource = {
  key: 'ut-pmn-minutes',
  state: 'UT',
  name: 'Utah Public Notice Website Meeting Minutes Roll-Call Reader',
  publisher: 'Utah Division of Archives and Records Service',
  url: UT_PMN_MUNICIPAL_ENTITIES_URL,
  hosts: ['www.utah.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.utah.gov/disclaimer.html',
    sentence:
      'State of Utah disclaimer permits viewing, copying, and distributing public web page information for personal or informational use without modification and places no restriction on automated access.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads the newest Meeting Minutes document on Utah Public Notice Website body pages for open towns and elected special districts, extracting elected roll-call members with the meeting date while excluding staff, guests, partial-name roll calls, and clerk contact data.',
};

const MAX_PAGE_BYTES = 2_000_000;
const MAX_MINUTES_BYTES = 8_000_000;

export type UtPmnTargetBody = {
  readonly unitKey: string;
  readonly name: string;
  readonly kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'special_district'>;
  readonly county: string | null;
  readonly expectedCouncilSeats: number | null;
  readonly hasMayor: boolean;
  /** True only for municipalities or special districts verified elected in the state registry. */
  readonly elected: boolean;
};

/**
 * The 39 open Utah municipalities whose newest Utah PMN council Meeting Minutes name sitting
 * council members and mayors in the roll call.
 */
export const UT_PMN_OPEN_TOWN_TARGETS: readonly UtPmnTargetBody[] = Object.freeze([
  {
    unitKey: 'census:191712',
    name: 'Altamont',
    kind: 'town',
    county: 'Duchesne',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114299',
    name: 'Antimony',
    kind: 'town',
    county: 'Garfield',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176445',
    name: 'Bear River City',
    kind: 'city',
    county: 'Box Elder',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114283',
    name: 'Beaver',
    kind: 'city',
    county: 'Beaver',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176526',
    name: 'Bicknell',
    kind: 'town',
    county: 'Wayne',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114300',
    name: 'Boulder',
    kind: 'town',
    county: 'Garfield',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:135821',
    name: 'Brian Head',
    kind: 'town',
    county: 'Iron',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114297',
    name: 'Castle Dale',
    kind: 'city',
    county: 'Emery',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176476',
    name: 'Clawson',
    kind: 'town',
    county: 'Emery',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:202702',
    name: 'Corinne',
    kind: 'city',
    county: 'Box Elder',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114287',
    name: 'Cornish',
    kind: 'town',
    county: 'Cache',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114324',
    name: 'Elk Ridge',
    kind: 'city',
    county: 'Utah',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:135818',
    name: 'Emery',
    kind: 'town',
    county: 'Emery',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:251252',
    name: 'Erda',
    kind: 'city',
    county: 'Tooele',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:205543',
    name: 'Farr West',
    kind: 'city',
    county: 'Weber',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176502',
    name: 'Glenwood',
    kind: 'town',
    county: 'Sevier',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:140577',
    name: 'Hanksville',
    kind: 'town',
    county: 'Wayne',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:194154',
    name: 'Hatch',
    kind: 'town',
    county: 'Garfield',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176507',
    name: 'Henefer',
    kind: 'town',
    county: 'Summit',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:205535',
    name: 'Huntington',
    kind: 'city',
    county: 'Emery',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:209663',
    name: 'Leeds',
    kind: 'town',
    county: 'Washington',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:194156',
    name: 'Lynndyl',
    kind: 'town',
    county: 'Millard',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:209655',
    name: 'Midvale',
    kind: 'city',
    county: 'Salt Lake',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:245766',
    name: 'Millcreek',
    kind: 'city',
    county: 'Salt Lake',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176458',
    name: 'Millville',
    kind: 'city',
    county: 'Cache',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:209653',
    name: 'Morgan',
    kind: 'city',
    county: 'Morgan',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176471',
    name: 'Myton',
    kind: 'city',
    county: 'Duchesne',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176459',
    name: 'Newton',
    kind: 'town',
    county: 'Cache',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:209646',
    name: 'Paradise',
    kind: 'town',
    county: 'Cache',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:135839',
    name: 'Park City',
    kind: 'city',
    county: 'Summit',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:135811',
    name: 'Plymouth',
    kind: 'town',
    county: 'Box Elder',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176504',
    name: 'Richfield',
    kind: 'city',
    county: 'Sevier',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176461',
    name: 'River Heights',
    kind: 'city',
    county: 'Cache',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:135825',
    name: 'Scipio',
    kind: 'town',
    county: 'Millard',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114328',
    name: 'Toquerville',
    kind: 'city',
    county: 'Washington',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:205538',
    name: 'Vernon',
    kind: 'town',
    county: 'Tooele',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:114315',
    name: 'Wales',
    kind: 'town',
    county: 'Sanpete',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176522',
    name: 'Wallsburg',
    kind: 'town',
    county: 'Wasatch',
    expectedCouncilSeats: 4,
    hasMayor: true,
    elected: true,
  },
  {
    unitKey: 'census:176510',
    name: 'Wendover',
    kind: 'city',
    county: 'Tooele',
    expectedCouncilSeats: 5,
    hasMayor: true,
    elected: true,
  },
]);

/** Elected Utah special districts verified by cancelled-election notices or elected-board minutes. */
export const UT_PMN_ELECTED_DISTRICT_TARGETS: readonly UtPmnTargetBody[] = Object.freeze([
  {
    unitKey: 'census:114364',
    name: 'Sandy Suburban Improvement District',
    kind: 'special_district',
    county: 'Salt Lake',
    expectedCouncilSeats: 3,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:192979',
    name: 'South Weber Water Improvement District',
    kind: 'special_district',
    county: 'Davis',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:158504',
    name: 'Spanish Valley Water and Sewer Improvement District',
    kind: 'special_district',
    county: 'Grand',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:187819',
    name: 'Johnson Water Improvement District',
    kind: 'special_district',
    county: 'Uintah',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:202717',
    name: 'Hooper Water Improvement District',
    kind: 'special_district',
    county: 'Weber',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:158588',
    name: 'Ouray Park Water Improvement District',
    kind: 'special_district',
    county: 'Uintah',
    expectedCouncilSeats: 3,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:158575',
    name: 'Snyderville Basin Water Reclamation District',
    kind: 'special_district',
    county: 'Summit',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:158611',
    name: 'Midway Sanitation District',
    kind: 'special_district',
    county: 'Wasatch',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:135866',
    name: 'Central Davis Sewer District',
    kind: 'special_district',
    county: 'Davis',
    expectedCouncilSeats: 5,
    hasMayor: false,
    elected: true,
  },
  {
    unitKey: 'census:135921',
    name: 'Weber Fire District',
    kind: 'special_district',
    county: 'Weber',
    expectedCouncilSeats: 7,
    hasMayor: false,
    elected: true,
  },
]);

export type UtPmnEntityEntry = {
  readonly id: number;
  readonly name: string;
};

/**
 * Parses a Utah PMN entity list page (`/pmn/list/entities.html?id=3` or `id=5`) or public body
 * list page (`/pmn/list/publicBodies.html?id=<entity>`) into `{ id, name }` entries.
 */
export function parseUtahPmnEntityList(html: string): readonly UtPmnEntityEntry[] {
  const $ = load(html);
  const out: UtPmnEntityEntry[] = [];
  const seen = new Set<number>();
  $('a[id]').each((_, el) => {
    const rawId = ($(el).attr('id') ?? '').trim();
    if (!/^\d+$/u.test(rawId)) return;
    const id = Number(rawId);
    if (seen.has(id)) return;
    const name = words($(el).text());
    if (name === '') return;
    seen.add(id);
    out.push({ id, name });
  });
  return out;
}

export type UtPmnMinutesLink = {
  readonly url: string;
  readonly label: string;
};

const PMN_MINUTES_LINK_RE =
  /<a\b[^>]*href="([^"]*\/pmn\/files\/[^"]+)"[^>]*>((?:(?!<\/a>).)*)<\/a>\s*(?:<[^>]+>\s*)*\(Meeting Minutes\)/gis;

/**
 * Extracts file URLs explicitly labeled `(Meeting Minutes)` from a Utah PMN public body page
 * (`/pmn/sitemap/publicbody/<bodyId>.html`), newest first. Never crosses `</a>` boundaries so
 * agendas and hearing notices are never misclassified as minutes.
 */
export function parseUtahPmnMinutesLinks(
  html: string,
  baseUrl: string = UT_PMN_ORIGIN,
): readonly UtPmnMinutesLink[] {
  const out: UtPmnMinutesLink[] = [];
  const seen = new Set<string>();
  PMN_MINUTES_LINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = PMN_MINUTES_LINK_RE.exec(html)) !== null) {
    const rawHref = match[1]?.trim();
    const rawLabel = match[2] ?? '';
    if (!rawHref) continue;
    let url: string;
    try {
      url = new URL(rawHref, baseUrl).toString();
    } catch {
      continue;
    }
    if (seen.has(url)) continue;
    seen.add(url);
    const label = words(load(`<span>${rawLabel}</span>`).text());
    out.push({ url, label });
  }
  return out;
}

const MINUTES_DATE_ISO_RE = /\b(20\d{2}-\d{2}-\d{2})\b/u;
const MINUTES_DATE_NAMED_RE =
  /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},?\s+20\d{2})\b/iu;
const MINUTES_DATE_SLASH_RE = /\b(\d{1,2}\/\d{1,2}\/20\d{2})\b/u;

/** Extracts the meeting date (`YYYY-MM-DD`) from the top header of meeting minutes text. */
export function extractMinutesMeetingDate(text: string): string | null {
  const head = text.slice(0, 1200);
  const iso = MINUTES_DATE_ISO_RE.exec(head)?.[1];
  if (iso && isIsoDate(iso)) return iso;
  const named = MINUTES_DATE_NAMED_RE.exec(head)?.[1];
  if (named) {
    const normalized = named.includes(',') ? named : named.replace(/\s+(20\d{2})$/u, ', $1');
    const parsed = parseMonthDayYear(normalized);
    if (parsed !== null) return parsed;
  }
  const slash = MINUTES_DATE_SLASH_RE.exec(head)?.[1];
  if (slash) {
    const parsed = parseSlashDate(slash);
    if (parsed !== null) return parsed;
  }
  return null;
}

const ROLL_CALL_START_RE =
  /\b(?:roll\s+call\b|attendance\b|members?\s+present\b|present\s*:|council\s*(?:members?)?\s+present\b|board\s+(?:members?|of\s+trustees)\s+present\b|trustees\s+present\b|governing\s+body\s+present\b)/iu;

const ROLL_CALL_STOP_RE =
  /^(?:staff(?:\s+(?:members?|present))?|others?\s+present|also\s+present|public\s+(?:present|in\s+attendance|attendees?)|guests?(?:\s+present)?|visitors?(?:\s+present)?|citizens?\s+present|audience|excused\s+staff|call\s+to\s+order|pledge\s+of\s+allegiance|invocation|opening\s+ceremony|approval\s+of\s+(?:the\s+)?(?:agenda|minutes)|public\s+comment|agenda\s+items?|item\s*#?\s*1\b|1\.\s+(?:call\s+to\s+order|welcome|opening|pledge))/iu;

const STAFF_OR_GUEST_LINE_RE =
  /\b(?:(?:city|town|village|district|board|deputy|assistant)\s+(?:clerk|recorder|treasurer|attorney|manager|administrator|engineer|planner|secretary)|clerk\s*\/\s*recorder|recorder\s*\/\s*clerk|treasurer\s*\/\s*clerk|town\s+clerk|city\s+recorder|city\s+attorney|general\s+manager|executive\s+director|office\s+manager|operations\s+manager|public\s+works|fire\s+chief|police\s+chief|zoning\s+administrator|building\s+inspector|recording\s+secretary|minutes\s+taken\s+by|staff\s+present|others?\s+present|also\s+present|guests?\s*:|visitors?\s*:|public\s*:|residents?\s*:)\b/iu;

const ELECTED_LABEL_PREFIX_RE =
  /^(?:[-*•]\s*)?(?<label>Mayor\s+Pro\s+Tem|Mayor|Vice\s+Mayor|Council\s*members?|Town\s+Council(?:\s*members?)?|City\s+Council(?:\s*members?)?|Board\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Board\s+President|President|Vice\s+President|Board\s+of\s+Trustees|Trustees?|Board\s+Members?|Directors?)\s*(?:present|attending)?\s*[:–—-]\s*(?<rest>.+)$/iu;

const INLINE_TITLE_PERSON_RE =
  /^(?:[-*•]\s*)?(?<title>Mayor\s+Pro\s+Tem|Mayor|Vice\s+Mayor|Council\s*member|Councilman|Councilwoman|Councilperson|Trustee|Board\s+Member|Board\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Director)\s+(?<person>.+)$/iu;

const SINGLE_TOKEN_NAME_RE = /^[\p{Lu}][\p{L}'’-]{1,30}$/u;

const NON_NAME_FILLER_RE =
  /^(?:none|all|absent|excused|vacant|present|attending|via\s+zoom|zoom|online|remote|phone|by\s+phone|by\s+zoom|electronic|in\s+person|arrived\s+at.*|left\s+at.*)$/iu;

const ROLE_SUFFIX_RE =
  /\s*[,(-]\s*(?:Mayor\s+Pro\s+Tem|Mayor|Vice\s+Mayor|Council\s*member|Council|Trustee|Board\s+Member|Chair(?:man|woman|person)?|Vice\s+Chair|President|Vice\s+President|Secretary|Treasurer|Present|Absent|Excused|Via\s+Zoom|Zoom|Online|Remote|Phone|Arrived\s+[^)]*)\)?\s*$/iu;

export type UtPmnMinutesHoldReason =
  | 'no_roll_call'
  | 'missing_meeting_date'
  | 'surname_only_roll_call'
  | 'first_name_only_roll_call'
  | 'exceeds_board_size'
  | 'appointed_district_excluded';

export type ParsedUtPmnMinutesResult =
  | {
      readonly status: 'ok';
      readonly meetingDate: string;
      readonly rows: readonly DirectoryRow[];
      readonly droppedContact: number;
    }
  | {
      readonly status: 'held';
      readonly reason: UtPmnMinutesHoldReason;
      readonly meetingDate: string | null;
      readonly rows: readonly [];
    };

function classifyOfficeAndRole(
  rawTitle: string,
  unitKind: UtPmnTargetBody['kind'],
): { readonly officeTitle: string; readonly bodyName: string; readonly role: string | null } {
  const low = words(rawTitle).toLowerCase();
  if (low === 'mayor') {
    return {
      officeTitle: 'Mayor',
      bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
      role: null,
    };
  }
  if (unitKind === 'special_district') {
    const role = /\bvice\s+(?:chair|president)\b/u.test(low)
      ? 'Vice Chair'
      : /\b(?:chair|president)\b/u.test(low)
        ? 'Chair'
        : null;
    return { officeTitle: 'Board of Trustees', bodyName: 'Board of Trustees', role };
  }
  const bodyName = unitKind === 'town' ? 'Town Council' : 'City Council';
  const role = /\bmayor\s+pro\s+tem\b/u.test(low)
    ? 'Mayor Pro Tem'
    : /\bvice\s+mayor\b/u.test(low)
      ? 'Vice Mayor'
      : null;
  return { officeTitle: 'Council Member', bodyName, role };
}

function stripAttendanceAnnotations(raw: string): string {
  let text = raw
    .replace(
      /\((?:present|absent|excused|via\s+zoom|zoom|online|remote|phone|electronic|in\s+person|chair|vice\s+chair|mayor\s+pro\s+tem|arrived[^)]*)\)/giu,
      '',
    )
    .replace(
      /\b(?:arrived\s+at\s+\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)?|via\s+zoom|by\s+zoom|by\s+phone|electronically|remotely)\b/giu,
      '',
    )
    .replace(/^(?:and|&)\s+/iu, '')
    .replace(/[,;.\s-]+$/u, '')
    .trim();
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(ROLE_SUFFIX_RE, '').trim();
    if (next === text) break;
    text = next;
  }
  return words(text);
}

function isHonorificSurnameOnly(token: string): boolean {
  return /^(?:Mayor|Council\s*member|Councilman|Councilwoman|Trustee|Director|Mr\.?|Mrs\.?|Ms\.?|Dr\.?)\s+[\p{Lu}][\p{L}'’-]{1,30}$/u.test(
    words(token),
  );
}

/**
 * Parses the roll-call block at the top of a Utah PMN Meeting Minutes document into verified
 * `DirectoryRow` records carrying the meeting date (`asOf`).
 *
 * Enforces:
 * - Rejects appointed special districts (`target.elected === false`).
 * - Extracts only the roll-call / attendance block and stops before staff, clerk, attorney, or
 *   public/guest lines.
 * - Holds surname-only (e.g. Lewiston) or first-name-only (e.g. Elmo) roll calls.
 * - Holds if the extracted elected count exceeds the board's expected seat count.
 * - Strips all personal contact data and validates every output row through `cleanRows`.
 */
export function parseUtahPmnMinutesRollCall(
  rawText: string,
  opts: {
    readonly target: UtPmnTargetBody;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParsedUtPmnMinutesResult {
  if (!opts.target.elected) {
    return { status: 'held', reason: 'appointed_district_excluded', meetingDate: null, rows: [] };
  }

  const scrubbed = stripNoticePii(rawText).cleaned;
  const meetingDate = extractMinutesMeetingDate(scrubbed);
  if (meetingDate === null) {
    return { status: 'held', reason: 'missing_meeting_date', meetingDate: null, rows: [] };
  }

  const lines = scrubbed
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  // Locate the roll-call / attendance block near the top of the minutes.
  let startIdx = -1;
  for (let i = 0; i < Math.min(lines.length, 45); i += 1) {
    if (ROLL_CALL_START_RE.test(lines[i] ?? '')) {
      startIdx = i;
      break;
    }
  }
  if (startIdx === -1) {
    return { status: 'held', reason: 'no_roll_call', meetingDate, rows: [] };
  }

  const blockLines: string[] = [];
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 35); i += 1) {
    const line = lines[i] ?? '';
    if (i > startIdx && ROLL_CALL_STOP_RE.test(line)) break;
    blockLines.push(line);
  }

  type ExtractedMember = {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly role: string | null;
    readonly name: string;
    readonly quote: string;
  };

  const extracted: ExtractedMember[] = [];
  const seenNames = new Set<string>();
  let surnameOnlyTokens = 0;
  let firstNameOnlyTokens = 0;
  let activeContextLabel: string | null = null;

  const inspectItem = (
    rawItem: string,
    defaultLabel: string,
    quoteLine: string,
    fromHonorificPrefix: boolean,
  ): void => {
    const trimmed = words(rawItem);
    if (trimmed === '' || NON_NAME_FILLER_RE.test(trimmed)) return;
    if (STAFF_OR_GUEST_LINE_RE.test(trimmed)) return;

    // Check inline role + name inside a comma-separated item (`Mayor Jane Sample`, `Councilmember Smith`)
    const inlineMatch = INLINE_TITLE_PERSON_RE.exec(trimmed);
    const effectiveLabel = inlineMatch?.groups?.['title'] ?? defaultLabel;
    const rawPerson = inlineMatch?.groups?.['person'] ?? trimmed;
    const hasHonorific = inlineMatch !== null || fromHonorificPrefix;

    const cleanedPerson = stripAttendanceAnnotations(rawPerson);
    if (cleanedPerson === '' || NON_NAME_FILLER_RE.test(cleanedPerson)) return;
    if (STAFF_OR_GUEST_LINE_RE.test(cleanedPerson)) return;

    // Detect single-word partial names (`Lewiston` surname-only vs `Elmo` first-name-only).
    if (SINGLE_TOKEN_NAME_RE.test(cleanedPerson)) {
      if (hasHonorific || isHonorificSurnameOnly(trimmed)) {
        surnameOnlyTokens += 1;
      } else {
        firstNameOnlyTokens += 1;
      }
      return;
    }

    const parsed = holderName(cleanedPerson);
    if (parsed === null || hasUnsafeComma(parsed.full, parsed)) return;

    const classified = classifyOfficeAndRole(effectiveLabel, opts.target.kind);
    const key = parsed.full.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);
    extracted.push({
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      role: classified.role,
      name: parsed.full,
      quote: quoteLine.slice(0, 220),
    });
  };

  for (const line of blockLines) {
    if (STAFF_OR_GUEST_LINE_RE.test(line)) {
      activeContextLabel = null;
      continue;
    }
    if (/^(?:absent|excused)\s*:/iu.test(line)) {
      // Absent/excused elected council members are still sitting members, unless staff!
      const after = line.replace(/^(?:absent|excused)\s*:\s*/iu, '').trim();
      if (after !== '' && !NON_NAME_FILLER_RE.test(after)) {
        const defaultLbl = opts.target.kind === 'special_district' ? 'Trustee' : 'Council Member';
        for (const item of after.split(
          /\s*(?:;|,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV)\b)|\band\b)\s*/iu,
        )) {
          inspectItem(item, defaultLbl, line, false);
        }
      }
      continue;
    }

    const labelMatch = ELECTED_LABEL_PREFIX_RE.exec(line);
    if (labelMatch?.groups?.['label'] && labelMatch.groups['rest']) {
      activeContextLabel = labelMatch.groups['label'];
      const rest = labelMatch.groups['rest'].trim();
      const isCouncilGroup = /members?$|council$|trustees?$|directors?$/iu.test(activeContextLabel);
      for (const item of rest.split(/\s*(?:;|,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV)\b)|\band\b)\s*/iu)) {
        inspectItem(item, activeContextLabel, line, !isCouncilGroup);
      }
      continue;
    }

    // Standalone label heading (`Council Members Present:` / `Board of Trustees:`)
    if (
      /^(?:mayor|town\s+council(?:\s+members?)?|city\s+council(?:\s+members?)?|council\s*members?|board\s+of\s+trustees|trustees?|board\s+members?)(?:\s+present)?\s*:?\s*$/iu.test(
        line,
      )
    ) {
      activeContextLabel = line
        .replace(/\s+present\s*:?\s*$/iu, '')
        .replace(/:$/u, '')
        .trim();
      continue;
    }

    // Generic `Present: Mayor Jane Sample, Councilmembers Alex Sample, Morgan Sample`
    const genericPresent = /^(?:members?\s+)?(?:present|roll\s+call|attendance)\s*:\s*(.+)$/iu.exec(
      line,
    );
    if (genericPresent?.[1]) {
      const defaultLbl = opts.target.kind === 'special_district' ? 'Trustee' : 'Council Member';
      for (const item of genericPresent[1].split(
        /\s*(?:;|,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV)\b)|\band\b)\s*/iu,
      )) {
        inspectItem(item, defaultLbl, line, false);
      }
      continue;
    }

    const inlineLine = INLINE_TITLE_PERSON_RE.exec(line);
    if (inlineLine !== null) {
      const defaultLbl = opts.target.kind === 'special_district' ? 'Trustee' : 'Council Member';
      inspectItem(line, defaultLbl, line, true);
      continue;
    }

    if (activeContextLabel !== null) {
      for (const item of line.split(/\s*(?:;|,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV)\b)|\band\b)\s*/iu)) {
        inspectItem(item, activeContextLabel, line, false);
      }
    }
  }

  // Hold partial-name roll calls: Lewiston (surname-only) and Elmo (first-name-only).
  if (surnameOnlyTokens >= 2 && extracted.length <= 1) {
    return { status: 'held', reason: 'surname_only_roll_call', meetingDate, rows: [] };
  }
  if (firstNameOnlyTokens >= 2 && extracted.length <= 1) {
    return { status: 'held', reason: 'first_name_only_roll_call', meetingDate, rows: [] };
  }
  if (extracted.length === 0) {
    if (surnameOnlyTokens > 0) {
      return { status: 'held', reason: 'surname_only_roll_call', meetingDate, rows: [] };
    }
    if (firstNameOnlyTokens > 0) {
      return { status: 'held', reason: 'first_name_only_roll_call', meetingDate, rows: [] };
    }
    return { status: 'held', reason: 'no_roll_call', meetingDate, rows: [] };
  }

  // Board-size fit check: refuse when staff/guests would push roll call past expected elected seats.
  if (opts.target.expectedCouncilSeats !== null) {
    const maxTotal = opts.target.expectedCouncilSeats + (opts.target.hasMayor ? 1 : 0);
    const councilCount = extracted.filter((m) => m.officeTitle !== 'Mayor').length;
    if (extracted.length > maxTotal || councilCount > opts.target.expectedCouncilSeats) {
      return { status: 'held', reason: 'exceeds_board_size', meetingDate, rows: [] };
    }
  }

  const unit: DirectoryUnit = {
    state: 'UT',
    name: opts.target.name,
    kind: opts.target.kind,
    county: opts.target.county,
  };

  const rawRows: DirectoryRow[] = extracted.map((member) =>
    directoryRow({
      directory: UT_PMN_MINUTES.key,
      unit,
      officeTitle: member.officeTitle,
      bodyName: member.bodyName,
      holder: holderName(member.name),
      role: member.role,
      selection: 'elected',
      sourceUrl: opts.sourceUrl,
      quote: member.quote,
      readOn: opts.readOn,
      asOf: meetingDate,
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    status: 'ok',
    meetingDate,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

function normalizePmnLookupName(name: string): string {
  return words(name)
    .toLowerCase()
    .replace(/\b(?:city|town)\s+of\s+/gu, '')
    .replace(/\s+(?:city|town)$/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function pickPrimaryPublicBody(
  bodies: readonly UtPmnEntityEntry[],
  target: UtPmnTargetBody,
): UtPmnEntityEntry | null {
  if (bodies.length === 0) return null;
  const preferred =
    target.kind === 'special_district'
      ? /\b(?:board\s+of\s+trustees|board\s+of\s+directors|trustees|governing\s+board|board)\b/iu
      : /\b(?:city\s+council|town\s+council|council)\b/iu;
  const excluded =
    /\b(?:planning|zoning|appeals|redevelopment|youth|library|cemetery|parks?\s+board)\b/iu;
  const exact = bodies.find((b) => preferred.test(b.name) && !excluded.test(b.name));
  if (exact !== undefined) return exact;
  return bodies.find((b) => !excluded.test(b.name)) ?? bodies[0] ?? null;
}

function pdfItemsToText(pages: readonly (readonly UtPmnPdfItem[])[]): string {
  const lines: string[] = [];
  for (const page of pages) {
    const byLine = new Map<number, UtPmnPdfItem[]>();
    for (const item of page) {
      const yBucket = Math.round(item.y / 3) * 3;
      const list = byLine.get(yBucket) ?? [];
      list.push(item);
      byLine.set(yBucket, list);
    }
    const sortedYs = [...byLine.keys()].sort((a, b) => b - a);
    for (const y of sortedYs) {
      const items = (byLine.get(y) ?? []).sort((a, b) => a.x - b.x);
      const line = words(items.map((i) => ('text' in i ? i.text : i.str)).join(' '));
      if (line !== '') lines.push(line);
    }
  }
  return lines.join('\n');
}

export type ReadUtPmnMinutesOptions = {
  readonly targets?: readonly UtPmnTargetBody[];
  readonly readPdf?: (bytes: Uint8Array) => Promise<readonly (readonly UtPmnPdfItem[])[]>;
};

/**
 * Fetches Utah PMN entity lists (`id=3` for municipalities, `id=5` for special districts),
 * resolves each target's governing body page, opens its newest `(Meeting Minutes)` document, and
 * extracts sitting elected members from the roll call with the meeting date.
 */
export async function readUtPmnMinutes(
  ctx: RunContext,
  options: ReadUtPmnMinutesOptions = {},
): Promise<DirectoryRead> {
  const directory = UT_PMN_MINUTES.key;
  const targets = (
    options.targets ?? [...UT_PMN_OPEN_TOWN_TARGETS, ...UT_PMN_ELECTED_DISTRICT_TARGETS]
  ).filter((t) => t.elected);
  const readPdf = options.readPdf ?? pdfItems;

  const muniTargets = targets.filter((t) => t.kind !== 'special_district');
  const distTargets = targets.filter((t) => t.kind === 'special_district');

  const entityMapByGroup = new Map<'muni' | 'dist', Map<string, UtPmnEntityEntry>>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const loadEntityIndex = async (
    group: 'muni' | 'dist',
    url: string,
  ): Promise<DirectoryRead | null> => {
    const res = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'UT',
    });
    if (res.kind !== 'ok') return readFailure(directory, res);
    documents += 1;
    const entries = parseUtahPmnEntityList(Buffer.from(res.bytes).toString('utf8'));
    const map = new Map<string, UtPmnEntityEntry>();
    for (const entry of entries) {
      map.set(normalizePmnLookupName(entry.name), entry);
    }
    entityMapByGroup.set(group, map);
    return null;
  };

  if (muniTargets.length > 0) {
    const err = await loadEntityIndex('muni', UT_PMN_MUNICIPAL_ENTITIES_URL);
    if (err !== null) return err;
  }
  if (distTargets.length > 0) {
    const err = await loadEntityIndex('dist', UT_PMN_DISTRICT_ENTITIES_URL);
    if (err !== null && muniTargets.length === 0) return err;
  }

  const allRows: DirectoryRow[] = [];
  let droppedContact = 0;
  let unread = 0;

  for (const target of targets) {
    const group = target.kind === 'special_district' ? 'dist' : 'muni';
    const entity = entityMapByGroup.get(group)?.get(normalizePmnLookupName(target.name));
    if (entity === undefined) {
      unread += 1;
      continue;
    }

    const bodiesRes = await fetchBody(ctx, utPmnPublicBodiesUrl(entity.id), {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'UT',
    });
    if (bodiesRes.kind !== 'ok') {
      if (bodiesRes.kind === 'refused') refused.push(bodiesRes.url);
      else if (bodiesRes.kind === 'fetch_error') failed.push(bodiesRes.url);
      continue;
    }
    documents += 1;

    const body = pickPrimaryPublicBody(
      parseUtahPmnEntityList(Buffer.from(bodiesRes.bytes).toString('utf8')),
      target,
    );
    if (body === null) {
      unread += 1;
      continue;
    }

    const bodyPageUrl = utPmnPublicBodyPageUrl(body.id);
    const bodyPageRes = await fetchBody(ctx, bodyPageUrl, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'UT',
    });
    if (bodyPageRes.kind !== 'ok') {
      if (bodyPageRes.kind === 'refused') refused.push(bodyPageRes.url);
      else if (bodyPageRes.kind === 'fetch_error') failed.push(bodyPageRes.url);
      continue;
    }
    documents += 1;

    const minutesLinks = parseUtahPmnMinutesLinks(
      Buffer.from(bodyPageRes.bytes).toString('utf8'),
      bodyPageRes.finalUrl,
    );
    const newest = minutesLinks[0];
    if (newest === undefined) {
      unread += 1;
      continue;
    }

    const minutesRes = await fetchBody(ctx, newest.url, {
      class: 'adapter',
      maxBytes: MAX_MINUTES_BYTES,
      state: 'UT',
    });
    if (minutesRes.kind !== 'ok') {
      if (minutesRes.kind === 'refused') refused.push(minutesRes.url);
      else if (minutesRes.kind === 'fetch_error') failed.push(minutesRes.url);
      continue;
    }
    documents += 1;

    const isPdf =
      (minutesRes.contentType?.toLowerCase().includes('pdf') ?? false) ||
      newest.url.toLowerCase().endsWith('.pdf') ||
      (minutesRes.bytes[0] === 0x25 &&
        minutesRes.bytes[1] === 0x50 &&
        minutesRes.bytes[2] === 0x44 &&
        minutesRes.bytes[3] === 0x46);

    let text: string;
    if (isPdf) {
      try {
        text = pdfItemsToText(await readPdf(minutesRes.bytes));
      } catch {
        unread += 1;
        continue;
      }
    } else {
      const rawStr = Buffer.from(minutesRes.bytes).toString('utf8');
      text = /<html|<body|<p\b|<div\b/iu.test(rawStr) ? load(rawStr)('body').text() : rawStr;
    }

    const parsed = parseUtahPmnMinutesRollCall(text, {
      target,
      sourceUrl: minutesRes.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.status !== 'ok') {
      unread += 1;
      continue;
    }
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  return {
    kind: 'ok',
    directory,
    rows: allRows,
    counts: countsOf(allRows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
