// Wisconsin Legislature structured HTML roll-call parser (`wi-votes`): reads Assembly and Senate
// vote index pages (`https://docs.legis.wisconsin.gov/<biennium>/related/votes/{assembly,senate}`)
// and individual roll-call pages (`av0001`, `sv0001`, etc.) with stated tallies, per-member votes,
// party codes (Assembly), and vote dates.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, namedMonthDate, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const WI_VOTES_PARSER_ID = 'wi-votes';
export const WI_VOTES_HOST = 'docs.legis.wisconsin.gov';

const WI_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'docs.legis.wisconsin.gov',
  'legis.wisconsin.gov',
]);

export type WiChamber = 'assembly' | 'senate';

const BODY_KEYS: Readonly<Record<WiChamber, 'wi-house' | 'wi-senate'>> = {
  assembly: 'wi-house',
  senate: 'wi-senate',
};

/** Official Wisconsin roll-call index URL for a biennium (`2027`). */
export function wiVotesIndexUrl(bienniumYear: number): string {
  return `https://${WI_VOTES_HOST}/${String(bienniumYear)}/related/votes`;
}

/** Official Wisconsin chamber roll-call list URL (`assembly` or `senate`). */
export function wiChamberVotesUrl(bienniumYear: number, chamber: WiChamber): string {
  return `https://${WI_VOTES_HOST}/${String(bienniumYear)}/related/votes/${chamber}`;
}

export type WiVoteLink = {
  readonly url: string;
  readonly bienniumYear: number;
  readonly chamber: WiChamber;
  readonly voteId: string;
};

const VOTE_PATH_RE = /^\/(\d{4})\/related\/votes\/(assembly|senate)\/([as]v\d+)$/iu;

function isOfficialWiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && WI_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts all individual roll-call page links from a Wisconsin chamber vote index page. */
export function parseWiVoteLinks(html: string, baseUrl: string): WiVoteLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: WiVoteLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialWiUrl(resolved.href)) return;
    const match = VOTE_PATH_RE.exec(resolved.pathname);
    if (match === null) return;
    const canonical = `https://${WI_VOTES_HOST}${resolved.pathname.toLowerCase()}`;
    if (seen.has(canonical)) return;
    seen.add(canonical);
    out.push({
      url: canonical,
      bienniumYear: Number(match[1]),
      chamber: (match[2] ?? '').toLowerCase() as WiChamber,
      voteId: (match[3] ?? '').toLowerCase(),
    });
  });
  return out;
}

/** Parses the vote date (`YYYY-MM-DD`) from a Wisconsin roll-call page without running full assembly. */
export function extractWiVoteDate(html: string): string | null {
  const $ = load(html.replace(/<br\s*\/?>/giu, ' '));
  const docRoot = $('#document').first();
  const root = docRoot.length > 0 ? docRoot : $('body').first();
  const rightDivs = root.find('div[align="right"], div[style*="text-align:right"]').toArray();
  for (const el of rightDivs.reverse()) {
    const found = namedMonthDate(squash($(el).text()));
    if (found !== null) return found;
  }
  return namedMonthDate(squash(root.text()));
}

function normalizeWiBill(raw: string): string | null {
  const clean = squash(raw).toUpperCase();
  const match = /^([A-Z]{2,4})\s*0*(\d+)$/u.exec(clean);
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/**
 * Parses Wisconsin Assembly and Senate HTML roll-call pages into Open States dump-shaped rows,
 * checking stated AYES/NAYS/NOT VOTING tallies against listed member rows.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialWiUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathMatch = VOTE_PATH_RE.exec(new URL(doc.url).pathname);
    if (pathMatch === null) {
      throw new OwnSiteFormatError('wi-votes document URL is not a roll-call page');
    }
    const bienniumYear = pathMatch[1] ?? '';
    const chamber = (pathMatch[2] ?? '').toLowerCase() as WiChamber;
    const voteSlug = (pathMatch[3] ?? '').toLowerCase();
    const bodyKey = BODY_KEYS[chamber];

    const $ = load(doc.body);
    const root = $('#document').length > 0 ? $('#document').first() : $('body').first();
    const date = extractWiVoteDate(doc.body);
    if (date === null) {
      throw new OwnSiteFormatError('wi-votes page missing vote date');
    }
    if (ctx.from !== undefined && date < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }
    const session = sessionFor(
      ctx.sessions,
      date,
      (s) => s.identifier === bienniumYear || s.identifier.startsWith(bienniumYear),
      bienniumYear,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    const bolds = root
      .find('div[align="center"] p b')
      .toArray()
      .map((el) => squash($(el).text()))
      .filter((t) => t !== '');
    const billIdentifier = bolds[0] !== undefined ? normalizeWiBill(bolds[0]) : null;
    const keywordsMeta = squash($('meta[name="keywords"]').attr('content') ?? '');
    const keywordMotion = keywordsMeta.includes(' - ')
      ? squash(keywordsMeta.slice(keywordsMeta.lastIndexOf(' - ') + 3))
      : '';
    const motionText =
      (bolds.length >= 2 ? bolds.at(-1) : undefined) ?? (keywordMotion || 'Roll Call Vote');

    const votes: {
      readonly option: string;
      readonly name: string;
      readonly hint?: NameResolveHint;
    }[] = [];
    let statedYes = 0;
    let statedNo = 0;
    let statedNotVoting = 0;
    let statedPaired = 0;
    let listedYes = 0;
    let listedNo = 0;
    let listedNotVoting = 0;
    let listedPaired = 0;

    if (chamber === 'assembly') {
      const tallyText = squash(root.text());
      const tallyMatch =
        /AYES\s*-\s*(\d+)\s+NAYS\s*-\s*(\d+)\s+NOT VOTING\s*-\s*(\d+)(?:\s+PAIRED\s*-\s*(\d+))?/iu.exec(
          tallyText,
        );
      if (tallyMatch === null) {
        throw new OwnSiteFormatError('wi-votes Assembly page missing AYES/NAYS summary');
      }
      statedYes = Number(tallyMatch[1]);
      statedNo = Number(tallyMatch[2]);
      statedNotVoting = Number(tallyMatch[3]);
      statedPaired = tallyMatch[4] !== undefined ? Number(tallyMatch[4]) : 0;

      root.find('table.assembly-names tbody tr').each((_, tr) => {
        const tds = $(tr).children('td');
        if (tds.length < 4) return;
        const colA = squash($(tds[0]).text()).toUpperCase();
        const colN = squash($(tds[1]).text()).toUpperCase();
        const colNv = squash($(tds[2]).text()).toUpperCase();
        const name = squash($(tds[3]).text());
        const party = tds.length >= 5 ? squash($(tds[4]).text()).toUpperCase() : '';
        if (name === '') return;

        let option: string;
        if (colA === 'Y' || colA === 'A') {
          option = 'yes';
          listedYes += 1;
        } else if (colN === 'N') {
          option = 'no';
          listedNo += 1;
        } else if (colNv === 'NV' || colNv === 'X' || colNv === 'N') {
          option = 'not voting';
          listedNotVoting += 1;
        } else if (colA === 'P' || colN === 'P' || colNv === 'P') {
          option = 'other';
          listedPaired += 1;
        } else {
          option = 'not voting';
          listedNotVoting += 1;
        }
        votes.push({
          option,
          name,
          ...(party === 'R' || party === 'D' ? { hint: { party } } : {}),
        });
      });
    } else {
      const senateTable = root.find('table.senate').first();
      if (senateTable.length === 0) {
        throw new OwnSiteFormatError('wi-votes Senate page missing table.senate');
      }
      senateTable.find('td.vote-count').each((_, td) => {
        const label = squash($(td).text());
        const m = /^(AYES|NAYS|NOT VOTING|PAIRED)\s*-\s*(\d+)$/iu.exec(label);
        if (m === null) return;
        const kind = (m[1] ?? '').toUpperCase();
        const stated = Number(m[2]);
        const option =
          kind === 'AYES'
            ? 'yes'
            : kind === 'NAYS'
              ? 'no'
              : kind === 'NOT VOTING'
                ? 'not voting'
                : 'other';
        if (kind === 'AYES') statedYes = stated;
        else if (kind === 'NAYS') statedNo = stated;
        else if (kind === 'NOT VOTING') statedNotVoting = stated;
        else statedPaired = stated;

        $(td)
          .parent('tr')
          .find('table.senate-names td')
          .each((__, nameTd) => {
            const name = squash($(nameTd).text());
            if (name === '') return;
            votes.push({ option, name });
            if (option === 'yes') listedYes += 1;
            else if (option === 'no') listedNo += 1;
            else if (option === 'not voting') listedNotVoting += 1;
            else listedPaired += 1;
          });
      });
    }

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
      ['not voting', statedNotVoting],
    ];
    if (statedPaired > 0) countPairs.push(['other', statedPaired]);

    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: listedYes },
      { option: 'no', stated: statedNo, listed: listedNo },
      { option: 'not voting', stated: statedNotVoting, listed: listedNotVoting },
    ];
    if (statedPaired > 0 || listedPaired > 0) {
      tallies.push({ option: 'other', stated: statedPaired, listed: listedPaired });
    }

    parsedCalls.push({
      key: `${WI_VOTES_PARSER_ID}|${bienniumYear}|${chamber}|${voteSlug}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification: /\b(?:passage|adoption|concurrence|override)\b/iu.test(motionText)
        ? '{passage}'
        : '{}',
      startDate: date,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? wiVotesIndexUrl(2027) },
    counts,
  );
}
