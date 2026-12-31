// School-board and special-district CMS member-list parsers: Finalsite constituent cards
// (including `.fsBio` / `.fsRoles` / `.fsCustomField`), Apptegy / Thrillshare `.staff-card` /
// `.staff-info` directories, SchoolMessenger / SharpSchool / Blackboard / Edlio / ParentSquare
// bio cards and `<article>`/`<section>` heading cards, and `<dl>` (`<dt>`/`<dd>`) rosters with
// inline comma/colon/pipe/dash role, seat, and term metadata.
//
// Strict safety invariants:
// - Requires explicit governing-body heading context on the page or section.
// - Rejects staff, superintendents, secretaries, clerks, counsel, students, ex-officio,
//   former/past/retired members, candidates, and vacant seats.
// - Discards all emails, phone numbers, and street addresses; every quote and termQuote is
//   verified contact-free (`!looksPersonal`) and grounded (`isQuoteGrounded`).
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import { SOURCE_URL_MAX, looksPersonal, nameKey, parseSafeUrl } from '@citizenrun/shared';
import { isQuoteGrounded } from '../../../extract/grounding.ts';
import type { TextKeys } from '../../../extract/grounding.ts';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import { registrableDomain } from '../../discover.ts';
import { extractHtmlText } from '../../text-html.ts';
import { extractBoardSizeHits } from './board-size.ts';
import { normalizeTermLabelText, termFromText, WRITTEN_DATE } from './terms.ts';
import type { WrittenTerm } from './terms.ts';

type Selection = ReturnType<CheerioAPI>;

export type VerifiedPageBoardSize = {
  readonly size: number;
  readonly basis: 'stated_and_matched' | 'complete_odd_board';
  readonly statedOnPage: number | null;
  readonly quote: string;
};

export type SchoolBoardBlockStatus =
  'ok' | 'not_school_board' | 'count' | 'two_presidents' | 'no_president' | 'ended_term';

export type SchoolBoardBlockRead = {
  readonly status: SchoolBoardBlockStatus;
  readonly members: readonly DistrictCmsFound[];
  readonly statedSize: number | null;
  readonly verifiedBoardSize: VerifiedPageBoardSize | null;
};

export type DistrictCmsFound = {
  readonly family: 'district_cms';
  readonly nameText: string;
  readonly titleText: string | null;
  readonly seatText: string | null;
  readonly term: WrittenTerm | null;
  readonly memberPage: string | null;
  readonly quote: string;
  readonly termQuote: string | null;
};

export type DistrictCmsHelpers = {
  readonly memberName: (raw: string) => {
    readonly name: { readonly full: string };
    readonly titles: readonly string[];
  } | null;
  readonly seatLabelOf: (text: string | null) => string | null;
  readonly roleOfTitle: (title: string | null, seat: string | null) => string | null;
  readonly atLargeLabel: string;
};

const EXCLUDED_CONTAINER =
  'nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s,strike';
const CONTACT_ELEMENTS =
  '.fsEmail,.fsPhone,.fsAddress,.fsContact,.email,.phone,.address,.contact-info,a[href^="mailto:"],a[href^="tel:"],a[href^="sms:"]';

/** Governing-body headings for school boards, special districts, and local boards. */
const GOVERNING_BODY_HEADING =
  /\b(?:board\s+of\s+(?:education|trustees|directors|school\s+(?:directors|trustees|commissioners|committee)|commissioners|supervisors|fire\s+commissioners|water\s+commissioners|park\s+commissioners|library\s+trustees|regents|governors|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|legislators|freeholders)|school\s+(?:board|committee|trustees|directors)|governing\s+(?:board|body)|(?:meet\s+(?:the|your|our)\s+)?board(?:\s+(?:members?|of\s+education|of\s+trustees|of\s+directors|roster|directory))?|board\s+members|boe(?:\s+members)?|(?:water|fire|hospital|health|conservation|sanitary|sewer|irrigation|transit|park|library|utility|metropolitan|special|community\s+services)\s+district\s+(?:board|directors|trustees|commissioners)|(?:city|town|village|borough|township|county|common|municipal|parish)\s+(?:council|board|commission|legislature|supervisors)|township\s+committee|select\s?board|fiscal\s+court|police\s+jury|commissioners'?\s+court)\b/iu;

/** Headings or titles that disqualify a page or section from being a current governing body. */
const DISQUALIFYING_HEADING =
  /\b(?:former|past|previous|retired|candidates?|elections?|nominees?|archives?|histor(?:y|ical)|alumni|emerit(?:us|a)|student\s+(?:board|council|government|representative)|youth\s+(?:board|council)|advisory|pta\b|pto\b|booster|foundation|nonprofit|chamber|staff\s+directory|faculty|employees?|administration|cabinet|executive\s+team|leadership\s+team|planning\s+(?:board|commission)|zoning|ethics\s+board|appeals?\s+board)\b/iu;

/** Section headings that end a governing-body roster block. */
const STOP_HEADING =
  /\b(?:staff|employees?|administration|superintendent|district\s+office|department|committees?|subcommittees?|advisory|former|past|archives?|meetings?|agendas?|minutes|contact|news|events?|calendar|documents?|resources?|forms?|policies|budget|faq|related\s+links?)\b/iu;

/** Non-voting staff, officers, and non-current statuses rejected in school/district CMS cards. */
const REJECTED_ROLE_OR_STATUS =
  /\b(?:superintendent|assistant\s+superintendent|deputy\s+superintendent|associate\s+superintendent|principal|vice\s+principal|assistant\s+principal|teacher|faculty|counselor|coach|nurse|librarian|custodian|secretary|clerk|attorney|counsel|solicitor|administrator|business\s+manager|general\s+manager|district\s+manager|city\s+manager|town\s+manager|executive\s+director|managing\s+director|director\s+of(?!\s+(?:(?:the\s+)?board\b|(?:district|dist\.?|division|div\.?|ward|precinct|pct\.?|zone|area|seat|sub-?district|region)\b))|chief\s+(?:executive|financial|operating|academic|information|technology|of\s+staff)|cfo\b|ceo\b|coo\b|coordinator|specialist|analyst|engineer|assistant|aide|liaison|receptionist|bookkeeper|accountant|auditor|consultant|inspector|planner|assessor|collector|staff|employee|student|ex[- ]?officio|non[- ]?voting|recording|emerit(?:us|a)|former|past|previous|retired|resigned|candidate|nominee|elect\b|vacant|vacancy|open\s+seat|unfilled|interim|deceased|tbd|tba|to\s+be\s+(?:determined|announced))\b/iu;

const EX_OFFICIO_OR_SCHOOL_MAYOR =
  /\bex[- ]?officio\b|\bnon[- ]?voting\b|^(?:hon(?:orable)?\.?\s+)?mayor\b/iu;

const ACTION_WORD_PREFIX_RE = /^(?:send\s+(?:an?\s+)?e-?mail\s+to|e-?mail|contact|message)\s+/iu;
const ACTION_WORD_SUFFIX_RE =
  /\s*(?:[-–—|:]\s*)?(?:e-?mail(?:\s+me)?|contact(?:\s+me)?|send\s+e-?mail|view\s+bio|read\s+bio)$/iu;

const SPLIT_VICE_LINE_RE =
  /^(?:(?:school\s+)?(?:board|governing\s+board|committee)\s+)?vice[- ]?$/iu;
const SPLIT_CHAIR_PRES_LINE_RE =
  /^(?:chair(?:person|man|woman)?|president)(?:\s*(?:[,–—|/-].*|\(.*\)))?$/iu;

const TRAILING_ENDED_TERM_RE =
  /^(?:term\s+ended|ended\s+term|former\s+member|retired\s+\d{4}|resigned\s+\d{4})\b/iu;

function stripActionWordsFromName(raw: string): {
  readonly cleaned: string;
  readonly stripped: boolean;
} {
  const trimmed = words(raw);
  const next = words(trimmed.replace(ACTION_WORD_PREFIX_RE, '').replace(ACTION_WORD_SUFFIX_RE, ''));
  if (next === '' || next === trimmed) return { cleaned: trimmed, stripped: false };
  return { cleaned: next, stripped: true };
}

function recombineSplitOfficerLines(lines: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const cur = lines[i] ?? '';
    const next = lines[i + 1];
    if (next !== undefined && SPLIT_VICE_LINE_RE.test(cur) && SPLIT_CHAIR_PRES_LINE_RE.test(next)) {
      out.push(words(`${cur.replace(/-\s*$/u, '').trim()} ${next.trim()}`));
      i += 1;
      continue;
    }
    out.push(cur);
  }
  return out;
}

const BOARD_MEMBER_TITLE =
  /\b(?:(?:school\s+|governing\s+|district\s+)?board\s+(?:member|president|vice[- ]president|chair(?:man|woman|person)?|vice[- ]chair(?:man|woman|person)?|trustee|director|commissioner|supervisor)|(?:vice[- ]|co[- ]|deputy[- ])?(?:president|chair(?:man|woman|person)?)(?:\s+pro[- ]?tem(?:pore)?)?|president\s+pro[- ]?tem(?:pore)?|trustee|director|commissioner|supervisor|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|select(?:man|woman|person)|select\s?board(?:\s+member)?|mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]mayor|legislator|freeholder|regent|member|representative)\b/iu;

const CONTACT_ONLY_LINE =
  /^(?:e-?mail|send\s+e-?mail|e-?mail\s+me|contact(?:\s+me)?|phone|call|fax|office\s+phone|cell|website|read\s+bio|view\s+bio|view\s+profile|bio(?:graphy)?|more\s+info(?:rmation)?)$/iu;

/** Repeated two-word UI action labels sometimes appended to a member's name (e.g. Fairbury). */
const TRAILING_UI_ACTION_RE =
  /\s+(?:e-?mail\s+me|send\s+e-?mail|send\s+message|contact\s+me|view\s+bio|read\s+bio|board\s+bio|view\s+profile|more\s+info)$/iu;

/** Multi-member geographic areas / constituent towns that legitimately repeat across multiple seats. */
const MULTI_MEMBER_AREA_RE =
  /^(?:(?:trustee\s+)?area\s+|ward\s+|region\s+|(?:city|town|village)\s+of\s+|at[- ]large)/iu;

const TERM_CLAUSE_STRIP = new RegExp(
  String.raw`(?:\s*\(\s*(?:(?:current\s+)?term[^)]{0,40}|${WRITTEN_DATE}\s*(?:-|–|—|\bto\b|\bthrough\b|\bthru\b)\s*${WRITTEN_DATE})\s*\)|\s*(?:[,|:;—–-]|\s-\s)\s*(?:(?:current\s+)?term(?:\s+of\s+office)?\s*(?:expires?|expiration(?:\s+date)?|exp\.?|ends?|ending|:)?|expires?|serv(?:es|ing)\s+(?:since|through|thru|until)|took\s+office|in\s+office\s+since|elected)[^|]*|\s*(?:[|•·—–]|\s-\s)\s*${WRITTEN_DATE}\s*(?:-|–|—)\s*${WRITTEN_DATE})\s*$`,
  'iu',
);

const LEADING_LABEL_STRIP =
  /^(?:titles?|positions?|roles?|office|represents?|representing|district|seat|area|zone|division|sub-?district)\s*:\s*/iu;

const CARD_SELECTORS = {
  finalsite: '.fsConstituentItem, .fsBoardMember',
  apptegy: '.staff-card, .contact-box, .staff-info',
  schoolCms:
    '.staff-member, .sw-directory-item, .staff-block, .user-card, .board-member-card, .board-member, .member-card, .director-card, .trustee-card, .bio-card, .edlio-staff-member, .ps-user-card, .ps-staff-card, .ps-board-member, [data-ps-card], [data-ps-member]',
} as const;

const FINALSITE_NAME_SEL = '.fsFullName, .fsName, h2, h3, h4';
const FINALSITE_META_SEL =
  '.fsTitles, .fsTitle, .fsRoles, .fsRole, .fsPosition, .fsDepartments, .fsCustomField, .fsBio';
const FINALSITE_LINK_SEL =
  'a.fsConstituentProfileLink, .fsFullName a[href], h2 a[href], h3 a[href], h4 a[href]';

const APPTEGY_NAME_SEL = '.name, .staff-name, h2, h3, h4';
const APPTEGY_META_SEL = '.title, .staff-title, .position, .role, .department, .bio, p';

const SCHOOL_CMS_NAME_SEL =
  '.ps-staff-name, .ps-user-name, .ps-name, .staff-name, .user-name, .member-name, .name, .card-title, h2, h3, h4';
const SCHOOL_CMS_META_SEL =
  '.ps-staff-title, .ps-user-title, .ps-role, .ps-area, .ps-term, .staff-title, .staff-position, .user-title, .member-title, .member-role, .title, .position, .role, .seat, .district, .term, .card-subtitle, .bio, p, li, dd';

function linesOf($: CheerioAPI, el: Selection): string[] {
  const inner = el.html() ?? '';
  const wrapped = `<main><div>${inner}</div></main>`;
  return recombineSplitOfficerLines(
    extractHtmlText(wrapped)
      .split('\n')
      .map(words)
      .filter((line) => line !== ''),
  );
}

function oneLine($: CheerioAPI, el: Selection): string {
  return linesOf($, el).join(' ').replace(/\s+/g, ' ').trim();
}

function mainContentRoot($: CheerioAPI): Selection {
  const main = $('main').first();
  if (main.length > 0) {
    const mainLines = linesOf($, main);
    const mainLen = mainLines.join(' ').length;
    const hasStructuredInMain =
      main.find(
        `${CARD_SELECTORS.finalsite},${CARD_SELECTORS.apptegy},${CARD_SELECTORS.schoolCms},article,section,dl,table,ul,ol`,
      ).length > 0;
    // Some district CMS templates place only the page title inside `<main>` and render the
    // board roster in a sibling body section (e.g. Mendota, Rutland). Fall back to `<body>`
    // only when `<main>` is a short title-only shell and `<body>` carries substantial content.
    if (mainLines.length <= 2 && mainLen < 120 && !hasStructuredInMain) {
      const body = $('body').first();
      if (body.length > 0 && linesOf($, body).join(' ').length > mainLen + 80) {
        return body;
      }
    }
    return main;
  }
  const region = $('[role=main]').first();
  const articles = $('article');
  const article = articles.length === 1 ? articles.first() : null;
  const regionLen = region.length > 0 ? linesOf($, region).join('\n').length : -1;
  const articleLen = article !== null ? linesOf($, article).join('\n').length : -1;
  if (regionLen >= 0 && (articleLen < 0 || regionLen >= articleLen)) return region;
  if (article !== null) return article;
  const body = $('body').first();
  return body.length > 0 ? body : $.root();
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function memberPageOf(el: Selection, pageUrl: string): string | null {
  const link = el.is('a[href]') ? el : el.find('a[href]').first();
  const href = link.attr('href');
  if (href === undefined || /^(?:mailto|tel|sms|javascript|fax):/i.test(href.trim())) return null;
  const label = words(link.text());
  if (looksPersonal(label) || CONTACT_ONLY_LINE.test(label)) return null;
  let url: URL;
  try {
    url = new URL(href.trim(), pageUrl);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:') return null;
  url.hash = '';
  const page = new URL(pageUrl);
  if (registrableDomain(url.hostname) !== registrableDomain(page.hostname)) return null;
  const out = parseSafeUrl(url.href, SOURCE_URL_MAX)?.url ?? null;
  if (out === null || looksPersonal(decodeURIComponentSafe(out)) || out === page.href) return null;
  return out;
}

function lineIndex(lines: readonly string[], needle: string, from = 0): number {
  const want = words(needle);
  if (want === '') return -1;
  for (let i = from; i < lines.length; i += 1) {
    if ((lines[i] ?? '').includes(want)) return i;
  }
  return -1;
}

function contactFreeSpan(lines: readonly string[], from: number, to: number): string | null {
  if (from < 0 || to < 0) return null;
  const part = lines.slice(Math.min(from, to), Math.max(from, to) + 1);
  if (part.length === 0 || part.some((line) => looksPersonal(line))) return null;
  const joined = words(part.join(' '));
  return joined === '' || joined.length > 260 ? null : joined;
}

function isGoverningHeading(text: string): boolean {
  const clean = words(text);
  if (clean === '' || clean.length > 140) return false;
  if (DISQUALIFYING_HEADING.test(clean) || /\b(?:19|20)\d{2}\b/u.test(clean)) return false;
  return GOVERNING_BODY_HEADING.test(clean);
}

type ScopeState = {
  active: boolean;
  activeLevel: number;
  schoolBoard: boolean;
};

const SCHOOL_BOARD_HEADING =
  /\b(?:board\s+of\s+education|school\s+(?:board|committee|trustees|directors)|board\s+of\s+school\s+(?:directors|trustees|commissioners|committee)|meet\s+(?:the|your|our)\s+board|boe\b)\b/iu;

function initialScope($: CheerioAPI): ScopeState | null {
  const titleText = words($('title').first().text());
  if (DISQUALIFYING_HEADING.test(titleText) || /\b(?:19|20)\d{2}\b/u.test(titleText)) return null;
  return {
    active: isGoverningHeading(titleText),
    activeLevel: 0,
    schoolBoard: SCHOOL_BOARD_HEADING.test(titleText),
  };
}

function advanceScope(scope: ScopeState, level: number, text: string): void {
  if (isGoverningHeading(text)) {
    scope.active = true;
    scope.activeLevel = level;
    scope.schoolBoard = SCHOOL_BOARD_HEADING.test(text);
    return;
  }
  if (
    scope.active &&
    (level <= scope.activeLevel ||
      DISQUALIFYING_HEADING.test(text) ||
      STOP_HEADING.test(text) ||
      /\b(?:19|20)\d{2}\b/u.test(text))
  ) {
    scope.active = false;
    scope.schoolBoard = false;
  }
}

type InlineMeta = {
  readonly title: string | null;
  readonly seat: string | null;
  readonly term: WrittenTerm | null;
  readonly rejected: boolean;
};

/**
 * Extracts role title, seat label, and written term from an inline metadata line such as
 * `Seat 3 — Term Expires Nov 2028`, `Trustee Area 4 (2024–2028)`, `Subdistrict 2 | Vice President`,
 * `Zone 5`, or `Director, Division 3`.
 */
export function parseInlineRoleMetadata(
  raw: string,
  helpers: Pick<DistrictCmsHelpers, 'seatLabelOf' | 'roleOfTitle'>,
): InlineMeta {
  const text = normalizeTermLabelText(words(raw));
  if (text === '' || looksPersonal(text) || CONTACT_ONLY_LINE.test(text)) {
    return { title: null, seat: null, term: null, rejected: false };
  }
  if (REJECTED_ROLE_OR_STATUS.test(text)) {
    return { title: null, seat: null, term: null, rejected: true };
  }
  const term = termFromText(text);
  const withoutTerm = words(text.replace(TERM_CLAUSE_STRIP, ''))
    .replace(/^[-–—:|•·,\s]+|[-–—:|•·,\s]+$/gu, '')
    .trim();
  const seat = helpers.seatLabelOf(withoutTerm) ?? helpers.seatLabelOf(text);
  const cleanedTitle = withoutTerm
    .replace(LEADING_LABEL_STRIP, '')
    .replace(/\s*[|•·—–]\s*/gu, ', ')
    .replace(/,\s*,+/gu, ', ')
    .replace(/^,\s*|\s*,$/gu, '')
    .trim();
  const titleCandidate =
    cleanedTitle === '' || cleanedTitle.length > 120 || termFromText(cleanedTitle) !== null
      ? null
      : cleanedTitle;
  const hasBoardSignal =
    seat !== null ||
    (titleCandidate !== null &&
      BOARD_MEMBER_TITLE.test(titleCandidate) &&
      helpers.roleOfTitle(titleCandidate, seat) !== null);
  return {
    title: hasBoardSignal ? (titleCandidate ?? seat) : null,
    seat,
    term,
    rejected: false,
  };
}

function stripTermForName(raw: string): string {
  return words(raw.replace(TERM_CLAUSE_STRIP, ''))
    .replace(TRAILING_UI_ACTION_RE, '')
    .replace(/[-–—:|•·,\s]+$/gu, '')
    .trim();
}

type CardBuildInput = {
  readonly card: Selection;
  readonly nameText: string;
  readonly nameEl: Selection;
  readonly metaLines: readonly string[];
  readonly linkEl: Selection;
  readonly pageUrl: string;
  readonly keys: TextKeys;
  readonly helpers: DistrictCmsHelpers;
  /**
   * When true, permits a bare name-only member card inside an explicit school-board card cohort
   * (e.g. McCool Junction's 4 titled officers + 2 name-only member cards). Caller must verify
   * cohort-level presiding officer presence before keeping bare rows.
   */
  readonly allowBareSchoolBoardMember?: boolean;
};

function buildCardMember(
  $: CheerioAPI,
  input: CardBuildInput,
  schoolBoard = false,
): DistrictCmsFound | null {
  const { card, nameEl, linkEl, pageUrl, keys, helpers } = input;
  const rawNameOriginal = words(input.nameText);
  const actionStripped = stripActionWordsFromName(rawNameOriginal);
  const rawName = actionStripped.cleaned;
  if (
    rawName === '' ||
    rawName.length > 140 ||
    looksPersonal(rawName) ||
    REJECTED_ROLE_OR_STATUS.test(rawName) ||
    (schoolBoard && EX_OFFICIO_OR_SCHOOL_MAYOR.test(rawName))
  ) {
    return null;
  }
  const nameLineTerm = termFromText(rawName);
  const cleanNameInput = stripTermForName(rawName);
  const parsedName = helpers.memberName(cleanNameInput);
  if (parsedName === null) return null;

  const titleParts: string[] = [];
  let seat: string | null = null;
  let term: WrittenTerm | null = nameLineTerm;
  let termSourceLine: string | null = nameLineTerm !== null ? rawName : null;
  let primaryMetaLine: string | null = null;

  for (const inlineTitle of parsedName.titles) {
    const parsed = parseInlineRoleMetadata(inlineTitle, helpers);
    if (parsed.rejected || (schoolBoard && EX_OFFICIO_OR_SCHOOL_MAYOR.test(inlineTitle))) {
      return null;
    }
    if (parsed.seat !== null && seat === null) seat = parsed.seat;
    if (parsed.term !== null && term === null) {
      term = parsed.term;
      termSourceLine = rawName;
    }
    if (parsed.title !== null && !titleParts.includes(parsed.title)) {
      titleParts.push(parsed.title);
    }
  }

  const normalizedMetaLines = recombineSplitOfficerLines(input.metaLines);
  for (const metaLine of normalizedMetaLines) {
    const clean = words(metaLine);
    if (
      clean === '' ||
      clean.length > 160 ||
      looksPersonal(clean) ||
      CONTACT_ONLY_LINE.test(clean)
    ) {
      continue;
    }
    // Stop cleanly right after a valid member when a trailing non-member heading or ended-term
    // line sits at the end of the same block (Mechanicville / Silver Creek boundary tightening).
    if (
      (titleParts.length > 0 || seat !== null) &&
      ((STOP_HEADING.test(clean) && !BOARD_MEMBER_TITLE.test(clean)) ||
        (term !== null && TRAILING_ENDED_TERM_RE.test(clean)))
    ) {
      break;
    }
    const parsed = parseInlineRoleMetadata(clean, helpers);
    if (parsed.rejected || (schoolBoard && EX_OFFICIO_OR_SCHOOL_MAYOR.test(clean))) return null;
    if (parsed.seat !== null && seat === null) {
      seat = parsed.seat;
      primaryMetaLine ??= clean;
    }
    if (parsed.title !== null) {
      if (!titleParts.some((t) => t.toLowerCase() === parsed.title?.toLowerCase())) {
        titleParts.push(parsed.title);
      }
      primaryMetaLine ??= clean;
    }
    if (parsed.term !== null && term === null) {
      term = parsed.term;
      termSourceLine = clean;
    }
  }

  const titleText = titleParts.length === 0 ? null : titleParts.join(', ').slice(0, 200);
  if (
    titleText !== null &&
    (REJECTED_ROLE_OR_STATUS.test(titleText) ||
      (schoolBoard && EX_OFFICIO_OR_SCHOOL_MAYOR.test(titleText)))
  ) {
    return null;
  }
  const hasExplicitRole = helpers.roleOfTitle(titleText, seat) !== null;
  if (!hasExplicitRole && input.allowBareSchoolBoardMember !== true) return null;

  const cardLines = linesOf($, card);
  const nameIdx =
    lineIndex(cardLines, rawName) !== -1
      ? lineIndex(cardLines, rawName)
      : lineIndex(cardLines, rawNameOriginal);
  if (nameIdx === -1) return null;

  let quote: string | null = null;
  if (primaryMetaLine !== null) {
    const metaIdx = lineIndex(cardLines, primaryMetaLine);
    quote = contactFreeSpan(cardLines, nameIdx, metaIdx);
    if (quote !== null && actionStripped.stripped) {
      const strippedQuote = words(`${rawName} ${primaryMetaLine}`);
      if (!looksPersonal(strippedQuote) && isQuoteGrounded(strippedQuote, keys)) {
        quote = strippedQuote;
      }
    }
  }
  if (
    quote === null &&
    (parsedName.titles.length > 0 || input.allowBareSchoolBoardMember === true)
  ) {
    const line = actionStripped.stripped ? rawName : (cardLines[nameIdx] ?? '');
    if (!looksPersonal(line)) quote = line;
  }
  if (quote === null && actionStripped.stripped && primaryMetaLine !== null) {
    const fallback = words(`${rawName} ${primaryMetaLine}`);
    if (!looksPersonal(fallback)) quote = fallback;
  }
  if (quote === null || !isQuoteGrounded(quote, keys)) return null;

  let termQuote: string | null = null;
  if (term !== null && termSourceLine !== null) {
    const termIdx = lineIndex(cardLines, termSourceLine);
    const spanned = contactFreeSpan(cardLines, nameIdx, termIdx);
    const candidate =
      spanned !== null && isQuoteGrounded(spanned, keys)
        ? spanned
        : !looksPersonal(termSourceLine) && isQuoteGrounded(termSourceLine, keys)
          ? termSourceLine
          : null;
    termQuote = candidate;
  }

  // Drop link target whenever an action word (`Email <Name>`, `Contact <Name>`) was stripped.
  const memberPage = actionStripped.stripped
    ? null
    : memberPageOf(linkEl.length > 0 ? linkEl : nameEl, pageUrl);

  return {
    family: 'district_cms',
    nameText: cleanNameInput,
    titleText: titleText ?? (input.allowBareSchoolBoardMember === true ? 'Board Member' : null),
    seatText: seat,
    term: termQuote === null ? null : term,
    memberPage,
    quote,
    termQuote,
  };
}

function hasUnsafePrecedingCaption($: CheerioAPI, el: Selection): boolean {
  const prev = el.prev();
  if (prev.length !== 1 || !prev.is('p,div,span')) return false;
  const text = words(prev.text());
  if (text === '' || text.length > 120) return false;
  if (/\b(?:agendas?|minutes|meetings?|videos?|packets?)\b/iu.test(text)) return false;
  return DISQUALIFYING_HEADING.test(text);
}

function collectMetadataLines(
  $: CheerioAPI,
  card: Selection,
  nameEl: Selection,
  metaSelector: string,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const addLine = (raw: string) => {
    const clean = words(raw);
    if (
      clean === '' ||
      clean.length > 160 ||
      looksPersonal(clean) ||
      CONTACT_ONLY_LINE.test(clean)
    ) {
      return;
    }
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };
  const nameText = oneLine($, nameEl).toLowerCase();
  const nameNode = nameEl.get(0);
  const nameParents = nameEl.parents().toArray();
  card.find(metaSelector).each((_, node) => {
    const el = $(node);
    if (
      nameNode !== undefined &&
      (node === nameNode ||
        el
          .parents()
          .toArray()
          .some((p) => p === nameNode) ||
        nameParents.some((p) => p === node))
    ) {
      return;
    }
    if (el.closest(CONTACT_ELEMENTS).length > 0 || el.is(CONTACT_ELEMENTS)) return;
    if (el.closest(EXCLUDED_CONTAINER).length > 0) return;
    const clone = el.clone();
    clone.find(CONTACT_ELEMENTS).remove();
    for (const line of linesOf($, clone)) {
      if (line.toLowerCase() === nameText) continue;
      // Ignore long narrative bio paragraphs; keep concise metadata lines.
      if (line.length > 140) continue;
      addLine(line);
    }
  });
  return out;
}

function finalizeCohort(
  candidates: readonly DistrictCmsFound[],
  helpers: DistrictCmsHelpers,
  options?: { readonly allowRepeatedGeographicAreas?: boolean },
): DistrictCmsFound[] {
  if (candidates.length < 2) return [];
  const seenNames = new Set<string>();
  const seenSeats = new Set<string>();
  const out: DistrictCmsFound[] = [];
  for (const item of candidates) {
    const parsed = helpers.memberName(item.nameText);
    if (parsed === null) continue;
    const key = parsed.name.full.toLowerCase();
    if (seenNames.has(key)) return [];
    seenNames.add(key);
    if (item.seatText !== null && item.seatText !== helpers.atLargeLabel) {
      const seatId = item.seatText.toLowerCase();
      const allowRepeat =
        options?.allowRepeatedGeographicAreas === true && MULTI_MEMBER_AREA_RE.test(seatId);
      if (!allowRepeat && seenSeats.has(seatId)) return [];
      seenSeats.add(seatId);
    }
    out.push(item);
  }
  return out.length >= 2 ? out : [];
}

function structuredCmsCards(
  $: CheerioAPI,
  root: Selection,
  cardSelector: string,
  nameSelector: string,
  metaSelector: string,
  linkSelector: string,
  pageUrl: string,
  keys: TextKeys,
  helpers: DistrictCmsHelpers,
): DistrictCmsFound[] {
  const scope = initialScope($);
  if (scope === null) return [];
  const results: DistrictCmsFound[] = [];
  const bareCandidates: DistrictCmsFound[] = [];
  let sawSchoolBoardScope = scope.schoolBoard;
  for (const node of root.find(`h1,h2,h3,h4,h5,h6,${cardSelector}`).toArray()) {
    const el = $(node);
    if (el.closest(EXCLUDED_CONTAINER).length > 0) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      // Headings inside a card belong to that card, not to page section scope.
      if (el.closest(cardSelector).length === 0) {
        advanceScope(scope, Number(tag.slice(1)), words(el.text()));
        if (scope.schoolBoard) sawSchoolBoardScope = true;
      }
      continue;
    }
    if (!scope.active || hasUnsafePrecedingCaption($, el)) continue;
    if (el.parents(cardSelector).length > 0) continue;
    const nameEl = el.find(nameSelector).first();
    if (nameEl.length === 0) continue;
    const nameText = oneLine($, nameEl);
    const metaLines = collectMetadataLines($, el, nameEl, metaSelector);
    const fallbackLines =
      metaLines.length > 0
        ? metaLines
        : linesOf($, el).filter(
            (line) => line.toLowerCase() !== nameText.toLowerCase() && line.length <= 140,
          );
    const linkEl = linkSelector === '' ? nameEl : el.find(linkSelector).first();
    const built = buildCardMember(
      $,
      {
        card: el,
        nameText,
        nameEl,
        metaLines: fallbackLines,
        linkEl,
        pageUrl,
        keys,
        helpers,
      },
      scope.schoolBoard,
    );
    if (built !== null) {
      results.push(built);
    } else if (scope.schoolBoard) {
      // Allow name-only member cards inside an explicit school-board container (e.g. McCool
      // Junction 4 titled + 2 bare cards) only if the cohort also has presiding officer(s).
      const bare = buildCardMember(
        $,
        {
          card: el,
          nameText,
          nameEl,
          metaLines: fallbackLines,
          linkEl,
          pageUrl,
          keys,
          helpers,
          allowBareSchoolBoardMember: true,
        },
        scope.schoolBoard,
      );
      if (bare !== null) bareCandidates.push(bare);
    }
  }
  const hasPresidingOfficer = results.some(
    (m) =>
      m.titleText !== null && /\b(?:president|chair(?:man|woman|person)?)\b/iu.test(m.titleText),
  );
  const combined =
    bareCandidates.length > 0 && hasPresidingOfficer ? [...results, ...bareCandidates] : results;
  return finalizeCohort(combined, helpers, { allowRepeatedGeographicAreas: sawSchoolBoardScope });
}

/**
 * Semantic `<article>` or `<section>` bio cards under a governing-body heading, each starting
 * with an `h2`/`h3`/`h4` naming the member (or seat/title) followed by role/district/term lines.
 */
function semanticBioCards(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
  helpers: DistrictCmsHelpers,
): DistrictCmsFound[] {
  const scope = initialScope($);
  if (scope === null) return [];
  const results: DistrictCmsFound[] = [];
  for (const node of root.find('h1,h2,h3,h4,h5,h6,article,section').toArray()) {
    const el = $(node);
    if (el.closest(EXCLUDED_CONTAINER).length > 0) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      const parentCard = el.closest('article,section');
      const isCardInnerHeading =
        parentCard.length > 0 &&
        parentCard.find('article,section,table').length === 0 &&
        parentCard.find('h2,h3,h4').length === 1 &&
        !isGoverningHeading(words(el.text()));
      if (!isCardInnerHeading) {
        advanceScope(scope, Number(tag.slice(1)), words(el.text()));
      }
      continue;
    }
    if (!scope.active || hasUnsafePrecedingCaption($, el)) continue;
    if (el.find('article, section, table').length > 0) continue;
    const headings = el.find('h2, h3, h4');
    if (headings.length !== 1) continue;
    const headingEl = headings.first();
    const headingText = oneLine($, headingEl);
    if (isGoverningHeading(headingText)) continue;

    const bodyLines = linesOf($, el)
      .filter((line) => line.toLowerCase() !== headingText.toLowerCase())
      .filter(
        (line) => line.length <= 140 && !looksPersonal(line) && !CONTACT_ONLY_LINE.test(line),
      );
    if (bodyLines.length === 0) continue;

    // Orientation A: heading is the member's name (optionally with role/seat), body holds metadata.
    const asName = buildCardMember(
      $,
      {
        card: el,
        nameText: headingText,
        nameEl: headingEl,
        metaLines: bodyLines.slice(0, 4),
        linkEl: headingEl.find('a[href]').first(),
        pageUrl,
        keys,
        helpers,
      },
      scope.schoolBoard,
    );
    if (asName !== null) {
      results.push(asName);
      continue;
    }

    // Orientation B: heading is the seat/role (`Trustee Area 4 — 2024–2028`), first body line is name.
    const firstBody = bodyLines[0] ?? '';
    const asSeatHeading = buildCardMember(
      $,
      {
        card: el,
        nameText: firstBody,
        nameEl: el,
        metaLines: [headingText, ...bodyLines.slice(1, 3)],
        linkEl: el.find('a[href]').first(),
        pageUrl,
        keys,
        helpers,
      },
      scope.schoolBoard,
    );
    if (asSeatHeading !== null) results.push(asSeatHeading);
  }
  return finalizeCohort(results, helpers);
}

/**
 * Definition-list (`<dl><dt>...</dt><dd>...</dd></dl>`) rosters under a governing-body heading,
 * supporting both `<dt>Name</dt><dd>Role, Seat — Term</dd>` and `<dt>Seat/Role</dt><dd>Name</dd>`,
 * including `<div>`-wrapped pairs and multi-`<dd>` entries.
 */
function definitionListCmsRoster(
  $: CheerioAPI,
  root: Selection,
  pageUrl: string,
  keys: TextKeys,
  helpers: DistrictCmsHelpers,
): DistrictCmsFound[] {
  const scope = initialScope($);
  if (scope === null) return [];
  for (const node of root.find('h1,h2,h3,h4,h5,h6,dl').toArray()) {
    const el = $(node);
    if (el.closest(EXCLUDED_CONTAINER).length > 0) continue;
    const tag = node.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      advanceScope(scope, Number(tag.slice(1)), words(el.text()));
      continue;
    }
    if (!scope.active || el.find('dl').length > 0 || hasUnsafePrecedingCaption($, el)) continue;
    const dl = el;

    const groups: { dt: Selection; dds: Selection[] }[] = [];
    const children = dl.children().toArray();
    if (children.length > 0 && children.every((c) => c.tagName.toLowerCase() === 'div')) {
      for (const div of children) {
        const wrapper = $(div);
        const dt = wrapper.children('dt');
        const dds = wrapper.children('dd');
        if (dt.length === 1 && dds.length >= 1) {
          groups.push({ dt: dt.first(), dds: dds.toArray().map((d) => $(d)) });
        }
      }
    } else {
      let current: { dt: Selection; dds: Selection[] } | null = null;
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'dt') {
          current = { dt: $(child), dds: [] };
          groups.push(current);
        } else if (tag === 'dd' && current !== null) {
          current.dds.push($(child));
        }
      }
    }

    if (groups.length < 2) continue;
    const dlLines = linesOf($, dl);
    const out: DistrictCmsFound[] = [];
    let orientation: 'name_first' | 'title_first' | null = null;
    let aborted = false;

    for (const { dt, dds } of groups) {
      const dtText = oneLine($, dt);
      const ddTexts = dds
        .flatMap((dd) => linesOf($, dd))
        .filter((line) => line !== '' && !looksPersonal(line) && !CONTACT_ONLY_LINE.test(line));
      if (dtText === '' || ddTexts.length === 0) continue;
      if (
        REJECTED_ROLE_OR_STATUS.test(dtText) ||
        ddTexts.some((l) => REJECTED_ROLE_OR_STATUS.test(l)) ||
        (scope.schoolBoard &&
          (EX_OFFICIO_OR_SCHOOL_MAYOR.test(dtText) ||
            ddTexts.some((l) => EX_OFFICIO_OR_SCHOOL_MAYOR.test(l))))
      ) {
        continue;
      }

      const dtAsName = helpers.memberName(stripTermForName(dtText));
      const ddFirst = ddTexts[0] ?? '';
      const ddAsName = helpers.memberName(stripTermForName(ddFirst));

      let nameText: string;
      let nameEl: Selection;
      let metaLines: string[];
      let currentOrientation: 'name_first' | 'title_first';

      if (dtAsName !== null && ddAsName === null) {
        currentOrientation = 'name_first';
        nameText = dtText;
        nameEl = dt;
        metaLines = ddTexts.slice(0, 4);
      } else if (dtAsName === null && ddAsName !== null) {
        currentOrientation = 'title_first';
        nameText = ddFirst;
        nameEl = dds[0] ?? dt;
        metaLines = [dtText, ...ddTexts.slice(1, 3)];
      } else {
        continue;
      }

      if (orientation !== null && orientation !== currentOrientation) {
        aborted = true;
        break;
      }

      const cleanNameInput = stripTermForName(nameText);
      const parsedName = helpers.memberName(cleanNameInput);
      if (parsedName === null) continue;

      const titleParts: string[] = [];
      let seat: string | null = null;
      let term: WrittenTerm | null = termFromText(nameText);
      let termSource: string | null = term !== null ? nameText : null;
      let primaryMeta: string | null = null;

      let rejectedInline = false;
      for (const inlineTitle of parsedName.titles) {
        const parsed = parseInlineRoleMetadata(inlineTitle, helpers);
        if (
          parsed.rejected ||
          (scope.schoolBoard && EX_OFFICIO_OR_SCHOOL_MAYOR.test(inlineTitle))
        ) {
          rejectedInline = true;
          break;
        }
        if (parsed.seat !== null && seat === null) seat = parsed.seat;
        if (parsed.title !== null && !titleParts.includes(parsed.title))
          titleParts.push(parsed.title);
      }
      if (rejectedInline) continue;

      let rejectedMeta = false;
      for (const line of metaLines) {
        const parsed = parseInlineRoleMetadata(line, helpers);
        if (parsed.rejected) {
          rejectedMeta = true;
          break;
        }
        if (parsed.seat !== null && seat === null) {
          seat = parsed.seat;
          primaryMeta ??= line;
        }
        if (parsed.title !== null) {
          if (!titleParts.some((t) => t.toLowerCase() === parsed.title?.toLowerCase())) {
            titleParts.push(parsed.title);
          }
          primaryMeta ??= line;
        }
        if (parsed.term !== null && term === null) {
          term = parsed.term;
          termSource = line;
        }
      }
      if (rejectedMeta) continue;

      const titleText = titleParts.length === 0 ? null : titleParts.join(', ').slice(0, 200);
      if (titleText !== null && REJECTED_ROLE_OR_STATUS.test(titleText)) continue;
      if (helpers.roleOfTitle(titleText, seat) === null) continue;

      const dtIdx = lineIndex(dlLines, dtText);
      const ddFirstIdx = lineIndex(dlLines, ddFirst, dtIdx === -1 ? 0 : dtIdx);
      const quote =
        primaryMeta !== null
          ? contactFreeSpan(
              dlLines,
              currentOrientation === 'name_first' ? dtIdx : ddFirstIdx,
              lineIndex(dlLines, primaryMeta, dtIdx === -1 ? 0 : dtIdx),
            )
          : contactFreeSpan(dlLines, dtIdx, ddFirstIdx);
      if (quote === null || !isQuoteGrounded(quote, keys)) continue;

      let termQuote: string | null = null;
      if (term !== null && termSource !== null) {
        const termIdx = lineIndex(dlLines, termSource, dtIdx === -1 ? 0 : dtIdx);
        const spanned = contactFreeSpan(
          dlLines,
          currentOrientation === 'name_first' ? dtIdx : ddFirstIdx,
          termIdx,
        );
        termQuote =
          spanned !== null && isQuoteGrounded(spanned, keys)
            ? spanned
            : !looksPersonal(termSource) && isQuoteGrounded(termSource, keys)
              ? termSource
              : null;
      }

      orientation = currentOrientation;
      out.push({
        family: 'district_cms',
        nameText: cleanNameInput,
        titleText,
        seatText: seat,
        term: termQuote === null ? null : term,
        memberPage: memberPageOf(nameEl, pageUrl),
        quote,
        termQuote,
      });
    }

    if (!aborted) {
      const cohort = finalizeCohort(out, helpers);
      if (cohort.length >= 2 && (!scope.schoolBoard || cohort.some((m) => m.seatText !== null))) {
        return cohort;
      }
    }
  }
  return [];
}

/**
 * Refuses overwriting an explicitly verified governing-body size with a partial roster count.
 * Returns `true` when `extractedCount` is strictly positive yet fewer than `verifiedSize`.
 */
export function refusesPartialOverVerifiedSize(
  extractedCount: number,
  verifiedSize: number | null | undefined,
): boolean {
  return (
    verifiedSize !== null &&
    verifiedSize !== undefined &&
    verifiedSize > 0 &&
    extractedCount > 0 &&
    extractedCount < verifiedSize
  );
}

/**
 * Extracts verified governing-body members from school-board and special-district CMS layouts:
 * Finalsite extended constituent cards, Apptegy / Thrillshare staff-card boards,
 * SchoolMessenger / SharpSchool / Blackboard / Edlio / ParentSquare bio cards, semantic
 * `<article>`/`<section>` bio cards, and `<dl>` rosters with inline role/seat/term metadata.
 */
export function readDistrictCmsMembers(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  helpers: DistrictCmsHelpers,
  opts?: { readonly verifiedSize?: number | null },
): DistrictCmsFound[] {
  const root = mainContentRoot($);
  const checkSize = (list: DistrictCmsFound[]): DistrictCmsFound[] =>
    refusesPartialOverVerifiedSize(list.length, opts?.verifiedSize) ? [] : list;

  const finalsite = structuredCmsCards(
    $,
    root,
    CARD_SELECTORS.finalsite,
    FINALSITE_NAME_SEL,
    FINALSITE_META_SEL,
    FINALSITE_LINK_SEL,
    pageUrl,
    keys,
    helpers,
  );
  if (finalsite.length >= 2) return checkSize(finalsite);

  const apptegy = structuredCmsCards(
    $,
    root,
    CARD_SELECTORS.apptegy,
    APPTEGY_NAME_SEL,
    APPTEGY_META_SEL,
    '',
    pageUrl,
    keys,
    helpers,
  );
  if (apptegy.length >= 2) return checkSize(apptegy);

  const schoolCms = structuredCmsCards(
    $,
    root,
    CARD_SELECTORS.schoolCms,
    SCHOOL_CMS_NAME_SEL,
    SCHOOL_CMS_META_SEL,
    '',
    pageUrl,
    keys,
    helpers,
  );
  if (schoolCms.length >= 2) return checkSize(schoolCms);

  const dl = definitionListCmsRoster($, root, pageUrl, keys, helpers);
  if (dl.length >= 2) return checkSize(dl);

  return checkSize(semanticBioCards($, root, pageUrl, keys, helpers));
}

// ---------------------------------------------------------------------------------------------
// School-board block reader (ParentSquare Smart Sites, Edlio, SharpSchool, CampusSuite,
// eSchoolView, WordPress, custom district HTML) with same-page verified board-size derivation.

const SCHOOL_BOARD_PAGE_SIGNAL =
  /\b(?:board\s+of\s+(?:education|school\s+(?:directors|trustees|commissioners|committee))|school\s+(?:board|committee|trustees|directors)|(?:central|union\s+free|city|common|public|unified|independent)\s+school\s+district\b|boe\b(?:\s+members)?)\b/iu;

const SCHOOL_BOARD_HEADING_SIGNAL =
  /\b(?:board\s+of\s+education|school\s+(?:board|committee)|board\s+members|meet\s+(?:the|your|our)\s+board|boe\b|trustees\b)\b/iu;

const NON_SCHOOL_MUNICIPAL_HEADING =
  /\b(?:town\s+(?:board|council)|city\s+council|village\s+(?:board|trustees)|township\s+(?:board|committee|trustees)|county\s+(?:board|legislature|commission(?:ers)?|supervisors)|select\s?board|board\s+of\s+(?:select(?:m[ae]n|persons?)|alder(?:m[ae]n|persons?)|supervisors|county\s+commissioners|elections?))\b/iu;

const SCHOOL_YEAR_IN_HEADING = /\b(20\d{2})\s*[-–—/]\s*(?:(20\d{2})|(\d{2}))\b/gu;

const BLOCK_ROLE_CORE = String.raw`(?:(?:school\s+)?board(?:\s+of\s+(?:education|trustees|directors))?(?:'s)?\s+|boe\s+|education\s+)?(?:(?:1st|2nd|first|second|co-?)\s+)?(?:vice[- ]?(?:president|chair(?:person|man|woman)?)|v\.?\s?p\.?|president|trustee|member|board\s+member|director|chair(?:person|man|woman)?|secretary)(?:,?\s+(?:of\s+the\s+)?(?:board(?:\s+of\s+(?:education|trustees|directors))?|boe))?`;

const BLOCK_ROLE_ONLY = new RegExp(String.raw`^\W*(${BLOCK_ROLE_CORE})\W*$`, 'iu');
const BLOCK_ROLE_PREFIX = new RegExp(String.raw`^(${BLOCK_ROLE_CORE})\s*[:–—-]\s*(.+)$`, 'iu');
const BLOCK_ROLE_PREFIX_SPACE =
  /^((?:vice[- ])?president|trustee|board\s+member)\s+(?=[A-Z][a-z]+\s+[A-Z])(.+)$/iu;
const BLOCK_ROLE_SUFFIX = new RegExp(
  String.raw`^(.+?)\s*[,:|–—(-]+\s*(${BLOCK_ROLE_CORE})\W*(?:[,&/].{0,40})?$`,
  'iu',
);
const BLOCK_ROLE_SUFFIX_SPACE = new RegExp(String.raw`^(.+?)\s+(${BLOCK_ROLE_CORE})$`, 'iu');

/** Appointed district officers, administrators, non-voting students, and non-current entries. */
const SCHOOL_BOARD_STAFF =
  /\b(?:superint\w*|district\s+clerk|board\s+clerk|\bclerk\b|treasurer|attorney|counsel|solicitor|auditor|business\s+(?:official|manager|administrator|office)|assistant\s+(?:superintendent|principal|director|clerk|treasurer|to\b)|administrative\s+assistant|executive\s+assistant|administrator|principal|director\s+of|student(?:\s+(?:board|representative|rep\.?|member|liaison|ex[- ]?officio))?|ex[- ]?officio|non[- ]?voting|liaison\s+to|\brep\.?\b|representative|deputy|purchasing|tax\s+collector|secretary\s+to(?:\s+the\s+board)?|recording\s+secretary|board\s+secretary|claims\s+auditor|former|past|retired|resigned|candidate|nominee|vacan(?:t|cy)|open\s+seat|unfilled|tbd\b|tba\b)\b/iu;

const BLOCK_CONTACT_LINE =
  /@|\[email|\/cdn-cgi\/l\/email-protection|^\W*(?:e-?mail|phone|tel(?:ephone)?|cell|fax|send(?:\s+message|\s+e-?mail)?|contact(?:\s+me|\s+us)?|call|bio(?:graphy)?|read\s+more|view\s+(?:bio|profile)|expand|photo|click\s+here)\b|^\W*\(?\d{3}\)?[ .-]*\d{3}[ .-]*\d{4}|^\W*(?:ext\.?|x)\W*\d+|^[A-Z][A-Za-z .'-]{1,40},\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?$/iu;

const BLOCK_ELECTED_PREFIX = /^\W*(?:re-?)?(?:elected|appointed)\W*\d{4}\b/iu;
const BLOCK_ELECTED_INLINE = /\s*(?:re-?)?(?:elected|appointed):?\s*\d{4}\b/giu;
const BLOCK_EMBEDDED_ZIP = /\b\d{5}(?:-\d{4})?\b/gu;

const BLOCK_STOP_WORDS: ReadonlySet<string> = new Set(
  (
    'board school schools district education trustee trustees member members president vice ' +
    'clerk secretary treasurer term terms expires expire expiration email phone contact ' +
    'meeting meetings agenda agendas minutes policy policies view profile read more home about ' +
    'superintendent committee committees elected january february march april may june july ' +
    'august september october november december street road avenue drive high middle elementary ' +
    'public central community county city calendar staff skip main content our mission vision ' +
    'statement department office information elections regular special click here meet council ' +
    'services budget finance video live stream student students monday tuesday wednesday ' +
    'thursday friday saturday sunday new york union free regents goals documents links news ' +
    'upcoming events welcome archive presentation presentations audit safety plan code conduct ' +
    'the of and for all to by reorganization workshop training resources handbook notice legal ' +
    'quick facebook twitter instagram search menu athletics academics library transportation ' +
    'directory forms how who what when where executive session open district-wide strategic ' +
    'capital project town village notes occupation family reason serving years csd ufsd cabinet ' +
    'file lists portal registration packet hotline manual mail prevention livestreams recordings ' +
    'pre-k annual income tips clubs notification loading display settings security activity add ' +
    'multi select calendars faq help map name title area period service boarddocs request letter ' +
    'day picture job jobs link page pages button image appointment appointed ends ending ended ' +
    'current voting serving since until through thru subdistrict'
  ).split(' '),
);

const BLOCK_PERSON_NAME =
  /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Mx|Rev|Hon|Rabbi|Pastor)\.?\s+)?((?:[\p{Lu}][\p{L}\p{M}’'`.-]*|["“('][\p{Lu}][\p{L}\p{M}.’' ]*["”)'’]|de|del|la|van|von|der|di|St\.)(?:\s+(?:[\p{Lu}][\p{L}\p{M}’'`.-]*|["“('][\p{Lu}][\p{L}\p{M}.’' ]*["”)'’]|de|del|la|van|von|der|di|St\.)){1,4})(?:,?\s+(?:Jr|Sr|II|III|IV|V|VI|Esq|Ph\.?\s?D|Ed\.?\s?D|EdD|PhD|M\.?\s?D|J\.?\s?D|R\.?\s?N|CPA|P\.?\s?E|DVM|DDS|DPT|LCSW)\.?)*$/u;

const BLOCK_SINGLE_WORD_NAME = /^[\p{Lu}][\p{L}\p{M}.’'-]+$/u;
const BLOCK_HONORIFIC_FIRST = /^(?:Dr|Mr|Mrs|Ms|Mx|Rev|Hon)\.?\s+[\p{Lu}][\p{L}\p{M}.’'-]+$/u;
const BLOCK_LAST_PART = /^[\p{Lu}][\p{L}\p{M}.’' -]{1,24}$/u;

const BLOCK_PRESIDING = /\b(?:president|chair(?:man|woman|person)?)\b/iu;
const BLOCK_VICE = /\b(?:vice|v\.?\s?p\.?)\b/iu;
const BLOCK_TERM_CONTEXT =
  /\b(?:term|appointment|expir|exp\.?|ends?|through|thru|until)\b|[(/|–—-]/iu;

const BLOCK_TERM_SPLIT = new RegExp(
  String.raw`^(.*?)[\s,;:|–—(-]*((?:\(|\b(?:terms?|appointment)\b|\bexp|\||[–—-]\s*(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)|\b(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?\s+\d{1,2},?\s*20|\b\d{1,2}/\d{1,2}/|\b20\d{2}).*)$`,
  'iu',
);

const BLOCK_TRAILING_DATE = new RegExp(
  String.raw`^\(?\W*(?:(?:current\s+)?(?:terms?|appointment)\b[^a-z0-9]*(?:of\s+office)?\W*)?(?:(?:end(?:s|ing|ed)?|expir\w*|exp\.?|expiration(?:\s+date)?|through|thru|until|to|is|date)\W*(?:in|on|date)?\W*)*(${WRITTEN_DATE})\)?\W*$`,
  'iu',
);

function titleCaseAllCaps(raw: string): string {
  return raw.toLowerCase().replace(/\b[a-z]/gu, (ch) => ch.toUpperCase());
}

function isSchoolYearCurrentOrUnset(headingText: string, today?: string): boolean {
  if (today === undefined) return true;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const activeStart = month >= 7 ? year : year - 1;
  for (const match of headingText.matchAll(SCHOOL_YEAR_IN_HEADING)) {
    const start = Number(match[1]);
    const endYear = match[2] ? Number(match[2]) : Math.floor(start / 100) * 100 + Number(match[3]);
    if (endYear === start + 1 && start < activeStart) return false;
  }
  return true;
}

const DISQUALIFYING_SCHOOL_URL_PATH =
  /(?:archive|minutes|agenda|candidate|former|election|past|histor|foundation|alumni|pta|pto|booster|student|(?<!school[-_/ ])committee|(?:^|[/_.-])(?:19|20)\d{2}(?:$|[/_.-]))/iu;

function isSchoolBoardPageContext(
  $: CheerioAPI,
  pageUrl: string,
  mainText: string,
  today?: string,
): boolean {
  try {
    const parsedUrl = new URL(pageUrl);
    if (DISQUALIFYING_SCHOOL_URL_PATH.test(parsedUrl.pathname + parsedUrl.search)) {
      return false;
    }
  } catch {
    return false;
  }
  const titleText = words($('title').first().text());
  const headingNodes = $('h1, h2, h3')
    .toArray()
    .filter((node) => $(node).closest(EXCLUDED_CONTAINER).length === 0)
    .map((node) => words($(node).text()))
    .filter((t) => t !== '' && t.length <= 140);
  const primaryHeadings = [titleText, ...headingNodes.slice(0, 4)].filter(Boolean);

  if (
    titleText !== '' &&
    (DISQUALIFYING_HEADING.test(titleText) || !isSchoolYearCurrentOrUnset(titleText, today))
  ) {
    return false;
  }
  const firstH1 = headingNodes[0] ?? '';
  if (
    firstH1 !== '' &&
    (DISQUALIFYING_HEADING.test(firstH1) || !isSchoolYearCurrentOrUnset(firstH1, today))
  ) {
    return false;
  }

  const combinedHeader = primaryHeadings.join(' ');
  const hasExplicitSchoolHeader = SCHOOL_BOARD_PAGE_SIGNAL.test(combinedHeader);
  if (NON_SCHOOL_MUNICIPAL_HEADING.test(combinedHeader) && !hasExplicitSchoolHeader) {
    return false;
  }
  if (hasExplicitSchoolHeader) return true;
  return (
    SCHOOL_BOARD_PAGE_SIGNAL.test(mainText) &&
    (SCHOOL_BOARD_HEADING_SIGNAL.test(combinedHeader) || SCHOOL_BOARD_HEADING_SIGNAL.test(mainText))
  );
}

function extractSchoolBoardBlockLines($: CheerioAPI, root: Selection): string[] {
  const clone = root.clone();
  clone.find('button.ss-im-link, button.ss-lightbox-link').each((_, el) => {
    const node = $(el);
    if (node.find('.ss-icon-title, .ss-icon-text').length > 0) {
      node.replaceWith(`<div>${node.html() ?? ''}</div>`);
    }
  });
  clone
    .find(
      'script,style,noscript,svg,select,nav,footer,aside,[role=navigation],[hidden],[aria-hidden="true"],del,s,strike',
    )
    .remove();
  clone
    .find(
      '.fsEmail,.fsPhone,.fsAddress,.fsContact,.email,.phone,.address,.contact-info,a[href^="tel:"],a[href^="sms:"]',
    )
    .remove();
  clone.find('a[href^="mailto:"]').each((_, el) => {
    const node = $(el);
    node.removeAttr('href');
    const txt = words(node.text());
    if (txt === '' || BLOCK_CONTACT_LINE.test(txt) || looksPersonal(txt)) {
      node.remove();
    }
  });
  clone
    .find(
      'p,div,li,tr,h1,h2,h3,h4,h5,h6,br,td,th,ul,ol,table,section,article,figure,figcaption,button,dt,dd,a.dir_name,a.ss-im-link',
    )
    .each((_, el) => {
      $(el).prepend('\n').append('\n');
    });

  const rawText = clone
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/(?:\u200b|\u00ad|\ufeff|\u200c|\u200d|\u2060)/gu, '');

  const cleanedLines: string[] = [];
  for (const raw of rawText.split('\n')) {
    const line = raw
      .replace(/\s+/gu, ' ')
      .replace(/^[ •·*|\t]+|[ •·*|\t]+$/gu, '')
      .trim();
    if (line === '' || !/\w/u.test(line)) continue;
    if (BLOCK_CONTACT_LINE.test(line) || looksPersonal(line)) continue;
    cleanedLines.push(line);
  }

  // Rejoin honorific+first name on one line with surname on the next line (`Dr. Christina` / `Lee`).
  const mergedHonorific: string[] = [];
  for (let i = 0; i < cleanedLines.length; i += 1) {
    const cur = cleanedLines[i] ?? '';
    const next = cleanedLines[i + 1] ?? '';
    if (
      i + 1 < cleanedLines.length &&
      BLOCK_HONORIFIC_FIRST.test(cur) &&
      BLOCK_LAST_PART.test(next) &&
      !BLOCK_ROLE_ONLY.test(next) &&
      !BLOCK_STOP_WORDS.has(next.toLowerCase())
    ) {
      mergedHonorific.push(`${cur} ${next}`);
      i += 1;
    } else {
      mergedHonorific.push(cur);
    }
  }

  // Rejoin single-word first name + single-word surname split across adjacent lines (ParentSquare directory cards).
  const isBareNameWord = (s: string): boolean =>
    BLOCK_SINGLE_WORD_NAME.test(s) &&
    !BLOCK_STOP_WORDS.has(s.toLowerCase()) &&
    !BLOCK_ROLE_ONLY.test(s);

  const out: string[] = [];
  for (let i = 0; i < mergedHonorific.length; i += 1) {
    const cur = mergedHonorific[i] ?? '';
    const next = mergedHonorific[i + 1] ?? '';
    if (i + 1 < mergedHonorific.length && isBareNameWord(cur) && isBareNameWord(next)) {
      out.push(`${cur} ${next}`);
      i += 1;
    } else {
      out.push(cur);
    }
  }
  return out;
}

type SplitBlockLine = {
  readonly name: string | null;
  readonly role: string | null;
  readonly term: WrittenTerm | null;
  readonly staff: boolean;
  readonly raw: string;
};

function parseBlockTerm(raw: string): WrittenTerm | null {
  const direct = termFromText(raw);
  if (direct !== null) return direct;
  const trailing = BLOCK_TRAILING_DATE.exec(raw.trim());
  if (trailing?.[1] !== undefined) {
    return termFromText(`Term expires ${trailing[1]}`);
  }
  return null;
}

function normalizeBlockPersonName(raw: string, helpers: DistrictCmsHelpers): string | null {
  let candidate = raw.replace(/^[ ,:–—-]+|[ ,:–—-]+$/gu, '').trim();
  if (candidate === '' || candidate.length >= 52) return null;
  if (candidate === candidate.toUpperCase() && /[A-Z]{2}/u.test(candidate)) {
    candidate = titleCaseAllCaps(candidate);
  }
  const matched = BLOCK_PERSON_NAME.exec(candidate);
  if (matched?.[1] === undefined) return null;
  const core = matched[1];
  if (!/[\p{Ll}]{2}/u.test(core)) return null;
  const tokens = core.split(/\s+/u);
  if (tokens.some((w) => BLOCK_STOP_WORDS.has(w.replace(/[.,'’]/gu, '').toLowerCase()))) {
    return null;
  }
  const parsed = helpers.memberName(candidate);
  return parsed === null ? null : candidate;
}

function splitSchoolBoardLine(raw: string, helpers: DistrictCmsHelpers): SplitBlockLine {
  if (BLOCK_ELECTED_PREFIX.test(raw)) {
    return { name: null, role: null, term: null, staff: false, raw };
  }
  let s = raw.replace(BLOCK_ELECTED_INLINE, ' ').replace(/\s+/gu, ' ').trim();
  let term: WrittenTerm | null = null;

  const termSplit = BLOCK_TERM_SPLIT.exec(s);
  if (termSplit?.[2] !== undefined) {
    const tail = termSplit[2].replace(/^[ |–—,-]+|[ |–—,-]+$/gu, '').trim();
    const parsedTail = parseBlockTerm(tail);
    if (parsedTail !== null && parsedTail.end !== null) {
      term = parsedTail;
      s = (termSplit[1] ?? '').trim();
    }
  }
  if (term === null) {
    const wholeTerm = parseBlockTerm(s);
    if (wholeTerm !== null && wholeTerm.end !== null) {
      term = wholeTerm;
      s = words(s.replace(TERM_CLAUSE_STRIP, '')).trim();
    }
  }

  // Strip standalone 5-digit ZIP codes placed between officer role and term (e.g. `President 14612`).
  s = s.replace(BLOCK_EMBEDDED_ZIP, ' ').replace(/\s+/gu, ' ').trim();
  if (s === '') {
    return { name: null, role: null, term, staff: false, raw };
  }

  const staff = SCHOOL_BOARD_STAFF.test(s);
  const roleOnly = BLOCK_ROLE_ONLY.exec(s);
  if (roleOnly?.[1] !== undefined) {
    return { name: null, role: words(roleOnly[1]), term, staff, raw };
  }

  let role: string | null = null;
  let nm = s;
  const pref = BLOCK_ROLE_PREFIX.exec(s) ?? BLOCK_ROLE_PREFIX_SPACE.exec(s);
  const suff = BLOCK_ROLE_SUFFIX.exec(s) ?? BLOCK_ROLE_SUFFIX_SPACE.exec(s);
  if (pref?.[1] !== undefined && pref[2] !== undefined) {
    role = words(pref[1]);
    nm = pref[2];
  } else if (suff?.[1] !== undefined && suff[2] !== undefined) {
    nm = suff[1];
    role = words(suff[2]);
  }

  const normalizedName = normalizeBlockPersonName(nm, helpers);
  return {
    name: normalizedName,
    role: normalizedName !== null ? role : null,
    term,
    staff,
    raw,
  };
}

function isSchoolTermExpired(termEnd: string, today: string): boolean {
  if (termEnd.length === 4) {
    const endYear = Number(termEnd);
    const curYear = Number(today.slice(0, 4));
    const curMonth = Number(today.slice(5, 7));
    // NY school board terms expire June 30; a bare year matching the current year is expired from July onward.
    return endYear < curYear || (endYear === curYear && curMonth >= 7);
  }
  return termEnd < today.slice(0, termEnd.length);
}

function personDedupeKey(name: string): string {
  const parts = name
    .replace(/^(?:Dr|Mr|Mrs|Ms|Miss|Mx|Rev|Hon|Rabbi|Pastor)\.?\s+/iu, '')
    .replace(
      /,?\s+(?:Jr|Sr|II|III|IV|V|VI|Esq|Ph\.?\s?D|Ed\.?\s?D|EdD|PhD|M\.?\s?D|J\.?\s?D)\.?$/iu,
      '',
    )
    .trim()
    .split(/\s+/u);
  const first = (parts[0] ?? '')
    .toLowerCase()
    .replace(/[^a-z]/gu, '')
    .slice(0, 3);
  const last = (parts[parts.length - 1] ?? '').toLowerCase().replace(/[^a-z]/gu, '');
  return `${first}${last}`;
}

function sanitizeGroundedQuote(candidates: readonly string[], keys: TextKeys): string | null {
  for (const raw of candidates) {
    const clean = words(raw);
    if (clean === '' || clean.length > 260) continue;
    if (looksPersonal(clean)) continue;
    if (isQuoteGrounded(clean, keys)) return clean;
  }
  return null;
}

/**
 * Derives a verified school board size strictly from the SAME official school board page:
 * - Returns `stated_and_matched` when the page states an unambiguous size matching `members.length`.
 * - Returns `complete_odd_board` when the page states no conflicting size, has an unambiguous
 *   presiding officer, zero expired terms, and `members.length` is a standard NY odd board size (5, 7, or 9).
 * - Returns `null` on conflicting statements, stated-size mismatch, or non-standard counts.
 */
export function verifySchoolBoardSizeFromPage(input: {
  readonly mainText: string;
  readonly memberCount: number;
  readonly presidentCount: number;
  readonly hasExpiredTerms: boolean;
  readonly headingQuote: string;
}): {
  readonly statedSize: number | null;
  readonly verifiedBoardSize: VerifiedPageBoardSize | null;
} {
  const hits = extractBoardSizeHits('school_district', input.mainText);
  const strongCounts = new Set(
    hits
      .filter(
        (h) =>
          h.pattern !== 'n-serve' &&
          h.pattern !== 'there-are' &&
          h.pattern !== 'n-elected-to' &&
          h.pattern !== 'n-make-up' &&
          h.pattern !== 'members-of-body',
      )
      .map((h) => h.count),
  );
  const counts = strongCounts.size > 0 ? strongCounts : new Set(hits.map((h) => h.count));
  const statedSize = counts.size === 1 ? ([...counts][0] ?? null) : null;
  const hasConflict = counts.size > 1;

  if (hasConflict || input.hasExpiredTerms) {
    return { statedSize: null, verifiedBoardSize: null };
  }

  if (statedSize !== null) {
    if (statedSize === input.memberCount) {
      const hit = hits.find((h) => h.count === statedSize);
      const quote =
        hit !== undefined && !looksPersonal(hit.quote) ? words(hit.quote) : input.headingQuote;
      return {
        statedSize,
        verifiedBoardSize: {
          size: statedSize,
          basis: 'stated_and_matched',
          statedOnPage: statedSize,
          quote,
        },
      };
    }
    return { statedSize, verifiedBoardSize: null };
  }

  if (
    (input.memberCount === 5 || input.memberCount === 7 || input.memberCount === 9) &&
    input.presidentCount === 1
  ) {
    return {
      statedSize: null,
      verifiedBoardSize: {
        size: input.memberCount,
        basis: 'complete_odd_board',
        statedOnPage: null,
        quote: input.headingQuote,
      },
    };
  }

  return { statedSize: null, verifiedBoardSize: null };
}

/**
 * Reads a school board roster block from a district CMS page (ParentSquare Smart Sites, Edlio,
 * SharpSchool, CampusSuite, eSchoolView, WordPress, custom HTML) with officer roles, term ends,
 * zero PII, strict staff/student exclusion, and same-page verified board-size derivation.
 */
export function readSchoolBoardBlock(
  $: CheerioAPI,
  pageUrl: string,
  keys: TextKeys,
  helpers: DistrictCmsHelpers,
  options?: { readonly today?: string },
): SchoolBoardBlockRead {
  const root = mainContentRoot($);
  const mainText = extractHtmlText($.html());
  if (!isSchoolBoardPageContext($, pageUrl, mainText, options?.today)) {
    return { status: 'not_school_board', members: [], statedSize: null, verifiedBoardSize: null };
  }

  const lines = extractSchoolBoardBlockLines($, root);
  if (lines.length < 3) {
    return { status: 'count', members: [], statedSize: null, verifiedBoardSize: null };
  }

  const parsed = lines.map((line) => splitSchoolBoardLine(line, helpers));
  const nameIndices = parsed
    .map((p, idx) => (p.name !== null ? idx : -1))
    .filter((idx) => idx !== -1);

  const roleOnlyIndices = parsed
    .map((p, idx) => (p.role !== null && p.name === null ? idx : -1))
    .filter((idx) => idx !== -1);

  const afterCount = roleOnlyIndices.filter(
    (k) => k > 0 && parsed[k - 1]?.name !== null && parsed[k - 1]?.role === null,
  ).length;
  const beforeCount = roleOnlyIndices.filter(
    (k) => k + 1 < parsed.length && parsed[k + 1]?.name !== null && parsed[k + 1]?.role === null,
  ).length;
  const firstRoleIdx = roleOnlyIndices[0];
  const roleBefore =
    beforeCount > afterCount ||
    (beforeCount === afterCount &&
      firstRoleIdx !== undefined &&
      firstRoleIdx > 0 &&
      parsed[firstRoleIdx - 1]?.name === null);

  type BlockEntry = {
    readonly k: number;
    readonly name: string;
    readonly rawNameLine: string;
    role: string | null;
    roleLine: string | null;
    term: WrittenTerm | null;
    termLine: string | null;
    readonly staff: boolean;
  };

  const entries: BlockEntry[] = [];
  for (let a = 0; a < nameIndices.length; a += 1) {
    const k = nameIndices[a] as number;
    const item = parsed[k] as SplitBlockLine;
    const nxt = a + 1 < nameIndices.length ? (nameIndices[a + 1] as number) : parsed.length;
    const prv = a > 0 ? (nameIndices[a - 1] as number) : -1;

    let role = item.role;
    let roleLine = item.role !== null ? item.raw : null;
    let term = item.term;
    let termLine = item.term !== null ? item.raw : null;
    let staff = item.staff;

    if (role === null) {
      if (
        roleBefore &&
        k - 1 > prv &&
        parsed[k - 1]?.role !== null &&
        parsed[k - 1]?.name === null
      ) {
        role = parsed[k - 1]?.role ?? null;
        roleLine = parsed[k - 1]?.raw ?? null;
      } else if (!roleBefore) {
        for (let j = k + 1; j < Math.min(nxt, k + 3); j += 1) {
          if (parsed[j]?.role !== null && parsed[j]?.name === null) {
            role = parsed[j]?.role ?? null;
            roleLine = parsed[j]?.raw ?? null;
            break;
          }
        }
      }
    }

    if (role === null) {
      const checkIndices = roleBefore
        ? k - 1 > prv
          ? [k - 1]
          : []
        : Array.from(
            { length: Math.max(0, Math.min(nxt, k + 2) - (k + 1)) },
            (_, idx) => k + 1 + idx,
          );
      for (const j of checkIndices) {
        const lineText = lines[j] ?? '';
        if (
          lineText.length < 64 &&
          SCHOOL_BOARD_STAFF.test(lineText) &&
          !/[:,(|–—]| - |\bthe\b/iu.test(lineText)
        ) {
          staff = true;
        }
      }
    }

    if (term === null) {
      for (let j = k + 1; j < Math.min(nxt, k + 4); j += 1) {
        if (parsed[j]?.term !== null && parsed[j]?.name === null) {
          term = parsed[j]?.term ?? null;
          termLine = parsed[j]?.raw ?? null;
          break;
        }
      }
    }

    entries.push({
      k,
      name: item.name as string,
      rawNameLine: item.raw,
      role,
      roleLine,
      term,
      termLine,
      staff,
    });
  }

  const isPresiding = (role: string | null): boolean =>
    role !== null && BLOCK_PRESIDING.test(role) && !BLOCK_VICE.test(role);

  const presEntries = entries.filter((e) => !e.staff && isPresiding(e.role));
  const keep = new Map<string, BlockEntry>();

  const hasAnchor =
    presEntries.length > 0 ||
    entries.filter((e) => !e.staff && (e.role !== null || e.term !== null)).length >= 3;

  if (hasAnchor) {
    let lastk: number | null = null;
    const start =
      presEntries[0]?.k ??
      entries.find((e) => !e.staff && (e.role !== null || e.term !== null))?.k ??
      0;
    let head = 0;
    for (let j = 0; j <= start; j += 1) {
      if (/\b(?:board|members|trustees|boe)\b/iu.test(lines[j] ?? '')) {
        head = j;
      }
    }

    for (const e of entries) {
      if (e.staff) {
        if (e.k > start) lastk = null;
        continue;
      }
      let ev =
        e.role !== null ||
        (e.term !== null && (e.k > start || (e.k >= head && presEntries.length === 1)));
      if (
        e.term !== null &&
        e.role === null &&
        !BLOCK_TERM_CONTEXT.test(lines.slice(e.k, e.k + 4).join(' '))
      ) {
        ev = false;
      }
      if (
        lastk !== null &&
        e.k - lastk > 40 &&
        e.role === null &&
        !/\b(?:term|expir)/iu.test(lines.slice(e.k, e.k + 3).join(' '))
      ) {
        ev = false;
      }
      const prevK = lastk;
      const chain =
        prevK !== null &&
        e.k > start &&
        Array.from({ length: e.k - prevK - 1 }, (_, idx) => prevK + 1 + idx).every((j) => {
          const item = parsed[j];
          return (
            item !== undefined &&
            item.name === null &&
            (item.role !== null || item.term !== null || (lines[j]?.length ?? 0) < 4)
          );
        });
      if (ev || chain) {
        const key = personDedupeKey(e.name);
        const existing = keep.get(key);
        if (existing === undefined) {
          keep.set(key, { ...e });
        } else {
          if (existing.role === null && e.role !== null) {
            existing.role = e.role;
            existing.roleLine = e.roleLine;
          }
          if (existing.term === null && e.term !== null) {
            existing.term = e.term;
            existing.termLine = e.termLine;
          }
        }
        lastk = e.k;
      }
    }
  }

  const keptEntries = [...keep.values()];
  const presidentNames = new Set(
    keptEntries.filter((e) => isPresiding(e.role)).map((e) => personDedupeKey(e.name)),
  );
  const termsCount = keptEntries.filter((e) => e.term !== null).length;

  const today = options?.today;
  let status: SchoolBoardBlockStatus = 'ok';
  if (keptEntries.length < 3 || keptEntries.length > 15) {
    status = 'count';
  } else if (presidentNames.size > 1) {
    status = 'two_presidents';
  } else if (presidentNames.size === 0 && termsCount < 3) {
    status = 'no_president';
  } else if (
    today !== undefined &&
    keptEntries.some(
      (e) =>
        e.term?.end !== null && e.term?.end !== undefined && isSchoolTermExpired(e.term.end, today),
    )
  ) {
    status = 'ended_term';
  }

  const headingQuote =
    words($('h1').first().text()) || words($('title').first().text()) || 'Board of Education';

  if (status !== 'ok') {
    const sizeInfo = verifySchoolBoardSizeFromPage({
      mainText,
      memberCount: keptEntries.length,
      presidentCount: presidentNames.size,
      hasExpiredTerms: status === 'ended_term',
      headingQuote,
    });
    return { status, members: [], statedSize: sizeInfo.statedSize, verifiedBoardSize: null };
  }

  const members: DistrictCmsFound[] = [];
  for (const entry of keptEntries) {
    const quoteCandidates: string[] = [];
    if (entry.roleLine !== null && entry.roleLine !== entry.rawNameLine) {
      quoteCandidates.push(`${entry.rawNameLine} ${entry.roleLine}`);
    }
    if (entry.termLine !== null && entry.termLine !== entry.rawNameLine) {
      quoteCandidates.push(`${entry.rawNameLine} ${entry.termLine}`);
    }
    quoteCandidates.push(entry.rawNameLine);
    quoteCandidates.push(entry.name);

    const quote = sanitizeGroundedQuote(quoteCandidates, keys);
    if (quote === null) continue;

    let termQuote: string | null = null;
    if (entry.term !== null && entry.termLine !== null) {
      termQuote = sanitizeGroundedQuote(
        [
          entry.termLine !== entry.rawNameLine
            ? `${entry.rawNameLine} ${entry.termLine}`
            : entry.termLine,
          entry.termLine,
        ],
        keys,
      );
    }

    members.push({
      family: 'district_cms',
      nameText: entry.name,
      titleText: entry.role ?? 'Board Member',
      seatText: null,
      term: termQuote === null ? null : entry.term,
      memberPage: null,
      quote,
      termQuote,
    });
  }

  if (members.length !== keptEntries.length || members.length < 3) {
    return { status: 'count', members: [], statedSize: null, verifiedBoardSize: null };
  }

  const sizeInfo = verifySchoolBoardSizeFromPage({
    mainText,
    memberCount: members.length,
    presidentCount: presidentNames.size,
    hasExpiredTerms: false,
    headingQuote,
  });

  return {
    status: 'ok',
    members,
    statedSize: sizeInfo.statedSize,
    verifiedBoardSize: sizeInfo.verifiedBoardSize,
  };
}

// --- Nuxt Published-Page School Board Roster Parser (Data-Only, Strictly Bounded) ----------------

const NUXT_MAX_PAYLOAD_BYTES = 2_000_000;
const NUXT_MAX_DEPTH = 24;
const NUXT_MAX_NODES = 1_500;
const NUXT_REF_WRAPPERS = new Set(['Reactive', 'Ref', 'ShallowReactive', 'ShallowRef', 'Set']);

export type NuxtBoardRosterMember = {
  readonly name: string;
  readonly roleTitle: string | null;
  readonly divisionLabel: string | null;
  readonly evidenceDate: string | null;
  readonly method: 'nuxt_payload_unrendered';
  readonly requiresRenderedCheck: true;
};

export type NuxtBoardRosterResult = {
  readonly ok: boolean;
  readonly heldReason:
    | null
    | 'payload_too_large'
    | 'missing_nuxt_payload'
    | 'invalid_json'
    | 'missing_page_node'
    | 'unpublished_or_protected'
    | 'route_mismatch'
    | 'stale_school_year';
  readonly pageSlug: string | null;
  readonly evidenceDate: string | null;
  readonly members: readonly NuxtBoardRosterMember[];
  readonly unfilledLabels: readonly string[];
  readonly excludedLines: readonly string[];
};

function unwrapNuxtValue(
  table: readonly unknown[],
  raw: unknown,
  depth: number,
  visiting: Set<number>,
): unknown {
  if (depth > NUXT_MAX_DEPTH) return null;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < table.length) {
    if (visiting.has(raw)) return null;
    visiting.add(raw);
    const resolved = unwrapNuxtValue(table, table[raw], depth + 1, visiting);
    visiting.delete(raw);
    return resolved;
  }
  if (Array.isArray(raw)) {
    if (
      raw.length === 2 &&
      typeof raw[0] === 'string' &&
      NUXT_REF_WRAPPERS.has(raw[0]) &&
      typeof raw[1] === 'number'
    ) {
      return unwrapNuxtValue(table, raw[1], depth + 1, visiting);
    }
    return raw.map((item) => unwrapNuxtValue(table, item, depth + 1, visiting));
  }
  if (raw !== null && typeof raw === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = unwrapNuxtValue(table, v, depth + 1, visiting);
    }
    return out;
  }
  return raw;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function htmlFragmentToLines(html: string): string[] {
  const $frag = load(`<div>${html}</div>`);
  $frag('script, style, noscript, svg, a[href^="mailto:"], a[href^="tel:"]').remove();
  // Replace links with their displayed text only — never retain href destinations.
  $frag('a').each((_, el) => {
    $frag(el).replaceWith($frag(el).text());
  });
  const text = extractHtmlText(`<main><div>${$frag('div').first().html() ?? ''}</div></main>`);
  return text
    .split('\n')
    .map(words)
    .filter((line) => line !== '');
}

const KY_DIVISION_LABEL_RE = /\b((?:District|Division|Seat)\s*(?:#|No\.?\s*)?\d{1,2})\b/iu;
const KY_ROLE_ONLY_LINE_RE =
  /^(?:(?:board\s+)?(?:chair(?:man|woman|person)?|vice[\s-]chair(?:man|woman|person)?|president|vice[\s-]president|member|board\s+member|trustee|director)(?:\s*,\s*(?:district|division)\s*\d{1,2})?|(?:district|division)\s*\d{1,2})$/iu;
const KY_SCHOOL_YEAR_RE = /\b(20\d{2})\s*[-–—/]\s*(?:20)?(\d{2})\b/u;

function collectNuxtStructureLines(
  nodes: unknown,
  out: string[],
  counter: { count: number },
): void {
  if (!Array.isArray(nodes)) return;
  for (const rawNode of nodes) {
    if (counter.count >= NUXT_MAX_NODES) return;
    counter.count += 1;
    const node = asRecord(rawNode);
    if (node === null) continue;
    if (node['hidden'] === true || node['visible'] === false || node['isHidden'] === true) continue;
    const type = typeof node['type'] === 'string' ? node['type'] : '';
    const content = asRecord(node['content']);

    if (content !== null) {
      // Card heading (`CONTENT_NODE_CARD.content.heading.content.html`) and card body.
      const heading = asRecord(content['heading']);
      const headingContent = asRecord(heading?.['content']);
      if (typeof headingContent?.['html'] === 'string') {
        out.push(...htmlFragmentToLines(headingContent['html']));
      } else if (typeof heading?.['text'] === 'string') {
        out.push(words(heading['text']));
      }

      const body = asRecord(content['body']);
      const bodyContent = asRecord(body?.['content']);
      if (typeof bodyContent?.['html'] === 'string') {
        out.push(...htmlFragmentToLines(bodyContent['html']));
      } else if (typeof body?.['text'] === 'string') {
        out.push(words(body['text']));
      }

      if (typeof content['html'] === 'string') {
        out.push(...htmlFragmentToLines(content['html']));
      } else if (typeof content['text'] === 'string') {
        out.push(words(content['text']));
      }
      if (typeof content['caption'] === 'string') {
        out.push(words(content['caption']));
      }
      if (typeof content['label'] === 'string' && type !== 'CONTENT_NODE_NAV') {
        out.push(words(content['label']));
      }
      if (Array.isArray(content['items'])) {
        collectNuxtStructureLines(content['items'], out, counter);
      }
    }

    if (Array.isArray(node['children'])) {
      collectNuxtStructureLines(node['children'], out, counter);
    }
    if (Array.isArray(node['nodes'])) {
      collectNuxtStructureLines(node['nodes'], out, counter);
    }
  }
}

/**
 * Parses inert Nuxt JSON payloads (`<script type="application/json" id="__NUXT_DATA__">`) purely
 * as data with strict size/depth bounds, following only `pinia.main.page.content.structure.nodes`
 * in display order. Verifies published status, absence of password protection, and optional route
 * match; strips contact PII and staff; preserves division labels and flags stale school-year
 * rosters for rendered verification.
 */
export function parseNuxtSchoolBoardRoster(input: {
  readonly htmlOrJson: string;
  readonly expectedSlug?: string;
  readonly asOf: string;
  readonly evidenceDate?: string | null;
}): NuxtBoardRosterResult {
  const empty = (
    heldReason: NuxtBoardRosterResult['heldReason'],
    pageSlug: string | null = null,
  ): NuxtBoardRosterResult => ({
    ok: false,
    heldReason,
    pageSlug,
    evidenceDate: input.evidenceDate ?? null,
    members: [],
    unfilledLabels: [],
    excludedLines: [],
  });

  if (Buffer.byteLength(input.htmlOrJson, 'utf8') > NUXT_MAX_PAYLOAD_BYTES) {
    return empty('payload_too_large');
  }

  let jsonText = input.htmlOrJson.trim();
  if (jsonText.startsWith('<')) {
    const $doc = load(jsonText);
    const script = $doc('script#__NUXT_DATA__[type="application/json"]').first();
    if (script.length === 0) return empty('missing_nuxt_payload');
    jsonText = script.text().trim();
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(jsonText);
  } catch {
    return empty('invalid_json');
  }

  const rootObj = Array.isArray(parsedRaw)
    ? asRecord(unwrapNuxtValue(parsedRaw, 0, 0, new Set<number>()))
    : asRecord(parsedRaw);
  const pinia = asRecord(rootObj?.['pinia']);
  const main = asRecord(pinia?.['main']);
  const page = asRecord(main?.['page']);
  if (page === null) return empty('missing_page_node');

  const pageSlug =
    typeof page['slug'] === 'string'
      ? page['slug'].trim()
      : typeof page['route'] === 'string'
        ? page['route'].trim()
        : null;

  const isPublished =
    page['published'] === true ||
    (typeof page['status'] === 'string' && page['status'].toLowerCase() === 'published');
  const isProtected =
    page['passwordProtected'] === true ||
    page['isPasswordProtected'] === true ||
    page['requiresAuth'] === true;
  if (!isPublished || isProtected) {
    return empty('unpublished_or_protected', pageSlug);
  }

  if (
    input.expectedSlug !== undefined &&
    pageSlug !== null &&
    pageSlug.replace(/^\/+|\/+$/gu, '').toLowerCase() !==
      input.expectedSlug.replace(/^\/+|\/+$/gu, '').toLowerCase()
  ) {
    return empty('route_mismatch', pageSlug);
  }

  const pageContent = asRecord(page['content']);
  const structure = asRecord(pageContent?.['structure']);
  const nodes = structure?.['nodes'];
  if (!Array.isArray(nodes)) return empty('missing_page_node', pageSlug);

  const lines: string[] = [];
  collectNuxtStructureLines(nodes, lines, { count: 0 });

  // Detect stale school-year reference (e.g. "2025-26" when asOf is on/after July 1, 2026).
  let staleSchoolYear = false;
  const asOfYear = Number(input.asOf.slice(0, 4));
  const asOfMonth = Number(input.asOf.slice(5, 7));
  const currentSchoolEndYear = asOfMonth >= 7 ? asOfYear + 1 : asOfYear;
  for (const line of lines) {
    const sy = KY_SCHOOL_YEAR_RE.exec(line);
    if (sy?.[2] !== undefined) {
      const endTwo = Number(sy[2]);
      const endYear = 2000 + endTwo;
      if (endYear < currentSchoolEndYear) {
        staleSchoolYear = true;
      }
    }
  }

  const members: NuxtBoardRosterMember[] = [];
  const unfilledLabels: string[] = [];
  const excludedLines: string[] = [];
  const seenIndex = new Map<string, number>();
  let pendingDivision: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '' || looksPersonal(line) || CONTACT_ONLY_LINE.test(line)) continue;
    if (isGoverningHeading(line)) continue;
    if (REJECTED_ROLE_OR_STATUS.test(line)) {
      excludedLines.push(line);
      continue;
    }

    // Blank division label row (e.g. "District 2:" or "District 2 -" with no name on same or next line)
    const bareDiv = /^((?:District|Division)\s*\d{1,2})\s*[-–—:]?\s*$/iu.exec(line);
    if (bareDiv?.[1] !== undefined) {
      const divLabel = words(bareDiv[1]);
      const nextLine = words(lines[i + 1] ?? '');
      if (
        nextLine === '' ||
        KY_DIVISION_LABEL_RE.test(nextLine) ||
        REJECTED_ROLE_OR_STATUS.test(nextLine)
      ) {
        unfilledLabels.push(divLabel);
        pendingDivision = null;
      } else {
        pendingDivision = divLabel;
      }
      continue;
    }

    if (KY_ROLE_ONLY_LINE_RE.test(line)) {
      // Attach trailing role line to the immediately preceding extracted member if present.
      const lastMember = members.at(-1);
      if (lastMember !== undefined && lastMember.roleTitle === null) {
        const divInRole = KY_DIVISION_LABEL_RE.exec(line)?.[1] ?? null;
        members[members.length - 1] = {
          ...lastMember,
          roleTitle: line,
          divisionLabel: lastMember.divisionLabel ?? divInRole,
        };
      }
      continue;
    }

    const divMatch = KY_DIVISION_LABEL_RE.exec(line);
    const divisionLabel = divMatch?.[1] !== undefined ? words(divMatch[1]) : pendingDivision;
    pendingDivision = null;

    let candidateName = line;
    let roleTitle: string | null = null;
    if (divMatch !== null) {
      candidateName = words(
        line.replace(KY_DIVISION_LABEL_RE, ' ').replace(/^[-–—:,|•·\s]+|[-–—:,|•·\s]+$/gu, ''),
      );
    }

    const sep = /^(.+?)\s*(?:,|[-–—:|])\s*(.+)$/u.exec(candidateName);
    if (sep !== null) {
      const left = words(sep[1] ?? '');
      const right = words(sep[2] ?? '');
      if (BOARD_MEMBER_TITLE.test(right) && !BOARD_MEMBER_TITLE.test(left)) {
        candidateName = left;
        roleTitle = right;
      } else if (BOARD_MEMBER_TITLE.test(left) && !BOARD_MEMBER_TITLE.test(right)) {
        candidateName = right;
        roleTitle = left;
      }
    }

    if (
      REJECTED_ROLE_OR_STATUS.test(candidateName) ||
      (roleTitle !== null && REJECTED_ROLE_OR_STATUS.test(roleTitle))
    ) {
      excludedLines.push(line);
      continue;
    }

    const parsed = holderName(candidateName);
    if (parsed === null || parsed.first === null || parsed.last === null) continue;
    const key = parsed.full.toLowerCase();
    const existingIdx = seenIndex.get(key);
    if (existingIdx !== undefined) {
      // Collapse duplicate captions (Murray / Newport) while preserving any chair/officer title
      // or division label supplied by the second caption.
      const prev = members[existingIdx];
      if (prev !== undefined) {
        members[existingIdx] = {
          ...prev,
          roleTitle: prev.roleTitle ?? roleTitle,
          divisionLabel: prev.divisionLabel ?? divisionLabel,
        };
      }
      continue;
    }
    seenIndex.set(key, members.length);

    // Peek at next line for paired role title (Bellevue / Williamstown layout).
    let resolvedDivision = divisionLabel;
    const peekNext = words(lines[i + 1] ?? '');
    if (roleTitle === null && peekNext !== '' && KY_ROLE_ONLY_LINE_RE.test(peekNext)) {
      roleTitle = peekNext;
      const peekDiv = KY_DIVISION_LABEL_RE.exec(peekNext)?.[1];
      if (resolvedDivision === null && peekDiv !== undefined) {
        resolvedDivision = words(peekDiv);
      }
      i += 1;
    }

    members.push({
      name: parsed.full,
      roleTitle,
      divisionLabel: resolvedDivision,
      evidenceDate: input.evidenceDate ?? null,
      method: 'nuxt_payload_unrendered',
      requiresRenderedCheck: true,
    });
  }

  return {
    ok: !staleSchoolYear && members.length > 0,
    heldReason: staleSchoolYear ? 'stale_school_year' : null,
    pageSlug,
    evidenceDate: input.evidenceDate ?? null,
    members,
    unfilledLabels,
    excludedLines,
  };
}

// --- Kentucky Public eMeeting Member Votes, Roll Call & Passed Appointments Parser ---------------

export type KyVoteStatus = 'yea' | 'nay' | 'abstain' | 'absent';

export type KyMemberVoteRecord = {
  readonly memberName: string;
  readonly voteStatus: KyVoteStatus;
  /** True only for affirmative (`yea`) or negative (`nay`) votes; `abstain` and `absent` are false. */
  readonly isAffirmativeOrNegative: boolean;
  readonly agendaItem: string | null;
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly method: 'member_votes';
};

export type KyRollCallMember = {
  readonly memberName: string;
  readonly divisionLabel: string | null;
  readonly attendance: 'present' | 'absent';
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly method: 'roll_call';
};

export type KyPassedActionRecord = {
  readonly actionType: 'appointment' | 'resignation_vacancy';
  readonly passed: true;
  readonly personName: string | null;
  /** Explicit county electoral division (`District N` / `Division N`), never fabricated from local seat labels. */
  readonly divisionLabel: string | null;
  /** Local board seat number on independent districts (kept distinct from electoral divisions). */
  readonly localSeatLabel: string | null;
  readonly explicitTermEnd: string | null;
  readonly agendaItem: string | null;
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly method: 'passed_motion';
};

export type KyMotionLeadRecord = {
  readonly actorName: string;
  readonly role: 'mover' | 'seconder';
  readonly passed: boolean;
  /** Neither a motion nor a second proves a Yes vote or board membership on its own. */
  readonly impliesYesVote: false;
  readonly agendaItem: string | null;
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly method: 'motion_lead';
};

export type KyProvisionalOathRecord = {
  readonly incomingName: string;
  readonly divisionLabel: string | null;
  readonly provisional: true;
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly method: 'scheduled_oath_agenda';
};

export type KyEmeetingParseResult = {
  readonly meetingId: string;
  readonly evidenceDate: string;
  readonly excluded: boolean;
  readonly excludeReason: string | null;
  readonly memberVotes: readonly KyMemberVoteRecord[];
  readonly rollCall: readonly KyRollCallMember[];
  readonly passedActions: readonly KyPassedActionRecord[];
  readonly motionLeads: readonly KyMotionLeadRecord[];
  readonly provisionalOaths: readonly KyProvisionalOathRecord[];
};

const KY_EXCLUDED_MEETING_RE =
  /\b(?:finance\s+corporation|school\s+district\s+finance|committee\s+meeting|subcommittee|public\s+hearing|tax\s+hearing|training|retreat|work\s+session|working\s+session|template)\b/iu;

const KY_VOTE_STATUS_MAP: Readonly<Record<string, KyVoteStatus>> = Object.freeze({
  yea: 'yea',
  yes: 'yea',
  nay: 'nay',
  no: 'nay',
  abstain: 'abstain',
  abstained: 'abstain',
  absent: 'absent',
});

const KY_MONTH_NUM: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

function parseKyWrittenDate(raw: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined) return iso[1];
  const mdy =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const mm = KY_MONTH_NUM[mdy[1].toLowerCase()];
    if (mm !== undefined) {
      return `${mdy[3]}-${mm}-${mdy[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Parses public Kentucky school board eMeeting pages into strictly separated evidence classes:
 * - Rejects non-board meetings (finance corporations, committees, hearings, work sessions);
 * - Reads `Member Votes` ONLY from explicit `Member Votes` headings + adjacent vote lists;
 * - Keeps motion makers and seconders strictly in `motionLeads` (never turning a mover, seconder,
 *   staffer, or visitor into a voting board member);
 * - Extracts passed appointment and resignation/vacancy actions while ignoring empty proposed
 *   motions and unpassed discussions, preserving local seat labels separately from county
 *   electoral divisions and retaining explicit term-end dates;
 * - Keeps scheduled oath-of-office agenda entries strictly provisional.
 */
export function parseKyEmeetingBoardRecords(input: {
  readonly htmlOrText: string;
  readonly meetingId: string;
  readonly meetingTitle?: string;
  readonly evidenceDate: string;
}): KyEmeetingParseResult {
  const emptyExcluded = (reason: string): KyEmeetingParseResult => ({
    meetingId: input.meetingId,
    evidenceDate: input.evidenceDate,
    excluded: true,
    excludeReason: reason,
    memberVotes: [],
    rollCall: [],
    passedActions: [],
    motionLeads: [],
    provisionalOaths: [],
  });

  if (input.meetingTitle !== undefined && KY_EXCLUDED_MEETING_RE.test(input.meetingTitle)) {
    return emptyExcluded('non_board_meeting_type');
  }

  const lines = input.htmlOrText.trim().startsWith('<')
    ? htmlFragmentToLines(input.htmlOrText)
    : input.htmlOrText
        .replace(/\r\n?/gu, '\n')
        .split('\n')
        .map(words)
        .filter((l) => l !== '');

  // Check first 5 lines for a non-board meeting heading (e.g. Finance Corporation).
  for (const headingLine of lines.slice(0, 5)) {
    if (KY_EXCLUDED_MEETING_RE.test(headingLine)) {
      return emptyExcluded('non_board_meeting_type');
    }
  }

  const memberVotes: KyMemberVoteRecord[] = [];
  const rollCall: KyRollCallMember[] = [];
  const passedActions: KyPassedActionRecord[] = [];
  const motionLeads: KyMotionLeadRecord[] = [];
  const provisionalOaths: KyProvisionalOathRecord[] = [];

  let currentItem: string | null = null;
  let mode: 'none' | 'member_votes' | 'roll_call' | 'oath' = 'none';

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const rawLine = lines[lineIdx] ?? '';
    const line = words(rawLine);
    if (line === '' || looksPersonal(line)) continue;

    // Stop roll-call / vote sections before staff, visitors, or next agenda item.
    if (
      /^(?:visitors?|guests?|audience|public\s+in\s+attendance|staff\s+present|district\s+staff|administration\s+present|also\s+present|superintendent)\b/iu.test(
        line,
      )
    ) {
      mode = 'none';
      continue;
    }

    if (/^member\s+votes\s*:?$/iu.test(line)) {
      mode = 'member_votes';
      continue;
    }
    if (/^(?:roll\s+call|attendance\s+taken|board\s+members?\s+present)\s*:?$/iu.test(line)) {
      mode = 'roll_call';
      continue;
    }
    if (/\b(?:oath\s+of\s+office|swearing[\s-]in)\b/iu.test(line)) {
      currentItem = line;
      mode = 'oath';
      continue;
    }

    // Agenda item heading (e.g. "III. Personnel", "Item c. Board Appointment", "4. Consent Items")
    if (/^(?:[IVX]+\.|[A-Z]\.|Item\s+[A-Za-z0-9]+[:.]|\d{1,2}\.)\s+\S/u.test(line)) {
      currentItem = line;
      mode = 'none';
    }

    // 1. Explicit Member Votes list (two columns on one line OR split across adjacent block elements)
    if (mode === 'member_votes') {
      const voteMatch =
        /^(.+?)(?:\t+|\s*[:|–—-]\s*|\s+)(Yea|Yes|Nay|No|Abstain(?:ed)?|Absent)$/iu.exec(line);
      if (voteMatch?.[1] !== undefined && voteMatch[2] !== undefined) {
        const status = KY_VOTE_STATUS_MAP[voteMatch[2].toLowerCase()];
        const parsed = holderName(words(voteMatch[1]));
        if (
          status !== undefined &&
          parsed !== null &&
          parsed.first !== null &&
          parsed.last !== null &&
          !REJECTED_ROLE_OR_STATUS.test(voteMatch[1])
        ) {
          memberVotes.push({
            memberName: parsed.full,
            voteStatus: status,
            isAffirmativeOrNegative: status === 'yea' || status === 'nay',
            agendaItem: currentItem,
            meetingId: input.meetingId,
            evidenceDate: input.evidenceDate,
            method: 'member_votes',
          });
          continue;
        }
      } else {
        const nextVoteLine = words(lines[lineIdx + 1] ?? '');
        const nextStatus = KY_VOTE_STATUS_MAP[nextVoteLine.toLowerCase()];
        const parsedSplit =
          nextStatus !== undefined && !REJECTED_ROLE_OR_STATUS.test(line) ? holderName(line) : null;
        if (
          nextStatus !== undefined &&
          parsedSplit !== null &&
          parsedSplit.first !== null &&
          parsedSplit.last !== null
        ) {
          memberVotes.push({
            memberName: parsedSplit.full,
            voteStatus: nextStatus,
            isAffirmativeOrNegative: nextStatus === 'yea' || nextStatus === 'nay',
            agendaItem: currentItem,
            meetingId: input.meetingId,
            evidenceDate: input.evidenceDate,
            method: 'member_votes',
          });
          lineIdx += 1;
          continue;
        }
        // Non-vote line ends the Member Votes block.
        mode = 'none';
      }
    }

    // 2. Roll call lines (with optional explicit county division label)
    if (mode === 'roll_call') {
      if (REJECTED_ROLE_OR_STATUS.test(line)) continue;
      const attMatch =
        /^(?:(?<div1>(?:District|Division)\s*\d{1,2})\s*[-–—:,]\s*)?(?<name>[A-Za-z][A-Za-z .,'-]+?)(?:\s*[-–—:,]\s*(?<div2>(?:District|Division)\s*\d{1,2}))?(?:\s*[-–—:,()]\s*(?<att>Present|Absent)\)?)$/iu.exec(
          line,
        );
      if (attMatch?.groups?.['name'] !== undefined && attMatch.groups['att'] !== undefined) {
        const parsed = holderName(words(attMatch.groups['name']));
        if (parsed !== null && parsed.first !== null && parsed.last !== null) {
          rollCall.push({
            memberName: parsed.full,
            divisionLabel: words(attMatch.groups['div1'] ?? attMatch.groups['div2'] ?? '') || null,
            attendance: attMatch.groups['att'].toLowerCase() === 'absent' ? 'absent' : 'present',
            meetingId: input.meetingId,
            evidenceDate: input.evidenceDate,
            method: 'roll_call',
          });
          continue;
        }
      }
    }

    // 3. Scheduled / future oath-of-office agenda entries (strictly provisional)
    if (mode === 'oath') {
      const oathMatch =
        /^(?:(?<div1>(?:District|Division)\s*\d{1,2})\s*[-–—:]\s*)?(?<name>[A-Za-z][A-Za-z .,'-]+?)(?:\s*[-–—:,]\s*(?<div2>(?:District|Division)\s*\d{1,2}))?$/iu.exec(
          line,
        );
      if (
        oathMatch?.groups?.['name'] !== undefined &&
        !REJECTED_ROLE_OR_STATUS.test(line) &&
        (oathMatch.groups['div1'] !== undefined || oathMatch.groups['div2'] !== undefined)
      ) {
        const parsed = holderName(words(oathMatch.groups['name']));
        if (parsed !== null && parsed.first !== null && parsed.last !== null) {
          provisionalOaths.push({
            incomingName: parsed.full,
            divisionLabel:
              words(oathMatch.groups['div1'] ?? oathMatch.groups['div2'] ?? '') || null,
            provisional: true,
            meetingId: input.meetingId,
            evidenceDate: input.evidenceDate,
            method: 'scheduled_oath_agenda',
          });
          continue;
        }
      }
    }

    // 4. Passed motions: extract mover/seconder into `motionLeads` (NEVER into `memberVotes`)
    //    AND extract explicit passed appointment or resignation/vacancy actions.
    const motionMatch =
      /\b(?<passed>Motion\s+Passed|Passed)\s*:\s*(?<bodyText>.+?)\s+passed\s+with\s+a\s+motion\s+by\s+(?<mover>[A-Za-z][A-Za-z .,'-]+?)\s+and\s+a\s+second\s+by\s+(?<seconder>[A-Za-z][A-Za-z .,'-]+?)\.?\s*$/iu.exec(
        line,
      );
    const simpleMotionMatch =
      motionMatch === null
        ? /\bmotion\s+by\s+(?<mover>[A-Za-z][A-Za-z .,'-]+?)\s+and\s+(?:a\s+)?second\s+by\s+(?<seconder>[A-Za-z][A-Za-z .,'-]+?)\.?\s*$/iu.exec(
            line,
          )
        : null;
    const m = motionMatch ?? simpleMotionMatch;
    if (m?.groups?.['mover'] !== undefined && m.groups['seconder'] !== undefined) {
      const passed = motionMatch !== null || /\bpassed\b/iu.test(line);
      const mover = holderName(words(m.groups['mover']));
      const seconder = holderName(words(m.groups['seconder']));
      if (mover !== null && mover.first !== null && mover.last !== null) {
        motionLeads.push({
          actorName: mover.full,
          role: 'mover',
          passed,
          impliesYesVote: false,
          agendaItem: currentItem,
          meetingId: input.meetingId,
          evidenceDate: input.evidenceDate,
          method: 'motion_lead',
        });
      }
      if (seconder !== null && seconder.first !== null && seconder.last !== null) {
        motionLeads.push({
          actorName: seconder.full,
          role: 'seconder',
          passed,
          impliesYesVote: false,
          agendaItem: currentItem,
          meetingId: input.meetingId,
          evidenceDate: input.evidenceDate,
          method: 'motion_lead',
        });
      }

      const bodyText = m.groups['bodyText'] ?? line;
      if (passed) {
        // Ignore empty proposed motions (e.g. "appoint _____ to seat 5").
        if (!/_{3,}|\bTBD\b|\[\s*name\s*\]/iu.test(bodyText)) {
          const appointMatch =
            /\b(?:appoint(?:ing|ed)?|appointment\s+of)\s+(?<person>[A-Za-z][A-Za-z .,'-]+?)(?=\s+(?:to|for|as|effective|through|until|ending)\b|$)/iu.exec(
              bodyText,
            );
          if (appointMatch?.groups?.['person'] !== undefined) {
            const parsedPerson = holderName(words(appointMatch.groups['person']));
            if (
              parsedPerson !== null &&
              parsedPerson.first !== null &&
              parsedPerson.last !== null
            ) {
              const divMatch = /\b((?:District|Division)\s*\d{1,2})\b/iu.exec(bodyText);
              const seatMatch = /\b((?:local\s+board\s+)?seat\s*\d{1,2})\b/iu.exec(bodyText);
              passedActions.push({
                actionType: 'appointment',
                passed: true,
                personName: parsedPerson.full,
                divisionLabel: divMatch?.[1] !== undefined ? words(divMatch[1]) : null,
                localSeatLabel: seatMatch?.[1] !== undefined ? words(seatMatch[1]) : null,
                explicitTermEnd: parseKyWrittenDate(bodyText),
                agendaItem: currentItem,
                meetingId: input.meetingId,
                evidenceDate: input.evidenceDate,
                method: 'passed_motion',
              });
            }
          } else if (/\bresignation\b/iu.test(bodyText) && /\bvacanc(?:y|ies)\b/iu.test(bodyText)) {
            const resignMatch =
              /\bresignation\s+of\s+(?<person>[A-Za-z][A-Za-z .,'-]+?)(?=\s+(?:and|from|in|effective|,|$))/iu.exec(
                bodyText,
              );
            const parsedOut =
              resignMatch?.groups?.['person'] !== undefined
                ? holderName(words(resignMatch.groups['person']))
                : null;
            const divMatch = /\b((?:District|Division)\s*\d{1,2})\b/iu.exec(bodyText);
            passedActions.push({
              actionType: 'resignation_vacancy',
              passed: true,
              personName: parsedOut?.full ?? null,
              divisionLabel: divMatch?.[1] !== undefined ? words(divMatch[1]) : null,
              localSeatLabel: null,
              explicitTermEnd: parseKyWrittenDate(bodyText),
              agendaItem: currentItem,
              meetingId: input.meetingId,
              evidenceDate: input.evidenceDate,
              method: 'passed_motion',
            });
          }
        }
      }
    }
  }

  return {
    meetingId: input.meetingId,
    evidenceDate: input.evidenceDate,
    excluded: false,
    excludeReason: null,
    memberVotes,
    rollCall,
    passedActions,
    motionLeads,
    provisionalOaths,
  };
}

// --- Nuxt-vs-Rendered Comparison & Kentucky Appointment/Vote Reconciliation (CR-35) --------------

export type NuxtRenderedComparison = {
  readonly matched: boolean;
  readonly nuxtDigest: string;
  readonly renderedDigest: string;
  readonly missingInRendered: readonly string[];
  readonly extraInRendered: readonly string[];
  readonly roleDeltas: readonly string[];
  readonly requiresBrowserReview: boolean;
};

/** Computes a normalized role-only SHA-256 digest over `(name, roleTitle, divisionLabel)`. */
export function computeNuxtRosterDigest(
  members: readonly Pick<NuxtBoardRosterMember, 'name' | 'roleTitle' | 'divisionLabel'>[],
): string {
  const canonical = members
    .map((m) =>
      [
        m.name.toLowerCase().trim(),
        (m.roleTitle ?? '').toLowerCase().trim(),
        (m.divisionLabel ?? '').toLowerCase().trim(),
      ].join('|'),
    )
    .sort()
    .join('\n');
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Compares published Nuxt payload roster rows against visibly rendered browser rows before first
 * publication. Returns exact match status, normalized role-only digests, and any deltas routed to
 * full browser review.
 */
export function compareNuxtWithRenderedRoster(
  nuxtMembers: readonly Pick<NuxtBoardRosterMember, 'name' | 'roleTitle' | 'divisionLabel'>[],
  renderedMembers: readonly Pick<NuxtBoardRosterMember, 'name' | 'roleTitle' | 'divisionLabel'>[],
): NuxtRenderedComparison {
  const normKey = (name: string): string => {
    const h = holderName(name);
    return (h?.first && h.last ? nameKey(h.first, h.last) : null) ?? name.toLowerCase().trim();
  };
  const nuxtMap = new Map(nuxtMembers.map((m) => [normKey(m.name), m]));
  const renderedMap = new Map(renderedMembers.map((m) => [normKey(m.name), m]));

  const missingInRendered: string[] = [];
  const extraInRendered: string[] = [];
  const roleDeltas: string[] = [];

  for (const [k, m] of nuxtMap) {
    const r = renderedMap.get(k);
    if (r === undefined) {
      missingInRendered.push(m.name);
    } else if (
      (m.roleTitle ?? '').toLowerCase() !== (r.roleTitle ?? '').toLowerCase() ||
      (m.divisionLabel ?? '').toLowerCase() !== (r.divisionLabel ?? '').toLowerCase()
    ) {
      roleDeltas.push(m.name);
    }
  }
  for (const [k, r] of renderedMap) {
    if (!nuxtMap.has(k)) {
      extraInRendered.push(r.name);
    }
  }

  const nuxtDigest = computeNuxtRosterDigest(nuxtMembers);
  const renderedDigest = computeNuxtRosterDigest(renderedMembers);
  const matched =
    missingInRendered.length === 0 && extraInRendered.length === 0 && roleDeltas.length === 0;

  return {
    matched,
    nuxtDigest,
    renderedDigest,
    missingInRendered,
    extraInRendered,
    roleDeltas,
    requiresBrowserReview: !matched,
  };
}

export type ReconciledKyBoardMember = {
  readonly canonicalName: string;
  readonly observedSpellings: readonly string[];
  readonly methods: readonly (
    'district_roster' | 'member_votes' | 'passed_appointment' | 'motion_lead'
  )[];
  readonly divisionLabel: string | null;
  readonly localSeatLabel: string | null;
  readonly explicitTermEnd: string | null;
  readonly latestEvidenceDate: string;
  readonly affirmativeOrNegativeVoteCount: number;
  readonly status: 'active' | 'expired_stop' | 'motion_lead_only';
};

export type ReconciledKyBoardResult = {
  readonly members: readonly ReconciledKyBoardMember[];
  readonly motionOnlyLeads: readonly ReconciledKyBoardMember[];
  /** True when distinct motion actors exceed board seat capacity (e.g. Lincoln County 6 on 5). */
  readonly overCapacityIntervalReview: boolean;
  readonly distinctMotionActorCount: number;
};

/**
 * Reconciles Kentucky school-board evidence across passed appointments, explicit Member Votes,
 * district roster observations, and motion leads:
 * - Deduplicates an appointee appearing in both a passed appointment and subsequent Member Votes
 *   (e.g. Berea local board seat 5 through 2026-12-31 + 20 Yea votes -> ONE identity) and stops
 *   the appointment on/after 2027-01-01 when no post-expiry evidence exists, without ever
 *   converting a local seat label into a county electoral division;
 * - Joins middle-initial spelling variants (e.g. Russellville `Alex M. Rivera` + `Alex Rivera`)
 *   while preserving both spellings separately;
 * - Keeps motion-only actors strictly out of `members` and flags over-capacity actor counts
 *   (e.g. Lincoln County 6 motion actors on a 5-seat board) for interval splitting rather than
 *   materializing an extra seat.
 */
export function reconcileKyBoardEvidence(input: {
  readonly asOf: string;
  readonly boardSeats: number;
  readonly districtRoster?: readonly {
    readonly name: string;
    readonly divisionLabel?: string | null;
    readonly evidenceDate: string;
  }[];
  readonly passedAppointments?: readonly KyPassedActionRecord[];
  readonly memberVotes?: readonly KyMemberVoteRecord[];
  readonly motionLeads?: readonly KyMotionLeadRecord[];
}): ReconciledKyBoardResult {
  type Bucket = {
    canonicalName: string;
    spellings: Set<string>;
    methods: Set<'district_roster' | 'member_votes' | 'passed_appointment' | 'motion_lead'>;
    divisionLabel: string | null;
    localSeatLabel: string | null;
    explicitTermEnd: string | null;
    latestEvidenceDate: string;
    postExpiryEvidence: boolean;
    voteCount: number;
  };

  const buckets = new Map<string, Bucket>();
  const keyFor = (raw: string): string => {
    const h = holderName(raw);
    if (h?.first && h.last) {
      return `${h.first.toLowerCase()}|${h.last.toLowerCase()}`;
    }
    return words(raw).toLowerCase();
  };

  const upsert = (
    rawName: string,
    method: 'district_roster' | 'member_votes' | 'passed_appointment' | 'motion_lead',
    evidenceDate: string,
  ): Bucket => {
    const k = keyFor(rawName);
    let b = buckets.get(k);
    if (b === undefined) {
      b = {
        canonicalName: words(rawName),
        spellings: new Set<string>(),
        methods: new Set(),
        divisionLabel: null,
        localSeatLabel: null,
        explicitTermEnd: null,
        latestEvidenceDate: evidenceDate,
        postExpiryEvidence: false,
        voteCount: 0,
      };
      buckets.set(k, b);
    }
    b.spellings.add(words(rawName));
    b.methods.add(method);
    if (evidenceDate > b.latestEvidenceDate) b.latestEvidenceDate = evidenceDate;
    return b;
  };

  for (const r of input.districtRoster ?? []) {
    const b = upsert(r.name, 'district_roster', r.evidenceDate);
    b.divisionLabel ??= r.divisionLabel ?? null;
  }

  for (const a of input.passedAppointments ?? []) {
    if (a.actionType !== 'appointment' || a.personName === null) continue;
    const b = upsert(a.personName, 'passed_appointment', a.evidenceDate);
    b.divisionLabel ??= a.divisionLabel;
    b.localSeatLabel ??= a.localSeatLabel;
    if (a.explicitTermEnd !== null) {
      b.explicitTermEnd = a.explicitTermEnd;
    }
  }

  for (const v of input.memberVotes ?? []) {
    const b = upsert(v.memberName, 'member_votes', v.evidenceDate);
    if (v.isAffirmativeOrNegative) b.voteCount += 1;
  }

  const motionActors = new Set<string>();
  for (const m of input.motionLeads ?? []) {
    motionActors.add(keyFor(m.actorName));
    upsert(m.actorName, 'motion_lead', m.evidenceDate);
  }

  // Check whether any member with an explicit term end has post-expiry non-motion evidence.
  for (const b of buckets.values()) {
    if (b.explicitTermEnd !== null && b.latestEvidenceDate > b.explicitTermEnd) {
      b.postExpiryEvidence = true;
    }
  }

  const members: ReconciledKyBoardMember[] = [];
  const motionOnlyLeads: ReconciledKyBoardMember[] = [];

  for (const b of buckets.values()) {
    const hasMemberProof =
      b.methods.has('district_roster') ||
      b.methods.has('member_votes') ||
      b.methods.has('passed_appointment');

    const expired =
      b.explicitTermEnd !== null && input.asOf > b.explicitTermEnd && !b.postExpiryEvidence;

    const record: ReconciledKyBoardMember = {
      canonicalName: b.canonicalName,
      observedSpellings: [...b.spellings],
      methods: [...b.methods],
      divisionLabel: b.divisionLabel,
      localSeatLabel: b.localSeatLabel,
      explicitTermEnd: b.explicitTermEnd,
      latestEvidenceDate: b.latestEvidenceDate,
      affirmativeOrNegativeVoteCount: b.voteCount,
      status: !hasMemberProof ? 'motion_lead_only' : expired ? 'expired_stop' : 'active',
    };

    if (hasMemberProof) members.push(record);
    else motionOnlyLeads.push(record);
  }

  return {
    members,
    motionOnlyLeads,
    overCapacityIntervalReview: motionActors.size > input.boardSeats,
    distinctMotionActorCount: motionActors.size,
  };
}
