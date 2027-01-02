// Michigan trial court judges directory (`mi-courts-directory`), reading the Michigan Supreme
// Court / State Court Administrative Office (SCAO) public county directory JSON endpoints
// (`https://www.courts.michigan.gov/api/directory/county/1` through `83`).
//
// Design rules:
// - Streams every county JSON payload strictly in memory and drops all phone numbers, emails,
//   street addresses, and staff rows before constructing `DirectoryRow` entries.
// - Resolves judges listed solely as `Chief Judge` (without a specific Circuit/District/Probate
//   court label) by joining against their latest election win in the 2022, 2024, and 2026
//   Michigan SOS vote files; any Chief Judge matching no court is held (never guessed).
// - On and after January 1, 2027, certified November 2026 judicial winners take precedence over
//   directory entries that have not yet been refreshed by SCAO.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import { ordinal } from '../../filings/adapters/ks-sos/contest-map.ts';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mi-courts-directory'] as const;

export const MI_COURTS_DIRECTORY_BASE_URL = 'https://www.courts.michigan.gov/api/directory/county/';
export const MI_COUNTY_COUNT = 83;
export const MI_NEW_TERM_START = '2027-01-01';

export const MI_COURTS_DIRECTORY: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Michigan Courts County Directory API (Circuit, District, and Probate Judges)',
  publisher: 'Michigan Supreme Court / State Court Administrative Office',
  url: `${MI_COURTS_DIRECTORY_BASE_URL}1`,
  hosts: ['www.courts.michigan.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.michigan.gov/terms-of-use/',
    sentence: 'Public Michigan Courts county judicial directory JSON API.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'role', 'termStart', 'selection'],
  notes:
    'Reads Circuit, District, and Probate Court judges from courts.michigan.gov/api/directory/county/1..83. Resolves bare Chief Judge entries against 2022/2024/2026 SOS vote winners and lets certified Nov 2026 winners supersede stale directory entries starting 2027-01-01.',
};

const MAX_COUNTY_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

export type MiCourtDirectoryRecord = {
  readonly countyName: string;
  readonly courtLabel: string;
  readonly title: string;
  readonly judgeName: string;
};

export type MiPriorJudicialWin = {
  readonly judgeName: string;
  readonly officeTitle: string;
  readonly electionYear: number;
  readonly electionDate: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly sourceUrl?: string;
};

/** Maps a Michigan SCAO court label + county name to the canonical `data/templates/mi/courts.yaml` title. */
export function canonicalMiCourtOfficeTitle(courtLabel: string, countyName: string): string | null {
  const clean = words(courtLabel);
  if (clean === '') return null;
  if (/\b(?:magistrate|referee|administrator|clerk|register|staff|mediator)\b/iu.test(clean)) {
    return null;
  }

  const circuit = /\b([1-9]\d?)(?:st|nd|rd|th)?\s+(?:judicial\s+)?circuit\b/iu.exec(clean);
  if (circuit?.[1] !== undefined) {
    const n = Number(circuit[1]);
    if (Number.isInteger(n) && n >= 1 && n <= 57) {
      return `Circuit Judge, ${ordinal(n)} Judicial Circuit`;
    }
  }

  const district =
    /\b([1-9]\d?)(?:st|nd|rd|th)?(?:\s*-?\s*([AB]))?\s+(?:judicial\s+)?district\b/iu.exec(clean);
  if (district?.[1] !== undefined && !/\bappeals\b/iu.test(clean)) {
    const n = Number(district[1]);
    const sub = district[2] ? `-${district[2].toUpperCase()}` : '';
    if (Number.isInteger(n) && n >= 1 && n <= 98) {
      return `District Judge, ${ordinal(n)}${sub} District`;
    }
  }

  if (/\bprobate\b/iu.test(clean)) {
    const explicit = /\b([A-Za-z.' -]+?)\s+county\s+probate\b/iu.exec(clean)?.[1];
    const base = words((explicit ?? countyName).replace(/\s+county$/iu, ''));
    if (base !== '') return `Judge of Probate, ${base} County`;
  }

  return null;
}

function isBareChiefJudgeTitle(title: string): boolean {
  return /^(?:hon(?:orable)?\.?\s+)?chief\s+judge(?:\s+pro\s+tem)?$/iu.test(words(title));
}

function isExcludedCourtRole(title: string): boolean {
  return /\b(?:court\s+administrator|administrator|clerk|magistrate|referee|probation|friend\s+of\s+the\s+court|register|recorder|staff|attorney|bailiff|former|retired|visiting)\b/iu.test(
    words(title),
  );
}

/** Extracts raw judge entries from one county JSON payload of `courts.michigan.gov/api/directory/county/<n>`. */
export function parseMiCountyDirectoryJson(
  payload: unknown,
  fallbackCountyName = '',
): readonly MiCourtDirectoryRecord[] {
  const out: MiCourtDirectoryRecord[] = [];
  type WalkRole = 'root' | 'court' | 'location' | 'judge' | 'unknown';

  const walk = (node: unknown, ctxCounty: string, ctxCourt: string, roleHint: WalkRole): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, ctxCounty, ctxCourt, roleHint);
      return;
    }
    if (typeof node !== 'object' || node === null) return;
    const rec = node as Record<string, unknown>;
    const hasCourtsArray = Array.isArray(rec['courts']);
    const hasLocationsArray = Array.isArray(rec['locations']);
    const hasJudgesArray = Array.isArray(rec['judges']);
    const ownName =
      typeof rec['name'] === 'string' && rec['name'].trim() !== '' ? words(rec['name']) : '';

    const explicitCounty =
      typeof rec['countyName'] === 'string' && rec['countyName'].trim() !== ''
        ? words(rec['countyName'])
        : typeof rec['county'] === 'string' && rec['county'].trim() !== ''
          ? words(rec['county'])
          : '';
    const nextCounty =
      explicitCounty !== ''
        ? explicitCounty
        : (roleHint === 'root' || hasCourtsArray) && ownName !== ''
          ? ownName
          : ctxCounty;

    const explicitCourt =
      typeof rec['courtName'] === 'string' && rec['courtName'].trim() !== ''
        ? words(rec['courtName'])
        : typeof rec['courtTitle'] === 'string' && rec['courtTitle'].trim() !== ''
          ? words(rec['courtTitle'])
          : typeof rec['courtType'] === 'string' && rec['courtType'].trim() !== ''
            ? words(rec['courtType'])
            : '';
    let nextCourt = explicitCourt !== '' ? explicitCourt : ctxCourt;
    if (explicitCourt === '' && ownName !== '') {
      if (roleHint === 'court' || (!hasCourtsArray && (hasLocationsArray || hasJudgesArray))) {
        if (roleHint !== 'location') {
          nextCourt = ownName;
        } else if (
          canonicalMiCourtOfficeTitle(nextCourt, nextCounty) === null &&
          canonicalMiCourtOfficeTitle(ownName, nextCounty) !== null
        ) {
          nextCourt = ownName;
        }
      }
    }

    const isContainerOnly =
      roleHint === 'root' ||
      roleHint === 'court' ||
      roleHint === 'location' ||
      hasCourtsArray ||
      hasLocationsArray;

    if (!isContainerOnly) {
      const rawName =
        typeof rec['fullName'] === 'string'
          ? rec['fullName']
          : typeof rec['judgeName'] === 'string'
            ? rec['judgeName']
            : typeof rec['name'] === 'string'
              ? rec['name']
              : typeof rec['firstName'] === 'string' && typeof rec['lastName'] === 'string'
                ? `${rec['firstName']} ${rec['lastName']}`
                : null;
      const rawTitle =
        typeof rec['title'] === 'string'
          ? rec['title']
          : typeof rec['position'] === 'string'
            ? rec['position']
            : typeof rec['role'] === 'string'
              ? rec['role']
              : '';

      if (
        rawName !== null &&
        rawName.trim() !== '' &&
        !isExcludedCourtRole(rawTitle) &&
        (roleHint === 'judge' || /\bjudge\b/iu.test(rawTitle || nextCourt))
      ) {
        out.push({
          countyName: nextCounty,
          courtLabel: nextCourt,
          title: words(rawTitle),
          judgeName: words(rawName),
        });
      }
    }

    for (const [k, v] of Object.entries(rec)) {
      if (typeof v !== 'object' || v === null || /address|phone|email|contact/iu.test(k)) continue;
      const lower = k.toLowerCase();
      const childRole: WalkRole =
        lower === 'courts'
          ? 'court'
          : lower === 'locations'
            ? 'location'
            : lower === 'judges'
              ? 'judge'
              : 'unknown';
      walk(v, nextCounty, nextCourt, childRole);
    }
  };

  walk(payload, words(fallbackCountyName), '', 'root');
  return out;
}

/**
 * Builds Michigan judicial `DirectoryRow` records from SCAO county directory entries, settling
 * bare `Chief Judge` rows from the judge's latest win in the 2022/2024/2026 election results
 * (`priorWins`), holding unmatched Chief Judges without guessing, and letting November 2026
 * certified winners supersede directory rows on/after `2027-01-01`.
 */
export function buildMiCourtDirectoryRows(input: {
  readonly records: readonly MiCourtDirectoryRecord[];
  readonly priorWins?: readonly MiPriorJudicialWin[];
  readonly sourceUrl: string;
  readonly readOn: string;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly settledChiefJudges: number;
  readonly heldChiefJudges: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(input.readOn).success) {
    return { rows: [], settledChiefJudges: 0, heldChiefJudges: 0, unread: [] };
  }

  // Index each judge's latest election win across 2022, 2024, and 2026.
  const latestWinByPerson = new Map<string, MiPriorJudicialWin>();
  for (const win of input.priorWins ?? []) {
    const holder = parseJudgeName(win.judgeName);
    if (holder === null) continue;
    const key = nameKey(holder.first, holder.last);
    if (!key) continue;
    const prev = latestWinByPerson.get(key);
    if (
      prev === undefined ||
      win.electionYear > prev.electionYear ||
      (win.electionYear === prev.electionYear && win.electionDate > prev.electionDate)
    ) {
      latestWinByPerson.set(key, win);
    }
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let settledChiefJudges = 0;
  let heldChiefJudges = 0;

  for (const rec of input.records) {
    if (isExcludedCourtRole(rec.title)) continue;
    const holder = parseJudgeName(rec.judgeName);
    if (holder === null) {
      unread.push(`${rec.courtLabel} | ${rec.judgeName}`);
      continue;
    }
    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;

    let officeTitle =
      canonicalMiCourtOfficeTitle(rec.courtLabel, rec.countyName) ??
      canonicalMiCourtOfficeTitle(rec.title, rec.countyName);
    let role: string | null = isBareChiefJudgeTitle(rec.title) ? 'Chief Judge' : null;
    let settledViaVote: MiPriorJudicialWin | null = null;

    if (officeTitle === null) {
      if (isBareChiefJudgeTitle(rec.title) || /\bchief\s+judge\b/iu.test(rec.title)) {
        const matchedWin = latestWinByPerson.get(personKey);
        if (matchedWin !== undefined) {
          officeTitle = matchedWin.officeTitle;
          settledViaVote = matchedWin;
          settledChiefJudges += 1;
          role = 'Chief Judge';
        } else {
          // Never guess which court an unmatched Chief Judge belongs to.
          heldChiefJudges += 1;
          continue;
        }
      } else {
        unread.push(`${rec.courtLabel} | ${rec.title} | ${rec.judgeName}`);
        continue;
      }
    }

    const dedupeKey = `${officeTitle}|${personKey}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: MI_COURTS_DIRECTORY.key,
        unit: { state: 'MI', name: 'Michigan', kind: null, county: null },
        officeTitle,
        holder,
        role,
        termStart: settledViaVote?.termStart ?? null,
        termEnd: settledViaVote?.termEnd ?? null,
        selection: 'elected',
        sourceUrl: input.sourceUrl,
        quote:
          settledViaVote !== null
            ? `${officeTitle} | Chief Judge ${holder.full} (court settled from ${String(settledViaVote.electionYear)} results)`
            : `${officeTitle} | ${holder.full}`,
        readOn: input.readOn,
      }),
    );
  }

  // On/after 2027-01-01, certified Nov 2026 judicial winners take office even if SCAO's directory
  // still shows the departing bench; add any Nov 2026 winners not already present on that court.
  if (input.readOn >= MI_NEW_TERM_START) {
    for (const win of input.priorWins ?? []) {
      if (win.electionYear !== 2026) continue;
      const holder = parseJudgeName(win.judgeName);
      if (holder === null) continue;
      const personKey = nameKey(holder.first, holder.last);
      if (!personKey) continue;
      const dedupeKey = `${win.officeTitle}|${personKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push(
        directoryRow({
          directory: MI_COURTS_DIRECTORY.key,
          unit: { state: 'MI', name: 'Michigan', kind: null, county: null },
          officeTitle: win.officeTitle,
          holder,
          termStart: win.termStart ?? MI_NEW_TERM_START,
          termEnd: win.termEnd ?? null,
          selection: 'elected',
          sourceUrl: win.sourceUrl ?? input.sourceUrl,
          quote: `November 2026 winner | ${win.officeTitle} | ${holder.full}`,
          readOn: input.readOn,
          asOf: win.electionDate,
        }),
      );
    }
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  return { rows, settledChiefJudges, heldChiefJudges, unread };
}

/** Reads Michigan's 83 county judicial directory endpoints from `courts.michigan.gov`. */
export async function readMiCourtsDirectory(
  ctx: RunContext,
  priorWins: readonly MiPriorJudicialWin[] = [],
): Promise<DirectoryRead> {
  const directory = MI_COURTS_DIRECTORY.key;
  const allRecords: MiCourtDirectoryRecord[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (let countyId = 1; countyId <= MI_COUNTY_COUNT; countyId += 1) {
    const url = `${MI_COURTS_DIRECTORY_BASE_URL}${String(countyId)}`;
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_COUNTY_BYTES,
      state: 'MI',
    });
    if (file.kind !== 'ok') {
      const outcome = readFailure(directory, file);
      if (outcome.kind === 'refused') refused.push(url);
      else failed.push(url);
      continue;
    }
    documents += 1;
    try {
      const parsedJson: unknown = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
      allRecords.push(...parseMiCountyDirectoryJson(parsedJson));
    } catch {
      failed.push(url);
    }
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: MI_COURTS_DIRECTORY.url, status: null };
    }
    return { kind: 'fetch_error', directory, url: MI_COURTS_DIRECTORY.url };
  }

  const built = buildMiCourtDirectoryRows({
    records: allRecords,
    priorWins,
    sourceUrl: MI_COURTS_DIRECTORY.url,
    readOn: ctx.today,
  });
  if (built.rows.length === 0) {
    return { kind: 'format', directory, url: MI_COURTS_DIRECTORY.url };
  }

  const cleaned = cleanRows(built.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, built.unread.length),
    refused,
    failed,
    unreadLines: [...built.unread],
  };
}
