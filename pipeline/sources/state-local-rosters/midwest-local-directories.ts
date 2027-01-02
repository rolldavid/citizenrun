// Dedicated local directory readers for:
// 1. Knox County, Missouri towns & villages (`mo-knox-municipal-directory`)
// 2. Olmsted County, Minnesota March 12, 2024 Township Election Supervisor winners
//    (`mn-olmsted-march-2024-townships`)
//
// Dispatched from `county-local-directories.ts` when `entry.shape === 'midwest_local_book'`.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  pdfPageLines,
  streamTransient,
} from './batch23-shared.ts';
import { parseIaBiStatePages } from './ia-bistate-directories.ts';
import {
  directoryRow,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
} from './types.ts';

/** Statutory Minnesota March 2027 township election date (2nd Tuesday in March, Minn. Stat. 205.075). */
export const MN_MARCH_2027_TOWNSHIP_ELECTION = '2027-03-09';
/** Statutory Missouri April 2027 municipal election date (1st Tuesday in April, RSMo 115.121). */
export const MO_APRIL_2027_MUNICIPAL_ELECTION = '2027-04-06';

const OLMSTED_TOWNSHIP_ALIASES: Readonly<Record<string, string>> = {
  'high forrest': 'High Forest',
};

const OLMSTED_NAME_TYPOS: Readonly<Record<string, string>> = {
  'mattthew mcclellan': 'Matthew McClellan',
};

/**
 * Parses Olmsted County MN's Election Results page (`March 12, 2024 Township Elections` block).
 * - Takes Supervisor lines ONLY (2-year Clerk/Treasurer terms from March 2024 ended in March 2026).
 * - Excludes Oronoco Township (switched to November even-year elections in 2026).
 * - Repairs source spelling errors (`High Forrest` -> `High Forest`, `Mattthew` -> `Matthew`).
 * - Holds all March 2024 rows on/after March 9, 2027 (`MN_MARCH_2027_TOWNSHIP_ELECTION`).
 */
export function parseMnOlmstedMarch2024Html(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mn-olmsted-march-2024-townships',
): DirectoryRow[] {
  if (readOn >= MN_MARCH_2027_TOWNSHIP_ELECTION) return [];

  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  // Locate the heading "March 12, 2024 Township Elections" and walk its sibling paragraphs.
  const heading = $('h2, h3, h4, h5')
    .filter((_, el) => /^March\s+12,?\s*2024\s+Township\s+Elections$/iu.test(words($(el).text())))
    .first();
  if (heading.length === 0) return rows;

  let currentTown = '';
  let cursor = heading.next();
  while (cursor.length > 0 && !cursor.is('h1, h2, h3, h4, h5')) {
    const line = words(cursor.text().replace(/\u00a0/gu, ' '));
    cursor = cursor.next();
    if (line === '') continue;
    if (/^2023\s+election\s+results/iu.test(line)) break;

    const twpMatch = /^([A-Za-z][A-Za-z .'-]+?)\s+Township$/iu.exec(line);
    if (twpMatch?.[1]) {
      const rawTown = words(twpMatch[1]);
      currentTown = OLMSTED_TOWNSHIP_ALIASES[rawTown.toLowerCase()] ?? rawTown;
      continue;
    }
    if (currentTown === '' || currentTown.toLowerCase() === 'oronoco') continue;

    // Supervisor lines only (e.g., "-Supervisor #2: Brad Brech", "-Supervisor A: David Andrist", "-Supervisor: Rick Jones")
    const supMatch = /^[-–—]\s*Supervisor(?:\s+(?:#\s*(\d+)|([A-E])))?\s*:\s*(.+)$/iu.exec(line);
    if (!supMatch?.[3]) continue;

    const seatToken = supMatch[1]
      ? `Seat ${supMatch[1]}`
      : supMatch[2]
        ? `Seat ${supMatch[2].toUpperCase()}`
        : null;
    const rawPerson = words(supMatch[3].replace(/[’]/gu, "'"));
    const fixedPerson = OLMSTED_NAME_TYPOS[rawPerson.toLowerCase()] ?? rawPerson;
    const holder = cleanHolderWithNameFallback(fixedPerson);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const dedupKey = `${currentTown.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const quoteParts = [`${currentTown} Township`, 'Supervisor', holder.full];
    if (seatToken !== null) quoteParts.push(seatToken);
    quoteParts.push('Elected 2024-03-12');

    const row = directoryRow({
      directory,
      unit: { state: 'MN', kind: 'township', county: 'Olmsted', name: currentTown },
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
      seat: seatToken,
      holder,
      termStart: '2024-03',
      termEnd: MN_MARCH_2027_TOWNSHIP_ELECTION,
      asOf: '2024-03-12',
      readOn,
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
    });
    if (!rowCarriesContact(row) && withoutContact([row.quote]).length === 1) {
      rows.push(row);
    }
  }

  return rows;
}

/**
 * Parses Knox County, Missouri Towns & Villages page (`index.cgi?tag=towns`).
 * Covers City of Baring, City of Edina (Wards 1-3), City of Hurdland, City of Knox City,
 * Village of Newark, and Village of Novelty while stripping Volunteer Fire Departments,
 * Post Office hours, street addresses, PO boxes, phones, and emails.
 */
export function parseMoKnoxMunicipalHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
  directory = 'mo-knox-municipal-directory',
  asOf: string | null = '2026',
): DirectoryRow[] {
  if (readOn >= MO_APRIL_2027_MUNICIPAL_ELECTION) return [];

  const prepared = html
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/(<\/(?:p|div|li|h[1-6]|tr|td|th)>)/giu, '\n$1');
  const $ = load(prepared);
  $('script, style, nav, footer, header').remove();
  const lines = $('body')
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/\r/gu, '')
    .split('\n')
    .map((l) => words(l))
    .filter((l) => l !== '');

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unitName = '';
  let unitKind: DirectoryUnitKind = 'city';
  let listMode: 'none' | 'aldermen' | 'trustees' | 'skip' = 'none';
  let currentSeat: string | null = null;

  const pushOfficer = (opts: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat?: string | null;
    readonly rawName: string;
  }): void => {
    if (unitName === '') return;
    const holder = cleanHolderWithNameFallback(opts.rawName);
    if (holder === null || holder.first === null || holder.last === null) return;
    const key = `${unitKind}|${unitName.toLowerCase()}|${opts.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);

    const unitLabel = unitKind === 'village' ? `Village of ${unitName}` : `City of ${unitName}`;
    const quoteParts = [unitLabel, opts.officeTitle, holder.full];
    if (opts.seat) quoteParts.push(opts.seat);

    const row = directoryRow({
      directory,
      unit: { state: 'MO', kind: unitKind, county: 'Knox', name: unitName },
      officeTitle: opts.officeTitle,
      bodyName: opts.bodyName,
      seat: opts.seat ?? null,
      holder,
      asOf,
      readOn,
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
    });
    if (!rowCarriesContact(row) && withoutContact([row.quote]).length === 1) {
      rows.push(row);
    }
  };

  for (const line of lines) {
    const unitMatch = /^(City|Village)\s+of\s+([A-Za-z][A-Za-z .'-]+)$/iu.exec(line);
    if (unitMatch?.[1] && unitMatch[2]) {
      unitKind = unitMatch[1].toLowerCase() === 'village' ? 'village' : 'city';
      unitName = words(unitMatch[2]);
      listMode = 'none';
      currentSeat = null;
      continue;
    }
    if (unitName === '') continue;

    if (/^(?:Volunteer\s+|Post\s+Office|Hours\s+of\s+Operation|Website\s+design)/iu.test(line)) {
      listMode = 'skip';
      currentSeat = null;
      continue;
    }

    if (/^Aldermen:?$/iu.test(line)) {
      listMode = 'aldermen';
      currentSeat = null;
      continue;
    }
    if (/^Board\s+of\s+Trustees:?$/iu.test(line)) {
      listMode = 'trustees';
      currentSeat = null;
      continue;
    }
    const wardMatch = /^(\d+(?:st|nd|rd|th)\s+Ward):?$/iu.exec(line);
    if (wardMatch?.[1]) {
      listMode = 'aldermen';
      currentSeat = wardMatch[1];
      continue;
    }

    if (/^(?:Meeting\s+date|Meet\s+)/iu.test(line)) {
      // Knox City lists its 4 Aldermen immediately after "Meet 2nd Monday, 7 pm" without an "Aldermen" header.
      if (unitName === 'Knox City') {
        listMode = 'aldermen';
      } else {
        listMode = 'none';
      }
      currentSeat = null;
      continue;
    }

    // Inline "Name, Title" (Mayor, City Clerk, Clerk, City Collector)
    const inlineSuffix =
      /^([A-Za-z][A-Za-z .'-]+?),\s*(Mayor|City\s+Clerk|Clerk|City\s+Collector)$/iu.exec(line);
    if (inlineSuffix?.[1] && inlineSuffix[2]) {
      const roleRaw = inlineSuffix[2];
      if (/^Mayor$/iu.test(roleRaw)) {
        pushOfficer({ officeTitle: 'Mayor', bodyName: null, rawName: inlineSuffix[1] });
      } else if (/Collector$/iu.test(roleRaw)) {
        pushOfficer({ officeTitle: 'City Collector', bodyName: null, rawName: inlineSuffix[1] });
      }
      // City/Village Clerks in MO 4th-class cities/villages are appointed; skip clerk lines.
      continue;
    }

    if (
      /^(?:City\s+Clerk|Clerk|Phone|Fax|Email|P\.?\s*O\.?\s*Box|City\s+Hall|Hurdland\s+City\s+Hall)\b/iu.test(
        line,
      )
    ) {
      continue;
    }
    if (/\d|@/u.test(line)) continue;

    if (listMode === 'aldermen') {
      pushOfficer({
        officeTitle: 'Alderman',
        bodyName: 'Board of Aldermen',
        seat: currentSeat,
        rawName: line,
      });
    } else if (listMode === 'trustees') {
      pushOfficer({
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        rawName: line,
      });
    }
  }

  return rows;
}

/** Networked entry point for `shape: 'midwest_local_book'` directories. */
export async function readMidwestLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }
  if (
    entry.turnover_hold_on !== null &&
    readOn >= entry.turnover_hold_on &&
    (entry.edition_date === null || entry.edition_date < entry.turnover_hold_on)
  ) {
    return finalizeDirectoryRead(entry.directory, entry.edition_link.direct_url, [], 0, []);
  }

  const fetched = await streamTransient(
    ctx,
    entry.edition_link.direct_url,
    entry.state,
    entry.max_bytes ?? undefined,
  );
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    let rows: readonly DirectoryRow[];
    switch (entry.directory) {
      case 'ia-scott-bistate-directory':
      case 'ia-muscatine-bistate-directory':
        rows = parseIaBiStatePages(pages, entry, fetched.finalUrl, readOn);
        break;
      default:
        rows = [];
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
  }

  const html = fetched.bytes.toString('utf8');
  let rows: DirectoryRow[];
  switch (entry.directory) {
    case 'mn-olmsted-march-2024-townships':
      rows = parseMnOlmstedMarch2024Html(html, fetched.finalUrl, readOn, entry.directory);
      break;
    case 'mo-knox-municipal-directory':
      rows = parseMoKnoxMunicipalHtml(
        html,
        fetched.finalUrl,
        readOn,
        entry.directory,
        entry.edition_date,
      );
      break;
    default:
      rows = [];
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, 1, []);
}
