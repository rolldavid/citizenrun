// Idaho Legislature HTML roll-call parser (`id-votes`): reads session legislation listings
// (`https://legislature.idaho.gov/sessioninfo/<year>/legislation/`) and individual bill status
// pages (`/sessioninfo/<year>/legislation/<BILL>/`) whose action history tables embed every
// House and Senate floor roll call with stated `Y-N-A` tallies and member lists.
import { load } from 'cheerio';
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { NameResolveHint, OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const ID_VOTES_PARSER_ID = 'id-votes';
export const ID_VOTES_HOST = 'legislature.idaho.gov';

const ID_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'legislature.idaho.gov',
  'www.legislature.idaho.gov',
]);

/** Official Idaho session legislation listing URL (e.g., `2027`). */
export function idLegislationListUrl(year: number): string {
  return `https://${ID_VOTES_HOST}/sessioninfo/${String(year)}/legislation/`;
}

/** Official Idaho bill status page URL (e.g., `2027`, `H0500`). */
export function idBillPageUrl(year: number, billCode: string): string {
  const clean = billCode
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/gu, '');
  return `https://${ID_VOTES_HOST}/sessioninfo/${String(year)}/legislation/${clean}/`;
}

export type IdBillLink = {
  readonly url: string;
  readonly year: number;
  readonly billCode: string;
};

const BILL_PATH_RE = /^\/sessioninfo\/(\d{4})\/legislation\/([HS][A-Z]*\d+[A-Z]*)\/?$/iu;
const SHORT_DATE_RE = /^(\d{2})\/(\d{2})$/u;
const VOTE_HEAD_RE = /\b(PASSED|FAILED)\s*[-–—]\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\b/iu;
const DISTRICT_PAREN_RE = /^(.+?)\s*\((\d+)\)$/u;
const SUB_PAREN_RE = /^(.+?)\s*\(([^()]+)\)$/u;

function isOfficialIdUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && ID_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function normalizeIdBill(billCode: string): string | null {
  const match = /^([A-Z]+)0*(\d+)/iu.exec(billCode.trim().toUpperCase());
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/** Extracts bill page links from an Idaho session legislation listing page. */
export function parseIdBillLinks(html: string, baseUrl: string): IdBillLink[] {
  const $ = load(html);
  const seen = new Set<string>();
  const out: IdBillLink[] = [];
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (href === undefined) return;
    let resolved: URL;
    try {
      resolved = new URL(href.trim(), baseUrl);
    } catch {
      return;
    }
    if (!isOfficialIdUrl(resolved.href)) return;
    const match = BILL_PATH_RE.exec(resolved.pathname);
    if (match === null) return;
    const year = Number(match[1]);
    const billCode = (match[2] ?? '').toUpperCase();
    const canonical = idBillPageUrl(year, billCode);
    if (seen.has(canonical)) return;
    seen.add(canonical);
    out.push({ url: canonical, year, billCode });
  });
  return out;
}

function parseIdNameList(
  raw: string,
): { readonly name: string; readonly hint?: NameResolveHint }[] {
  const cleaned = squash(raw);
  if (cleaned === '' || /^none\.?$/iu.test(cleaned)) return [];
  const out: { readonly name: string; readonly hint?: NameResolveHint }[] = [];
  for (const part of cleaned.split(',')) {
    const token = squash(part).replace(/\.$/u, '');
    if (token === '' || /^none$/iu.test(token)) continue;
    const distMatch = DISTRICT_PAREN_RE.exec(token);
    if (distMatch !== null) {
      const name = squash(distMatch[1] ?? '');
      const district = distMatch[2] ?? '';
      if (name !== '') out.push({ name, hint: { district } });
      continue;
    }
    // Temporary substitutes appear as `Substitute(Member)` — retain the member name if non-empty.
    const subMatch = SUB_PAREN_RE.exec(token);
    if (subMatch !== null) {
      const primary = squash(subMatch[1] ?? '');
      if (primary !== '') out.push({ name: primary });
      continue;
    }
    out.push({ name: token });
  }
  return out;
}

function extractSectionList(lines: readonly string[], labelPattern: RegExp): string | null {
  for (const line of lines) {
    const match = labelPattern.exec(line);
    if (match?.[1] !== undefined) return match[1];
  }
  return null;
}

/**
 * Parses Idaho bill status HTML pages into Open States dump-shaped rows, tracking chamber
 * transitions across the bill history table and checking stated `Y-N-A` tallies against member lists.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialIdUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathMatch = BILL_PATH_RE.exec(new URL(doc.url).pathname);
    if (pathMatch === null) {
      throw new OwnSiteFormatError('id-votes document URL is not a bill status page');
    }
    const year = Number(pathMatch[1]);
    const billCode = (pathMatch[2] ?? '').toUpperCase();
    const billIdentifier = normalizeIdBill(billCode);
    let currentChamber: 'id-house' | 'id-senate' = billCode.startsWith('S')
      ? 'id-senate'
      : 'id-house';

    const $ = load(doc.body);
    const bodyRoot = $('body').first();
    let lastDate: string | null = null;
    let voteSeq = 0;

    bodyRoot.find('tr').each((_, tr) => {
      const tds = $(tr).children('td');
      if (tds.length < 2) return;

      let dateCellText = '';
      let actionTd = tds.eq(1);
      if (tds.length >= 3) {
        const firstText = squash(tds.eq(0).text());
        const secondText = squash(tds.eq(1).text());
        if (SHORT_DATE_RE.test(firstText)) {
          dateCellText = firstText;
          actionTd = tds.eq(1);
        } else if (SHORT_DATE_RE.test(secondText)) {
          dateCellText = secondText;
          actionTd = tds.eq(2);
        } else if (firstText === '' && secondText === '') {
          actionTd = tds.eq(2);
        } else {
          dateCellText = secondText;
          actionTd = tds.eq(2);
        }
      } else {
        dateCellText = squash(tds.eq(0).text());
        actionTd = tds.eq(1);
      }

      const dateMatch = SHORT_DATE_RE.exec(dateCellText);
      if (dateMatch !== null) {
        const parsedDay = isoDay(year, Number(dateMatch[1]), Number(dateMatch[2]));
        if (parsedDay !== null) lastDate = parsedDay;
      }

      const rawActionHtml = actionTd.html() ?? '';
      const lines = rawActionHtml
        .split(/<br\s*\/?>/iu)
        .map((part) => squash(load(`<div>${part}</div>`)('div').first().text()))
        .filter((line) => line !== '');
      const fullActionText = lines.join(' ');

      if (/\bReceived from the House\b/iu.test(fullActionText)) {
        currentChamber = 'id-senate';
      } else if (/\bReceived from the Senate\b/iu.test(fullActionText)) {
        currentChamber = 'id-house';
      } else if (/\bReturned from Senate\b/iu.test(fullActionText)) {
        currentChamber = 'id-house';
      } else if (/\bReturned from House\b/iu.test(fullActionText)) {
        currentChamber = 'id-senate';
      }

      const voteHead = VOTE_HEAD_RE.exec(lines[0] ?? fullActionText);
      if (voteHead === null) return;
      const ayesRaw = extractSectionList(lines, /^AYES\s*[-–—:]\s*(.*)$/iu);
      const naysRaw = extractSectionList(lines, /^NAYS\s*[-–—:]\s*(.*)$/iu);
      const absentRaw = extractSectionList(
        lines,
        /^Absent(?:\s+and\s+excused)?\s*[-–—:]\s*(.*)$/iu,
      );
      if (ayesRaw === null && naysRaw === null) return;

      voteSeq += 1;
      if (lastDate === null) {
        bump(counts, 'rows_bad_date');
        return;
      }
      if (ctx.from !== undefined && lastDate < ctx.from) {
        bump(counts, 'before_from');
        return;
      }

      const statedYes = Number(voteHead[2]);
      const statedNo = Number(voteHead[3]);
      const statedAbsent = Number(voteHead[4]);
      const totalStated = statedYes + statedNo + statedAbsent;

      // Cross-check chamber against Idaho's 70-seat House and 35-seat Senate totals when clear.
      let bodyKey: 'id-house' | 'id-senate' = currentChamber;
      if (totalStated > 35 && totalStated <= 70) bodyKey = 'id-house';
      else if (totalStated > 0 && totalStated <= 35 && currentChamber === 'id-senate') {
        bodyKey = 'id-senate';
      }

      if (ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        return;
      }
      const yearStr = String(year);
      const session = sessionFor(
        ctx.sessions,
        lastDate,
        (s) => s.identifier === yearStr || s.identifier.startsWith(yearStr),
        yearStr,
      );
      if (session === null) {
        bump(counts, 'session_unknown');
        return;
      }

      const yesMembers = parseIdNameList(ayesRaw ?? '');
      const noMembers = parseIdNameList(naysRaw ?? '');
      const absentMembers = parseIdNameList(absentRaw ?? '');

      const votes: {
        readonly option: string;
        readonly name: string;
        readonly hint?: NameResolveHint;
      }[] = [
        ...yesMembers.map((m) => ({
          option: 'yes',
          name: m.name,
          ...(m.hint ? { hint: m.hint } : {}),
        })),
        ...noMembers.map((m) => ({
          option: 'no',
          name: m.name,
          ...(m.hint ? { hint: m.hint } : {}),
        })),
        ...absentMembers.map((m) => ({
          option: 'absent',
          name: m.name,
          ...(m.hint ? { hint: m.hint } : {}),
        })),
      ];

      const rawLead = squash((lines[0] ?? '').replace(VOTE_HEAD_RE, '').replace(/[-–—\s]+$/u, ''));
      const motionText = rawLead !== '' ? rawLead : 'Floor Roll Call';
      const result: 'pass' | 'fail' =
        (voteHead[1] ?? '').toUpperCase() === 'PASSED' ? 'pass' : 'fail';

      const countPairs: [string, number][] = [
        ['yes', statedYes],
        ['no', statedNo],
      ];
      const tallies: { option: string; stated: number; listed: number }[] = [
        { option: 'yes', stated: statedYes, listed: yesMembers.length },
        { option: 'no', stated: statedNo, listed: noMembers.length },
      ];
      if (statedAbsent > 0 || absentMembers.length > 0) {
        countPairs.push(['absent', statedAbsent]);
        tallies.push({ option: 'absent', stated: statedAbsent, listed: absentMembers.length });
      }

      parsedCalls.push({
        key: `${ID_VOTES_PARSER_ID}|${yearStr}|${billCode}|${bodyKey}|${String(voteSeq)}|${lastDate}`,
        bodyKey,
        sessionId: session.id,
        motionText,
        motionClassification: /\b(?:third time|passage|concur|adopt|override)\b/iu.test(motionText)
          ? '{passage}'
          : '{}',
        startDate: lastDate,
        result,
        billIdentifier,
        counts: countPairs,
        votes,
        tallies,
        sourceUrl: doc.url,
        dedupeKey: null,
        venue: 'floor',
      });
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? idLegislationListUrl(2027) },
    counts,
  );
}
