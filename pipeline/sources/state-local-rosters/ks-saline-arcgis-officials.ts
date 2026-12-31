// Saline County, Kansas ArcGIS local officials table reader (`ks-saline-arcgis-officials`):
// reads township officers, small-city officials, Salina City Commission, and school district board
// members from the public Saline County ElectionGeography ArcGIS FeatureServer/2 layer.
//
// Privacy & accuracy guards:
// - Strict `outFields` requests ONLY `electedoffice`, `name`, `districtid`, and `repname1`..`repname8`
//   with `returnGeometry=false` and streams strictly in memory (`transientStream: true`).
// - Post stands AFTER the person's name in `repname1`..`repname8` (e.g. `Avery Hollow - Trustee`,
//   `Jordan Brook, Clerk`, `Casey Vale (Treasurer)`): parses both name and office post cleanly.
// - Township clerks elected 3 Nov 2026 start their new term on `2027-01-11` (K.S.A. 80-104); when
//   the layer's edit date is before `2027-01-11`, sets `termEnd: '2027-01-11'` on township clerks
//   and drops those pre-turnover clerk rows once `readOn >= '2027-01-11'`.
// - Detects Dayton and Greeley "no longer have a board" notes and skips them with a diagnostic
//   without ever emitting a bogus holder.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ks-saline-arcgis-officials'] as const;

export const KS_SALINE_ARCGIS_LAYER_URL =
  'https://services2.arcgis.com/cuBVqVP04yYSBGZ9/arcgis/rest/services/ElectionGeography_public/FeatureServer/2';

export const KS_SALINE_ARCGIS_METADATA_URL = `${KS_SALINE_ARCGIS_LAYER_URL}?f=json`;

/**
 * Strictly enumerates ONLY office, district, and `repname1`..`repname8` columns so email, phone,
 * and address fields are never requested over the wire.
 */
export const KS_SALINE_ARCGIS_OUT_FIELDS = [
  'electedoffice',
  'name',
  'districtid',
  'repname1',
  'repname2',
  'repname3',
  'repname4',
  'repname5',
  'repname6',
  'repname7',
  'repname8',
] as const;

export const KS_SALINE_ARCGIS_QUERY_URL = `${KS_SALINE_ARCGIS_LAYER_URL}/query?where=1%3D1&outFields=${KS_SALINE_ARCGIS_OUT_FIELDS.join(',')}&returnGeometry=false&f=json`;

/** Statutory handover date for Kansas township clerks elected 3 November 2026 (second Monday of January 2027). */
export const KS_SALINE_CLERK_TURNOVER_DATE = '2027-01-11';

export const KS_SALINE_ARCGIS_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'KS',
  name: 'Saline County Election Geography Local Officials Table',
  publisher: 'Saline County Clerk and GIS',
  url: KS_SALINE_ARCGIS_LAYER_URL,
  hosts: ['services2.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Saline County ArcGIS FeatureServer table of local elected officials; requests only office, district, and repname1..repname8 fields strictly in memory.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Streams the Saline County ElectionGeography FeatureServer/2 layer in memory with strict outFields, parses post-after-name entries across townships, small cities, Salina City Commission, and school districts, enforces the 2027-01-11 township clerk turnover boundary, and skips Dayton/Greeley no-board notes.',
};

const MAX_JSON_BYTES = 5_000_000;
const MAX_REP_SLOTS = 8;

const ArcgisMetadataSchema = z.object({
  editingInfo: z
    .object({
      lastEditDate: z.number().nullable().optional(),
      dataLastEditDate: z.number().nullable().optional(),
    })
    .optional(),
});

const ArcgisQuerySchema = z.object({
  features: z
    .array(
      z.object({
        attributes: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .optional(),
});

const NO_BOARD_NOTE_RE =
  /\b(?:no\s+longer\s+ha(?:ve|s)\s+a\s+board|does\s+not\s+have\s+a\s+board|no\s+township\s+board|board\s+dissolved|dissolved\s+board)\b/iu;

const NON_LOCAL_OFFICE_RE =
  /\b(?:u\.?\s*s\.?\s*(?:senat|rep|house|congress)|united\s+states|governor|lt\.?\s*governor|attorney\s+general|secretary\s+of\s+state|state\s+(?:senat|rep|house|treasurer|board\s+of\s+education)|congressional|judicial\s+district|district\s+(?:court|judge|attorney)|county\s+(?:commission|clerk|treasurer|sheriff|attorney|appraiser|register))\b/iu;

const HIRED_STAFF_POST_RE =
  /^(?:city\s+clerk|city\s+administrator|city\s+manager|board\s+clerk|district\s+clerk|superintendent|treasurer\s*\(appointed\)|attorney|solicitor|secretary)$/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

const GENERATIONAL_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

const TRAILING_POST_RE =
  /\s+(trustee|clerk|treasurer|mayor|vice\s+mayor|city\s+commissioner|commissioner|council\s*member|council\s*(?:man|woman|person)|board\s+member|member|president|vice\s+president)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses `editingInfo.dataLastEditDate` or `editingInfo.lastEditDate` into ISO `YYYY-MM-DD`. */
export function parseSalineArcgisEditDate(metadataJson: unknown): string | null {
  const parsed = ArcgisMetadataSchema.safeParse(metadataJson);
  if (!parsed.success) return null;
  const epochMs =
    parsed.data.editingInfo?.dataLastEditDate ?? parsed.data.editingInfo?.lastEditDate ?? null;
  if (epochMs === null || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  const date = new Date(epochMs);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export type ParsedSalineRep = {
  readonly name: string;
  readonly post: string | null;
};

/**
 * Parses a Saline County `repnameN` value where the office post stands AFTER the person's name:
 * e.g. `Avery Hollow - Trustee`, `Jordan Brook, Clerk`, `Casey Vale (Treasurer)`, or
 * `Morgan Pine Trustee`. Preserves generational suffixes (`Jr.`, `III`) on the person's name.
 */
export function parseSalineRepPost(raw: string): ParsedSalineRep | null {
  const cleaned = words(raw);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  if (NO_BOARD_NOTE_RE.test(cleaned) || isExplicitVacancyText(cleaned)) return null;

  // 1. Parenthetical trailing post: `Casey Vale (Treasurer)` or `Casey Vale (Vice Mayor)`.
  const parenMatch = /^(.+?)\s*\(([^()]+)\)\s*$/u.exec(cleaned);
  if (parenMatch?.[1] !== undefined && parenMatch[2] !== undefined) {
    const candidateName = words(parenMatch[1].replace(HONORIFIC_RE, ''));
    const candidatePost = words(parenMatch[2]);
    if (candidateName !== '' && candidatePost !== '') {
      return { name: candidateName, post: candidatePost };
    }
  }

  // 2. Dash/colon separated trailing post: `Avery Hollow - Trustee`, `Avery Hollow – Clerk`.
  const dashMatch = /^(.+?)\s+[-–—:]\s+(.+)$/u.exec(cleaned);
  if (dashMatch?.[1] !== undefined && dashMatch[2] !== undefined) {
    const candidateName = words(dashMatch[1].replace(HONORIFIC_RE, ''));
    const candidatePost = words(dashMatch[2]);
    if (candidateName !== '' && candidatePost !== '') {
      return { name: candidateName, post: candidatePost };
    }
  }

  // 3. Comma separated trailing post: `Jordan Brook, Clerk` (but NOT `Jordan Brook, Jr.`).
  const commaParts = cleaned.split(',').map((part) => words(part));
  if (commaParts.length >= 2) {
    const lastPart = commaParts[commaParts.length - 1] ?? '';
    if (lastPart !== '' && !GENERATIONAL_SUFFIX_RE.test(lastPart)) {
      const candidateName = words(commaParts.slice(0, -1).join(', ').replace(HONORIFIC_RE, ''));
      if (candidateName !== '') {
        return { name: candidateName, post: lastPart };
      }
    }
  }

  // 4. Space-separated trailing known office keyword: `Taylor Reed Trustee`.
  const spaceMatch = TRAILING_POST_RE.exec(cleaned);
  if (spaceMatch?.[1] !== undefined) {
    const candidateName = words(cleaned.slice(0, spaceMatch.index).replace(HONORIFIC_RE, ''));
    if (candidateName.split(' ').length >= 2) {
      return { name: candidateName, post: words(spaceMatch[1]) };
    }
  }

  return { name: words(cleaned.replace(HONORIFIC_RE, '')), post: null };
}

type ClassifiedUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly isCityCommission: boolean;
  readonly seat: string | null;
};

function classifySalineFeature(rawOffice: string, rawName: string): ClassifiedUnit | null {
  const combined = `${rawOffice} ${rawName}`.trim();
  if (combined === '' || NON_LOCAL_OFFICE_RE.test(combined)) return null;

  // School districts (`USD 305`, `Salina USD 305`, `Southeast of Saline School District`, etc.)
  if (
    /\b(?:u\.?\s*s\.?\s*d\.?\s*#?\d+|school\s+(?:district|board)|board\s+of\s+education)\b/iu.test(
      combined,
    )
  ) {
    const seatMatch = /\b((?:position|seat|district|member\s+district)\s+[a-z0-9-]+)\b/iu.exec(
      rawName,
    );
    const cleanedName = words(
      (rawName || rawOffice)
        .replace(
          /\b(?:board\s+of\s+education|school\s+board|member\s+district\s+[a-z0-9-]+)\b/giu,
          '',
        )
        .replace(/\s*[-–—]\s*(?:position|seat|district)\s+[a-z0-9-]+$/iu, ''),
    );
    if (cleanedName === '') return null;
    return {
      name: cleanedName,
      kind: 'school_district',
      isCityCommission: false,
      seat: seatMatch?.[1] ? words(seatMatch[1]) : null,
    };
  }

  // Townships (`Smolan Township`, `Township Board`, `Dayton Township`, `Greeley Township`, etc.)
  if (/\btownship\b|\btwp\.?\b/iu.test(combined)) {
    const cleanedName = words(
      (rawName || rawOffice)
        .replace(/\b(?:township|twp\.?)\b/giu, '')
        .replace(/\b(?:officers?|officials?|board|trustees?|clerks?|treasurers?)\b/giu, ''),
    );
    if (cleanedName === '') return null;
    return {
      name: cleanedName,
      kind: 'township',
      isCityCommission: false,
      seat: null,
    };
  }

  // City Commission (Salina) and small cities (Assaria, Brookville, Gypsum, New Cambria, Smolan)
  if (/\b(?:city|mayor|city\s+commission|city\s+council)\b/iu.test(combined)) {
    const isCityCommission = /\bcity\s+commission/iu.test(combined) || /\bsalina\b/iu.test(rawName);
    const seatMatch = /\b((?:ward|district|position|seat)\s+[a-z0-9-]+)\b/iu.exec(rawName);
    const cleanedName = words(
      (rawName || rawOffice)
        .replace(/^city\s+of\s+/iu, '')
        .replace(
          /\b(?:city\s+commission(?:ers?)?|city\s+council|city\s+officials?|city|mayor)\b/giu,
          '',
        )
        .replace(/\s*[-–—]\s*(?:ward|district|position|seat)\s+[a-z0-9-]+$/iu, ''),
    );
    if (cleanedName === '') return null;
    return {
      name: cleanedName,
      kind: 'city',
      isCityCommission,
      seat: seatMatch?.[1] ? words(seatMatch[1]) : null,
    };
  }

  return null;
}

type ResolvedOffice = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
  readonly isTownshipClerk: boolean;
};

function resolveSalineOffice(unit: ClassifiedUnit, rawPost: string | null): ResolvedOffice | null {
  const post = rawPost !== null ? words(rawPost) : '';
  const lower = post.toLowerCase();

  if (unit.kind === 'township') {
    if (/\bclerk\b/iu.test(lower)) {
      return { officeTitle: 'Clerk', bodyName: null, role: null, isTownshipClerk: true };
    }
    if (/\btreasurer\b/iu.test(lower)) {
      return { officeTitle: 'Treasurer', bodyName: null, role: null, isTownshipClerk: false };
    }
    if (/\btrustee\b/iu.test(lower)) {
      return { officeTitle: 'Trustee', bodyName: null, role: null, isTownshipClerk: false };
    }
    return null;
  }

  if (unit.kind === 'city') {
    if (post !== '' && HIRED_STAFF_POST_RE.test(post)) return null;
    if (unit.isCityCommission) {
      if (/\bvice\s+mayor\b/iu.test(lower)) {
        return {
          officeTitle: 'Commissioner',
          bodyName: 'City Commission',
          role: 'Vice Mayor',
          isTownshipClerk: false,
        };
      }
      if (/\bmayor\b/iu.test(lower)) {
        return {
          officeTitle: 'Commissioner',
          bodyName: 'City Commission',
          role: 'Mayor',
          isTownshipClerk: false,
        };
      }
      return {
        officeTitle: 'Commissioner',
        bodyName: 'City Commission',
        role: null,
        isTownshipClerk: false,
      };
    }

    if (/\bmayor\b/iu.test(lower)) {
      return { officeTitle: 'Mayor', bodyName: null, role: null, isTownshipClerk: false };
    }
    if (/\bcouncil\s+president\b|\bpresident\b/iu.test(lower)) {
      return {
        officeTitle: 'Councilmember',
        bodyName: 'City Council',
        role: 'President',
        isTownshipClerk: false,
      };
    }
    return {
      officeTitle: 'Councilmember',
      bodyName: 'City Council',
      role: null,
      isTownshipClerk: false,
    };
  }

  if (unit.kind === 'school_district') {
    // In Kansas, school board clerks are appointed staff, not elected board members.
    if (/\bclerk\b|\bsuperintendent\b|\btreasurer\b/iu.test(lower)) return null;
    const role = /\bvice[- ]?president\b/iu.test(lower)
      ? 'Vice President'
      : /\bpresident\b/iu.test(lower)
        ? 'President'
        : null;
    return {
      officeTitle: 'Board Member',
      bodyName: 'Board of Education',
      role,
      isTownshipClerk: false,
    };
  }

  return null;
}

export type ParseKsSalineResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedNoBoard: number;
  readonly droppedPreTurnoverClerks: number;
  readonly droppedContact: number;
};

/**
 * Parses features from the Saline County ElectionGeography FeatureServer/2 table into
 * `DirectoryRow` records scoped to `Saline County`, KS.
 */
export function parseKsSalineArcgisOfficials(
  queryJson: unknown,
  opts: {
    readonly readOn: string;
    readonly editDate?: string | null;
    readonly sourceUrl?: string;
  },
): ParseKsSalineResult {
  const parsed = ArcgisQuerySchema.safeParse(queryJson);
  if (!parsed.success || parsed.data.features === undefined) {
    return {
      rows: [],
      unread: ['Saline County ArcGIS local officials payload invalid'],
      skippedNoBoard: 0,
      droppedPreTurnoverClerks: 0,
      droppedContact: 0,
    };
  }

  const sourceUrl = opts.sourceUrl ?? KS_SALINE_ARCGIS_LAYER_URL;
  const editDate = opts.editDate ?? null;
  const isPreTurnoverLayer = editDate === null || editDate < KS_SALINE_CLERK_TURNOVER_DATE;
  const isPastClerkTurnover = opts.readOn >= KS_SALINE_CLERK_TURNOVER_DATE;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedNoBoard = 0;
  let droppedPreTurnoverClerks = 0;

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    if (attrs === undefined) continue;

    const rawOffice =
      typeof attrs['electedoffice'] === 'string' ? words(attrs['electedoffice']) : '';
    const rawName = typeof attrs['name'] === 'string' ? words(attrs['name']) : '';
    const unit = classifySalineFeature(rawOffice, rawName);
    if (unit === null) continue;

    if (NO_BOARD_NOTE_RE.test(rawOffice) || NO_BOARD_NOTE_RE.test(rawName)) {
      skippedNoBoard += 1;
      unread.push(`Saline County ${unit.name} (${unit.kind}): skipped no-board note`);
      continue;
    }

    for (let slot = 1; slot <= MAX_REP_SLOTS; slot += 1) {
      const rawRep = attrs[`repname${String(slot)}`];
      if (typeof rawRep !== 'string') continue;
      const trimmedRep = words(rawRep);
      if (trimmedRep === '') continue;

      if (NO_BOARD_NOTE_RE.test(trimmedRep)) {
        skippedNoBoard += 1;
        unread.push(`Saline County ${unit.name} (${unit.kind}): skipped no-board note`);
        continue;
      }

      if (isExplicitVacancyText(trimmedRep)) {
        unread.push(`Saline County ${unit.name} (${unit.kind}): vacant slot ${String(slot)}`);
        continue;
      }

      if (looksPersonal(trimmedRep)) {
        unread.push(`Saline County ${unit.name}: skipped contact-bearing entry`);
        continue;
      }

      const rep = parseSalineRepPost(trimmedRep);
      if (rep === null) {
        unread.push(`Saline County ${unit.name}: unparsed entry`);
        continue;
      }

      const office = resolveSalineOffice(unit, rep.post);
      if (office === null) {
        unread.push(`Saline County ${unit.name}: unrecognized or non-elected post`);
        continue;
      }

      const holder = holderName(rep.name);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(rep.name, holder)
      ) {
        unread.push(`Saline County ${unit.name}: unparsed person name`);
        continue;
      }

      // TRAP 1: Township clerks elected 3 Nov 2026 take office on 2027-01-11.
      // If the layer edit date predates 2027-01-11, stamp `termEnd: '2027-01-11'` and drop once
      // `readOn >= '2027-01-11'` so no outgoing clerk remains after 11 January.
      if (office.isTownshipClerk && isPreTurnoverLayer && isPastClerkTurnover) {
        droppedPreTurnoverClerks += 1;
        unread.push(
          `Saline County ${unit.name} Township Clerk: dropped pre-${KS_SALINE_CLERK_TURNOVER_DATE} clerk row (layer edit ${editDate ?? 'unknown'})`,
        );
        continue;
      }

      const termEnd =
        office.isTownshipClerk && isPreTurnoverLayer ? KS_SALINE_CLERK_TURNOVER_DATE : null;
      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${unit.kind}|${unit.name.toLowerCase()}|${office.officeTitle}|${unit.seat ?? ''}|${personId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const quoteParts = [
        `${unit.name} (Saline County)`,
        office.bodyName ?? office.officeTitle,
        office.officeTitle,
        office.role,
        holder.full,
        termEnd !== null ? `term ends ${termEnd}` : null,
        editDate !== null ? `edit ${editDate}` : null,
      ].filter((part): part is string => part !== null && part !== '');

      rows.push(
        directoryRow({
          directory: KS_SALINE_ARCGIS_OFFICIALS.key,
          unit: {
            state: 'KS',
            name: unit.name,
            kind: unit.kind,
            county: 'Saline County',
          },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          seat: unit.seat,
          holder,
          role: office.role,
          termEnd,
          selection: 'elected',
          sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf: editDate,
        }),
      );
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.kind ?? ''}|${a.unit.name}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.kind ?? ''}|${b.unit.name}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    skippedNoBoard,
    droppedPreTurnoverClerks,
    droppedContact: cleaned.droppedContact,
  };
}

async function streamJson(
  ctx: RunContext,
  url: string,
): Promise<
  | { readonly ok: true; readonly json: unknown }
  | { readonly ok: false; readonly formatError: true; readonly url: string }
  | {
      readonly ok: false;
      readonly formatError: false;
      readonly failure: ReturnType<typeof failureOf>;
    }
> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'KS',
      transientStream: true,
      maxBytes: MAX_JSON_BYTES,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_JSON_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return { ok: false, formatError: false, failure: failureOf(url, result) };
  }
  if (result.aborted || result.status !== 200) {
    return { ok: false, formatError: false, failure: { kind: 'fetch_error', url } };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return { ok: true, json: JSON.parse(new TextDecoder('utf-8').decode(merged)) };
  } catch {
    return { ok: false, formatError: true, url };
  }
}

/**
 * Reads Saline County, KS townships, small cities, Salina City Commission, and school districts
 * strictly in memory from the public Saline County ElectionGeography ArcGIS FeatureServer/2 layer.
 */
export async function readKsSalineArcgisOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = KS_SALINE_ARCGIS_OFFICIALS.key;
  let editDate: string | null = null;
  let documents = 0;

  const metaRes = await streamJson(ctx, KS_SALINE_ARCGIS_METADATA_URL);
  if (metaRes.ok) {
    documents += 1;
    editDate = parseSalineArcgisEditDate(metaRes.json);
  }

  const queryRes = await streamJson(ctx, KS_SALINE_ARCGIS_QUERY_URL);
  if (!queryRes.ok) {
    return queryRes.formatError
      ? { kind: 'format', directory, url: queryRes.url }
      : readFailure(directory, queryRes.failure);
  }
  documents += 1;

  const parsed = parseKsSalineArcgisOfficials(queryRes.json, {
    readOn: ctx.today,
    editDate,
    sourceUrl: KS_SALINE_ARCGIS_LAYER_URL,
  });

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, documents, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
