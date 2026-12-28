// The Michigan Townships Association publishes current officials by the
// township's five-digit Census code. The same name occurs in many counties.
import { readWeeklyGroups } from './weekly.ts';
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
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

// Some entries name a separate duty after the board office. Match the complete
// wording and the card's slot. The secondary duty is not another placement.
const additionalDuties = new Map<string, MtaRole>([
  ['Supervisor / Assessor', 'Supervisor'],
  ['Supervisor / Zoning Admin.', 'Supervisor'],
  ['Supervisor / Sexton / Cemetery Mgr.', 'Supervisor'],
  ['Clerk / Office Manager', 'Clerk'],
  ['Clerk / Assessor', 'Clerk'],
  ['Treasurer, Planning Commission', 'Treasurer'],
  ['Treasurer / Fire Chief', 'Treasurer'],
  ['Trustee & Deputy Clerk', 'Trustee'],
  ['Trustee & Deputy Treasurer', 'Trustee'],
  ['Trustee / Pl. Comm. Mbr.', 'Trustee'],
  ['Trustee / Pl. Comm. Bd. Rep.', 'Trustee'],
  ['Trustee / Pl. Comm. Mbr. (Board Rep.)', 'Trustee'],
  ['Trustee / Pl. Comm. Bd. Liaison', 'Trustee'],
  ['Trustee / ZBA', 'Trustee'],
  ['Trustee / ZBA Mbr.', 'Trustee'],
  ['Trustee / Zoning Ex-Offico', 'Trustee'],
  ['Trustee & Planning Commission', 'Trustee'],
  ['Trustee / Planning Commission', 'Trustee'],
  ['Trustee / Zoning Admin.', 'Trustee'],
  ['Trustee / Zoning Admin', 'Trustee'],
  ['Trustee / Deputy Supervisor', 'Trustee'],
  ['Trustee / Deputy Clerk', 'Trustee'],
  ['Trustee / Deputy Treasurer', 'Trustee'],
  ['Trustee / Fire Chief', 'Trustee'],
  ['Trustee / Assessor', 'Trustee'],
]);
export function mtaPrimary(label: string) {
  return mtaRoles.find((r) => r === label) ?? additionalDuties.get(label);
}

// The association often leaves the word "charter" out of the heading. The page
// is addressed by the township's own Census code and names the county.
const headingKey = (heading: string) =>
  heading.toLowerCase().replace(' charter township,', ' township,');

export function mtaFact(target: MtaTarget, heading: string, name: string, title: string) {
  const holder = holderName(name);
  if (
    !holder ||
    holder.full !== name ||
    hasUnsafeComma(name, holder) ||
    reject.test(name) ||
    !mtaPrimary(title)
  )
    return null;
  const expected = target.town + ', ' + target.county + ', Michigan';
  if (headingKey(heading) !== headingKey(expected)) return null;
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
  // A board has five or seven members. One card fewer is an empty seat.
  if (cards.length < 4 || cards.length > 7 || grid.children().length !== cards.length) return null;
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
    // A card without a name and without an office is an empty seat.
    if (name === '' && role === '') continue;
    if (mtaPrimary(role) !== title) {
      // An unreviewed trustee suffix withholds the entire trustee group.
      if (i >= 3 && role.startsWith('Trustee ')) {
        trustees = false;
        continue;
      }
      return null;
    }
    const fact = mtaFact(target, heading, name, role);
    const key = fact && nameKey(fact.holder.first, fact.holder.last);
    if (!fact || !key || seen.has(key)) return null;
    seen.add(key);
    const row = directoryRow({
      directory,
      unit: { kind: 'township', state: 'MI', name: target.town, county: target.county },
      officeTitle: role,
      holder: fact.holder,
      quote: fact.quote,
      sourceUrl: mtaProfile(target.fips),
      readOn: day,
    });
    if (rowCarriesContact(row)) return null;
    rows.push(row);
  }
  const read = trustees ? rows : rows.filter((r) => mtaPrimary(r.officeTitle ?? '') !== 'Trustee');
  return read.length > 0 ? read : null;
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

export async function readMtaGroups(
  ctx: RunContext,
  targets: readonly MtaTarget[],
  skip: ReadonlySet<string>,
  clock: () => number = Date.now,
): Promise<DirectoryRead[]> {
  return readWeeklyGroups(
    mtaDays,
    mtaDay(ctx.today),
    75,
    (directory, expired) => readMta(ctx, targets, directory, expired),
    skip,
    clock,
  );
}
