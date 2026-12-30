// Ohio Judicial Conference's current directory and its change bulletin.
// Read public role fields only. Diff update notices entry by entry, preserve seated judges when
// one bench seat reads Vacant TBD, hold only colliding judge rows on cross-court same-name matches,
// accept numbered/division court titles, and support combined divisions (P2, DR2, P3).
import { createHash } from 'node:crypto';
import { IsoDateSchema, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export const OH_COURTS = {
  key: 'oh-judicial-conference',
  url: 'https://www.ohiojudges.org/directory/ojc-directory/',
  updates: 'https://www.ohiojudges.org/directory/2026-directory-updates/',
};

export const OH_UPDATES_STATE_KEY = 'pipeline-state/local-rosters/OH/oh-courts-updates.json';

const OhUpdatesSnapshotSchema = z.strictObject({
  checked_on: IsoDateSchema,
  entry_hashes: z.array(z.string().regex(/^[0-9a-f]{64}$/u)).max(5000),
});

// Statutory judicial election cycles and term starts matching data/templates/oh/courts.yaml:
// - County courts (CC): 2022/2028 and 2024/2030 cycles (R.C. 1907.13(C)), next turnover 2029-01-01.
// - Municipal courts (MC): odd-year elections only (R.C. 1901.07(A), 1901.08), next turnover 2028-01-01.
// - Probate divisions (P1, P2; R.C. 2101.02): 2026 cycle statewide, terms start February 9, 2027.
// - Courts of Appeals (CA, R.C. 2501.02(B)) and other Common Pleas divisions (CP1-CP5, DR1, DR2,
//   J1, P3; R.C. 2301.02/.03): election cycles and term-start dates vary by office (many are
//   mid-term or mixed across staggered seats), so the directory stays open through 2028-12-31 and
//   per-office 2027 handovers are evaluated during placement.
function ohCodeStop(code: string): string | null {
  if (code === 'CC') return '2029-01-01';
  if (code === 'MC') return '2028-01-01';
  if (code === 'P1' || code === 'P2') return '2027-02-09';
  if (/^(?:CA|CP[1-5]|DR[12]|J1|P3)$/.test(code)) return '2029-01-01';
  return null;
}

export function ohCodeTermEnd(code: string): string | null {
  if (code === 'CC') return '2028-12-31';
  if (code === 'MC') return '2027-12-31';
  if (code === 'P1' || code === 'P2') return '2027-02-08';
  return null;
}

export function ohCourtPeriod(day: string, code?: string): boolean {
  if (day < '2026-12-21') return false;
  if (code === undefined) return day < '2029-01-01';
  const stop = ohCodeStop(code);
  return stop !== null && day < stop;
}

/** Active judicial term window plus the 60-day post-term-end hold window. */
export function ohCourtHoldPeriod(day: string, code?: string, holdDays = 60): boolean {
  if (ohCourtPeriod(day, code)) return true;
  if (day < '2026-12-21') return false;
  const stop = code === undefined ? '2029-01-01' : ohCodeStop(code);
  if (stop === null) return false;
  const termEnd = code === undefined ? '2028-12-31' : (ohCodeTermEnd(code) ?? '2028-12-31');
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}

const reviewed = {
  directory: '9f1824e0e796bda88eec4e4817c0c45839e68f7f6032c6375d34dd1cf60bc3d9',
  changes: 'b3a79926e1015e3d3c872fc9df59731740d37a7b027ebd349591247eefcbfd28',
};

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// The December 9 and 15 updates describe transfers to other courts,
// retirements and future terms. Hold every involved court as a unit.
const transition = new Set([
  'Warren County Court',
  'Warren Co. Common Pleas Court',
  'Vinton County Court',
  'Vinton Co. Probate/Juvenile Court',
]);

const OH_COURT_TITLE_RE =
  /^[A-Za-z0-9][A-Za-z0-9 .,#&/'-]*\b(?:Court|Division|District|Area)\b[A-Za-z0-9 .,#&/'-]*$/u;
const OH_COURT_CODE_RE = /^(?:CA|MC|CC|CP[1-5]|J1|DR[12]|P[1-3])$/u;
const OH_VACANT_NAME_RE =
  /^(?:hon\.\s+)?(?:vacant(?:\s*[-–—:,]?\s*tbd)?|vacancy(?:\s*[-–—:,]?\s*tbd)?|tbd)$/iu;

/** True when a directory row explicitly marks an open/vacant judicial seat (e.g. `Vacant TBD`). */
export function isOhVacantName(raw: string): boolean {
  return OH_VACANT_NAME_RE.test(words(raw));
}

function validOhCourtMeta(county: string, court: string, code: string, day: string): boolean {
  return (
    ohCourtHoldPeriod(day) &&
    !transition.has(court) &&
    /^[A-Za-z]+(?: [A-Za-z]+)* County$/u.test(county) &&
    OH_COURT_TITLE_RE.test(court) &&
    OH_COURT_CODE_RE.test(code)
  );
}

export function ohVacant(
  county: string,
  court: string,
  code: string,
  rawName: string,
  day: string,
) {
  const cleaned = words(rawName);
  if (!validOhCourtMeta(county, court, code, day) || !isOhVacantName(cleaned)) return null;
  const row = directoryRow({
    directory: OH_COURTS.key,
    unit: { state: 'OH', kind: 'county', name: county, county: null },
    officeTitle: court,
    role: code,
    holder: null,
    vacant: true,
    readOn: day,
    sourceUrl: OH_COURTS.url,
    quote: cleaned + ' … ' + court + ' … ' + county + ' … ' + code,
  });
  return rowCarriesContact(row) ? null : row;
}

export function ohJudge(county: string, court: string, code: string, full: string, day: string) {
  if (!validOhCourtMeta(county, court, code, day)) return null;
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    !nameKey(p.first, p.last) ||
    !/^[\p{L} .’'"“”()-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V|VI))?$/iu.test(full) ||
    /\b(?:elect|vacan\w*|senior|retir\w*|deceased|assigned|temporary|interim|acting|former|magistrate|appointed|resigned|judge|chief|honorable|court|unknown|pending|contact|office|assistant|staff|tbd)\b/iu.test(
      full,
    )
  )
    return null;
  const row = directoryRow({
    directory: OH_COURTS.key,
    unit: { state: 'OH', kind: 'county', name: county, county: null },
    officeTitle: court,
    role: code,
    holder: p,
    readOn: day,
    sourceUrl: OH_COURTS.url,
    quote: 'Hon. ' + full + ' … ' + court + ' … ' + county + ' … ' + code,
  });
  return rowCarriesContact(row) ? null : row;
}

export type OhUpdateEntry = {
  readonly heading: string;
  readonly body: string;
  readonly text: string;
  readonly hash: string;
};

const OH_UPDATE_HEADING_PREFIX_RE = /^Page\s+\d+\b/iu;

/**
 * Extracts the directory-updates page URL dynamically from the OJC directory HTML rather than
 * hardcoding a year, falling back to `OH_COURTS.updates` when no matching link is present.
 */
export function extractOhUpdatesUrl(html: string, baseUrl = OH_COURTS.url): string {
  const $ = load(html);
  const candidates: { readonly year: number; readonly url: string }[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? '';
    if (href === '') return;
    const text = words($(el).text());
    if (!/directory[-_\s]*updates/iu.test(`${href} ${text}`)) return;
    try {
      const resolved = new URL(href, baseUrl);
      if (resolved.hostname.toLowerCase() !== 'www.ohiojudges.org') return;
      const yearMatch = /\b(20\d{2})\b/u.exec(`${resolved.pathname} ${text}`);
      candidates.push({
        year: yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : 0,
        url: resolved.toString(),
      });
    } catch {
      // ignore invalid URLs
    }
  });
  candidates.sort((a, b) => b.year - a.year || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  return candidates[0]?.url ?? OH_COURTS.updates;
}

/**
 * Parses the OJC directory-updates page into discrete entries (each heading with Page/court plus
 * its body text) so diffs hold ONLY courts named in new entries.
 */
export function parseOhUpdateEntries(updatesHtml: string): readonly OhUpdateEntry[] {
  const u = load(updatesHtml);
  const container = u('main, article, .entry-content').first();
  const nodes = (
    container.length > 0
      ? container.find('h2, h3, h4, h5, h6, p, li')
      : u('h2, h3, h4, h5, h6, p, li')
  ).toArray();

  const hasStructuredHeadings = nodes.some((el) => {
    const tag = el.tagName.toLowerCase();
    if (/^h[2-6]$/u.test(tag)) return words(u(el).text()) !== '';
    const txt = words(u(el).text());
    if (OH_UPDATE_HEADING_PREFIX_RE.test(txt)) return true;
    const strong = words(u(el).children('strong, b').first().text());
    return strong !== '' && OH_UPDATE_HEADING_PREFIX_RE.test(strong);
  });

  const makeEntry = (heading: string, body: string): OhUpdateEntry => {
    const h = words(heading);
    const b = words(body);
    const text = words(`${h} ${b}`);
    return { heading: h, body: b, text, hash: digest(text) };
  };

  if (!hasStructuredHeadings) {
    return nodes
      .map((el) => words(u(el).text()))
      .filter(Boolean)
      .map((text) => makeEntry('', text));
  }

  const entries: OhUpdateEntry[] = [];
  let currentHeading = '';
  let currentBody: string[] = [];

  const flush = (): void => {
    const body = words(currentBody.join(' '));
    if (currentHeading !== '' || body !== '') {
      entries.push(makeEntry(currentHeading, body));
    }
    currentHeading = '';
    currentBody = [];
  };

  for (const el of nodes) {
    const tag = el.tagName.toLowerCase();
    const txt = words(u(el).text());
    if (txt === '') continue;

    if (/^h[2-6]$/u.test(tag)) {
      flush();
      currentHeading = txt;
      continue;
    }

    const firstStrong = words(u(el).children('strong, b').first().text());
    if (firstStrong !== '' && OH_UPDATE_HEADING_PREFIX_RE.test(firstStrong)) {
      flush();
      currentHeading = firstStrong;
      const remainder = words(txt.slice(firstStrong.length).replace(/^[:–—\-\s]+/u, ''));
      if (remainder !== '') currentBody.push(remainder);
      continue;
    }

    if (OH_UPDATE_HEADING_PREFIX_RE.test(txt)) {
      flush();
      const splitIdx = txt.search(/\s*[:–—]\s+/u);
      if (splitIdx !== -1) {
        currentHeading = words(txt.slice(0, splitIdx));
        const remainder = words(txt.slice(splitIdx).replace(/^[:–—\s]+/u, ''));
        if (remainder !== '') currentBody.push(remainder);
      } else {
        currentHeading = txt;
      }
      continue;
    }

    currentBody.push(txt);
  }
  flush();
  return entries;
}

/** Returns only the update entries whose hash is absent from `previousHashes`. */
export function diffOhUpdateEntries(
  entries: readonly OhUpdateEntry[],
  previousHashes: ReadonlySet<string>,
): readonly OhUpdateEntry[] {
  return entries.filter((entry) => !previousHashes.has(entry.hash));
}

function normalizeOhCourtPhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/\bco\.\b/gu, 'county')
    .replace(/\bdom\.\s*rel\.\b/gu, 'domestic relations')
    .replace(/\s*&\s*|\s+and\s+|\s*\/\s*/gu, '/')
    .replace(/\s*[-–—]\s*/gu, ' ')
    .replace(/[.,]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function courtMatchVariants(court: string): readonly string[] {
  const variants = new Set<string>();
  const add = (value: string): void => {
    const norm = normalizeOhCourtPhrase(value);
    if (norm.length >= 6) variants.add(norm);
  };
  add(court);
  add(court.replace(/\s+court$/iu, ''));
  const district = court.replace(/\s+court\s+of\s+appeals$/iu, '');
  if (district !== court) add(district);
  return [...variants];
}

function courtsHeldByNewEntries(
  newEntries: readonly OhUpdateEntry[],
  facts: readonly (readonly string[])[],
): ReadonlySet<string> {
  const held = new Set<string>();
  if (newEntries.length === 0) return held;

  const uniqueCourts = new Map<
    string,
    { readonly county: string; readonly variants: readonly string[] }
  >();
  for (const [, court = '', county = ''] of facts) {
    if (court === '' || uniqueCourts.has(court)) continue;
    uniqueCourts.set(court, { county, variants: courtMatchVariants(court) });
  }

  for (const entry of newEntries) {
    const normEntry = normalizeOhCourtPhrase(entry.text);
    if (normEntry === '') continue;

    // 1. Hold every specific court named anywhere in the entry (handles entries naming two courts:
    //    both the old court and the new court on transfers!).
    const matchedCounties = new Set<string>();
    for (const [court, meta] of uniqueCourts) {
      if (meta.variants.some((v) => normEntry.includes(v))) {
        held.add(court);
        matchedCounties.add(meta.county.toLowerCase());
      }
    }

    // 2. If the entry mentions a county name without naming any specific court division in that
    //    county, fall back to holding that county's courts.
    for (const [court, meta] of uniqueCourts) {
      const countyLow = meta.county.toLowerCase();
      if (countyLow === '' || matchedCounties.has(countyLow)) continue;
      if (normEntry.includes(countyLow)) {
        held.add(court);
      }
    }
  }
  return held;
}

export type OhCourtExpected = {
  readonly directory: string;
  readonly changes: string;
  /** Entry hashes (from `parseOhUpdateEntries`) seen on the previous read for entry-by-entry diffing. */
  readonly previousEntryHashes?: readonly string[] | undefined;
};

export function ohCourtRows(
  html: string,
  updates: string | null,
  day: string,
  expected: OhCourtExpected = reviewed,
) {
  const $ = load(html);
  const table = $('table'),
    tr = table.find('tr').toArray();
  if (
    !ohCourtHoldPeriod(day) ||
    table.length !== 1 ||
    !tr.length ||
    table.find('[hidden],[aria-hidden=true]').length
  )
    return null;

  let changes: string[] = [];
  let currentEntries: readonly OhUpdateEntry[] = [];
  if (updates !== null) {
    const u = load(updates);
    changes = u('p')
      .toArray()
      .map((e) => words(u(e).text()))
      .filter(Boolean);
    currentEntries = parseOhUpdateEntries(updates);
    if (currentEntries.length === 0 && changes.length === 0) return null;
  }

  const [heading, ...body] = tr.map((e) => $(e).children('th,td').toArray());
  if (
    !heading ||
    heading.map((h) => words($(h).text())).join('|') !==
      'Judge Name|Court|Address|Phone & Fax|County|Jurisdiction'
  )
    return null;
  const facts: string[][] = [];
  for (const cells of body) {
    if (cells.length !== 6) return null;
    facts.push([0, 1, 4, 5].map((i) => words($(cells[i]).text())));
  }

  let newEntries: readonly OhUpdateEntry[] = [];
  let noticeChanged = false;
  if (updates !== null) {
    if (expected.previousEntryHashes !== undefined) {
      newEntries = diffOhUpdateEntries(currentEntries, new Set(expected.previousEntryHashes));
      noticeChanged = newEntries.length > 0;
    } else {
      noticeChanged = digest(changes) !== expected.changes;
      newEntries = noticeChanged ? currentEntries : [];
    }
  }

  const whole = facts.length >= 600 && new Set(facts.map((f) => f[2])).size === 88;
  if ((digest(facts) !== expected.directory || noticeChanged) && !whole) return null;

  const heldByUpdates = courtsHeldByNewEntries(newEntries, facts);

  // First pass across the entire table:
  // - Duplicate same-name judge within the SAME court -> hold that court.
  // - Same-name collision across TWO DIFFERENT courts -> hold ONLY the colliding judge rows,
  //   NOT both entire courts!
  const excludedCourts = new Set<string>(heldByUpdates);
  const courtsByJudgeId = new Map<string, Set<string>>();
  const seenInCourt = new Set<string>();
  for (const [name = '', court = ''] of facts) {
    if (!name.startsWith('Hon. ')) continue;
    const rawPerson = name.slice(5);
    if (isOhVacantName(rawPerson)) continue;
    const p = holderName(rawPerson);
    const id = p && nameKey(p.first, p.last);
    if (!id) continue;
    const courtPair = `${court}\u0000${id}`;
    if (seenInCourt.has(courtPair)) {
      excludedCourts.add(court);
    } else {
      seenInCourt.add(courtPair);
    }
    let courts = courtsByJudgeId.get(id);
    if (courts === undefined) {
      courts = new Set<string>();
      courtsByJudgeId.set(id, courts);
    }
    courts.add(court);
  }
  const collidingJudgeIds = new Set<string>();
  for (const [id, courts] of courtsByJudgeId) {
    if (courts.size > 1) collidingJudgeIds.add(id);
  }

  const rows: DirectoryRow[] = [];
  for (const [name = '', court = '', county = '', code = ''] of facts) {
    if (excludedCourts.has(court)) continue;

    if (isOhVacantName(name)) {
      const vacantRow = ohVacant(county, court, code, name, day);
      if (!vacantRow) {
        excludedCourts.add(court);
        continue;
      }
      rows.push(vacantRow);
      continue;
    }

    const row = name.startsWith('Hon. ') ? ohJudge(county, court, code, name.slice(5), day) : null;
    const id = row?.holder && nameKey(row.holder.first, row.holder.last);
    if (!row || !id) {
      excludedCourts.add(court);
      continue;
    }
    if (collidingJudgeIds.has(id)) {
      // Hold ONLY the two colliding judges, keeping every other judge on both courts.
      continue;
    }
    rows.push(row);
  }
  return rows.filter((r) => r.officeTitle && !excludedCourts.has(r.officeTitle));
}

async function get(ctx: RunContext, url: string) {
  const chunks: Uint8Array[] = [];
  const response = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'OH',
      maxBytes: 2_000_000,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const c of body) {
        if (!(c instanceof Uint8Array)) return 'abort';
        chunks.push(c);
      }
      return 'done';
    },
  );
  if (response.kind !== 'streamed') return failureOf(url, response);
  if (response.aborted || response.status !== 200 || response.finalUrl !== url)
    return { kind: 'fetch_error', url } as const;
  return Buffer.concat(chunks).toString('utf8');
}

export async function readOhCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = OH_COURTS;
  if (!ohCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const html = await get(ctx, url);
  if (typeof html !== 'string') return readFailure(directory, html);

  const updatesUrl = extractOhUpdatesUrl(html, url);
  const updatesResult = await get(ctx, updatesUrl);
  // Do NOT abort the entire reader when the updates page is unavailable / 404.
  const updatesHtml = typeof updatesResult === 'string' ? updatesResult : null;

  let previousEntryHashes: readonly string[] | undefined;
  if (updatesHtml !== null) {
    try {
      const prior = await ctx.bucket.getJson(OH_UPDATES_STATE_KEY, OhUpdatesSnapshotSchema);
      if (prior !== null) {
        previousEntryHashes = prior.entry_hashes;
      }
    } catch {
      previousEntryHashes = undefined;
    }
  }

  const rows = ohCourtRows(html, updatesHtml, ctx.today, {
    ...reviewed,
    ...(previousEntryHashes !== undefined ? { previousEntryHashes } : {}),
  });
  if (!rows?.length) return { kind: 'format', directory, url };

  if (updatesHtml !== null) {
    const entries = parseOhUpdateEntries(updatesHtml);
    if (entries.length > 0) {
      try {
        await ctx.bucket.putJson(
          OH_UPDATES_STATE_KEY,
          {
            checked_on: ctx.today,
            entry_hashes: entries.map((e) => e.hash),
          },
          OhUpdatesSnapshotSchema,
        );
      } catch {
        // non-fatal state write failure
      }
    }
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, updatesHtml !== null ? 2 : 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
