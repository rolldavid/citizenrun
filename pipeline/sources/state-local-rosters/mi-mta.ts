// The Michigan Townships Association publishes current officials by the
// township's five-digit Census code. The same name occurs in many counties.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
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

export const MTA = 'https://michigantownships.org/find-a-township/';
export const mtaDays = Array.from({ length: 7 }, (_, i) => 'mi-mta-' + String(i));
export const isMta = (id: string) => mtaDays.includes(id);
export const mtaProfile = (fips: string) => MTA + '?fips=' + fips;
export const mtaGroup = (fips: string) =>
  /^\d{5}$/.test(fips) ? mtaDays[Number(fips) % 7] : undefined;
// Re-review before the next regular election (MCL 168.358 and 168.362).
// The check is dated. Never supply an individual term or election result.
export const mtaDay = (day: string) =>
  day >= '2026-12-20' && day < '2028-11-07'
    ? mtaDays[Math.floor(Date.parse(day) / 86400000) % 7]
    : undefined;
export type MtaTarget = { fips: string; town: string; county: string };
export const mtaRoles = ['Supervisor', 'Clerk', 'Treasurer', 'Trustee'] as const;
export type MtaRole = (typeof mtaRoles)[number];
const reject =
  /\b(?:interim|acting|former|elect|deputy|assistant|vacan\w*|pending|tbd|appointed|appointment|resigned|open|trustee|supervisor|clerk|treasurer|office|contact|email|address|township|phone|fax|manager|deceased|retired|unknown|none|unfilled|term|candidate|street|road|box|board|county)\b/i;
const daily = 'Information on elected officials is updated on a daily basis.';

export function mtaFact(target: MtaTarget, heading: string, name: string, title: string) {
  const holder = holderName(name);
  if (
    !holder ||
    holder.full !== name ||
    name.includes(',') ||
    reject.test(name) ||
    !mtaRoles.some((t) => t === title)
  )
    return null;
  const expected = (target.town + ', ' + target.county + ', Michigan').toLowerCase();
  if (heading.toLowerCase() !== expected) return null;
  return { holder, quote: [heading, name, title].join(' … ') };
}

// Only the heading and bold name/role fields. Never read the siblings
// containing mailing addresses, phone numbers, and other contact details.
export function mtaRows(html: string, target: MtaTarget, day: string): DirectoryRow[] | null {
  const directory = mtaGroup(target.fips);
  if (!directory || !mtaDay(day)) return null;
  const $ = load(html);
  const main = $('div.main-holder'),
    header = main.children('h2'),
    grid = main.children('div.grid');
  if (
    main.length !== 1 ||
    header.length !== 1 ||
    grid.length !== 1 ||
    !$('body').text().includes(daily)
  )
    return null;
  const heading = words(header.text());
  const cards = grid.children('.official-div');
  if ((cards.length !== 5 && cards.length !== 7) || grid.children().length !== cards.length)
    return null;
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let trustees = true;
  for (const [i, card] of cards.toArray().entries()) {
    const title = mtaRoles[Math.min(i, 3)];
    if (!title) return null;
    const label = $(card).children('p').children('b'),
      [a, br, b, ...extra] = label.contents().toArray();
    if (
      label.length !== 1 ||
      a?.nodeType !== 3 ||
      !('data' in a) ||
      !br ||
      !('tagName' in br) ||
      br.name !== 'br' ||
      b?.nodeType !== 3 ||
      !('data' in b) ||
      extra.length
    )
      return null;
    const name = words(a.data),
      role = words(b.data);
    if (role !== title) {
      // Some trustees also have an administrative title. It is not an
      // unambiguous label for an individual trustee in the office pool.
      if (i >= 3 && role.startsWith('Trustee ')) {
        trustees = false;
        continue;
      }
      return null;
    }
    const fact = mtaFact(target, heading, name, title);
    const key = fact && nameKey(fact.holder.first, fact.holder.last);
    if (!fact || !key || seen.has(key)) return null;
    seen.add(key);
    const row = directoryRow({
      directory,
      unit: { kind: 'township', state: 'MI', name: target.town, county: target.county },
      officeTitle: title,
      holder: fact.holder,
      quote: fact.quote,
      sourceUrl: mtaProfile(target.fips),
      readOn: day,
    });
    if (rowCarriesContact(row)) return null;
    rows.push(row);
  }
  return trustees ? rows : rows.slice(0, 3);
}

export async function readMta(
  ctx: RunContext,
  targets: readonly MtaTarget[],
  directory = mtaDay(ctx.today),
  expired: () => boolean = () => false,
): Promise<DirectoryRead> {
  if (!directory || !isMta(directory) || !mtaDay(ctx.today))
    return { kind: 'not_found', directory: mtaDays[0] ?? 'mi-mta-0', url: MTA };
  const selected = targets.filter((t) => mtaGroup(t.fips) === directory);
  if (
    !selected.length ||
    selected.length > 200 ||
    new Set(selected.map((t) => t.fips)).size !== selected.length
  )
    return { kind: 'format', directory, url: MTA };
  const rows: DirectoryRow[] = [];
  const failed: string[] = [];
  let read = 0,
    unread = 0,
    consecutive = 0;
  for (const t of selected) {
    if (expired()) return { kind: 'deferred', directory };
    const url = mtaProfile(t.fips),
      chunks: Uint8Array[] = [];
    const result = await ctx.fetcher.stream(
      {
        url,
        state: 'MI',
        class: 'adapter',
        transientStream: true,
        maxBytes: 500_000,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    // Never press on through a refusal. One missing profile or timed-out
    // request cannot discard a whole day's other independent towns.
    if (result.kind === 'error') {
      if (result.status === 401 || result.status === 403 || result.status === 429)
        return { kind: 'refused', directory, url, status: result.status };
      if (
        result.status === 404 ||
        result.status === 410 ||
        result.reason === 'network' ||
        result.reason === 'timeout'
      ) {
        failed.push(url);
        if (++consecutive >= 3) return { kind: 'fetch_error', directory, url };
        continue;
      }
    }
    if (result.kind === 'disallowed' && result.reason === 'terms_unread')
      return { kind: 'refused', directory, url, status: null };
    if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
    consecutive = 0;
    if (result.status !== 200 || result.aborted || result.finalUrl !== url)
      return { kind: 'fetch_error', directory, url };
    const found = mtaRows(Buffer.concat(chunks).toString('utf8'), t, ctx.today);
    read++;
    if (found) rows.push(...found);
    else if (++unread === read && read >= 5) return { kind: 'format', directory, url };
  }
  if (failed.length > selected.length / 2) return { kind: 'fetch_error', directory, url: MTA };
  if (!rows.length || unread > selected.length / 2) return { kind: 'format', directory, url: MTA };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, read, 0, unread),
    failed,
    refused: [],
    unreadLines: [],
  };
}

// Start with today's group. The directory scheduler has already excluded
// groups with a fresh receipt. Read each remaining group once, serially,
// under the same host limiter. A stop applies to the entire host.
export async function readMtaGroups(
  ctx: RunContext,
  targets: readonly MtaTarget[],
  skip: ReadonlySet<string>,
  clock: () => number = Date.now,
): Promise<DirectoryRead[]> {
  const first = mtaDay(ctx.today);
  const reads: DirectoryRead[] = [];
  if (!first) return reads;
  const end = clock() + 75 * 60 * 1000;
  const expired = () => clock() >= end;
  const at = mtaDays.indexOf(first);
  for (const directory of [...mtaDays.slice(at), ...mtaDays.slice(0, at)]) {
    if (skip.has(directory)) continue;
    if (expired()) break;
    try {
      const read = await readMta(ctx, targets, directory, expired);
      reads.push(read);
      if (read.kind !== 'ok' || read.refused.length) break;
    } catch {
      reads.push({ kind: 'failed', directory });
      break;
    }
  }
  return reads;
}
