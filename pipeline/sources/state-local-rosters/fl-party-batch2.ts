// Sitting Democratic Party of Lee County (Florida) Democratic Executive Committee
// Officers and State Committee People (Fla. Stat. § 103.091, 2024-2028 four-year term).
// Drops all email addresses at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['fl-lee-democratic-executive-committee'] as const;

const LEE_DEM_URL = 'https://leecountydems.org/dec-officers-2/';
const SEP = ' … ';

export const FL_LEE_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'DEC Officers | Democratic Party of Lee County',
  publisher: 'Democratic Party of Lee County',
  url: LEE_DEM_URL,
  hosts: ['leecountydems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'holder', 'party'],
  notes:
    'Sitting Lee County Democratic Executive Committee officers and Florida Democratic State Committee members (2024-2028 term). Discards all email address lines at parse time.',
};

export const FL_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  FL_LEE_DEMOCRATIC_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function flLeePeriod(day: string): boolean {
  return validDay(day) && day >= '2024-12-01' && day < '2028-12-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'"));
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

export function parseLeeDemocraticCommittee(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: LEE_DEM_URL } as const;
  if (!flLeePeriod(day)) return invalid;

  const $ = load(html);
  if (!/Lee County/iu.test(words($('title').text()))) return invalid;

  const unit = {
    state: 'FL',
    kind: null,
    name: 'Lee County Democratic Party',
    county: 'Lee County',
  } as const;

  const parsed: {
    readonly officeTitle: string;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];
  let totalRaw = 0;

  // 1. DEC Executive Officers: each officer card has p.et_pb_module_header (name)
  // and p.et_pb_member_position > strong (role); skip email-bearing positions.
  const nameNodes = $('p.et_pb_module_header').toArray();
  const roleNodes = $('p.et_pb_member_position')
    .toArray()
    .filter((el) => $(el).find('strong,b').length > 0 && !$(el).text().includes('@'));

  if (nameNodes.length > 0 && nameNodes.length === roleNodes.length) {
    for (let i = 0; i < nameNodes.length; i++) {
      totalRaw++;
      const holder = cleanPerson($(nameNodes[i]).text());
      const role = words($(roleNodes[i]).text());
      if (!holder || !role || role.includes('@')) continue;
      parsed.push({
        officeTitle: role,
        holder,
        quote: ['Lee County DEC Officers', holder.full, role].join(SEP),
      });
    }
  }

  // 2. State Committee People: heading "State Committee People" followed by bullet-separated names.
  const scHeading = $('h1,h2,h3,h4')
    .toArray()
    .find((h) => /^State Committee People$/iu.test(words($(h).text())));
  if (scHeading) {
    const widget = $(scHeading).closest('.elementor-widget');
    const nextEditor = widget.nextAll('.elementor-widget-text-editor').first();
    const rawText = nextEditor.text().replaceAll('\u00a0', ' ');
    for (const part of rawText.split(/[•\n]/u)) {
      const cleaned = words(part);
      if (!cleaned) continue;
      totalRaw++;
      const holder = cleanPerson(cleaned);
      if (!holder) continue;
      parsed.push({
        officeTitle: 'State Committee Member',
        holder,
        quote: ['State Committee People', holder.full].join(SEP),
      });
    }
  }

  if (parsed.length < 6) return invalid;

  const seen = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    const dedup = item.officeTitle.toLowerCase() + ':' + personId(item.holder);
    if (seen.has(dedup)) continue;
    seen.add(dedup);
    const row = directoryRow({
      directory: key,
      unit,
      officeTitle: item.officeTitle,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: LEE_DEM_URL,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, totalRaw - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readLeeDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!flLeePeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: LEE_DEM_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: LEE_DEM_URL,
      state: 'FL',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(key, failureOf(LEE_DEM_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== LEE_DEM_URL) {
    return { kind: 'fetch_error', directory: key, url: LEE_DEM_URL };
  }
  return parseLeeDemocraticCommittee(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
