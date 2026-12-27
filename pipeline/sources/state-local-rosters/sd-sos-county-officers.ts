// South Dakota statewide county officer readers:
// 1. County Auditors via the South Dakota Voter Information Portal JSON endpoint
//    (`https://sd-prd-publicportalapi.totalvote.com/api/Location/GetCountyClerkContactInfo`),
//    covering all 66 counties in a single ~5 KB JSON response. Keeps ONLY `county`, `firstName`,
//    and `lastName` (all phone, email, and street address fields are discarded at parse).
//    Explicitly holds Brookings and Perkins counties where a combined Finance Officer serves as
//    both auditor and treasurer (avoiding seating an interim or combined finance officer into a
//    standalone County Auditor seat without structural confirmation).
// 2. County Registers of Deeds via the South Dakota Secretary of State's 3-page PDF directory
//    (`https://sdsos.gov/contacts/assets/SDCountyROD.pdf`), streamed strictly in memory
//    (`transientStream: true`). Keeps county and name only; holds any undated entry that differs
//    from a confirmed November 2026 winner during the January turnover window.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey, parseName } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['sd-sos-auditors', 'sd-sos-registers-of-deeds'] as const;

export const SD_AUDITORS_API_URL =
  'https://sd-prd-publicportalapi.totalvote.com/api/Location/GetCountyClerkContactInfo';
export const SD_ROD_PDF_URL = 'https://sdsos.gov/contacts/assets/SDCountyROD.pdf';

const MAX_JSON_BYTES = 1_000_000;
const MAX_PDF_BYTES = 5_000_000;

/**
 * Brookings and Perkins counties operate a single combined Finance Office for both Auditor and
 * Treasurer (and Brookings lists an interim finance officer). Hold from standalone County Auditor
 * placement until the combined seat structure is confirmed.
 */
export const SD_COMBINED_FINANCE_COUNTIES: ReadonlySet<string> = new Set([
  'Brookings County',
  'Perkins County',
]);

export const SD_SOS_AUDITORS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'South Dakota Secretary of State County Auditors (TotalVote Portal API)',
  publisher: 'South Dakota Secretary of State',
  url: SD_AUDITORS_API_URL,
  hosts: ['sd-prd-publicportalapi.totalvote.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Public unauthenticated JSON API returning all 66 South Dakota county auditors in one ~5 KB payload. Reads county, firstName, and lastName only; drops all contact fields. Holds Brookings and Perkins combined finance offices and preserves last-good rows on failure.',
};

export const SD_SOS_REGISTERS_OF_DEEDS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'SD',
  name: 'South Dakota Secretary of State County Registers of Deeds Directory (PDF)',
  publisher: 'South Dakota Secretary of State',
  url: SD_ROD_PDF_URL,
  hosts: ['sdsos.gov', 'www.sdsos.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Streams the 3-page South Dakota Secretary of State County Register of Deeds PDF in memory, keeping county and name only. Undated file; holds names disagreeing with confirmed November 2026 winners across January turnover.',
};

export const SD_COUNTY_OFFICER_SOURCES: readonly DirectorySource[] = [
  SD_SOS_AUDITORS,
  SD_SOS_REGISTERS_OF_DEEDS,
] as const;

/** Closed schema reading ONLY county, firstName, lastName, and optional title; strips all PII. */
const SdTotalVoteRowSchema = z
  .object({
    county: z.string().min(1).max(80),
    firstName: z.string().max(120).nullable().optional(),
    lastName: z.string().max(120).nullable().optional(),
    title: z.string().max(120).nullable().optional(),
  })
  .strip();

const SdTotalVoteEnvelopeSchema = z.object({
  data: z.array(SdTotalVoteRowSchema),
});

const INTERIM_OR_FINANCE_RE = /\b(?:interim|acting|temporary|finance\s+officer|vacant)\b/iu;

function normalizeSdCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,35}$/u.test(cleaned)) return null;
  if (/^oglala\s+lakota$/iu.test(cleaned)) return 'Oglala Lakota County';
  if (/^mcpherson$/iu.test(cleaned)) return 'McPherson County';
  if (/^mccook$/iu.test(cleaned)) return 'McCook County';
  return `${titleCasePlace(cleaned)} County`;
}

/** Canonical South Dakota County Auditor template title (`<County> County Auditor`). */
export function sdSosAuditorTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || unitName === 'Todd County') return null;
  if (role !== 'County Auditor' && role !== 'Auditor') return null;
  return `${unitName} Auditor`;
}

/** Canonical South Dakota County Register of Deeds template title (`<County> County Register of Deeds`). */
export function sdSosRegisterOfDeedsTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County') || unitName === 'Todd County') return null;
  if (role !== 'Register of Deeds') return null;
  return `${unitName} Register of Deeds`;
}

function personKey(fullName: string): string | null {
  const parsed = parseName(fullName, 'auto');
  return nameKey(parsed.first, parsed.last);
}

export type SdCountyReadResult = DirectoryRead & {
  readonly contentHash?: string | null;
  readonly changed?: boolean;
  readonly preservedLastGood?: boolean;
  readonly heldCounties?: readonly string[];
};

/**
 * Parses the South Dakota TotalVote `GetCountyClerkContactInfo` JSON payload into sitting County
 * Auditor rows. Strips all non-name contact fields via closed Zod parsing, holds Brookings and
 * Perkins combined finance offices, and computes a deterministic SHA-256 change digest.
 */
export function parseSdTotalVoteAuditors(
  rawJson: string,
  readOn: string,
  winnersByCounty: Readonly<Record<string, string>> = {},
): SdCountyReadResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawJson.replace(/^\uFEFF/u, '')) as unknown;
  } catch {
    return { kind: 'format', directory: SD_SOS_AUDITORS.key, url: SD_AUDITORS_API_URL };
  }

  const envelope = Array.isArray(decoded)
    ? SdTotalVoteEnvelopeSchema.safeParse({ data: decoded })
    : SdTotalVoteEnvelopeSchema.safeParse(decoded);
  if (!envelope.success || envelope.data.data.length === 0) {
    return { kind: 'format', directory: SD_SOS_AUDITORS.key, url: SD_AUDITORS_API_URL };
  }

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const heldCounties: string[] = [];
  const unreadLines: string[] = [];

  for (const item of envelope.data.data) {
    const county = normalizeSdCounty(item.county);
    if (county === null || seen.has(county)) continue;

    const rawTitle = words(item.title ?? '');
    if (SD_COMBINED_FINANCE_COUNTIES.has(county) || INTERIM_OR_FINANCE_RE.test(rawTitle)) {
      heldCounties.push(county);
      unreadLines.push(`${county}: held combined/interim finance office`);
      continue;
    }

    const combinedName = words(`${item.firstName ?? ''} ${item.lastName ?? ''}`);
    if (combinedName === '' || looksPersonal(combinedName)) continue;

    const holder = parseRosterPerson(combinedName);
    if (holder === null) {
      unreadLines.push(`${county}: unreadable auditor name`);
      continue;
    }

    const expectedWinner = winnersByCounty[county];
    if (expectedWinner !== undefined) {
      const winnerKey = personKey(expectedWinner);
      const holderKey = personKey(holder.full);
      if (winnerKey !== null && holderKey !== null && winnerKey !== holderKey) {
        heldCounties.push(county);
        unreadLines.push(`${county}: held pending turnover verification against election winner`);
        continue;
      }
    }

    seen.add(county);
    rawRows.push(
      directoryRow({
        directory: SD_SOS_AUDITORS.key,
        unit: { state: 'SD', name: county, kind: 'county', county: null },
        officeTitle: 'County Auditor',
        holder,
        selection: 'elected',
        sourceUrl: SD_AUDITORS_API_URL,
        quote: `${county} | County Auditor | ${holder.full}`,
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  const sorted = [...cleaned.rows].sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  if (sorted.length === 0) {
    return { kind: 'format', directory: SD_SOS_AUDITORS.key, url: SD_AUDITORS_API_URL };
  }

  const contentHash = createHash('sha256')
    .update(JSON.stringify(sorted.map((r) => [r.unit.name, r.holder?.full ?? ''])))
    .digest('hex');

  return {
    kind: 'ok',
    directory: SD_SOS_AUDITORS.key,
    rows: sorted,
    counts: countsOf(sorted, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
    contentHash,
    heldCounties: heldCounties.sort(byteOrder),
  };
}

function isContactLine(line: string): boolean {
  return (
    looksPersonal(line) ||
    /@/u.test(line) ||
    /\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b/u.test(line) ||
    /^\d{1,6}\s+[A-Z0-9]/u.test(line) ||
    /^P\.?\s*O\.?\s*Box\b/iu.test(line) ||
    /,\s*SD\s+\d{5}\b/iu.test(line)
  );
}

/**
 * Parses pages from `SDCountyROD.pdf` (county, title, name, address) into sitting County Register
 * of Deeds rows. Discards all address/phone/email lines, and holds any entry disagreeing with a
 * confirmed November 2026 winner during January turnover.
 */
export function parseSdRegistersOfDeedsPages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
  winnersByCounty: Readonly<Record<string, string>> = {},
): SdCountyReadResult {
  if (pages.length === 0) {
    return { kind: 'format', directory: SD_SOS_REGISTERS_OF_DEEDS.key, url: SD_ROD_PDF_URL };
  }

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const heldCounties: string[] = [];
  const unreadLines: string[] = [];

  for (const page of pages) {
    const lines = groupPdfLines(page, 2.5);
    for (const line of lines) {
      const fullLine = words(line.map((item) => item.str).join(' '));
      if (
        fullLine === '' ||
        /^South\s+Dakota/iu.test(fullLine) ||
        /^County\s+Register/iu.test(fullLine) ||
        /^Page\s+\d+/iu.test(fullLine)
      ) {
        continue;
      }

      // Column-aligned extraction: County (left) | Title | Name | Address (right, ignored)
      // Also handles single-item pipe/tab-delimited or "County Register of Deeds Name" lines.
      let rawCounty: string | null = null;
      let rawName: string | null = null;

      const inlineMatch =
        /^([A-Za-z][A-Za-z.' -]{1,30}?)(?:\s+County)?\s+(?:County\s+)?Register\s+of\s+Deeds\s*[:–—-]?\s+([A-Za-z][A-Za-z.' -]{2,60}?)(?:\s+\d{1,6}\s+|\s+P\.?\s*O\.?\s*Box\b|\s+\(\d{3}\)|\s+\S+@\S+|$)/iu.exec(
          fullLine,
        );
      if (inlineMatch?.[1] && inlineMatch[2]) {
        rawCounty = words(inlineMatch[1]);
        rawName = words(inlineMatch[2]);
      } else {
        // Drop any contact/address items before reading county + name tokens.
        const cleanTokens = line
          .map((item) => words(item.str))
          .filter((tok) => tok !== '' && !isContactLine(tok));
        const rodIdx = cleanTokens.findIndex((tok) => /^Register\s+of\s+Deeds$/iu.test(tok));
        if (rodIdx >= 1 && cleanTokens[rodIdx + 1] !== undefined) {
          rawCounty = cleanTokens.slice(0, rodIdx).join(' ');
          rawName = cleanTokens[rodIdx + 1] ?? null;
        }
      }

      if (rawCounty === null || rawName === null) continue;
      const county = normalizeSdCounty(rawCounty);
      if (county === null || seen.has(county)) continue;
      if (isContactLine(rawName)) continue;

      const holder = parseRosterPerson(rawName);
      if (holder === null) {
        unreadLines.push(`${county}: unreadable register of deeds name`);
        continue;
      }

      const expectedWinner = winnersByCounty[county];
      if (expectedWinner !== undefined) {
        const winnerKey = personKey(expectedWinner);
        const holderKey = personKey(holder.full);
        if (winnerKey !== null && holderKey !== null && winnerKey !== holderKey) {
          heldCounties.push(county);
          unreadLines.push(`${county}: held pending January turnover verification`);
          continue;
        }
      }

      seen.add(county);
      rawRows.push(
        directoryRow({
          directory: SD_SOS_REGISTERS_OF_DEEDS.key,
          unit: { state: 'SD', name: county, kind: 'county', county: null },
          officeTitle: 'Register of Deeds',
          holder,
          selection: 'elected',
          sourceUrl: SD_ROD_PDF_URL,
          quote: `${county} | Register of Deeds | ${holder.full}`,
          readOn,
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  const sorted = [...cleaned.rows].sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  if (sorted.length === 0) {
    return { kind: 'format', directory: SD_SOS_REGISTERS_OF_DEEDS.key, url: SD_ROD_PDF_URL };
  }

  const contentHash = createHash('sha256')
    .update(JSON.stringify(sorted.map((r) => [r.unit.name, r.holder?.full ?? ''])))
    .digest('hex');

  return {
    kind: 'ok',
    directory: SD_SOS_REGISTERS_OF_DEEDS.key,
    rows: sorted,
    counts: countsOf(sorted, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
    contentHash,
    heldCounties: heldCounties.sort(byteOrder),
  };
}

function preserveLastGood(
  directory: string,
  previousRows: readonly DirectoryRow[] | undefined,
  previousHash: string | null | undefined,
  failure: DirectoryRead,
): SdCountyReadResult {
  if (previousRows !== undefined && previousRows.length > 0) {
    return {
      kind: 'ok',
      directory,
      rows: previousRows,
      counts: countsOf(previousRows, 0, 0, 1),
      refused: [],
      failed: [failure.kind],
      unreadLines: [`preserved last-good rows after ${failure.kind}`],
      contentHash: previousHash ?? null,
      changed: false,
      preservedLastGood: true,
    };
  }
  return failure;
}

/** Fetches South Dakota County Auditors JSON with SHA-256 change detection and last-good fallback. */
export async function readSdSosAuditors(
  ctx: RunContext,
  opts: {
    readonly winnersByCounty?: Readonly<Record<string, string>>;
    readonly previousRows?: readonly DirectoryRow[];
    readonly previousHash?: string | null;
  } = {},
): Promise<SdCountyReadResult> {
  const res = await fetchBody(ctx, SD_AUDITORS_API_URL, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state: 'SD',
  });
  if (res.kind !== 'ok') {
    return preserveLastGood(
      SD_SOS_AUDITORS.key,
      opts.previousRows,
      opts.previousHash,
      readFailure(SD_SOS_AUDITORS.key, res),
    );
  }
  const parsed = parseSdTotalVoteAuditors(
    Buffer.from(res.bytes).toString('utf8'),
    ctx.today,
    opts.winnersByCounty,
  );
  if (parsed.kind !== 'ok') {
    return preserveLastGood(SD_SOS_AUDITORS.key, opts.previousRows, opts.previousHash, parsed);
  }
  return {
    ...parsed,
    changed:
      opts.previousHash === undefined ||
      opts.previousHash === null ||
      opts.previousHash !== parsed.contentHash,
    preservedLastGood: false,
  };
}

/** Streams South Dakota County Registers of Deeds PDF in memory with change detection and fallback. */
export async function readSdSosRegistersOfDeeds(
  ctx: RunContext,
  opts: {
    readonly winnersByCounty?: Readonly<Record<string, string>>;
    readonly previousRows?: readonly DirectoryRow[];
    readonly previousHash?: string | null;
  } = {},
): Promise<SdCountyReadResult> {
  const streamed = await streamPdfPages(ctx, {
    url: SD_ROD_PDF_URL,
    state: 'SD',
    maxBytes: MAX_PDF_BYTES,
  });
  if (streamed.kind !== 'ok') {
    return preserveLastGood(
      SD_SOS_REGISTERS_OF_DEEDS.key,
      opts.previousRows,
      opts.previousHash,
      readFailure(SD_SOS_REGISTERS_OF_DEEDS.key, streamed.failure),
    );
  }
  const parsed = parseSdRegistersOfDeedsPages(streamed.pages, ctx.today, opts.winnersByCounty);
  if (parsed.kind !== 'ok') {
    return preserveLastGood(
      SD_SOS_REGISTERS_OF_DEEDS.key,
      opts.previousRows,
      opts.previousHash,
      parsed,
    );
  }
  return {
    ...parsed,
    changed:
      opts.previousHash === undefined ||
      opts.previousHash === null ||
      opts.previousHash !== parsed.contentHash,
    preservedLastGood: false,
  };
}
