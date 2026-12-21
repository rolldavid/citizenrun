// The Illinois judiciary lists a circuit court clerk under each county.
// A paragraph can hold many counties. Read only the first line after each
// heading and leave the courthouse and contact lines out of the proof.
import { load } from 'cheerio';
import { decodeHtml } from '../../crawlers/text-decode.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const IL_CIRCUIT_CLERKS: DirectorySource = {
  key: 'il-courts-circuit-clerks',
  state: 'IL',
  name: 'Circuit Court Clerks',
  publisher: 'Illinois Judicial Branch',
  url: 'https://www.illinoiscourts.gov/circuit-court-clerks/',
  hosts: ['www.illinoiscourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-17' },
  fields: ['officeTitle', 'holder'],
  notes:
    'One entry per county in the circuit court clerk directory. Use the county heading and clerk name only. Do not use the address or telephone lines.',
};

const ROLE = 'Circuit Court Clerk';
export function illinoisClerkOfficeTitle(county: string, role: string): string | null {
  return role === ROLE && county.endsWith(' County')
    ? county + ' Clerk of the Circuit Court'
    : null;
}

type IllinoisClerkRow = {
  readonly directory: string;
  readonly unit_name: string;
  readonly unit_kind: string | null;
  readonly office_title: string | null;
  readonly source_url: string;
  readonly read_on: string;
};

// The directory disagreed with an existing holder name in these counties.
// Keep the evidence available for review without placing a second clerk.
const pendingReview = new Set(['Macoupin County', 'Randolph County', 'Sangamon County']);

export function inIllinoisClerkScope(row: IllinoisClerkRow, today: string): boolean {
  const age = Date.parse(today) - Date.parse(row.read_on);
  return (
    row.directory === IL_CIRCUIT_CLERKS.key &&
    row.source_url === IL_CIRCUIT_CLERKS.url &&
    row.unit_kind === 'county' &&
    row.office_title === ROLE &&
    illinoisClerkOfficeTitle(row.unit_name, row.office_title) !== null &&
    !pendingReview.has(row.unit_name) &&
    row.read_on >= '2026-12-17' &&
    age >= 0 &&
    age <= 7 * 86400000
  );
}

export function readIllinoisClerkPage(html: string, readOn: string): DirectoryRead {
  const { key: directory, url } = IL_CIRCUIT_CLERKS;
  const invalid = { kind: 'format', directory, url } as const;
  const $ = load(html);
  const article = $('article.main-content');
  if (
    article.length !== 1 ||
    words(article.find('h1').text().split('|')[0] ?? '') !== IL_CIRCUIT_CLERKS.name
  )
    return invalid;
  const seen = new Set<string>();
  const all: DirectoryRow[] = [];
  let unread = 0;
  for (const paragraph of article.find('.row > div > p').toArray()) {
    const nodes = $(paragraph)
      .contents()
      .toArray()
      .filter((node) => $(node).is('br') || words($(node).text()) !== '');
    for (let i = 0; i < nodes.length; i++) {
      const heading = nodes[i];
      if (!heading || !$(heading).is('strong')) continue;
      let county = words($(heading).text());
      // Rock Island spans two adjacent bold runs.
      const next = nodes[i + 1];
      if (county === 'Rock' && next && $(next).is('strong') && words($(next).text()) === 'Island') {
        county = 'Rock Island';
        i++;
      }
      if (!/^[A-Z][a-zA-Z. ]{1,30}$/u.test(county)) return invalid;
      const name = county === 'DeWitt' ? 'De Witt County' : county + ' County';
      if (seen.has(name)) return invalid;
      seen.add(name);
      const start = nodes[i + 1],
        value = nodes[i + 2],
        end = nodes[i + 3];
      if (!start || !$(start).is('br') || value?.nodeType !== 3 || !end || !$(end).is('br')) {
        unread++;
        continue;
      }
      const raw = words($(value).text());
      const holder = holderName(raw);
      if (
        !holder ||
        holder.full !== raw ||
        /\b(?:acting|appointed|deputy|interim|vacancy|vacant|unknown|clerk|circuit|office|court|county|courthouse|center|street|road|avenue|building|box|and)\b/iu.test(
          raw,
        ) ||
        /,(?! (?:Jr\.?|Sr\.?|II|III|IV|V)$)/iu.test(raw)
      ) {
        unread++;
        continue;
      }
      all.push(
        directoryRow({
          directory,
          unit: { state: 'IL', kind: 'county', name, county: null },
          officeTitle: ROLE,
          holder,
          sourceUrl: url,
          quote: county + ' ' + raw,
          readOn,
        }),
      );
    }
  }
  if (seen.size !== 102 || !seen.has('Adams County') || !seen.has('Woodford County'))
    return invalid;
  const { rows, droppedContact } = cleanRows(all);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readIllinoisCircuitClerks(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = IL_CIRCUIT_CLERKS;
  const body = await fetchBody(ctx, url, { state: 'IL', class: 'adapter', maxBytes: 2_000_000 });
  if (body.kind !== 'ok') return readFailure(directory, body);
  if (body.finalUrl !== url) return { kind: 'format', directory, url };
  return readIllinoisClerkPage(decodeHtml(body.bytes, body.contentType), ctx.today);
}
