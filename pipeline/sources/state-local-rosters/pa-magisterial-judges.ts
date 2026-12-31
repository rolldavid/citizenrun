// Pennsylvania Magisterial District Judges from the Unified Judicial System of Pennsylvania
// JSON directory endpoint (`www.pacourts.us/api/judgeView?searchText=&judgeType=3&...`).
//
// Streams strictly in memory (`transientStream: true`) and reads only non-contact judicial
// identity fields (`magisterialDistrict`, `judicialDistrict`, `countyName`, `judgeType`, `title`,
// `fullName`, `firstName`, `middleName`, `lastName`, `lastNameSuffix`). Every address, city,
// zip, phone, fax, email, map URL, and coordinate field is dropped immediately on parse.
// Maps all 66 non-Philadelphia counties (including the seven two-county judicial districts under
// 42 Pa.C.S. § 901), skips Vacant/Senior/Retired entries, and deduplicates by magisterial district
// so duplicate rows (e.g., a vacant row alongside a sitting judge) never exceed county seat counts.
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  isBlockedJudgeText,
  normalizeCasing,
  parseJudgeName,
} from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['pa-magisterial-district-judges'] as const;

export const PA_MDJ_URL =
  'https://www.pacourts.us/api/judgeView?searchText=&judgeType=3&searchType=1&take=600&skip=0&hasMore=true';

export const PA_MDJ: DirectorySource = {
  key: 'pa-magisterial-district-judges',
  state: 'PA',
  name: 'Unified Judicial System of Pennsylvania Magisterial District Judges Directory',
  publisher: 'Unified Judicial System of Pennsylvania',
  url: PA_MDJ_URL,
  hosts: ['www.pacourts.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'holder', 'seat', 'selection'],
  notes:
    'Official PA Courts JSON directory of sitting Pennsylvania Magisterial District Judges across all 66 non-Philadelphia counties, including the seven two-county judicial districts. Streams in memory and drops all address, phone, fax, email, and coordinate fields immediately on parse.',
};

const MAX_BYTES = 2_000_000;
const PAGE_SIZE = 600;
const MAX_PAGES = 3;
const IsoDateSchema = z.iso.date();

/**
 * The 59 Pennsylvania judicial districts that elect Magisterial District Judges (all 66 counties
 * outside Philadelphia, which has Municipal Court under Pa. Const. art. V, §§ 6-7 and 42 Pa.C.S.
 * §§ 901, 1501).
 */
const JUDICIAL_DISTRICT_COUNTIES: Readonly<Record<string, readonly string[]>> = {
  '02': ['Lancaster'],
  '03': ['Northampton'],
  '04': ['Tioga'],
  '05': ['Allegheny'],
  '06': ['Erie'],
  '07': ['Bucks'],
  '08': ['Northumberland'],
  '09': ['Cumberland'],
  '10': ['Westmoreland'],
  '11': ['Luzerne'],
  '12': ['Dauphin'],
  '13': ['Greene'],
  '14': ['Fayette'],
  '15': ['Chester'],
  '16': ['Somerset'],
  '17': ['Snyder', 'Union'],
  '18': ['Clarion'],
  '19': ['York'],
  '20': ['Huntingdon'],
  '21': ['Schuylkill'],
  '22': ['Wayne'],
  '23': ['Berks'],
  '24': ['Blair'],
  '25': ['Clinton'],
  '26': ['Columbia', 'Montour'],
  '27': ['Washington'],
  '28': ['Venango'],
  '29': ['Lycoming'],
  '30': ['Crawford'],
  '31': ['Lehigh'],
  '32': ['Delaware'],
  '33': ['Armstrong'],
  '34': ['Susquehanna'],
  '35': ['Mercer'],
  '36': ['Beaver'],
  '37': ['Forest', 'Warren'],
  '38': ['Montgomery'],
  '39': ['Franklin', 'Fulton'],
  '40': ['Indiana'],
  '41': ['Juniata', 'Perry'],
  '42': ['Bradford'],
  '43': ['Monroe'],
  '44': ['Sullivan', 'Wyoming'],
  '45': ['Lackawanna'],
  '46': ['Clearfield'],
  '47': ['Cambria'],
  '48': ['McKean'],
  '49': ['Centre'],
  '50': ['Butler'],
  '51': ['Adams'],
  '52': ['Lebanon'],
  '53': ['Lawrence'],
  '54': ['Jefferson'],
  '55': ['Potter'],
  '56': ['Carbon'],
  '57': ['Bedford'],
  '58': ['Mifflin'],
  '59': ['Cameron', 'Elk'],
  '60': ['Pike'],
};

const MDJ_CODE_RE = /^(\d{2})-\d-\d{2}$/u;
const LEADING_HONORABLE_RE = /^(?:(?:The\s+)?Hon(?:orable)?\.?\s+)+/iu;
const FUSED_PARTICLE_TOKEN_RE =
  /^(?:da|de|del|della|di|du|la|le|mac|mc|van|von)[\p{Lu}][\p{L}'’.-]*$/u;
const STANDARD_NAME_TOKEN_RE =
  /^(?:[\p{Lu}][\p{L}'’.-]*|[\p{Lu}]\.|(?:de|del|della|der|di|du|da|das|dos|el|la|las|le|los|van|von|st\.?|ter|ten|y|bin|ibn|al|mac)|(?:d|l)['’][\p{Lu}][\p{L}'’.-]*|(?:al|el)-[\p{Lu}][\p{L}'’.-]*)$/u;

// Allowlist-only schemas: Zod object schemas strip every non-listed field (addresses, city, state,
// zipCode, phone, phoneExtension, fax, email, googleMapsUrl, latitude, longitude, distance, etc.)
// immediately during JSON parsing.
const PaMdjJudgeSchema = z.object({
  judgeType: z.string().nullable().optional(),
  fullName: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  firstName: z.string().nullable().optional(),
  middleName: z.string().nullable().optional(),
  lastName: z.string().nullable().optional(),
  lastNameSuffix: z.string().nullable().optional(),
  judicialDistrict: z.string().nullable().optional(),
  countyName: z.string().nullable().optional(),
  magisterialDistrict: z.string().nullable().optional(),
});

const PaMdjEntrySchema = z.object({
  judge: PaMdjJudgeSchema.nullable().optional(),
});

const PaMdjResponseSchema = z.object({
  nextLinkParams: z
    .object({
      skip: z.number().int().nonnegative().optional(),
      take: z.number().int().positive().optional(),
      hasMore: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  judges: z.array(PaMdjEntrySchema),
});

type SafePaMdjRecord = z.infer<typeof PaMdjJudgeSchema>;

function resolveCountyUnitName(
  districtCode: string,
  rawCounty: string | null | undefined,
): string | null {
  const allowed = JUDICIAL_DISTRICT_COUNTIES[districtCode];
  if (!allowed) return null;
  const cleaned = words(rawCounty ?? '').replace(/\s+County$/iu, '');
  if (cleaned === '') {
    const sole = allowed[0];
    return allowed.length === 1 && sole !== undefined ? `${sole} County` : null;
  }
  const matched = allowed.find((candidate) => candidate.toLowerCase() === cleaned.toLowerCase());
  return matched ? `${matched} County` : null;
}

function parseMdjHolderName(record: SafePaMdjRecord): HolderName | null {
  const rawFull = words(record.fullName ?? '');
  const rawFirst = words(record.firstName ?? '');
  const rawMiddle = words(record.middleName ?? '');
  const rawLast = words(record.lastName ?? '');
  const rawSuffix = words(record.lastNameSuffix ?? '');

  if (
    (rawFull !== '' && isBlockedJudgeText(rawFull)) ||
    (rawFirst !== '' && isBlockedJudgeText(rawFirst)) ||
    (rawLast !== '' && isBlockedJudgeText(rawLast))
  ) {
    return null;
  }

  const candidate =
    rawFull !== ''
      ? rawFull
      : words([rawFirst, rawMiddle, rawLast, rawSuffix].filter(Boolean).join(' '));
  if (candidate === '') return null;

  const parsed = parseJudgeName(candidate);
  if (parsed !== null) return parsed;

  // Fallback for valid mixed-case fused-particle surnames (e.g., `Anthony diFrancesca`) that
  // `parseName` handles directly while `holderName`'s generic token regex rejects lowercase starts.
  const stripped = words(candidate.replace(LEADING_HONORABLE_RE, ''));
  if (
    stripped === '' ||
    /\d/u.test(stripped) ||
    isBlockedJudgeText(stripped) ||
    looksPersonal(stripped)
  ) {
    return null;
  }
  const normalized = normalizeCasing(stripped).replace(/([A-Z]\.)([A-Z]\.)/gu, '$1 $2');
  const tokens = normalized.split(' ');
  if (tokens.length < 2 || tokens.length > 7) return null;
  const allTokensValid = tokens.every((token) => {
    const clean = token.replace(/,$/u, '');
    return STANDARD_NAME_TOKEN_RE.test(clean) || FUSED_PARTICLE_TOKEN_RE.test(clean);
  });
  if (!allTokensValid) return null;

  const parts = parseName(normalized, 'first_last');
  if (
    parts.first === null ||
    parts.last === null ||
    hasUnsafeComma(normalized, parts) ||
    !nameKey(parts.first, parts.last)
  ) {
    return null;
  }
  return { full: normalized, ...parts };
}

function parsePaMdjRecords(
  records: readonly SafePaMdjRecord[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly districts: number;
  readonly counties: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  if (records.length === 0) return null;

  const seenDistricts = new Set<string>();
  const byDistrict = new Map<
    string,
    | { readonly kind: 'row'; readonly personKey: string; readonly row: DirectoryRow }
    | { readonly kind: 'conflict' }
  >();
  const unread: string[] = [];

  for (const record of records) {
    const code = words(record.magisterialDistrict ?? '');
    const codeMatch = MDJ_CODE_RE.exec(code);
    if (codeMatch === null) continue;
    const districtCode = codeMatch[1] ?? '';

    const declaredDistrict = words(record.judicialDistrict ?? '').padStart(2, '0');
    if (declaredDistrict !== '00' && declaredDistrict !== districtCode) {
      unread.push(`${code} | mismatched judicial district`);
      continue;
    }

    const judgeType = words(record.judgeType ?? '');
    if (
      judgeType !== '' &&
      (isBlockedJudgeText(judgeType) || judgeType.toLowerCase() !== 'magisterial district judges')
    ) {
      continue;
    }
    const title = words(record.title ?? '');
    if (title !== '' && isBlockedJudgeText(title)) continue;

    const countyName = resolveCountyUnitName(districtCode, record.countyName);
    if (countyName === null) {
      unread.push(`${code} | unrecognized county`);
      continue;
    }
    seenDistricts.add(code);

    const rawFull = words(record.fullName ?? '');
    const rawLast = words(record.lastName ?? '');
    if (
      (rawFull === '' && rawLast === '') ||
      isBlockedJudgeText(rawFull) ||
      isBlockedJudgeText(rawLast)
    ) {
      continue;
    }

    const holder = parseMdjHolderName(record);
    if (holder === null || holder.first === null || holder.last === null) {
      unread.push(`${code} | unreadable judge entry`);
      continue;
    }

    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) {
      unread.push(`${code} | unreadable judge entry`);
      continue;
    }

    const existing = byDistrict.get(code);
    if (existing !== undefined) {
      if (existing.kind === 'row' && existing.personKey === personKey) continue;
      if (existing.kind !== 'conflict') {
        unread.push(`${code} | duplicate sitting judges in district`);
        byDistrict.set(code, { kind: 'conflict' });
      }
      continue;
    }

    const officeTitle = `${countyName} Magisterial District Judge`;
    byDistrict.set(code, {
      kind: 'row',
      personKey,
      row: directoryRow({
        directory: PA_MDJ.key,
        unit: { state: 'PA', name: countyName, kind: 'county', county: null },
        officeTitle,
        seat: `District ${code}`,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} (${code}) | ${holder.full}`,
        readOn: source.readOn,
      }),
    });
  }

  const rows: DirectoryRow[] = [];
  const counties = new Set<string>();
  for (const entry of byDistrict.values()) {
    if (entry.kind !== 'row') continue;
    rows.push(entry.row);
    counties.add(entry.row.unit.name);
  }
  if (rows.length === 0) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return {
    rows,
    unread: withoutContact(unread),
    districts: seenDistricts.size,
    counties: counties.size,
  };
}

/** Parses one PA Courts `judgeView` JSON response into `DirectoryRow` records, dropping all PII. */
export function parsePaMdjJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly districts: number;
  readonly counties: number;
  readonly hasMore: boolean;
  readonly nextSkip: number | null;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const payload = PaMdjResponseSchema.safeParse(raw);
  if (!payload.success) return null;

  const records: SafePaMdjRecord[] = [];
  for (const item of payload.data.judges) {
    if (item.judge) records.push(item.judge);
  }
  const parsed = parsePaMdjRecords(records, source);
  if (parsed === null) return null;

  const hasMore = payload.data.nextLinkParams?.hasMore === true;
  const nextSkip =
    typeof payload.data.nextLinkParams?.skip === 'number' ? payload.data.nextLinkParams.skip : null;
  return { ...parsed, hasMore, nextSkip };
}

function paMdjPageUrl(skip: number): string {
  return `https://www.pacourts.us/api/judgeView?searchText=&judgeType=3&searchType=1&take=${String(PAGE_SIZE)}&skip=${String(skip)}&hasMore=true`;
}

async function streamJsonPage(
  ctx: RunContext,
  url: string,
): Promise<
  | {
      readonly kind: 'ok';
      readonly finalUrl: string;
      readonly payload: z.infer<typeof PaMdjResponseSchema>;
    }
  | { readonly kind: 'failure'; readonly read: DirectoryRead }
> {
  const directory = PA_MDJ.key;
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      state: 'PA',
      class: 'adapter',
      maxBytes: MAX_BYTES,
      headers: { Accept: 'application/json' },
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') {
    return { kind: 'failure', read: readFailure(directory, failureOf(url, res)) };
  }
  if (res.status !== 200 || res.aborted) {
    return { kind: 'failure', read: { kind: 'fetch_error', directory, url: res.finalUrl } };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return { kind: 'failure', read: { kind: 'format', directory, url: res.finalUrl } };
  }
  const parsed = PaMdjResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return { kind: 'failure', read: { kind: 'format', directory, url: res.finalUrl } };
  }
  return { kind: 'ok', finalUrl: res.finalUrl, payload: parsed.data };
}

/** Reads the PA Magisterial District Judges JSON API strictly in memory (`transientStream: true`). */
export async function readPaMdj(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_MDJ.key;
  const records: SafePaMdjRecord[] = [];
  let skip = 0;
  let documents = 0;
  let finalUrl = PA_MDJ_URL;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = page === 0 ? PA_MDJ_URL : paMdjPageUrl(skip);
    const fetched = await streamJsonPage(ctx, url);
    if (fetched.kind !== 'ok') return fetched.read;
    documents += 1;
    if (page === 0) finalUrl = fetched.finalUrl;

    for (const item of fetched.payload.judges) {
      if (item.judge) records.push(item.judge);
    }

    const next = fetched.payload.nextLinkParams;
    if (next?.hasMore !== true) break;
    const nextSkip =
      typeof next.skip === 'number' && next.skip > skip ? next.skip : skip + PAGE_SIZE;
    skip = nextSkip;
  }

  const parsed = parsePaMdjRecords(records, {
    sourceUrl: finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 400 || parsed.counties < 60) {
    return { kind: 'format', directory, url: finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
