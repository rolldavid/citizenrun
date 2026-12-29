// NJ Department of Community Affairs Mayors Directory (`gkt3-i954`).
//
// Reads only public municipal office columns in memory (never contact columns) and validates each
// four-year borough mayor row individually rather than pinning a static cohort or snapshot digest.
// Because the state directory carries stale placeholder term-end dates (such as 2026-12-31) on
// many boroughs whose last regular election was in 2023-2025, term ends are corroborated against
// the NJ ELEC state finance register: when the register shows a single regular mayor contest in
// the active four-year window, the register governs and mismatches are logged; when the register
// is unavailable, ambiguous, or held, term_end is left null ("term end not known yet") so no
// sitting mayor is ever ended on the state list's printed date alone.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  NJ_COUNCIL_SELECTED_MAYOR_BOROUGHS,
  NJ_COUNTIES,
  readNjElecCycles,
  readStoredNjElecCycles,
  resolveNjMayorTermFromRegister,
  writeStoredNjElecCycles,
} from './nj-elec-cycles.ts';
import type { NjElecCycleRegister, NjRegularElectionType } from './nj-elec-cycles.ts';
import {
  acceptEdition,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type FetchFailure,
} from './types.ts';

export const NJ_DCA = 'nj-dca-mayors';
export const NJ_URL = 'https://data.nj.gov/Government-Finance/NJ-Mayors-Directory/gkt3-i954';
export const NJ_AS_OF = '2026-07-21';

const metadata = 'https://data.nj.gov/api/views/gkt3-i954.json';
const exportUrl =
  'https://data.nj.gov/resource/gkt3-i954.json?$select=dlgs_muni_code,muni_name,county,state,mayor_name,term_start,term_end,form&$limit=1000';

const MIN_MUNICIPALITIES = 500;
const MIN_EDITION_DAY = NJ_AS_OF;

const ELEC_QUOTE_TAG = /^ELEC (20\d\d) (GENERAL|MUNICIPAL - MAY)$/u;

export const njPeriod = (today: string) => today >= '2026-12-20' && today < '2030-01-01';
/** Active cohort window plus the 60-day post-term-end hold window for saved rows. */
export function njHoldPeriod(today: string, holdDays = 60): boolean {
  if (njPeriod(today)) return true;
  if (today < '2026-12-20') return false;
  const elapsed =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse('2029-12-31T00:00:00.000Z')) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const fields = z.strictObject({
  dlgs_muni_code: z.string().regex(/^\d{3,4}$/u),
  muni_name: z.string(),
  county: z.string(),
  state: z.string(),
  mayor_name: z.string().optional(),
  term_start: z.string().optional(),
  term_end: z.string().optional(),
  form: z.string().optional(),
});
export type NjMayorTermOverride = {
  readonly code: string;
  readonly municipality: string;
  readonly county: string;
  readonly dcaTermEnd: string;
  readonly registerTermEnd: string;
  readonly electionYear: number;
  readonly electionType: NjRegularElectionType;
};

export type BoroughFactOptions = {
  readonly asOf?: string | undefined;
  readonly register?: NjElecCycleRegister | null | undefined;
  readonly onTermOverride?: ((event: NjMayorTermOverride) => void) | undefined;
  readonly holdDays?: number | undefined;
};

/**
 * True when an NJ DCA mayor quote carries the NJ ELEC register corroboration segment, meaning
 * `term_end` was verified against the finance register rather than taken from DCA alone.
 */
export function isNjDcaTermCorroborated(quote: string): boolean {
  const parts = quote.split(' … ');
  return parts.length === 7 && ELEC_QUOTE_TAG.test(parts[6] ?? '');
}

/**
 * Computes the expected term-end date from an ELEC corroboration tag (`ELEC <YEAR> <TYPE>`)
 * relative to the directory snapshot date `asOf`.
 */
export function corroboratedNjMayorTermEnd(
  tag: string,
  asOf: string,
  termYears = 4,
): string | null {
  const match = ELEC_QUOTE_TAG.exec(tag);
  if (match?.[1] === undefined || match[2] === undefined) return null;
  const electionYear = Number(match[1]);
  const electionType = match[2] as NjRegularElectionType;
  if (electionType === 'MUNICIPAL - MAY') {
    const marker = `${String(electionYear)}-05-01`;
    return asOf < marker
      ? `${String(electionYear)}-06-30`
      : `${String(electionYear + termYears)}-06-30`;
  }
  const marker = `${String(electionYear)}-11-01`;
  return asOf < marker
    ? `${String(electionYear)}-12-31`
    : `${String(electionYear + termYears)}-12-31`;
}

function normalizeMayorName(raw: string): string {
  // Insert missing space after a middle initial period (`Robert H.Conley` -> `Robert H. Conley`).
  return words(raw).replace(/(?<=\b[A-Z]\.)(?=[A-Z])/gu, ' ');
}

export function boroughFact(
  parts: readonly string[],
  day: string,
  options: BoroughFactOptions = {},
) {
  const inPeriod =
    options.holdDays !== undefined ? njHoldPeriod(day, options.holdDays) : njPeriod(day);
  if ((parts.length !== 6 && parts.length !== 7) || !inPeriod) return null;
  const [code, municipality, county, rawName, start, printedEnd, elecTag] = parts;
  if (!code || !municipality || !county || !rawName || !start || !printedEnd) return null;
  if (parts.length === 7 && (!elecTag || !ELEC_QUOTE_TAG.test(elecTag))) return null;

  const asOf = options.asOf ?? NJ_AS_OF;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(asOf) || asOf < MIN_EDITION_DAY || asOf > day) return null;
  const index = Math.floor(Number(code) / 100);
  if (
    !/^\d{3,4}$/u.test(code) ||
    NJ_COUNTIES[index - 1] !== county ||
    !/^[\p{L}.'’ -]+ Borough$/u.test(municipality) ||
    NJ_COUNCIL_SELECTED_MAYOR_BOROUGHS.has(municipality.toLowerCase()) ||
    /\b(?:vacant|acting|elect|deputy|interim|former|mayor|vacancy|unknown)\b/iu.test(rawName)
  ) {
    return null;
  }

  if (
    !/^20\d\d-01-01$/u.test(start) ||
    !/^20\d\d-12-31$/u.test(printedEnd) ||
    Number(printedEnd.slice(0, 4)) - Number(start.slice(0, 4)) !== 3 ||
    start > asOf
  ) {
    return null;
  }

  const normalizedName = normalizeMayorName(rawName);
  const holder = holderName(normalizedName);
  if (!holder?.first || !holder.last || hasUnsafeComma(normalizedName, holder)) return null;

  const baseParts = [code, municipality, county, rawName, start, printedEnd];
  let end: string | null = null;
  let termEndCorroborated = false;
  let quote = baseParts.join(' … ');

  if (elecTag !== undefined) {
    const corroboratedEnd = corroboratedNjMayorTermEnd(elecTag, asOf, 4);
    if (corroboratedEnd === null) return null;
    end = corroboratedEnd;
    termEndCorroborated = true;
    quote = [...baseParts, elecTag].join(' … ');
  } else if (options.register !== undefined && options.register !== null) {
    const resolved = resolveNjMayorTermFromRegister({
      municipality,
      dcaTermEnd: printedEnd,
      asOf,
      register: options.register,
      termYears: 4,
    });
    if (resolved.kind === 'dated') {
      end = resolved.termEnd;
      termEndCorroborated = true;
      quote = [...baseParts, `ELEC ${String(resolved.electionYear)} ${resolved.electionType}`].join(
        ' … ',
      );
      if (!resolved.matchesDca) {
        options.onTermOverride?.({
          code,
          municipality,
          county,
          dcaTermEnd: printedEnd,
          registerTermEnd: resolved.termEnd,
          electionYear: resolved.electionYear,
          electionType: resolved.electionType,
        });
      }
    }
  }

  return {
    county,
    geoid: String(34000 + 2 * index - 1),
    unit: municipality.replace(/ Borough$/u, ' borough'),
    holder,
    start,
    end,
    printedEnd,
    termEndCorroborated,
    quote,
  };
}

export type BoroughRowsOptions = BoroughFactOptions;

/**
 * Parses NJ DCA mayors JSON into individually validated four-year borough mayor rows.
 * Rejects structurally corrupt or duplicate datasets while allowing per-row validation so one
 * changed or malformed municipality never drops the rest of the state.
 */
export function boroughRows(
  raw: unknown,
  day: string,
  options: BoroughRowsOptions = {},
): DirectoryRow[] | null {
  const parsed = z.array(fields).min(MIN_MUNICIPALITIES).max(600).safeParse(raw);
  if (!parsed.success || !njPeriod(day)) return null;

  const asOf = options.asOf ?? NJ_AS_OF;
  const dateCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: MIN_EDITION_DAY,
    requireEditionDate: true,
    rowCount: parsed.data.length,
    minRowCount: MIN_MUNICIPALITIES,
  });
  if (!dateCheck.ok) return null;

  const unique = new Set<string>();
  const codes = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const r of parsed.data) {
    if (r.state.toUpperCase() !== 'NJ') return null;
    const code = r.dlgs_muni_code;
    const key = r.county.toLowerCase() + '|' + r.muni_name.toLowerCase();
    if (unique.has(key) || codes.has(code)) return null;
    unique.add(key);
    codes.add(code);

    if (
      (r.form !== undefined && r.form !== 'Borough') ||
      !r.muni_name.endsWith(' Borough') ||
      !r.mayor_name ||
      !r.term_start?.endsWith('T00:00:00.000') ||
      !r.term_end?.endsWith('T00:00:00.000')
    ) {
      continue;
    }

    const cells = [
      code,
      r.muni_name,
      r.county,
      r.mayor_name,
      r.term_start.slice(0, 10),
      r.term_end.slice(0, 10),
    ];
    const fact = boroughFact(cells, day, { ...options, asOf });
    if (!fact) continue;

    // Wait for a newer state file before admitting newly-discovered rows whose corroborated term
    // has already expired on `day` (while keeping existing ongoing/uncorroborated rows live).
    if (fact.termEndCorroborated && fact.end !== null && fact.end < day) {
      continue;
    }

    const row = directoryRow({
      directory: NJ_DCA,
      unit: { kind: 'city', name: fact.unit, county: fact.county, state: 'NJ' },
      officeTitle: 'Mayor',
      holder: fact.holder,
      termStart: fact.start,
      termEnd: fact.end,
      quote: fact.quote,
      sourceUrl: NJ_URL,
      readOn: day,
      asOf,
    });
    if (rowCarriesContact(row)) continue;
    rows.push(row);
  }

  const shapeCheck = acceptEdition({
    today: day,
    editionDate: asOf,
    minEditionDate: MIN_EDITION_DAY,
    requireEditionDate: true,
    rows,
    minRowCount: 1,
    knownOfficeTitles: new Set(['Mayor']),
  });
  return shapeCheck.ok ? rows : null;
}

async function stream(ctx: RunContext, url: string): Promise<string | FetchFailure> {
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes: 500_000,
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
  if (r.kind !== 'streamed') return failureOf(url, r);
  if (r.status !== 200 || r.finalUrl !== url || r.aborted) return { kind: 'fetch_error', url };
  return Buffer.concat(chunks).toString('utf8');
}

export async function readNjMayors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NJ_DCA;
  const url = NJ_URL;
  if (!njPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const format = { kind: 'format', directory, url } as const;

  const meta = await stream(ctx, metadata);
  if (typeof meta !== 'string') return readFailure(directory, meta);

  let asOf: string;
  try {
    const stamp = z
      .object({
        id: z.literal('gkt3-i954'),
        attribution: z.literal('NJ Department of Community Affairs'),
        rowsUpdatedAt: z.number().int().positive(),
      })
      .parse(JSON.parse(meta));
    const updatedDay = new Date(stamp.rowsUpdatedAt * 1000).toISOString().slice(0, 10);
    if (updatedDay < MIN_EDITION_DAY || updatedDay > ctx.today) return format;
    asOf = updatedDay;
  } catch {
    return format;
  }

  const data = await stream(ctx, exportUrl);
  if (typeof data !== 'string') return readFailure(directory, data);

  // Corroborate printed term ends against the NJ ELEC finance register; fall back to the last
  // stored register or leave term ends unknown if the register cannot be fetched.
  let register = await readNjElecCycles(ctx, ctx.today);
  if (register !== null) {
    try {
      await writeStoredNjElecCycles(ctx, register);
    } catch {
      ctx.log.warn('nj_mayors.elec_cycles_store_failed', {});
    }
  } else {
    register = await readStoredNjElecCycles(ctx);
    if (register === null) {
      ctx.log.warn('nj_mayors.elec_register_unavailable', { today: ctx.today });
    }
  }

  try {
    const rows = boroughRows(JSON.parse(data), ctx.today, {
      asOf,
      register,
      onTermOverride(event) {
        ctx.log.info('nj_mayors.term_end_overridden', {
          dlgs_muni_code: event.code,
          municipality: event.municipality,
          county: event.county,
          dca_term_end: event.dcaTermEnd,
          register_term_end: event.registerTermEnd,
          election_year: event.electionYear,
          election_type: event.electionType,
        });
      },
    });
    if (!rows) return format;
    return {
      kind: 'ok',
      directory,
      rows,
      counts: countsOf(rows, 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  } catch {
    return format;
  }
}
