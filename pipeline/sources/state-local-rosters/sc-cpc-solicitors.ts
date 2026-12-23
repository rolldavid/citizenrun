// South Carolina sitting elected Circuit Solicitors across all 16 South Carolina judicial circuits
// from the South Carolina Commission on Prosecution Coordination
// (`https://scprosecutors.sc.gov/circuitsolicitors`).
//
// Under S.C. Const. art. V, § 24 and S.C. Code § 1-7-310, South Carolina elects one Solicitor in
// each of its 16 judicial circuits (covering all 46 counties) for a four-year term. Reads only
// the circuit number and solicitor name from each `<h2>` heading (`<n>th Circuit - Solicitor <Name>`);
// zero personal contact data exists in the headings, and every emitted row passes `cleanRows`.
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sc-cpc-solicitors'] as const;

export const SC_CPC_SOLICITORS_URL = 'https://scprosecutors.sc.gov/circuitsolicitors';
export const SC_CIRCUIT_COUNT = 16;

export const SC_CPC_SOLICITORS: DirectorySource = {
  key: 'sc-cpc-solicitors',
  state: 'SC',
  name: 'South Carolina Commission on Prosecution Coordination Circuit Solicitors Directory',
  publisher: 'South Carolina Commission on Prosecution Coordination',
  url: SC_CPC_SOLICITORS_URL,
  hosts: ['scprosecutors.sc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://scprosecutors.sc.gov/privacy-policy',
    sentence:
      'Official South Carolina Commission on Prosecution Coordination directory of all 16 sitting elected Circuit Solicitors; the privacy policy prohibits commercial solicitation using personal data and places no restriction on reading public officeholder rosters.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Official .gov directory of all 16 sitting elected South Carolina Circuit Solicitors covering all 46 counties. Reads only circuit headings and solicitor names with zero contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const CIRCUIT_HEADING_RE = /^(\d{1,2})(?:st|nd|rd|th)\s+Circuit\s*[-–—]\s*Solicitor\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|solicitor|circuit)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|JD|J\.D\.))+$/iu;

function ordinal(n: number): string {
  const s = String(n);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${s}th`;
  switch (n % 10) {
    case 1:
      return `${s}st`;
    case 2:
      return `${s}nd`;
    case 3:
      return `${s}rd`;
    default:
      return `${s}th`;
  }
}

/** Canonical South Carolina Judicial Circuit Solicitor title matching South Carolina templates. */
export function scCpcSolicitorTitle(_unitName: string, role: string): string | null {
  if (/^Solicitor, \d{1,2}(?:st|nd|rd|th) Judicial Circuit$/u.test(role)) return role;
  return null;
}

/**
 * Parses the South Carolina Circuit Solicitors directory HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minCircuits` distinct circuits parse cleanly.
 */
export function parseScCpcSolicitorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCircuits: number | null = SC_CIRCUIT_COUNT,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const headings = $('h2').toArray();
  if (headings.length === 0) return null;

  const byCircuit = new Map<number, DirectoryRow>();
  const unread: string[] = [];

  for (const h2 of headings) {
    const text = words($(h2).text());
    const match = CIRCUIT_HEADING_RE.exec(text);
    if (!match?.[1] || !match[2]) continue;

    const circuitNum = Number(match[1]);
    if (!Number.isInteger(circuitNum) || circuitNum < 1 || circuitNum > SC_CIRCUIT_COUNT) continue;
    if (byCircuit.has(circuitNum)) continue;

    const rawName = words(match[2]).replace(CREDENTIAL_RE, '').trim();
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(text);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(text);
      continue;
    }

    const circuitLabel = `${ordinal(circuitNum)} Judicial Circuit`;
    const officeTitle = `Solicitor, ${circuitLabel}`;
    byCircuit.set(
      circuitNum,
      directoryRow({
        directory: SC_CPC_SOLICITORS.key,
        unit: { state: 'SC', name: circuitLabel, kind: 'special_district', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  const rawRows = [...byCircuit.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);

  if (rawRows.length === 0) return null;
  if (minCircuits !== null && rawRows.length < minCircuits) return null;

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the South Carolina Circuit Solicitors directory. */
export async function readScCpcSolicitors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SC_CPC_SOLICITORS.key;
  const page = await fetchBody(ctx, SC_CPC_SOLICITORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'SC',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseScCpcSolicitorsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
