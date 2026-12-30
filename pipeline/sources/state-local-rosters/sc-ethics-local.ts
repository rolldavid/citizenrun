// South Carolina State Ethics Commission local elected officeholders from the public Statement of
// Economic Interests (SEI) data service (`ethicsfiling.sc.gov/api`).
//
// Coverage:
// - Queries the public JSON data service slowly, body by body, across:
//   - 46 soil and water conservation districts
//   - special purpose districts (fire, water, sewer, recreation, watershed, public service)
//   - municipalities (towns and cities)
//   - school districts (queried by row `Office`, because `Government Entity` yields no trustees)
//
// Strict privacy, selection, and anti-bypass guards:
// - Streams every response strictly in memory (`transientStream: true`).
// - Reads ONLY five fields per filer: `name`, `body`, `post`, `Elected`/`Appointed` status, and
//   `filingDate`. NEVER reads, stores, logs, or emits home addresses, phone/email contacts, family
//   or spouse information, or personal financial details.
// - Retains ONLY `Elected` filers as active officeholders (`selection: 'elected'`). Drops
//   `Candidate`, `Employee`, and individual `Appointed` filers from elected rows.
// - When a board/body has ONLY `Appointed` filers (zero `Elected` filers — e.g. Broadway, St.
//   Pauls, Startex, and Metropolitan sewer boards), classifies the board as `appointed` and emits
//   a board-level `selection: 'appointed'` row with `holder: null` (zero elected seats).
// - Anti-bypass rule: if the data service refuses (HTTP 403/429/503, fetcher `challenge`, or
//   `disallowed`) OR returns a waiting-room / queue / CAPTCHA / HTML challenge page instead of
//   JSON, stops cleanly for the day (`kind: 'refused'`) and NEVER retries or bypasses any queue.
import { IsoDateSchema, looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';

export const SOURCE_IDS = ['sc-ethics-local'] as const;

export const SC_ETHICS_API_BASE = 'https://ethicsfiling.sc.gov/api';
export const SC_ETHICS_POSITIONS_URL = `${SC_ETHICS_API_BASE}/Ethics/Get/Public/All/Offices/Positions`;
export const SC_ETHICS_SEI_SEARCH_URL = `${SC_ETHICS_API_BASE}/Ethics/Get/Public/Search/For/Sei/Reports`;

export const SC_ETHICS_LOCAL: DirectorySource = {
  key: 'sc-ethics-local',
  state: 'SC',
  name: 'South Carolina State Ethics Commission Local Elected Filers (SEI Data Service)',
  publisher: 'South Carolina State Ethics Commission',
  url: SC_ETHICS_POSITIONS_URL,
  hosts: ['ethicsfiling.sc.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ethics.sc.gov/',
    sentence:
      'Public Statement of Economic Interests register served through the South Carolina State Ethics Commission JSON data service with no commercial or reuse prohibition.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Queries ethicsfiling.sc.gov/api slowly body-by-body across conservation districts, special districts, towns, and school districts (by row Office). Retains only name, body, post, Elected/Appointed status, and filingDate; emits Elected filers only, marks appointed-only boards as appointed, and stops cleanly on any refusal or waiting-room page.',
};

const MAX_JSON_BYTES = 15_000_000;
const MAX_LOCAL_BODIES_PER_RUN = 650;
const MAX_ELECTED_FILERS_PER_BOARD = 15;

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/u;
const US_DATE_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/u;

const WAITING_ROOM_OR_CHALLENGE_RE =
  /(?:waiting\s+room|queue-it|virtual\s+waiting|cf-challenge|just\s+a\s+moment|attention\s+required|verify\s+you\s+are\s+human|recaptcha|hcaptcha|turnstile|access\s+denied|request\s+blocked|<!doctype\s+html|<html\b)/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unfilled|open|tbd|unknown|none|pending|interim|acting|deceased|resigned|committee|commission|district|board|council|town\s+of|city\s+of)\b/iu;

const STATEWIDE_OR_LEGISLATIVE_RE =
  /\b(?:sc\s+senate|sc\s+house|state\s+senat|state\s+representative|general\s+assembly|governor|lieutenant\s+governor|secretary\s+of\s+state|attorney\s+general|comptroller|state\s+treasurer|superintendent\s+of\s+education|commissioner\s+of\s+agriculture|adjutant\s+general|supreme\s+court|court\s+of\s+appeals|circuit\s+court|family\s+court|administrative\s+law\s+court|solicitor)\b/iu;

const CONSERVATION_DISTRICT_RE =
  /\b(?:soil\s*(?:&|and)\s*water\s+)?conservation\s+dist(?:rict)?\b/iu;
const SCHOOL_DISTRICT_RE =
  /\b(?:school\s+(?:dist(?:rict)?|board|trustee)|board\s+of\s+(?:education|school\s+trustees))\b/iu;
const SPECIAL_DISTRICT_RE =
  /\b(?:fire\s+(?:dist(?:rict)?|protection|service|area)|water\s*(?:&|and)?\s*sewer|sewer\s+(?:dist(?:rict)?|subdistrict|authority|board)|public\s+service\s+dist|public\s+works|comm(?:ission)?\s+(?:of\s+)?public\s+works|recreation\s+(?:dist(?:rict)?|comm)|watershed\s+(?:conservation\s+)?dist|special\s+purpose\s+dist|sanitation\s+dist|ambulance\s+dist|hospital\s+dist|metro(?:politan)?\s+sewer)\b/iu;
const MUNICIPAL_RE =
  /^(?:town|city)\s+of\s+|\b(?:city\s+council|town\s+council|mayor|alderman|municipal\s+council)\b/iu;

export type ScLocalBodyCategory =
  'conservation_district' | 'special_district' | 'municipality' | 'school_district';

export type ScEthicsQueryMode = 'government_entity' | 'office';

export type ScEthicsPositionTarget = {
  readonly category: ScLocalBodyCategory;
  readonly queryMode: ScEthicsQueryMode;
  readonly bodyName: string;
  readonly positionSearch: string;
  readonly positionInfo: Readonly<Record<string, unknown>>;
};

export type ScEthicsFilerStatus = 'Elected' | 'Appointed' | 'Candidate' | 'Employee' | 'Other';

/**
 * Strictly allowlisted five-field filer projection extracted from the SC Ethics SEI data service.
 * Home addresses, phone numbers, emails, family/spouse details, and personal finances are never
 * read or retained.
 */
export type ScEthicsLocalFiler = {
  readonly name: string;
  readonly body: string;
  readonly post: string;
  readonly status: ScEthicsFilerStatus;
  readonly filingDate: string | null;
};

export type ScEthicsBoardClassification = {
  readonly body: string;
  readonly category: ScLocalBodyCategory;
  readonly unitKind: DirectoryUnitKind;
  readonly classification: 'elected' | 'appointed' | 'no_active_filers';
  readonly electedCount: number;
  readonly appointedCount: number;
  readonly droppedCandidates: number;
  readonly droppedEmployees: number;
};

export type ScEthicsLocalParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly boardStatuses: readonly ScEthicsBoardClassification[];
  readonly unread: readonly string[];
};

function asText(value: unknown): string {
  if (typeof value === 'string') return words(value);
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when a response body appears to be a waiting room, queue, CAPTCHA, or HTML block page. */
export function isScEthicsWaitingRoomOrChallenge(body: string): boolean {
  const trimmed = body.trim();
  if (trimmed === '') return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  return WAITING_ROOM_OR_CHALLENGE_RE.test(trimmed);
}

/** Parses ISO or MM/DD/YYYY filing date strings into YYYY-MM-DD (returns null when invalid). */
export function parseScEthicsFilingDate(value: unknown): string | null {
  const text = asText(value);
  if (text === '') return null;
  const iso = ISO_DATE_RE.exec(text);
  if (iso !== null) {
    const candidate = `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  const us = US_DATE_RE.exec(text);
  if (us !== null) {
    const month = (us[1] ?? '').padStart(2, '0');
    const day = (us[2] ?? '').padStart(2, '0');
    const candidate = `${us[3] ?? ''}-${month}-${day}`;
    return IsoDateSchema.safeParse(candidate).success ? candidate : null;
  }
  return null;
}

/** Normalizes SC Ethics filer status strictly into Elected, Appointed, Candidate, Employee, or Other. */
export function classifyScEthicsFilerStatus(raw: unknown): ScEthicsFilerStatus {
  const text = asText(raw).toLowerCase();
  if (text === '') return 'Other';
  if (/\bcandidate\b/u.test(text)) return 'Candidate';
  if (/\bemployee\b|\bstaff\b/u.test(text)) return 'Employee';
  if (/\bappointed\b|\bappointee\b/u.test(text)) return 'Appointed';
  if (/\belected\b/u.test(text)) return 'Elected';
  return 'Other';
}

/** Normalizes `Last, First Middle` into `First Middle Last` while preserving generational suffixes. */
export function normalizeScEthicsFilerName(raw: string): string {
  const cleaned = words(raw);
  if (!cleaned.includes(',')) return cleaned;
  const parts = cleaned
    .split(',')
    .map((p) => words(p))
    .filter((p) => p !== '');
  if (parts.length < 2) return cleaned;
  const [firstPart = '', ...rest] = parts;
  const suffixRe = /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;
  if (rest.every((p) => suffixRe.test(p))) {
    return words(`${firstPart} ${rest.join(' ')}`);
  }
  const suffixes = rest.filter((p) => suffixRe.test(p));
  const given = rest.filter((p) => !suffixRe.test(p));
  if (given.length === 0) return cleaned;
  return words([...given, firstPart, ...suffixes].join(' '));
}

/** Classifies a local SC body into conservation district, special district, municipality, or school district. */
export function classifyScLocalBody(
  bodyName: string,
  officeName = '',
): { readonly category: ScLocalBodyCategory; readonly queryMode: ScEthicsQueryMode } | null {
  const combined = words(`${bodyName} ${officeName}`);
  if (combined === '' || STATEWIDE_OR_LEGISLATIVE_RE.test(combined)) return null;

  if (CONSERVATION_DISTRICT_RE.test(combined)) {
    return { category: 'conservation_district', queryMode: 'government_entity' };
  }
  // School districts MUST be queried by row `Office`, because `Government Entity` returns no trustees.
  if (SCHOOL_DISTRICT_RE.test(combined)) {
    return { category: 'school_district', queryMode: 'office' };
  }
  if (SPECIAL_DISTRICT_RE.test(combined)) {
    return { category: 'special_district', queryMode: 'government_entity' };
  }
  if (MUNICIPAL_RE.test(combined)) {
    return { category: 'municipality', queryMode: 'government_entity' };
  }
  return null;
}

/** Selects local SC query targets from the `/All/Offices/Positions` catalog. */
export function selectScLocalPositionTargets(
  positionsPayload: unknown,
): readonly ScEthicsPositionTarget[] | null {
  const rawList = Array.isArray(positionsPayload)
    ? positionsPayload
    : isRecord(positionsPayload) && Array.isArray(positionsPayload.result)
      ? positionsPayload.result
      : isRecord(positionsPayload) && Array.isArray(positionsPayload.data)
        ? positionsPayload.data
        : null;
  if (rawList === null) return null;

  const byKey = new Map<string, ScEthicsPositionTarget>();
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const entity = asText(
      item.governmentEntity ?? item.entityName ?? item.jurisdiction ?? item.body ?? '',
    );
    const office = asText(
      item.officeName ?? item.positionName ?? item.office ?? item.name ?? item.label ?? '',
    );
    const bodyName = entity !== '' ? entity : office;
    if (bodyName === '') continue;

    const classified = classifyScLocalBody(bodyName, office);
    if (classified === null) continue;

    // For school districts, query by row `Office` rather than `Government Entity`.
    const positionSearch =
      classified.queryMode === 'office'
        ? office !== ''
          ? office
          : bodyName
        : entity !== ''
          ? entity
          : office;
    const key = `${classified.category}|${classified.queryMode}|${positionSearch.toLowerCase()}`;
    if (byKey.has(key)) continue;

    byKey.set(key, {
      category: classified.category,
      queryMode: classified.queryMode,
      bodyName: classified.queryMode === 'office' ? positionSearch : bodyName,
      positionSearch,
      positionInfo: item,
    });
  }

  return [...byKey.values()].sort((a, b) =>
    byteOrder(
      `${a.category}|${a.bodyName.toLowerCase()}`,
      `${b.category}|${b.bodyName.toLowerCase()}`,
    ),
  );
}

/**
 * Builds the exact JSON POST body for one SC Ethics SEI query.
 * Queries school districts using the row `Office` (`officeName` / `positionSearch`) because
 * `Government Entity` yields no school trustees.
 */
export function buildScEthicsLocalSearchBody(
  target: ScEthicsPositionTarget,
  reportYear: number,
): Readonly<Record<string, unknown>> {
  if (target.queryMode === 'office') {
    return {
      filerName: '',
      officeSearch: target.positionSearch,
      positionInfo: target.positionInfo,
      positionSearch: target.positionSearch,
      reportYear,
    };
  }
  return {
    filerName: '',
    governmentEntity: target.bodyName,
    positionInfo: target.positionInfo,
    positionSearch: target.positionSearch,
    reportYear,
  };
}

/**
 * Projects raw SC Ethics SEI search response items strictly onto the five allowed fields
 * (`name`, `body`, `post`, `status`, `filingDate`), discarding every address, contact, family,
 * and personal finance field immediately in memory.
 */
export function extractScEthicsLocalFilers(
  payload: unknown,
  fallbackBody: string,
): readonly ScEthicsLocalFiler[] | null {
  const rawList = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.result)
      ? payload.result
      : isRecord(payload) && Array.isArray(payload.data)
        ? payload.data
        : null;
  if (rawList === null) return null;

  const out: ScEthicsLocalFiler[] = [];
  for (const item of rawList) {
    if (!isRecord(item)) continue;
    const combinedFirstLast = words(
      `${asText(item.firstName ?? item.filerFirstName)} ${asText(item.middleName ?? '')} ${asText(item.lastName ?? item.filerLastName)}`,
    );
    const rawName = asText(item.filerName ?? item.name ?? item.fullName) || combinedFirstLast;
    const body =
      asText(item.governmentEntity ?? item.entityName ?? item.body ?? item.jurisdiction) ||
      words(fallbackBody);
    const post = asText(
      item.officeName ?? item.office ?? item.position ?? item.post ?? item.title ?? '',
    );
    const status = classifyScEthicsFilerStatus(
      item.officeType ?? item.filerType ?? item.selectionMethod ?? item.status ?? item.positionType,
    );
    const filingDate = parseScEthicsFilingDate(
      item.filingDate ?? item.filedDate ?? item.dateFiled ?? item.submittedDate ?? item.date,
    );
    if (rawName === '' || body === '') continue;

    out.push({
      name: normalizeScEthicsFilerName(rawName),
      body,
      post: post || 'Board Member',
      status,
      filingDate,
    });
  }
  return out;
}

function unitKindForCategory(category: ScLocalBodyCategory, bodyName: string): DirectoryUnitKind {
  switch (category) {
    case 'conservation_district':
    case 'special_district':
      return 'special_district';
    case 'school_district':
      return 'school_district';
    case 'municipality':
      return /\bcity\b/iu.test(bodyName) ? 'city' : 'town';
  }
}

function bodyDisplayNameForCategory(category: ScLocalBodyCategory): string {
  switch (category) {
    case 'conservation_district':
      return 'Board of Commissioners';
    case 'special_district':
      return 'Board of Commissioners';
    case 'school_district':
      return 'Board of Trustees';
    case 'municipality':
      return 'Municipal Council';
  }
}

function cleanUnitName(bodyName: string, category: ScLocalBodyCategory): string {
  const cleaned = words(bodyName);
  if (category === 'municipality') {
    return words(cleaned.replace(/^(?:Town|City)\s+of\s+/iu, ''));
  }
  return cleaned;
}

/**
 * Turns projected five-field SC Ethics local filers for one body into `DirectoryRow` records.
 * - Keeps ONLY `Elected` filers as active officeholders (`selection: 'elected'`).
 * - When a body has `>= 1` `Appointed` filers and `0` `Elected` filers, classifies the board as
 *   `appointed` and emits one board-level row (`selection: 'appointed'`, `holder: null`).
 * - Drops `Candidate` and `Employee` filers, deduplicates per person keeping the latest filing
 *   date, and strips any contact-bearing text via `cleanRows`.
 */
export function parseScEthicsLocalBodyFilers(input: {
  readonly bodyName: string;
  readonly category: ScLocalBodyCategory;
  readonly filers: readonly ScEthicsLocalFiler[];
  readonly sourceUrl: string;
  readonly readOn: string;
}): ScEthicsLocalParseResult {
  const unread: string[] = [];
  const unitKind = unitKindForCategory(input.category, input.bodyName);
  const unitName = cleanUnitName(input.bodyName, input.category);
  const bodyLabel = bodyDisplayNameForCategory(input.category);

  let appointedCount = 0;
  let droppedCandidates = 0;
  let droppedEmployees = 0;

  const electedByPerson = new Map<string, ScEthicsLocalFiler>();
  const appointedDates: string[] = [];

  for (const filer of input.filers) {
    if (filer.filingDate !== null && filer.filingDate > input.readOn) {
      unread.push(`${input.bodyName}: future_filing_date`);
      continue;
    }
    if (filer.status === 'Candidate') {
      droppedCandidates += 1;
      continue;
    }
    if (filer.status === 'Employee' || filer.status === 'Other') {
      droppedEmployees += 1;
      continue;
    }
    if (filer.status === 'Appointed') {
      appointedCount += 1;
      if (filer.filingDate !== null) appointedDates.push(filer.filingDate);
      continue;
    }

    // Strict Elected-only active officeholder path.
    if (
      looksPersonal(filer.name) ||
      looksPersonal(filer.post) ||
      BLOCKED_NAME_RE.test(filer.name)
    ) {
      unread.push(`${input.bodyName}: dropped_unreadable_filer`);
      continue;
    }
    const parsedHolder = holderName(filer.name);
    if (
      parsedHolder === null ||
      parsedHolder.first === null ||
      parsedHolder.last === null ||
      hasUnsafeComma(filer.name, parsedHolder)
    ) {
      unread.push(`${input.bodyName}: unparseable_name`);
      continue;
    }
    const pKey = nameKey(parsedHolder.first, parsedHolder.last);
    if (!pKey) continue;

    const existing = electedByPerson.get(pKey);
    if (existing === undefined || (filer.filingDate ?? '') > (existing.filingDate ?? '')) {
      electedByPerson.set(pKey, filer);
    }
  }

  const rows: DirectoryRow[] = [];

  if (electedByPerson.size > 0) {
    if (electedByPerson.size > MAX_ELECTED_FILERS_PER_BOARD) {
      unread.push(`${input.bodyName}: board_cap_exceeded:${String(electedByPerson.size)}`);
      return {
        rows: [],
        boardStatuses: [
          {
            body: input.bodyName,
            category: input.category,
            unitKind,
            classification: 'no_active_filers',
            electedCount: 0,
            appointedCount,
            droppedCandidates,
            droppedEmployees,
          },
        ],
        unread,
      };
    }

    for (const filer of electedByPerson.values()) {
      const parsedHolder = holderName(filer.name);
      if (parsedHolder === null) continue;
      rows.push(
        directoryRow({
          directory: SC_ETHICS_LOCAL.key,
          unit: {
            state: 'SC',
            name: unitName,
            kind: unitKind,
            county: null,
          },
          officeTitle: filer.post,
          bodyName: bodyLabel,
          holder: parsedHolder,
          selection: 'elected',
          asOf: filer.filingDate,
          sourceUrl: input.sourceUrl,
          quote: words(
            `${input.bodyName} | ${filer.post} | Elected | ${parsedHolder.full}${filer.filingDate ? ` | filed ${filer.filingDate}` : ''}`,
          ),
          readOn: input.readOn,
        }),
      );
    }

    rows.sort((a, b) =>
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
    );

    const cleaned = cleanRows(rows);
    return {
      rows: cleaned.rows,
      boardStatuses: [
        {
          body: input.bodyName,
          category: input.category,
          unitKind,
          classification: 'elected',
          electedCount: cleaned.rows.length,
          appointedCount,
          droppedCandidates,
          droppedEmployees,
        },
      ],
      unread,
    };
  }

  // Appointed-only board (zero Elected filers, >= 1 Appointed filers): classify & emit as appointed.
  if (appointedCount > 0) {
    const latestAppointedDate =
      appointedDates.length > 0
        ? ([...appointedDates].sort((a, b) => byteOrder(b, a))[0] ?? null)
        : null;
    const appointedRow = directoryRow({
      directory: SC_ETHICS_LOCAL.key,
      unit: {
        state: 'SC',
        name: unitName,
        kind: unitKind,
        county: null,
      },
      officeTitle: null,
      bodyName: bodyLabel,
      holder: null,
      selection: 'appointed',
      asOf: latestAppointedDate,
      sourceUrl: input.sourceUrl,
      quote: words(
        `${input.bodyName} | Appointed (${String(appointedCount)} appointed filers, 0 elected)${latestAppointedDate ? ` | latest filing ${latestAppointedDate}` : ''}`,
      ),
      readOn: input.readOn,
    });
    const cleaned = cleanRows([appointedRow]);
    return {
      rows: cleaned.rows,
      boardStatuses: [
        {
          body: input.bodyName,
          category: input.category,
          unitKind,
          classification: 'appointed',
          electedCount: 0,
          appointedCount,
          droppedCandidates,
          droppedEmployees,
        },
      ],
      unread,
    };
  }

  return {
    rows: [],
    boardStatuses: [
      {
        body: input.bodyName,
        category: input.category,
        unitKind,
        classification: 'no_active_filers',
        electedCount: 0,
        appointedCount: 0,
        droppedCandidates,
        droppedEmployees,
      },
    ],
    unread,
  };
}

type ScJsonFetchOutcome =
  { readonly kind: 'ok'; readonly url: string; readonly json: unknown } | FetchFailure;

async function streamScEthicsJson(
  ctx: RunContext,
  url: string,
  postBody?: Readonly<Record<string, unknown>>,
): Promise<ScJsonFetchOutcome> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'api',
      state: 'SC',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
      ...(postBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'Content-Type': 'application/json' },
            body: new TextEncoder().encode(JSON.stringify(postBody)),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_JSON_BYTES) {
          return 'abort';
        }
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );

  if (result.kind !== 'streamed') {
    if (
      result.kind === 'error' &&
      (result.status === 403 || result.status === 429 || result.status === 503)
    ) {
      return { kind: 'refused', url, status: result.status };
    }
    return failureOf(url, result);
  }
  if (result.status === 403 || result.status === 429 || result.status === 503) {
    return { kind: 'refused', url: result.finalUrl, status: result.status };
  }
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', url: result.finalUrl };
  }

  const rawText = Buffer.concat(chunks).toString('utf8');
  if (isScEthicsWaitingRoomOrChallenge(rawText)) {
    return { kind: 'refused', url: result.finalUrl, status: result.status };
  }
  try {
    return { kind: 'ok', url: result.finalUrl, json: JSON.parse(rawText) as unknown };
  } catch {
    return { kind: 'fetch_error', url: result.finalUrl };
  }
}

export type ReadScEthicsLocalOptions = {
  /** Override report year (defaults to current calendar year from `ctx.today`). */
  readonly reportYear?: number;
  /** Cap on body-by-body requests in one run (defaults to 650). */
  readonly maxBodies?: number;
  /** Optional explicit targets (for targeted runs and unit tests). */
  readonly targets?: readonly ScEthicsPositionTarget[];
};

/**
 * Reads South Carolina local elected officeholders slowly body-by-body from the State Ethics
 * Commission public SEI JSON API. Stops immediately for the day on any 403/429/503, fetcher
 * challenge, or waiting-room page without attempting to bypass any queue.
 */
export async function readScEthicsLocal(
  ctx: RunContext,
  opts: ReadScEthicsLocalOptions = {},
): Promise<DirectoryRead> {
  const directory = SC_ETHICS_LOCAL.key;
  const reportYear = opts.reportYear ?? Number(ctx.today.slice(0, 4));
  const maxBodies = opts.maxBodies ?? MAX_LOCAL_BODIES_PER_RUN;
  let documents = 0;

  let targets: readonly ScEthicsPositionTarget[];
  if (opts.targets !== undefined) {
    targets = opts.targets;
  } else {
    const catalog = await streamScEthicsJson(ctx, SC_ETHICS_POSITIONS_URL);
    if (catalog.kind !== 'ok') return readFailure(directory, catalog);
    documents += 1;
    const selected = selectScLocalPositionTargets(catalog.json);
    if (selected === null || selected.length === 0) {
      return { kind: 'format', directory, url: catalog.url };
    }
    targets = selected;
  }

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const failed: string[] = [];

  for (const target of targets.slice(0, maxBodies)) {
    const searchBody = buildScEthicsLocalSearchBody(target, reportYear);
    const response = await streamScEthicsJson(ctx, SC_ETHICS_SEI_SEARCH_URL, searchBody);

    // Strict anti-bypass stop-for-the-day guard: stop immediately on refusal/waiting-room/deferral.
    if (response.kind === 'refused') {
      return { kind: 'refused', directory, url: response.url, status: response.status };
    }
    if (response.kind === 'deferred') {
      return { kind: 'deferred', directory };
    }
    if (response.kind === 'fetch_error') {
      failed.push(target.bodyName);
      continue;
    }

    documents += 1;
    const filers = extractScEthicsLocalFilers(response.json, target.bodyName);
    if (filers === null) {
      allUnread.push(`${target.bodyName}: unexpected_json_shape`);
      continue;
    }
    const parsed = parseScEthicsLocalBodyFilers({
      bodyName: target.bodyName,
      category: target.category,
      filers,
      sourceUrl: SC_ETHICS_SEI_SEARCH_URL,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.kind ?? ''}|${a.unit.name.toLowerCase()}|${a.selection ?? ''}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${b.unit.kind ?? ''}|${b.unit.name.toLowerCase()}|${b.selection ?? ''}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  const clean = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);

  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed,
    unreadLines,
  };
}
