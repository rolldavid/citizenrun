// Alaska State Legislature journal roll-call parser (`ak-journals`): reads BASIS bill pages
// (`https://www.akleg.gov/basis/Bill/Detail/<leg>?Root=<bill>`) to locate floor roll-call journal
// pages (`/basis/Journal/Pages/<leg>?Chamber=<H|S>&Bill=<bill>&Page=<page>`) and parses member
// votes with stated vs listed tally verification.
import { load } from 'cheerio';
import { appendAll } from '../../../../lib/arrays.ts';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { measureId, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const AK_JOURNALS_PARSER_ID = 'ak-journals';
export const AK_JOURNALS_HOST = 'www.akleg.gov';

const AK_OFFICIAL_HOSTS: ReadonlySet<string> = new Set(['www.akleg.gov', 'akleg.gov']);

export const AK_BILLS_AND_LAWS_URL = `https://${AK_JOURNALS_HOST}/basis/Home/BillsandLaws`;

/** Official BASIS actions-by-date page for a legislature number (e.g. `34`, `35`). */
export function akActionsByDateUrl(legNumber: string): string {
  return `https://${AK_JOURNALS_HOST}/basis/Bill/ActionsByDate/${encodeURIComponent(legNumber.trim())}`;
}

/** Official BASIS bill detail page for a legislature number and bill root (e.g. `HB1`, `SB69`). */
export function akBillDetailUrl(legNumber: string, billIdentifier: string): string {
  const root = billIdentifier.replace(/\s+/gu, '').toUpperCase();
  return `https://${AK_JOURNALS_HOST}/basis/Bill/Detail/${encodeURIComponent(legNumber.trim())}?Root=${encodeURIComponent(root)}`;
}

export type AkJournalVoteLink = {
  readonly url: string;
  readonly chamber: 'H' | 'S';
  readonly date: string | null;
  readonly billIdentifier: string | null;
};

function isOfficialAkUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && AK_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/** Extracts bill identifiers (`HB 69`, `SB 12`) linked from an Alaska BASIS listing page. */
export function parseAkBillIdentifiers(html: string): string[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: string[] = [];
  $('body')
    .first()
    .find('a[href*="/basis/Bill/Detail/"]')
    .each((_, el) => {
      const href = ($(el).attr('href') ?? '').trim();
      const rootMatch = /[?&]Root=([A-Za-z]+)\s*0*(\d+)/iu.exec(href);
      if (rootMatch === null) return;
      const id = measureId(rootMatch[1] ?? '', rootMatch[2] ?? '');
      if (id === null || seen.has(id)) return;
      seen.add(id);
      out.push(id);
    });
  return out;
}

/**
 * Extracts official journal page links corresponding to recorded roll-call actions (rows carrying
 * `Y<n> N<n>`) from an Alaska BASIS bill detail page.
 */
export function parseAkRollCallJournalLinks(
  html: string,
  baseUrl: string,
  from?: string,
): AkJournalVoteLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: AkJournalVoteLink[] = [];
  $('body')
    .first()
    .find('a[href*="/basis/Journal/Pages/"]')
    .each((_, el) => {
      const tr = $(el).closest('tr');
      const cells = tr.find('td, th').toArray();
      const rowText =
        cells.length > 0
          ? cells.map((cell) => squash($(cell).text())).join(' ')
          : squash(tr.text());
      if (!/\bY\d+\s+N\d+\b/u.test(rowText)) return;

      const dateMatch = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u.exec(rowText);
      const date = dateMatch?.[1] !== undefined ? usDate(dateMatch[1]) : null;
      if (from !== undefined && date !== null && date < from) return;

      const href = ($(el).attr('href') ?? '').trim();
      let resolved: URL;
      try {
        resolved = new URL(href, baseUrl);
      } catch {
        return;
      }
      if (!isOfficialAkUrl(resolved.href)) return;
      resolved.hash = '';
      if (seen.has(resolved.href)) return;
      seen.add(resolved.href);

      const ch = (resolved.searchParams.get('Chamber') ?? '').toUpperCase();
      if (ch !== 'H' && ch !== 'S') return;
      const rawBill = resolved.searchParams.get('Bill') ?? '';
      const bm = /^([A-Z]+)\s*0*(\d+)$/iu.exec(rawBill.trim());
      out.push({
        url: resolved.href,
        chamber: ch,
        date,
        billIdentifier: bm !== null ? measureId(bm[1] ?? '', bm[2] ?? '') : null,
      });
    });
  return out;
}

const AK_PAGE_HEADER_RE = /^(\d{4}-\d{2}-\d{2})\s+(House|Senate)\s+Journal\s+Page\s+(\d+)/iu;
const AK_TALLY_RE = /YEAS:\s*(\d+)\s+NAYS:\s*(\d+)\s+EXCUSED:\s*(\d+)\s+ABSENT:\s*(\d+)/iu;
const AK_BILL_CODE_RE = /\b(HB|SB|HCR|SCR|HJR|SJR|HR|SR)\s*0*(\d+)\b/giu;
const AK_LONG_BILL_RE =
  /\b(HOUSE|SENATE)\s+(BILL|JOINT\s+RESOLUTION|CONCURRENT\s+RESOLUTION|RESOLUTION)\s+NO\.\s*(\d+)\b/giu;

function akLongPrefix(ch: string, kind: string): string {
  const c = ch.toUpperCase().startsWith('S') ? 'S' : 'H';
  const k = kind.toUpperCase();
  if (k.startsWith('JOINT')) return `${c}JR`;
  if (k.startsWith('CONCURRENT')) return `${c}CR`;
  if (k.startsWith('RESOLUTION')) return `${c}R`;
  return `${c}B`;
}

function splitAkNameList(text: string): string[] {
  const cleaned = squash(text).replace(/\.$/u, '');
  if (cleaned === '' || /^none$/iu.test(cleaned)) return [];
  return cleaned
    .split(',')
    .map((n) => squash(n))
    .filter((n) => n !== '' && !/^none$/iu.test(n));
}

function extractAkPreText(html: string): string {
  if (!/<[a-z][\s\S]*>/iu.test(html)) return html;
  const $ = load(html);
  const pres = $('body').first().find('pre');
  if (pres.length > 0) {
    return pres
      .toArray()
      .map((pre) => $(pre).text())
      .join('\n');
  }
  return $('body').first().text();
}

function parseAkJournalDoc(
  doc: NativeDocument,
  ctx: NativeContext,
  counts: Counts,
): ParsedRollCall[] {
  const text = extractAkPreText(doc.body).replace(/\r/gu, '');
  const lines = text.split('\n');
  const parsedUrl = new URL(doc.url);
  const urlChamber = (parsedUrl.searchParams.get('Chamber') ?? '').toUpperCase();
  const urlBillRaw = parsedUrl.searchParams.get('Bill') ?? '';
  const urlBillMatch = /^([A-Z]+)\s*0*(\d+)$/iu.exec(urlBillRaw.trim());
  const urlBill =
    urlBillMatch !== null ? measureId(urlBillMatch[1] ?? '', urlBillMatch[2] ?? '') : null;
  const urlLeg = /\/basis\/Journal\/Pages\/(\d+)/iu.exec(parsedUrl.pathname)?.[1] ?? null;

  let currentDate: string | null = null;
  let currentChamber: 'H' | 'S' | null =
    urlChamber === 'H' || urlChamber === 'S' ? urlChamber : null;
  let currentPage = parsedUrl.searchParams.get('Page') ?? '0';
  let rollOrdinal = 0;

  const out: ParsedRollCall[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? '').trim();
    const hm = AK_PAGE_HEADER_RE.exec(trimmed);
    if (hm !== null) {
      currentDate = hm[1] ?? currentDate;
      currentChamber = (hm[2] ?? '').toLowerCase().startsWith('s') ? 'S' : 'H';
      currentPage = hm[3] ?? currentPage;
      continue;
    }

    const tm = AK_TALLY_RE.exec(trimmed);
    if (tm === null) continue;

    rollOrdinal += 1;
    const statedYes = Number(tm[1]);
    const statedNo = Number(tm[2]);
    const statedExcused = Number(tm[3]);
    const statedAbsent = Number(tm[4]);

    if (currentDate === null || currentChamber === null) {
      throw new OwnSiteFormatError('ak-journals page missing date or chamber header');
    }
    if (ctx.from !== undefined && currentDate < ctx.from) {
      bump(counts, 'before_from');
      continue;
    }

    const bodyKey = currentChamber === 'H' ? 'ak-house' : 'ak-senate';
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }

    const session = sessionFor(
      ctx.sessions,
      currentDate,
      (s) => urlLeg === null || s.identifier === urlLeg,
      urlLeg,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    // Look back up to 15 non-empty lines for bill identifier and motion wording.
    const preceding = lines
      .slice(Math.max(0, i - 15), i)
      .map((l) => squash(l))
      .filter((l) => l !== '' && !AK_PAGE_HEADER_RE.test(l));
    const ctxText = preceding.join(' ');
    let billIdentifier: string | null = urlBill;
    for (const bm of ctxText.matchAll(AK_BILL_CODE_RE)) {
      billIdentifier = measureId(bm[1] ?? '', bm[2] ?? '');
    }
    if (billIdentifier === null) {
      for (const lbm of ctxText.matchAll(AK_LONG_BILL_RE)) {
        billIdentifier = measureId(akLongPrefix(lbm[1] ?? '', lbm[2] ?? ''), lbm[3] ?? '');
      }
    }
    const motionText = preceding.at(-1) ?? 'Floor Roll Call';

    // Collect Yeas:, Nays:, Excused:, Absent: blocks following the tally line.
    const sections: Record<'yes' | 'no' | 'excused' | 'absent', string[]> = {
      yes: [],
      no: [],
      excused: [],
      absent: [],
    };
    let active: 'yes' | 'no' | 'excused' | 'absent' | null = null;
    let j = i + 1;
    let blankRun = 0;

    for (; j < lines.length; j += 1) {
      const line = (lines[j] ?? '').trim();
      if (line === '') {
        blankRun += 1;
        if (blankRun >= 2 && active !== null) break;
        continue;
      }
      blankRun = 0;
      if (AK_PAGE_HEADER_RE.test(line)) {
        const nextHeader = AK_PAGE_HEADER_RE.exec(line);
        if (nextHeader !== null) {
          currentDate = nextHeader[1] ?? currentDate;
          currentPage = nextHeader[3] ?? currentPage;
        }
        continue;
      }
      if (AK_TALLY_RE.test(line)) {
        j -= 1;
        break;
      }
      const secMatch = /^(Yeas|Nays|Excused|Absent):\s*(.*)$/iu.exec(line);
      if (secMatch !== null) {
        const kind = (secMatch[1] ?? '').toLowerCase();
        active =
          kind === 'yeas'
            ? 'yes'
            : kind === 'nays'
              ? 'no'
              : kind === 'excused'
                ? 'excused'
                : 'absent';
        if ((secMatch[2] ?? '').trim() !== '') sections[active].push(secMatch[2] ?? '');
        continue;
      }
      if (active === null) continue;
      if (
        /^(?:And\s+so|The\s+(?:bill|motion|amendment|House|Senate)|Representative|Senator|HB|SB)/u.test(
          line,
        )
      ) {
        j -= 1;
        break;
      }
      sections[active].push(line);
    }
    i = j;

    const yesNames = splitAkNameList(sections.yes.join(' '));
    const noNames = splitAkNameList(sections.no.join(' '));
    const excusedNames = splitAkNameList(sections.excused.join(' '));
    const absentNames = splitAkNameList(sections.absent.join(' '));

    const votes: { readonly option: string; readonly name: string }[] = [];
    for (const name of yesNames) votes.push({ option: 'yes', name });
    for (const name of noNames) votes.push({ option: 'no', name });
    for (const name of excusedNames) votes.push({ option: 'excused', name });
    for (const name of absentNames) votes.push({ option: 'absent', name });

    const countPairs: [string, number][] = [
      ['yes', statedYes],
      ['no', statedNo],
    ];
    const tallies: { option: string; stated: number; listed: number }[] = [
      { option: 'yes', stated: statedYes, listed: yesNames.length },
      { option: 'no', stated: statedNo, listed: noNames.length },
    ];
    if (statedExcused > 0 || excusedNames.length > 0) {
      countPairs.push(['excused', statedExcused]);
      tallies.push({ option: 'excused', stated: statedExcused, listed: excusedNames.length });
    }
    if (statedAbsent > 0 || absentNames.length > 0) {
      countPairs.push(['absent', statedAbsent]);
      tallies.push({ option: 'absent', stated: statedAbsent, listed: absentNames.length });
    }

    out.push({
      key: `${AK_JOURNALS_PARSER_ID}|${session.identifier}|${bodyKey}|p${currentPage}-${String(rollOrdinal)}`,
      bodyKey,
      sessionId: session.id,
      motionText,
      motionClassification: '{passage}',
      startDate: currentDate,
      result: statedYes > statedNo ? 'pass' : 'fail',
      billIdentifier,
      counts: countPairs,
      votes,
      tallies,
      sourceUrl: doc.url,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return out;
}

/**
 * Parses Alaska House and Senate BASIS journal HTML pages into Open States dump-shaped rows with
 * stated vs listed tally verification.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialAkUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    appendAll(parsedCalls, parseAkJournalDoc(doc, ctx, counts));
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? AK_BILLS_AND_LAWS_URL },
    counts,
  );
}
