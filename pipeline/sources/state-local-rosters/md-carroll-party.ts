// The Carroll County Republican Central Committee publishes its current 2026-2030
// elected members (9 at-large seats under Md. Code, Election Law s. 4-203(e)).
// Non-member officers and email links are dropped at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const directory = 'md-carroll-republican-central-committee';
const url = 'https://www.ccgop.net/ccrcc_members.html';
const pageTitle = 'Carroll County Republican Central Committee Members';
const termBanner = '2026 - 2030 Term';
const unit = 'Carroll County Republican Party';
const officeTitle = 'Central Committee Member';

export const MD_CARROLL_PARTY: DirectorySource = {
  key: directory,
  state: 'MD',
  name: pageTitle,
  publisher: 'Carroll County Republican Central Committee',
  url,
  hosts: ['www.ccgop.net'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party'],
  notes:
    'Current 2026-2030 elected members of the nine-seat Carroll County Republican Central Committee. Exclude non-member officers and drop all email links at parse time.',
};

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|appointed|non-member|treasurer|tbd|none)\b/iu;

const officerSuffix = /,\s*(?:Chair|Chairman|Chairwoman|Vice Chair|Secretary)$/iu;

function cleanText(raw: string): string {
  return words(raw.replaceAll('\u200b', '').replaceAll('\u00a0', ' '))
    .replace(/[‘’]/gu, "'")
    .replace(/[“”]/gu, '"');
}

export function carrollPartyPeriod(day: string): boolean {
  return day >= '2026-11-17' && day < '2030-11-19' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function carrollPartyMember(
  printed: string,
  day: string,
): { readonly row: DirectoryRow; readonly id: string } | null {
  if (!carrollPartyPeriod(day)) return null;
  const trimmed = cleanText(printed);
  if (!trimmed || /\bnon-member\b/iu.test(trimmed)) return null;
  const nameOnly = words(trimmed.replace(officerSuffix, ''));
  if (!nameOnly || unavailable.test(nameOnly)) return null;
  const holder = holderName(nameOnly);
  const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
  if (!holder || !id || holder.full !== nameOnly) return null;
  return {
    id,
    row: directoryRow({
      directory,
      unit: { state: 'MD', kind: null, name: unit, county: 'Carroll County' },
      holder,
      officeTitle,
      party: 'Republican',
      readOn: day,
      sourceUrl: url,
      quote: [termBanner, trimmed].join(' … '),
    }),
  };
}

export function parseCarrollParty(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!carrollPartyPeriod(today)) return invalid;
  const $ = load(html);
  if (words($('title').text()) !== pageTitle) return invalid;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };

  const bannerMatches = $('h2').filter((_, el) => cleanText($(el).text()).includes(termBanner));
  if (bannerMatches.length !== 1) return invalid;

  const blocks = $('div.paragraph').filter((_, el) => {
    const style = ($(el).attr('style') ?? '').toLowerCase();
    const hasEmailLink = $(el)
      .find('a')
      .toArray()
      .some((a) => cleanText($(a).text()) === 'Email');
    return style.includes('text-align:center') && hasEmailLink;
  });
  if (blocks.length === 0 || blocks.length > 12) return invalid;

  const parsed: { readonly row: DirectoryRow; readonly id: string }[] = [];
  let unread = 0;

  for (const el of blocks.toArray()) {
    const clone = $(el).clone();
    clone.find('a').remove();
    const label = cleanText(clone.text());
    const member = carrollPartyMember(label, today);
    if (member) parsed.push(member);
    else unread++;
  }

  const counts = new Map<string, number>();
  for (const entry of parsed) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  const candidates: DirectoryRow[] = [];
  for (const entry of parsed) {
    if (counts.get(entry.id) === 1) candidates.push(entry.row);
    else unread++;
  }
  if (candidates.length === 0 || candidates.length > 9) return invalid;

  const { rows, droppedContact } = cleanRows(candidates);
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

export async function readCarrollParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!carrollPartyPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const maxBytes = 500_000;
  const parts: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'MD',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseCarrollParty(Buffer.concat(parts).toString('utf8'), ctx.today);
}
