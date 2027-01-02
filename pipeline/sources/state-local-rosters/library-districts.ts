// Public library district board roster reader and election/budget calendar parser (CR-25).
//
// Enforces:
// 1. Governance classification FIRST (`elected_district`, `appointed_board`, `school_linked`,
//    `contractual_service`, `method_unknown`) — never inferring elected status from tax code or
//    page template.
// 2. Section-bounded HTML & text-node extraction stripping non-content chrome and mailto links,
//    stopping strictly at the next board/commission heading (e.g. Orland Hills before Tinley Park),
//    and supporting host-library unit overrides (Golden Prairie hosted on Bloomington).
// 3. Exclusion of nonvoting treasurers/staff, within-board deduplication (never across boards),
//    explicit non-sequential position labels, position-specific expiration months, appointment-then-
//    election histories (first-service date != current term start), untitled cards without invented
//    titles, and separate explicit vacancies with check dates.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { isSuspiciousPage } from '../../crawlers/domain-guard.ts';
import { dataDir } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isIsoDate,
  isTermEndBeyondReaderFloor,
  parseMonthDayYear,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['library-district-boards'] as const;

export const LIBRARY_DISTRICT_BOARDS: DirectorySource = {
  key: 'library-district-boards',
  state: 'US',
  name: 'Public Library District Board Pages & Election Notices',
  publisher: 'Public Library Districts (IL, NY, OR, ID)',
  url: 'https://www.bloomingtonlibrary.org/gppld-board',
  hosts: [
    'bloomingtonlibrary.org',
    'nopl.org',
    'orlandhills.org',
    'attica.owwl.org',
    'ndld.org',
    'josephinelibrary.org',
    'boundarycountylibrary.com',
    'hoodriverlibrary.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'role',
    'holder',
    'termStart',
    'termEnd',
    'selection',
    'bodySize',
    'asOf',
  ],
  notes:
    'Reads section-bounded public library district trustee rosters with governance classification first, host-library unit overrides, nonvoting staff exclusions, and separate election/budget notice parsing.',
};

const MAX_BYTES = 1_500_000;

export type LibraryGovernanceClass =
  | 'elected_district'
  | 'appointed_board'
  | 'school_linked'
  | 'contractual_service'
  | 'method_unknown';

export type LibraryGovernanceResult = {
  readonly governance: LibraryGovernanceClass;
  readonly emitActiveRows: boolean;
  readonly reason: string;
};

const APPOINTED_BOARD_RE =
  /\b(?:appointed\s+(?:board|trustees|by\s+(?:the\s+)?(?:mayor|village\s+president|city\s+council|county\s+board|county\s+commissioners))|library\s+commission\s+appointed|advisory\s+board)\b/iu;

const SCHOOL_LINKED_RE =
  /\b(?:school\s+district\s+(?:public\s+)?library|school[- ]linked\s+library|board\s+of\s+education\s+(?:appoints|governs)\s+(?:the\s+)?library)\b/iu;

const CONTRACTUAL_SERVICE_RE =
  /\b(?:contract(?:ual)?\s+(?:library\s+)?service(?:\s+agreement)?|contracts?\s+with\s+[\w\s]+library\s+for\s+service|service\s+contract\s+district)\b/iu;

const ELECTED_DISTRICT_RE =
  /\b(?:elected\s+(?:public\s+)?library\s+district|elected\s+(?:board\s+of\s+)?(?:trustees|directors)|trustees?\s+(?:are\s+)?elected\s+by\s+(?:the\s+)?(?:voters|electors|residents)|public\s+library\s+district\s+election|consolidated\s+election\s+for\s+library\s+trustees)\b/iu;

/**
 * Classifies library board governance FIRST before emitting any active rows.
 * Never infers `elected_district` from tax classification or page template alone.
 */
export function classifyLibraryGovernance(input: {
  readonly governanceText?: string | null;
  readonly boardHeading?: string | null;
  readonly explicitClass?: LibraryGovernanceClass | null;
}): LibraryGovernanceResult {
  if (input.explicitClass !== undefined && input.explicitClass !== null) {
    return {
      governance: input.explicitClass,
      emitActiveRows: input.explicitClass === 'elected_district',
      reason: `explicit governance classification: ${input.explicitClass}`,
    };
  }

  const combined = words(`${input.boardHeading ?? ''} ${input.governanceText ?? ''}`);
  if (combined === '') {
    return {
      governance: 'method_unknown',
      emitActiveRows: false,
      reason: 'no governance evidence provided; never infer elected from template or tax code',
    };
  }
  if (CONTRACTUAL_SERVICE_RE.test(combined)) {
    return {
      governance: 'contractual_service',
      emitActiveRows: false,
      reason: 'contractual library service arrangement has no separate directly elected board here',
    };
  }
  if (SCHOOL_LINKED_RE.test(combined)) {
    return {
      governance: 'school_linked',
      emitActiveRows: false,
      reason: 'school-linked library board requires school-district governance verification',
    };
  }
  if (APPOINTED_BOARD_RE.test(combined)) {
    return {
      governance: 'appointed_board',
      emitActiveRows: false,
      reason: 'appointed library board excluded from elected outputs',
    };
  }
  if (ELECTED_DISTRICT_RE.test(combined)) {
    return {
      governance: 'elected_district',
      emitActiveRows: true,
      reason: 'explicit evidence of directly elected library district board',
    };
  }

  return {
    governance: 'method_unknown',
    emitActiveRows: false,
    reason: 'tax classification or static roster template alone is insufficient to prove election',
  };
}

export type LibraryDistrictTarget = {
  readonly unitKey?: string;
  readonly state: string;
  readonly unitName: string;
  readonly county: string | null;
  readonly url: string;
  readonly governanceText: string;
  readonly explicitGovernance?: LibraryGovernanceClass | null;
  /** Optional heading pattern selecting only this board's section on a multi-board page. */
  readonly sectionHeading?: string | null;
  /** Host-library override (e.g. Golden Prairie PLD hosted on Bloomington Public Library site). */
  readonly hostLibraryOverride?: {
    readonly hostName: string;
    readonly targetUnitName: string;
  } | null;
  readonly explicitBodySize?: number | null;
  readonly asOf?: string | null;
};

export type LibraryObservedMember = {
  readonly name: string;
  readonly seat: string | null;
  readonly role: string | null;
  readonly subArea: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  /** Earlier appointment or first-service date when distinct from current elected `termStart`. */
  readonly firstServiceDate: string | null;
  readonly appointmentThenElectionHistory: boolean;
  readonly textNodeIndex: number;
};

export type LibraryVacancyObservation = {
  readonly seat: string | null;
  readonly role: string | null;
  readonly asOf: string;
  readonly quote: string;
  readonly textNodeIndex: number;
};

export type LibraryBoardParseResult = {
  readonly governance: LibraryGovernanceResult;
  readonly boundUnitName: string;
  readonly members: readonly LibraryObservedMember[];
  readonly vacancies: readonly LibraryVacancyObservation[];
  readonly excludedNonvotingCount: number;
  readonly deduplicatedCount: number;
  readonly rows: readonly DirectoryRow[];
};

const NONVOTING_OR_STAFF_RE =
  /\b(?:non[- ]?voting\s+(?:treasurer|secretary|member|staff|ex[- ]?officio)|external\s+treasurer|treasurer\s*\(\s*non[- ]?voting\s*\)|library\s+director|executive\s+director|director\s+of\s+the\s+library|assistant\s+director|business\s+manager|bookkeeper|recording\s+secretary|staff\s+liaison|friends\s+liaison|ex[- ]?officio)\b/iu;

const BOARD_HEADING_STOP_RE =
  /\b(?:board\s+of\s+(?:trustees|directors)|library\s+board|public\s+library|commission|committee|foundation|friends\s+of)\b/iu;

const SEAT_LABEL_RE =
  /\b((?:position|zone|seat|district|ward|place)\s*(?:#|no\.?\s*)?\d+[A-Z]?)\b/iu;

const SUBAREA_RE = /\b(Brewerton|Cicero|North\s+Syracuse)\b/iu;

const OFFICER_ROLE_RE =
  /\b(President|Vice[- ]?President|Chair(?:person|man|woman)?|Vice[- ]?Chair|Secretary\/Treasurer|Secretary|Treasurer)\b/iu;

const MONTH_NAMES = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

function parseMonthYearOrIso(raw: string): string | null {
  const cleaned = words(raw);
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(cleaned);
  if (iso?.[1] && isIsoDate(iso[1])) return iso[1];

  const mdy =
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  if (mdy?.[1]) {
    const parsed = parseMonthDayYear(mdy[1]);
    if (parsed !== null) return parsed;
  }

  const ym = /\b(20\d{2}-(?:0[1-9]|1[0-2]))\b/u.exec(cleaned);
  if (ym?.[1]) return ym[1];

  const monthYear =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const prefix = monthYear[1].slice(0, 3).toLowerCase();
    const idx = MONTH_NAMES.findIndex((m) => m.startsWith(prefix));
    if (idx >= 0) return `${monthYear[2]}-${String(idx + 1).padStart(2, '0')}`;
  }

  const bareYear = /\b(20\d{2})\b/u.exec(cleaned);
  return bareYear?.[1] ?? null;
}

function scrubContacts(raw: string): string {
  return words(
    raw
      .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, ' ')
      .replace(
        /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu,
        ' ',
      ),
  );
}

function extractSeatLabel(text: string): string | null {
  const m = SEAT_LABEL_RE.exec(text);
  if (!m?.[1]) return null;
  const cleaned = words(m[1]).replace(/#\s*|no\.?\s*/iu, '');
  return cleaned.replace(/^([a-z])/u, (ch) => ch.toUpperCase());
}

/**
 * Strips chrome elements and mailto links displaying email addresses, then enumerates 1-based text
 * nodes in original document order.
 */
function stripChromeAndMailto($: ReturnType<typeof load>): void {
  $(
    'script, style, noscript, svg, iframe, form, nav, footer, template, aside, video, button, input',
  ).remove();
  $('a[href^="mailto:"]').each((_idx, el) => {
    const text = words($(el).text());
    if (text.includes('@')) {
      $(el).remove();
    }
  });
}

type DomTreeNode = {
  readonly type?: unknown;
  readonly tagName?: unknown;
  readonly children?: readonly unknown[];
};

function asDomNode(value: unknown): DomTreeNode | null {
  if (typeof value !== 'object' || value === null) return null;
  return value;
}

function enumerateTextNodes(root: unknown): Map<unknown, number> {
  const map = new Map<unknown, number>();
  let index = 0;
  const walk = (node: unknown) => {
    const dom = asDomNode(node);
    if (dom === null) return;
    if (dom.type === 'text') {
      index += 1;
      map.set(node, index);
      return;
    }
    if (Array.isArray(dom.children)) {
      for (const child of dom.children) {
        walk(child);
      }
    }
  };
  walk(root);
  return map;
}

function firstTextNodeIndex(el: unknown, nodeMap: ReadonlyMap<unknown, number>): number {
  let found = 0;
  const walk = (node: unknown) => {
    if (found > 0) return;
    const idx = nodeMap.get(node);
    if (idx !== undefined) {
      found = idx;
      return;
    }
    const dom = asDomNode(node);
    if (dom !== null && Array.isArray(dom.children)) {
      for (const child of dom.children) {
        walk(child);
      }
    }
  };
  walk(el);
  return found > 0 ? found : 1;
}

/**
 * Parses a public library district HTML board page into structured observations and `DirectoryRow`s:
 * - Classifies governance FIRST (holding non-elected or unknown boards).
 * - Applies host-library override (`hostLibraryOverride.targetUnitName`, e.g. Golden Prairie on
 *   Bloomington's host).
 * - Stops strictly at the next board/commission heading (e.g. Orland Hills before Tinley Park).
 * - Excludes nonvoting treasurers/staff, deduplicates repeated officer/trustee names within the
 *   same board, preserves explicit non-sequential positions, position-specific expiration months,
 *   appointment-then-election histories, untitled cards, and separate explicit vacancies.
 */
export function parseLibraryDistrictBoardHtml(
  html: string,
  target: LibraryDistrictTarget,
  readOn: string,
): LibraryBoardParseResult {
  const boundUnitName = target.hostLibraryOverride?.targetUnitName ?? target.unitName;
  const governance = classifyLibraryGovernance({
    governanceText: target.governanceText,
    boardHeading: target.sectionHeading ?? boundUnitName,
    explicitClass: target.explicitGovernance ?? null,
  });

  if (isSuspiciousPage(html)) {
    return {
      governance,
      boundUnitName,
      members: [],
      vacancies: [],
      excludedNonvotingCount: 0,
      deduplicatedCount: 0,
      rows: [],
    };
  }

  const $ = load(html);
  stripChromeAndMailto($);
  const rootNode = $('body')[0] ?? $.root()[0];
  const nodeMap = rootNode ? enumerateTextNodes(rootNode) : new Map<unknown, number>();

  // Select section elements bounded by target heading (stopping strictly at the next board heading).
  const container = $('main').length > 0 ? $('main').first() : $('body').first();
  const blocks = container
    .find('h1, h2, h3, h4, .trustee-card, .board-card, .member-card, article, tr, li, p')
    .toArray();
  type BlockElement = (typeof blocks)[number];
  const candidateElements: BlockElement[] = [];
  const targetHeadingNorm = target.sectionHeading
    ? words(target.sectionHeading).toLowerCase()
    : null;
  let inTargetSection = targetHeadingNorm === null;
  let currentSubArea: string | null = null;
  const elementSubAreas = new Map<BlockElement, string | null>();

  for (const el of blocks) {
    const tag = 'tagName' in el && typeof el.tagName === 'string' ? el.tagName.toLowerCase() : '';
    const text = scrubContacts($(el).text());
    if (text === '') continue;

    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4') {
      const lower = text.toLowerCase();
      const subMatch = SUBAREA_RE.exec(text);
      if (subMatch?.[1] && inTargetSection) {
        currentSubArea = words(subMatch[1]);
        continue;
      }

      if (targetHeadingNorm !== null) {
        if (!inTargetSection) {
          if (lower.includes(targetHeadingNorm)) {
            inTargetSection = true;
          }
          continue;
        }
        // Already inside target section: STOP strictly at the next board/commission heading!
        if (BOARD_HEADING_STOP_RE.test(text) && !lower.includes(targetHeadingNorm)) {
          break;
        }
      } else if (
        candidateElements.length > 0 &&
        BOARD_HEADING_STOP_RE.test(text) &&
        !lower.includes(words(boundUnitName).toLowerCase()) &&
        !/^(?:officers|board\s+members|trustees|current\s+board)$/iu.test(lower)
      ) {
        break;
      }
      continue;
    }

    if (!inTargetSection) continue;
    // Skip container elements that wrap nested card/row/list elements we will visit directly.
    if (
      (tag === 'article' || tag === 'div') &&
      $(el).find('.trustee-card, .board-card, .member-card, tr, li').length > 0
    ) {
      continue;
    }
    if (
      tag === 'p' &&
      $(el).closest('.trustee-card, .board-card, .member-card, tr, li').length > 0
    ) {
      continue;
    }
    candidateElements.push(el);
    elementSubAreas.set(el, currentSubArea);
  }

  const members: LibraryObservedMember[] = [];
  const vacancies: LibraryVacancyObservation[] = [];
  const seenKeys = new Map<string, number>();
  let excludedNonvotingCount = 0;
  let deduplicatedCount = 0;

  for (const el of candidateElements) {
    const $el = $(el);
    const rawBlock = scrubContacts($el.clone().find('br').replaceWith(' | ').end().text());
    if (rawBlock === '' || rawBlock.length > 350) continue;

    // Skip table header rows.
    if ($el.is('tr') && $el.find('th').length > 0 && $el.find('td').length === 0) continue;

    const textNodeIndex = firstTextNodeIndex(el, nodeMap);

    if (NONVOTING_OR_STAFF_RE.test(rawBlock)) {
      excludedNonvotingCount += 1;
      continue;
    }

    const seat = extractSeatLabel(rawBlock);
    const subArea = SUBAREA_RE.exec(rawBlock)?.[1]
      ? words(SUBAREA_RE.exec(rawBlock)?.[1] ?? '')
      : (elementSubAreas.get(el) ?? null);

    // Explicit vacancy handling (Camp Point, Millstadt) — keep separate with check date.
    if (/\bvacan(?:t|cy)\b/iu.test(rawBlock)) {
      const roleMatch = OFFICER_ROLE_RE.exec(rawBlock);
      vacancies.push({
        seat,
        role: roleMatch?.[1] ? words(roleMatch[1]) : null,
        asOf: target.asOf && isIsoDate(target.asOf) ? target.asOf : readOn,
        quote: words(`${boundUnitName} | ${rawBlock}`),
        textNodeIndex,
      });
      continue;
    }

    // Extract structured fields from card/table/line.
    let candidateName = '';
    let candidateRole: string | null = null;
    let termStart: string | null = null;
    let termEnd: string | null = null;
    let firstServiceDate: string | null = null;
    let appointmentThenElectionHistory = false;

    if ($el.is('tr')) {
      const cells = $el
        .children('td')
        .map((_, c) => scrubContacts($(c).text()))
        .get();
      for (const cell of cells) {
        if (NONVOTING_OR_STAFF_RE.test(cell)) {
          candidateName = '';
          excludedNonvotingCount += 1;
          break;
        }
        if (/\b(?:expires?|term|20\d{2})\b/iu.test(cell)) {
          const parsedEnd = parseMonthYearOrIso(cell);
          if (parsedEnd !== null) termEnd = parsedEnd;
        } else if (OFFICER_ROLE_RE.test(cell) && !holderName(cell)) {
          candidateRole = words(cell);
        } else if (candidateName === '' && !SEAT_LABEL_RE.test(cell)) {
          candidateName = cell;
        }
      }
    } else {
      // Card or list item.
      const explicitNameEl = $el.find('.name, .trustee-name, .member-name, h5, strong').first();
      const explicitRoleEl = $el.find('.role, .title, .officer-title').first();
      if (explicitNameEl.length > 0) {
        candidateName = scrubContacts(explicitNameEl.text());
      }
      if (explicitRoleEl.length > 0) {
        const r = scrubContacts(explicitRoleEl.text());
        candidateRole = r !== '' ? r : null;
      }

      // Appointment-then-election history (Boundary County): first service != current term start!
      const apptMatch =
        /\b(?:appointed|first\s+served|serving\s+since|joined)\s*(?:in\s*)?((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+)?20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/iu.exec(
          rawBlock,
        );
      const electedMatch =
        /\b(?:elected|current\s+term(?:\s+start(?:ed)?)?)\s*(?:in\s*|:\s*)?((?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z.]*\s+)?20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/iu.exec(
          rawBlock,
        );
      if (apptMatch?.[1]) {
        firstServiceDate = parseMonthYearOrIso(apptMatch[1]);
      }
      if (electedMatch?.[1]) {
        termStart = parseMonthYearOrIso(electedMatch[1]);
        if (firstServiceDate !== null && firstServiceDate !== termStart) {
          appointmentThenElectionHistory = true;
        }
      }

      const expMatch =
        /\b(?:term\s+(?:ends?|expires?)|expires?|exp\.?|through|thru|term)\s*[:\-–—]?\s*((?:(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+(?:\d{1,2},\s*)?)?20\d{2}(?:-\d{2}(?:-\d{2})?)?)\b/iu.exec(
          rawBlock,
        );
      if (expMatch?.[1]) {
        termEnd = parseMonthYearOrIso(expMatch[1]);
      }

      if (candidateName === '') {
        // Strip known prefixes/metadata to isolate name on plain line.
        const stripped = words(
          rawBlock
            .replace(SEAT_LABEL_RE, ' ')
            .replace(/\b(?:Brewerton|Cicero|North\s+Syracuse)\b/giu, ' ')
            .replace(
              /\b(?:term\s+(?:ends?|expires?)|expires?|appointed|elected|first\s+served)[\s\S]*$/iu,
              ' ',
            )
            .replace(/\s*\([^)]*\)\s*/gu, ' '),
        );
        const parts = stripped
          .split(/\s*(?:\||–|—|-|:|,)\s*/u)
          .map(words)
          .filter(Boolean);
        for (const part of parts) {
          if (OFFICER_ROLE_RE.test(part) && !holderName(part)) {
            candidateRole ??= part;
          } else if (candidateName === '' && holderName(part) !== null) {
            candidateName = part;
          }
        }
      }
    }

    if (candidateName === '' || looksPersonal(candidateName)) continue;
    const cleanName = candidateName.replace(/\s*\([^)]*\)\s*/gu, ' ').trim();
    const parsed = holderName(cleanName);
    if (parsed === null || !parsed.first || !parsed.last || hasUnsafeComma(cleanName, parsed)) {
      continue;
    }

    if (isTermEndBeyondReaderFloor(termEnd, readOn)) continue;

    // Deduplicate repeated officer/trustee names ONLY within this same board.
    const personKey = nameKey(parsed.first, parsed.last);
    if (!personKey) continue;
    const existingIdx = seenKeys.get(personKey);
    if (existingIdx !== undefined) {
      deduplicatedCount += 1;
      const prev = members[existingIdx];
      // Merge richer metadata (officer role, explicit seat, subArea, or termEnd) onto single entry.
      if (prev !== undefined) {
        members[existingIdx] = {
          ...prev,
          role: prev.role ?? candidateRole,
          seat: prev.seat ?? seat,
          subArea: prev.subArea ?? subArea,
          termEnd: prev.termEnd ?? termEnd,
          termStart: prev.termStart ?? termStart,
          firstServiceDate: prev.firstServiceDate ?? firstServiceDate,
          appointmentThenElectionHistory:
            prev.appointmentThenElectionHistory || appointmentThenElectionHistory,
        };
      }
      continue;
    }

    seenKeys.set(personKey, members.length);
    members.push({
      name: parsed.full,
      seat,
      role: candidateRole,
      subArea,
      termStart,
      termEnd,
      firstServiceDate,
      appointmentThenElectionHistory,
      textNodeIndex,
    });
  }

  // Emit active DirectoryRows ONLY when governance is confirmed `elected_district`.
  const rows: DirectoryRow[] = [];
  if (governance.emitActiveRows) {
    for (const member of members) {
      const holder = holderName(member.name);
      if (holder === null) continue;
      const seatLabel = member.seat ?? member.subArea;
      rows.push(
        directoryRow({
          directory: LIBRARY_DISTRICT_BOARDS.key,
          unit: {
            state: target.state,
            name: boundUnitName,
            kind: 'special_district',
            county: target.county,
          },
          officeTitle: 'Trustee',
          bodyName: 'Board of Trustees',
          seat: seatLabel,
          role: member.role,
          holder,
          termStart: member.termStart,
          termEnd: member.termEnd,
          bodySize: target.explicitBodySize ?? null,
          selection: 'elected',
          asOf: target.asOf ?? null,
          sourceUrl: target.url,
          quote: words(
            `${boundUnitName} | ${holder.full}${seatLabel ? ` | ${seatLabel}` : ''}${member.role ? ` | ${member.role}` : ''}${member.termEnd ? ` | Term ends ${member.termEnd}` : ''}`,
          ),
          readOn,
        }),
      );
    }
    for (const vac of vacancies) {
      rows.push(
        directoryRow({
          directory: LIBRARY_DISTRICT_BOARDS.key,
          unit: {
            state: target.state,
            name: boundUnitName,
            kind: 'special_district',
            county: target.county,
          },
          officeTitle: 'Trustee',
          bodyName: 'Board of Trustees',
          seat: vac.seat,
          role: vac.role,
          holder: null,
          vacant: true,
          asOf: vac.asOf,
          bodySize: target.explicitBodySize ?? null,
          selection: 'elected',
          sourceUrl: target.url,
          quote: vac.quote,
          readOn,
        }),
      );
    }
  }

  return {
    governance,
    boundUnitName,
    members,
    vacancies,
    excludedNonvotingCount,
    deduplicatedCount,
    rows: cleanRows(rows).rows,
  };
}

// ============================================================================
// Shared Library Election & Budget Calendar Parser
// ============================================================================

export type LibraryElectionSlotGroup = {
  readonly count: number;
  readonly termYears: number;
  readonly isPartialRemainder: boolean;
};

export type LibraryElectionNoticeParsed = {
  readonly districtName: string;
  readonly budgetYear: number | null;
  readonly electionDate: string | null;
  readonly filingWindowStart: string | null;
  readonly filingWindowEnd: string | null;
  readonly filingReceivingAuthority: string | null;
  readonly termStartDate: string | null;
  readonly slotGroups: readonly LibraryElectionSlotGroup[];
  readonly petitionThreshold: number | null;
  readonly reportedOpenings: number | null;
  /** Openings announced for an upcoming election NEVER establish present vacancies (`0`). */
  readonly presentVacancies: 0;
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
};

function parseCountToken(raw: string): number {
  const lower = raw.trim().toLowerCase();
  return WORD_NUMBERS[lower] ?? Number.parseInt(lower, 10);
}

/**
 * Computes Illinois public library district petition threshold: 2% of votes cast at the last
 * library trustee election or 50, whichever is less (`Math.min(Math.ceil(lastVotes * 0.02), 50)`).
 */
export function computeLibraryPetitionThreshold(lastElectionVotes: number): number {
  if (!Number.isFinite(lastElectionVotes) || lastElectionVotes <= 0) return 0;
  return Math.min(Math.ceil(lastElectionVotes * 0.02), 50);
}

/**
 * Parses library district election packets and combined budget/trustee vote notices:
 * - Golden Prairie 2027 packet: 3 full six-year terms + 1 partial four-year remainder, petition
 *   threshold `Math.min(Math.ceil(lastVotes * 0.02), 50)`, secretary designee filing window
 *   (Nov 16–23, 2026), May 17 term start.
 * - Northern Onondaga budget/trustee vote: keeps budget year (2027) strictly separate from actual
 *   election date (Oct 7, 2026) and keeps reported openings separate from present vacancies.
 */
export function parseLibraryElectionNotice(input: {
  readonly districtName: string;
  readonly text: string;
  readonly lastElectionVotes?: number | null;
}): LibraryElectionNoticeParsed {
  const cleaned = words(input.text);

  // Budget year kept strictly separate from election date!
  const budgetMatch = /\b(20\d{2})\s+(?:library\s+)?budget\b/iu.exec(cleaned);
  const budgetYear = budgetMatch?.[1] ? Number(budgetMatch[1]) : null;

  // Actual election/vote date (explicit Month D, YYYY or ISO date near election/vote).
  let electionDate: string | null = null;
  const voteDateMatch =
    /\b(?:election|vote|voting|ballot|passed)[^.\n]{0,60}?\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    ) ??
    /\b((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b[^.\n]{0,40}?\b(?:election|vote|voting)\b/iu.exec(
      cleaned,
    );
  if (voteDateMatch?.[1]) {
    electionDate = parseMonthDayYear(voteDateMatch[1]);
  }

  // Filing window (e.g. "November 16-23, 2026" or "November 16 through November 23, 2026").
  let filingWindowStart: string | null = null;
  let filingWindowEnd: string | null = null;
  const sameMonthRange =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})\s*(?:-|–|—|to|through)\s*(\d{1,2}),\s*(20\d{2})\b/iu.exec(
      cleaned,
    );
  if (sameMonthRange?.[1] && sameMonthRange[2] && sameMonthRange[3] && sameMonthRange[4]) {
    filingWindowStart = parseMonthDayYear(
      `${sameMonthRange[1]} ${sameMonthRange[2]}, ${sameMonthRange[4]}`,
    );
    filingWindowEnd = parseMonthDayYear(
      `${sameMonthRange[1]} ${sameMonthRange[3]}, ${sameMonthRange[4]}`,
    );
  }

  const authorityMatch =
    /\b(secretary['’]?s?\s+designee|library\s+district\s+secretary|district\s+clerk|local\s+election\s+official)\b/iu.exec(
      cleaned,
    );
  const filingReceivingAuthority = authorityMatch?.[1] ? words(authorityMatch[1]) : null;

  const termStartMatch =
    /\bterm(?:s)?\s+(?:start|begin|commence)(?:s|ing)?\s+(?:on\s+)?((?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s*20\d{2})\b/iu.exec(
      cleaned,
    );
  const termStartDate = termStartMatch?.[1] ? parseMonthDayYear(termStartMatch[1]) : null;

  // Slot groups (e.g. "three six-year terms" + "one four-year remainder").
  const slotGroups: LibraryElectionSlotGroup[] = [];
  const slotPattern =
    /\b(\d+|one|two|three|four|five|six|seven|eight)\s+(?:(full|partial|unexpired)\s+)?(\d+|two|four|six)[- ]year\s+(terms?|remainders?|unexpired\s+terms?)\b/giu;
  for (const m of cleaned.matchAll(slotPattern)) {
    if (!m[1] || !m[3] || !m[4]) continue;
    const count = parseCountToken(m[1]);
    const termYears = parseCountToken(m[3]);
    const isPartialRemainder =
      /partial|unexpired/iu.test(m[2] ?? '') || /remainder|unexpired/iu.test(m[4]);
    if (Number.isInteger(count) && count > 0 && Number.isInteger(termYears) && termYears > 0) {
      slotGroups.push({ count, termYears, isPartialRemainder });
    }
  }

  const openingsMatch = /\b(\d+|one|two|three|four|five)\s+(?:reported\s+)?openings?\b/iu.exec(
    cleaned,
  );
  const reportedOpenings = openingsMatch?.[1] ? parseCountToken(openingsMatch[1]) : null;

  const petitionThreshold =
    input.lastElectionVotes !== undefined && input.lastElectionVotes !== null
      ? computeLibraryPetitionThreshold(input.lastElectionVotes)
      : null;

  return {
    districtName: words(input.districtName),
    budgetYear,
    electionDate,
    filingWindowStart,
    filingWindowEnd,
    filingReceivingAuthority,
    termStartDate,
    slotGroups,
    petitionThreshold,
    reportedOpenings,
    presentVacancies: 0,
  };
}

const NyLibraryFileSchema = z.object({
  libraries: z.array(
    z.object({
      censusKey: z.string(),
      name: z.string(),
      county: z.string().nullable(),
      elected: z.boolean(),
      siteStatus: z.string(),
      trusteePageUrl: z.string().nullable(),
      trusteesChecked: z.number().int().positive().nullable().optional(),
    }),
  ),
});

const STATIC_LIBRARY_DISTRICT_TARGETS: readonly LibraryDistrictTarget[] = [
  {
    state: 'IL',
    unitName: 'Bloomington Public Library',
    county: 'McLean',
    url: 'https://www.bloomingtonlibrary.org/gppld-board',
    governanceText: 'Elected public library district board of trustees',
    hostLibraryOverride: {
      hostName: 'Bloomington Public Library',
      targetUnitName: 'Golden Prairie Public Library District',
    },
    explicitBodySize: 7,
  },
  {
    state: 'IL',
    unitName: 'Orland Hills Public Library District',
    county: 'Cook',
    url: 'https://orlandhills.org/government/commissions-and-committees-mainmenu-33',
    governanceText: 'Elected public library district board of trustees',
    sectionHeading: 'Orland Hills Public Library District',
  },
  {
    state: 'OR',
    unitName: 'North Douglas Library District',
    county: 'Douglas',
    url: 'https://www.ndld.org/board',
    governanceText: 'Elected public library district board of directors',
  },
  {
    state: 'OR',
    unitName: 'Josephine Community Library District',
    county: 'Josephine',
    url: 'https://josephinelibrary.org/board',
    governanceText: 'Elected public library district board of directors',
  },
  {
    state: 'ID',
    unitName: 'Boundary County Library District',
    county: 'Boundary',
    url: 'https://www.boundarycountylibrary.com/',
    governanceText: 'Elected public library district board of trustees',
  },
];

const nyLibraryTargetsCache = new Map<string, readonly LibraryDistrictTarget[]>();

/** Loads verified public library district board targets for `state` (`ID`, `IL`, `NY`, or `OR`). */
export function loadLibraryDistrictTargets(
  state?: string,
  dir: string = dataDir(),
): readonly LibraryDistrictTarget[] {
  let nyTargets = nyLibraryTargetsCache.get(dir);
  if (nyTargets === undefined) {
    const raw = readFileSync(join(dir, 'ny-libraries.json'), 'utf8');
    const parsed = NyLibraryFileSchema.parse(JSON.parse(raw));
    nyTargets = parsed.libraries
      .filter((lib) => lib.elected && lib.siteStatus === 'opens' && lib.trusteePageUrl !== null)
      .map((lib): LibraryDistrictTarget => ({
        unitKey: lib.censusKey,
        state: 'NY',
        unitName: lib.name,
        county: lib.county?.replace(/\s+County$/iu, '') ?? null,
        url: lib.trusteePageUrl as string,
        governanceText: 'Elected public library district board of trustees',
        explicitGovernance: 'elected_district',
        ...(lib.trusteesChecked !== undefined && lib.trusteesChecked !== null
          ? { explicitBodySize: lib.trusteesChecked }
          : {}),
      }));
    nyLibraryTargetsCache.set(dir, nyTargets);
  }
  const all = [...STATIC_LIBRARY_DISTRICT_TARGETS, ...nyTargets];
  return state ? all.filter((target) => target.state === state) : all;
}

/**
 * Live networked reader for verified public library district board pages.
 * Runs governance classification FIRST for every target and emits rows ONLY for confirmed
 * `elected_district` targets. Calling with no targets fails instead of returning `ok` with 0 rows.
 */
export async function readLibraryDistrictBoards(
  ctx: RunContext,
  state?: string,
  targets: readonly LibraryDistrictTarget[] = [],
): Promise<DirectoryRead> {
  const directory = LIBRARY_DISTRICT_BOARDS.key;
  const scoped = state ? targets.filter((t) => t.state === state) : targets;
  if (scoped.length === 0) {
    ctx.log.warn('roster.empty_targets', {
      directory,
      ...(state !== undefined ? { state } : {}),
    });
    return { kind: 'failed', directory };
  }
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let docs = 0;

  for (const target of scoped) {
    const gov = classifyLibraryGovernance({
      governanceText: target.governanceText,
      boardHeading: target.sectionHeading ?? target.unitName,
      explicitClass: target.explicitGovernance ?? null,
    });
    if (!gov.emitActiveRows) {
      unread.push(`${target.unitName} | ${gov.governance}`);
      continue;
    }

    const page = await fetchBody(ctx, target.url, {
      class: 'crawl',
      maxBytes: MAX_BYTES,
      state: target.state,
    });
    if (page.kind !== 'ok') {
      if (page.kind === 'deferred') return readFailure(directory, page);
      if (page.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    docs += 1;
    const html = new TextDecoder('utf-8').decode(page.bytes);
    const parsed = parseLibraryDistrictBoardHtml(
      html,
      { ...target, url: page.finalUrl },
      ctx.today,
    );
    rows.push(...parsed.rows);
    if (parsed.rows.length === 0) {
      unread.push(`${parsed.boundUnitName} | empty`);
    }
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, docs, cleaned.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: withoutContact(unread),
  };
}
