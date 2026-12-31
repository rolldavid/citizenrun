// Maine shared municipal & regional school boards reader, regional apportionment reconciliation,
// and shared school-board stale-date & public form-wrapped card guards (CR-29).
//
// Guards:
// - Limington (`census:105928`): reads ALL elected sections on one page under SEPARATE authority
//   keys (5-seat elected Planning Board with held vacant alternate, 3-seat combined Select Board /
//   Assessors without duplicating to 6 seats, 2 MSAD 6 representatives routed to regional key,
//   appointed advisory panels excluded).
// - MSAD 11 / Gardiner (`census:179722`) vs West Gardiner vs Randolph: keeps Gardiner and West
//   Gardiner distinct instead of duplicating Gardiner under one key.
// - New Portland / RSU 74: labels 15 regional members by town, holds unresolved localities (e.g.
//   North Anson) before placement; contact address NEVER proves municipal representation.
// - RSU 40 vs Warren: cross-checks named regional terms against Warren's 4-seat municipal roster.
// - Stale-date & form-card guards: North Babylon stale candidate deadline vs proposition deadline,
//   Albany July oath bulletin extending stale June 2026 profile, Greenburgh future July 2027 term
//   start held separately from current officer service, Valley Park form-wrapped cards excluding
//   Recording Secretary while keeping elected Board Secretary and deduplicating repeated card names.
// - Landowner-only hold (CR-33/DN-87): never emits landowner-only seats.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  isExplicitVacancyText,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['me-shared-municipal-regional-boards'] as const;

export const LIMINGTON_BOARDS_URL = 'https://limingtonmaine.gov/pages/boards-committees';
export const WEST_GARDINER_SCHOOL_URL =
  'https://www.westgardinermaine.org/?SEC=FBB03B5A-1450-4241-B9CC-1A764E9F1FAA';
export const NEW_PORTLAND_SCHOOL_URL =
  'https://newportlandmaine.org/boards-committees/school-board/';
export const RSU40_BOARD_URL = 'https://rsu40.org/board-committees/';

export const ME_SHARED_MUNICIPAL_REGIONAL_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ME',
  name: 'Maine Shared Municipal & Regional School Boards',
  publisher: 'Maine Municipal & Regional School Authorities',
  url: LIMINGTON_BOARDS_URL,
  hosts: ['limingtonmaine.gov', 'www.westgardinermaine.org', 'newportlandmaine.org', 'rsu40.org'],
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
    'holder',
    'role',
    'termEnd',
    'termYears',
    'staggered',
    'selection',
  ],
  notes:
    'Reads multi-section Maine municipal board pages under separate municipal and regional authority keys, reconciles MSAD/RSU town apportionments without conflating municipalities or contact addresses, and enforces stale-date and public form-card guards.',
};

const MAX_HTML_BYTES = 2_000_000;
const SEP = ' … ';

const LANDOWNER_ONLY_RE =
  /\b(?:landowner[-\s]?only|elected\s+only\s+by\s+landowners?|property\s+owners?\s+only)\b/iu;
const APPOINTED_ADVISORY_RE =
  /\b(?:appointed|advisory\s+(?:panel|committee|board)|conservation\s+commission|recreation\s+committee|budget\s+committee|appeals\s+board|zoning\s+board\s+of\s+appeals|comprehensive\s+plan)\b/iu;

// ---------------------------------------------------------------------------
// 1. Multi-section Maine municipal page parser (Limington pattern)
// ---------------------------------------------------------------------------

export type MeBoardMemberEntry = {
  readonly authorityKey: string;
  readonly authorityScope: 'municipal' | 'regional_school';
  readonly bodyName: string;
  readonly officeTitle: string;
  readonly combinedRoles: readonly string[];
  readonly representedMunicipality: string;
  readonly holder: HolderName;
  readonly termEnd: string | null;
  readonly termYears: number | null;
  readonly staggered: boolean | null;
  readonly vacancyAppointment: boolean;
  readonly selection: 'elected';
};

export type MeHeldAlternateEntry = {
  readonly authorityKey: string;
  readonly bodyName: string;
  readonly seatLabel: string;
  readonly vacant: boolean;
  readonly holder: HolderName | null;
  readonly autoPlaced: false;
};

export type ParseMeSharedMunicipalMeta = {
  readonly townName: string;
  readonly townAuthorityKey: string;
  readonly county?: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
};

export type MeSharedMunicipalPageResult = {
  readonly townAuthorityKey: string;
  readonly members: readonly MeBoardMemberEntry[];
  readonly heldAlternates: readonly MeHeldAlternateEntry[];
  readonly excludedAppointedSections: readonly string[];
  readonly excludedLandownerSections: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

function extractTermEndYear(raw: string): string | null {
  const iso = /\b(20\d{2}-\d{2}-\d{2})\b/u.exec(raw);
  if (iso?.[1]) return iso[1];
  const throughYear =
    /\b(?:term\s+(?:ends?|expires?|exp\.?)|through|thru|ending|expires?)\s*(?:in\s+)?(20\d{2})\b/iu.exec(
      raw,
    );
  if (throughYear?.[1]) return throughYear[1];
  const parensYear = /\(\s*(20\d{2})\s*\)/u.exec(raw);
  if (parensYear?.[1]) return parensYear[1];
  const trailYear = /[-–—,:]\s*(20\d{2})\b/u.exec(raw);
  if (trailYear?.[1]) return trailYear[1];
  return null;
}

function stripTermAndNotes(raw: string): string {
  return words(
    raw
      .replace(/\([^)]*\)/gu, ' ')
      .replace(
        /\b(?:vacancy\s+appointment|appointed\s+to\s+fill\s+vacancy|alternate|chair(?:man|woman|person)?|vice\s+chair|secretary|select\s*(?:man|woman|person|board)|assessor|director|representative)\b/giu,
        ' ',
      )
      .replace(
        /\b(?:term\s+(?:ends?|expires?|exp\.?)|through|thru|ending|expires?)\s*(?:in\s+)?20\d{2}(?:-\d{2}-\d{2})?\b/giu,
        ' ',
      )
      .replace(/\b20\d{2}(?:-\d{2}-\d{2})?\b/gu, ' ')
      .replace(/[-–—,:;]+/gu, ' '),
  );
}

/**
 * Parses a multi-section Maine municipal boards page (such as Limington `census:105928`):
 * - Reads ALL elected sections on one page under SEPARATE authority keys:
 *   - Elected Planning Board (`<townKey>|planning-board`): regular staggered seats, preserving
 *     vacancy appointments and holding explicit vacant alternates in `heldAlternates` with ZERO
 *     automatic alternate placement.
 *   - Combined Select Board / Assessors (`<townKey>|select-board`): single set of combined seats
 *     (3 members -> NEVER duplicated as 6 seats).
 *   - Regional MSAD/RSU school directors (`regional:<district-slug>|school-board`): routed to the
 *     regional school authority key, NEVER the town key!
 * - Excludes appointed advisory panels and landowner-only bodies.
 */
export function parseMeSharedMunicipalPageHtml(
  html: string,
  meta: ParseMeSharedMunicipalMeta,
): MeSharedMunicipalPageResult {
  const $ = load(html);
  $('script, style, nav, footer, header').remove();

  type ActiveSection = {
    readonly authorityKey: string;
    readonly authorityScope: 'municipal' | 'regional_school';
    readonly bodyName: string;
    readonly officeTitle: string;
    readonly combinedRoles: readonly string[];
    readonly termYears: number | null;
    readonly staggered: boolean | null;
  };

  let active: ActiveSection | null = null;
  const members: MeBoardMemberEntry[] = [];
  const heldAlternates: MeHeldAlternateEntry[] = [];
  const excludedAppointedSections: string[] = [];
  const excludedLandownerSections: string[] = [];
  const seenKeys = new Set<string>();

  const elements = $('h1, h2, h3, h4, p, li, tr').toArray();
  for (const el of elements) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'p' && $(el).closest('li, tr').length > 0) continue;
    if (tag === 'li' && $(el).find('li').length > 0) continue;
    const text = words($(el).text().replaceAll('\u00a0', ' '));
    if (text === '') continue;

    if (/^h[1-4]$/u.test(tag)) {
      if (LANDOWNER_ONLY_RE.test(text)) {
        excludedLandownerSections.push(text);
        active = null;
        continue;
      }
      if (APPOINTED_ADVISORY_RE.test(text)) {
        excludedAppointedSections.push(text);
        active = null;
        continue;
      }

      // Regional MSAD / RSU / SAD school directors -> route to regional authority key!
      const regionalMatch = /\b(MSAD|RSU|SAD)\s*#?\s*(\d{1,3})\b/iu.exec(text);
      if (regionalMatch?.[1] && regionalMatch[2]) {
        const districtLabel = `${regionalMatch[1].toUpperCase()} ${regionalMatch[2]}`;
        const districtSlug = `${regionalMatch[1].toLowerCase()}-${regionalMatch[2]}`;
        active = {
          authorityKey: `regional:${districtSlug}|school-board`,
          authorityScope: 'regional_school',
          bodyName: `${districtLabel} Board of Directors`,
          officeTitle: `${districtLabel} School Board Director`,
          combinedRoles: [districtLabel],
          termYears: 3,
          staggered: true,
        };
        continue;
      }

      // Combined Select Board / Assessors -> single authority key, never duplicated as 6 seats.
      if (
        /\bselect\s*(?:board|men|persons?)\b/iu.test(text) ||
        /\bboard\s+of\s+selectmen\b/iu.test(text)
      ) {
        const alsoAssessors = /\bassessors?\b/iu.test(text);
        active = {
          authorityKey: `${meta.townAuthorityKey}|select-board`,
          authorityScope: 'municipal',
          bodyName: alsoAssessors ? 'Select Board / Assessors' : 'Select Board',
          officeTitle: alsoAssessors ? 'Select Board Member / Assessor' : 'Select Board Member',
          combinedRoles: alsoAssessors ? ['Select Board', 'Assessors'] : ['Select Board'],
          termYears: 3,
          staggered: true,
        };
        continue;
      }

      // Elected Planning Board.
      if (/\bplanning\s+board\b/iu.test(text)) {
        active = {
          authorityKey: `${meta.townAuthorityKey}|planning-board`,
          authorityScope: 'municipal',
          bodyName: 'Planning Board',
          officeTitle: 'Planning Board Member',
          combinedRoles: ['Planning Board'],
          termYears: 3,
          staggered: true,
        };
        continue;
      }

      // Unknown or generic heading stops current section.
      if (!/\bboards?\s*(?:and|&)\s*committees?\b/iu.test(text)) {
        active = null;
      }
      continue;
    }

    if (active === null) continue;

    // Check section-level description paragraphs for appointed/advisory or landowner exclusions
    // or combined Select Board / Assessors note.
    if (tag === 'p') {
      if (LANDOWNER_ONLY_RE.test(text)) {
        excludedLandownerSections.push(active.bodyName);
        active = null;
        continue;
      }
      if (
        /\b(?:appointed\s+by\s+the\s+select|advisory\s+(?:panel|only)|all\s+members\s+are\s+appointed)\b/iu.test(
          text,
        )
      ) {
        excludedAppointedSections.push(active.bodyName);
        active = null;
        continue;
      }
      if (
        active.authorityKey === `${meta.townAuthorityKey}|select-board` &&
        /\b(?:also\s+serve\s+as\s+assessors?|assessors?)\b/iu.test(text) &&
        !active.combinedRoles.includes('Assessors')
      ) {
        active = {
          ...active,
          bodyName: 'Select Board / Assessors',
          officeTitle: 'Select Board Member / Assessor',
          combinedRoles: ['Select Board', 'Assessors'],
        };
      }
      // If paragraph is purely descriptive prose (no member line), continue.
      if (
        /\b(?:elected\s+for\s+staggered|members\s+are\s+elected|meets?\s+on|serve\s+as)\b/iu.test(
          text,
        )
      ) {
        continue;
      }
    }

    // Check for explicit alternate lines (NEVER auto-placed into regular seats!).
    if (/\balternate\b/iu.test(text)) {
      const isVacant = isExplicitVacancyText(text) || /\bvacant|open|unfilled\b/iu.test(text);
      const maybeName = isVacant ? null : holderName(stripTermAndNotes(text));
      heldAlternates.push({
        authorityKey: active.authorityKey,
        bodyName: active.bodyName,
        seatLabel: 'Alternate',
        vacant: isVacant,
        holder: maybeName,
        autoPlaced: false,
      });
      continue;
    }

    // Extract member name, term end, and vacancy appointment note.
    const termEnd = extractTermEndYear(text);
    const vacancyAppointment =
      /\b(?:vacancy\s+appointment|appointed\s+to\s+fill\s+(?:a\s+)?vacancy|filling\s+vacancy)\b/iu.test(
        text,
      );
    const candidateStr = stripTermAndNotes(text);
    const holder = holderName(candidateStr);
    if (holder === null) continue;

    const dedupe = `${active.authorityKey}|${holder.full.toLowerCase()}`;
    if (seenKeys.has(dedupe)) continue;
    seenKeys.add(dedupe);

    members.push({
      authorityKey: active.authorityKey,
      authorityScope: active.authorityScope,
      bodyName: active.bodyName,
      officeTitle: active.officeTitle,
      combinedRoles: active.combinedRoles,
      representedMunicipality: meta.townName,
      holder,
      termEnd,
      termYears: active.termYears,
      staggered: active.staggered,
      vacancyAppointment,
      selection: 'elected',
    });
  }

  const rawRows: DirectoryRow[] = members.map((m) =>
    directoryRow({
      directory: ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key,
      unit:
        m.authorityScope === 'regional_school'
          ? {
              state: 'ME',
              kind: 'school_district',
              name: m.bodyName.replace(/\s+Board\s+of\s+Directors$/iu, ''),
              county: meta.county ?? null,
            }
          : {
              state: 'ME',
              kind: 'town',
              name: meta.townName,
              county: meta.county ?? null,
            },
      officeTitle: m.officeTitle,
      bodyName: m.bodyName,
      seat: m.authorityScope === 'regional_school' ? m.representedMunicipality : null,
      holder: m.holder,
      termEnd: m.termEnd,
      termYears: m.termYears,
      staggered: m.staggered,
      selection: m.selection,
      sourceUrl: meta.sourceUrl,
      quote: [
        m.authorityKey,
        m.bodyName,
        m.holder.full,
        ...(m.termEnd !== null ? [`Ends ${m.termEnd}`] : []),
        ...(m.vacancyAppointment ? ['Vacancy appointment'] : []),
      ].join(SEP),
      readOn: meta.readOn,
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    townAuthorityKey: meta.townAuthorityKey,
    members,
    heldAlternates,
    excludedAppointedSections,
    excludedLandownerSections,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// 2. Regional school apportionment & municipal roster reconciliation
// ---------------------------------------------------------------------------

export type RegionalMunicipalityAllocation = {
  readonly regionalDistrict: string;
  readonly municipalityName: string;
  readonly municipalityKey: string;
  readonly seats: number;
  readonly termYears: number | null;
  readonly sourceUrl: string;
};

export type RegionalBoardRosterEntry = {
  readonly regionalDistrict: string;
  readonly memberName: string;
  readonly labeledMunicipality: string | null;
  /** Contact/mailing address city — NEVER used to prove municipal representation. */
  readonly contactAddressTown?: string | null;
  readonly termEnd: string | null;
};

export type MunicipalRosterCrossCheck = {
  readonly municipalityName: string;
  readonly municipalityKey: string;
  readonly expectedSeats: number;
  readonly memberNames: readonly string[];
};

export type ReconcileMeRegionalInput = {
  readonly regionalDistrict: string;
  readonly allocations: readonly RegionalMunicipalityAllocation[];
  /** Independent member-municipality list (e.g. Randolph listing all 4 MSAD 11 towns). */
  readonly independentMemberMunicipalities?: readonly string[];
  /** Known valid incorporated town keys for resolving regional member labels. */
  readonly knownMunicipalityKeys: Readonly<Record<string, string>>;
  readonly regionalBoardMembers?: readonly RegionalBoardRosterEntry[];
  readonly municipalCrossCheck?: MunicipalRosterCrossCheck | null;
};

export type MeRegionalReconciliationResult = {
  readonly regionalDistrict: string;
  readonly distinctMunicipalAllocations: readonly RegionalMunicipalityAllocation[];
  readonly duplicateKeyConflicts: readonly string[];
  readonly recomputeWeightsRequired: boolean;
  readonly placedMembers: readonly {
    readonly memberName: string;
    readonly municipalityName: string;
    readonly municipalityKey: string;
    readonly termEnd: string | null;
  }[];
  readonly unresolvedLocalityHolds: readonly {
    readonly memberName: string;
    readonly rawLabel: string | null;
    readonly reason: 'unresolved_locality' | 'missing_municipality_label_contact_ignored';
  }[];
  readonly contactAddressNeverProvesRepresentation: true;
  readonly crossCheck: {
    readonly municipalityName: string;
    readonly expectedSeats: number;
    readonly exactMatches: readonly string[];
    readonly unmatchedMunicipalNames: readonly string[];
    readonly unmatchedRegionalNames: readonly string[];
  } | null;
};

function normName(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[^a-z\s]/gu, '')
    .trim();
}

/**
 * Reconciles Maine regional school district allocations and municipal rosters:
 * - MSAD 11: keeps Gardiner (`census:179722`) and West Gardiner (3 three-year seats) under
 *   distinct keys instead of duplicating Gardiner under one key, cross-checking Randolph's
 *   4-municipality list and flagging weight recomputation when conflicts occur.
 * - New Portland / RSU 74: places regional board members strictly by explicit town label and
 *   holds unresolved localities (e.g. `North Anson`) before placement; contact/mailing address
 *   NEVER proves municipal representation.
 * - RSU 40 / Warren: independently cross-checks RSU 40 named terms against Warren's 4-seat roster.
 */
export function reconcileMeRegionalSchoolAllocations(
  input: ReconcileMeRegionalInput,
): MeRegionalReconciliationResult {
  const duplicateKeyConflicts: string[] = [];
  const byKey = new Map<string, RegionalMunicipalityAllocation[]>();
  const byName = new Map<string, RegionalMunicipalityAllocation>();

  for (const alloc of input.allocations) {
    const list = byKey.get(alloc.municipalityKey) ?? [];
    list.push(alloc);
    byKey.set(alloc.municipalityKey, list);
  }

  for (const [key, list] of byKey) {
    if (list.length > 1) {
      duplicateKeyConflicts.push(
        `Duplicate allocation key ${key} across [${list.map((a) => `${a.municipalityName}:${String(a.seats)}`).join(', ')}]`,
      );
    }
    for (const alloc of list) {
      const nameKeyLower = words(alloc.municipalityName).toLowerCase();
      const existing = byName.get(nameKeyLower);
      if (existing === undefined) {
        byName.set(nameKeyLower, alloc);
      }
    }
  }

  const independentSet = new Set(
    (input.independentMemberMunicipalities ?? []).map((m) => words(m).toLowerCase()),
  );
  let missingFromAllocations = false;
  for (const indep of independentSet) {
    if (!byName.has(indep)) {
      missingFromAllocations = true;
    }
  }

  const knownLower = new Map<string, { readonly canonicalName: string; readonly key: string }>();
  for (const [name, key] of Object.entries(input.knownMunicipalityKeys)) {
    knownLower.set(words(name).toLowerCase(), { canonicalName: words(name), key });
  }

  const placedMembers: {
    readonly memberName: string;
    readonly municipalityName: string;
    readonly municipalityKey: string;
    readonly termEnd: string | null;
  }[] = [];
  const unresolvedLocalityHolds: {
    readonly memberName: string;
    readonly rawLabel: string | null;
    readonly reason: 'unresolved_locality' | 'missing_municipality_label_contact_ignored';
  }[] = [];

  for (const member of input.regionalBoardMembers ?? []) {
    const rawLabel = member.labeledMunicipality ? words(member.labeledMunicipality) : null;
    if (rawLabel === null || rawLabel === '') {
      // Contact address NEVER proves municipal representation!
      unresolvedLocalityHolds.push({
        memberName: words(member.memberName),
        rawLabel: null,
        reason: 'missing_municipality_label_contact_ignored',
      });
      continue;
    }
    const resolved = knownLower.get(rawLabel.toLowerCase());
    if (resolved === undefined) {
      // Hold unresolved localities such as "North Anson" before placement!
      unresolvedLocalityHolds.push({
        memberName: words(member.memberName),
        rawLabel,
        reason: 'unresolved_locality',
      });
      continue;
    }
    placedMembers.push({
      memberName: words(member.memberName),
      municipalityName: resolved.canonicalName,
      municipalityKey: resolved.key,
      termEnd: member.termEnd,
    });
  }

  let crossCheck: MeRegionalReconciliationResult['crossCheck'] = null;
  if (input.municipalCrossCheck !== undefined && input.municipalCrossCheck !== null) {
    const mc = input.municipalCrossCheck;
    const regionalForMuni = placedMembers.filter(
      (m) =>
        m.municipalityKey === mc.municipalityKey ||
        m.municipalityName.toLowerCase() === words(mc.municipalityName).toLowerCase(),
    );
    const regionalNormMap = new Map(
      regionalForMuni.map((m) => [normName(m.memberName), m.memberName]),
    );
    const municipalNormMap = new Map(mc.memberNames.map((n) => [normName(n), words(n)]));

    const exactMatches: string[] = [];
    const unmatchedMunicipalNames: string[] = [];
    const unmatchedRegionalNames: string[] = [];

    for (const [nk, display] of municipalNormMap) {
      if (regionalNormMap.has(nk)) {
        exactMatches.push(display);
      } else {
        unmatchedMunicipalNames.push(display);
      }
    }
    for (const [nk, display] of regionalNormMap) {
      if (!municipalNormMap.has(nk)) {
        unmatchedRegionalNames.push(display);
      }
    }

    crossCheck = {
      municipalityName: words(mc.municipalityName),
      expectedSeats: mc.expectedSeats,
      exactMatches,
      unmatchedMunicipalNames,
      unmatchedRegionalNames,
    };
  }

  return {
    regionalDistrict: words(input.regionalDistrict),
    distinctMunicipalAllocations: [...byName.values()],
    duplicateKeyConflicts,
    recomputeWeightsRequired: duplicateKeyConflicts.length > 0 || missingFromAllocations,
    placedMembers,
    unresolvedLocalityHolds,
    contactAddressNeverProvesRepresentation: true,
    crossCheck,
  };
}

// ---------------------------------------------------------------------------
// 3. Shared school board stale-date & calendar guards (North Babylon, Albany, Greenburgh)
// ---------------------------------------------------------------------------

export type SchoolBoardCalendarGuardInput = {
  readonly electionYear: number;
  readonly petitionsAvailableDate: string | null;
  readonly budgetVoteDate: string | null;
  readonly printedCandidateDeadline: string | null;
  readonly printedPropositionDeadline: string | null;
  readonly trusteeTermStart: string | null;
  readonly trusteeTermEnd: string | null;
};

export type SchoolBoardMemberDateInput = {
  readonly memberName: string;
  readonly profileTermEnd: string | null;
  readonly profileAsOf: string | null;
  readonly oathBulletinDate?: string | null;
  readonly oathBulletinExtendedEnd?: string | null;
  readonly portalFutureTermStart?: string | null;
  readonly currentlySittingOfficer?: boolean;
};

export type SchoolBoardStaleDateResult = {
  readonly calendar: {
    readonly electionYear: number;
    readonly petitionsAvailableDate: string | null;
    readonly budgetVoteDate: string | null;
    readonly candidateDeadline: string | null;
    readonly candidateDeadlineStatus: 'valid' | 'reopened_for_clerk_confirmation';
    readonly stalePrintedCandidateDeadline: string | null;
    readonly propositionDeadline: string | null;
    readonly propositionPromotedToCandidate: false;
    readonly trusteeTermStart: string | null;
    readonly trusteeTermEnd: string | null;
  } | null;
  readonly members: readonly {
    readonly memberName: string;
    readonly effectiveTermEnd: string | null;
    readonly termEndSource: 'oath_bulletin' | 'profile' | 'unknown';
    readonly staleProfileTermEndSuperseded: string | null;
    readonly currentOfficerPreserved: boolean;
    readonly heldFutureTermStart: string | null;
  }[];
};

/**
 * Shared school board stale-date and calendar guard:
 * - North Babylon guard: when printed candidate deadline is from a prior year (e.g. `2026-04-20`
 *   in a `2027` cycle) beside a current-year proposition deadline (`2027-04-19`), reopens ONLY the
 *   stale candidate deadline for clerk confirmation (`candidateDeadline: null`) and NEVER promotes
 *   the proposition deadline as candidate close.
 * - Albany guard: a newer dated oath bulletin extends a member whose profile page still prints an
 *   expired date (e.g. June 2026).
 * - Greenburgh guard: a future term start (e.g. July 2027) on a sitting officer is held separately
 *   in `heldFutureTermStart` while preserving current officer evidence.
 */
export function reconcileSchoolBoardStaleDates(input: {
  readonly today: string;
  readonly calendar?: SchoolBoardCalendarGuardInput | null;
  readonly members?: readonly SchoolBoardMemberDateInput[];
}): SchoolBoardStaleDateResult {
  let calendarResult: SchoolBoardStaleDateResult['calendar'] = null;
  if (input.calendar !== undefined && input.calendar !== null) {
    const cal = input.calendar;
    const candYear = cal.printedCandidateDeadline
      ? Number(cal.printedCandidateDeadline.slice(0, 4))
      : null;
    const isStaleCandidateDeadline =
      candYear === null || !Number.isInteger(candYear) || candYear < cal.electionYear;

    calendarResult = {
      electionYear: cal.electionYear,
      petitionsAvailableDate: cal.petitionsAvailableDate,
      budgetVoteDate: cal.budgetVoteDate,
      candidateDeadline: isStaleCandidateDeadline ? null : cal.printedCandidateDeadline,
      candidateDeadlineStatus: isStaleCandidateDeadline
        ? 'reopened_for_clerk_confirmation'
        : 'valid',
      stalePrintedCandidateDeadline: isStaleCandidateDeadline ? cal.printedCandidateDeadline : null,
      propositionDeadline: cal.printedPropositionDeadline,
      propositionPromotedToCandidate: false,
      trusteeTermStart: cal.trusteeTermStart,
      trusteeTermEnd: cal.trusteeTermEnd,
    };
  }

  const membersResult = (input.members ?? []).map((m) => {
    const hasNewerOathExtension =
      m.oathBulletinDate !== undefined &&
      m.oathBulletinDate !== null &&
      m.oathBulletinExtendedEnd !== undefined &&
      m.oathBulletinExtendedEnd !== null &&
      (m.profileTermEnd === null || m.oathBulletinExtendedEnd > m.profileTermEnd);

    const effectiveTermEnd = hasNewerOathExtension
      ? (m.oathBulletinExtendedEnd ?? null)
      : m.profileTermEnd;
    const termEndSource: 'oath_bulletin' | 'profile' | 'unknown' = hasNewerOathExtension
      ? 'oath_bulletin'
      : m.profileTermEnd !== null
        ? 'profile'
        : 'unknown';

    const futureStart =
      m.portalFutureTermStart !== undefined &&
      m.portalFutureTermStart !== null &&
      m.portalFutureTermStart > input.today
        ? m.portalFutureTermStart
        : null;

    return {
      memberName: words(m.memberName),
      effectiveTermEnd,
      termEndSource,
      staleProfileTermEndSuperseded: hasNewerOathExtension ? m.profileTermEnd : null,
      currentOfficerPreserved: m.currentlySittingOfficer === true,
      heldFutureTermStart: futureStart,
    };
  });

  return {
    calendar: calendarResult,
    members: membersResult,
  };
}

// ---------------------------------------------------------------------------
// 4. Public form-wrapped board card parser (Valley Park guard)
// ---------------------------------------------------------------------------

export type PublicFormBoardCard = {
  readonly holder: HolderName;
  readonly role: string;
  readonly termEnd: string | null;
  readonly duplicateCardMentionsRemoved: number;
};

export type PublicFormCardsResult = {
  readonly cards: readonly PublicFormBoardCard[];
  readonly excludedStaffRoles: readonly string[];
  readonly formInputsIgnored: boolean;
  readonly formSubmitted: false;
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
};

const EXCLUDED_STAFF_ROLE_RE =
  /\b(?:recording\s+secretary|superintendent|assistant\s+superintendent|administrative\s+assistant|executive\s+assistant|chief\s+financial\s+officer|business\s+manager|clerk\s+of\s+the\s+board\s+\(staff\))\b/iu;

const BOARD_MEMBER_ROLE_RE =
  /\b(?:board\s+secretary|secretary|president|vice\s+president|treasurer|director|trustee|member)\b/iu;

/**
 * Unwraps directly rendered board member cards inside ordinary public HTML `<form>` wrappers
 * (such as ASP.NET WebForms portals), strictly ignoring `<input>`, hidden fields, `<select>`,
 * account/login regions, and NEVER submitting forms.
 *
 * Valley Park guard:
 * - Excludes `Recording Secretary` (and superintendents / non-board staff / empty titles) while
 *   keeping elected `Board Secretary` with individual term.
 * - Deduplicates repeated card names within each card and across cards.
 */
export function parsePublicFormWrappedBoardCards(
  html: string,
  meta: {
    readonly state: string;
    readonly districtName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): PublicFormCardsResult {
  const $ = load(html);
  const hadFormInputs = $('form input, form select, form textarea, form button').length > 0;

  // Strip scripts, styles, form controls, hidden inputs, and login/account sections; NEVER submit forms.
  $(
    'script, style, input, select, textarea, button, [type="hidden"], .login, .account, #login, #account, nav, footer',
  ).remove();

  const cards: PublicFormBoardCard[] = [];
  const excludedStaffRoles: string[] = [];
  const seenHolders = new Set<string>();

  const cardSelectors =
    '.board-card, .member-card, .staff-card, article.card, .card, li.board-member';
  const cardEls = $(cardSelectors).toArray();

  for (const cardEl of cardEls) {
    const rawRole = words(
      $(cardEl).find('.role, .title, .position, .office, h4, .subtitle').first().text(),
    );
    const cardText = words($(cardEl).text().replaceAll('\u00a0', ' '));
    if (cardText === '') continue;

    // Hold/skip empty titles or non-board staff (Recording Secretary, Superintendent).
    if (rawRole === '') continue;
    if (EXCLUDED_STAFF_ROLE_RE.test(rawRole)) {
      excludedStaffRoles.push(rawRole);
      continue;
    }
    if (!BOARD_MEMBER_ROLE_RE.test(rawRole)) continue;

    // Collect candidate name strings inside card (heading + repeated bio/caption mentions) and deduplicate.
    const nameCandidates = $(cardEl)
      .find('h2, h3, .name, .member-name, strong, figcaption')
      .toArray()
      .map((el) => words($(el).text().replaceAll('\u00a0', ' ')))
      .filter((t) => t !== '' && t.toLowerCase() !== rawRole.toLowerCase());

    let chosenHolder: HolderName | null = null;
    let sameNameOccurrences = 0;
    for (const candidate of nameCandidates) {
      const parsed = holderName(candidate);
      if (parsed === null) continue;
      if (chosenHolder === null) {
        chosenHolder = parsed;
        sameNameOccurrences = 1;
      } else if (parsed.full.toLowerCase() === chosenHolder.full.toLowerCase()) {
        sameNameOccurrences += 1;
      }
    }

    if (chosenHolder === null) continue;
    const key = chosenHolder.full.toLowerCase();
    if (seenHolders.has(key)) continue;
    seenHolders.add(key);

    const termEnd = extractTermEndYear(cardText);
    cards.push({
      holder: chosenHolder,
      role: rawRole,
      termEnd,
      duplicateCardMentionsRemoved: Math.max(0, sameNameOccurrences - 1),
    });
  }

  const rawRows: DirectoryRow[] = cards.map((c) =>
    directoryRow({
      directory: ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key,
      unit: {
        state: meta.state,
        kind: 'school_district',
        name: words(meta.districtName),
        county: null,
      },
      officeTitle: 'School Board Member',
      bodyName: `${words(meta.districtName)} Board of Education`,
      holder: c.holder,
      role: c.role,
      termEnd: c.termEnd,
      selection: 'elected',
      sourceUrl: meta.sourceUrl,
      quote: [
        words(meta.districtName),
        c.holder.full,
        c.role,
        ...(c.termEnd !== null ? [`Term ends ${c.termEnd}`] : []),
      ].join(SEP),
      readOn: meta.readOn,
    }),
  );

  const cleaned = cleanRows(rawRows);
  return {
    cards,
    excludedStaffRoles,
    formInputsIgnored: hadFormInputs,
    formSubmitted: false,
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
  };
}

// ---------------------------------------------------------------------------
// Live directory reader
// ---------------------------------------------------------------------------

export type MeSharedBoardTarget = {
  readonly townName: string;
  readonly townAuthorityKey: string;
  readonly county: string | null;
  readonly url: string;
  readonly allowedHost: string;
};

export const DEFAULT_ME_SHARED_BOARD_TARGETS: readonly MeSharedBoardTarget[] = [
  {
    townName: 'Limington',
    townAuthorityKey: 'census:105928',
    county: 'York',
    url: LIMINGTON_BOARDS_URL,
    allowedHost: 'limingtonmaine.gov',
  },
] as const;

async function fetchMeHtml(
  ctx: RunContext,
  target: MeSharedBoardTarget,
): Promise<
  { readonly kind: 'html'; readonly html: string; readonly finalUrl: string } | DirectoryRead
> {
  const directory = ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key;
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: target.url,
      state: 'ME',
      class: 'adapter',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      followRedirect: (next) => {
        try {
          const parsed = new URL(next);
          return parsed.protocol === 'https:' && parsed.hostname === target.allowedHost;
        } catch {
          return false;
        }
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > MAX_HTML_BYTES) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(target.url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url: target.url };
  }
  return {
    kind: 'html',
    html: new TextDecoder().decode(Buffer.concat(parts)),
    finalUrl: result.finalUrl,
  };
}

/**
 * Live reader for Maine shared municipal and regional school boards (Limington multi-section
 * page and configured Maine municipal/regional pages).
 */
export async function readMeSharedMunicipalRegionalBoards(
  ctx: RunContext,
  options?: {
    readonly targets?: readonly MeSharedBoardTarget[];
  },
): Promise<DirectoryRead> {
  const directory = ME_SHARED_MUNICIPAL_REGIONAL_BOARDS.key;
  const targets = options?.targets ?? DEFAULT_ME_SHARED_BOARD_TARGETS;

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;

  for (const target of targets) {
    const fetched = await fetchMeHtml(ctx, target);
    if (fetched.kind !== 'html') {
      if (fetched.kind === 'refused') refused.push(target.url);
      else failed.push(target.url);
      continue;
    }
    documents += 1;
    const parsed = parseMeSharedMunicipalPageHtml(fetched.html, {
      townName: target.townName,
      townAuthorityKey: target.townAuthorityKey,
      county: target.county,
      sourceUrl: fetched.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? LIMINGTON_BOARDS_URL, status: 403 };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? LIMINGTON_BOARDS_URL };
  }

  const cleaned = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact + cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
