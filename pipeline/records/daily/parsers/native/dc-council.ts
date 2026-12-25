// District of Columbia Council keyless public vote-search parser (`dc-council`): reads paginated
// JSON from `lims.dccouncil.gov/api/Reports/GetCouncilMemberVotingSearch` without requiring an API
// key. Preserves member-level choices on voice votes (DC records each councilmember's position even
// on voice votes) and feeds grouped roll calls through `assembleRows`.
import { bump } from '../../../openstates-build.ts';
import type { Counts } from '../../../openstates-build.ts';
import { OwnSiteFormatError, assembleRows } from '../common.ts';
import type { OwnSiteResult, ParsedRollCall } from '../common.ts';
import { isoDay, sessionFor, squash, usDate } from './common.ts';
import type { NativeContext, NativeDocument } from './common.ts';

export const DC_COUNCIL_PARSER_ID = 'dc-council';
export const DC_COUNCIL_HOST = 'lims.dccouncil.gov';
export const DC_COUNCIL_SEARCH_URL =
  'https://lims.dccouncil.gov/api/Reports/GetCouncilMemberVotingSearch';

export type DcVoteSearchRequestBody = {
  readonly councilPeriod: number;
  readonly startDate: string;
  readonly endDate: string;
  readonly pageNumber: number;
  readonly pageSize: number;
};

/** Builds the POST JSON payload for one page of DC Council public voting search results. */
export function dcVoteSearchPayload(
  councilPeriod: number,
  startDate: string,
  endDate: string,
  pageNumber = 1,
  pageSize = 500,
): DcVoteSearchRequestBody {
  return { councilPeriod, startDate, endDate, pageNumber, pageSize };
}

type DcRawVoteRow = {
  readonly LegislationNumber?: string | null;
  readonly legislationNumber?: string | null;
  readonly Title?: string | null;
  readonly title?: string | null;
  readonly DateOfVote?: string | null;
  readonly VoteDate?: string | null;
  readonly voteDate?: string | null;
  readonly ReadingDescription?: string | null;
  readonly readingDescription?: string | null;
  readonly VoteType?: string | null;
  readonly voteType?: string | null;
  readonly VoteResult?: string | null;
  readonly voteResult?: string | null;
  readonly CouncilPeriod?: number | string | null;
  readonly councilPeriod?: number | string | null;
  readonly MemberName?: string | null;
  readonly memberName?: string | null;
  readonly CouncilMember?: string | null;
  readonly Vote?: string | null;
  readonly vote?: string | null;
  readonly Choice?: string | null;
};

function parseDcDate(raw: string): string | null {
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/u.exec(trimmed);
  if (isoMatch !== null) {
    return isoDay(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }
  const usMatch = /^(\d{1,2}\/\d{1,2}\/\d{4})/u.exec(trimmed);
  if (usMatch?.[1] !== undefined) {
    return usDate(usMatch[1]);
  }
  return null;
}

function mapDcVoteOption(raw: string): 'yes' | 'no' | 'other' {
  const norm = squash(raw).toLowerCase();
  if (norm === 'yes' || norm === 'yea' || norm === 'aye' || norm === 'for') return 'yes';
  if (norm === 'no' || norm === 'nay' || norm === 'against') return 'no';
  return 'other';
}

function mapDcResult(raw: string, yesCount: number, noCount: number): 'pass' | 'fail' {
  const norm = squash(raw).toLowerCase();
  if (/\b(?:fail|defeat|reject|disapprov|lost)/u.test(norm)) return 'fail';
  if (/\b(?:approv|pass|adopt|carri)/u.test(norm)) return 'pass';
  return yesCount > noCount ? 'pass' : 'fail';
}

function extractRawRows(parsed: unknown): readonly DcRawVoteRow[] {
  if (Array.isArray(parsed)) return parsed as readonly DcRawVoteRow[];
  if (typeof parsed === 'object' && parsed !== null) {
    const obj = parsed as Record<string, unknown>;
    for (const key of ['Data', 'data', 'Results', 'results', 'Items', 'items', 'Votes', 'votes']) {
      if (Array.isArray(obj[key])) return obj[key] as readonly DcRawVoteRow[];
    }
  }
  throw new OwnSiteFormatError(
    'dc-council payload is neither an array nor a paginated data object',
  );
}

function str(val: unknown): string {
  return typeof val === 'string' ? squash(val) : '';
}

/**
 * Parses one or more paginated DC Council public vote-search JSON responses into Open States
 * dump-shaped rows. Keeps individual member choices on voice votes as published by the Council.
 */
export function parseRollCalls(
  documents: readonly NativeDocument[],
  ctx: NativeContext,
): OwnSiteResult {
  const counts: Counts = {};
  const grouped = new Map<
    string,
    {
      readonly billIdentifier: string | null;
      readonly date: string;
      readonly period: string | null;
      readonly reading: string;
      readonly voteType: string;
      readonly resultRaw: string;
      readonly sourceUrl: string;
      readonly votes: { readonly option: 'yes' | 'no' | 'other'; readonly name: string }[];
    }
  >();

  for (const doc of documents) {
    let json: unknown;
    try {
      json = JSON.parse(doc.body);
    } catch {
      throw new OwnSiteFormatError('dc-council document is not valid JSON');
    }
    const items = extractRawRows(json);
    for (const row of items) {
      const dateRaw = str(row.DateOfVote ?? row.VoteDate ?? row.voteDate);
      const date = parseDcDate(dateRaw);
      if (date === null) {
        bump(counts, 'rows_bad_date');
        continue;
      }
      if (ctx.from !== undefined && date < ctx.from) {
        bump(counts, 'before_from');
        continue;
      }
      const memberName = str(row.MemberName ?? row.memberName ?? row.CouncilMember);
      const choiceRaw = str(row.Vote ?? row.vote ?? row.Choice);
      if (memberName === '' || choiceRaw === '') continue;

      const bill = str(row.LegislationNumber ?? row.legislationNumber) || null;
      const reading = str(row.ReadingDescription ?? row.readingDescription) || 'Council Vote';
      const voteType = str(row.VoteType ?? row.voteType);
      const resultRaw = str(row.VoteResult ?? row.voteResult);
      const periodVal = row.CouncilPeriod ?? row.councilPeriod;
      const period =
        periodVal !== null && periodVal !== undefined && String(periodVal).trim() !== ''
          ? String(periodVal).trim()
          : null;

      const key = `${period ?? ''}|${date}|${bill ?? 'NO-BILL'}|${reading}|${voteType}`;
      let group = grouped.get(key);
      if (group === undefined) {
        group = {
          billIdentifier: bill,
          date,
          period,
          reading,
          voteType,
          resultRaw,
          sourceUrl: doc.url,
          votes: [],
        };
        grouped.set(key, group);
      }
      group.votes.push({ option: mapDcVoteOption(choiceRaw), name: memberName });
    }
  }

  const parsedCalls: ParsedRollCall[] = [];
  for (const [groupKey, group] of grouped.entries()) {
    const session = sessionFor(ctx.sessions, group.date, () => true, group.period);
    if (session === null) {
      bump(counts, 'sessions_unknown');
      continue;
    }

    let yesCount = 0;
    let noCount = 0;
    let otherCount = 0;
    for (const v of group.votes) {
      if (v.option === 'yes') yesCount += 1;
      else if (v.option === 'no') noCount += 1;
      else otherCount += 1;
    }

    const motionText = group.voteType ? `${group.reading} (${group.voteType})` : group.reading;
    const isPassage = /\b(?:final\s+reading|passage|adoption|approved)\b/iu.test(motionText);

    parsedCalls.push({
      key: `dc-legislature|${groupKey}`,
      bodyKey: 'dc-legislature',
      sessionId: session.id,
      motionText,
      motionClassification: isPassage ? '{passage}' : '{}',
      startDate: group.date,
      result: mapDcResult(group.resultRaw, yesCount, noCount),
      billIdentifier: group.billIdentifier,
      counts: [
        ['yes', yesCount],
        ['no', noCount],
        ['other', otherCount],
      ],
      votes: group.votes,
      tallies: [],
      sourceUrl: group.sourceUrl,
      dedupeKey: null,
    });
  }

  return assembleRows(
    parsedCalls,
    { ...ctx, url: documents[0]?.url ?? DC_COUNCIL_SEARCH_URL },
    counts,
  );
}
