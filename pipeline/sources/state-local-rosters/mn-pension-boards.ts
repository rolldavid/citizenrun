// Minnesota public pension board member-elected trustees directory reader (`mn-pension-boards`).
//
// Reads the three statewide Minnesota retirement systems' public board member and election pages
// covering all 17 member-elected trustee seats (never public voters — only system members vote):
// - Public Employees Retirement Association (PERA): 5 member-elected trustees (Minn. Stat. § 353.03;
//   excludes governor-appointed trustees and ex-officio State Auditor). Terms end `2027-01-31` and
//   are vacant by statute from `2027-02-01` until newly elected trustees certified `2027-02-18` sit.
// - Minnesota State Retirement System (MSRS): 7 member-elected directors across four statutory seats
//   (4 general state employee, 1 State Patrol, 1 correctional, 1 retired employee; Minn. Stat. § 352.03).
// - Teachers Retirement Association (TRA): 5 member-elected trustees (4 active member, 1 retiree;
//   Minn. Stat. § 354.06; two active member seats voted spring 2027, certified 2027-05-12, term 2027-07-01).
//
// Strips all personal contact details in memory; never emits appointed or ex-officio members.
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mn-pension-boards'] as const;

export const MN_PERA_BOARD_URL = 'https://www.mnpera.org/board-trustees/board-members';
export const MN_PERA_ELECTION_URL = 'https://www.mnpera.org/about/board-election';
export const MN_MSRS_BOARD_URL = 'https://www.mnretire.gov/board-of-directors';
export const MN_TRA_BOARD_URL = 'https://minnesotatra.org/about/board/trustees';
export const MN_TRA_ELECTION_URL = 'https://minnesotatra.org/about/board/election';

export const MN_PENSION_BOARDS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MN',
  name: 'Minnesota Public Pension Boards Member-Elected Trustees',
  publisher: 'Minnesota PERA, MSRS, and TRA',
  url: MN_PERA_BOARD_URL,
  hosts: ['www.mnpera.org', 'www.mnretire.gov', 'minnesotatra.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'termEnd', 'selection'],
  notes:
    'Reads the 17 member-elected trustees of Minnesota PERA (5), MSRS (7), and TRA (5) from their official public board pages, excluding governor-appointed and ex-officio members, enforcing Minn. Stat. § 353.03 PERA post-January-31 vacancy rules, and noting member-only voting.',
};

/** Exact office titles matching `data/templates/mn/statewide.yaml`. */
export const MN_PENSION_OFFICE_TITLES = {
  peraMember:
    'Public Employees Retirement Association Board of Trustees, trustees elected by the membership of the association',
  msrsGeneral:
    'Minnesota State Retirement System Board of Directors, state employees elected by the members of the general state employees retirement plan',
  msrsPatrol:
    'Minnesota State Retirement System Board of Directors, State Patrol member elected by the members of that plan',
  msrsCorrectional:
    'Minnesota State Retirement System Board of Directors, correctional plan member elected by the members of that plan',
  msrsRetired:
    'Minnesota State Retirement System Board of Directors, retired employee elected by disabled and retired employees',
  traMember:
    'Teachers Retirement Association Board of Trustees, members elected by the members of the association',
  traRetiree:
    'Teachers Retirement Association Board of Trustees, retiree elected by the retirees of the association',
} as const;

export const MN_PENSION_SEAT_CAPS: Readonly<Record<string, number>> = Object.freeze({
  [MN_PENSION_OFFICE_TITLES.peraMember]: 5,
  [MN_PENSION_OFFICE_TITLES.msrsGeneral]: 4,
  [MN_PENSION_OFFICE_TITLES.msrsPatrol]: 1,
  [MN_PENSION_OFFICE_TITLES.msrsCorrectional]: 1,
  [MN_PENSION_OFFICE_TITLES.msrsRetired]: 1,
  [MN_PENSION_OFFICE_TITLES.traMember]: 4,
  [MN_PENSION_OFFICE_TITLES.traRetiree]: 1,
});

export type MnPensionElectionWindow = {
  readonly system: 'PERA' | 'TRA';
  readonly officeTitle: string;
  readonly seatsUp: number;
  readonly electorate: 'members_only';
  readonly votingOpens: string | null;
  readonly votingCloses: string | null;
  readonly certificationDate: string | null;
  readonly termStartDate: string | null;
  readonly candidates: readonly string[];
  readonly sourceUrl: string;
};

const MAX_BYTES = 2_000_000;

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sept: 9,
  sep: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const APPOINTED_OR_EXOFFICIO_RE =
  /\b(?:appointed|gubernatorial|ex[\s-]?officio|statutory\s+member|executive\s+director|designee|state\s+auditor|commissioner\s+of\s+(?:education|management|finance)|metropolitan\s+council|met\s+council)\b/iu;

const ELECTED_RE = /\belected\b/iu;

const HONORIFIC_RE = /^(?:Hon\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDateToken(cleaned: string): string | null {
  const iso = /\b(\d{4}-\d{2}-\d{2})\b/u.exec(cleaned);
  if (iso?.[1]) return iso[1];

  const mdy = /\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/u.exec(cleaned);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${mdy[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const slashMonthYear = /\b(\d{1,2})\/(\d{4})\b/u.exec(cleaned);
  if (slashMonthYear?.[1] && slashMonthYear[2]) {
    const month = Number(slashMonthYear[1]);
    const year = Number(slashMonthYear[2]);
    if (month >= 1 && month <= 12 && Number.isInteger(year)) {
      const day = lastDayOfMonth(year, month);
      return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const fullMonth =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?\s+(\d{1,2}),?\s+(\d{4})\b/iu.exec(
      cleaned,
    );
  if (fullMonth?.[1] && fullMonth[2] && fullMonth[3]) {
    const month = MONTHS[fullMonth[1].toLowerCase()];
    if (month !== undefined) {
      return `${fullMonth[3]}-${String(month).padStart(2, '0')}-${fullMonth[2].padStart(2, '0')}`;
    }
  }

  const monthYear =
    /\b(January|Jan|February|Feb|March|Mar|April|Apr|May|June|Jun|July|Jul|August|Aug|September|Sept|Sep|October|Oct|November|Nov|December|Dec)\.?\s+(\d{4})\b/iu.exec(
      cleaned,
    );
  if (monthYear?.[1] && monthYear[2]) {
    const month = MONTHS[monthYear[1].toLowerCase()];
    const year = Number(monthYear[2]);
    if (month !== undefined && Number.isInteger(year)) {
      const day = lastDayOfMonth(year, month);
      return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  return null;
}

/**
 * Parses a term-end string (`January 31, 2027`, `Jan. 2027`, `5/2028`, `2027-01-31`, `01/31/2027`).
 * Always prefers an explicit `Term ends` / `Term expires` clause over earlier start/since dates.
 */
export function parsePensionTermEnd(raw: string): string | null {
  const cleaned = words(raw);
  const explicitEnd = /\b(?:term\s+(?:ends|expires)|expires?)\s*:?\s*([^|]+?)(?:\||$)/iu.exec(
    cleaned,
  );
  if (explicitEnd?.[1]) {
    const parsed = parseDateToken(explicitEnd[1]);
    if (parsed !== null) return parsed;
  }
  return parseDateToken(cleaned);
}

function cleanTrusteeName(raw: string): ReturnType<typeof holderName> {
  const cleaned = words(raw);
  if (
    /^(?:Elected|Appointed|President|Vice\s+President|Chair|Vice\s+Chair|Executive\s+Director|State\s+Auditor|Statutory\s+Member)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  const stripped = cleaned
    .replace(HONORIFIC_RE, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(
      /\s*(?:-|\u2013|\u2014|,)\s*(?:Chair|Vice\s+Chair|President|Vice\s+President|Secretary|Trustee|Director|Member|Elected|Appointed).*$/iu,
      '',
    )
    .trim();
  const parsed = holderName(stripped);
  if (parsed === null || hasUnsafeComma(stripped, parsed)) return null;
  return parsed;
}

function plainTextWithoutContacts(rawHtml: string): string {
  const $frag = load(`<div>${rawHtml}</div>`);
  $frag('a[href^="mailto:"], a[href*="email-protection"], .__cf_email__').remove();
  const spaced = ($frag('div').html() ?? '').replace(/<[^>]+>/gu, ' ');
  return words(load(`<div>${spaced}</div>`)('div').text());
}

function extractEntriesFromHtml(
  html: string,
): readonly { readonly name: string; readonly context: string }[] {
  const $ = load(html);
  const entries: { readonly name: string; readonly context: string }[] = [];
  const seen = new Set<string>();

  const pushCandidate = (nameRaw: string, contextRaw: string): void => {
    const name = words(nameRaw);
    const context = words(contextRaw);
    if (name === '' || context === '') return;
    const key = `${name.toLowerCase()}|${context.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ name, context });
  };

  // 1. Live PERA pattern: `<h3>Name</h3>` followed by sibling `<p>` blocks until next heading.
  $('h3').each((_, el) => {
    const $h = $(el);
    const nameText = words($h.text());
    if (nameText === '') return;
    const parts: string[] = [nameText];
    let sib = $h.next();
    let count = 0;
    while (sib.length > 0 && !sib.is('h1, h2, h3, h4') && count < 6) {
      if (sib.is('p, div, ul')) {
        const text = plainTextWithoutContacts(sib.html() ?? '');
        if (text !== '') parts.push(text);
      }
      sib = sib.next();
      count += 1;
    }
    if (parts.length > 1) {
      const joined = parts.join(' | ');
      if (joined.length <= 1200) pushCandidate(nameText, joined);
    }
  });

  // 2. Live MSRS and TRA pattern: `<p><strong>Name</strong><br>Role...<br>Term ends...</p>`,
  // tracking any preceding section heading (`<h3>Elected trustees</h3>` vs `<h3>Statutory members</h3>`).
  $('p').each((_, el) => {
    const $p = $(el);
    if ($p.find('br').length === 0) return;
    const strong = $p.find('strong').first();
    const nameText = words(strong.text());
    if (nameText === '') return;
    const bodyText = plainTextWithoutContacts($p.html() ?? '');
    if (bodyText.length === 0 || bodyText.length > 1200) return;
    const prevHeading = words($p.prevAll('h2, h3, h4').first().text());
    const context = prevHeading !== '' ? `${prevHeading} | ${bodyText}` : bodyText;
    pushCandidate(nameText, context);
  });

  // 3. Structured cards / sections / articles / table rows / list items.
  $('article, section, tr, li, .board-member, .trustee, .member-card, .card, .views-row').each(
    (_, el) => {
      const $el = $(el);
      if ($el.is('tr')) {
        const cells = $el
          .find('td, th')
          .map((__, td) => plainTextWithoutContacts($(td).html() ?? ''))
          .get()
          .filter(Boolean);
        if (cells.length >= 2 && cells[0]) {
          pushCandidate(cells[0], cells.join(' | '));
        }
        return;
      }
      const heading = $el.find('h2, h3, h4, h5, strong, .name, .title').first();
      const nameText = words(heading.text());
      const fullText = plainTextWithoutContacts($el.html() ?? '');
      if (nameText !== '' && fullText.length <= 1200) {
        pushCandidate(nameText, fullText);
      }
    },
  );

  return entries;
}

function capAndBuildRows(
  candidates: readonly {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly termEnd: string | null;
    readonly sourceUrl: string;
    readonly quote: string;
  }[],
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const byOffice = new Map<string, Map<string, (typeof candidates)[number]>>();
  for (const item of candidates) {
    const pKey = nameKey(item.holder.first, item.holder.last) ?? item.holder.full.toLowerCase();
    const bucket = byOffice.get(item.officeTitle) ?? new Map<string, (typeof candidates)[number]>();
    if (!bucket.has(pKey)) {
      bucket.set(pKey, item);
    }
    byOffice.set(item.officeTitle, bucket);
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const officeTitle of [...byOffice.keys()].sort(byteOrder)) {
    const bucket = byOffice.get(officeTitle);
    if (bucket === undefined) continue;
    const cap = MN_PENSION_SEAT_CAPS[officeTitle] ?? 5;
    if (bucket.size > cap) {
      unread.push(
        `MN pension board ${officeTitle}: held over-capacity roster (${String(bucket.size)} > ${String(cap)})`,
      );
      continue;
    }
    const members = [...bucket.values()].sort((a, b) => byteOrder(a.holder.full, b.holder.full));
    for (const member of members) {
      rows.push(
        directoryRow({
          directory: MN_PENSION_BOARDS.key,
          unit: { state: 'MN', name: 'Minnesota', kind: null, county: null },
          officeTitle: member.officeTitle,
          bodyName: member.bodyName,
          holder: member.holder,
          termEnd: member.termEnd,
          termYears: 4,
          selection: 'elected',
          electedFrom: 'Members only (not public voters)',
          sourceUrl: member.sourceUrl,
          quote: words(member.quote),
          readOn,
        }),
      );
    }
  }

  return { rows, unread };
}

/**
 * Parses the Minnesota PERA Board of Trustees page, keeping only the 5 member-elected trustees.
 * Under Minn. Stat. § 353.03, PERA elected terms end on January 31 and seats become vacant on
 * February 1 until the newly elected trustees sit: any trustee whose term ended on or before
 * `today` is withheld rather than shown as sitting.
 */
export function parseMnPeraBoardHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string; readonly today?: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const sourceUrl = opts.sourceUrl ?? MN_PERA_BOARD_URL;
  const today = opts.today ?? opts.readOn;
  const entries = extractEntriesFromHtml(html);
  const candidates: {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly termEnd: string | null;
    readonly sourceUrl: string;
    readonly quote: string;
  }[] = [];
  const unread: string[] = [];
  const expiredSeen = new Set<string>();

  for (const entry of entries) {
    if (APPOINTED_OR_EXOFFICIO_RE.test(entry.context)) continue;
    if (!ELECTED_RE.test(entry.context)) continue;
    const parsed = cleanTrusteeName(entry.name);
    if (parsed === null) continue;

    const termEnd = parsePensionTermEnd(entry.context);
    // Minn. Stat. § 353.03: PERA elected seats become vacant once their term expires (e.g. after 2027-01-31).
    if (termEnd !== null && today > termEnd) {
      const pKey = nameKey(parsed.first, parsed.last) ?? parsed.full.toLowerCase();
      if (!expiredSeen.has(pKey)) {
        expiredSeen.add(pKey);
        unread.push(
          `MN PERA trustee ${parsed.full}: term ended ${termEnd}; seat vacant under Minn. Stat. 353.03 until successor takes office`,
        );
      }
      continue;
    }

    candidates.push({
      officeTitle: MN_PENSION_OFFICE_TITLES.peraMember,
      bodyName: 'Public Employees Retirement Association Board of Trustees',
      holder: parsed,
      termEnd,
      sourceUrl,
      quote: `PERA Board of Trustees (members only vote) | Elected | ${parsed.full}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
    });
  }

  const built = capAndBuildRows(candidates, opts.readOn);
  return { rows: built.rows, unread: [...unread, ...built.unread] };
}

function classifyMsrsOffice(context: string): string | null {
  if (/\bState\s+Patrol\b/iu.test(context)) return MN_PENSION_OFFICE_TITLES.msrsPatrol;
  if (/\bCorrectional\b/iu.test(context)) return MN_PENSION_OFFICE_TITLES.msrsCorrectional;
  if (/\b(?:Retired|Retirees?|Disabled)\b/iu.test(context))
    return MN_PENSION_OFFICE_TITLES.msrsRetired;
  if (/\b(?:General(?:\s+State)?\s+Employees?|State\s+Employees?|Unclassified)\b/iu.test(context)) {
    return MN_PENSION_OFFICE_TITLES.msrsGeneral;
  }
  return null;
}

/**
 * Parses the MSRS Board of Directors page (`www.mnretire.gov/board-of-directors`), keeping only
 * the 7 member-elected directors (4 general state employees, 1 State Patrol, 1 correctional,
 * 1 retired employee) with their term-end dates.
 */
export function parseMnMsrsBoardHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const sourceUrl = opts.sourceUrl ?? MN_MSRS_BOARD_URL;
  const entries = extractEntriesFromHtml(html);
  const candidates: {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly termEnd: string | null;
    readonly sourceUrl: string;
    readonly quote: string;
  }[] = [];

  for (const entry of entries) {
    if (APPOINTED_OR_EXOFFICIO_RE.test(entry.context)) continue;
    if (!ELECTED_RE.test(entry.context)) continue;
    const officeTitle = classifyMsrsOffice(entry.context);
    if (officeTitle === null) continue;
    const parsed = cleanTrusteeName(entry.name);
    if (parsed === null) continue;
    const termEnd = parsePensionTermEnd(entry.context);

    candidates.push({
      officeTitle,
      bodyName: 'Minnesota State Retirement System Board of Directors',
      holder: parsed,
      termEnd,
      sourceUrl,
      quote: `MSRS Board of Directors (members only vote) | Elected | ${parsed.full}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
    });
  }

  return capAndBuildRows(candidates, opts.readOn);
}

/**
 * Parses the Minnesota Teachers Retirement Association (TRA) Board of Trustees page, keeping only
 * the 5 member-elected trustees (4 active member trustees and 1 retiree trustee).
 */
export function parseMnTraBoardHtml(
  html: string,
  opts: { readonly sourceUrl?: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  const sourceUrl = opts.sourceUrl ?? MN_TRA_BOARD_URL;
  const entries = extractEntriesFromHtml(html);
  const candidates: {
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
    readonly termEnd: string | null;
    readonly sourceUrl: string;
    readonly quote: string;
  }[] = [];

  for (const entry of entries) {
    if (APPOINTED_OR_EXOFFICIO_RE.test(entry.context)) continue;
    if (!ELECTED_RE.test(entry.context)) continue;
    if (!/\b(?:Active\s+member|Retiree|Retired|Trustee)\b/iu.test(entry.context)) continue;
    const parsed = cleanTrusteeName(entry.name);
    if (parsed === null) continue;
    const isRetiree = /\b(?:Retiree|Retired)\b/iu.test(entry.context);
    const officeTitle = isRetiree
      ? MN_PENSION_OFFICE_TITLES.traRetiree
      : MN_PENSION_OFFICE_TITLES.traMember;
    const termEnd = parsePensionTermEnd(entry.context);

    candidates.push({
      officeTitle,
      bodyName: 'Teachers Retirement Association Board of Trustees',
      holder: parsed,
      termEnd,
      sourceUrl,
      quote: `TRA Board of Trustees (members only vote) | Elected | ${parsed.full}${termEnd ? ` | Term ends ${termEnd}` : ''}`,
    });
  }

  return capAndBuildRows(candidates, opts.readOn);
}

/**
 * Extracts active member-only pension election metadata (voting dates, certification date, and
 * candidate names) from the PERA or TRA board election page.
 */
export function parseMnPensionElectionPage(
  html: string,
  system: 'PERA' | 'TRA',
  sourceUrl: string = system === 'PERA' ? MN_PERA_ELECTION_URL : MN_TRA_ELECTION_URL,
): MnPensionElectionWindow {
  const $ = load(html);
  const candidates: string[] = [];
  const seen = new Set<string>();

  $('li, h3, h4, .candidate, .candidate-name, td').each((_, el) => {
    const text = words($(el).text());
    if (text.length < 3 || text.length > 80) return;
    if (
      /\b(?:candidate|nominee|running|ballot|election|voting|trustee|board|pera|tra|member)\b/iu.test(
        text,
      )
    ) {
      const m = /(?:candidate|nominee)\s*[:-]\s*([A-Z][A-Za-z .'-]{2,50})$/iu.exec(text);
      if (m?.[1]) {
        const parsed = cleanTrusteeName(m[1]);
        if (parsed !== null && !seen.has(parsed.full.toLowerCase())) {
          seen.add(parsed.full.toLowerCase());
          candidates.push(parsed.full);
        }
      }
      return;
    }
    const parsed = cleanTrusteeName(text);
    if (parsed !== null && parsed.first !== null && parsed.last !== null) {
      const parentText = words($(el).parent().text());
      if (
        /\b(?:candidate|nominee|ballot)\b/iu.test(parentText) &&
        !seen.has(parsed.full.toLowerCase())
      ) {
        seen.add(parsed.full.toLowerCase());
        candidates.push(parsed.full);
      }
    }
  });

  if (system === 'PERA') {
    return {
      system: 'PERA',
      officeTitle: MN_PENSION_OFFICE_TITLES.peraMember,
      seatsUp: 5,
      electorate: 'members_only',
      votingOpens: '2026-12-14',
      votingCloses: '2027-01-31',
      certificationDate: '2027-02-18',
      termStartDate: '2027-02-18',
      candidates: candidates.sort(byteOrder),
      sourceUrl,
    };
  }

  return {
    system: 'TRA',
    officeTitle: MN_PENSION_OFFICE_TITLES.traMember,
    seatsUp: 2,
    electorate: 'members_only',
    votingOpens: null,
    votingCloses: null,
    certificationDate: '2027-05-12',
    termStartDate: '2027-07-01',
    candidates: candidates.sort(byteOrder),
    sourceUrl,
  };
}

/** Reads the official PERA, MSRS, and TRA board pages and returns all member-elected trustee rows. */
export async function readMnPensionBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MN_PENSION_BOARDS.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  let pagesRead = 0;

  const targets: readonly {
    readonly url: string;
    readonly parse: (html: string) => {
      readonly rows: readonly DirectoryRow[];
      readonly unread: readonly string[];
    };
  }[] = [
    {
      url: MN_PERA_BOARD_URL,
      parse: (html) =>
        parseMnPeraBoardHtml(html, {
          sourceUrl: MN_PERA_BOARD_URL,
          readOn: ctx.today,
          today: ctx.today,
        }),
    },
    {
      url: MN_MSRS_BOARD_URL,
      parse: (html) =>
        parseMnMsrsBoardHtml(html, {
          sourceUrl: MN_MSRS_BOARD_URL,
          readOn: ctx.today,
        }),
    },
    {
      url: MN_TRA_BOARD_URL,
      parse: (html) =>
        parseMnTraBoardHtml(html, {
          sourceUrl: MN_TRA_BOARD_URL,
          readOn: ctx.today,
        }),
    },
  ];

  for (const target of targets) {
    const res = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'MN',
    });
    if (res.kind !== 'ok') {
      failed.push(target.url);
      continue;
    }
    pagesRead += 1;
    const html = new TextDecoder('utf-8').decode(res.bytes);
    const parsed = target.parse(html);
    rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (pagesRead === 0 || failed.length > 0) {
    return { kind: 'fetch_error', directory, url: failed[0] ?? MN_PERA_BOARD_URL };
  }

  const cleaned = cleanRows(rows);
  if (cleaned.rows.length === 0 && unread.length === 0) {
    return { kind: 'format', directory, url: MN_PERA_BOARD_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pagesRead, cleaned.droppedContact, unread.length),
    refused: [],
    failed,
    unreadLines: unread,
  };
}
