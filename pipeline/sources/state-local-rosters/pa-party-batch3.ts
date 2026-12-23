// Sitting Pennsylvania Democratic State Committee members representing Lancaster
// County (25 P.S. § 2831, 2026-2030 four-year term) published on lancasterdems.com.
// Reads only member names inside the #state section; omits obfuscated email scripts.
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

export const SOURCE_IDS = ['pa-lancaster-democratic-state-committee'] as const;

const DIRECTORY = SOURCE_IDS[0];
const URL = 'https://www.lancasterdems.com/about/';
const UNIT_NAME = 'Lancaster County Democratic Party';
const OFFICE_TITLE = 'State Committee Member';
const SEP = ' … ';

export const PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE: DirectorySource = {
  key: DIRECTORY,
  state: 'PA',
  name: 'Pennsylvania Democratic State Committee - Lancaster County Democrats',
  publisher: 'Lancaster County Democratic Committee',
  url: URL,
  hosts: ['www.lancasterdems.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'party', 'officeTitle'],
  notes:
    'Current sitting Pennsylvania Democratic State Committee members representing Lancaster County. Reads only member heading names inside the #state section; drops all contact scripts and email links.',
};

export const PA_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = [
  PA_LANCASTER_DEMOCRATIC_STATE_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:vacan\w*|open|unfilled|unknown|pending|resigned|deceased|interim|acting|former|removed|tbd|none)\b/iu;

export function paBatch3Period(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-06-01' && day < '2030-06-01';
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

export function parseLancasterDemocraticStateCommittee(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory: DIRECTORY, url: URL } as const;
  if (!paBatch3Period(today)) return invalid;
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

  const section = $('#state');
  if (section.length !== 1) return invalid;
  if (!/Pennsylvania Democratic State Committee/iu.test(words(section.find('h2').first().text()))) {
    return invalid;
  }

  const parsed: HolderName[] = [];
  let unread = 0;

  for (const h3 of section.find('.et_pb_text_inner h3').toArray()) {
    const raw = words($(h3).text());
    if (!raw) continue;
    const holder = cleanPerson(raw);
    if (!holder) {
      unread++;
      continue;
    }
    parsed.push(holder);
  }

  const counts = new Map<string, number>();
  for (const h of parsed) {
    const id = personId(h);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }

  const candidates: DirectoryRow[] = [];
  for (const holder of parsed) {
    if (counts.get(personId(holder)) !== 1) {
      unread++;
      continue;
    }
    const row = directoryRow({
      directory: DIRECTORY,
      unit: { state: 'PA', kind: null, name: UNIT_NAME, county: 'Lancaster County' },
      officeTitle: OFFICE_TITLE,
      holder,
      party: 'democratic',
      sourceUrl: URL,
      quote: ['Pennsylvania Democratic State Committee', 'Lancaster County', holder.full].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length < 2) return invalid;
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

export async function readLancasterDemocraticStateCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  if (!paBatch3Period(ctx.today)) return { kind: 'not_found', directory: DIRECTORY, url: URL };
  const parts: Uint8Array[] = [];
  const maxBytes = 1_500_000;
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: URL,
      state: 'PA',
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
  return parseLancasterDemocraticStateCommittee(
    new TextDecoder('utf-8').decode(Buffer.concat(parts)),
    ctx.today,
  );
}
