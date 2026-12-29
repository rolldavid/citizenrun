// MuniBit municipal governing-body directory reader (`/api/public/mwjsPeople`).
//
// Reads a municipality's official board page, discovers its `/api/public/mwjsPeople` widget
// script URLs on the unit's own host, parses `mwjsMemberData` via `parseMuniBitMembers`, filters
// to elected governing-body categories/titles while stripping all contact PII in memory, and
// enforces the New York December 31 two-year town supervisor & fire-commissioner rollover guard.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import {
  extractMuniBitScriptUrls,
  isEntireBoardExpired,
  parseMuniBitMembers,
} from '../crawlers/parsers/bodies/vendor-board-guard.ts';
import type {
  MuniBitCategoryRole,
  MuniBitMember,
} from '../crawlers/parsers/bodies/vendor-board-guard.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow, DirectoryUnit } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['munibit-directory'] as const;

export const MUNIBIT_DIRECTORY_KEY = 'munibit-directory';

/** Cutoff date when NY two-year town supervisor terms and annual fire-commissioner seats expire. */
export const NY_DEC31_ROLLOVER_DATE = '2026-12-31';

/** Date when Wisconsin two-year town and village spring terms begin (3rd Tuesday of April 2027). */
export const WI_APR20_ROLLOVER_DATE = '2027-04-20';

const MAX_PAGE_BYTES = 3_000_000;
const IsoDateSchema = z.iso.date();

export const MuniBitSiteEntrySchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  censusPid6: z.string().regex(/^\d{6}$/u),
  unit: z.string().min(1).max(120),
  kind: z.enum(['city', 'village', 'township', 'town', 'county']),
  county: z.string().min(1).max(100),
  boardPageUrl: SafeUrlSchema,
  allowedCategories: z.array(z.string().min(1).max(100)).optional(),
});

const MuniBitSitesRegistrySchema = z.strictObject({
  sites: z.array(MuniBitSiteEntrySchema),
});

export type MuniBitSiteEntry = z.infer<typeof MuniBitSiteEntrySchema>;

/** Loads the verified MuniBit municipal board-page registry from `data/munibit-sites.json`. */
export async function loadMuniBitSites(
  dir: string = dataDir(),
): Promise<readonly MuniBitSiteEntry[]> {
  const raw = await readFile(join(dir, 'munibit-sites.json'), 'utf8');
  return MuniBitSitesRegistrySchema.parse(JSON.parse(raw)).sites;
}

const NY_SUPERVISOR_TITLE_RE = /^(?:town\s+)?supervisor$/iu;
const NY_FIRE_COMMISSIONER_TITLE_RE = /\bfire\s+(?:district\s+)?commissioner\b/iu;

function termEndAfterRollover(termEnd: string | null | undefined, rolloverDate: string): boolean {
  if (termEnd === null || termEnd === undefined) return false;
  const trimmed = termEnd.trim();
  if (/^\d{4}$/u.test(trimmed)) {
    return Number(trimmed) > Number(rolloverDate.slice(0, 4));
  }
  if (/^\d{4}-\d{2}$/u.test(trimmed)) {
    return trimmed > rolloverDate.slice(0, 7);
  }
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
    return trimmed > rolloverDate;
  }
  return false;
}

/**
 * New York December 31 rollover guard: two-year town supervisor terms and one-in-five fire
 * commissioner seats end on December 31, 2026. After December 31, 2026 (`today > '2026-12-31'`),
 * refuses to seat a NY town supervisor or NY fire commissioner from a 2026 roster/document
 * (`readOn <= '2026-12-31'`) unless the row states a verified term ending after 2026 or is
 * backed by a certified November/December election result.
 */
export function isNyDec31RolloverBlocked(input: {
  readonly state: string;
  readonly officeTitle: string | null;
  readonly officeTypeId?: string | null | undefined;
  readonly readOn: string;
  readonly today: string;
  readonly termEnd?: string | null | undefined;
  readonly hasCertifiedElectionResult?: boolean | undefined;
}): boolean {
  if (input.state !== 'NY') return false;
  if (input.hasCertifiedElectionResult === true) return false;
  if (input.today <= NY_DEC31_ROLLOVER_DATE) return false;
  if (input.readOn > NY_DEC31_ROLLOVER_DATE) return false;
  if (termEndAfterRollover(input.termEnd, NY_DEC31_ROLLOVER_DATE)) return false;

  const title = words(input.officeTitle ?? '');
  const isSupervisor =
    input.officeTypeId === 'township-board' ||
    (NY_SUPERVISOR_TITLE_RE.test(title) && !/\bdeputy\b/iu.test(title));
  const isFireCommissioner =
    input.officeTypeId === 'fire-district-board' || NY_FIRE_COMMISSIONER_TITLE_RE.test(title);
  return isSupervisor || isFireCommissioner;
}

/**
 * Wisconsin April 20 spring rollover guard: regular two-year town and village board terms
 * commence on the 3rd Tuesday of April (`2027-04-20`, Wis. Stat. §§ 60.30(4)(b), 61.23(2)).
 * Keep two-year names through April 19, 2027; starting April 20, 2027 (`today >= '2027-04-20'`),
 * clear names read before April 20, 2027 until the page is read again, unless the row states a
 * verified term ending strictly after April 20, 2027 or is backed by a certified election result.
 */
export function isWiApr20RolloverBlocked(input: {
  readonly state: string;
  readonly readOn: string;
  readonly today: string;
  readonly termEnd?: string | null | undefined;
  readonly hasCertifiedElectionResult?: boolean | undefined;
}): boolean {
  if (input.state !== 'WI') return false;
  if (input.hasCertifiedElectionResult === true) return false;
  if (input.today < WI_APR20_ROLLOVER_DATE) return false;
  if (input.readOn >= WI_APR20_ROLLOVER_DATE) return false;
  if (termEndAfterRollover(input.termEnd, WI_APR20_ROLLOVER_DATE)) return false;
  return true;
}

const EXCLUDED_CATEGORY_RE =
  /\b(?:clerk(?:'s)?(?:\s*\/\s*treasurer|\s+office|\s*-\s*treasurer)?|code\s+enforcement|town\s*(?:&|and)\s*county|planning|zoning|appeals?|assessment|assessor|library|parks?|recreation|police|fire\s+department|water|sewer|highway\s+department|dpw|public\s+works|attorney|court|justice|historian|animal|dog|building|inspector|housing|cemetery|youth|senior|ethics|advisory|hotline|staff|departments?)\b/iu;

const GOVERNING_BOARD_CATEGORY_RE =
  /\b(?:board\s+of\s+trustees|village\s+board(?:\s+of\s+trustees)?|town\s+board|trustees|mayor|city\s+council|common\s+council|town\s+council|village\s+council|governing\s+body|elected\s+officials|village\s+officials|town\s+officials|board\s+of\s+supervisors|supervisors?)\b/iu;

const BOARD_ONLY_CATEGORY_RE =
  /^(?:(?:village\s+)?board\s+of\s+trustees|trustees|village\s+board|town\s+board|mayor|city\s+council|common\s+council|town\s+council|village\s+council|board\s+of\s+supervisors)$/iu;

const STAFF_OR_APPOINTED_TITLE_RE =
  /\b(?:village\s+clerk|deputy\s+clerk|clerk\s*[-/]\s*treasurer|treasurer|attorney|counsel|solicitor|code\s+enforcement|building\s+inspector|dpw|water\s+dept|public\s+works|engineer|planner|assessor|tax\s+collector|collector|zoning|plan\s+commission|planning\s+(?:and|&)\s+zoning|road\s+supervisor|secretary|administrator|manager|coordinator|director|superintendent\s+of\s+(?:public\s+works|water|buildings)|police|constable|dog\s+control|animal\s+control|historian|registrar|marriage\s+officer\s*$|^justice$|^town\s+justice$|^village\s+justice$|judge|court\s+clerk|liaison|commissioner\s*\/\s*trustee\s+liason|commissioner\s*\/\s*trustee\s+liaison|intern|staff|assistant)\b/iu;

function stripTermSuffix(raw: string, unitName?: string): string {
  let text = raw
    .replace(/\|.*$/u, ' ')
    .replace(/\([^)]*\)/gu, ' ')
    .replace(/\[[^\]]*\]/gu, ' ')
    .replace(/\b(?:current\s+)?term\b.*$/iu, ' ')
    .replace(
      /(?:-|–|—|:)\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.]*\s+\d{4}.*$/iu,
      ' ',
    )
    .replace(/(?:-|–|—|:)\s*\d{1,2}\.(?:\d{1,2}\.)?\d{2,4}\s*(?:-|–|—|to)\s*present.*$/iu, ' ')
    .replace(/^\d{1,2}\.(?:\d{1,2}\.)?\d{2,4}\s*(?:-|–|—|to)\s*present.*$/iu, ' ')
    .replace(/\s*(?:&|and)\s+marriage\s+officer\b/iu, ' ')
    .replace(/\b(?:no\.?|seat|position|pos\.?|district|ward)?\s*#?\s*\d+\b/giu, ' ')
    .replace(/^[:;,|•–—/\s-]+|[:;,|•–—/\s-]+$/gu, '');
  if (unitName) {
    const bareUnit = words(unitName.replace(/\s+(?:town|village|city|township)$/iu, ''));
    if (bareUnit !== '') {
      const escaped = bareUnit.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      text = text.replace(new RegExp(`^${escaped}\\s+`, 'iu'), '');
    }
  }
  return words(text);
}

function isTermExpiredOn(termEnd: string | null, asOfDate: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}$/u.test(termEnd)) {
    return Number(termEnd) < Number(asOfDate.slice(0, 4));
  }
  const len = Math.min(termEnd.length, asOfDate.length);
  return termEnd.slice(0, len) < asOfDate.slice(0, len);
}

function classifyMuniBitMemberRole(
  member: MuniBitMember,
  role: MuniBitCategoryRole,
  unit: DirectoryUnit,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const cat = role.category ?? '';
  const itemText = role.itemText ?? '';
  const baseTitle = stripTermSuffix(itemText, unit.name);
  const lowerBase = baseTitle.toLowerCase();
  const isVillage = unit.kind === 'village' || /\bvillage$/iu.test(unit.name);
  const isTown = unit.kind === 'township' || unit.kind === 'town' || /\btown$/iu.test(unit.name);

  if (lowerBase === member.name.full.toLowerCase()) {
    return null;
  }

  // Wisconsin municipal boards (Wis. Stat. chs. 60 and 61):
  // - Town: Chair/Chairperson/Chairman and any Supervisor under Town Board / Elected Officials -> Board Supervisor.
  // - Village: President -> President; Trustee and Vice President -> Trustee.
  if (unit.state === 'WI') {
    if (
      STAFF_OR_APPOINTED_TITLE_RE.test(baseTitle) ||
      /^(?:town\s+|village\s+)?clerk$/iu.test(baseTitle)
    ) {
      return null;
    }
    if (isTown) {
      if (/^(?:(?:town\s+)?(?:board\s+)?)?chair(?:man|woman|person)?$/iu.test(baseTitle)) {
        return { officeTitle: 'Board Supervisor', bodyName: 'Town Board', role: 'Chairperson' };
      }
      if (/^(?:(?:town\s+)?(?:board\s+)?)?supervisor$/iu.test(baseTitle)) {
        return { officeTitle: 'Board Supervisor', bodyName: 'Town Board', role: null };
      }
      return null;
    }
    if (isVillage) {
      if (/^(?:village\s+)?president$/iu.test(baseTitle)) {
        return { officeTitle: 'President', bodyName: null, role: 'President' };
      }
      if (
        /^(?:village\s+)?vice\s+president(?:\s*[/&]\s*trustee)?$/iu.test(baseTitle) ||
        /^trustee(?:\s*[/&]\s*(?:village\s+)?vice\s+president)$/iu.test(baseTitle)
      ) {
        return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: 'Vice President' };
      }
      if (/^(?:village\s+)?trustee$/iu.test(baseTitle)) {
        return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: null };
      }
      return null;
    }
  }

  // Exact NY town elected row officers (Town Clerk, Highway Superintendent) when listed in an
  // elected-officials or town-board widget.
  if (isTown) {
    if (/^(?:town\s+)?clerk$/iu.test(baseTitle)) {
      return { officeTitle: 'Town Clerk', bodyName: null, role: null };
    }
    if (
      /^(?:(?:town\s+)?highway\s+superintendent|superintendent\s+of\s+highways)$/iu.test(baseTitle)
    ) {
      return { officeTitle: 'Highway Superintendent', bodyName: null, role: null };
    }
  }

  if (STAFF_OR_APPOINTED_TITLE_RE.test(baseTitle)) {
    return null;
  }

  if (isVillage) {
    if (/^mayor$/iu.test(baseTitle)) {
      return { officeTitle: 'Mayor', bodyName: 'Board of Trustees', role: 'Mayor' };
    }
    if (/^(?:deputy|vice)\s+mayor(?:\s+(?:and\s+)?trustee)?$/iu.test(baseTitle)) {
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: 'Deputy Mayor' };
    }
    if (/^trustee(?:\s+(?:and|&)\s+(?:deputy|vice)\s+mayor)?$/iu.test(baseTitle)) {
      const deputy = /\b(?:deputy|vice)\s+mayor\b/iu.test(baseTitle) ? 'Deputy Mayor' : null;
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: deputy };
    }
    // Portfolio-labeled trustees inside a dedicated Board of Trustees / Trustees category
    // (e.g. Branch village: "Operations", "Roads and Signs"; Naples: "4.2026 to present").
    if (BOARD_ONLY_CATEGORY_RE.test(cat)) {
      if (/^mayor$/iu.test(cat)) {
        return { officeTitle: 'Mayor', bodyName: 'Board of Trustees', role: 'Mayor' };
      }
      if (/\bmayor\b/iu.test(itemText) && !/\b(?:deputy|vice)\s+mayor\b/iu.test(itemText)) {
        return { officeTitle: 'Mayor', bodyName: 'Board of Trustees', role: 'Mayor' };
      }
      return { officeTitle: 'Trustee', bodyName: 'Board of Trustees', role: null };
    }
    return null;
  }

  if (isTown) {
    if (/^(?:town\s+)?supervisor$/iu.test(baseTitle)) {
      return { officeTitle: 'Supervisor', bodyName: 'Town Board', role: 'Supervisor' };
    }
    if (
      /^(?:deputy\s+supervisor|council(?:person|member|man|woman)|board\s+member|town\s+board\s+member|town\s+council(?:person|member|man|woman))$/iu.test(
        baseTitle,
      )
    ) {
      const deputy = /\bdeputy\s+supervisor\b/iu.test(baseTitle) ? 'Deputy Supervisor' : null;
      return { officeTitle: 'Council Member', bodyName: 'Town Board', role: deputy };
    }
    if (/^(?:town\s+)?chair(?:man|woman|person)?$/iu.test(baseTitle)) {
      return { officeTitle: 'Town Board Supervisor', bodyName: 'Town Board', role: 'Chairperson' };
    }
    if (BOARD_ONLY_CATEGORY_RE.test(cat) && baseTitle === '') {
      return { officeTitle: 'Council Member', bodyName: 'Town Board', role: null };
    }
    return null;
  }

  // Generic municipal city / county fallback
  if (/^mayor$/iu.test(baseTitle)) {
    return { officeTitle: 'Mayor', bodyName: 'City Council', role: 'Mayor' };
  }
  if (
    /^(?:(?:deputy|vice)\s+mayor|mayor\s+pro\s+tem(?:pore)?|(?:city\s+)?council\s*(?:member|man|woman|person)|alder(?:man|woman|person)|commissioner|trustee|supervisor)$/iu.test(
      baseTitle,
    )
  ) {
    return { officeTitle: baseTitle, bodyName: cat || 'City Council', role: null };
  }
  return null;
}

export type MuniBitParseOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly today?: string | undefined;
  readonly unit: DirectoryUnit;
  readonly allowedCategories?: readonly string[] | undefined;
};

export type MuniBitDirectoryResult = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedExpired: number;
  readonly skippedRollover: number;
  readonly skippedCategory: number;
  readonly skippedStaff: number;
};

/**
 * Parses one or more MuniBit `/api/public/mwjsPeople` script payloads for a single unit into
 * clean `DirectoryRow` records, enforcing category filtering, staff exclusion, term expiration,
 * the NY Dec 31 supervisor/fire-commissioner rollover guard, and zero-PII cleanup.
 */
export function parseMuniBitDirectoryPayloads(
  payloads: readonly string[],
  options: MuniBitParseOptions,
): MuniBitDirectoryResult {
  if (!IsoDateSchema.safeParse(options.readOn).success) {
    return {
      rows: [],
      droppedContact: 0,
      skippedExpired: 0,
      skippedRollover: 0,
      skippedCategory: 0,
      skippedStaff: 0,
    };
  }
  const today = options.today ?? options.readOn;
  const origin = new URL(options.sourceUrl).origin;
  const allowedSet =
    options.allowedCategories !== undefined && options.allowedCategories.length > 0
      ? new Set(options.allowedCategories.map((c) => words(c).toLowerCase()))
      : null;

  const allMembers: MuniBitMember[] = [];
  for (const payload of payloads) {
    allMembers.push(...parseMuniBitMembers(payload, origin));
  }

  if (isEntireBoardExpired(allMembers, today)) {
    return {
      rows: [],
      droppedContact: 0,
      skippedExpired: allMembers.length,
      skippedRollover: 0,
      skippedCategory: 0,
      skippedStaff: 0,
    };
  }

  const rawRows: DirectoryRow[] = [];
  let skippedExpired = 0;
  let skippedRollover = 0;
  let skippedCategory = 0;
  let skippedStaff = 0;

  for (const member of allMembers) {
    const roles: readonly MuniBitCategoryRole[] =
      member.categoryRoles.length > 0
        ? member.categoryRoles
        : [{ category: member.category, itemText: member.itemText }];

    let matchedAnyCategory = false;
    let classified: {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly role: string | null;
      readonly itemText: string | null;
      readonly category: string | null;
    } | null = null;

    for (const candidate of roles) {
      const cat = candidate.category ?? '';
      if (allowedSet !== null) {
        if (cat === '' || !allowedSet.has(cat.toLowerCase())) continue;
      } else if (cat !== '') {
        if (EXCLUDED_CATEGORY_RE.test(cat) && !GOVERNING_BOARD_CATEGORY_RE.test(cat)) {
          continue;
        }
        if (!GOVERNING_BOARD_CATEGORY_RE.test(cat)) {
          continue;
        }
      }
      matchedAnyCategory = true;
      const resolved = classifyMuniBitMemberRole(member, candidate, options.unit);
      if (resolved !== null) {
        // Prefer Mayor / President / Supervisor over generic board role if a person appears twice
        if (
          classified === null ||
          resolved.officeTitle === 'Mayor' ||
          resolved.officeTitle === 'President' ||
          resolved.officeTitle === 'Supervisor'
        ) {
          classified = {
            ...resolved,
            itemText: candidate.itemText,
            category: candidate.category,
          };
        }
      }
    }

    if (!matchedAnyCategory) {
      skippedCategory += 1;
      continue;
    }
    if (classified === null) {
      skippedStaff += 1;
      continue;
    }
    if (isTermExpiredOn(member.termEnd, today)) {
      skippedExpired += 1;
      continue;
    }
    if (
      isNyDec31RolloverBlocked({
        state: options.unit.state,
        officeTitle: classified.officeTitle,
        readOn: options.readOn,
        today,
        termEnd: member.termEnd,
      }) ||
      isWiApr20RolloverBlocked({
        state: options.unit.state,
        readOn: options.readOn,
        today,
        termEnd: member.termEnd,
      })
    ) {
      skippedRollover += 1;
      continue;
    }

    const quoteParts = [
      member.name.full,
      classified.itemText ?? classified.officeTitle,
      classified.category,
    ].filter((p): p is string => p !== null && p.trim() !== '');

    rawRows.push(
      directoryRow({
        directory: MUNIBIT_DIRECTORY_KEY,
        unit: options.unit,
        officeTitle: classified.officeTitle,
        bodyName: classified.bodyName,
        seat: member.ward,
        holder: member.name,
        role: classified.role,
        termStart: member.termStart,
        termEnd: member.termEnd,
        selection: 'elected',
        unitSite: `${origin}/`,
        bodyPage: options.sourceUrl,
        sourceUrl: options.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: options.readOn,
      }),
    );
  }

  // Deduplicate if the same person appeared in both a Mayor widget and an Elected Officials widget
  // (e.g. Hamilton village lists the Mayor in both widgets, sometimes with term dates only in one).
  const byPerson = new Map<string, DirectoryRow>();
  for (const row of rawRows) {
    const key = `${row.holder?.full.toLowerCase() ?? ''}|${(row.officeTitle ?? '').toLowerCase()}`;
    const existing = byPerson.get(key);
    if (existing === undefined) {
      byPerson.set(key, row);
    } else if (existing.termEnd === null && row.termEnd !== null) {
      byPerson.set(key, row);
    }
  }

  const clean = cleanRows([...byPerson.values()]);
  return {
    rows: clean.rows,
    droppedContact: clean.droppedContact,
    skippedExpired,
    skippedRollover,
    skippedCategory,
    skippedStaff,
  };
}

/**
 * Exact office-title mapper for MuniBit directory rows in `s09-local` (`exactTitles`),
 * ensuring NY town supervisors route to `{unit} Supervisor` (`township-board`), NY town council
 * members route to `{unit} Council` (`city-council`), NY town clerks & highway superintendents
 * route to their exact `township-officer` seats, and NY village mayors & trustees route to
 * `{unit} Mayor` and `{unit} Trustee`.
 */
export function munibitOfficeTitle(unitName: string, officeTitle: string): string | null {
  const cleanUnit = words(unitName);
  const cleanRole = words(officeTitle);
  if (cleanUnit === '' || cleanRole === '') return null;

  if (/\bvillage$/iu.test(cleanUnit)) {
    if (/^mayor$/iu.test(cleanRole)) return `${cleanUnit} Mayor`;
    if (/^(?:village\s+)?president$/iu.test(cleanRole)) return `${cleanUnit} President`;
    if (/^trustee$/iu.test(cleanRole)) return `${cleanUnit} Trustee`;
    return null;
  }
  if (/\btown$/iu.test(cleanUnit)) {
    if (/^(?:town\s+)?supervisor$/iu.test(cleanRole)) return `${cleanUnit} Supervisor`;
    if (/^(?:council\s*member|council(?:person|man|woman)|board\s+member)$/iu.test(cleanRole)) {
      return `${cleanUnit} Council`;
    }
    if (/^(?:town\s+)?board\s+supervisor$/iu.test(cleanRole))
      return `${cleanUnit} Board Supervisor`;
    if (/^(?:town\s+)?clerk$/iu.test(cleanRole)) return `${cleanUnit} Clerk`;
    if (
      /^(?:(?:town\s+)?highway\s+superintendent|superintendent\s+of\s+highways)$/iu.test(cleanRole)
    ) {
      return `${cleanUnit} Superintendent of Highways`;
    }
    return null;
  }
  if (/^mayor$/iu.test(cleanRole)) return `${cleanUnit} Mayor`;
  if (/^council\s*member$/iu.test(cleanRole)) return `${cleanUnit} Council`;
  return null;
}

/**
 * Reads one MuniBit site: fetches the board page HTML, discovers its own-host
 * `/api/public/mwjsPeople?...` script endpoints, fetches each widget script from the unit's own
 * host, and parses elected governing-body members.
 */
export async function readMuniBitSite(
  ctx: RunContext,
  opts: {
    readonly boardPageUrl: string;
    readonly unit: DirectoryUnit;
    readonly allowedCategories?: readonly string[] | undefined;
  },
): Promise<DirectoryRead> {
  const page = await fetchBody(ctx, opts.boardPageUrl, {
    class: 'crawl',
    maxBytes: MAX_PAGE_BYTES,
    state: opts.unit.state,
  });
  if (page.kind !== 'ok') return readFailure(MUNIBIT_DIRECTORY_KEY, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const scriptUrls = extractMuniBitScriptUrls(html, page.finalUrl);
  if (scriptUrls.length === 0) {
    return { kind: 'format', directory: MUNIBIT_DIRECTORY_KEY, url: page.finalUrl };
  }

  const payloads: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  for (const scriptUrl of scriptUrls) {
    // MuniBit widget payloads frequently carry home street addresses and personal phones; stream
    // them strictly in memory (`transientStream: true`) when supported so raw PII never enters
    // the data bucket.
    if (typeof ctx.fetcher.stream === 'function') {
      const chunks: Uint8Array[] = [];
      const streamed = await ctx.fetcher.stream(
        {
          url: scriptUrl,
          class: 'crawl',
          maxBytes: MAX_PAGE_BYTES,
          state: opts.unit.state,
          transientStream: true,
        },
        async (body) => {
          for await (const chunk of body) {
            if (!(chunk instanceof Uint8Array)) return 'abort';
            chunks.push(chunk);
          }
          return 'done';
        },
      );
      if (streamed.kind === 'streamed' && !streamed.aborted && streamed.status === 200) {
        payloads.push(Buffer.concat(chunks).toString('utf8'));
      } else if (streamed.kind === 'challenge' || streamed.kind === 'disallowed') {
        refused.push(scriptUrl);
      } else if (streamed.kind === 'deferred') {
        return { kind: 'deferred', directory: MUNIBIT_DIRECTORY_KEY };
      } else {
        failed.push(scriptUrl);
      }
      continue;
    }

    const script = await fetchBody(ctx, scriptUrl, {
      class: 'crawl',
      maxBytes: MAX_PAGE_BYTES,
      state: opts.unit.state,
    });
    if (script.kind === 'ok') {
      payloads.push(new TextDecoder('utf-8').decode(script.bytes));
    } else if (script.kind === 'refused') {
      refused.push(scriptUrl);
    } else if (script.kind === 'deferred') {
      return { kind: 'deferred', directory: MUNIBIT_DIRECTORY_KEY };
    } else {
      failed.push(scriptUrl);
    }
  }

  if (payloads.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return {
        kind: 'refused',
        directory: MUNIBIT_DIRECTORY_KEY,
        url: refused[0] ?? page.finalUrl,
        status: null,
      };
    }
    return { kind: 'fetch_error', directory: MUNIBIT_DIRECTORY_KEY, url: page.finalUrl };
  }

  const parsed = parseMuniBitDirectoryPayloads(payloads, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    today: ctx.today,
    unit: opts.unit,
    allowedCategories: opts.allowedCategories,
  });
  return {
    kind: 'ok',
    directory: MUNIBIT_DIRECTORY_KEY,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1 + payloads.length, parsed.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
