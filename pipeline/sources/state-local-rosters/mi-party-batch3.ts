// Certified August 4, 2026 Michigan County Precinct Delegate winners across nine
// Michigan counties published on Enhanced Voting (MCL § 168.624, 2026-2028 two-year term):
// Leelanau, Delta, Newaygo, Van Buren, Branch, Isabella, Gratiot, Iosco, and Osceola.
// Reads only official certified election results (isOfficialResults === true), excludes
// write-in placeholders and unresolved boundary ties, and contains zero personal contact data.
import { nameKey } from '@citizenrun/shared';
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

export const SOURCE_IDS = ['mi-ev-precinct-delegates'] as const;

const EV_API_BASE = 'https://app.enhancedvoting.com/results/public/api/elections';
const SEP = ' … ';

export type MiEvCountySpec = {
  readonly county: string;
  readonly slug: string;
  readonly electionId: string;
};

export const MI_EV_COUNTIES: readonly MiEvCountySpec[] = [
  {
    county: 'Leelanau',
    slug: 'leelanau-county-mi',
    electionId: '20260804_LeelanauAugust2026Primary',
  },
  { county: 'Delta', slug: 'delta-county-mi', electionId: 'August2026Election' },
  { county: 'Newaygo', slug: 'newaygo-county-mi', electionId: 'August2026PrimaryElection' },
  { county: 'Van Buren', slug: 'van-buren-county-mi', electionId: 'Primary2026' },
  { county: 'Branch', slug: 'branch-county-mi', electionId: 'August2026Primary' },
  { county: 'Isabella', slug: 'isabella-county-mi', electionId: 'August2026Primary' },
  { county: 'Gratiot', slug: 'gratiot-county-mi', electionId: 'GratiotCountyPrimary2026' },
  { county: 'Iosco', slug: 'iosco-county-mi', electionId: 'AugustPrimary2026' },
  { county: 'Osceola', slug: 'osceola-county-mi', electionId: 'August2026' },
  { county: 'Lake', slug: 'lake-county-mi', electionId: 'Aug-2026-Primary' },
] as const;

export function miEvDataUrl(spec: MiEvCountySpec): string {
  return `${EV_API_BASE}/${spec.slug}/${spec.electionId}/data`;
}

export const MI_EV_PRECINCT_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'August 4, 2026 Official Primary Precinct Delegates (10 Michigan Counties)',
  publisher: 'Michigan County Clerks via Enhanced Voting',
  url: `${EV_API_BASE}/leelanau-county-mi/20260804_LeelanauAugust2026Primary/data`,
  hosts: ['app.enhancedvoting.com'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.enhancedvoting.com/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party', 'termStart', 'termEnd'],
  notes:
    'Certified August 4, 2026 Primary Election precinct delegate winners across nine Michigan counties (Leelanau, Delta, Newaygo, Van Buren, Branch, Isabella, Gratiot, Iosco, Osceola) under MCL § 168.624 (2026-2028 term). Requires isOfficialResults === true, excludes write-in placeholders and unresolved boundary ties, and carries zero personal contact fields.',
};

export const MI_PARTY_BATCH3_SOURCES: readonly DirectorySource[] = [
  MI_EV_PRECINCT_DELEGATES,
] as const;

type LocalizedText = { readonly languageId?: string | null; readonly text?: string | null };

type EvOption = {
  readonly name?: readonly LocalizedText[] | string | null;
  readonly voteCount?: number | null;
  readonly isWriteIn?: boolean | null;
  readonly party?: {
    readonly abbreviation?: string | null;
    readonly name?: readonly LocalizedText[] | string | null;
  } | null;
};

type EvBallotItem = {
  readonly name?: readonly LocalizedText[] | string | null;
  readonly voteFor?: readonly LocalizedText[] | string | null;
  readonly partyName?: readonly LocalizedText[] | string | null;
  readonly summaryResults?: { readonly ballotOptions?: readonly EvOption[] | null } | null;
};

type EvElectionPayload = {
  readonly isOfficialResults?: boolean | null;
  readonly election?: {
    readonly isOfficialResults?: boolean | null;
    readonly electionDate?: string | null;
  } | null;
  readonly ballotItems?: readonly EvBallotItem[] | null;
};

const WRITEIN_OR_JUNK =
  /\b(?:write-?in|overvote|undervote|unresolved|no\s+candidate|vacan\w*|unfilled|none|scattered)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function miEvPeriod(day: string): boolean {
  return validDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

function localized(val: readonly LocalizedText[] | string | null | undefined): string {
  if (typeof val === 'string') return words(val);
  if (!val || val.length === 0) return '';
  const en = val.find((x) => x.languageId === 'en') ?? val[0];
  return words(en?.text ?? '');
}

function titleCaseIfAllCaps(s: string): string {
  const letters = s.replace(/[^A-Za-z]/gu, '');
  if (!letters || letters !== letters.toUpperCase()) return s;
  return s
    .toLowerCase()
    .replace(/\b([a-z])/gu, (m) => m.toUpperCase())
    .replace(/\b(Ii|Iii|Iv)\b/gu, (m) => m.toUpperCase())
    .replace(/\bMc([a-z])/gu, (_, c: string) => 'Mc' + c.toUpperCase())
    .replace(/\bO'([a-z])/gu, (_, c: string) => "O'" + c.toUpperCase());
}

function cleanPerson(raw: string): HolderName | null {
  let s = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/"[^"]*"/gu, ' ')
      .replace(/\([^)]*\)/gu, ' '),
  );
  // Flip "Last, First Middle" ballot names if needed
  const commaParts = s.split(',');
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV)$/iu.test(words(commaParts[1]))
  ) {
    s = words(`${commaParts[1]} ${commaParts[0]}`);
  }
  s = titleCaseIfAllCaps(s);
  if (!s || s.includes('@') || WRITEIN_OR_JUNK.test(s)) return null;
  const holder = holderName(s);
  if (!holder || holder.full !== s || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(s, holder)) return null;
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

function extractPrecinctSeat(contestTitle: string): string {
  let seat = contestTitle
    .replace(/\s*\((?:DEM|REP|Democratic|Republican)\)\s*$/iu, '')
    .replace(/^Delegate\s+(?:to\s+County\s+Convention\s+)?(?:for\s+)?/iu, '')
    .replace(/\s+Delegate\s+to\s+County\s+Convention$/iu, '')
    .replace(/\s+Delegate$/iu, '')
    .replace(/^Precinct\s+Delegate\s*[-–—:,]?\s*/iu, '');
  seat = words(seat);
  return seat || contestTitle;
}

function detectParty(
  contest: EvBallotItem,
  option: EvOption,
  contestTitle: string,
): 'democratic' | 'republican' | null {
  const combined = [
    localized(contest.partyName),
    option.party?.abbreviation ?? '',
    localized(option.party?.name),
    contestTitle,
  ].join(' ');
  if (/\b(?:DEM|Democratic?)\b/iu.test(combined)) return 'democratic';
  if (/\b(?:REP|Republican)\b/iu.test(combined)) return 'republican';
  return null;
}

export function parseMiEvCountyPayload(
  payload: EvElectionPayload,
  spec: MiEvCountySpec,
  day: string,
): { readonly rows: DirectoryRow[]; readonly skipped: number } | null {
  if (!miEvPeriod(day)) return null;
  const isOfficial = payload.election?.isOfficialResults ?? payload.isOfficialResults;
  if (isOfficial !== true) return null;

  const items = payload.ballotItems;
  if (!items || items.length === 0) return null;

  const sourceUrl = miEvDataUrl(spec);
  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  for (const contest of items) {
    const title = localized(contest.name);
    if (!/\bDelegate\b/iu.test(title)) continue;

    const vfText = localized(contest.voteFor);
    const vfMatch = /(\d+)/u.exec(vfText);
    const voteFor = vfMatch?.[1] ? Math.max(1, Number.parseInt(vfMatch[1], 10)) : 1;

    const options = contest.summaryResults?.ballotOptions ?? [];
    const eligible = options
      .filter((o) => {
        if (o.isWriteIn) return false;
        const name = localized(o.name);
        if (!name || WRITEIN_OR_JUNK.test(name)) return false;
        return typeof o.voteCount === 'number' && o.voteCount > 0;
      })
      .sort((a, b) => (b.voteCount ?? 0) - (a.voteCount ?? 0));

    let winners = eligible.slice(0, voteFor);
    // Exclude unresolved boundary ties at the voteFor cutoff
    if (
      eligible.length > voteFor &&
      (eligible[voteFor - 1]?.voteCount ?? 0) === (eligible[voteFor]?.voteCount ?? 0)
    ) {
      const tieVotes = eligible[voteFor - 1]?.voteCount ?? 0;
      winners = winners.filter((o) => (o.voteCount ?? 0) > tieVotes);
    }

    const seat = extractPrecinctSeat(title);
    for (const w of winners) {
      const party = detectParty(contest, w, title);
      if (!party) {
        skipped++;
        continue;
      }
      const holder = cleanPerson(localized(w.name));
      if (!holder) {
        skipped++;
        continue;
      }
      const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
      const dedup = spec.slug + ':' + party + ':' + seat.toLowerCase() + ':' + personId(holder);
      if (seen.has(dedup)) continue;
      seen.add(dedup);

      const row = directoryRow({
        directory: SOURCE_IDS[0],
        unit: {
          state: 'MI',
          kind: null,
          name: `${spec.county} County ${partyLabel} Party`,
          county: `${spec.county} County`,
        },
        officeTitle: `${partyLabel} Precinct Delegate`,
        seat,
        holder,
        party,
        termStart: '2026-08-04',
        termEnd: '2028-08-08',
        sourceUrl,
        quote: [`${spec.county} County August 2026 Primary`, title, holder.full].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  }

  return candidates.length > 0 ? { rows: candidates, skipped } : null;
}

export function parseMiEvCounties(
  entries: readonly { readonly spec: MiEvCountySpec; readonly payload: EvElectionPayload }[],
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MI_EV_PRECINCT_DELEGATES.url } as const;
  if (!miEvPeriod(day) || entries.length === 0) return invalid;

  const all: DirectoryRow[] = [];
  let totalSkipped = 0;
  let pages = 0;

  for (const entry of entries) {
    const parsed = parseMiEvCountyPayload(entry.payload, entry.spec, day);
    if (!parsed) continue;
    pages++;
    all.push(...parsed.rows);
    totalSkipped += parsed.skipped;
  }

  const { rows, droppedContact } = cleanRows(all);
  if (rows.length < 10) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pages, droppedContact, totalSkipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMiEvPrecinctDelegates(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!miEvPeriod(ctx.today)) {
    return { kind: 'not_found', directory: key, url: MI_EV_PRECINCT_DELEGATES.url };
  }

  const loaded: { readonly spec: MiEvCountySpec; readonly payload: EvElectionPayload }[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let firstFailure: ReturnType<typeof failureOf> | null = null;
  const maxBytes = 10_000_000;

  for (const spec of MI_EV_COUNTIES) {
    const url = miEvDataUrl(spec);
    const parts: Uint8Array[] = [];
    let total = 0;
    const result = await ctx.fetcher.stream(
      {
        url,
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
    if (result.kind !== 'streamed') {
      const f = failureOf(url, result);
      firstFailure ??= f;
      if (f.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
      failed.push(url);
      continue;
    }
    try {
      const payload = JSON.parse(
        new TextDecoder().decode(Buffer.concat(parts)),
      ) as EvElectionPayload;
      loaded.push({ spec, payload });
    } catch {
      failed.push(url);
    }
  }

  if (loaded.length === 0) {
    return readFailure(
      key,
      firstFailure ?? { kind: 'fetch_error', url: MI_EV_PRECINCT_DELEGATES.url },
    );
  }

  const parsed = parseMiEvCounties(loaded, ctx.today);
  if (parsed.kind !== 'ok') return parsed;
  return { ...parsed, refused, failed };
}
