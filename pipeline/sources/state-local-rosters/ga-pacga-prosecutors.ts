// Georgia sitting elected Judicial Circuit District Attorneys from the Prosecuting Attorneys'
// Council of Georgia (PACGA) Find Your Prosecutor directory
// (`https://pacga.org/find-your-prosecutor/`).
//
// Under Ga. Const. art. VI, § 8, ¶ 1, Georgia elects one District Attorney in each of its 50
// judicial circuits for a four-year term. Reads the judicial-circuit dropdown links on the index
// page, then extracts only the District Attorney `.section-title` and `.section-position` from
// each circuit page. Street addresses, PO boxes, telephone numbers, fax numbers, and email links
// are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['ga-pacga-prosecutors'] as const;

export const GA_PACGA_HOST = 'pacga.org';
export const GA_PACGA_INDEX_URL = 'https://pacga.org/find-your-prosecutor/';
export const GA_PACGA_MIN_CIRCUITS = 40;

export const GA_PACGA_PROSECUTORS: DirectorySource = {
  key: 'ga-pacga-prosecutors',
  state: 'GA',
  name: "Prosecuting Attorneys' Council of Georgia District Attorneys Directory",
  publisher: "Prosecuting Attorneys' Council of Georgia",
  url: GA_PACGA_INDEX_URL,
  hosts: [GA_PACGA_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Public statewide directory of sitting elected Georgia Judicial Circuit District Attorneys published by the Prosecuting Attorneys Council of Georgia. Reads only the judicial circuit name and District Attorney title/name; addresses, phones, faxes, and email links are discarded at parse.',
};

const MAX_HTML_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

/** Canonical Georgia judicial circuit names matching `data/templates/ga/courts.yaml`. */
const GA_CIRCUITS: Readonly<Record<string, string>> = {
  alapaha: 'Alapaha',
  alcovy: 'Alcovy',
  appalachian: 'Appalachian',
  atlanta: 'Atlanta',
  atlantic: 'Atlantic',
  augusta: 'Augusta',
  'bell-forsyth': 'Bell-Forsyth',
  'blue ridge': 'Blue Ridge',
  brunswick: 'Brunswick',
  chattahoochee: 'Chattahoochee',
  cherokee: 'Cherokee',
  clayton: 'Clayton',
  cobb: 'Cobb',
  columbia: 'Columbia',
  conasauga: 'Conasauga',
  cordele: 'Cordele',
  coweta: 'Coweta',
  dekalb: 'DeKalb',
  dougherty: 'Dougherty',
  douglas: 'Douglas',
  dublin: 'Dublin',
  eastern: 'Eastern',
  enotah: 'Enotah',
  flint: 'Flint',
  griffin: 'Griffin',
  gwinnett: 'Gwinnett',
  houston: 'Houston',
  'lookout mountain': 'Lookout Mountain',
  macon: 'Macon',
  middle: 'Middle',
  mountain: 'Mountain',
  northeastern: 'Northeastern',
  northern: 'Northern',
  ocmulgee: 'Ocmulgee',
  oconee: 'Oconee',
  ogeechee: 'Ogeechee',
  pataula: 'Pataula',
  paulding: 'Paulding',
  piedmont: 'Piedmont',
  rockdale: 'Rockdale',
  rome: 'Rome',
  'south georgia': 'South Georgia',
  southern: 'Southern',
  southwestern: 'Southwestern',
  tallapoosa: 'Tallapoosa',
  tifton: 'Tifton',
  toombs: 'Toombs',
  towaliga: 'Towaliga',
  waycross: 'Waycross',
  'west georgia': 'West Georgia',
  western: 'Western',
};

const HONORIFIC_RE = /^(?:Hon(?:orable)?\.?|District\s+Attorney|Dr\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|J\.?D\.?))+$/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|assistant|chief\s+assistant|deputy|office|none|n\/a|unknown)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Converts ALL-CAPS PACGA names to Title Case while preserving initials, hyphens, Mc/Mac, and suffixes. */
export function titleCasePersonName(raw: string): string {
  const cleaned = words(raw);
  if (!/^[A-Z0-9 .,'’-]+$/u.test(cleaned)) {
    return cleaned.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
  }
  const tokens = cleaned.split(' ').map((token) => {
    const bare = token.replace(/,$/u, '');
    const trailingComma = token.endsWith(',') ? ',' : '';
    if (/^(?:II|III|IV|V|VI)$/u.test(bare)) return `${bare}${trailingComma}`;
    if (/^(?:JR|SR)\.?$/u.test(bare)) {
      return `${bare.slice(0, 1)}${bare.slice(1, 2).toLowerCase()}.${trailingComma}`;
    }
    if (/^[A-Z]\.?$/u.test(bare)) return `${bare}${trailingComma}`;
    const cased = bare
      .split('-')
      .map((part) => {
        if (/^MC[A-Z]{2,}$/u.test(part)) {
          return `Mc${part.slice(2, 3)}${part.slice(3).toLowerCase()}`;
        }
        if (/^[OD]'[A-Z]+$/u.test(part)) {
          return `${part.slice(0, 1)}'${part.slice(2, 3)}${part.slice(3).toLowerCase()}`;
        }
        return part.length > 0 ? `${part.slice(0, 1)}${part.slice(1).toLowerCase()}` : part;
      })
      .join('-');
    return `${cased}${trailingComma}`;
  });
  return tokens
    .join(' ')
    .replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.')
    .replace(/\s+,/gu, ',');
}

/** Canonical Georgia Judicial Circuit District Attorney template title. */
export function gaPacgaProsecutorTitle(_unitName: string, role: string): string | null {
  const m = /^District Attorney, (.+) Judicial Circuit$/u.exec(role);
  if (!m?.[1]) return null;
  const canonical = GA_CIRCUITS[m[1].toLowerCase()];
  if (canonical === undefined || canonical !== m[1]) return null;
  return role;
}

/** Extracts canonical judicial circuit links from the PACGA Find Your Prosecutor index HTML. */
export function parseGaPacgaIndexHtml(
  html: string,
  indexUrl = GA_PACGA_INDEX_URL,
): readonly { readonly circuit: string; readonly url: string }[] {
  const $ = load(html);
  const byCircuit = new Map<string, { circuit: string; url: string }>();

  for (const el of $('.court-dropdown a[href]').toArray()) {
    const label = words($(el).text())
      .replace(/\s+Judicial\s+Circuit$/iu, '')
      .trim();
    const canonical = GA_CIRCUITS[label.toLowerCase()];
    if (canonical === undefined) continue;

    const rawHref = ($(el).attr('href') ?? '').trim();
    let resolved: URL;
    try {
      resolved = new URL(rawHref, indexUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== GA_PACGA_HOST) {
      continue;
    }

    const key = canonical.toLowerCase();
    if (!byCircuit.has(key)) {
      byCircuit.set(key, { circuit: canonical, url: resolved.href });
    }
  }

  return [...byCircuit.values()].sort((a, b) =>
    byteOrder(a.circuit.toLowerCase(), b.circuit.toLowerCase()),
  );
}

/** Parses one PACGA judicial-circuit page for its sitting District Attorney. */
export function parseGaPacgaCircuitHtml(
  html: string,
  circuit: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly row: DirectoryRow | null; readonly unread: string | null } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const canonical = GA_CIRCUITS[circuit.toLowerCase()];
  if (canonical === undefined) return null;

  const $ = load(html);
  const blocks = $('.section-block').toArray();
  if (blocks.length === 0) return { row: null, unread: `${canonical} | no_blocks` };

  for (const el of blocks) {
    const pos = words($(el).find('.section-position').first().text());
    if (!/^District\s+Attorney$/iu.test(pos)) continue;

    const rawName = words($(el).find('.section-title').first().text());
    const cleaned = titleCasePersonName(
      words(rawName.replace(HONORIFIC_RE, '').replace(CREDENTIAL_RE, '')),
    );
    if (cleaned === '' || NON_INCUMBENT.test(cleaned)) {
      return { row: null, unread: `${canonical} | non_sitting` };
    }

    const holder = holderName(cleaned);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleaned, holder)
    ) {
      return { row: null, unread: `${canonical} | invalid_name:${cleaned}` };
    }

    const officeTitle = `District Attorney, ${canonical} Judicial Circuit`;
    return {
      row: directoryRow({
        directory: GA_PACGA_PROSECUTORS.key,
        unit: { state: 'GA', name: 'Georgia', kind: null, county: null },
        officeTitle,
        seat: `${canonical} Judicial Circuit`,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
      unread: null,
    };
  }

  return { row: null, unread: `${canonical} | missing_da` };
}

/** Fetches and parses all sitting Georgia Judicial Circuit District Attorneys from PACGA. */
export async function readGaPacgaProsecutors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_PACGA_PROSECUTORS.key;
  const indexFile = await fetchBody(ctx, GA_PACGA_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'GA',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const circuits = parseGaPacgaIndexHtml(
    new TextDecoder('utf-8').decode(indexFile.bytes),
    indexFile.finalUrl,
  );
  if (circuits.length < GA_PACGA_MIN_CIRCUITS) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  const failed: string[] = [];
  let unread = 0;

  for (const entry of circuits) {
    const page = await fetchBody(ctx, entry.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'GA',
    });
    if (page.kind !== 'ok') {
      failed.push(entry.circuit);
      continue;
    }
    const parsed = parseGaPacgaCircuitHtml(
      new TextDecoder('utf-8').decode(page.bytes),
      entry.circuit,
      { sourceUrl: page.finalUrl, readOn: ctx.today },
    );
    if (parsed === null || parsed.row === null) {
      unread += 1;
      continue;
    }
    rows.push(parsed.row);
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length < GA_PACGA_MIN_CIRCUITS) {
    return { kind: 'format', directory, url: GA_PACGA_INDEX_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, circuits.length + 1, cleaned.droppedContact, unread),
    refused: [],
    failed,
    unreadLines: [],
  };
}
