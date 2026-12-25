// Winner-Keyed Board Page Reader: uses known certified election winners to locate the DOM
// container and structural pattern of a governing body's member list, extracts sibling members,
// rejects news/blog pages, and excludes known losers and former/departed members.
import type {
  BoardCmsFamily,
  DomSegment,
  NewsPageCheck,
  SectionHeading,
} from './winner-key-dom.ts';
import { detectNewsOrBlogPage, parseBoardDom } from './winner-key-dom.ts';
import type { NameKey, NameLexicon, RawNameCandidate } from './winner-key-names.ts';
import {
  DEFAULT_NAME_LEXICON,
  extractNameCandidates,
  extractNameKey,
  looksLikePersonName,
  samePersonName,
  shortPersonKey,
} from './winner-key-names.ts';

export type BoardGovernmentKind = 'city' | 'county' | 'township' | 'school' | 'special';

export type BuildBoardPageInput = {
  readonly url: string;
  readonly html: string;
  readonly kind: BoardGovernmentKind;
  /** Full names of certified election winners expected to sit on this board. */
  readonly winners?: readonly string[];
  /** Full names of certified election losers who must not be returned as sitting members. */
  readonly losers?: readonly string[];
  /** Full names of known departed/former members who must not be returned as sitting members. */
  readonly left?: readonly string[];
};

export type BoardPageCandidate = RawNameCandidate & {
  /** Certified winner name matched to this candidate, or null. */
  readonly matchedWinner: string | null;
  /** True when candidate matches a known election loser (and not a winner). */
  readonly isLoser: boolean;
  /** True when candidate matches a known departed/former member. */
  readonly isLeaver: boolean;
};

export type ParsedBoardPage = {
  readonly url: string;
  readonly title: string;
  readonly kind: BoardGovernmentKind;
  readonly cmsFamily: BoardCmsFamily;
  readonly segments: readonly DomSegment[];
  readonly candidates: readonly BoardPageCandidate[];
  readonly newsCheck: NewsPageCheck;
  readonly winners: readonly string[];
  readonly losers: readonly string[];
  readonly left: readonly string[];
};

export type WinnerKeyReadStatus = 'ok' | 'no_winner_key' | 'rejected_news_page' | 'empty_html';

export type WinnerKeyRow = {
  readonly name: string;
  readonly nameKey: NameKey;
  readonly segmentIndex: number;
  readonly charStart: number;
  readonly charEnd: number;
  /** Matched certified winner name if this row is one of the winner keys, else null. */
  readonly matchedWinner: string | null;
  /** Structural rule that extracted this row (e.g. `s3/+1`, `next_to`, `same_slot`, `presiding`). */
  readonly method: string;
  /** Heuristic confidence in `[0, 1]` reflecting winner anchoring, run purity, and slot match. */
  readonly confidence: number;
  /** Nearest preceding heading text. */
  readonly heading: string;
  /** Enclosing section heading stack for heading-scoped guard filtering. */
  readonly sectionHeadings: readonly SectionHeading[];
  /** Structural DOM signature (`s3`) of the segment holding this member. */
  readonly domSignature: string;
  /** Privacy-scrubbed surrounding title/seat snippet (never includes emails, phones, or addresses). */
  readonly contextSnippet: string;
  /** True if recovered via lenient text parsing where the primary name extractor missed it. */
  readonly isLenientRecovery: boolean;
};

export type WinnerKeyReadStats = {
  readonly matchedWinners: number;
  readonly excludedLosers: number;
  readonly excludedLeavers: number;
  readonly totalCandidates: number;
  readonly bestRunScore: number | null;
};

export type WinnerKeyReadResult = {
  readonly status: WinnerKeyReadStatus;
  readonly rejectedReason: string | null;
  readonly rows: readonly WinnerKeyRow[];
  readonly page: ParsedBoardPage;
  readonly stats: WinnerKeyReadStats;
};

type SlotName = 'pre' | 'post' | '+1' | '-1' | '+2';
type PathLevel = 's3' | 's2' | 's1';

type CandidateSlots = Readonly<Record<SlotName, string>>;

type WorkingCandidate = BoardPageCandidate & {
  readonly slots: CandidateSlots;
  readonly isWholeSegment: boolean;
  readonly restLength: number;
  readonly eligible: boolean;
};

const BOARD_TITLE_RE =
  /\b(mayor|council\s*(?:member|man|men|woman|person|or|president|chair)s?|councill?ors?|council|alder(?:man|men|woman|person|persons)|trustees?|commissioners?|supervisors?|select(?:man|men|woman|person|board)|board\s*(?:member|president|chair\w*|clerk|vice)|members?|president|vice[- ]?(?:president|mayor|chair\w*)|chair(?:man|woman|person)?|pro[- ]?tem(?:pore)?|director(?!\s+of\b)|clerk of the board|board clerk)\b/i;

const SEAT_TITLE_RE =
  /\b(ward|district|dist\.?|precinct|position|pos\.?|place|seat|zone|post|area|division|at[- ]large|term|expires?|elected|sub-?district|region)\b/i;

const SINGLE_TITLE_RE =
  /^(?:the )?(?:hon\w*\.? )?(?:mayor|vice[- ]?\w+|deputy mayor|council(?:member| member|man|woman|or| president)|alder(?:man|woman|person)|trustee|commissioner|supervisor|select(?:man|woman|person)|(?:board )?(?:member|president|chair\w*|clerk|secretary|treasurer)|president|chair\w*|director|superintendent|clerk|secretary|treasurer|(?:ward|district|position|place|seat|zone|area|post|division)\s*[#\w-]{1,4})\b.{0,40}$/i;

const PLURAL_HEADING_RE =
  /\b(members|trustees|commissioners|supervisors|directors|council|aldermen|board)\W*$/i;

const BAD_TITLE_RE =
  /\b(manager|administrator|attorney|solicitor|police|chief|engineer|inspector|officer|assistant|deputy(?! mayor)|coordinator|planner|librarian|(?:finance|financial|public works|human resources|hr|parks?|recreation|utilities|utility|planning|zoning|operations?|facilities|technology|it|communications?|curriculum|athletic|transportation|maintenance|engineering|development|program|project|budget|administrative|safety|library|student services?|special education|food services?)\s+director|public works|human resources|foreman|judge|accountant|specialist|technician|consultant|advisory|principal|teacher|director of(?!\s+(?:(?:the\s+)?board\b|(?:district|dist\.?|division|div\.?|ward|precinct|zone|area|seat|sub-?district|region)\b))|cfo|ceo|general manager|office manager|candidate|executive director|bookkeeper|legislative|senator|representative|congress\w*|governor|sexton|assessor|warden|facilitator|webmaster|recorder)\b/i;

const HARD_EXCLUDE_RE =
  /\b(student (?:member|rep\w*|trustee|board)|superintenden\w+|executive (?:director|assistant|secretary)|city (?:manager|administrator|attorney)|town (?:manager|administrator|attorney)|county (?:manager|administrator|attorney)|legal counsel)\b/i;

const CLERK_TITLE_RE = /\b(clerk|treasurer|secretary)\b/i;

const FORMER_SECTION_RE = /^\W*(?:past|former|previous|retired|history)\b/i;

const OTHER_BOARD_SECTION_RE =
  /\b(planning|zoning|appeals|library|parks?|historic\w*|adjustment|ethics|economic development|housing|health|cemetery|recreation|conservation|tree|design review|civil service|staff|administration|department|employees)\b/i;

const FORMER_SLOT_RE = /\b(former|past|previous|retired|candidate)\b/i;

const TITLE_FAMILY_RE = /\b(council|commissioner|trustee|supervisor|alder|select|director)/gi;

const HONORIFIC_OR_SUFFIX_RE =
  /\b(Dr|Mr|Mrs|Ms|Hon|Rev|Jr|Sr|II|III|Ph\.?D|Ed\.?D|M\.?\w\.?|Esq)\b\.?/gi;

const PLACE_FOLLOW_RE = /^\s*(?:District|County|Township|Street|St\.|Road|Avenue|School|Park)\b/;

const LENIENT_POST_SPLIT_RE = /^([^,|(:–—-]{5,40})\s*[,|(:–—-]\s*(.+)$/;
const LENIENT_NAME_RE = /^[A-Z][\w.'’`-]*(\s+[\w.'’`“”"()-]+){1,4}$/;
const PRESIDING_RE = /\b(mayor|chair\w*)\b/i;

// Privacy scrubbers so context snippets never retain personal contact info.
const SCRUB_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const SCRUB_PHONE_RE = /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g;
const SCRUB_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+)?(?:[A-Z][a-z]+\s+){1,3}(?:Street|St\.?|Avenue|Ave\.?|Road|Rd\.?|Drive|Dr\.?|Lane|Ln\.?|Boulevard|Blvd\.?|Court|Ct\.?|Way|Place|Pl\.?|Circle|Cir\.?|Parkway|Pkwy\.?)\b/gi;

function scrubContextSnippet(raw: string): string {
  return raw
    .replace(SCRUB_EMAIL_RE, '')
    .replace(SCRUB_PHONE_RE, '')
    .replace(SCRUB_STREET_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
}

function shapeText(text: string): string {
  return text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();
}

function medianNumber(values: readonly number[]): number {
  if (values.length === 0) return 1;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid] ?? 1;
  }
  return ((sorted[mid - 1] ?? 1) + (sorted[mid] ?? 1)) / 2;
}

function isParsedBoardPage(input: BuildBoardPageInput | ParsedBoardPage): input is ParsedBoardPage {
  return 'segments' in input && 'candidates' in input;
}

/**
 * Parses an HTML board page into normalized segments and annotated name candidates (winners,
 * losers, and departed members) ready for the winner-key reader, second-check scorer, and guard.
 */
export function buildBoardPage(input: BuildBoardPageInput): ParsedBoardPage {
  const winners = input.winners ?? [];
  const rawLosers = input.losers ?? [];
  const left = input.left ?? [];
  const effectiveLosers = rawLosers.filter(
    (loser) => !winners.some((winner) => samePersonName(loser, winner)),
  );

  const parsed = parseBoardDom(input.html);
  const rawCandidates = extractNameCandidates(parsed.segments);
  const candidates: BoardPageCandidate[] = rawCandidates.map((cand) => {
    const matchedWinner = winners.find((winner) => samePersonName(cand.name, winner)) ?? null;
    const isLoser =
      matchedWinner === null && effectiveLosers.some((loser) => samePersonName(cand.name, loser));
    const isLeaver =
      matchedWinner === null && left.some((former) => samePersonName(cand.name, former));
    return {
      ...cand,
      matchedWinner,
      isLoser,
      isLeaver,
    };
  });

  const newsCheck = detectNewsOrBlogPage(input.url, input.html, parsed.title, parsed.segments);

  return {
    url: input.url,
    title: parsed.title,
    kind: input.kind,
    cmsFamily: parsed.cmsFamily,
    segments: parsed.segments,
    candidates,
    newsCheck,
    winners,
    losers: effectiveLosers,
    left,
  };
}

function computeCandidateSlots(
  segments: readonly DomSegment[],
  cand: BoardPageCandidate,
  kind: BoardGovernmentKind,
): CandidateSlots {
  const seg = segments[cand.segmentIndex];
  const text = seg?.text ?? '';
  const segText = (idx: number): string => {
    const item = segments[idx];
    return item === undefined ? '' : item.text.slice(0, 110);
  };

  const rawPre = text.slice(Math.max(0, cand.charStart - 42), cand.charStart);
  const preParts = rawPre.split(/[,;]\s(?=[A-Z][a-z]+ [A-Z])/);
  const pre = preParts.at(-1) ?? rawPre;
  const post = text.slice(cand.charEnd, cand.charEnd + 46);

  const values: Record<SlotName, string> = {
    pre,
    post,
    '+1': segText(cand.segmentIndex + 1),
    '-1': segText(cand.segmentIndex - 1),
    '+2': segText(cand.segmentIndex + 2),
  };

  const out: Record<SlotName, string> = { pre: '', post: '', '+1': '', '-1': '', '+2': '' };
  const slotNames: readonly SlotName[] = ['pre', 'post', '+1', '-1', '+2'];

  for (const slot of slotNames) {
    const val = values[slot];
    const clerkAllowed =
      (kind === 'school' || kind === 'special' || kind === 'township') && CLERK_TITLE_RE.test(val);
    const valWithoutBad = val.replace(new RegExp(BAD_TITLE_RE.source, 'gi'), ' ');
    const titleInput =
      kind === 'school' || kind === 'special'
        ? valWithoutBad
        : valWithoutBad.replace(/\bdirector\b/gi, '');
    const hasBoardTitle = BOARD_TITLE_RE.test(titleInput) || clerkAllowed;
    const hasSeatTitle = SEAT_TITLE_RE.test(val);
    const hasBadTitle =
      HARD_EXCLUDE_RE.test(val) ||
      (BAD_TITLE_RE.test(val) && !BOARD_TITLE_RE.test(valWithoutBad) && !clerkAllowed) ||
      (CLERK_TITLE_RE.test(val) && !clerkAllowed && !BOARD_TITLE_RE.test(val));
    const hasOld = val.length < 60 && FORMER_SLOT_RE.test(val);

    out[slot] =
      (hasBoardTitle ? 'B' : '') +
      (hasSeatTitle ? 'S' : '') +
      (hasBadTitle ? 'X' : '') +
      (hasOld ? 'O' : '');
  }

  return out;
}

function slotRawText(
  segments: readonly DomSegment[],
  cand: BoardPageCandidate,
  slot: SlotName,
): string {
  const seg = segments[cand.segmentIndex];
  const text = seg?.text ?? '';
  const segText = (idx: number): string => {
    const item = segments[idx];
    return item === undefined ? '' : item.text.slice(0, 60);
  };
  switch (slot) {
    case 'pre':
      return text.slice(Math.max(0, cand.charStart - 30), cand.charStart);
    case 'post':
      return text.slice(cand.charEnd, cand.charEnd + 34);
    case '+1':
      return segText(cand.segmentIndex + 1);
    case '-1':
      return segText(cand.segmentIndex - 1);
    case '+2':
      return segText(cand.segmentIndex + 2);
  }
}

function extractTitleFamilies(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(TITLE_FAMILY_RE)) {
    const token = match[1];
    if (token !== undefined) out.push(token.toLowerCase());
  }
  return out;
}

function buildRowContextSnippet(segments: readonly DomSegment[], cand: BoardPageCandidate): string {
  const seg = segments[cand.segmentIndex];
  const text = seg?.text ?? '';
  const before = text.slice(Math.max(0, cand.charStart - 36), cand.charStart);
  const after = text.slice(cand.charEnd, cand.charEnd + 44);
  const nextSeg = segments[cand.segmentIndex + 1]?.text.slice(0, 50) ?? '';
  const prevSeg = segments[cand.segmentIndex - 1]?.text.slice(0, 40) ?? '';
  const inlineRest = `${before} ${after}`.trim();
  const combined = inlineRest.length > 0 ? inlineRest : `${prevSeg} | ${nextSeg}`;
  return scrubContextSnippet(combined);
}

function confidenceForRow(
  method: string,
  matchedWinner: string | null,
  runScore: number | null,
): number {
  if (matchedWinner !== null) {
    return method === 'key_only' ? 0.72 : 0.98;
  }
  const runBoost = runScore === null ? 0 : Math.max(0, Math.min(0.14, runScore / 40));
  if (method.startsWith('s3/')) return Number(Math.min(0.95, 0.8 + runBoost).toFixed(3));
  if (method.startsWith('s2/')) return Number(Math.min(0.92, 0.76 + runBoost).toFixed(3));
  if (method.startsWith('s1/')) return Number(Math.min(0.88, 0.72 + runBoost).toFixed(3));
  if (method === 'same_slot' || method === 'same_words') return 0.78;
  if (method === 'next_to') return 0.74;
  if (method === 'presiding') return 0.76;
  if (method === 'lenient') return 0.68;
  return 0.65;
}

function toWinnerKeyRow(
  segments: readonly DomSegment[],
  cand: BoardPageCandidate,
  method: string,
  runScore: number | null,
  isLenientRecovery = false,
): WinnerKeyRow {
  const seg = segments[cand.segmentIndex];
  return {
    name: cand.name,
    nameKey: cand.key,
    segmentIndex: cand.segmentIndex,
    charStart: cand.charStart,
    charEnd: cand.charEnd,
    matchedWinner: cand.matchedWinner,
    method,
    confidence: confidenceForRow(method, cand.matchedWinner, runScore),
    heading: seg?.heading ?? '',
    sectionHeadings: seg?.sectionHeadings ?? [],
    domSignature: seg?.s3 ?? '',
    contextSnippet: buildRowContextSnippet(segments, cand),
    isLenientRecovery,
  };
}

/**
 * Extracts sitting board members from an HTML page anchored by at least one known certified
 * election winner. Rejects news/blog pages and excludes known election losers and leavers.
 */
export function readBoardByWinnerKey(
  input: BuildBoardPageInput | ParsedBoardPage,
  options?: { readonly lexicon?: NameLexicon; readonly allowNewsPages?: boolean },
): WinnerKeyReadResult {
  const lexicon = options?.lexicon ?? DEFAULT_NAME_LEXICON;
  const page = isParsedBoardPage(input) ? input : buildBoardPage(input);

  if (page.segments.length === 0) {
    return {
      status: 'empty_html',
      rejectedReason: 'empty_html',
      rows: [],
      page,
      stats: {
        matchedWinners: 0,
        excludedLosers: 0,
        excludedLeavers: 0,
        totalCandidates: 0,
        bestRunScore: null,
      },
    };
  }

  if (!options?.allowNewsPages && page.newsCheck.isNewsOrBlog) {
    return {
      status: 'rejected_news_page',
      rejectedReason: page.newsCheck.reason ?? 'news_or_blog_page',
      rows: [],
      page,
      stats: {
        matchedWinners: 0,
        excludedLosers: 0,
        excludedLeavers: 0,
        totalCandidates: page.candidates.length,
        bestRunScore: null,
      },
    };
  }

  const segments = page.segments;
  const working: WorkingCandidate[] = page.candidates.map((cand) => {
    const seg = segments[cand.segmentIndex];
    const text = seg?.text ?? '';
    const slots = computeCandidateSlots(segments, cand, page.kind);
    const outside = `${text.slice(0, cand.charStart)}${text.slice(cand.charEnd)}`;
    const outsideCleaned = outside
      .replace(HONORIFIC_OR_SUFFIX_RE, '')
      .replace(/[\s,.\-–—|:;]/g, '');
    const isWholeSegment = outsideCleaned.length === 0;
    const restLength = text.length - (cand.charEnd - cand.charStart);
    const trailing = text.slice(cand.charEnd);
    const eligible =
      (looksLikePersonName(cand.name, { lexicon }) || cand.matchedWinner !== null) &&
      !cand.isLeaver &&
      !cand.isLoser &&
      !PLACE_FOLLOW_RE.test(trailing);

    return {
      ...cand,
      slots,
      isWholeSegment,
      restLength,
      eligible,
    };
  });

  const keys = working.filter((cand) => cand.matchedWinner !== null);
  const excludedLosers = working.filter((cand) => cand.isLoser).length;
  const excludedLeavers = working.filter((cand) => cand.isLeaver).length;

  if (keys.length === 0) {
    return {
      status: 'no_winner_key',
      rejectedReason: 'no_winner_key_found',
      rows: [],
      page,
      stats: {
        matchedWinners: 0,
        excludedLosers,
        excludedLeavers,
        totalCandidates: working.length,
        bestRunScore: null,
      },
    };
  }

  // Segments containing 3+ names (e.g. comma-separated member list in a single paragraph).
  const segCounts = new Map<number, number>();
  for (const cand of working) {
    segCounts.set(cand.segmentIndex, (segCounts.get(cand.segmentIndex) ?? 0) + 1);
  }
  const manyInSegment = new Set<number>();
  for (const [segIdx, count] of segCounts.entries()) {
    if (count >= 3) manyInSegment.add(segIdx);
  }

  // Section boundary indices that separate the target board from former-member or other-board lists.
  const cuts: number[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (seg === undefined || seg.region === 'nav' || seg.text.length >= 46) continue;
    const isFormer = FORMER_SECTION_RE.test(seg.text);
    const isOtherBoard =
      seg.headingTag !== null &&
      OTHER_BOARD_SECTION_RE.test(seg.text) &&
      !BOARD_TITLE_RE.test(seg.text.replace(new RegExp(OTHER_BOARD_SECTION_RE.source, 'gi'), ' '));
    if (isFormer || isOtherBoard) {
      cuts.push(i);
    }
  }

  type BestRun = {
    readonly score: number;
    readonly uniqueByKey: ReadonlyMap<string, WorkingCandidate>;
    readonly level: PathLevel;
    readonly slot: SlotName | null;
    readonly anchor: WorkingCandidate;
    readonly run: readonly WorkingCandidate[];
    readonly groupCandidates: readonly WorkingCandidate[];
  };

  let best: BestRun | null = null;
  const levels: readonly { readonly level: PathLevel; readonly bonus: number }[] = [
    { level: 's3', bonus: 0.6 },
    { level: 's2', bonus: 0.3 },
    { level: 's1', bonus: 0 },
  ];
  const slotOptions: readonly (SlotName | null)[] = ['pre', 'post', '+1', '-1', '+2', null];

  for (const anchor of keys) {
    const anchorSeg = segments[anchor.segmentIndex];
    if (anchorSeg === undefined) continue;

    for (const { level, bonus } of levels) {
      const groupCandidates = working.filter((cand) => {
        if (!cand.eligible) return false;
        const seg = segments[cand.segmentIndex];
        if (seg === undefined) return false;
        if (seg[level] !== anchorSeg[level]) return false;
        if (level === 's1' && seg.headingTag !== anchorSeg.headingTag) return false;
        return true;
      });

      for (const slot of slotOptions) {
        if (slot !== null && !/[BS]/.test(anchor.slots[slot])) continue;

        const anchorFamilies =
          slot === null ? [] : extractTitleFamilies(slotRawText(segments, anchor, slot));
        const uniqueAnchorFamilies = new Set(anchorFamilies);
        const anchorFamily = uniqueAnchorFamilies.size === 1 ? (anchorFamilies[0] ?? null) : null;

        const isGood = (cand: WorkingCandidate): boolean => {
          const allSlotFlags = Object.values(cand.slots).join('');
          if (allSlotFlags.includes('O') && cand !== anchor) return false;
          if (`${cand.slots.pre}${cand.slots.post}`.includes('X')) return false;
          if (slot === null) {
            const shapeOk =
              cand.isWholeSegment || cand.restLength <= 60 || manyInSegment.has(cand.segmentIndex);
            const nextBad =
              cand.isWholeSegment && anchor.isWholeSegment && cand.slots['+1'].includes('X');
            return shapeOk && !nextBad;
          }
          if ((slot === '+1' || slot === '-1' || slot === '+2') && cand.restLength > 60) {
            return false;
          }
          if (anchorFamily !== null) {
            const peerFamilies = new Set(extractTitleFamilies(slotRawText(segments, cand, slot)));
            if (peerFamilies.size > 0 && !peerFamilies.has(anchorFamily)) return false;
          }
          return /[BS]/.test(cand.slots[slot]) && !cand.slots[slot].includes('X');
        };

        const matched = groupCandidates
          .filter(isGood)
          .sort((a, b) => a.segmentIndex - b.segmentIndex || a.charStart - b.charStart);
        const anchorPos = matched.indexOf(anchor);
        if (anchorPos === -1) continue;

        const gaps: number[] = [];
        for (let idx = 1; idx < matched.length; idx += 1) {
          const prev = matched[idx - 1];
          const curr = matched[idx];
          if (prev !== undefined && curr !== undefined) {
            gaps.push(curr.segmentIndex - prev.segmentIndex);
          }
        }
        const limit = Math.max(14, 5 * medianNumber(gaps));
        const stopsBetween = (leftIdx: number, rightIdx: number): boolean =>
          rightIdx - leftIdx > limit ||
          cuts.some((cutIdx) => leftIdx < cutIdx && cutIdx < rightIdx);

        let leftBound = anchorPos;
        while (leftBound > 0) {
          const prev = matched[leftBound - 1];
          const curr = matched[leftBound];
          if (prev === undefined || curr === undefined) break;
          if (stopsBetween(prev.segmentIndex, curr.segmentIndex)) break;
          leftBound -= 1;
        }
        let rightBound = anchorPos;
        while (rightBound < matched.length - 1) {
          const curr = matched[rightBound];
          const next = matched[rightBound + 1];
          if (curr === undefined || next === undefined) break;
          if (stopsBetween(curr.segmentIndex, next.segmentIndex)) break;
          rightBound += 1;
        }

        const run = matched.slice(leftBound, rightBound + 1);
        const uniqueByKey = new Map<string, WorkingCandidate>();
        for (const cand of run) {
          const sk = shortPersonKey(cand.key);
          if (!uniqueByKey.has(sk)) uniqueByKey.set(sk, cand);
        }
        const memberCount = uniqueByKey.size;
        if (memberCount < 2) continue;

        const firstRunSeg = run[0]?.segmentIndex ?? 0;
        const lastRunSeg = run.at(-1)?.segmentIndex ?? 0;
        const matchedWinnerSet = new Set(
          run.map((cand) => cand.matchedWinner).filter((w): w is string => w !== null),
        );
        const allInSpan = groupCandidates.filter(
          (cand) => cand.segmentIndex >= firstRunSeg && cand.segmentIndex <= lastRunSeg,
        ).length;
        const purity = run.length / Math.max(1, allInSpan);

        const checkSlots: readonly SlotName[] =
          slot === null ? ['pre', 'post', '+1', '-1'] : [slot];
        let boardTitleHits = 0;
        for (const cand of uniqueByKey.values()) {
          const combinedFlags = checkSlots.map((s) => cand.slots[s]).join('');
          if (combinedFlags.includes('B')) boardTitleHits += 1;
        }
        const boardShare = boardTitleHits / memberCount;

        const countBonus = memberCount >= 3 && memberCount <= 13 ? 2 : memberCount > 15 ? -3 : 0;
        let score =
          2 * matchedWinnerSet.size +
          countBonus +
          Math.min(memberCount, 9) / 9 +
          purity +
          bonus +
          (slot !== null ? 1.2 * boardShare + 0.5 : 0) -
          (anchorSeg.region === 'nav' || anchorSeg.region === 'foot' ? 1.5 : 0);

        if (slot === '+1' || slot === '-1') {
          const beforeFirst = firstRunSeg > 0 ? (segments[firstRunSeg - 1]?.text ?? '') : '';
          const afterLast = segments[lastRunSeg + 1]?.text ?? '';
          const titleBefore =
            SINGLE_TITLE_RE.test(beforeFirst) && !PLURAL_HEADING_RE.test(beforeFirst);
          const titleAfter = SINGLE_TITLE_RE.test(afterLast) && !PLURAL_HEADING_RE.test(afterLast);
          if (titleBefore && !titleAfter) {
            score += slot === '-1' ? 1.5 : -1.5;
          }
          if (titleAfter && !titleBefore) {
            score += slot === '+1' ? 1.5 : -1.5;
          }
        }

        if (best === null || score > best.score) {
          best = {
            score,
            uniqueByKey,
            level,
            slot,
            anchor,
            run,
            groupCandidates,
          };
        }
      }
    }
  }

  // Fallback: winner key matched, but no repeated sibling structure was found.
  if (best === null) {
    const byWinner = new Map<string, WorkingCandidate>();
    for (const k of keys) {
      if (k.matchedWinner !== null && !byWinner.has(k.matchedWinner)) {
        byWinner.set(k.matchedWinner, k);
      }
    }
    const rows = [...byWinner.values()].map((cand) =>
      toWinnerKeyRow(segments, cand, 'key_only', null),
    );
    return {
      status: 'ok',
      rejectedReason: null,
      rows,
      page,
      stats: {
        matchedWinners: byWinner.size,
        excludedLosers,
        excludedLeavers,
        totalCandidates: working.length,
        bestRunScore: null,
      },
    };
  }

  const out = new Map<string, WinnerKeyRow>();
  const primaryMethod = `${best.level}/${best.slot ?? 'none'}`;
  for (const [sk, cand] of best.uniqueByKey.entries()) {
    out.set(sk, toWinnerKeyRow(segments, cand, primaryMethod, best.score));
  }

  let lo = Infinity;
  let hi = -Infinity;
  for (const cand of best.run) {
    if (cand.segmentIndex < lo) lo = cand.segmentIndex;
    if (cand.segmentIndex > hi) hi = cand.segmentIndex;
  }
  const anchorRegion = segments[best.anchor.segmentIndex]?.region ?? 'main';
  const anchorLevelSig = segments[best.anchor.segmentIndex]?.[best.level] ?? '';

  const separatedByCut = (segIdx: number): boolean =>
    cuts.some(
      (cutIdx) =>
        !(lo <= cutIdx && cutIdx <= hi) &&
        Math.min(segIdx, hi) < cutIdx &&
        cutIdx < Math.max(segIdx, lo),
    );

  const nextSegText = (segIdx: number): string => segments[segIdx + 1]?.text ?? '';

  // 1. Untitled names standing adjacent to the run in the same DOM structure.
  if (best.groupCandidates.some((cand) => cand.isWholeSegment)) {
    const maxAdjGap = best.slot === '+2' ? 3 : 2;
    const adjBadSlots: readonly SlotName[] =
      best.slot === '+1' || best.slot === '-1' ? [best.slot] : ['+1'];
    let changed = true;
    while (changed) {
      changed = false;
      for (const cand of best.groupCandidates) {
        const sk = shortPersonKey(cand.key);
        if (out.has(sk) || !cand.isWholeSegment) continue;
        if (adjBadSlots.some((s) => cand.slots[s].includes('X'))) continue;
        const nearExisting = [...out.values()].some(
          (existing) => Math.abs(cand.segmentIndex - existing.segmentIndex) <= maxAdjGap,
        );
        if (nearExisting && !separatedByCut(cand.segmentIndex)) {
          out.set(sk, toWinnerKeyRow(segments, cand, 'next_to', best.score));
          changed = true;
        }
      }
    }
  }

  // 2. Same title slot in a neighboring element, or identical trailing label after the name.
  const anchorNext = nextSegText(best.anchor.segmentIndex);
  const literalAfter =
    best.anchor.isWholeSegment && anchorNext.length > 0 && anchorNext.length < 40
      ? anchorNext
      : null;
  const anchorSlotFamilies =
    best.slot === null
      ? new Set<string>()
      : new Set(extractTitleFamilies(slotRawText(segments, best.anchor, best.slot)));

  for (const cand of working) {
    const sk = shortPersonKey(cand.key);
    const seg = segments[cand.segmentIndex];
    if (
      out.has(sk) ||
      !cand.eligible ||
      seg === undefined ||
      seg.region !== anchorRegion ||
      cand.segmentIndex < lo - 20 ||
      cand.segmentIndex > hi + 20 ||
      separatedByCut(cand.segmentIndex) ||
      cand.isWholeSegment !== best.anchor.isWholeSegment
    ) {
      continue;
    }
    if (`${cand.slots.pre}${cand.slots.post}`.includes('X')) continue;
    if (Object.values(cand.slots).join('').includes('O')) continue;

    const candFamilies =
      best.slot === null
        ? new Set<string>()
        : new Set(extractTitleFamilies(slotRawText(segments, cand, best.slot)));
    const familyConflict =
      anchorSlotFamilies.size > 0 &&
      candFamilies.size > 0 &&
      ![...anchorSlotFamilies].some((fam) => candFamilies.has(fam));

    if (
      best.slot !== null &&
      cand.slots[best.slot].includes('B') &&
      !cand.slots[best.slot].includes('X') &&
      !familyConflict &&
      (best.slot === 'pre' || best.slot === 'post' || cand.isWholeSegment) &&
      cand.restLength <= 70 &&
      looksLikePersonName(cand.name, { strict: true, lexicon })
    ) {
      out.set(sk, toWinnerKeyRow(segments, cand, 'same_slot', best.score));
    } else if (
      (best.slot === '+1' || best.slot === '-1') &&
      cand.isWholeSegment &&
      cand.slots[best.slot].includes('S') &&
      shapeText(slotRawText(segments, cand, best.slot)) ===
        shapeText(slotRawText(segments, best.anchor, best.slot))
    ) {
      out.set(sk, toWinnerKeyRow(segments, cand, 'same_slot', best.score));
    } else if (
      literalAfter !== null &&
      nextSegText(cand.segmentIndex) === literalAfter &&
      cand.isWholeSegment
    ) {
      out.set(sk, toWinnerKeyRow(segments, cand, 'same_words', best.score));
    }
  }

  // 3. Lenient recovery for names in the exact matched DOM slot missed by strict capitalization rules.
  const takenSegments = new Set<number>();
  for (const row of out.values()) takenSegments.add(row.segmentIndex);
  for (const cand of working) {
    if (cand.eligible) takenSegments.add(cand.segmentIndex);
  }
  const startScan = Math.max(0, lo - 12);
  const endScan = Math.min(segments.length, hi + 13);

  for (let i = startScan; i < endScan; i += 1) {
    const seg = segments[i];
    if (
      seg === undefined ||
      takenSegments.has(i) ||
      seg[best.level] !== anchorLevelSig ||
      separatedByCut(i)
    ) {
      continue;
    }
    let recoveredName: string | null = null;
    if (best.anchor.isWholeSegment && (best.slot === '+1' || best.slot === '-1')) {
      const adjIdx = i + (best.slot === '+1' ? 1 : -1);
      const adjText = segments[adjIdx]?.text ?? '';
      if (
        BOARD_TITLE_RE.test(adjText) &&
        !HARD_EXCLUDE_RE.test(adjText) &&
        !BAD_TITLE_RE.test(adjText)
      ) {
        recoveredName = seg.text;
      }
    } else if (best.slot === 'post' && best.anchor.charStart === 0) {
      const postMatch = LENIENT_POST_SPLIT_RE.exec(seg.text);
      const leftPart = postMatch?.[1];
      const rightPart = postMatch?.[2];
      if (
        leftPart !== undefined &&
        rightPart !== undefined &&
        BOARD_TITLE_RE.test(rightPart) &&
        !HARD_EXCLUDE_RE.test(rightPart) &&
        !BAD_TITLE_RE.test(rightPart)
      ) {
        recoveredName = leftPart;
      }
    }

    if (recoveredName === null) continue;
    const trimmed = recoveredName.trim();
    if (
      !LENIENT_NAME_RE.test(trimmed) ||
      /\d/.test(trimmed) ||
      BOARD_TITLE_RE.test(trimmed) ||
      !looksLikePersonName(trimmed, { lexicon })
    ) {
      continue;
    }
    // Enforce loser & leaver exclusion even on leniently recovered strings.
    const matchedWinner = page.winners.find((winner) => samePersonName(trimmed, winner)) ?? null;
    if (
      matchedWinner === null &&
      (page.losers.some((loser) => samePersonName(trimmed, loser)) ||
        page.left.some((former) => samePersonName(trimmed, former)))
    ) {
      continue;
    }
    const key = extractNameKey(trimmed);
    if (key === null) continue;
    const sk = shortPersonKey(key);
    if (!out.has(sk)) {
      const syntheticCand: BoardPageCandidate = {
        segmentIndex: i,
        charStart: 0,
        charEnd: trimmed.length,
        name: trimmed,
        key,
        matchedWinner,
        isLoser: false,
        isLeaver: false,
      };
      out.set(sk, toWinnerKeyRow(segments, syntheticCand, 'lenient', best.score, true));
    }
  }

  // 4. Other matched winners elsewhere on the page, plus a separate presiding officer box (Mayor / Chair).
  let hasPresiding = false;
  for (const cand of working) {
    const sk = shortPersonKey(cand.key);
    if (out.has(sk)) continue;
    if (cand.matchedWinner !== null) {
      out.set(sk, toWinnerKeyRow(segments, cand, 'winner_elsewhere', best.score));
      continue;
    }
    if (!cand.eligible || hasPresiding) continue;
    const seg = segments[cand.segmentIndex];
    if (seg === undefined || seg.region !== anchorRegion) continue;
    const text = seg.text;
    const nearText = [
      text.slice(Math.max(0, cand.charStart - 30), cand.charStart),
      text.slice(cand.charEnd, cand.charEnd + 30),
      cand.isWholeSegment ? nextSegText(cand.segmentIndex).slice(0, 40) : '',
    ].join(' ');

    if (
      (page.kind === 'city' || page.kind === 'county') &&
      cand.segmentIndex >= lo - 25 &&
      cand.segmentIndex <= hi + 25 &&
      !separatedByCut(cand.segmentIndex) &&
      PRESIDING_RE.test(nearText) &&
      !`${cand.slots.pre}${cand.slots.post}`.includes('X') &&
      cand.restLength <= 60 &&
      looksLikePersonName(cand.name, { strict: true, lexicon })
    ) {
      out.set(sk, toWinnerKeyRow(segments, cand, 'presiding', best.score));
      hasPresiding = true;
    }
  }

  const finalRows = [...out.values()].sort(
    (a, b) => a.segmentIndex - b.segmentIndex || a.charStart - b.charStart,
  );
  const matchedWinners = new Set(
    finalRows.map((row) => row.matchedWinner).filter((w): w is string => w !== null),
  ).size;

  return {
    status: 'ok',
    rejectedReason: null,
    rows: finalRows,
    page,
    stats: {
      matchedWinners,
      excludedLosers,
      excludedLeavers,
      totalCandidates: working.length,
      bestRunScore: Number(best.score.toFixed(3)),
    },
  };
}
