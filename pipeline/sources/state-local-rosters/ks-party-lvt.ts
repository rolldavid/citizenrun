// Kansas August 4, 2026 Primary precinct committeeman and committeewoman winners from county
// Live Voter Turnout (SmartResults) official XML exports (K.S.A. 25-3801, 2026-2028 term):
// 1. Douglas County, KS — summary_21.xml
// 2. Leavenworth County, KS — summary_2.xml
// 3. Butler County, KS — summary_3.xml
// 4. Anderson County, KS — summary_12.xml
//
// Emits only deterministic ballot-listed winners strictly beating write-in totals and omitting
// ties; enforces K.S.A. 25-213(d) five-vote minimum for any named write-in winner; verifies
// post-August-2026 GeneratedDate; zero personal contact fields exist in election XMLs.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanPartyHolder,
  isNoCandidateLabel,
  isWriteInLabel,
  partyPersonId,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './clarity-party-shared.ts';
import type { CandidateTally } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'ks-douglas-precinct-committee',
  'ks-leavenworth-precinct-committee',
  'ks-butler-precinct-committee',
  'ks-anderson-precinct-committee',
] as const;

export type KsLvtPartyKey = (typeof SOURCE_IDS)[number];

const MAX_XML_BYTES = 8_000_000;
const SEP = ' … ';
const KS_WRITE_IN_MIN_VOTES = 5;

const FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

type LvtCountySpec = {
  readonly key: KsLvtPartyKey;
  readonly county: string;
  readonly publisher: string;
  readonly url: string;
  readonly bodyPage: string;
};

const LVT_SPECS = [
  {
    key: SOURCE_IDS[0],
    county: 'Douglas',
    publisher: 'Douglas County Clerk',
    url: 'https://www.livevoterturnout.com/ENR/douglasksenr/21/summary_21.xml',
    bodyPage: 'https://www.livevoterturnout.com/ENR/douglasksenr/21/en/Index_21.html',
  },
  {
    key: SOURCE_IDS[1],
    county: 'Leavenworth',
    publisher: 'Leavenworth County Clerk',
    url: 'https://www.livevoterturnout.com/ENR/leavenworthksenr/2/summary_2.xml',
    bodyPage: 'https://www.livevoterturnout.com/ENR/leavenworthksenr/2/en/Index_2.html',
  },
  {
    key: SOURCE_IDS[2],
    county: 'Butler',
    publisher: 'Butler County Clerk',
    url: 'https://www.livevoterturnout.com/ENR/butlerksenr/3/summary_3.xml',
    bodyPage: 'https://www.livevoterturnout.com/ENR/butlerksenr/3/en/Index_3.html',
  },
  {
    key: SOURCE_IDS[3],
    county: 'Anderson',
    publisher: 'Anderson County Clerk',
    url: 'https://www.livevoterturnout.com/ENR/andersonksenr/12/summary_12.xml',
    bodyPage: 'https://www.livevoterturnout.com/ENR/andersonksenr/12/en/Index_12.html',
  },
] as const satisfies readonly LvtCountySpec[];

function makeSource(spec: LvtCountySpec): DirectorySource {
  return {
    key: spec.key,
    state: 'KS',
    name: `${spec.county} County Precinct Committee Members Elected August 4, 2026`,
    publisher: spec.publisher,
    url: spec.url,
    hosts: ['www.livevoterturnout.com'],
    form: 'html',
    cadence: 'weekly',
    terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-27' },
    fields: [...FIELDS],
    notes: `Official August 4, 2026 Primary SmartResults XML export for ${spec.county} County, KS (K.S.A. 25-3801, 2026-2028 term). Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman ballot winners strictly outvoting write-ins and omitting ties; zero personal contact fields.`,
  };
}

export const KS_DOUGLAS_PRECINCT_COMMITTEE: DirectorySource = makeSource(LVT_SPECS[0]);
export const KS_LEAVENWORTH_PRECINCT_COMMITTEE: DirectorySource = makeSource(LVT_SPECS[1]);
export const KS_BUTLER_PRECINCT_COMMITTEE: DirectorySource = makeSource(LVT_SPECS[2]);
export const KS_ANDERSON_PRECINCT_COMMITTEE: DirectorySource = makeSource(LVT_SPECS[3]);

export const KS_LVT_PARTY_SOURCES: readonly DirectorySource[] = [
  KS_DOUGLAS_PRECINCT_COMMITTEE,
  KS_LEAVENWORTH_PRECINCT_COMMITTEE,
  KS_BUTLER_PRECINCT_COMMITTEE,
  KS_ANDERSON_PRECINCT_COMMITTEE,
] as const;

export function ksLvtPartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2026-08-05' && day < '2028-09-01';
}

type PartyKind = 'democratic' | 'republican';

function decodeXmlEntities(raw: string): string {
  return raw
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'");
}

function xmlTag(block: string, tag: string): string {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i').exec(block);
  return m?.[1] ? words(decodeXmlEntities(m[1])) : '';
}

function parseParty(rawParty: string, raceName: string): PartyKind | null {
  const p = rawParty.trim().toLowerCase();
  if (p === 'dem' || p === 'd' || p.startsWith('democrat')) return 'democratic';
  if (p === 'rep' || p === 'r' || p.startsWith('republican')) return 'republican';
  if (/^\s*dem(?:ocrat(?:ic)?)?\b|\(dem\)/iu.test(raceName)) return 'democratic';
  if (/^\s*rep(?:ublican)?\b|\(rep\)/iu.test(raceName)) return 'republican';
  return null;
}

/**
 * Classifies a SmartResults `<RaceName>` into `{ role, seat }` when it is a Kansas precinct
 * committeeman or committeewoman contest (catching Douglas County's `Commiteeman` spelling).
 */
export function parseKsLvtRace(raceName: string): {
  readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
  readonly seat: string;
} | null {
  const cleaned = words(raceName);
  const roleMatch = /\bcommit+e{1,2}(man|woman)\b/iu.exec(cleaned);
  if (!roleMatch?.[1]) return null;
  const role =
    roleMatch[1].toLowerCase() === 'woman' ? 'Precinct Committeewoman' : 'Precinct Committeeman';

  const stripped = words(
    cleaned
      .replace(/^(?:DEM|REP|DEMOCRATIC?|REPUBLICAN)\s+/iu, '')
      .replace(/^FOR\s+/iu, '')
      .replace(/\bPRECINCT\s+COMMIT+E{1,2}(?:MAN|WOMAN)\b/giu, ' ')
      .replace(/\bPCT\.?\s+COMMIT+E{1,2}(?:MAN|WOMAN)\b/giu, ' ')
      .replace(/\bCOMMIT+E{1,2}(?:MAN|WOMAN)\b/giu, ' ')
      .replace(/^\s*[-:,–—]+\s*|\s*[-:,–—]+\s*$/gu, ''),
  );
  if (!stripped) return null;

  // Normalize Leavenworth's `1 Precinct 1 Ward` -> `Ward 1 Precinct 1` and Douglas `Pct 1` -> `Precinct 1`.
  const lvMatch = /^(\d+)\s+Precinct\s+(\d+)\s+Ward(?:\s+([A-Z]\d+))?$/iu.exec(stripped);
  if (lvMatch?.[1] && lvMatch[2]) {
    const suffix = lvMatch[3] ? ` ${lvMatch[3].toUpperCase()}` : '';
    return { role, seat: `Ward ${lvMatch[2]} Precinct ${lvMatch[1]}${suffix}` };
  }
  const pctMatch = /^Pct\.?\s+(.+)$/iu.exec(stripped);
  if (pctMatch?.[1]) {
    return { role, seat: `Precinct ${words(pctMatch[1])}` };
  }
  return { role, seat: titleCasePlace(stripped) };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses one Kansas county SmartResults XML file for August 4, 2026 precinct committee winners. */
export function parseKsLvtXml(
  spec: LvtCountySpec,
  xml: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const invalid = { kind: 'format', directory: spec.key, url: sourceUrl } as const;
  if (!ksLvtPartyPeriod(day)) return invalid;

  const genRaw = /<GeneratedDate>([^<]+)<\/GeneratedDate>/i.exec(xml)?.[1] ?? '';
  const asOfMatch = /^(\d{4}-\d{2}-\d{2})/u.exec(genRaw.trim());
  const asOf = asOfMatch?.[1] ?? '';
  // Term-year freshness guard: reject pre-August-2026 XML exports (2024 primary ended Aug 2026).
  if (!validIsoDay(asOf) || asOf < '2026-08-05' || asOf >= '2028-08-01') return invalid;

  type RaceBucket = {
    readonly raceName: string;
    readonly party: PartyKind;
    readonly role: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly seat: string;
    readonly voteFor: number;
    readonly tallies: CandidateTally[];
    writeInTotals: number;
  };
  const races = new Map<string, RaceBucket>();

  for (const match of xml.matchAll(/<Table>([\s\S]*?)<\/Table>/gi)) {
    const block = match[1] ?? '';
    const raceName = xmlTag(block, 'RaceName');
    const parsedRace = parseKsLvtRace(raceName);
    if (!parsedRace) continue;
    if (xmlTag(block, 'ContestWithdrawn').toUpperCase() === 'Y') continue;
    if (xmlTag(block, 'ContestantWithdrawn').toUpperCase() === 'Y') continue;

    const party = parseParty(xmlTag(block, 'Party'), raceName);
    if (!party) continue;

    const raceId = xmlTag(block, 'RaceID') || `${party}|${raceName}`;
    const bucketKey = `${raceId}|${party}`;
    let bucket = races.get(bucketKey);
    if (!bucket) {
      const vf = Number(xmlTag(block, 'VoteFor'));
      bucket = {
        raceName,
        party,
        role: parsedRace.role,
        seat: parsedRace.seat,
        voteFor: Number.isInteger(vf) && vf > 0 ? vf : 1,
        tallies: [],
        writeInTotals: 0,
      };
      races.set(bucketKey, bucket);
    }

    const votes = Number(xmlTag(block, 'TotalVotes').replaceAll(',', ''));
    if (!Number.isFinite(votes) || votes <= 0) continue;

    const contestant = xmlTag(block, 'ContestantName');
    const isWriteIn = xmlTag(block, 'ContestantWriteIn').toUpperCase() === 'Y';
    if (isNoCandidateLabel(contestant)) continue;
    if (isWriteInLabel(contestant)) {
      bucket.writeInTotals += votes;
      continue;
    }
    if (isWriteIn && votes < KS_WRITE_IN_MIN_VOTES) {
      continue;
    }
    const holder = cleanPartyHolder(contestant);
    if (!holder) continue;
    bucket.tallies.push({ holder, votes, rawName: contestant });
  }

  if (races.size === 0) return invalid;

  const winners: {
    readonly race: RaceBucket;
    readonly winner: CandidateTally;
  }[] = [];
  let vacant = 0;

  for (const race of races.values()) {
    const picked = pickDeterministicWinners(race.tallies, race.voteFor, race.writeInTotals);
    if (picked.length === 0) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ race, winner: w });
    }
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  for (const { race, winner } of winners) {
    const dedupe = `${race.party}|${race.role}|${race.seat.toLowerCase()}|${partyPersonId(winner.holder)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const partyLabel = race.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: spec.key,
      unit: {
        state: 'KS',
        kind: null,
        name: `${spec.county} County ${partyLabel} Party`,
        county: `${spec.county} County`,
      },
      officeTitle: `${partyLabel} ${race.role}`,
      bodyName: `${spec.county} County ${partyLabel} Party Central Committee`,
      seat: race.seat,
      holder: winner.holder,
      role: race.role,
      party: race.party,
      selection: 'elected',
      termStart: '2026-08-05',
      termEnd: '2028-08-02',
      asOf,
      bodyPage: spec.bodyPage,
      sourceUrl,
      quote: [
        `${spec.county} County Clerk`,
        race.raceName,
        `${winner.holder.full} (${String(winner.votes)} votes)`,
      ].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  const clean = cleanRows(rows);
  if (clean.rows.length === 0) return invalid;
  clean.rows.sort((a, b) =>
    byteOrder(
      `${a.party ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.party ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  const unreadLines =
    vacant > 0 ? [`${String(vacant)} contests had no deterministic ballot winner`] : [];

  return {
    kind: 'ok',
    directory: spec.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

async function readKsLvtCounty(ctx: RunContext, spec: LvtCountySpec): Promise<DirectoryRead> {
  if (!ksLvtPartyPeriod(ctx.today)) {
    return { kind: 'not_found', directory: spec.key, url: spec.url };
  }
  const res = await fetchBody(ctx, spec.url, {
    class: 'adapter',
    maxBytes: MAX_XML_BYTES,
    state: 'KS',
  });
  if (res.kind !== 'ok') return readFailure(spec.key, res);
  return parseKsLvtXml(spec, new TextDecoder('utf-8').decode(res.bytes), res.finalUrl, ctx.today);
}

export const readKsDouglasPrecinctCommittee = (ctx: RunContext): Promise<DirectoryRead> =>
  readKsLvtCounty(ctx, LVT_SPECS[0]);
export const readKsLeavenworthPrecinctCommittee = (ctx: RunContext): Promise<DirectoryRead> =>
  readKsLvtCounty(ctx, LVT_SPECS[1]);
export const readKsButlerPrecinctCommittee = (ctx: RunContext): Promise<DirectoryRead> =>
  readKsLvtCounty(ctx, LVT_SPECS[2]);
export const readKsAndersonPrecinctCommittee = (ctx: RunContext): Promise<DirectoryRead> =>
  readKsLvtCounty(ctx, LVT_SPECS[3]);
