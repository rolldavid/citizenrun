// Washington's state-published directories of local offices. The Secretary of State publishes no
// list of local officeholders; its County Elections Offices page gives each county's elections
// office and the link to that office's own page, which is what is read here (the page to find the
// county auditor and elections staff on, for the governing-body discovery). Its street addresses,
// post office boxes, phones, emails and hours are dropped at parse (D-084). MRSC's city and town
// profiles hold each city's form of government, class and council meeting time, but MRSC's terms
// forbid reproducing or using its content without written permission, so it gets no request
// (D-331 rule 6).
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const WA_COUNTY_OFFICES_PAGE =
  'https://www.sos.wa.gov/elections/voters/voter-registration/county-elections-offices';

export const WA_SOS_COUNTY_OFFICES: DirectorySource = {
  key: 'wa-sos-county-elections-offices',
  state: 'WA',
  name: 'County Elections Offices',
  publisher: 'Washington Secretary of State',
  url: WA_COUNTY_OFFICES_PAGE,
  hosts: ['www.sos.wa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.wa.gov/web-sites-privacy-policy',
    sentence: 'This is a public domain web site.',
    readOn: '2026-12-14',
  },
  fields: ['officeTitle', 'officePage'],
  notes:
    "Each county's elections office with the link to its own page; the page names no officeholder.",
};

export const WA_MRSC_PROFILES: DirectorySource = {
  key: 'wa-mrsc-city-profiles',
  state: 'WA',
  name: 'Washington City and Town Profiles',
  publisher: 'Municipal Research and Services Center of Washington',
  url: 'https://mrsc.org/research-tools/washington-city-and-town-profiles',
  hosts: ['mrsc.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'refuse',
    url: 'https://mrsc.org/privacy-and-terms',
    sentence:
      'Except as allowed by law (such as fair use) or as expressly permitted in connection with specific content, this website and its contents may not be reproduced, modified, distributed, displayed, performed, or used in any way without the prior written permission of MRSC or the third-party owner.',
    readOn: '2026-12-14',
  },
  fields: [],
  notes: 'Not read: its terms forbid use without written permission (D-331 rule 6).',
};

const PAGE_MAX_BYTES = 3_000_000;

/** A first address line that names the office rather than a street (`Auditor's Office`). */
const OFFICE_LABEL = /^[A-Za-z' ]*Office$/u;

/** The County Elections Offices table: one row per office with its own page. */
export function parseCountyOffices(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { rows: DirectoryRow[]; unread: string[] } {
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  $('table tbody tr').each((_, tr) => {
    const cells = $(tr).find('td');
    const county = words(cells.eq(0).text());
    if (county === '') return;
    const line1 = words(cells.eq(1).find('.address-line1').first().text());
    const label = OFFICE_LABEL.test(line1) ? line1 : null;
    const link = cells
      .eq(2)
      .find('a[href]')
      .filter((__, a) => words($(a).text()) === 'Location Website')
      .first();
    const officePage = officialUrl(link.attr('href'));
    if (officePage === null) {
      unread.push(county);
      return;
    }
    const key = `${county}|${label ?? ''}|${officePage}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: WA_SOS_COUNTY_OFFICES.key,
        unit: { state: 'WA', name: county, kind: 'county', county: null },
        officeTitle: label,
        officePage,
        sourceUrl: source.sourceUrl,
        quote: words(`${county} ${label ?? ''} Location Website`),
        readOn: source.readOn,
      }),
    );
  });
  return { rows, unread };
}

/** Reads the County Elections Offices page through the fetcher. */
export async function readWashingtonCountyOffices(ctx: RunContext): Promise<DirectoryRead> {
  const key = WA_SOS_COUNTY_OFFICES.key;
  const page = await fetchBody(ctx, WA_COUNTY_OFFICES_PAGE, {
    class: 'adapter',
    maxBytes: PAGE_MAX_BYTES,
    state: 'WA',
  });
  if (page.kind !== 'ok') return readFailure(key, page);
  const parsed = parseCountyOffices(Buffer.from(page.bytes).toString('utf8'), {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed.rows.length === 0) return { kind: 'not_found', directory: key, url: page.finalUrl };
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory: key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}

/** MRSC's profiles: its terms refuse automated use, so nothing is requested. */
export function readWashingtonMrsc(): DirectoryRead {
  return {
    kind: 'terms_refused',
    directory: WA_MRSC_PROFILES.key,
    sentence: WA_MRSC_PROFILES.terms.sentence ?? '',
  };
}

// ---------------------------------------------------------------------------
// Bounded Washington city-roster parsing & schedule conflict reconciliation
// ---------------------------------------------------------------------------

const WA_STAFF_OR_NON_ELECTED_RE =
  /\b(?:city\s+administrator|town\s+administrator|city\s+manager|town\s+manager|city\s+clerk|town\s+clerk|clerk[- ]treasurer|deputy\s+clerk|city\s+attorney|town\s+attorney|public\s+works|police\s+chief|fire\s+chief|finance\s+director|student\s+(?:council\s+)?representative|youth\s+representative|staff)\b/iu;

const WA_MAYOR_PRO_TEM_RE = /\b(?:mayor\s+pro\s+tem(?:pore)?|deputy\s+mayor|vice\s+mayor)\b/iu;
const WA_POSITION_RE =
  /\b(?:(?:position|pos\.?|seat|ward|district)\s*(?:#|no\.?\s*)?0*([0-9]+[a-z]?)|at[- ]large(?:\s+(?:position\s*)?0*([0-9]+))?)\b/iu;
const WA_ISO_END_RE = /\b(20\d{2}-\d{2}-\d{2})\b/u;
const WA_YEAR_END_RE = /\b(?:term\s+(?:ends?|expires?)[:\s]*|through\s+|-\s*)(20\d{2})\b/iu;

export type WaBoundedCityRosterResult = {
  readonly rows: readonly DirectoryRow[];
  readonly conflicts: readonly {
    readonly seat: string;
    readonly names: readonly string[];
    readonly reason: 'within_page_conflict' | 'spelling_conflict';
  }[];
  readonly unread: readonly string[];
  /** True when a 200 HTML page contained zero parseable elected rows (structure failure, never an empty board). */
  readonly structureFailure: boolean;
};

/**
 * Parses a bounded direct Washington municipal council/mayor HTML page (tables or bounded cards):
 * - requires person and role inside one bounded row (`tr`, `.member-row`, `li`, `article`);
 * - strips contact links/fields, skips administrative and student roles, and deduplicates
 *   Mayor Pro Tem titles so a councilmember never becomes an extra seat;
 * - detects within-page contradictions where two distinct people or spelling variants claim the
 *   same position on one page (e.g. Winthrop Position 1, Omak Position 1) and holds BOTH rather
 *   than picking first or last by page order;
 * - preserves explicit printed term end precision (`YYYY-MM-DD` vs `YYYY` vs `null` when undated);
 * - marks zero-role HTML pages as `structureFailure: true` (never an empty board).
 */
export function parseWaBoundedCityRosterHtml(
  html: string,
  opts: {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly county: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
    /** Approved council seat cap (e.g. Okanogan 7 + 1 mayor; Moxee 5 + 1 mayor). */
    readonly expectedCouncilSeats?: number | null;
    /** Printed roster publication date when stated on the page; null when omitted. */
    readonly asOf?: string | null;
  },
): WaBoundedCityRosterResult {
  const $ = load(html);
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();

  type CandidateSlot = {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
    readonly rawName: string;
    readonly vacant: boolean;
    readonly termEnd: string | null;
    readonly quote: string;
  };

  const candidates: CandidateSlot[] = [];
  const unread: string[] = [];

  const containers = $('table tbody tr, table tr, .council-member, .official-row, article.member')
    .toArray()
    .filter((el) => {
      if (el.tagName.toLowerCase() === 'tr') {
        return $(el).find('td').length >= 2;
      }
      return true;
    });

  for (const el of containers) {
    const node = $(el);
    let rawRole = '';
    let rawName = '';
    let rawTerm = '';

    if (el.tagName.toLowerCase() === 'tr') {
      const tds = node.find('td').toArray();
      rawRole = words($(tds[0]).text());
      rawName = words($(tds[1]).text());
      rawTerm = tds
        .slice(2)
        .map((c) => words($(c).text()))
        .join(' ');
    } else {
      rawRole = words(node.find('.position, .title, .role, h3, h4').first().text());
      rawName = words(node.find('.name, .member-name, strong').first().text());
      rawTerm = words(node.find('.term, .term-end, .expires').first().text());
    }

    if (rawRole === '' && rawName === '') continue;
    const combinedRole = `${rawRole} ${rawTerm}`;
    if (WA_STAFF_OR_NON_ELECTED_RE.test(rawRole) || WA_STAFF_OR_NON_ELECTED_RE.test(rawName)) {
      continue;
    }

    const isProTem = WA_MAYOR_PRO_TEM_RE.test(rawRole);
    const isMayorOnly =
      /\bmayor\b/iu.test(rawRole) &&
      !isProTem &&
      !/\bcouncil|position|pos\.?|seat\b/iu.test(rawRole);
    const posMatch = WA_POSITION_RE.exec(rawRole);
    let seat: string | null = null;
    if (posMatch !== null) {
      if (/\bat[- ]large\b/iu.test(posMatch[0])) {
        seat = posMatch[2] !== undefined ? `At-Large ${posMatch[2]}` : 'At-Large';
      } else if (posMatch[1] !== undefined) {
        const prefix = /\bward\b/iu.test(posMatch[0])
          ? 'Ward'
          : /\bdistrict\b/iu.test(posMatch[0])
            ? 'District'
            : 'Position';
        seat = `${prefix} ${posMatch[1]}`;
      }
    }

    if (!isMayorOnly && seat === null && !/\bcouncil|mayor\b/iu.test(rawRole)) continue;

    const isoEnd = WA_ISO_END_RE.exec(combinedRole)?.[1] ?? null;
    const yearEnd = isoEnd === null ? (WA_YEAR_END_RE.exec(combinedRole)?.[1] ?? null) : null;
    const termEnd = isoEnd ?? yearEnd;

    const officeTitle = isMayorOnly ? 'Mayor' : 'Councilmember';
    const bodyName = isMayorOnly
      ? null
      : opts.unitKind === 'town'
        ? 'Town Council'
        : 'City Council';
    const role = isProTem ? 'Mayor Pro Tem' : null;

    if (isExplicitVacancyText(rawName)) {
      candidates.push({
        officeTitle,
        bodyName,
        seat,
        role,
        rawName: 'Vacant',
        vacant: true,
        termEnd,
        quote: words(`${opts.unitName} | ${rawRole} | Vacant`),
      });
      continue;
    }

    if (looksPersonal(rawName)) {
      unread.push(`${opts.unitName} ${rawRole}: dropped contact-like text`);
      continue;
    }

    candidates.push({
      officeTitle,
      bodyName,
      seat,
      role,
      rawName,
      vacant: false,
      termEnd,
      quote: words(`${opts.unitName} | ${rawRole} | ${rawName}`),
    });
  }

  if (candidates.length === 0) {
    return { rows: [], conflicts: [], unread, structureFailure: true };
  }

  // Group by canonical position key to detect within-page contradictions (Winthrop Pos 1 / Omak Pos 1)
  // and deduplicate repeated Mayor Pro Tem entries.
  const bySlot = new Map<string, CandidateSlot[]>();
  for (const c of candidates) {
    const slotKey = `${c.officeTitle}|${c.seat ?? c.rawName.toLowerCase()}`;
    const list = bySlot.get(slotKey) ?? [];
    list.push(c);
    bySlot.set(slotKey, list);
  }

  const conflicts: {
    readonly seat: string;
    readonly names: readonly string[];
    readonly reason: 'within_page_conflict' | 'spelling_conflict';
  }[] = [];
  const rawRows: DirectoryRow[] = [];

  for (const [, group] of bySlot) {
    const first = group[0];
    if (first === undefined) continue;
    const namedEntries = group.filter((g) => !g.vacant);
    const hasVacant = group.some((g) => g.vacant);

    const distinctExactNames = [...new Set(namedEntries.map((g) => g.rawName.trim()))];
    if (distinctExactNames.length > 1 || (distinctExactNames.length >= 1 && hasVacant)) {
      const parsedKeys = distinctExactNames.map((n) => {
        const h = holderName(n);
        return h?.last?.toLowerCase() ?? n.toLowerCase();
      });
      const sameLast = new Set(parsedKeys).size === 1 && !hasVacant;
      conflicts.push({
        seat: first.seat ?? first.officeTitle,
        names: hasVacant ? [...distinctExactNames, 'Vacant'] : distinctExactNames,
        reason: sameLast ? 'spelling_conflict' : 'within_page_conflict',
      });
      continue;
    }

    const chosen = namedEntries[0] ?? first;
    if (chosen.vacant) {
      rawRows.push(
        directoryRow({
          directory: WA_SOS_COUNTY_OFFICES.key,
          unit: {
            state: 'WA',
            name: opts.unitName,
            kind: opts.unitKind,
            county: opts.county,
          },
          officeTitle: chosen.officeTitle,
          bodyName: chosen.bodyName,
          seat: chosen.seat,
          holder: null,
          role: chosen.role,
          termEnd: chosen.termEnd,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: chosen.quote,
          readOn: opts.readOn,
          asOf: opts.asOf ?? null,
          vacant: true,
        }),
      );
      continue;
    }

    const holder = holderName(chosen.rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(chosen.rawName, holder)
    ) {
      unread.push(`${opts.unitName} ${chosen.seat ?? chosen.officeTitle}: unparsed name`);
      continue;
    }

    // Merge Mayor Pro Tem role if a second panel listed the same person on the same seat.
    const mergedRole = group.find((g) => g.role !== null)?.role ?? chosen.role;
    const mergedTermEnd = group.find((g) => g.termEnd !== null)?.termEnd ?? chosen.termEnd;

    rawRows.push(
      directoryRow({
        directory: WA_SOS_COUNTY_OFFICES.key,
        unit: {
          state: 'WA',
          name: opts.unitName,
          kind: opts.unitKind,
          county: opts.county,
        },
        officeTitle: chosen.officeTitle,
        bodyName: chosen.bodyName,
        seat: chosen.seat,
        holder,
        role: mergedRole,
        termEnd: mergedTermEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: chosen.quote,
        readOn: opts.readOn,
        asOf: opts.asOf ?? null,
      }),
    );
  }

  // Enforce approved council size cap (e.g. Okanogan 7 council + 1 mayor, never 8 in council).
  const councilRows = rawRows.filter((r) => r.officeTitle === 'Councilmember');
  if (
    opts.expectedCouncilSeats !== undefined &&
    opts.expectedCouncilSeats !== null &&
    councilRows.length > opts.expectedCouncilSeats
  ) {
    return {
      rows: [],
      conflicts: [
        ...conflicts,
        {
          seat: 'City Council',
          names: councilRows.map((r) => r.holder?.full ?? 'Vacant'),
          reason: 'within_page_conflict',
        },
      ],
      unread,
      structureFailure: false,
    };
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    conflicts,
    unread,
    structureFailure: false,
  };
}

export type WaCityScheduleConflictInput = {
  readonly seat: string;
  readonly scheduleIncumbent: string | null;
  readonly scheduleVacant?: boolean;
  readonly cityRosterName: string | null;
  readonly cityRosterVacant?: boolean;
  readonly pageConflict?: boolean;
  /** True when an upcoming agenda schedules an oath/appointment not yet backed by signed minutes. */
  readonly agendaScheduledOathOnly?: boolean;
};

export type WaCityScheduleConflictOutcome = {
  readonly seat: string;
  readonly decision:
    | 'agreed'
    | 'city_fills_schedule_blank'
    | 'city_vacancy_conflicts_with_schedule'
    | 'page_conflict_held'
    | 'agenda_oath_held_until_minutes'
    | 'name_conflict_needs_auditor_check'
    | 'unresolved_blank';
  readonly triggerImmediateMinutesCheck: boolean;
};

/**
 * Reconciles direct Washington city-roster observations against VoteWA scheduled-race rows:
 * - Palouse Seats 3 & 6 / Harrington / Mossyrock / Endicott / South Prairie: blank schedule +
 *   direct city name -> `city_fills_schedule_blank` (audit/minutes verification before promotion);
 * - Palouse Seat 2 / Bellevue Pos 1 / Wilson Creek Mayor: explicit city vacancy vs schedule name ->
 *   `city_vacancy_conflicts_with_schedule` (never lets an old schedule prove a vacancy ended);
 * - Winthrop Pos 1 / Omak Pos 1: within-page conflict -> `page_conflict_held`;
 * - Bingen Pos 3 & 4: vacant roster + scheduled agenda oath -> `agenda_oath_held_until_minutes`
 *   (agenda items never bind officeholding without approved minutes or executed oaths).
 */
export function reconcileWaCityRosterWithSchedule(
  inputs: readonly WaCityScheduleConflictInput[],
): readonly WaCityScheduleConflictOutcome[] {
  return inputs.map((item): WaCityScheduleConflictOutcome => {
    if (item.pageConflict === true) {
      return {
        seat: item.seat,
        decision: 'page_conflict_held',
        triggerImmediateMinutesCheck: true,
      };
    }
    if (item.agendaScheduledOathOnly === true && item.cityRosterVacant === true) {
      return {
        seat: item.seat,
        decision: 'agenda_oath_held_until_minutes',
        triggerImmediateMinutesCheck: true,
      };
    }
    const schedName = item.scheduleIncumbent?.trim() || null;
    const cityName = item.cityRosterName?.trim() || null;

    if (item.cityRosterVacant === true && schedName !== null) {
      return {
        seat: item.seat,
        decision: 'city_vacancy_conflicts_with_schedule',
        triggerImmediateMinutesCheck: true,
      };
    }
    if (schedName === null && cityName !== null) {
      return {
        seat: item.seat,
        decision: 'city_fills_schedule_blank',
        triggerImmediateMinutesCheck: true,
      };
    }
    if (schedName !== null && cityName !== null) {
      const a = holderName(schedName);
      const b = holderName(cityName);
      const sameKey =
        a?.first && b?.first && a.last && b.last
          ? nameKey(a.first, a.last) === nameKey(b.first, b.last)
          : schedName.toLowerCase() === cityName.toLowerCase();
      return {
        seat: item.seat,
        decision: sameKey ? 'agreed' : 'name_conflict_needs_auditor_check',
        triggerImmediateMinutesCheck: !sameKey,
      };
    }
    return {
      seat: item.seat,
      decision: 'unresolved_blank',
      triggerImmediateMinutesCheck: item.cityRosterVacant === true || item.scheduleVacant === true,
    };
  });
}
