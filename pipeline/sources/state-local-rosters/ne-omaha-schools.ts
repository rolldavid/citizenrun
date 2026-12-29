// Parsers for the saved November 2026 Omaha Public Schools election papers:
// 1. Official Douglas County Election Commissioner ballot notice published in the Omaha Daily
//    Record (`omahadailyrecord.com`), listing every ballot candidate for Subdistricts 2, 4, 6, 8
//    (including sole-candidate unopposed subdistricts 6 and 8).
// 2. Election-night results page of WOWT (`wowt.com/politics/election-results/`), capturing the
//    contested Omaha Public Schools subdistrict tallies while explicitly holding multi-seat
//    Millard School Board results until an official county canvass is read.
import { load } from 'cheerio';
import { words } from './types.ts';

export const NE_OMAHA_NOTICE_URL =
  'https://www.omahadailyrecord.com/content/omaha-public-schools-public-notices-10192026';
export const NE_WOWT_RESULTS_URL = 'https://www.wowt.com/politics/election-results/';

export type OmahaSubdistrictNotice = {
  readonly subdistrict: number;
  readonly candidates: readonly string[];
  readonly unopposed: boolean;
};

export type WowtRaceCandidate = {
  readonly name: string;
  readonly votes: number;
};

export type WowtSchoolRace = {
  readonly raceName: string;
  readonly subdistrict: number | null;
  readonly candidates: readonly WowtRaceCandidate[];
  /** True when the election-night tally must be held pending an official certified count. */
  readonly heldPendingOfficialCount: boolean;
};

const WORD_NUMBERS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const SUBDISTRICT_HEADER_RE =
  /For\s+Board\s+Of\s+Education\s*[-–—]\s*Omaha\s+Public\s+Schools\s*[-–—]\s*Subdistrict\s+(One|Two|Three|Four|Five|Six|Seven|Eight|Nine|\d+)\s*\(Nonpartisan\)/iu;

const OPS_WOWT_SUB_RE = /^OPS\s+School\s+Board\s+Sub\s+(\d+)$/iu;
const MILLARD_WOWT_RE = /^Millard\s+School\s+Board$/iu;

const NOTICE_STOP_RE = /^(?:10\/19|ZNEZ|Category:|User login|The Daily Record|\u2013{3,}|-{3,})/iu;

function parseSubdistrictNumber(raw: string): number | null {
  if (/^\d+$/u.test(raw)) return Number(raw);
  return WORD_NUMBERS[raw.toLowerCase()] ?? null;
}

/**
 * Parses the Omaha Public Schools official ballot notice HTML into per-subdistrict candidate lists.
 * Subdistricts with exactly one candidate on the ballot are marked `unopposed: true`.
 */
export function parseOmahaBallotNoticeHtml(html: string): readonly OmahaSubdistrictNotice[] {
  const prepared = html
    .replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1>/giu, ' ')
    .replace(/<br\b[^>]*>|<\/(?:p|div|li|tr|h[1-6])>/giu, '\n');
  const $ = load(prepared);
  const lines = $.root()
    .text()
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');

  const out: OmahaSubdistrictNotice[] = [];
  let currentSub: number | null = null;
  let currentCandidates: string[] = [];

  const flush = (): void => {
    if (currentSub !== null && currentCandidates.length > 0) {
      out.push({
        subdistrict: currentSub,
        candidates: currentCandidates,
        unopposed: currentCandidates.length === 1,
      });
    }
    currentSub = null;
    currentCandidates = [];
  };

  for (const line of lines) {
    const headerMatch = SUBDISTRICT_HEADER_RE.exec(line);
    if (headerMatch?.[1] !== undefined) {
      flush();
      currentSub = parseSubdistrictNumber(headerMatch[1]);
      continue;
    }
    if (currentSub === null) continue;
    if (NOTICE_STOP_RE.test(line)) {
      flush();
      continue;
    }
    if (/^[A-Za-z][A-Za-z .,'-]{2,80}$/u.test(line) && line.includes(' ')) {
      currentCandidates.push(line);
    }
  }
  flush();

  return out.sort((a, b) => a.subdistrict - b.subdistrict);
}

/**
 * Parses the WOWT election-night results page HTML for Omaha Public Schools subdistrict races and
 * Millard School Board. Millard is always marked `heldPendingOfficialCount: true` because no
 * official county count is available yet.
 */
export function parseWowtSchoolResultsHtml(html: string): readonly WowtSchoolRace[] {
  const $ = load(html);
  const races: WowtSchoolRace[] = [];

  for (const cardEl of $('div.card').toArray()) {
    const card = $(cardEl);
    const raceName = words(card.find('.card-header h6').first().text());
    if (raceName === '') continue;

    const opsMatch = OPS_WOWT_SUB_RE.exec(raceName);
    const isMillard = MILLARD_WOWT_RE.test(raceName);
    if (opsMatch === null && !isMillard) continue;

    const candidates: WowtRaceCandidate[] = [];
    for (const rowEl of card.find('tr.candidate').toArray()) {
      const row = $(rowEl);
      const name = words(row.find('td.candidate-name').first().text());
      const votesRaw = words(row.find('td.votes').first().text()).replace(/,/gu, '');
      const votes = /^\d+$/u.test(votesRaw) ? Number(votesRaw) : Number.NaN;
      if (name !== '' && Number.isFinite(votes)) {
        candidates.push({ name, votes });
      }
    }
    if (candidates.length === 0) continue;

    candidates.sort(
      (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
    races.push({
      raceName,
      subdistrict: opsMatch?.[1] !== undefined ? Number(opsMatch[1]) : null,
      candidates,
      heldPendingOfficialCount: isMillard,
    });
  }

  return races;
}
