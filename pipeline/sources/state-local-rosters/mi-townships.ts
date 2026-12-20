import { nameKey, type BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { officialPage, officerCards, officialUnit, type SiteRules } from './official-site.ts';
import {
  countsOf,
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';
import { miSites } from './mi-sites.ts';

type Source = (typeof miSites)[number];
const roles = ['Clerk', 'Supervisor', 'Treasurer', 'Trustee'];
const marker = /\b(?:Clerk|Supervisor|Treasurer|Trustee)\b(?!@)/iu;
const invalid =
  /\b(?:clerk|supervisor|treasurer|trustee|township|administrator|deputy|elect|board|members?|term|finance|office|staff|meetings?|hours|click|here|information|forms?|county|city|phone|contact|email|more|read|call|about|open|vacan\w*|building|public|service|business|tax|pay|department|road|street|address|office|district|planning|commission|deceased|secretary|director|acting|interim|former|candidate|student|appointed|resigned|retired|alternate|assistant|applications?|assessor|zoning|superintendent|chief|facilities|fire|other|officials?|elections?|contact|services?|town|hall|website|link|vacancies|reports?|documents?|details|send|profile|view|bio|staff|mail|annual|general)\b/iu;
const title = '(?:Township )?(?:Clerk|Supervisor|Treasurer|Trustee)';
const sep = '(?:, | +[-–—|] +|: | +)';
const after = new RegExp('^(' + title + ')' + sep + '(.+)$', 'iu');
const before = new RegExp('^(.+?)' + sep + '(' + title + ')$', 'iu');

export function miCard(quote: string) {
  const a = after.exec(quote),
    b = before.exec(quote);
  const raw = a?.[2] ?? b?.[1],
    label = a?.[1] ?? b?.[2];
  if (
    !raw ||
    !label ||
    invalid.test(raw) ||
    raw.length > 65 ||
    raw.split(' ').length > 4 ||
    !/^[\p{L}.'’ -]+$/u.test(raw)
  )
    return null;
  const holder = holderName(raw);
  const role = roles.find((r) => label.toLowerCase().endsWith(r.toLowerCase()));
  if (
    !role ||
    !holder?.first ||
    !holder.last ||
    holder.first.length < 2 ||
    holder.last.length < 2 ||
    holder.full !== raw ||
    words(quote) !== quote
  )
    return null;
  return { holder, role, quote };
}

export function parseMiOfficers(html: string, s: Source, day: string) {
  const cards = officerCards(html, marker);
  const rows: DirectoryRow[] = [];
  const names = new Set<string>();
  const totals = new Map<string, number>();
  for (const options of cards) {
    const matches = options.map(miCard).filter((r) => r !== null);
    const match = matches[0];
    if (!match || matches.length !== 1) continue;
    const { holder, role, quote } = match;
    const key = nameKey(holder.first, holder.last);
    if (!key || names.has(key)) return [];
    names.add(key);
    totals.set(role, (totals.get(role) ?? 0) + 1);
    const row = directoryRow({
      directory: s.key,
      unit: { state: 'MI', kind: 'township', name: s.name, county: null },
      officeTitle: role,
      holder,
      sourceUrl: s.url,
      quote,
      readOn: day,
    });
    if (rowCarriesContact(row)) return [];
    rows.push(row);
  }
  // A township board roster must actually identify the three separate officers.
  if (['Clerk', 'Supervisor', 'Treasurer'].some((r) => totals.get(r) !== 1)) return [];
  return rows.filter(
    (row) => row.officeTitle !== 'Trustee' || totals.get('Trustee') === s.trustees,
  );
}

export async function readMiSite(
  ctx: RunContext,
  s: Source,
  units: readonly BJurisdiction[],
  rules: SiteRules,
): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  const home = officialUnit(s, units);
  if (!home || !miSites.includes(s)) return { kind: 'not_found', directory, url };
  const page = await officialPage(ctx, s, home, rules);
  if (page.kind === 'not_found') return { kind: 'not_found', directory, url };
  if (page.kind !== 'page') return readFailure(directory, page);
  const rows = parseMiOfficers(page.html, s, ctx.today);
  if (!rows.length) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// At most one seventh of the distinct township hosts on a UTC day. A source
// outside today's cohort keeps its previous timestamp in the stage's skip set.
export function miDay(day: string) {
  const group = Math.floor(Date.parse(day) / 86400000) % 7;
  return new Set(miSites.filter((_, i) => i % 7 === group).map((s) => s.key));
}
