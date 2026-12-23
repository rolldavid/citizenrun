// Florida sitting elected Judicial Circuit Public Defenders (Judicial Circuits 1–20) from the
// Florida Public Defender Association (FPDA) Commissioned Board of Directors roster
// (`https://www.flpda.org/board-of-directors`).
//
// Under Fla. Const. art. V, § 18, voters in each of Florida's 20 judicial circuits elect a Public
// Defender for a four-year term, and every elected Florida Public Defender serves on the FPDA
// Commissioned Board of Directors. Reads only the official's name, circuit number, and validated
// official office link; contains no personal contact information, and every emitted row passes
// `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-fpda-public-defenders'] as const;

export const FL_FPDA_URL = 'https://www.flpda.org/board-of-directors';
export const FL_FPDA_MIN_CIRCUITS = 16;

export const FL_FPDA_PUBLIC_DEFENDERS: DirectorySource = {
  key: 'fl-fpda-public-defenders',
  state: 'FL',
  name: 'Florida Public Defender Association Elected Public Defenders Roster',
  publisher: 'Florida Public Defender Association',
  url: FL_FPDA_URL,
  hosts: ['www.flpda.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection', 'officePage'],
  notes:
    'Public statewide roster of all 20 sitting elected Florida Judicial Circuit Public Defenders (Circuits 1 through 20) published by the Florida Public Defender Association. Reads only the Public Defender name, circuit number, and validated official circuit office link.',
};

const MAX_HTML_BYTES = 500_000;
const IsoDateSchema = z.iso.date();

const CIRCUIT_RE =
  /Public\s+Defender\s*,?\s*(\d{1,2})\s*(?:st|nd|rd|th)?\s*(?:Judicial\s+)?Circuit/iu;
const HONORIFIC_RE = /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Dr\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|J\.?D\.?))+$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|executive\s+director|office|none|n\/a|unknown)\b/iu;

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'flpda.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/** Canonical Florida Judicial Circuit Public Defender template title. */
export function flFpdaPublicDefenderTitle(_unitName: string, role: string): string | null {
  if (/^Public Defender, Judicial Circuit (?:[1-9]|1\d|20)$/u.test(role)) return role;
  return null;
}

/** Parses the FPDA Board of Directors HTML page into `DirectoryRow` entries for Circuits 1–20. */
export function parseFlFpdaHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cells = $('table td').toArray();
  if (cells.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenCircuits = new Set<number>();

  for (const td of cells) {
    const cell = $(td);
    const cellText = words(cell.text());
    const circuitMatch = CIRCUIT_RE.exec(cellText);
    if (!circuitMatch?.[1]) continue;

    const circuitNum = Number(circuitMatch[1]);
    if (!Number.isInteger(circuitNum) || circuitNum < 1 || circuitNum > 20) continue;
    if (seenCircuits.has(circuitNum)) continue;

    const rawName = words(cell.find('strong, b').first().text());
    const stripped = normalizeGenerationalSuffix(
      words(rawName.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '')),
    );
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`Circuit ${String(circuitNum)} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`Circuit ${String(circuitNum)} | invalid_name:${stripped}`);
      continue;
    }

    let officePage: string | null = null;
    for (const a of cell.find('a[href]').toArray()) {
      const href = ($(a).attr('href') ?? '').trim();
      if (/^mailto:|^tel:/iu.test(href)) continue;
      const safe = validatedOfficeUrl(href);
      if (safe !== null) {
        officePage = safe;
        break;
      }
    }

    seenCircuits.add(circuitNum);
    const officeTitle = `Public Defender, Judicial Circuit ${String(circuitNum)}`;
    rows.push(
      directoryRow({
        directory: FL_FPDA_PUBLIC_DEFENDERS.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle,
        seat: `Judicial Circuit ${String(circuitNum)}`,
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: opts.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, ''));
    const nb = Number((b.seat ?? '').replace(/\D+/gu, ''));
    return na - nb;
  });

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all 20 sitting elected Florida Public Defenders from FPDA. */
export async function readFlFpdaPublicDefenders(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_FPDA_PUBLIC_DEFENDERS.key;
  const file = await fetchBody(ctx, FL_FPDA_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFlFpdaHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length < FL_FPDA_MIN_CIRCUITS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
