import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  officialPage,
  officerCards,
  officialUnit,
  type UnitRecord,
  type SiteRules,
} from './official-site.ts';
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
import {
  siteByKey,
  currentSite,
  currentOfficerRowTerm,
  type OfficerSite,
} from './officer-sites.ts';

const roles = ['Clerk', 'Supervisor', 'Treasurer', 'Trustee'];
const township = /\b(?:Clerk|Supervisor|Treasurer|Trustee)\b(?!@)/iu;
const borough = /\b(?:Mayor|Council(?:member|woman|man|person)?)\b(?!@)/iu;
const invalid =
  /\b(?:mayors?|mayoral|borough|council(?:members?|woman|man|person)?|president|government|administration|minutes|agenda|meet|court|clerk|supervisor|treasurer|trustee|township|administrator|deputy|elect|board|members?|term|finance|office|staff|meetings?|hours|click|here|information|forms?|county|city|phone|contact|email|more|read|call|about|open|vacan\w*|building|public|service|business|tax|pay|department|road|street|address|office|district|planning|commission|deceased|secretary|director|acting|interim|former|candidate|student|appointed|resigned|retired|alternate|assistant|applications?|assessor|zoning|superintendent|chief|facilities|fire|other|officials?|elections?|contact|services?|town|hall|website|link|vacancies|reports?|documents?|details|send|profile|view|bio|staff|mail|annual|general)\b/iu;

const sep = '(?:, | +[-–—|] +|: | +)';
function labels(title: string) {
  const after = new RegExp('^(' + title + ')' + sep + '(.+)$', 'iu');
  const before = new RegExp('^(.+?)' + sep + '(' + title + ')$', 'iu');

  return { before, after };
}
const mi = labels('(?:Township )?(?:Clerk|Supervisor|Treasurer|Trustee)');
const nj = labels('(?:Borough )?(?:Mayor|Council ?(?:Woman|Man|Person|Member|President))');

const NJ_TERM_END_RE =
  /(?:\s*\(\s*|\s*(?:,|[-–—|])\s*|\s+)(?:term(?:\s+(?:expires?|ends?))?|expires?|ends?|through|until)\s*:?\s*(\d{1,2}\/\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2})\s*\)?$/iu;

function parseTermEndToken(raw: string): string | null {
  const iso = z.iso.date().safeParse(raw);
  if (iso.success) return iso.data;
  const slash = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(raw);
  if (slash?.[1] && slash[2] && slash[3]) {
    const formatted = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return z.iso.date().safeParse(formatted).data ?? null;
  }
  if (/^20\d{2}$/u.test(raw)) return `${raw}-12-31`;
  return null;
}

export function officerCard(quote: string, s: OfficerSite) {
  let working = quote;
  let termEnd: string | null = null;
  if (s.state === 'NJ') {
    const termMatch = NJ_TERM_END_RE.exec(quote);
    if (termMatch?.[1]) {
      termEnd = parseTermEndToken(termMatch[1]);
      if (termEnd === null) return null;
      working = quote.slice(0, termMatch.index).trim();
    }
  }
  const { after, before } = s.state === 'MI' ? mi : nj;
  const a = after.exec(working),
    b = before.exec(working);
  const raw = a?.[2] ?? b?.[1],
    label = a?.[1] ?? b?.[2];
  if (
    !raw ||
    !label ||
    invalid.test(raw) ||
    raw.length > 65 ||
    raw.split(' ').length > 5 ||
    !/^[\p{L}.'’ -]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu.test(raw)
  )
    return null;
  const holder = holderName(raw);
  const role =
    s.state === 'NJ'
      ? /mayor/iu.test(label)
        ? 'Mayor'
        : 'Council'
      : roles.find((r) => label.toLowerCase().endsWith(r.toLowerCase()));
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
  return { holder, role, quote, termEnd };
}

export function parseOfficers(html: string, s: OfficerSite, day: string) {
  if (!currentSite(s, day)) return [];
  const marker = s.state === 'MI' ? township : borough;
  const cards = officerCards(html, marker, { allowTermEnd: s.state === 'NJ' });
  const rows: DirectoryRow[] = [];
  const names = new Set<string>();
  const totals = new Map<string, number>();
  for (const options of cards) {
    const matches = options.map((quote) => officerCard(quote, s)).filter((r) => r !== null);
    const match = matches[0];
    if (!match || matches.length !== 1) continue;
    const { holder, role, quote, termEnd } = match;
    const key = nameKey(holder.first, holder.last);
    if (!key || names.has(key)) return [];
    names.add(key);
    totals.set(role, (totals.get(role) ?? 0) + 1);
    const row = directoryRow({
      directory: s.key,
      unit: { state: s.state, kind: s.kind, name: s.name, county: null },
      officeTitle: role,
      holder,
      termEnd,
      sourceUrl: s.url,
      quote,
      readOn: day,
    });
    if (rowCarriesContact(row)) return [];
    rows.push(row);
  }
  // Require one unambiguous mayor and a complete at-large council on the page, then filter each
  // row by its own term against `day` so active multi-year terms stay while ended rows expire.
  if (s.state === 'NJ') {
    if (totals.get('Mayor') !== 1) return [];
    const mayorRows = rows.filter(
      (r) => r.officeTitle === 'Mayor' && currentOfficerRowTerm(r.termEnd, day),
    );
    if (totals.get('Council') !== s.seats) return mayorRows;
    const councilRows = rows.filter((r) => r.officeTitle === 'Council');
    const hasExpiredCouncil = councilRows.some((r) => !currentOfficerRowTerm(r.termEnd, day));
    const activeCouncil = councilRows.filter((r) => {
      if (!currentOfficerRowTerm(r.termEnd, day)) return false;
      return !hasExpiredCouncil || r.termEnd !== null;
    });
    return [...mayorRows, ...activeCouncil];
  }
  // A township board roster must actually identify the three separate officers.
  if (['Clerk', 'Supervisor', 'Treasurer'].some((r) => totals.get(r) !== 1)) return [];
  return rows.filter((row) => row.officeTitle !== 'Trustee' || totals.get('Trustee') === s.seats);
}

export async function readOfficerSite(
  ctx: RunContext,
  s: OfficerSite,
  hosts: ReadonlyMap<string, UnitRecord | null>,
  rules: SiteRules,
): Promise<DirectoryRead> {
  const { key: directory, url } = s;
  const home = officialUnit(s, hosts);
  if (!home || siteByKey.get(s.key) !== s || !currentSite(s, ctx.today))
    return { kind: 'not_found', directory, url };
  const page = await officialPage(ctx, s, home, rules);
  if (page.kind === 'not_found') return { kind: 'not_found', directory, url };
  if (page.kind !== 'page') return readFailure(directory, page);
  const approved = siteByKey.get(s.key);
  if (!approved || approved.checked > ctx.today || page.terms !== approved.terms)
    return { kind: 'refused', directory, url, status: null };
  const rows = parseOfficers(page.html, s, ctx.today);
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
