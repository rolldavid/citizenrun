// Sitting Kootenai County Republican Central Committee Precinct Committeemen
// (Idaho Code § 34-502, 2026-2028 term) published on kootenaigop.org.
// Strips all precinct email links and invisible joiners at parse time.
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

export const SOURCE_IDS = ['id-kootenai-republican-precinct-committeemen'] as const;

const DIRECTORY = SOURCE_IDS[0];
const URL = 'https://www.kootenaigop.org/precinct-committeemen';
const UNIT_NAME = 'Kootenai County Republican Party';
const ROLE_PREFIX = 'Precinct Committeeman, Precinct ';
const SEP = ' … ';

export const ID_KOOTENAI_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: DIRECTORY,
  state: 'ID',
  name: 'Precinct Committeemen - Kootenai County Republican Central Committee',
  publisher: 'Kootenai County Republican Central Committee',
  url: URL,
  hosts: ['www.kootenaigop.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Current Kootenai County Republican Precinct Committeemen across legislative districts 2-5. Strips all mailto links and email addresses at parse time; skips vacancies.',
};

export const ID_PARTY_BATCH2_SOURCES: readonly DirectorySource[] = [
  ID_KOOTENAI_REPUBLICAN_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

export function idBatch2Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-05-27' && day < '2028-05-27';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u200d', '')
      .replaceAll('\u200b', '')
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'"),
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

export function parseKootenaiRepublicanCommitteemen(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: URL } as const;
  if (!idBatch2Period(today)) return invalid;
  const $ = load(html);
  if (
    $('a[href]')
      .toArray()
      .some((a) =>
        /\b(?:terms of use|terms of service|terms and conditions|use policy)\b/iu.test(
          words($(a).text()) + ' ' + ($(a).attr('href') ?? ''),
        ),
      )
  ) {
    return { kind: 'refused', directory: DIRECTORY, url: URL, status: 200 };
  }
  const title = words($('title').text());
  if (!/Precinct Committeemen/iu.test(title) || !/Kootenai/iu.test(title)) return invalid;

  const parsed: { readonly code: string; readonly holder: HolderName }[] = [];
  const seenCodes = new Set<string>();
  const dupCodes = new Set<string>();
  let unread = 0;

  for (const p of $('.sqs-html-content p').toArray()) {
    const clone = $(p).clone();
    clone.find('a').remove();
    const fullLine = words(clone.text().replaceAll('\u200d', '').replaceAll('\u200b', ''));
    const codeMatch = /^Precinct\s+(\d{3})\s*:/iu.exec(fullLine);
    if (!codeMatch?.[1]) continue;
    const code = codeMatch[1];
    if (seenCodes.has(code)) dupCodes.add(code);
    seenCodes.add(code);

    const strongName = words(clone.find('strong').first().text());
    const afterColon = words(fullLine.slice(codeMatch[0].length).replace(/\S+@\S+/gu, ''));
    const holder = cleanPerson(strongName || afterColon);
    if (!holder) {
      unread++;
      continue;
    }
    parsed.push({ code, holder });
  }

  const personCounts = new Map<string, number>();
  for (const item of parsed) {
    const id = personId(item.holder);
    personCounts.set(id, (personCounts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (dupCodes.has(item.code) || personCounts.get(personId(item.holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: DIRECTORY,
      unit: { state: 'ID', kind: null, name: UNIT_NAME, county: 'Kootenai County' },
      officeTitle: ROLE_PREFIX + item.code,
      seat: item.code,
      holder: item.holder,
      party: 'republican',
      sourceUrl: URL,
      quote: [
        'Kootenai County Republican Central Committee',
        `Precinct ${item.code}`,
        item.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 20) return invalid;
  return {
    kind: 'ok',
    directory: DIRECTORY,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readKootenaiRepublicanCommitteemen(ctx: RunContext): Promise<DirectoryRead> {
  if (!idBatch2Period(ctx.today)) return { kind: 'not_found', directory: DIRECTORY, url: URL };
  const parts: Uint8Array[] = [];
  const maxBytes = 1_500_000;
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: URL,
      state: 'ID',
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
  if (result.kind !== 'streamed') return readFailure(DIRECTORY, failureOf(URL, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== URL) {
    return { kind: 'fetch_error', directory: DIRECTORY, url: URL };
  }
  return parseKootenaiRepublicanCommitteemen(
    new TextDecoder('utf-8').decode(Buffer.concat(parts)),
    ctx.today,
  );
}
