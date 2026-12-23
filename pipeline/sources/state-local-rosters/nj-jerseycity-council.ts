// City of Jersey City, New Jersey City Council sitting members from the official Jersey City
// City Council page (`https://www.jerseycitynj.gov/cityhall/CityCouncil`).
//
// Jersey City elects nine City Council Members: six Ward representatives (Wards A through F) and
// three At-Large representatives. Reads ONLY the official City Council member links (`a.rmLink`)
// naming each member, seat, and optional leadership role (`Council President`).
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['nj-jerseycity-council'] as const;

export const NJ_JERSEYCITY_COUNCIL_URL = 'https://www.jerseycitynj.gov/cityhall/CityCouncil';

export const NJ_JERSEYCITY_COUNCIL: DirectorySource = {
  key: 'nj-jerseycity-council',
  state: 'NJ',
  name: 'City of Jersey City Municipal Council Roster',
  publisher: 'City of Jersey City',
  url: NJ_JERSEYCITY_COUNCIL_URL,
  hosts: ['www.jerseycitynj.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.jerseycitynj.gov/jobs/privacypolicy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Sitting City of Jersey City Council Members (Wards A-F and 3 At-Large seats) streamed without caching from www.jerseycitynj.gov; zero contact data retained.',
};

const JERSEY_CITY_UNIT: DirectoryUnit = {
  state: 'NJ',
  name: 'Jersey City',
  kind: 'city',
  county: 'Hudson',
};

const MAX_BYTES = 1_500_000;
const MEMBER_RE =
  /^(?:(Council\s+President|Council\s+Vice\s+President)\s*,\s*)?(.+?)\s*,\s*(Ward\s+[A-F]|(?:City\s+)?Council\s+At-Large)$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the Jersey City Council member links into DirectoryRows. */
export function parseJerseyCityCouncil(
  html: string,
  day: string,
  sourceUrl: string = NJ_JERSEYCITY_COUNCIL_URL,
): DirectoryRead {
  const directory = NJ_JERSEYCITY_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const links = $('a.rmLink').toArray();
  if (links.length === 0) return invalid;

  const seenWards = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let atLargeCount = 0;
  let matched = 0;
  let skipped = 0;

  for (const el of links) {
    const text = words($(el).text());
    const match = MEMBER_RE.exec(text);
    if (!match?.[2] || !match[3]) continue;
    matched += 1;

    const rawRole = match[1] ? words(match[1]) : null;
    const rawName = words(match[2]);
    const rawSeat = words(match[3]);

    let seat: string;
    if (/^Ward\s+[A-F]$/iu.test(rawSeat)) {
      seat = `Ward ${rawSeat.slice(-1).toUpperCase()}`;
      if (seenWards.has(seat)) return invalid;
      seenWards.add(seat);
    } else {
      atLargeCount += 1;
      if (atLargeCount > 3) return invalid;
      seat = 'At-Large';
    }

    if (NON_SITTING.test(rawName)) {
      skipped += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      skipped += 1;
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const role =
      rawRole === null
        ? null
        : /^Council\s+President$/iu.test(rawRole)
          ? 'President'
          : 'Vice President';

    candidates.push(
      directoryRow({
        directory,
        unit: JERSEY_CITY_UNIT,
        officeTitle: 'Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: text,
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Streams the Jersey City Council page without caching. */
export async function readJerseyCityCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NJ_JERSEYCITY_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: NJ_JERSEYCITY_COUNCIL_URL,
      class: 'adapter',
      state: 'NJ',
      maxBytes: MAX_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') {
    return readFailure(directory, failureOf(NJ_JERSEYCITY_COUNCIL_URL, result));
  }
  if (result.finalUrl !== NJ_JERSEYCITY_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: NJ_JERSEYCITY_COUNCIL_URL };
  }
  return parseJerseyCityCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
