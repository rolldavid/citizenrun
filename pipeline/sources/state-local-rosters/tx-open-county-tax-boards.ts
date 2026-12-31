// Texas open county tax-office and appraisal-district special-district board readers
// driven by `data/county-local-directories.yaml` (`shape: 'tx_county_tax_directory'`).
//
// Covers the five county-level sources naming open Texas special-district boards:
// - Galveston Central Appraisal District (`tx-galveston-cad-directory`, updated Jan 15, 2026 —
//   Galveston County Drainage District 1, 3 seats; preserves the pre-May-2026 edition date so
//   stage 9's later-vote / wanted-results check tracks it cleanly).
// - Wharton County Tax Office (`tx-wharton-tax-districts` — West Wharton County Hospital District,
//   Wharton County WCID 1 [requires explicit name equivalence before loading "Louise Water
//   District"], Hungerford MUD 1, Isaacson MUD).
// - Colorado County Tax Office (`tx-colorado-tax-districts` — Glidden Fresh Water Supply District 1,
//   Colorado County WCID 2 [Garwood, 2024 edition]).
// - Lavaca County Tax Office (`tx-lavaca-tax-districts` — Lavaca County Flood Control District 3,
//   Moulton Community Medical Clinic District; 2025 scans, graceful scan detection).
// - Coke County Tax Office (`tx-coke-tax-districts` — East Coke County Hospital District and West
//   Coke County Hospital District; parses `FOR`, `AGAINST`, and `ABSENT` roll-call lines from
//   official tax hearing notices).
//
// Platform rate-limit safety:
// Wharton, Colorado, Lavaca, and Coke sit on the shared Texas counties platform (`*.tx.us/page/`).
// Fetching stops for the day at the first refusal (`403` / challenge) and never retries refused
// pages in a tight loop.
//
// Strict privacy & retention rules:
// - Streams every page/PDF transiently in memory (`streamTransient`), stripping all phones,
//   emails, and mailing/street addresses before constructing any `DirectoryRow`.
// - Never compares `termEnd` directly against `readOn`; uses `isTermEndBeyondReaderFloor`.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export type TxCountyTaxParseContext = {
  readonly directory: string;
  readonly county: string;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly asOf: string | null;
};

export type TxOpenTaxBoardTarget = {
  readonly unitKey: string;
  readonly unitName: string;
  readonly seats: number;
  readonly officeTitle: string;
  readonly matchPatterns: readonly RegExp[];
  /** When true, only load if the document explicitly confirms the canonical district name. */
  readonly requireExplicitCanonicalMatch?: boolean;
};

export const TX_OPEN_TAX_BOARD_TARGETS: Readonly<Record<string, readonly TxOpenTaxBoardTarget[]>> =
  Object.freeze({
    'tx-galveston-cad-directory': [
      {
        unitKey: 'census:237244',
        unitName: 'Galveston County Drainage District 1',
        seats: 3,
        officeTitle: 'Board of Directors',
        matchPatterns: [
          /\bGalveston\s+County\s+Drainage\s+District\s*(?:No\.?\s*)?#?1\b/iu,
          /\bDrainage\s+District\s*(?:No\.?\s*)?#?1\b/iu,
        ],
      },
    ],
    'tx-wharton-tax-districts': [
      {
        unitKey: 'census:195168',
        unitName: 'West Wharton County Hospital District',
        seats: 11,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bWest\s+Wharton\s+County\s+Hospital\s+District\b/iu],
      },
      {
        unitKey: 'census:135753',
        unitName: 'Wharton County Water Control and Improvement District 1',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [
          /\bWharton\s+County\s+(?:WCID|Water\s+Control(?:\s+and|\s+&)\s+Improvement\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
        ],
        requireExplicitCanonicalMatch: true,
      },
      {
        unitKey: 'census:135754',
        unitName: 'Hungerford Mud 1',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [
          /\bHungerford\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
        ],
      },
      {
        unitKey: 'census:195026',
        unitName: 'Isaacson Mud',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bIsaacson\s+(?:MUD|Municipal\s+Utility\s+District)\b/iu],
      },
    ],
    'tx-colorado-tax-districts': [
      {
        unitKey: 'census:113800',
        unitName: 'Colorado County Water Control and Improvement District 2',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [
          /\bColorado\s+County\s+(?:WCID|Water\s+Control(?:\s+and|\s+&)\s+Improvement\s+District)\s*(?:No\.?\s*)?#?2\b/iu,
        ],
      },
      {
        unitKey: 'census:157285',
        unitName: 'Glidden Fresh Water Supply District 1',
        seats: 5,
        officeTitle: 'Board of Supervisors',
        matchPatterns: [
          /\bGlidden\s+(?:FWSD|Fresh\s+Water\s+Supply\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
        ],
      },
    ],
    'tx-lavaca-tax-districts': [
      {
        unitKey: 'census:158026',
        unitName: 'Lavaca County Flood Control District 3',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bLavaca\s+County\s+Flood\s+Control\s+District\s*(?:No\.?\s*)?#?3\b/iu],
      },
      {
        unitKey: 'census:114027',
        unitName: 'Moulton Community Medical Clinic District',
        seats: 9,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bMoulton\s+Community\s+Medical\s+Clinic\s+District\b/iu],
      },
    ],
    'tx-coke-tax-districts': [
      {
        unitKey: 'census:207228',
        unitName: 'East Coke County Hospital District',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bEast\s+Coke\s+County\s+Hospital\s+District\b/iu],
      },
      {
        unitKey: 'census:135362',
        unitName: 'West Coke County Hospital District',
        seats: 5,
        officeTitle: 'Board of Directors',
        matchPatterns: [/\bWest\s+Coke\s+County\s+Hospital\s+District\b/iu],
      },
    ],
  });

const TX_CONTACT_RE =
  /(?:\S+@\S+|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\bTX\s+\d{5}(?:-\d{4})?\b|\bP\.?\s*O\.?\s*Box\b.*$|\b\d{1,5}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(?:St|Street|Ave|Avenue|Rd|Road|Dr|Drive|Ln|Lane|Ct|Court|Way|Blvd|Hwy|Highway|FM\s+\d+|CR\s+\d+)\b.*$)/giu;

const TX_STAFF_RE =
  /\b(?:administrator|general\s+manager|district\s+manager|chief\s+executive|ceo\b|cfo\b|attorney|counsel|bookkeeper|engineer|operator|tax\s+assessor|appraiser|clerk|superintendent|director\s+of\s+nursing|vacant|vacancy|unfilled|open\s+seat|none)\b/iu;

const TX_ROLE_PREFIX_RE =
  /^(President|Vice[- ]?President|Chair(?:man|person|woman)?|Vice[- ]?Chair(?:man|person|woman)?|Secretary|Assistant\s+Secretary|Asst\.?\s*Secretary|Treasurer|Secretary\s*\/\s*Treasurer|Director|Supervisor|Trustee|Commissioner|Board\s+Member|Member)(?:\s*(?:Position|Pos\.?|Place|Seat)\s*#?\d+)?\s*[:–—-]\s*(.+)$/iu;

function stripTxContact(raw: string): string {
  return words(
    raw
      .replace(/(?:\u200b|\u200c|\u200d|\ufeff)/gu, '')
      .replace(/\u00a0/gu, ' ')
      .replace(TX_CONTACT_RE, ' ')
      .replace(/\b\d{5}(?:-\d{4})?\b/gu, ' '),
  );
}

function parseTxPerson(raw: string): HolderName | null {
  let text = stripTxContact(raw)
    .replace(/[“”]/gu, '"')
    .replace(/[‘’]/gu, "'")
    .replace(/^(?:Hon\.|Honorable|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/iu, '')
    .replace(
      /,?\s*(?:President|Vice[- ]?President|Chair(?:man|person|woman)?|Vice[- ]?Chair(?:man|person|woman)?|Secretary|Treasurer|Director|Supervisor|Trustee|Commissioner|Board\s+Member)$/iu,
      '',
    )
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

  if (text === '' || text.length < 4 || text.length > 75) return null;
  if (TX_STAFF_RE.test(text) || /\d|@|https?:\/\/|www\.|\//iu.test(text) || looksPersonal(text)) {
    return null;
  }
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (TX_STAFF_RE.test(holder.full)) return null;
  return holder;
}

function pushTxRow(
  rows: DirectoryRow[],
  seen: Set<string>,
  ctx: TxCountyTaxParseContext,
  target: TxOpenTaxBoardTarget,
  holder: HolderName,
  role: string | null,
  termEnd: string | null,
  quote: string,
): void {
  if (termEnd !== null && isTermEndBeyondReaderFloor(termEnd, ctx.readOn)) return;
  const safeQuote = stripTxContact(quote);
  if (safeQuote === '' || looksPersonal(safeQuote)) return;

  const row = directoryRow({
    directory: ctx.directory,
    unit: {
      state: 'TX',
      name: target.unitName,
      kind: 'special_district',
      county: `${ctx.county} County`,
    },
    officeTitle: target.officeTitle,
    bodyName: `${target.unitName} ${target.officeTitle}`,
    holder,
    role,
    termEnd,
    bodySize: target.seats,
    sourceUrl: ctx.sourceUrl,
    quote: safeQuote,
    readOn: ctx.readOn,
    asOf: ctx.asOf,
  });
  if (rowCarriesContact(row)) return;
  const key = `${target.unitKey}|${nameKey(holder.first, holder.last) ?? holder.full.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  rows.push(row);
}

/**
 * Parses Galveston CAD Online Directory PDF lines for Galveston County Drainage District 1
 * (`title then name` format, preserving the directory's January 15, 2026 edition date).
 */
export function parseTxGalvestonCadDirectoryLines(
  lines: readonly string[],
  ctx: TxCountyTaxParseContext,
): readonly DirectoryRow[] {
  const target = TX_OPEN_TAX_BOARD_TARGETS['tx-galveston-cad-directory']?.[0];
  if (!target) return [];
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let inTarget = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (target.matchPatterns.some((re) => re.test(line))) {
      inTarget = true;
      continue;
    }

    // Stop when another taxing unit heading appears.
    if (
      inTarget &&
      /\b(?:MUD|WCID|ISD|City\s+of|Town\s+of|Village\s+of|Drainage\s+District\s*(?:No\.?\s*)?#?[2-9]|Consolidated\s+Drainage|Navigation\s+District|Emergency\s+Services)\b/iu.test(
        line,
      )
    ) {
      inTarget = false;
      continue;
    }

    if (!inTarget) continue;

    const m = TX_ROLE_PREFIX_RE.exec(line);
    if (!m?.[1] || !m[2]) continue;
    const role = words(m[1]);
    const rest = m[2];
    const yearMatch = /\b(20\d{2})\b/u.exec(rest);
    const termEnd = yearMatch?.[1] ?? null;
    const holder = parseTxPerson(rest.replace(/\b20\d{2}\b/gu, ''));
    if (holder === null) continue;

    pushTxRow(
      rows,
      seen,
      ctx,
      target,
      holder,
      role,
      termEnd,
      `${target.unitName} | ${role} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    );
  }

  return rows;
}

/**
 * Parses Coke County Tax Rate Hearing Notice lines where board members are listed after
 * `FOR:`, `AGAINST:`, `PRESENT and not voting:`, and `ABSENT:` roll-call headings.
 */
export function parseTxCokeTaxNoticeLines(
  lines: readonly string[],
  ctx: TxCountyTaxParseContext,
  target: TxOpenTaxBoardTarget,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const joined = lines.join('\n');
  if (!target.matchPatterns.some((re) => re.test(joined))) return [];

  const ROLL_CALL_RE = /^(FOR|AGAINST|PRESENT(?:\s+and\s+not\s+voting)?|ABSENT)\s*:\s*(.*)$/iu;
  let inRollCall = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    const m = ROLL_CALL_RE.exec(line);
    if (m) {
      inRollCall = true;
      const rollLabel = m[1] ?? 'Roll call';
      const namesText = words(m[2] ?? '');
      if (namesText !== '' && !/^(?:none|n\/a|0)$/iu.test(namesText)) {
        for (const piece of namesText.split(/,|;|\s+and\s+/iu)) {
          const holder = parseTxPerson(piece);
          if (holder !== null) {
            pushTxRow(
              rows,
              seen,
              ctx,
              target,
              holder,
              null,
              null,
              `${target.unitName} | ${rollLabel} | ${holder.full}`,
            );
          }
        }
      }
      continue;
    }

    if (inRollCall) {
      if (
        /^(?:The\s+following|Visit|Notice|Tax\s+Rate|Adopted|Proposed|Public\s+Hearing|For\s+more\s+information)/iu.test(
          line,
        )
      ) {
        inRollCall = false;
        continue;
      }
      for (const piece of line.split(/,|;|\s+and\s+/iu)) {
        const holder = parseTxPerson(piece);
        if (holder !== null) {
          pushTxRow(
            rows,
            seen,
            ctx,
            target,
            holder,
            null,
            null,
            `${target.unitName} | Roll call | ${holder.full}`,
          );
        }
      }
    }
  }

  return rows;
}

/**
 * Parses one-page Texas county tax-office governing-body PDFs (Wharton, Colorado, Lavaca)
 * containing `Role: Name` or plain member lines under a `Governing Body` / `Board of Directors`
 * heading. Respects `requireExplicitCanonicalMatch` (so "Louise Water District" is only loaded
 * when the document confirms Wharton County WCID 1).
 */
export function parseTxTaxOfficeBoardLines(
  lines: readonly string[],
  ctx: TxCountyTaxParseContext,
  target: TxOpenTaxBoardTarget,
): readonly DirectoryRow[] {
  const joined = lines.join('\n');
  if (joined.trim() === '') return [];
  if (
    target.requireExplicitCanonicalMatch === true &&
    !target.matchPatterns.some((re) => re.test(joined))
  ) {
    return [];
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let inBoard = false;

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (
      /^(?:Governing\s+Body|Board\s+of\s+(?:Directors|Supervisors|Trustees)|Members?\s+of\s+the\s+Governing\s+Body|Directors?):?$/iu.test(
        line,
      )
    ) {
      inBoard = true;
      continue;
    }

    if (
      inBoard &&
      /^(?:Contact|Mailing\s+Address|Physical\s+Address|Tax\s+Rate|Budget|Audit|Meetings?|Phone|Email|Operator|Attorney)/iu.test(
        line,
      )
    ) {
      inBoard = false;
      continue;
    }

    const roleMatch = TX_ROLE_PREFIX_RE.exec(line);
    if (roleMatch?.[1] && roleMatch[2]) {
      const role = words(roleMatch[1]);
      const rest = roleMatch[2];
      const yearMatch = /\b(20\d{2})\b/u.exec(rest);
      const termEnd = yearMatch?.[1] ?? null;
      const holder = parseTxPerson(rest.replace(/\b20\d{2}\b/gu, ''));
      if (holder !== null) {
        pushTxRow(
          rows,
          seen,
          ctx,
          target,
          holder,
          role,
          termEnd,
          `${target.unitName} | ${role} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
        );
      }
      continue;
    }

    if (!inBoard) continue;
    const yearMatch = /\b(20\d{2})\b/u.exec(line);
    const termEnd = yearMatch?.[1] ?? null;
    const holder = parseTxPerson(line.replace(/\b20\d{2}\b/gu, ''));
    if (holder === null) continue;

    pushTxRow(
      rows,
      seen,
      ctx,
      target,
      holder,
      null,
      termEnd,
      `${target.unitName} | ${holder.full}${termEnd ? ` | ${termEnd}` : ''}`,
    );
  }

  return rows;
}

/** Discovers PDF links matching target board names on a Texas county tax-rate landing page. */
export function discoverTxTaxBoardLinks(
  html: string,
  baseUrl: string,
  targets: readonly TxOpenTaxBoardTarget[],
): readonly { readonly target: TxOpenTaxBoardTarget; readonly url: string }[] {
  const $ = load(html);
  const found: { readonly target: TxOpenTaxBoardTarget; readonly url: string }[] = [];
  const seenUrls = new Set<string>();

  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    const text = words($(el).text());
    if (!/\.pdf(?:\?|$)|\/upload|\/document/iu.test(href)) return;
    const combined = `${text} ${href.replace(/[-_%20]+/gu, ' ')}`;
    for (const target of targets) {
      if (target.matchPatterns.some((re) => re.test(combined))) {
        try {
          const url = new URL(href, baseUrl).href;
          if (!seenUrls.has(`${target.unitKey}|${url}`)) {
            seenUrls.add(`${target.unitKey}|${url}`);
            found.push({ target, url });
          }
        } catch {
          // ignore malformed href
        }
      }
    }
  });

  return found;
}

function pdfLinesToText(pages: readonly (readonly PdfLine[])[]): string[] {
  const out: string[] = [];
  for (const page of pages) {
    for (const line of page) {
      const text = words(line.map((item) => item.str).join(' '));
      if (text !== '') out.push(text);
    }
  }
  return out;
}

/**
 * Reads any registered Texas county tax-office or appraisal-district directory
 * (`shape: 'tx_county_tax_directory'`). Stops immediately on the first refusal (403/challenge)
 * to respect shared Texas county platform rate limits.
 */
export async function readTxCountyTaxDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const maxBytes = entry.max_bytes ?? 15_000_000;
  const targets = TX_OPEN_TAX_BOARD_TARGETS[entry.directory] ?? [];
  if (targets.length === 0) {
    return { kind: 'format', directory: entry.directory, url: entry.landing_url };
  }

  // Direct PDF directory (Galveston CAD).
  if (entry.format === 'pdf') {
    const fetched = await streamTransient(ctx, entry.edition_link.direct_url, 'TX', maxBytes);
    if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
    const lines = pdfLinesToText(pages);
    const parseCtx: TxCountyTaxParseContext = {
      directory: entry.directory,
      county: entry.county,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
      asOf: entry.edition_date,
    };
    const rows = parseTxGalvestonCadDirectoryLines(lines, parseCtx);
    if (rows.length === 0) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1);
  }

  // Shared Texas counties tax-rate landing page (Wharton, Colorado, Lavaca, Coke):
  // open once, slowly, and stop for the day at the very first refusal!
  const landing = await streamTransient(ctx, entry.landing_url, 'TX', maxBytes);
  if (landing.kind !== 'ok') return readFailure(entry.directory, landing);

  const links = discoverTxTaxBoardLinks(landing.bytes.toString('utf8'), landing.finalUrl, targets);
  const allRows: DirectoryRow[] = [];
  let documents = 1;

  for (const link of links) {
    const pdfRes = await streamTransient(ctx, link.url, 'TX', maxBytes);
    if (pdfRes.kind !== 'ok') {
      // Stop immediately at the first refusal (403/challenge) on the shared county platform!
      if (pdfRes.kind === 'refused') {
        return readFailure(entry.directory, pdfRes);
      }
      continue;
    }
    if (!isPdfBytes(pdfRes.bytes)) continue;
    documents += 1;
    const pages = await pdfPageLines(new Uint8Array(pdfRes.bytes));
    const lines = pdfLinesToText(pages);
    if (lines.length === 0) continue; // Image-only scan — skip cleanly without failing.

    const parseCtx: TxCountyTaxParseContext = {
      directory: entry.directory,
      county: entry.county,
      sourceUrl: pdfRes.finalUrl,
      readOn: ctx.today,
      asOf: entry.edition_date,
    };
    const parsed =
      entry.directory === 'tx-coke-tax-districts'
        ? parseTxCokeTaxNoticeLines(lines, parseCtx, link.target)
        : parseTxTaxOfficeBoardLines(lines, parseCtx, link.target);
    allRows.push(...parsed);
  }

  if (allRows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: landing.finalUrl };
  }
  return finalizeDirectoryRead(entry.directory, landing.finalUrl, allRows, documents);
}
