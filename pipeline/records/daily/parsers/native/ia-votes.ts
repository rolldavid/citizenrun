// Iowa Legislature roll-call parser (`ia-votes`): reads the floor-votes listing page
// (`https://www.legis.iowa.gov/legislation/findLegislation/floorVotes?chamberID=H&v.template=legislation/floorVotesTableNew&layout=false`)
// and parses House and Senate roll-call PDF sheets (handed over as `pdfItemLines` text) with
// party-hint resolution and stated vs listed tally verification.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const IA_VOTES_PARSER_ID = 'ia-votes';
export const IA_VOTES_HOST = 'www.legis.iowa.gov';

const IA_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['www.legis.iowa.gov', 'legis.iowa.gov']);

export type IaChamber = 'H' | 'S';

/** Official Iowa floor-votes table fragment URL for a chamber (`H` or `S`). */
export function iaFloorVotesTableUrl(chamber: IaChamber): string {
  return `https://${IA_VOTES_HOST}/legislation/findLegislation/floorVotes?chamberID=${chamber}&v.template=legislation/floorVotesTableNew&layout=false`;
}

export type IaVoteLink = {
  readonly url: string;
  readonly chamber: IaChamber;
  readonly date: string | null;
  readonly billIdentifier: string | null;
};

const SEQ_HEADER_RE = /SEQUENCE\s+NO\.\s*(\d+)\t([A-Z]+\s*\d+)\tDATE:\s*(?:\t)?(.+)$/iu;
const SECTION_HEADER_RE =
  /^(AYES|YEAS|NAYS|ABSENT OR NOT VOTING|PRESENT|EXCUSED|RULE\s+\d+|VACANT)\s*-\s*(\d+)$/iu;
const PARTY_CODE_RE = /^\(([DRI])\)$/iu;
const FOOTER_LINE_RE = /^(?:PRESIDING|SPEAKER|PRESIDENT)\s*-/iu;

function isOfficialIaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && IA_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts vote PDF links dated on or after `from` from Iowa's floorVotes table HTML. */
export function parseIaFloorVoteLinks(html: string, baseUrl: string, from?: string): IaVoteLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: IaVoteLink[] = [];
  $('body')
    .first()
    .find('.section.bill')
    .each((_, el) => {
      const anchor = $(el).find('a[href*="action=result"]').first();
      const href = anchor.attr('href');
      if (href === undefined) return;
      let resolved: URL;
      try {
        resolved = new URL(href.trim(), baseUrl);
      } catch {
        return;
      }
      if (!isOfficialIaUrl(resolved.href)) return;

      let date: string | null = null;
      for (const row of $(el).find('.srow').toArray()) {
        const parsed = usDate(squash($(row).text()));
        if (parsed !== null) {
          date = parsed;
          break;
        }
      }
      if (from !== undefined && date !== null && date < from) return;

      const chParam = (
        resolved.searchParams.get('chamberID') ??
        $(el).attr('data-chamber') ??
        ''
      ).toUpperCase();
      if (chParam !== 'H' && chParam !== 'S') return;
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);

      const rawBill = $(el).attr('data-billname') ?? '';
      const bm = /^([A-Z]+)\s*0*(\d+)$/iu.exec(rawBill.trim());
      out.push({
        url: resolved.href,
        chamber: chParam,
        date,
        billIdentifier: bm !== null ? measureId(bm[1] ?? '', bm[2] ?? '') : null,
      });
    });
  return out;
}

function iaPartyName(code: string): string | undefined {
  const u = code.toUpperCase();
  if (u === 'D') return 'Democratic';
  if (u === 'R') return 'Republican';
  if (u === 'I') return 'Independent';
  return undefined;
}

function iaOptionForSection(head: string): string | null {
  const u = head.toUpperCase();
  if (u === 'AYES' || u === 'YEAS') return 'yes';
  if (u === 'NAYS') return 'no';
  if (u === 'ABSENT OR NOT VOTING') return 'not voting';
  if (u === 'EXCUSED') return 'excused';
  if (u === 'PRESENT') return 'other';
  if (u.startsWith('RULE ')) return 'abstain';
  return null;
}

function parseIaDate(raw: string): string | null {
  const cleaned = squash(raw);
  return usDate(cleaned) ?? namedMonthDate(cleaned);
}

function parseIaPdf(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall | null {
  const lines = doc.body
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== '\f');
  if (lines.length === 0) {
    throw new OwnSiteFormatError('ia-votes PDF contains no lines');
  }

  const headText = lines.slice(0, 4).join(' ').replace(/\s+/gu, ' ');
  const isHouse = /IOWA\s+HOUSE\s+OF\s+REPRESENTATIVES/iu.test(headText);
  const isSenate = /I\s*O\s*W\s*A\s+S\s*E\s*N\s*A\s*T\s*E/iu.test(headText);
  if (!isHouse && !isSenate) {
    throw new OwnSiteFormatError('ia-votes PDF missing Iowa House/Senate header');
  }
  const bodyKey = isHouse ? 'ia-house' : 'ia-senate';
  if (ctx.chambers[bodyKey] === undefined) {
    bump(counts, 'chamber_unknown');
    return null;
  }

  let seqNo = '';
  let billIdentifier: string | null = null;
  let date: string | null = null;
  let outcomeWord = '';
  let motionText = '';
  const stated: Record<string, number> = {};
  const listed: Record<string, number> = {};
  const votes: {
    readonly option: string;
    readonly name: string;
    readonly hint?: NameResolveHint;
  }[] = [];

  let activeOption: string | null = null;
  let inSections = false;

  for (const line of lines) {
    if (FOOTER_LINE_RE.test(line)) {
      activeOption = null;
      continue;
    }
    const seqMatch = SEQ_HEADER_RE.exec(line);
    if (seqMatch !== null) {
      seqNo = seqMatch[1] ?? '';
      const bm = /^([A-Z]+)\s*0*(\d+)$/iu.exec((seqMatch[2] ?? '').trim());
      if (bm !== null) billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
      date = parseIaDate(seqMatch[3] ?? '');
      continue;
    }
    const secMatch = SECTION_HEADER_RE.exec(line);
    if (secMatch !== null) {
      inSections = true;
      const opt = iaOptionForSection(secMatch[1] ?? '');
      activeOption = opt;
      if (opt !== null) {
        stated[opt] = (stated[opt] ?? 0) + Number(secMatch[2]);
      }
      continue;
    }
    if (!inSections) {
      const upper = line.toUpperCase();
      if (upper === 'PASSED' || upper === 'FAILED' || upper === 'ADOPTED' || upper === 'LOST') {
        outcomeWord = upper;
      } else if (
        !/^(?:IOWA|I\s+O\s+W\s+A|\d+(?:st|nd|rd|th)\s+(?:Session|GENERAL)|20\d{2}\s+\d|TIME:|RECORD ROLL CALL)/iu.test(
          line,
        ) &&
        !line.includes('TIME:')
      ) {
        motionText = squash(line);
      }
      continue;
    }
    if (activeOption === null) continue;

    const tokens = line
      .split('\t')
      .map((t) => squash(t))
      .filter((t) => t !== '');
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i] ?? '';
      const partyMatch = PARTY_CODE_RE.exec(tok);
      if (partyMatch !== null) {
        const nextName = tokens[i + 1];
        if (nextName !== undefined && !PARTY_CODE_RE.test(nextName)) {
          const party = iaPartyName(partyMatch[1] ?? '');
          votes.push({
            option: activeOption,
            name: nextName,
            ...(party !== undefined ? { hint: { party } } : {}),
          });
          listed[activeOption] = (listed[activeOption] ?? 0) + 1;
          i += 1;
        }
        continue;
      }
      votes.push({ option: activeOption, name: tok });
      listed[activeOption] = (listed[activeOption] ?? 0) + 1;
    }
  }

  if (date === null || stated['yes'] === undefined || stated['no'] === undefined) {
    throw new OwnSiteFormatError('ia-votes PDF missing date or AYES/YEAS/NAYS tally');
  }
  if (ctx.from !== undefined && date < ctx.from) {
    bump(counts, 'before_from');
    return null;
  }

  const year = Number(date.slice(0, 4));
  const bienniumStart = year % 2 === 1 ? year : year - 1;
  const preferredSession = `${String(bienniumStart)}-${String(bienniumStart + 1)}`;
  const session = sessionFor(
    ctx.sessions,
    date,
    (s) => s.identifier === preferredSession || s.identifier.includes(String(year)),
    preferredSession,
  );
  if (session === null) {
    bump(counts, 'session_unknown');
    return null;
  }

  const statedYes = stated['yes'];
  const statedNo = stated['no'];
  const countPairs: [string, number][] = [
    ['yes', statedYes],
    ['no', statedNo],
  ];
  const tallies: { option: string; stated: number; listed: number }[] = [
    { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
    { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
  ];
  for (const opt of ['not voting', 'excused', 'abstain', 'other'] as const) {
    const sVal = stated[opt] ?? 0;
    const lVal = listed[opt] ?? 0;
    if (sVal > 0 || lVal > 0) {
      countPairs.push([opt, sVal]);
      tallies.push({ option: opt, stated: sVal, listed: lVal });
    }
  }

  const result: 'pass' | 'fail' =
    outcomeWord === 'FAILED' || outcomeWord === 'LOST'
      ? 'fail'
      : outcomeWord === 'PASSED' || outcomeWord === 'ADOPTED'
        ? 'pass'
        : statedYes > statedNo
          ? 'pass'
          : 'fail';

  const calId = new URL(doc.url).searchParams.get('calendarItemID') ?? '';
  return {
    key: `${IA_VOTES_PARSER_ID}|${date.slice(0, 4)}|${bodyKey}|${seqNo || calId}`,
    bodyKey,
    sessionId: session.id,
    motionText: motionText || 'Floor Roll Call',
    motionClassification: '{passage}',
    startDate: date,
    result,
    billIdentifier,
    counts: countPairs,
    votes,
    tallies,
    sourceUrl: doc.url,
    dedupeKey: null,
    venue: 'floor',
  };
}

/**
 * Parses Iowa House and Senate floor-vote PDFs (as `pdfItemLines` text) into Open States
 * dump-shaped rows with stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialIaUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const parsed = parseIaPdf(doc, ctx, counts);
    if (parsed !== null) parsedCalls.push(parsed);
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? iaFloorVotesTableUrl('H') },
    counts,
  );
}
