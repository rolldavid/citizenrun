// South Carolina General Assembly REST JSON roll-call parser (`sc-votes`): reads keyless JSON
// from `https://rest.scstatehouse.gov/` (`sessions` to map biennium identifiers to session numbers
// such as `126` or `127`, and `vote/<session>/house` + `vote/<session>/senate` returning every
// chamber roll call with stated `STATS` tallies and per-member `SPONSORS` votes).
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const SC_VOTES_PARSER_ID = 'sc-votes';
export const SC_VOTES_HOST = 'rest.scstatehouse.gov';

const SC_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'rest.scstatehouse.gov',
  'www.scstatehouse.gov',
  'scstatehouse.gov',
]);

export type ScChamber = 'house' | 'senate';

/** Official South Carolina REST sessions catalog URL. */
export const SC_SESSIONS_URL = `https://${SC_VOTES_HOST}/sessions`;

/** Official South Carolina REST chamber votes URL for a numeric session (e.g., `127`). */
export function scChamberVotesUrl(sessionNumber: number | string, chamber: ScChamber): string {
  return `https://${SC_VOTES_HOST}/vote/${String(sessionNumber)}/${chamber}`;
}

/** Official South Carolina human-readable vote history URL for a vote `KEY`. */
export function scVoteHistoryUrl(voteKey: string | number): string {
  return `https://www.scstatehouse.gov/votehistory.php?KEY=${String(voteKey)}`;
}

type ScSessionRow = {
  readonly SESS_NUMBER?: string | number | null;
  readonly SESS_START_DATE?: string | null;
  readonly SESS_END_DATE?: string | null;
};

type ScSponsorVoteRow = {
  readonly HOWVOTED?: string | null;
  readonly FULL_NAME?: string | null;
  readonly CHAMBER_NAME?: string | null;
};

type ScChoiceRow = {
  readonly KEY?: string | number | null;
  readonly RESULT?: string | number | null;
  readonly RESULTTEXT?: string | null;
  readonly YEAS?: string | number | null;
  readonly NAYS?: string | number | null;
  readonly STATS?: Readonly<Record<string, number | string | null | undefined>> | null;
  readonly SPONSORS?: readonly ScSponsorVoteRow[] | null;
};

type ScVoteRow = {
  readonly KEY?: string | number | null;
  readonly CHAMBER?: string | null;
  readonly VOTE_NUMBER?: string | number | null;
  readonly SESS_NUMBER?: string | number | null;
  readonly BILL_NUMBER?: string | number | null;
  readonly MOTION?: string | null;
  readonly VOTETIME?: string | null;
  readonly SESSIONDAY?: string | null;
  readonly CHOICES?: readonly ScChoiceRow[] | null;
};

const VOTE_PATH_RE = /^\/vote\/(\d+)\/(house|senate)\/?$/iu;

function isOfficialScUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && SC_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseScDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

/**
 * Normalizes a South Carolina numeric bill number into `S <n>` (1–2999) or `H <n>` (3000+),
 * following South Carolina General Assembly statutory bill numbering.
 */
function scBillIdentifier(rawBillNumber: string | number | null | undefined): string | null {
  if (rawBillNumber === null || rawBillNumber === undefined) return null;
  const text = squash(String(rawBillNumber));
  if (text === '') return null;
  const prefixed = /^([HS])\s*\.?\s*0*(\d+)$/iu.exec(text);
  if (prefixed !== null) return measureId(prefixed[1] ?? '', prefixed[2] ?? '');
  if (!/^\d+$/u.test(text)) return null;
  const num = Number(text);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return measureId(num >= 3000 ? 'H' : 'S', num);
}

/** Flips `"Last, First M."` into `"First M. Last"` for cleaner roster resolution. */
function scMemberName(row: ScSponsorVoteRow): string {
  const full = squash(row.FULL_NAME ?? '');
  if (full !== '') {
    const comma = full.indexOf(',');
    if (comma > 0) {
      const last = squash(full.slice(0, comma));
      const first = squash(full.slice(comma + 1));
      if (first !== '' && last !== '') return `${first} ${last}`;
    }
    return full;
  }
  return squash(row.CHAMBER_NAME ?? '').replace(/^(?:Representative|Senator)\s+/iu, '');
}

function voteOptionFromSc(code: string | null | undefined): string {
  const upper = squash(code ?? '').toUpperCase();
  if (upper === 'Y' || upper === 'YEA' || upper === 'YES') return 'yes';
  if (upper === 'N' || upper === 'NAY' || upper === 'NO') return 'no';
  if (upper === 'EA' || upper === 'EXC') return 'excused';
  if (upper === 'AB' || upper === 'ABSTAIN') return 'abstain';
  if (upper === 'PR' || upper === 'PRES') return 'other';
  return 'not voting';
}

/**
 * Maps South Carolina biennium identifiers (e.g., `2025-2026` -> `126`, `2027-2028` -> `127`)
 * from `https://rest.scstatehouse.gov/sessions`.
 */
export function parseScSessions(body: string): Map<string, number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('sc-votes sessions payload is not valid JSON');
  }
  const data = (parsed as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) {
    throw new OwnSiteFormatError('sc-votes sessions payload missing data array');
  }
  const out = new Map<string, number>();
  for (const row of data as readonly ScSessionRow[]) {
    const num = Number(row.SESS_NUMBER);
    if (!Number.isInteger(num) || num <= 0) continue;
    out.set(String(num), num);
    const startYear = squash(row.SESS_START_DATE ?? '').slice(0, 4);
    const endYear = squash(row.SESS_END_DATE ?? '').slice(0, 4);
    if (/^\d{4}$/u.test(startYear) && /^\d{4}$/u.test(endYear)) {
      out.set(`${startYear}-${endYear}`, num);
    }
  }
  return out;
}

/**
 * Parses South Carolina REST chamber vote JSON documents into Open States dump-shaped rows,
 * checking stated `STATS` counts against listed `SPONSORS` votes.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const parsedCalls: ParsedRollCall[] = [];

  for (const doc of documents) {
    if (!isOfficialScUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const pathMatch = VOTE_PATH_RE.exec(new URL(doc.url).pathname);
    if (pathMatch === null) {
      throw new OwnSiteFormatError('sc-votes document URL is not a chamber vote endpoint');
    }
    const sessNum = pathMatch[1] ?? '';
    const urlChamber = (pathMatch[2] ?? '').toLowerCase() as ScChamber;

    let parsed: unknown;
    try {
      parsed = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('sc-votes chamber vote document is not valid JSON');
    }
    const data = (parsed as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) {
      throw new OwnSiteFormatError('sc-votes chamber vote document missing data array');
    }

    for (let idx = 0; idx < data.length; idx += 1) {
      const row = data[idx] as ScVoteRow | undefined;
      if (row === undefined) continue;
      const date = parseScDate(row.VOTETIME ?? row.SESSIONDAY);
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }

      const chamberFlag = squash(row.CHAMBER ?? '').toUpperCase();
      const bodyKey =
        chamberFlag === 'H'
          ? 'sc-house'
          : chamberFlag === 'S'
            ? 'sc-senate'
            : urlChamber === 'house'
              ? 'sc-house'
              : 'sc-senate';
      if (ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }

      const session = sessionFor(ctx.sessions, date, () => true, null);
      if (session === null) {
        bump(counts, 'session_unknown');
        continue;
      }

      const choices: readonly ScChoiceRow[] = Array.isArray(row.CHOICES)
        ? (row.CHOICES as readonly ScChoiceRow[])
        : [];
      const billIdentifier = scBillIdentifier(row.BILL_NUMBER);
      const motionText = squash(row.MOTION ?? '') || 'Roll Call Vote';
      const voteKey = squash(String(row.KEY ?? row.VOTE_NUMBER ?? idx));

      for (let ci = 0; ci < choices.length; ci += 1) {
        const choice = choices[ci];
        if (choice === undefined) continue;
        const sponsors: readonly ScSponsorVoteRow[] = Array.isArray(choice.SPONSORS)
          ? (choice.SPONSORS as readonly ScSponsorVoteRow[])
          : [];
        if (sponsors.length === 0) continue;

        const votes: { readonly option: string; readonly name: string }[] = [];
        const listed: Record<string, number> = {};
        for (const sp of sponsors) {
          const name = scMemberName(sp);
          if (name === '') continue;
          const option = voteOptionFromSc(sp.HOWVOTED);
          votes.push({ option, name });
          listed[option] = (listed[option] ?? 0) + 1;
        }

        const stats = choice.STATS ?? {};
        const statNum = (k: string, fallback: number): number => {
          const raw = stats[k];
          if (raw === null || raw === undefined || raw === '') return fallback;
          const n = Number(raw);
          return Number.isFinite(n) ? n : fallback;
        };

        const statedYes = statNum('Yeas', Number(choice.YEAS ?? listed['yes'] ?? 0));
        const statedNo = statNum('Nays', Number(choice.NAYS ?? listed['no'] ?? 0));
        const statedNv = statNum('N/V', listed['not voting'] ?? 0);
        const statedEa = statNum('Exc. Abs.', listed['excused'] ?? 0);
        const statedAbstain = statNum('Abstain', listed['abstain'] ?? 0);
        const statedPres = statNum('Pres.', listed['other'] ?? 0);

        const countPairs: [string, number][] = [
          ['yes', statedYes],
          ['no', statedNo],
        ];
        const tallies: { option: string; stated: number; listed: number }[] = [
          { option: 'yes', stated: statedYes, listed: listed['yes'] ?? 0 },
          { option: 'no', stated: statedNo, listed: listed['no'] ?? 0 },
        ];
        const extras: readonly (readonly [string, number])[] = [
          ['not voting', statedNv],
          ['excused', statedEa],
          ['abstain', statedAbstain],
          ['other', statedPres],
        ];
        for (const [opt, stated] of extras) {
          const listedCount = listed[opt] ?? 0;
          if (stated > 0 || listedCount > 0) {
            countPairs.push([opt, stated]);
            tallies.push({ option: opt, stated, listed: listedCount });
          }
        }

        const resultText = squash(choice.RESULTTEXT ?? '').toLowerCase();
        const result: 'pass' | 'fail' =
          resultText !== ''
            ? /\b(?:fail|defeat|reject|lost|table)\b/u.test(resultText)
              ? 'fail'
              : 'pass'
            : String(choice.RESULT ?? '') === '1'
              ? 'pass'
              : statedYes > statedNo
                ? 'pass'
                : 'fail';

        const choiceKey = squash(String(choice.KEY ?? ci));
        parsedCalls.push({
          key: `${SC_VOTES_PARSER_ID}|${sessNum}|${bodyKey}|${voteKey}|${choiceKey}`,
          bodyKey,
          sessionId: session.id,
          motionText,
          motionClassification: /\b(?:pass|adopt|concur|override|read|third reading)\b/iu.test(
            motionText,
          )
            ? '{passage}'
            : '{}',
          startDate: date,
          result,
          billIdentifier,
          counts: countPairs,
          votes,
          tallies,
          sourceUrl: voteKey !== '' ? scVoteHistoryUrl(voteKey) : doc.url,
          dedupeKey: null,
          venue: 'floor',
        });
      }
    }
  }

  return assembleRows(parsedCalls, { ...ctx, url: documents[0]?.url ?? SC_SESSIONS_URL }, counts);
}
