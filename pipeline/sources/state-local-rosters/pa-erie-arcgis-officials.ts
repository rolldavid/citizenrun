// Erie County, Pennsylvania ArcGIS municipal, township, borough, and constable officials reader
// (`pa-erie-arcgis-officials`): reads elected municipal officials (council, supervisors, mayor,
// auditors, tax collectors) and constables from the public Erie County ElectionGeography ArcGIS
// FeatureServer/2 layer while explicitly skipping school boards (already owned by
// `pa-erie-school-directors.ts`).
//
// Privacy & accuracy guards:
// - Requests strictly district, office, representative name (`repname1`..`repname9`), and
//   election-year (`electyr1`..`electyr9`) fields with `returnGeometry=false` and streams strictly
//   in memory (`transientStream: true`) so email, phone, and address fields are never fetched.
// - Skips all school board / school director rows so `pa-erie-school-directors.ts` is never duplicated.
// - Uses `electyr1..9` as the year of the next vote (`termEnd`), drops expired terms, and attaches
//   `county: 'Erie County'` on every emitted row.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { isTermCurrentForElection } from '../../stages/local/roster-retention.ts';
import { isPaMunicipalLabelWinner } from '../state-results/contest-maps/pa.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isTermEndBeyondReaderFloor,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['pa-erie-arcgis-officials'] as const;

export const PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL =
  'https://services8.arcgis.com/15sffEBrvVwNdaNA/arcgis/rest/services/ElectionGeography_public_38611594b4cf42ab8961883f0b8d1282/FeatureServer/2';

export const PA_ERIE_ARCGIS_OFFICIALS_METADATA_URL = `${PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL}?f=json`;

/**
 * Explicitly requests ONLY office, district, `repname1`..`repname9`, and `electyr1`..`electyr9`
 * fields so email, phone, and street-address columns are never sent over the wire.
 */
export const PA_ERIE_ARCGIS_OFFICIALS_OUT_FIELDS = [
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
  'repname9',
  'electyr1',
  'electyr2',
  'electyr3',
  'electyr4',
  'electyr5',
  'electyr6',
  'electyr7',
  'electyr8',
  'electyr9',
] as const;

export const PA_ERIE_ARCGIS_OFFICIALS_QUERY_URL = `${PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL}/query?where=1%3D1&outFields=${PA_ERIE_ARCGIS_OFFICIALS_OUT_FIELDS.join(',')}&returnGeometry=false&f=json`;

/** Last Pennsylvania odd-year municipal election date used to filter already-expired `electyr` rows. */
const PA_LAST_MUNICIPAL_ELECTION = '2025-11-04';

export const PA_ERIE_ARCGIS_OFFICIALS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Erie County Election Geography Municipal & Constable Officials Table',
  publisher: 'Erie County Department of Planning and GIS',
  url: PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL,
  hosts: ['services8.arcgis.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: null,
    sentence:
      'Public Erie County ArcGIS FeatureServer table of municipal, township, borough, and constable officials; requests strictly district, name, and election-year fields in memory.',
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'termEnd', 'selection', 'asOf'],
  notes:
    'Streams the Erie County ElectionGeography FeatureServer/2 layer in memory with strict outFields to extract municipal/township/borough officials and constables while skipping school boards (handled by pa-erie-school-directors) and expired election-year rows.',
};

const MAX_JSON_BYTES = 5_000_000;
const MAX_REP_SLOTS = 9;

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

const SCHOOL_OFFICE_RE = /\bschool\s+(?:board|director|district)\b/iu;

const NON_MUNICIPAL_OFFICE_RE =
  /\b(?:u\.?\s*s\.?\s*(?:senat|rep|house|congress)|united\s+states|governor|state\s+(?:senat|rep|house)|pa\s+(?:senat|house|rep)|congressional|county\s+(?:council|executive|controller|coroner|sheriff|clerk|treasurer|district\s+attorney)|magisterial|common\s+pleas|judge\s+of\s+elections?|inspector\s+of\s+elections?|deputy\s+constable)\b/iu;

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|open\s+seat|unfilled|tbd|tba|none|n\/a|unknown|interim|solicitor|manager|secretary)\b/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

const TRAILING_ROLE_RE =
  /\s*(?:[-–—,/]\s*|\s*\()(president|vice[- ]?president|chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|mayor|pro\s+tem|supervisor|council\s*member|constable|auditor|tax\s+collector)\)?$/iu;

const ERIE_CITIES: ReadonlySet<string> = new Set(['corry', 'erie']);

const ERIE_BOROUGHS: ReadonlySet<string> = new Set([
  'albion',
  'cranesville',
  'edinboro',
  'elgin',
  'girard',
  'lake city',
  'mckean',
  'mill village',
  'north east',
  'platea',
  'union city',
  'waterford',
  'wattsburg',
  'wesleyville',
]);

const ERIE_TOWNSHIPS: ReadonlySet<string> = new Set([
  'amity',
  'concord',
  'conneaut',
  'elk creek',
  'fairview',
  'franklin',
  'girard',
  'greene',
  'greenfield',
  'harborcreek',
  'lawrence park',
  'leboeuf',
  'mckean',
  'millcreek',
  'north east',
  'springfield',
  'summit',
  'union',
  'venango',
  'washington',
  'waterford',
  'wayne',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses `editingInfo.dataLastEditDate` or `editingInfo.lastEditDate` into ISO `YYYY-MM-DD`. */
export function parsePaErieOfficialsEditDate(metadataJson: unknown): string | null {
  const parsed = ArcgisMetadataSchema.safeParse(metadataJson);
  if (!parsed.success) return null;
  const epochMs =
    parsed.data.editingInfo?.dataLastEditDate ?? parsed.data.editingInfo?.lastEditDate ?? null;
  if (epochMs === null || !Number.isFinite(epochMs) || epochMs <= 0) return null;
  const d = new Date(epochMs);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function parseElectionYear(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw)) {
    return raw >= 2020 && raw <= 2040 ? raw : null;
  }
  if (typeof raw === 'string') {
    const m = /\b(20[2-4]\d)\b/u.exec(raw.trim());
    if (m?.[1] !== undefined) {
      const year = Number(m[1]);
      return year >= 2020 && year <= 2040 ? year : null;
    }
  }
  return null;
}

type MunicipalUnit = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly seat: string | null;
};

function parseErieMunicipalUnit(rawName: string, rawOffice: string): MunicipalUnit | null {
  let text = words(rawName);
  if (text === '') return null;

  let seat: string | null = null;
  const wardMatch =
    /\b(?:ward\s*(\d+[a-z]?)|(\d+)(?:st|nd|rd|th)?\s+ward|district\s*(\d+[a-z]?))\b/iu.exec(text);
  if (wardMatch !== null) {
    if (wardMatch[1] !== undefined) seat = `Ward ${wardMatch[1]}`;
    else if (wardMatch[2] !== undefined) seat = `Ward ${wardMatch[2]}`;
    else if (wardMatch[3] !== undefined) seat = `District ${wardMatch[3]}`;
    text = words(text.replace(wardMatch[0], ' ').replace(/[-–—,]+\s*$/u, ''));
  }

  let kind: DirectoryUnitKind | null = null;
  const prefixMatch = /^(city|borough|township)\s+of\s+(.+)$/iu.exec(text);
  if (prefixMatch?.[1] !== undefined && prefixMatch[2] !== undefined) {
    kind = prefixMatch[1].toLowerCase() as DirectoryUnitKind;
    text = words(prefixMatch[2]);
  } else {
    const suffixMatch = /^(.+?)\s+(city|borough|boro\.?|township|twp\.?)$/iu.exec(text);
    if (suffixMatch?.[1] !== undefined && suffixMatch[2] !== undefined) {
      const k = suffixMatch[2].toLowerCase();
      kind = k.startsWith('t') ? 'township' : k.startsWith('b') ? 'borough' : 'city';
      text = words(suffixMatch[1]);
    }
  }

  const lower = text.toLowerCase();
  if (kind === null) {
    const officeLower = rawOffice.toLowerCase();
    if (/\btownship\b|\bsupervisor\b/iu.test(officeLower) && ERIE_TOWNSHIPS.has(lower)) {
      kind = 'township';
    } else if (/\bborough\b/iu.test(officeLower) && ERIE_BOROUGHS.has(lower)) {
      kind = 'borough';
    } else if (/\bcity\b/iu.test(officeLower) && ERIE_CITIES.has(lower)) {
      kind = 'city';
    } else if (ERIE_CITIES.has(lower)) {
      kind = 'city';
    } else if (ERIE_BOROUGHS.has(lower) && !ERIE_TOWNSHIPS.has(lower)) {
      kind = 'borough';
    } else if (ERIE_TOWNSHIPS.has(lower) && !ERIE_BOROUGHS.has(lower)) {
      kind = 'township';
    } else {
      return null;
    }
  }

  const canonicalName = text.replace(/\bLeboeuf\b/iu, 'LeBoeuf').replace(/\bMckean\b/iu, 'McKean');
  return { name: canonicalName, kind, seat };
}

type OfficeClassification = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
};

function classifyErieMunicipalOffice(
  rawOffice: string,
  unitKind: DirectoryUnitKind,
): OfficeClassification | null {
  const text = words(rawOffice);
  if (text === '') return null;
  if (SCHOOL_OFFICE_RE.test(text) || NON_MUNICIPAL_OFFICE_RE.test(text)) return null;

  if (/\bconstables?\b/iu.test(text)) {
    return { officeTitle: 'Constable', bodyName: null };
  }
  if (/\btax\s+collectors?\b/iu.test(text)) {
    return { officeTitle: 'Tax Collector', bodyName: null };
  }
  if (/\bauditors?\b/iu.test(text)) {
    return {
      officeTitle: 'Auditor',
      bodyName: unitKind === 'township' ? 'Board of Auditors' : null,
    };
  }
  if (/\bmayor\b/iu.test(text)) {
    return { officeTitle: 'Mayor', bodyName: null };
  }
  if (/\bsupervisors?\b/iu.test(text)) {
    return { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' };
  }
  if (/\bcommissioners?\b/iu.test(text) && unitKind === 'township') {
    return { officeTitle: 'Commissioner', bodyName: 'Board of Commissioners' };
  }
  if (/\bcouncil\b/iu.test(text)) {
    const bodyName =
      unitKind === 'city'
        ? 'City Council'
        : unitKind === 'borough'
          ? 'Borough Council'
          : 'Township Council';
    return { officeTitle: 'Councilmember', bodyName };
  }
  return null;
}

function cleanRepWithRole(raw: string): { readonly name: string; readonly role: string | null } {
  const trimmed = words(raw);
  let role: string | null = null;
  let name = trimmed;
  const roleMatch = TRAILING_ROLE_RE.exec(name);
  if (roleMatch?.[1] !== undefined) {
    const matchedRole = words(roleMatch[1]);
    if (
      /^(?:president|vice[- ]?president|chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|pro\s+tem)$/iu.test(
        matchedRole,
      )
    ) {
      role = matchedRole;
    }
    name = words(name.slice(0, roleMatch.index));
  }
  name = words(name.replace(HONORIFIC_RE, ''));
  return { name, role };
}

export type ParsePaErieArcgisOfficialsResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedSchoolRows: number;
  readonly droppedExpired: number;
  readonly droppedContact: number;
};

/**
 * Parses Erie County ElectionGeography FeatureServer/2 features into county-qualified
 * municipal/township/borough official and constable `DirectoryRow` records, skipping school
 * boards (owned by `pa-erie-school-directors.ts`) and expired election-year rows.
 */
export function parsePaErieArcgisOfficials(
  queryJson: unknown,
  opts: {
    readonly readOn: string;
    readonly editDate?: string | null;
    readonly sourceUrl?: string;
  },
): ParsePaErieArcgisOfficialsResult {
  const parsed = ArcgisQuerySchema.safeParse(queryJson);
  if (!parsed.success || parsed.data.features === undefined) {
    return {
      rows: [],
      unread: ['Erie County ArcGIS municipal officials payload invalid'],
      skippedSchoolRows: 0,
      droppedExpired: 0,
      droppedContact: 0,
    };
  }

  const sourceUrl = opts.sourceUrl ?? PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL;
  const editDate = opts.editDate ?? null;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let skippedSchoolRows = 0;
  let droppedExpired = 0;

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    if (attrs === undefined) continue;

    const rawOffice =
      typeof attrs['electedoffice'] === 'string' ? words(attrs['electedoffice']) : '';
    const rawName = typeof attrs['name'] === 'string' ? words(attrs['name']) : '';
    const combinedLabel = `${rawOffice} ${rawName}`.trim();

    if (SCHOOL_OFFICE_RE.test(combinedLabel)) {
      skippedSchoolRows += 1;
      continue;
    }
    if (NON_MUNICIPAL_OFFICE_RE.test(combinedLabel)) continue;

    const unit = parseErieMunicipalUnit(rawName, rawOffice);
    if (unit === null) continue;

    const office = classifyErieMunicipalOffice(rawOffice, unit.kind);
    if (office === null) continue;

    for (let slot = 1; slot <= MAX_REP_SLOTS; slot += 1) {
      const rawRep = attrs[`repname${String(slot)}`];
      if (typeof rawRep !== 'string') continue;
      const trimmedRep = words(rawRep);
      if (trimmedRep === '') continue;

      if (isExplicitVacancyText(trimmedRep) || VACANT_OR_PLACEHOLDER_RE.test(trimmedRep)) {
        if (isExplicitVacancyText(trimmedRep)) {
          unread.push(`Erie County ${unit.name} (${unit.kind}) ${office.officeTitle}: vacant`);
        }
        continue;
      }

      const { name: cleanedRep, role } = cleanRepWithRole(trimmedRep);
      if (cleanedRep === '' || looksPersonal(cleanedRep) || isPaMunicipalLabelWinner(cleanedRep)) {
        unread.push(`Erie County ArcGIS skipped non-person/contact label in ${unit.name}`);
        continue;
      }

      const holder = holderName(cleanedRep);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedRep, holder)
      ) {
        unread.push(`Erie County ArcGIS unparsed name in ${unit.name}`);
        continue;
      }

      const nextVoteYear = parseElectionYear(attrs[`electyr${String(slot)}`]);
      const termEnd = nextVoteYear !== null ? String(nextVoteYear) : null;
      if (
        termEnd !== null &&
        (isTermEndBeyondReaderFloor(termEnd, opts.readOn) ||
          !isTermCurrentForElection(termEnd, PA_LAST_MUNICIPAL_ELECTION, opts.readOn))
      ) {
        droppedExpired += 1;
        unread.push(
          `Erie County ArcGIS expired ${office.officeTitle} term ending ${termEnd} in ${unit.name} (${unit.kind})`,
        );
        continue;
      }

      const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
      const dedupeKey = `${unit.kind}|${unit.name.toLowerCase()}|${office.officeTitle}|${unit.seat ?? ''}|${personId}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const quoteParts = [
        `${unit.name} ${unit.kind} (Erie County)`,
        office.officeTitle,
        unit.seat,
        role,
        holder.full,
        termEnd !== null ? `next vote ${termEnd}` : null,
        editDate !== null ? `edit ${editDate}` : null,
      ].filter((part): part is string => part !== null && part !== '');

      rows.push(
        directoryRow({
          directory: PA_ERIE_ARCGIS_OFFICIALS.key,
          unit: {
            state: 'PA',
            name: unit.name,
            kind: unit.kind,
            county: 'Erie County',
          },
          officeTitle: office.officeTitle,
          bodyName: office.bodyName,
          seat: unit.seat,
          holder,
          role,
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
      `${a.unit.kind ?? ''}|${a.unit.name}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.kind ?? ''}|${b.unit.name}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    skippedSchoolRows,
    droppedExpired,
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
      state: 'PA',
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
 * Reads Erie County municipal, township, borough, and constable officials from the public Erie
 * County ArcGIS ElectionGeography FeatureServer/2 layer strictly in memory.
 */
export async function readPaErieArcgisOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_ERIE_ARCGIS_OFFICIALS.key;
  let editDate: string | null = null;
  let documents = 0;

  const metaRes = await streamJson(ctx, PA_ERIE_ARCGIS_OFFICIALS_METADATA_URL);
  if (metaRes.ok) {
    documents += 1;
    editDate = parsePaErieOfficialsEditDate(metaRes.json);
  }

  const queryRes = await streamJson(ctx, PA_ERIE_ARCGIS_OFFICIALS_QUERY_URL);
  if (!queryRes.ok) {
    return queryRes.formatError
      ? { kind: 'format', directory, url: queryRes.url }
      : readFailure(directory, queryRes.failure);
  }
  documents += 1;

  const parsed = parsePaErieArcgisOfficials(queryRes.json, {
    readOn: ctx.today,
    editDate,
    sourceUrl: PA_ERIE_ARCGIS_OFFICIALS_LAYER_URL,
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
