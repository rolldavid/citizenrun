// New Jersey Legislature bulk CSV vote-file parser (`nj-votes`): reads the daily-rebuilt zipped
// comma-delimited files at `https://pub.njleg.state.nj.us/votes/` (`A<year>.zip` for General
// Assembly, `S<year>.zip` for Senate), one row per member vote with Bill, Full_Name, Session_Date,
// Action, and Legislator_Vote.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { csvFields, isoDay, measureId, sessionFor, squash, textLines, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const NJ_VOTES_PARSER_ID = 'nj-votes';
export const NJ_VOTES_HOST = 'pub.njleg.state.nj.us';
export const NJ_VOTES_LISTING_URL = 'https://pub.njleg.state.nj.us/votes/';

const NJ_OFFICIAL_HOSTS: ReadonlySet<string> = new Set([
  'pub.njleg.state.nj.us',
  'www.njleg.state.nj.us',
  'njleg.state.nj.us',
]);

export type NjChamberCode = 'A' | 'S';

/** Builds the official bulk vote ZIP URL for a New Jersey chamber (`A` or `S`) and year. */
export function njVotesZipUrl(chamber: NjChamberCode, year: number): string {
  return `https://${NJ_VOTES_HOST}/votes/${chamber}${String(year)}.zip`;
}

function isOfficialNjUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && NJ_OFFICIAL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function chamberFromUrl(url: string): 'nj-house' | 'nj-senate' | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const match = /\/votes\/([AS])(\d{4})(?:\.(?:zip|txt|csv))?$/iu.exec(pathname);
  if (match === null) return null;
  return (match[1] ?? '').toUpperCase() === 'A' ? 'nj-house' : 'nj-senate';
}

function parseNjDate(raw: string): string | null {
  const clean = squash(raw);
  const us = usDate(clean);
  if (us !== null) return us;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/u.exec(clean);
  if (iso !== null) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  return null;
}

function normalizeNjBill(raw: string): string | null {
  const clean = squash(raw).toUpperCase();
  const match = /^([A-Z]+)\s*0*(\d+)$/u.exec(clean);
  return match === null ? null : measureId(match[1] ?? '', match[2] ?? '');
}

/** Strips trailing single-letter middle initials from `"Last, First M."` NJ vote names. */
function normalizeNjVoterName(raw: string): string {
  const clean = squash(raw);
  const comma = clean.indexOf(',');
  if (comma <= 0) return clean;
  const family = squash(clean.slice(0, comma));
  const given = squash(clean.slice(comma + 1)).replace(/\s+[A-Z]\.?$/u, '');
  return given === '' ? family : `${family}, ${given}`;
}

function mapNjVoteOption(
  raw: string,
): 'yes' | 'no' | 'abstain' | 'excused' | 'not voting' | 'other' {
  const norm = squash(raw).toUpperCase();
  if (norm === 'Y' || norm === 'YES' || norm === 'YEA') return 'yes';
  if (norm === 'N' || norm === 'NO' || norm === 'NAY') return 'no';
  if (norm === 'A' || norm === 'ABSTAIN') return 'abstain';
  if (norm === 'E' || norm === 'EXCUSED') return 'excused';
  if (norm === '' || norm === 'NV' || norm === 'NOT VOTING') return 'not voting';
  return 'other';
}

function mapNjResult(action: string, yes: number, no: number): 'pass' | 'fail' {
  const norm = action.toLowerCase();
  if (/\b(?:lost|failed|defeated|rejected)\b/u.test(norm)) return 'fail';
  if (/\b(?:passed|adopted|approved|concurred)\b/u.test(norm)) return 'pass';
  return yes > no ? 'pass' : 'fail';
}

/**
 * Parses extracted New Jersey Assembly (`A<year>.zip`) and Senate (`S<year>.zip`) CSV text files
 * into Open States dump-shaped rows. Only emits roll calls on New Jersey's official host.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const grouped = new Map<
    string,
    {
      readonly bodyKey: 'nj-house' | 'nj-senate';
      readonly billIdentifier: string | null;
      readonly billRaw: string;
      readonly date: string;
      readonly action: string;
      readonly sourceUrl: string;
      readonly votes: { readonly option: string; readonly name: string }[];
    }
  >();

  for (const doc of documents) {
    if (!isOfficialNjUrl(doc.url)) {
      bump(counts, 'unofficial_host_skipped');
      continue;
    }
    const bodyKey = chamberFromUrl(doc.url);
    if (bodyKey === null) {
      throw new OwnSiteFormatError('nj-votes document URL does not name A<year> or S<year>');
    }
    if (ctx.chambers[bodyKey] === undefined) {
      bump(counts, 'chamber_unknown');
      continue;
    }

    const lines = textLines(doc.body);
    if (lines.length === 0) continue;
    const header = csvFields(lines[0] ?? '').map((col) => col.trim().toLowerCase());
    const idxBill = header.indexOf('bill');
    const idxName = header.indexOf('full_name');
    const idxDate = header.indexOf('session_date');
    const idxAction = header.indexOf('action');
    const idxVote =
      header.indexOf('legislator_vote') >= 0
        ? header.indexOf('legislator_vote')
        : header.indexOf('vote');
    if (idxBill < 0 || idxName < 0 || idxDate < 0 || idxAction < 0 || idxVote < 0) {
      throw new OwnSiteFormatError('nj-votes CSV missing required columns');
    }

    for (const line of lines.slice(1)) {
      const fields = csvFields(line);
      const date = parseNjDate(fields[idxDate] ?? '');
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const name = normalizeNjVoterName(fields[idxName] ?? '');
      if (name === '') continue;
      const billRaw = squash(fields[idxBill] ?? '').toUpperCase();
      const billIdentifier = normalizeNjBill(billRaw);
      const action = squash(fields[idxAction] ?? '') || 'Floor Vote';
      const option = mapNjVoteOption(fields[idxVote] ?? '');

      const groupKey = `${bodyKey}|${billIdentifier ?? billRaw}|${date}|${action}`;
      let group = grouped.get(groupKey);
      if (group === undefined) {
        group = {
          bodyKey,
          billIdentifier,
          billRaw,
          date,
          action,
          sourceUrl: doc.url,
          votes: [],
        };
        grouped.set(groupKey, group);
      }
      group.votes.push({ option, name });
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const [groupKey, group] of grouped.entries()) {
    const session = sessionFor(ctx.sessions, group.date, () => true, null);
    if (session === null) {
      bump(counts, 'session_unknown');
      continue;
    }

    let yes = 0;
    let no = 0;
    let abstain = 0;
    let excused = 0;
    let notVoting = 0;
    let other = 0;
    for (const v of group.votes) {
      if (v.option === 'yes') yes += 1;
      else if (v.option === 'no') no += 1;
      else if (v.option === 'abstain') abstain += 1;
      else if (v.option === 'excused') excused += 1;
      else if (v.option === 'not voting') notVoting += 1;
      else other += 1;
    }

    const countPairs: [string, number][] = [
      ['yes', yes],
      ['no', no],
    ];
    if (abstain > 0) countPairs.push(['abstain', abstain]);
    if (excused > 0) countPairs.push(['excused', excused]);
    if (notVoting > 0) countPairs.push(['not voting', notVoting]);
    if (other > 0) countPairs.push(['other', other]);

    parsedCalls.push({
      key: `${NJ_VOTES_PARSER_ID}|${session.identifier}|${groupKey}`,
      bodyKey: group.bodyKey,
      sessionId: session.id,
      motionText: group.action,
      motionClassification: /\b(?:final\s+passage|3rdg|passage|adopted|concur)\b/iu.test(
        group.action,
      )
        ? '{passage}'
        : '{}',
      startDate: group.date,
      result: mapNjResult(group.action, yes, no),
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
    { ...ctx, url: documents[0]?.url ?? NJ_VOTES_LISTING_URL },
    counts,
  );
}
