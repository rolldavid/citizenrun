// Require agreement between each directory card and its dated print entry.
// The association is one source. "Took office" can predate this term.
import { nameKey } from '@citizenrun/shared';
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
  type FetchFailure,
} from './types.ts';
import { vaCircuitUnits } from './va-circuit.ts';
import { pdfItems, type PdfItem } from './va.ts';
export const VA_SHERIFFS = {
  key: 'va-vsa-sheriffs',
  url: 'https://vasheriff.org/va-sheriffs-directory/',
};
const edition =
  /^https:\/\/vasheriff\.org\/wp-content\/themes\/vsavsi\/sheriffs-directory\/uploads\/sheriffs-directory-(20\d{2}-\d{2}-\d{2})\.pdf$/u;
const dateSchema = z.iso.date();
// A conservative subset of the separately named county and city geographies
// already verified for Virginia. Never split joint or regional offices.
const byName = new Map(
  vaCircuitUnits.map(([, name, fips, place]) => [
    name.replace(/ city$/u, ''),
    { name, fips, place },
  ]),
);
// Va. Code § 24.2-217: county sheriffs elected in 2023 serve through 2027-12-31;
// independent city sheriffs elected in 2025 serve through 2029-12-31.
export const VA_COUNTY_SHERIFF_TERM_END = '2027-12-31';
export const VA_CITY_SHERIFF_TERM_END = '2029-12-31';
export const vaSheriffTermEnd = (kind: 'county' | 'city'): string =>
  kind === 'city' ? VA_CITY_SHERIFF_TERM_END : VA_COUNTY_SHERIFF_TERM_END;
export const vaSheriffPeriod = (day: string) => day >= '2026-12-20';
export const vaSheriffTermPeriod = (kind: 'county' | 'city', day: string) =>
  day >= '2026-12-20' && day <= vaSheriffTermEnd(kind);
/** Active term window plus the 60-day post-term-end hold window for pre-turnover listings. */
export function vaSheriffHoldPeriod(kind: 'county' | 'city', day: string, holdDays = 60): boolean {
  if (day < '2026-12-20') return false;
  const termEnd = vaSheriffTermEnd(kind);
  if (day <= termEnd) return true;
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${termEnd}T00:00:00.000Z`)) / 86_400_000;
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays;
}
const tookOffice = /^Took office: (\d\d?)\/(\d\d?)\/(\d{4})$/u;
function issued(url: string, day: string) {
  const date = edition.exec(url)?.[1];
  return date &&
    dateSchema.safeParse(date).success &&
    date >= '2026-12-18' &&
    date <= day &&
    Date.parse(day) - Date.parse(date) <= 60 * 86400000
    ? date
    : null;
}
export function vaSheriffFact(parts: readonly string[], day: string) {
  const [file, label, line, took] = parts;
  if (parts.length !== 4 || !file || !label || !line || !took || !vaSheriffPeriod(day)) return null;
  // The local office pages checked did not confirm these directory names.
  if (label === 'Accomack County' || label === 'Norfolk') return null;
  const unit = byName.get(label),
    asOf = issued(file, day);
  const matched = /^(.+) \(([DRI])\)$/u.exec(line),
    started = tookOffice.exec(took);
  if (!unit || !asOf || !matched?.[1] || !matched[2] || !started?.[1] || !started[2] || !started[3])
    return null;
  const date = [started[3], started[1].padStart(2, '0'), started[2].padStart(2, '0')].join('-');
  if (!dateSchema.safeParse(date).success || date < '1980-01-01' || date > asOf) return null;
  const display = matched[1];
  if (/[()]/u.test(display)) return null;
  if (
    /\b(?:acting|former|retired|resigned|vacant|vacancy|interim|deputy|appointed|suspended|temporary|chief|sheriff|county|elect|pending|director|commander|tbd|office|authority)\b/iu.test(
      display,
    )
  )
    return null;
  const holder = holderName(display);
  if (
    !holder?.first ||
    !holder.last ||
    holder.full !== display ||
    !nameKey(holder.first, holder.last)
  )
    return null;
  const row = directoryRow({
    directory: VA_SHERIFFS.key,
    unit: { kind: unit.place ? 'city' : 'county', state: 'VA', name: unit.name, county: null },
    sourceUrl: VA_SHERIFFS.url,
    officeTitle: 'Sheriff',
    holder,
    party: matched[2],
    readOn: day,
    asOf,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: unit.fips, place: unit.place };
}
function directory(html: string, day: string) {
  const $ = load(html);
  const links = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href'))
    .filter((s) => s?.includes('/sheriffs-directory/uploads/'));
  const file = links[0];
  if (!file || links.length !== 1 || !issued(file, day)) return null;
  const articles = $('main article').toArray();
  if (articles.length !== 130) return null;
  const cards = new Map<string, { line: string; took: string } | null>();
  for (const article of articles) {
    const h = $(article).find('h3');
    if (h.length !== 1) continue;
    const label = words(h.text());
    if (!byName.has(label)) continue;
    if (cards.has(label)) return null;
    const strong = $(article).find('p strong');
    const took = words(strong.parent().text()).match(/Took office: \d\d?\/\d\d?\/\d{4}/gu);
    cards.set(
      label,
      strong.length === 1 && took?.length === 1 && took[0]
        ? { line: words(strong.text()), took: took[0] }
        : null,
    );
  }
  return { cards, file };
}
export function parseVaSheriffs(
  html: string,
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const { key: directoryKey, url } = VA_SHERIFFS;
  const invalid = { kind: 'format', directory: directoryKey, url } as const;
  const index = directory(html, day);
  if (
    !index ||
    !vaSheriffPeriod(day) ||
    pages.length !== 4 ||
    !pages[0]?.some(
      (r) => r.x === 181 && r.y === 662 && r.str === "Virginia Sheriffs' Association Directory",
    )
  )
    return invalid;
  const seen = new Set<string>(),
    counts = new Map<string, number>(),
    facts = [];
  for (const page of pages) {
    for (const cell of page) {
      if (![26, 120, 215, 310, 405, 499].includes(cell.x) || !byName.has(cell.str)) continue;
      if (seen.has(cell.str)) return invalid;
      seen.add(cell.str);
      const card = index.cards.get(cell.str);
      if (!card) continue;
      const field = (dy: number) =>
        page.filter((r) => r.x === cell.x && cell.y - r.y >= dy && cell.y - r.y <= dy + 1);
      const names = field(7),
        dates = field(36);
      if (
        names.length !== 1 ||
        dates.length !== 1 ||
        names[0]?.str !== card.line ||
        'Took office: ' + (dates[0]?.str ?? '') !== card.took
      )
        continue;
      const fact = vaSheriffFact([index.file, cell.str, card.line, card.took], day);
      if (!fact) continue;
      const key = nameKey(fact.holder.first, fact.holder.last);
      if (!key) continue;
      counts.set(key, 1 + (counts.get(key) ?? 0));
      facts.push({ key, row: fact.row });
    }
  }
  const rows = facts.filter((f) => counts.get(f.key) === 1).map((f) => f.row);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: directoryKey,
    rows,
    counts: countsOf(rows, 2, 0, index.cards.size - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
async function read(
  ctx: RunContext,
  url: string,
  maxBytes: number,
): Promise<Buffer | FetchFailure> {
  const parts: Uint8Array[] = [];
  const outcome = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'VA',
      maxBytes,
      transientStream: true,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (outcome.kind !== 'streamed') return failureOf(url, outcome);
  if (outcome.status !== 200 || outcome.aborted || outcome.finalUrl !== url)
    return { kind: 'fetch_error', url };
  return Buffer.concat(parts);
}
export async function readVaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directoryKey, url } = VA_SHERIFFS;
  if (!vaSheriffPeriod(ctx.today)) return { kind: 'not_found', directory: directoryKey, url };
  const bytes = await read(ctx, url, 700000);
  if (!Buffer.isBuffer(bytes)) return readFailure(directoryKey, bytes);
  const html = bytes.toString('utf8');
  const index = directory(html, ctx.today);
  if (!index) return { kind: 'format', directory: directoryKey, url };
  const pdf = await read(ctx, index.file, 5000000);
  if (!Buffer.isBuffer(pdf)) return readFailure(directoryKey, pdf);
  try {
    if (pdf.subarray(0, 5).toString() !== '%PDF-')
      return { kind: 'format', directory: directoryKey, url };
    return parseVaSheriffs(html, await pdfItems(pdf), ctx.today);
  } catch {
    return { kind: 'format', directory: directoryKey, url };
  }
}
