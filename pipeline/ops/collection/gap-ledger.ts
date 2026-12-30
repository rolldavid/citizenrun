// Gap ledger foundation: joins open offices (strictly counted from last-edition holders, never
// from a missing first address) with every known address across own-site tables, directory lists,
// vendor portals, and newly discovered candidate pages; prioritizes Turn 1 (bodies without a
// listed site) first, places county offices and courts last, excludes static results/law/news
// pages, and defers early-January turnover states until after handover.
import { IsoDateSchema, SlugSchema, SourceKeySchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  evaluateFieldChangeGuards,
  evaluateGapLatch,
  findActiveTurnoverWindows,
  loadTurnoverWindows,
  loadTurnoverWindowsSync,
  planDailyEngineDispatch,
  postTurnoverCheckDates,
  turnoverWindowDeferralDate,
} from './engine-spine.ts';
import type {
  DailyEngineDispatchPlan,
  EvaluateFieldChangeGuardsInput,
  EvaluateFieldChangeGuardsResult,
  GapLatchEvaluationInput,
  GapLatchEvaluationResult,
  OfficeFieldRoute,
  OfficeSpineWatch,
  TurnoverOfficeKind,
  TurnoverWindowsFile,
} from './engine-spine.ts';

export {
  evaluateFieldChangeGuards,
  evaluateGapLatch,
  findActiveTurnoverWindows,
  loadTurnoverWindows,
  loadTurnoverWindowsSync,
  planDailyEngineDispatch,
  postTurnoverCheckDates,
  turnoverWindowDeferralDate,
};
export type {
  DailyEngineDispatchPlan,
  EvaluateFieldChangeGuardsInput,
  EvaluateFieldChangeGuardsResult,
  GapLatchEvaluationInput,
  GapLatchEvaluationResult,
  OfficeFieldRoute,
  OfficeSpineWatch,
  TurnoverOfficeKind,
  TurnoverWindowsFile,
};

/** States whose local boards hand over in the first days of January; defer reads until after handover. */
export const EARLY_JANUARY_TURNOVER_STATES: ReadonlySet<string> = new Set([
  'TX',
  'IN',
  'GA',
  'SD',
  'OK',
  'AR',
]);

/** Default month-day (`MM-DD`) after which early-January turnover states may be read cleanly. */
export const EARLY_JANUARY_HANDOVER_AFTER_MD = '01-08';

/**
 * Returns the ISO date until which reads for `state` are deferred during the late-December /
 * early-January handover window (Dec 20 through Jan 7 -> `YYYY-01-08`), or null outside the
 * handover window or for states without early-January board turnover.
 */
export function earlyJanuaryDeferralDate(state: string, today: string): string | null {
  const upper = state.trim().toUpperCase();
  if (!EARLY_JANUARY_TURNOVER_STATES.has(upper)) return null;
  if (!IsoDateSchema.safeParse(today).success) return null;
  const year = Number.parseInt(today.slice(0, 4), 10);
  const md = today.slice(5, 10);
  if (md >= '12-20') {
    return `${String(year + 1)}-${EARLY_JANUARY_HANDOVER_AFTER_MD}`;
  }
  if (md >= '01-01' && md < EARLY_JANUARY_HANDOVER_AFTER_MD) {
    return `${String(year)}-${EARLY_JANUARY_HANDOVER_AFTER_MD}`;
  }
  return null;
}

/** True when `state` is currently held back for early-January board turnover on `today`. */
export function isDeferredForEarlyJanuaryTurnover(state: string, today: string): boolean {
  return earlyJanuaryDeferralDate(state, today) !== null;
}

export const AddressSourceClassSchema = z.enum(['own', 'list', 'vendor', 'new_discovery', 'other']);
export type AddressSourceClass = z.infer<typeof AddressSourceClassSchema>;

export const NewAddressKindSchema = z.enum([
  'roster page of one body',
  'board or meeting page',
  'home page',
]);
export type NewAddressKind = z.infer<typeof NewAddressKindSchema>;

export const OfficeFamilySchema = z.enum([
  'municipal_board',
  'township_board',
  'school_board',
  'special_district_board',
  'county_board',
  'county_office',
  'court',
  'other',
]);
export type OfficeFamily = z.infer<typeof OfficeFamilySchema>;

export const KnownAddressInputSchema = z.strictObject({
  url: z.string().trim().min(1).max(1000),
  addressClass: AddressSourceClassSchema,
  unitKey: z.string().trim().min(1).max(120).nullable(),
  state: StateCodeSchema,
  turn: z.int().min(1).max(3).optional(),
  openSeats: z.int().nonnegative().optional(),
  hostInCode: z.boolean().optional(),
  newAddressKind: NewAddressKindSchema.optional(),
  alreadyRead: z.boolean().optional(),
  requiresSiteCheck: z.boolean().optional(),
});
export type KnownAddressInput = z.infer<typeof KnownAddressInputSchema>;

export const OpenOfficeInputSchema = z.strictObject({
  officeSlug: SlugSchema,
  unitKey: SourceKeySchema,
  unitName: z.string().trim().min(1).max(200),
  state: StateCodeSchema,
  unitKind: z.enum([
    'county',
    'city',
    'village',
    'town',
    'township',
    'borough',
    'school_district',
    'special_district',
  ]),
  officeFamily: OfficeFamilySchema,
  seats: z.int().min(1).max(1000),
  /** Number of currently verified holders in the last published edition. */
  lastEditionHolders: z.int().nonnegative().max(1000),
  /** True when the office's unit has a website in our office list; never used to define open seats. */
  hasListedSite: z.boolean(),
  /** Optional first address stored in the office record; never used to define open seats. */
  firstAddress: z.string().nullable().optional(),
});
export type OpenOfficeInput = z.infer<typeof OpenOfficeInputSchema>;

const STATIC_RESULTS_PATH_RE =
  /(?:\/(?:election[-_]?results?|canvass|ballot[-_]?results?|official[-_]?results?|certified[-_]?results?|historical[-_]?results?|past[-_]?elections?)(?:\/|$|\.)|(?:canvass|election[-_]?results?|statement[-_]?of[-_]?votes?).*\.(?:pdf|xlsx?|csv|txt)$)/iu;

const STATIC_LAW_PATH_RE =
  /(?:^|\/)(?:statutes?|ordinances?|municipal[-_]?code|city[-_]?code|town[-_]?code|charter|bylaws?|revised[-_]?code|compiled[-_]?statutes?|laws?|legislation|codified)(?:\/|$|\.)/iu;

const STATIC_LAW_HOST_RE =
  /(?:^|\.)(?:municode\.com|amlegal\.com|ecode360\.com|codepublishing\.com|generalcode\.com|justia\.com|law\.cornell\.edu|leginfo\.legislature\.ca\.gov|revisor\.mn\.gov)$/iu;

const STATIC_NEWS_PATH_RE =
  /(?:^|\/)(?:news|press[-_]?releases?|newsroom|articles?|blog|stories|media[-_]?releases?|announcements?\/\d{4}\/)(?:\/|$)/iu;

const STATIC_NEWS_HOST_RE =
  /(?:^|\.)(?:patch\.com|localnews|herald|tribune|gazette|chronicle|dailynews|newspaper|journal|press|sentinel|register|observer|telegraph|times)\.(?:com|org|net)$/iu;

/**
 * Returns true for static pages that never serve as live officer rosters (election results files,
 * statutes/codes/laws, and news/press-release pages) so the weekly sweep leaves them out.
 */
export function isStaticNonRosterUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (trimmed === '') return true;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return true;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return true;
  const host = parsed.hostname.toLowerCase();
  const path = `${parsed.pathname}${parsed.search}`.toLowerCase();
  if (STATIC_LAW_HOST_RE.test(host) || STATIC_NEWS_HOST_RE.test(host)) return true;
  if (STATIC_RESULTS_PATH_RE.test(path)) return true;
  if (STATIC_LAW_PATH_RE.test(path)) return true;
  if (STATIC_NEWS_PATH_RE.test(path)) return true;
  return false;
}

/**
 * Counts open seats strictly from the last edition's holder count (`max(0, seats - lastEditionHolders)`).
 * An office with all seats filled in the last edition has 0 open seats even when `firstAddress` is
 * absent or `hasListedSite` is false.
 */
export function openSeatCountOf(
  office: Pick<OpenOfficeInput, 'seats' | 'lastEditionHolders'>,
): number {
  return Math.max(0, office.seats - office.lastEditionHolders);
}

/** True when the last published edition shows at least one seat without a current holder. */
export function isOfficeOpen(
  office: Pick<OpenOfficeInput, 'seats' | 'lastEditionHolders'>,
): boolean {
  return openSeatCountOf(office) > 0;
}

/** True when the office belongs to county offices or courts, which are scheduled last in the sweep. */
export function isCountyOfficeOrCourt(officeFamily: OfficeFamily): boolean {
  return officeFamily === 'county_office' || officeFamily === 'court';
}

export const GapLedgerDoorSchema = z.strictObject({
  url: z.string().min(1).max(1000),
  addressClass: AddressSourceClassSchema,
  turn: z.int().min(1).max(3),
  unread: z.boolean(),
  requiresSiteCheck: z.boolean(),
  newAddressKind: NewAddressKindSchema.optional(),
});
export type GapLedgerDoor = z.infer<typeof GapLedgerDoorSchema>;

export const GapLedgerRowSchema = z.strictObject({
  officeSlug: SlugSchema,
  unitKey: SourceKeySchema,
  unitName: z.string().min(1).max(200),
  state: StateCodeSchema,
  unitKind: OpenOfficeInputSchema.shape.unitKind,
  officeFamily: OfficeFamilySchema,
  seats: z.int().min(1).max(1000),
  openSeats: z.int().min(1).max(1000),
  hasListedSite: z.boolean(),
  priorityTurn: z.int().min(1).max(4),
  countyOrCourtLast: z.boolean(),
  doors: z.array(GapLedgerDoorSchema),
  unreadDoors: z.int().nonnegative(),
  deferredUntil: IsoDateSchema.nullable(),
  nextAction: z.enum([
    'sweep_turn1_no_site',
    'sweep_known_address',
    'sweep_county_or_court',
    'deferred_turnover',
    'await_address_signal',
  ]),
});
export type GapLedgerRow = z.infer<typeof GapLedgerRowSchema>;

export const GapLedgerSchema = z.strictObject({
  day: IsoDateSchema,
  totalOpenOffices: z.int().nonnegative(),
  totalOpenSeats: z.int().nonnegative(),
  joinedWithAddress: z.int().nonnegative(),
  turn1NoSiteOffices: z.int().nonnegative(),
  deferredTurnoverOffices: z.int().nonnegative(),
  excludedStaticUrls: z.int().nonnegative(),
  rows: z.array(GapLedgerRowSchema),
});
export type GapLedger = z.infer<typeof GapLedgerSchema>;

function normalizeUrlKey(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    const path = parsed.pathname.replace(/\/+$/u, '') || '/';
    return `${host}${path}${parsed.search}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

function effectiveDoorTurn(addr: KnownAddressInput, hasListedSite: boolean): 1 | 2 | 3 {
  if (addr.turn === 1 || addr.turn === 2 || addr.turn === 3) return addr.turn;
  if (addr.addressClass === 'new_discovery') {
    if (addr.newAddressKind === 'roster page of one body') return 1;
    if (addr.newAddressKind === 'board or meeting page') return 2;
    return 3;
  }
  if (!hasListedSite) return 1;
  if (addr.addressClass === 'own' || addr.addressClass === 'vendor') return 2;
  return 3;
}

/** Maps a gap-ledger `OfficeFamily` to the corresponding statutory turnover calendar kind. */
export function officeFamilyToTurnoverKind(family: OfficeFamily): TurnoverOfficeKind | null {
  switch (family) {
    case 'municipal_board':
      return 'municipal_board';
    case 'township_board':
      return 'township_board';
    case 'school_board':
      return 'school_board';
    case 'special_district_board':
      return 'special_district_board';
    case 'county_board':
      return 'county_board';
    case 'county_office':
      return 'county_office';
    case 'court':
      return 'judicial';
    case 'other':
      return null;
  }
}

/**
 * Joins every open office (counted strictly from last-edition holders) with all non-static known
 * addresses for its unit, marks unread doors, defers early-January turnover states (and all-season
 * statutory turnover windows when `turnoverWindows` is supplied), and orders rows so Turn 1 bodies
 * without a listed site come first and county offices & courts come last.
 */
export function buildGapLedger(input: {
  readonly day: string;
  readonly offices: readonly OpenOfficeInput[];
  readonly addresses: readonly KnownAddressInput[];
  readonly turnoverWindows?: TurnoverWindowsFile | null | undefined;
}): GapLedger {
  let excludedStaticUrls = 0;
  const addressesByUnit = new Map<string, KnownAddressInput[]>();
  for (const addr of input.addresses) {
    if (isStaticNonRosterUrl(addr.url)) {
      excludedStaticUrls += 1;
      continue;
    }
    if (addr.unitKey === null) continue;
    const key = `${addr.state}|${addr.unitKey}`;
    const list = addressesByUnit.get(key) ?? [];
    list.push(addr);
    addressesByUnit.set(key, list);
  }

  const rows: GapLedgerRow[] = [];
  let totalOpenSeats = 0;
  let joinedWithAddress = 0;
  let turn1NoSiteOffices = 0;
  let deferredTurnoverOffices = 0;

  for (const office of input.offices) {
    const openSeats = openSeatCountOf(office);
    if (openSeats === 0) continue;

    totalOpenSeats += openSeats;
    const countyOrCourtLast = isCountyOfficeOrCourt(office.officeFamily);
    const janDeferral = earlyJanuaryDeferralDate(office.state, input.day);
    const turnoverKind = officeFamilyToTurnoverKind(office.officeFamily);
    const seasonalDeferral =
      input.turnoverWindows != null && turnoverKind !== null
        ? turnoverWindowDeferralDate(input.turnoverWindows, office.state, turnoverKind, input.day)
        : null;
    const deferredUntil =
      janDeferral !== null && seasonalDeferral !== null
        ? janDeferral >= seasonalDeferral
          ? janDeferral
          : seasonalDeferral
        : (janDeferral ?? seasonalDeferral);

    const rawDoors = addressesByUnit.get(`${office.state}|${office.unitKey}`) ?? [];
    const dedup = new Map<string, GapLedgerDoor>();
    for (const addr of rawDoors) {
      const urlKey = normalizeUrlKey(addr.url);
      const turn = effectiveDoorTurn(addr, office.hasListedSite);
      const requiresSiteCheck =
        addr.requiresSiteCheck ??
        (addr.addressClass === 'new_discovery' || addr.hostInCode !== true);
      const door: GapLedgerDoor = {
        url: addr.url.trim(),
        addressClass: addr.addressClass,
        turn,
        unread: addr.alreadyRead !== true,
        requiresSiteCheck,
        ...(addr.newAddressKind !== undefined ? { newAddressKind: addr.newAddressKind } : {}),
      };
      const existing = dedup.get(urlKey);
      if (existing === undefined || door.turn < existing.turn) {
        dedup.set(urlKey, door);
      }
    }

    const doors = [...dedup.values()].sort(
      (a, b) =>
        a.turn - b.turn || Number(b.unread) - Number(a.unread) || a.url.localeCompare(b.url),
    );
    const unreadDoors = doors.filter((d) => d.unread).length;
    if (doors.length > 0) joinedWithAddress += 1;

    const minDoorTurn = doors[0]?.turn ?? 3;
    let priorityTurn: number;
    if (countyOrCourtLast) {
      priorityTurn = 4;
    } else if (!office.hasListedSite && unreadDoors > 0) {
      priorityTurn = 1;
    } else {
      priorityTurn = minDoorTurn;
    }

    let nextAction: GapLedgerRow['nextAction'];
    if (deferredUntil !== null) {
      nextAction = 'deferred_turnover';
      deferredTurnoverOffices += 1;
    } else if (unreadDoors === 0) {
      nextAction = 'await_address_signal';
    } else if (countyOrCourtLast) {
      nextAction = 'sweep_county_or_court';
    } else if (!office.hasListedSite) {
      nextAction = 'sweep_turn1_no_site';
      turn1NoSiteOffices += 1;
    } else {
      nextAction = 'sweep_known_address';
    }

    rows.push({
      officeSlug: office.officeSlug,
      unitKey: office.unitKey,
      unitName: office.unitName,
      state: office.state,
      unitKind: office.unitKind,
      officeFamily: office.officeFamily,
      seats: office.seats,
      openSeats,
      hasListedSite: office.hasListedSite,
      priorityTurn,
      countyOrCourtLast,
      doors,
      unreadDoors,
      deferredUntil,
      nextAction,
    });
  }

  // Priority order: non-county/non-court Turn 1 (no listed site) first, then Turn 2, Turn 3,
  // county offices & courts strictly last; within each tier sort by open seats descending.
  rows.sort(
    (a, b) =>
      Number(a.countyOrCourtLast) - Number(b.countyOrCourtLast) ||
      a.priorityTurn - b.priorityTurn ||
      b.openSeats - a.openSeats ||
      a.officeSlug.localeCompare(b.officeSlug),
  );

  return {
    day: input.day,
    totalOpenOffices: rows.length,
    totalOpenSeats,
    joinedWithAddress,
    turn1NoSiteOffices,
    deferredTurnoverOffices,
    excludedStaticUrls,
    rows,
  };
}
