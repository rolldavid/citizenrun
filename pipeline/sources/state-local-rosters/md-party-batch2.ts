// Sitting Calvert County Republican Central Committee roster (Md. Code,
// Election Law § 4-203(d), 9 members, 2026-2030 term). Strips all mailto links
// and email addresses at parse time.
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

export const SOURCE_IDS = ['md-calvert-republican-central-committee'] as const;

const DIRECTORY = SOURCE_IDS[0];
const URL = 'https://www.calvertgop.org/central-committee';
const EXPECTED_TITLE = 'Calvert GOP Leaders — Calvert County Republican Party';
const UNIT_NAME = 'Calvert County Republican Party';
const OFFICE_TITLE = 'Central Committee Member';
const SEP = ' … ';

export const MD_CALVERT_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: DIRECTORY,
  state: 'MD',
  name: 'Calvert County Republican Central Committee Members',
  publisher: 'Calvert County Republican Central Committee',
  url: URL,
  hosts: ['www.calvertgop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.calvertgop.org/terms-of-service',
    sentence: 'Use this website lawfully.',
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'role'],
  notes:
    'Current nine-member Calvert County Republican Central Committee. Reviewed Terms of Service on 2026-12-22 (lawful use and SMS opt-in only; no automated access or reuse restriction). Strips all mailto links and email paragraphs at parse time.',
};

export const MD_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  MD_CALVERT_REPUBLICAN_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none|non-member)\b/iu;

const ALLOWED_ROLE =
  /^(?:Chair|Chairman|Chairwoman|Vice Chairman|Vice Chair|Secretary|Treasurer|Member)$/iu;

export function mdBatch2Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-11-17' && day < '2030-11-19';
}

function cleanMemberName(raw: string): HolderName | null {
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

export function parseCalvertParty(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: URL } as const;
  if (!mdBatch2Period(today)) return invalid;

  const $ = load(html);
  if (words($('title').text()) !== EXPECTED_TITLE) return invalid;

  const unexpectedTerms = $('a[href]')
    .toArray()
    .some((a) => {
      const text = words($(a).text());
      const href = $(a).attr('href') ?? '';
      if (href === '/terms-of-service' || href === 'https://www.calvertgop.org/terms-of-service') {
        return false;
      }
      return /\b(?:terms of use|terms of service|terms and conditions|terms & conditions|use policy)\b/iu.test(
        text + ' ' + href,
      );
    });
  if (unexpectedTerms) return { kind: 'refused', directory: DIRECTORY, url: URL, status: 200 };

  const hasSectionHeading = $('h1, h2, h3')
    .toArray()
    .some((h) => words($(h).text()) === 'Calvert County Republican Central Committee Members');
  if (!hasSectionHeading) return invalid;

  const blocks = $('div.sqs-html-content').toArray();
  const parsed: { readonly holder: HolderName; readonly role: string }[] = [];
  let cardsSeen = 0;

  for (const block of blocks) {
    const h3 = $(block).children('h3');
    const strong = $(block).find('p > strong').first();
    if (h3.length !== 1 || strong.length !== 1) continue;
    const rawRole = words(strong.text());
    if (!ALLOWED_ROLE.test(rawRole)) continue;
    cardsSeen++;

    const rawName = words(h3.text());
    const holder = cleanMemberName(rawName);
    if (!holder) continue;
    parsed.push({ holder, role: rawRole });
  }

  if (cardsSeen === 0 || cardsSeen > 12) return invalid;

  const counts = new Map<string, number>();
  for (const item of parsed) {
    const id = personId(item.holder);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (counts.get(personId(item.holder)) !== 1) continue;
    const role = /^Member$/iu.test(item.role) ? null : item.role;
    const row = directoryRow({
      directory: DIRECTORY,
      unit: {
        state: 'MD',
        kind: null,
        name: UNIT_NAME,
        county: 'Calvert County',
      },
      holder: item.holder,
      officeTitle: OFFICE_TITLE,
      role,
      party: 'Republican',
      sourceUrl: URL,
      quote: [
        'Calvert County Republican Central Committee Members',
        item.holder.full,
        item.role,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  if (candidates.length === 0 || candidates.length > 9) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;

  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 1, droppedContact, Math.max(0, cardsSeen - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readCalvertParty(ctx: RunContext): Promise<DirectoryRead> {
  if (!mdBatch2Period(ctx.today)) {
    return { kind: 'not_found', directory: DIRECTORY, url: URL };
  }
  const maxBytes = 600_000;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: URL,
      state: 'MD',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > maxBytes)
          return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(URL, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== URL) {
    return { kind: 'fetch_error', directory: DIRECTORY, url: URL };
  }
  return parseCalvertParty(Buffer.concat(parts).toString('utf8'), ctx.today);
}
