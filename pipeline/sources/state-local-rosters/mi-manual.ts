// The Manual reports a November 2024 election. Its winners are historical evidence
// only. Keep them outside DirectoryRead so they cannot be placed as incumbents.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { fetchBody, holderName, words } from './types.ts';
import type { FetchFailure } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const MI_MANUAL = {
  key: 'mi-manual-county-winners-2024',
  state: 'MI',
  name: 'Michigan Manual 2025–2026, County Officers Elected in November 2024',
  publisher: 'Michigan Legislative Service Bureau',
  url: 'https://www.legislature.mi.gov/documents/2025-2026/michiganmanual/2025-MM-P0598-P0614.pdf',
  terms: {
    decision: 'allow',
    url: 'https://www.legislature.mi.gov/Home/AutomatedDataCollectionPolicy',
    sentence: 'Automated requests are limited to a maximum of one (1) request per second.',
    readOn: '2026-12-17',
  },
} as const;

const EDITION = 'f9b8fc9641eedcd972b13ebf0a2ba70f594e00e83957ec22f5bd2dc72b7be83a';
const HEADING = 'COUNTY OFFICERS ELECTED IN NOVEMBER 2024';
const SOURCE = 'Election results as reported by the counties.';

// A single winner printed for a road commission need not mean a single seat.
// Preserve distinct titles even if another office performs similar duties.
const roles = new Set([
  'Clerk',
  'County Executive',
  'Drain Commissioner',
  'Mine Inspector',
  'Prosecuting Attorney',
  'Public Works Commissioner',
  'Register of Deeds',
  'Sheriff',
  'Surveyor',
  'Treasurer',
  'Water Resources Commissioner',
]);

export type MichiganCountyWinner = {
  readonly state: 'MI';
  readonly county: string;
  readonly officeTitle: string;
  readonly electionMonth: '2024-11';
  readonly winner: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
  readonly possibleCombinedOffice: boolean;
};

type MichiganElectionRead =
  | { readonly kind: 'ok'; readonly winners: readonly MichiganCountyWinner[] }
  | { readonly kind: 'format' }
  | FetchFailure;

type CountyOffice = {
  readonly state: string;
  readonly county: string;
  readonly title: string;
  readonly slug: string;
  readonly seats: number;
  readonly placeholder: boolean;
};

/** An existing office for election review. A combined clerk/register needs the ballot title. */
export function michiganWinnerOffice(
  entry: MichiganCountyWinner,
  offices: readonly CountyOffice[],
): string | null {
  // The prosecutor listed for Oceana on p. 610 conflicts with the county's
  // own 2024 returns. Hold this role statewide for county-level verification.
  if (
    entry.officeTitle === 'Prosecuting Attorney' ||
    entry.possibleCombinedOffice ||
    !roles.has(entry.officeTitle)
  )
    return null;
  const title =
    entry.officeTitle === 'County Executive'
      ? entry.county + ' Executive'
      : entry.county + ' ' + entry.officeTitle;
  const matches = offices.filter(
    (o) => o.state === 'MI' && o.county === entry.county && o.title === title,
  );
  const only = matches[0];
  return matches.length === 1 && only?.seats === 1 && !only.placeholder ? only.slug : null;
}

function winnerName(raw: string): string | null {
  if (
    /\b(?:vacant|vacancy|appointed|acting|interim|office|department|courthouse|district|commission|county|city|hall|street|box|annex|building|and)\b/iu.test(
      raw,
    ) ||
    /[,](?! (?:Jr\.|Sr\.|II|III|IV)$)|[()*@;:]/u.test(raw)
  )
    return null;
  const name = holderName(raw);
  return name?.full === raw ? raw : null;
}

export function readMichiganElectionPages(
  pages: readonly (readonly PdfItem[])[],
  readOn: string,
): MichiganElectionRead {
  const invalid = { kind: 'format' } as const;
  if (
    pages.length !== 17 ||
    !pages[0]?.some((t) => t.str === HEADING) ||
    !pages[16]?.some((t) => t.str === SOURCE) ||
    readOn < '2025-01-01'
  )
    return invalid;
  const winners: MichiganCountyWinner[] = [];
  const seen = new Set<string>();
  for (const [index, page] of pages.entries()) {
    // The first role sits one or two points above its county's baseline.
    const headings = page
      .filter((t) => t.x === 61 && t.y < 597 && t.y > 50)
      .sort((a, b) => b.y - a.y);
    const lines = new Map<number, PdfItem[]>();
    for (const item of page) {
      if (item.x < 176 || item.y <= 50 || item.y >= 597) continue;
      const line = lines.get(item.y) ?? [];
      line.push(item);
      lines.set(item.y, line);
    }
    const entries = new Map<string, Map<string, string>>();
    for (const { str } of headings) {
      if (!/^[A-Z][A-Za-z. ]+$/u.test(str) || seen.has(str) || looksPersonal(str)) return invalid;
      seen.add(str);
      entries.set(str, new Map());
    }
    for (const [y, line] of lines) {
      line.sort((a, b) => a.x - b.x);
      const first = line[0];
      if (first?.x !== 176) continue;
      const role = first.str.replace(/ –$/u, '');
      if (!roles.has(role)) continue;
      const heading = headings.findLast((h) => y <= h.y + 2);
      const county = heading && entries.get(heading.str);
      const raw = words(
        line
          .slice(1)
          .map((t) => t.str)
          .join(' '),
      ).replace(/ ,/gu, ',');
      const winner = winnerName(raw);
      if (!county || county.has(role) || !winner || first.str !== role + ' –') return invalid;
      county.set(role, winner);
    }
    for (const [name, officers] of entries) {
      if (!officers.size) return invalid;
      for (const [officeTitle, winner] of officers) {
        const quote = officeTitle + ' – ' + winner;
        if (looksPersonal(quote)) return invalid;
        winners.push({
          state: 'MI',
          county: name + ' County',
          officeTitle,
          winner,
          electionMonth: '2024-11',
          readOn,
          quote,
          sourceUrl: MI_MANUAL.url + '#page=' + String(index + 1),
          possibleCombinedOffice:
            (officeTitle === 'Clerk' || officeTitle === 'Register of Deeds') &&
            officers.get('Clerk') === officers.get('Register of Deeds'),
        });
      }
    }
  }
  if (
    seen.size !== 83 ||
    winners[0]?.county !== 'Alcona County' ||
    winners.at(-1)?.county !== 'Wexford County'
  )
    return invalid;
  return { kind: 'ok', winners };
}

export async function readMichiganManual(ctx: RunContext): Promise<MichiganElectionRead> {
  const body = await fetchBody(ctx, MI_MANUAL.url, {
    class: 'adapter',
    state: 'MI',
    maxBytes: 4_000_000,
  });
  if (body.kind !== 'ok') return body;
  if (
    body.finalUrl !== MI_MANUAL.url ||
    createHash('sha256').update(body.bytes).digest('hex') !== EDITION
  )
    return { kind: 'format' };
  const read = readMichiganElectionPages(await pdfItems(body.bytes), ctx.today);
  // The pinned edition has 520 individual entries across the eleven eligible roles.
  return read.kind === 'ok' && read.winners.length === 520 ? read : { kind: 'format' };
}
