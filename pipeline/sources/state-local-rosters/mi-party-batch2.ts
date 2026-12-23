// Sitting Oakland County Democratic Party (Michigan) Executive Committee Officers
// and Congressional District Representatives (MCL § 168.599, 2025-2027 term).
// Drops all E-mail anchor links and honorific prefixes at parse time.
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

export const SOURCE_IDS = ['mi-oakland-democratic-officers'] as const;

const OAKLAND_DEM_URL = 'https://www.oaklandcountydemocrats.org/officers-committees';
const SEP = ' … ';

export const MI_OAKLAND_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Officers & Committees — Oakland County Democratic Party',
  publisher: 'Oakland County Democratic Party',
  url: OAKLAND_DEM_URL,
  hosts: ['www.oaklandcountydemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Sitting Oakland County Democratic Party executive officers, Officers-at-Large, and Congressional District Representatives. Strips honorifics and removes all mailto E-mail links at parse time.',
};

export const MI_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  MI_OAKLAND_DEMOCRATIC_OFFICERS,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

const HONORIFIC_RE = /^(?:Congresswoman|Congressman|Commissioner|Senator|Rep\.?|Hon\.?)\s+/iu;

const ALLOWED_ROLE_RE =
  /^(?:Chair|Statutory Vice-Chair|(?:First|Second|Third) Vice-Chair|Corresponding Secretary|Recording Secretary|Treasurer|Parliamentarian|Immediate Past Chair|Officer-at-Large|\d+(?:st|nd|rd|th) CD Representative)$/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function miOaklandPeriod(day: string): boolean {
  return validDay(day) && day >= '2025-01-01' && day < '2028-01-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'").replace(HONORIFIC_RE, ''),
  );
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

export function parseOaklandDemocraticOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: OAKLAND_DEM_URL } as const;
  if (!miOaklandPeriod(day)) return invalid;

  const $ = load(html);
  if (!/Oakland County Democratic Party/iu.test(words($('title').text()))) return invalid;

  // Locate the section starting at "OCDP Officers" heading and read its paragraph lines.
  const heading = $('h1,h2,h3,h4')
    .toArray()
    .find((h) => /^OCDP Officers$/iu.test(words($(h).text())));
  if (!heading) return invalid;

  const container = $(heading).closest('.sqs-html-content');
  const lines: string[] = [];
  let inSection = false;
  for (const child of container.children().toArray()) {
    const tag = child.tagName.toLowerCase();
    const text = words($(child).text());
    if (/^h[1-4]$/u.test(tag)) {
      if (/^OCDP Officers$/iu.test(text)) {
        inSection = true;
        continue;
      }
      if (inSection) break;
    }
    if (!inSection) continue;
    const itemEls = tag === 'ul' || tag === 'ol' ? $(child).find('li').toArray() : [child];
    for (const itemEl of itemEls) {
      const clone = $(itemEl).clone();
      clone.find('a').each((_, a) => {
        const href = $(a).attr('href') ?? '';
        const aText = words($(a).text());
        if (href.startsWith('mailto:') || /^e-?mail$/iu.test(aText)) {
          $(a).remove();
        }
      });
      clone.find('br').replaceWith(' ');
      const cleaned = words(clone.text().replace(/,\s*$/u, ''));
      if (cleaned) lines.push(cleaned);
    }
  }

  const parsed: {
    readonly role: string;
    readonly seat: string | null;
    readonly holder: HolderName;
    readonly quote: string;
  }[] = [];

  for (const line of lines) {
    // Handle lines like "Aaron Martinez, Officer-at-Large, Nicole Wells Stallworth, Officer-at-Large"
    const segments = line.split(
      /,\s*(?=[A-Z][\p{L}'’.-]+\s+[A-Z][\p{L}'’.-]+(?:\s+[A-Z][\p{L}'’.-]+)*,\s*)/u,
    );
    for (const seg of segments) {
      const comma = seg.lastIndexOf(',');
      if (comma < 1) continue;
      const rawName = words(seg.slice(0, comma));
      const rawRole = words(seg.slice(comma + 1).replace(/,\s*E-?mail$/iu, ''));
      if (!ALLOWED_ROLE_RE.test(rawRole)) continue;
      const holder = cleanPerson(rawName);
      if (!holder) continue;
      const cdMatch = /^(\d+(?:st|nd|rd|th) CD) Representative$/iu.exec(rawRole);
      parsed.push({
        role: rawRole,
        seat: cdMatch?.[1] ?? null,
        holder,
        quote: ['OCDP Officers', holder.full, rawRole].join(SEP),
      });
    }
  }

  if (parsed.length < 10) return invalid;

  const seenPeople = new Set<string>();
  const ambiguousPeople = new Set<string>();
  for (const item of parsed) {
    const pk = personId(item.holder);
    if (seenPeople.has(pk)) ambiguousPeople.add(pk);
    seenPeople.add(pk);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (ambiguousPeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MI',
        kind: null,
        name: 'Oakland County Democratic Party',
        county: 'Oakland County',
      },
      officeTitle: item.role,
      seat: item.seat,
      holder: item.holder,
      party: 'democratic',
      sourceUrl: OAKLAND_DEM_URL,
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
    counts: countsOf(rows, 1, droppedContact, Math.max(0, lines.length - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readOaklandDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!miOaklandPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: OAKLAND_DEM_URL };
  }
  const parts: Uint8Array[] = [];
  let total = 0;
  const maxBytes = 1_500_000;
  const result = await ctx.fetcher.stream(
    {
      url: OAKLAND_DEM_URL,
      state: 'MI',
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
  if (result.kind !== 'streamed') return readFailure(key, failureOf(OAKLAND_DEM_URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== OAKLAND_DEM_URL) {
    return { kind: 'fetch_error', directory: key, url: OAKLAND_DEM_URL };
  }
  return parseOaklandDemocraticOfficers(new TextDecoder().decode(Buffer.concat(parts)), ctx.today);
}
