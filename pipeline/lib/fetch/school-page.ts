// Public Apptegy board and school-committee documents. A registered page can load its own
// document and static presentation assets only, no forms or extra APIs.
export const SCHOOL_ASSETS = [
  'cmsv2-static-cdn-prod.apptegy.net',
  'cmsv2-shared-assets.apptegy.net',
] as const;

export type SchoolPageUrlOptions = {
  /**
   * Explicitly registered district-specific page slugs (e.g. `nrsc` for Nashoba Regional School
   * Committee `/page/nrsc`) whose committee heading and constituent towns are verified separately.
   */
  readonly registeredAliases?: readonly string[];
};

const BOARD_OR_SCHOOL_COMMITTEE_PAGE_RE =
  /(?:^|-)(?:board|boe|school-committee|committee-of-education)(?:-|$)/i;

const DISQUALIFIED_SCHOOL_PATH_RE =
  /archiv|polic|meeting|agenda|minute|former|sub-?committee|(?:advisory|finance|building|budget|curriculum|search|policy|audit|negotiation|facilities|athletic|wellness|safety|parent|student|booster)-committee|committee-(?:meeting|minute|agenda|archiv|polic|calendar|schedule)|portal|staff|election|candidate|foundation|vacan|holiday|news|login|signin|account|student|application|payroll|admin|volunteer|dashboard/i;

const DATED_SCHOOL_PATH_RE = /(?:^|[-/])20\d{2}(?:[-/]\d{2,4})?(?:[-/]|$)/i;
const SCHOOL_YEAR_IN_TEXT_RE = /\b(20\d{2})\s*[-–—/]\s*(?:(20\d{2})|(\d{2}))\b/gu;

function extractSchoolPageSlug(pathname: string): string | null {
  const page = /^\/(?:o\/[a-z0-9_-]+\/)?page\/([a-z0-9_-]+)\/?$/i
    .exec(pathname)?.[1]
    ?.replaceAll('_', '-');
  return page ?? null;
}

/** True when a school board/committee URL path contains a four-digit year segment (e.g. `-2023` or `-2026-27`). */
export function isDatedSchoolPagePath(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return DATED_SCHOOL_PATH_RE.test(u.pathname);
}

/**
 * Verifies that visible page text carries current-year or current-school-year content when a
 * registered district route uses a dated path slug (e.g. Westfield `/page/school-committee-2023`
 * publishing the `2026-27` calendar). Rejects stale archive content from prior school years.
 */
export function hasCurrentSchoolPageContent(text: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(today)) return false;
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const activeStart = month >= 7 ? year : year - 1;
  const activeEnd = activeStart + 1;

  let sawSchoolYear = false;
  let sawActiveSchoolYear = false;
  for (const m of text.matchAll(SCHOOL_YEAR_IN_TEXT_RE)) {
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : Math.floor(start / 100) * 100 + Number(m[3]);
    if (end === start + 1) {
      sawSchoolYear = true;
      if (start === activeStart || start === activeStart + 1) {
        sawActiveSchoolYear = true;
      }
    }
  }
  if (sawActiveSchoolYear) return true;
  if (sawSchoolYear) return false;

  // Accept explicit current-year or next-year calendar/term dates (e.g. 2026 or 2027 on 2026-12-30).
  const years = [...text.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (years.length === 0) return false;
  const maxYear = Math.max(...years);
  return maxYear >= activeStart && maxYear <= activeEnd + 6;
}

export function schoolPageUrl(raw: string, options?: SchoolPageUrlOptions): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (
    u.href !== raw ||
    /[?#]/.test(raw) ||
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    u.port ||
    u.search ||
    u.hash ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(u.hostname) ||
    /\b(?:signin|login|auth|account|admin|localhost|internal)\b/.test(u.hostname)
  )
    return false;
  const page = extractSchoolPageSlug(u.pathname);
  if (!page || DISQUALIFIED_SCHOOL_PATH_RE.test(u.pathname)) return false;

  if (BOARD_OR_SCHOOL_COMMITTEE_PAGE_RE.test(page)) return true;

  const aliases = options?.registeredAliases;
  if (aliases !== undefined && aliases.length > 0) {
    const lowerPage = page.toLowerCase();
    return aliases.some((alias) => alias.trim().replaceAll('_', '-').toLowerCase() === lowerPage);
  }
  return false;
}

export function schoolAsset(raw: string, type: string): boolean {
  if (type !== 'script' && type !== 'stylesheet') return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return (
    u.href === raw &&
    !/[?#]/.test(raw) &&
    SCHOOL_ASSETS.some((h) => u.origin === 'https://' + h) &&
    !u.search &&
    !u.hash &&
    !u.username &&
    !u.password &&
    /^[a-z0-9/_.-]+$/i.test(u.pathname) &&
    u.pathname.endsWith(type === 'script' ? '.js' : '.css')
  );
}
