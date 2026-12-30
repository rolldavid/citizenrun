import {
  activeOffices,
  offices,
  officeZoneSql,
  personalImpactSql,
  windowTracksSql,
} from '@citizenrun/db';
import type { Tx } from '@citizenrun/db';
import {
  filingWindowState,
  headlineDispute,
  headlineIssue,
  opportunity,
  sureWindow,
} from '@citizenrun/shared';
import type {
  FeedCandidate,
  FilingWindowState,
  OfficeLevel,
  WindowConflicts,
  WindowTrack,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { dateOfEpochMs } from './candidate-base.ts';
import type { GeometryQuality, ViewerContext } from './viewer-context.ts';

// The office facts every office source (S4 to S8 of L-feed-sources) reads, so O, U, I, F and the
// item issue are computed one way. Impact is L-impact-sql's; Opportunity is L-opportunity's, from
// that Impact and the stored Ease. Nothing here is logged.

export type NextElection = {
  id: string;
  electionDate: string;
  filingOpens: string | null;
  filingDeadline: string | null;
  /** 'HH:MM' */
  filingDeadlineTime: string | null;
  /** Sources give two closing days: none stands here, and no deadline card is made of it. */
  closingDisputed: boolean;
};

export type OfficeFacts = {
  id: string;
  districtId: string;
  state: string;
  officeTypeId: string;
  level: OfficeLevel;
  jurisdictionTimezone: string | null;
  districtGeometryQuality: GeometryQuality;
  ease: number | null;
  /** L-impact-sql for the viewer, unrounded. */
  impact: number | null;
  rankBase: number | null;
  payAnnualCents: number | null;
  changedAt: Date;
  nextElection: NextElection | null;
  /** office_issues of this office for the viewer's issues only. */
  relevance: ReadonlyMap<string, 1 | 2 | 3>;
};

const OFFICE_LEVELS: ReadonlySet<string> = new Set<OfficeLevel>([
  'local',
  'county',
  'state',
  'federal',
  'special',
]);

const GEOMETRY_QUALITIES: ReadonlySet<string> = new Set<GeometryQuality>([
  'exact',
  'parent_fallback',
  'county_approx',
]);

function levelOf(value: string): OfficeLevel {
  if (!OFFICE_LEVELS.has(value)) {
    throw new RangeError('An office type has an unknown level.');
  }
  return value as OfficeLevel; // checked against the five levels above
}

function geometryQualityOf(value: string): GeometryQuality {
  if (!GEOMETRY_QUALITIES.has(value)) {
    throw new RangeError('A district has an unknown geometry quality.');
  }
  return value as GeometryQuality; // checked against the three values above
}

function relevanceOf(value: number | string): 1 | 2 | 3 {
  const n = Number(value);
  if (n === 1 || n === 2 || n === 3) {
    return n;
  }
  throw new RangeError('An office issue has a relevance outside 1 to 3.');
}

const fo = alias(offices, 'o');

type FactsRow = {
  id: string;
  district_id: string;
  state: string;
  office_type_id: string;
  level: string;
  timezone: string | null;
  geometry_quality: string;
  ease: number | null;
  impact: number | null;
  rank_base: number | null;
  pay_annual_cents: number | null;
  changed_ms: number | string;
  election_id: string | null;
  election_date: string | null;
  filing_opens: string | null;
  filing_deadline: string | null;
  filing_deadline_time: string | null;
  deadline_conflict: WindowConflicts;
  window_tracks: WindowTrack[] | null;
};

/** One statement for the facts, one for office_issues; every id given is returned unless retired or a placeholder. */
export async function loadOfficeFacts(
  tx: Tx,
  ctx: ViewerContext,
  officeIds: readonly string[],
): Promise<Map<string, OfficeFacts>> {
  const facts = new Map<string, OfficeFacts>();
  const ids = [...new Set(officeIds)];
  if (ids.length === 0) {
    return facts;
  }
  // index: offices_pkey; jurisdictions_pkey; districts_pkey; office_types_pkey; elections_pkey;
  // office_issues_pkey and user_issues_pkey (inside L-impact-sql)
  const rows = await tx.execute<FactsRow>(
    sql`select ${fo.id} as id, ${fo.districtId} as district_id, ${fo.state}::text as state,
               ${fo.officeTypeId} as office_type_id, ot.level, ${officeZoneSql('j')} as timezone, d.geometry_quality,
               ${fo.ease}::float8 as ease,
               (${personalImpactSql(ctx.userId, 'o')})::float8 as impact,
               ${fo.rankBase}::float8 as rank_base,
               ${fo.payAnnualCents}::float8 as pay_annual_cents,
               (extract(epoch from ${fo.changedAt}) * 1000)::float8 as changed_ms,
               e.id as election_id, e.election_date::text as election_date,
               e.filing_opens::text as filing_opens, e.filing_deadline::text as filing_deadline,
               to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time,
               e.deadline_conflict, ${windowTracksSql('e')} as window_tracks
        from ${offices} ${fo}
        join jurisdictions j on j.id = ${fo.jurisdictionId}
        join districts d on d.id = ${fo.districtId}
        join office_types ot on ot.id = ${fo.officeTypeId}
        left join elections e on e.id = ${fo.nextElectionId}
        where ${fo.id} = any(${sql.param(ids)}::uuid[])
          and ${activeOffices(fo)} and not ${fo.placeholder}`,
    'objects',
  );

  const relevance = new Map<string, Map<string, 1 | 2 | 3>>();
  if (rows.length > 0 && ctx.issues.length > 0) {
    // index: office_issues_pkey (office_id prefix)
    const issueRows = await tx.execute<{
      office_id: string;
      issue_id: string;
      relevance: number | string;
    }>(
      sql`select oi.office_id, oi.issue_id, oi.relevance from office_issues oi
          where oi.office_id = any(${sql.param(rows.map((row) => row.id))}::uuid[])
            and oi.issue_id = any(${sql.param(ctx.issues.map((issue) => issue.issueId))}::text[])`,
      'objects',
    );
    for (const row of issueRows) {
      let map = relevance.get(row.office_id);
      if (map === undefined) {
        map = new Map();
        relevance.set(row.office_id, map);
      }
      map.set(row.issue_id, relevanceOf(row.relevance));
    }
  }

  for (const row of rows) {
    const main = {
      opensOn: row.filing_opens,
      closesOn: row.filing_deadline,
      closesTime: row.filing_deadline_time,
    };
    const dispute = headlineDispute(main, row.window_tracks ?? [], row.deadline_conflict);
    const sure = sureWindow(main, dispute);
    facts.set(row.id, {
      id: row.id,
      districtId: row.district_id,
      state: row.state,
      officeTypeId: row.office_type_id,
      level: levelOf(row.level),
      jurisdictionTimezone: row.timezone,
      districtGeometryQuality: geometryQualityOf(row.geometry_quality),
      ease: row.ease,
      impact: row.impact,
      rankBase: row.rank_base,
      payAnnualCents: row.pay_annual_cents,
      changedAt: dateOfEpochMs(row.changed_ms),
      nextElection:
        row.election_id === null || row.election_date === null
          ? null
          : {
              id: row.election_id,
              electionDate: row.election_date,
              filingOpens: sure.opensOn,
              filingDeadline: sure.closesOn,
              filingDeadlineTime: sure.closesTime,
              closingDisputed: dispute.closes !== null,
            },
      relevance: relevance.get(row.id) ?? new Map(),
    });
  }
  return facts;
}

/** L-filing-window-state of the office's next election in the office's zone; null with no next election. */
export function nextFilingWindow(f: OfficeFacts, now: Date): FilingWindowState | null {
  if (f.nextElection === null) {
    return null;
  }
  return filingWindowState(
    {
      opensOn: f.nextElection.filingOpens,
      closesOn: f.nextElection.filingDeadline,
      closesTime: f.nextElection.filingDeadlineTime,
      zone: f.jurisdictionTimezone,
    },
    now,
  );
}

/** The office-derived candidate fields of L-feed-candidate. */
export function officeCandidateFields(
  f: OfficeFacts,
  ctx: ViewerContext,
  now: Date,
): Pick<
  FeedCandidate,
  | 'issueIds'
  | 'itemIssue'
  | 'officeTypeId'
  | 'officeLevel'
  | 'impact'
  | 'ease'
  | 'opportunity'
  | 'daysToDeadline'
> {
  const sortOf = (issueId: string): number => {
    const sort = ctx.issueSort.get(issueId);
    if (sort === undefined) {
      throw new RangeError('Every issue of the viewer needs its sort.');
    }
    return sort;
  };
  const issueIds = ctx.issues
    .map((issue) => issue.issueId)
    .filter((issueId) => f.relevance.has(issueId))
    .sort((a, b) => sortOf(a) - sortOf(b) || (a < b ? -1 : a > b ? 1 : 0));
  const window = nextFilingWindow(f, now);
  return {
    issueIds,
    itemIssue: headlineIssue(ctx.issues, f.relevance, ctx.issueSort),
    officeTypeId: f.officeTypeId,
    officeLevel: f.level,
    impact: f.impact,
    ease: f.ease,
    opportunity: opportunity(f.impact, f.ease),
    daysToDeadline: window !== null && window.state === 'open' ? window.daysLeft : null,
  };
}
