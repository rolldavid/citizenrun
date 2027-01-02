// Oregon Legislative Information System OData roll-call parser (`or-odata`): reads keyless OData
// JSON from `https://api.oregonlegislature.gov/odata/odataservice.svc/MeasureVotes`, grouping
// individual member rows by `MeasureHistoryId` into floor roll calls.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, measureId, sessionFor, squash } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const OR_ODATA_PARSER_ID = 'or-odata';
export const OR_ODATA_HOST = 'api.oregonlegislature.gov';
export const OR_MEASURE_VOTES_BASE_URL =
  'https://api.oregonlegislature.gov/odata/odataservice.svc/MeasureVotes';

const OR_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'api.oregonlegislature.gov',
  'olis.oregonlegislature.gov',
  'www.oregonlegislature.gov',
  'olis.leg.state.or.us',
]);

/** Builds a filtered, paginated OData JSON URL for Oregon `MeasureVotes`. */
export function orMeasureVotesUrl(
  sessionKey: string,
  fromDate?: string,
  skip = 0,
  top = 500,
): string {
  const cleanSession = sessionKey.trim().replace(/'/gu, "''");
  const filterParts = [`SessionKey eq '${cleanSession}'`];
  if (fromDate !== undefined && /^\d{4}-\d{2}-\d{2}$/u.test(fromDate)) {
    filterParts.push(`ActionDate ge datetime'${fromDate}T00:00:00'`);
  }
  const filter = encodeURIComponent(filterParts.join(' and '));
  return `${OR_MEASURE_VOTES_BASE_URL}?$filter=${filter}&$top=${String(top)}&$skip=${String(skip)}&$format=json`;
}

type OrMeasureVoteRow = {
  readonly MeasureVoteId?: number | string | null;
  readonly MeasureHistoryId?: number | string | null;
  readonly SessionKey?: string | null;
  readonly MeasurePrefix?: string | null;
  readonly MeasureNumber?: number | string | null;
  readonly Vote?: string | null;
  readonly Chamber?: string | null;
  readonly ActionDate?: string | null;
  readonly ActionText?: string | null;
  readonly VoteName?: string | null;
};

function isOfficialOrUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && OR_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseOrDate(raw: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/u.exec(raw.trim());
  if (match === null) return null;
  return isoDay(Number(match[1]), Number(match[2]), Number(match[3]));
}

function mapOrVoteOption(raw: string): 'yes' | 'no' | 'excused' | 'absent' | 'other' {
  const norm = squash(raw).toLowerCase();
  if (norm === 'aye' || norm === 'yes' || norm === 'yea') return 'yes';
  if (norm === 'nay' || norm === 'no') return 'no';
  if (norm.startsWith('excused')) return 'excused';
  if (norm === 'absent') return 'absent';
  return 'other';
}

function mapOrResult(actionText: string, yes: number, no: number): 'pass' | 'fail' {
  const norm = actionText.toLowerCase();
  if (/\b(?:failed|defeated|rejected|lost)\b/u.test(norm)) return 'fail';
  if (/\b(?:passed|adopted|concurred|approved)\b/u.test(norm)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/** Extracts the `value` array and optional `odata.nextLink` from an Oregon OData response. */
export function parseOrOdataPage(body: string): {
  readonly rows: readonly OrMeasureVoteRow[];
  readonly nextLink: string | null;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new OwnSiteFormatError('or-odata document is not valid JSON');
  }
  if (Array.isArray(parsed)) {
    return { rows: parsed as readonly OrMeasureVoteRow[], nextLink: null };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new OwnSiteFormatError('or-odata payload is not an object');
  }
  const obj = parsed as Record<string, unknown>;
  const list = obj['value'];
  if (!Array.isArray(list)) {
    throw new OwnSiteFormatError('or-odata payload missing value array');
  }
  const rawNext = obj['odata.nextLink'] ?? obj['@odata.nextLink'];
  const nextLink = typeof rawNext === 'string' && rawNext.trim() !== '' ? rawNext.trim() : null;
  return { rows: list as readonly OrMeasureVoteRow[], nextLink };
}

/**
 * Parses one or more Oregon OData `MeasureVotes` JSON pages into Open States dump-shaped rows.
 * Only emits roll calls whose source URL is on an official Oregon legislative host.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const grouped = new Map<
    string,
    {
      readonly historyKey: string;
      readonly sessionKey: string;
      readonly bodyKey: string;
      readonly date: string;
      readonly billIdentifier: string | null;
      readonly actionText: string;
      readonly sourceUrl: string;
      readonly votes: { readonly option: string; readonly name: string }[];
    }
  >();

  for (const doc of documents) {
    if (!isOfficialOrUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const { rows } = parseOrOdataPage(doc.body);
    for (const row of rows) {
      const date = parseOrDate(row.ActionDate ?? '');
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const chamberRaw = squash(row.Chamber ?? '').toUpperCase();
      const bodyKey =
        chamberRaw === 'H' || chamberRaw === 'HOUSE'
          ? 'or-house'
          : chamberRaw === 'S' || chamberRaw === 'SENATE'
            ? 'or-senate'
            : null;
      if (bodyKey === null || ctx.chambers[bodyKey] === undefined) {
        bump(counts, 'chamber_unknown');
        continue;
      }
      const voterName = squash(row.VoteName ?? '');
      const voteRaw = squash(row.Vote ?? '');
      if (voterName === '' || voteRaw === '') continue;

      const sessionKey = squash(row.SessionKey ?? '');
      const billIdentifier =
        row.MeasurePrefix !== undefined &&
        row.MeasurePrefix !== null &&
        row.MeasureNumber !== undefined &&
        row.MeasureNumber !== null
          ? measureId(row.MeasurePrefix, row.MeasureNumber)
          : null;
      const actionText = squash(row.ActionText ?? '') || 'Floor Vote';
      const historyId =
        row.MeasureHistoryId !== null && row.MeasureHistoryId !== undefined
          ? String(row.MeasureHistoryId).trim()
          : `${date}|${billIdentifier ?? 'NO-BILL'}|${actionText}`;
      const groupKey = `${sessionKey}|${bodyKey}|${historyId}`;

      let group = grouped.get(groupKey);
      if (group === undefined) {
        group = {
          historyKey: historyId,
          sessionKey,
          bodyKey,
          date,
          billIdentifier,
          actionText,
          sourceUrl: doc.url,
          votes: [],
        };
        grouped.set(groupKey, group);
      }
      group.votes.push({ option: mapOrVoteOption(voteRaw), name: voterName });
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const group of grouped.values()) {
    const session = sessionFor(
      ctx.sessions,
      group.date,
      (s) => group.sessionKey === '' || s.identifier === group.sessionKey,
      group.sessionKey || null,
    );
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    let yes = 0;
    let no = 0;
    let excused = 0;
    let absent = 0;
    let other = 0;
    for (const v of group.votes) {
      if (v.option === 'yes') yes += 1;
      else if (v.option === 'no') no += 1;
      else if (v.option === 'excused') excused += 1;
      else if (v.option === 'absent') absent += 1;
      else other += 1;
    }

    const countPairs: [string, number][] = [
      ['yes', yes],
      ['no', no],
    ];
    if (excused > 0) countPairs.push(['excused', excused]);
    if (absent > 0) countPairs.push(['absent', absent]);
    if (other > 0) countPairs.push(['other', other]);

    parsedCalls.push({
      key: `${OR_ODATA_PARSER_ID}|${session.identifier}|${group.bodyKey}|${group.historyKey}`,
      bodyKey: group.bodyKey,
      sessionId: session.id,
      motionText: group.actionText,
      motionClassification: /\b(?:final\s+reading|passage|passed|adopted|third\s+reading)\b/iu.test(
        group.actionText,
      )
        ? '{passage}'
        : '{}',
      startDate: group.date,
      result: mapOrResult(group.actionText, yes, no),
      billIdentifier: group.billIdentifier,
      counts: countPairs,
      votes: group.votes,
      tallies: [],
      sourceUrl: group.sourceUrl,
      dedupeKey: null,
      venue: 'floor',
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? OR_MEASURE_VOTES_BASE_URL },
    counts,
  );
}
