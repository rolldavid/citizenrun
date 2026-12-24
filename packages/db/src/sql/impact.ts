import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';

// L-impact-sql: Impact and Opportunity in SQL, the form every office list and office read uses.
// Each function emits an unrounded numeric expression over the office aliased `o`; a caller that
// reads the value casts it `::float8` in its select list.

/**
 * Null when the office is not scored (a factor is null), else `statement`. Postgres `least()`
 * ignores a null argument, so `least(100, null)` is 100: without this an unscored office would
 * score 100 instead of null.
 */
function scoredOnly(office: ReturnType<typeof sql.identifier>, statement: SQL): SQL {
  return sql`(case when ${office}.scale is null or ${office}.pivot is null or ${office}.term_factor is null
    then null else ${statement} end)`;
}

/**
 * `ln(1 - weight * relevance / 3)` of the office_issues row aliased `oi`, written out per relevance so
 * that the logarithms are constants of the plan and not worked out again for every row.
 */
function issueTermSql(weight: '0.9' | '0.7'): SQL {
  const w = sql.raw(weight);
  return sql`(case oi.relevance
        when 3 then ln(1 - ${w} * 3 / 3.0)
        when 2 then ln(1 - ${w} * 2 / 3.0)
        when 1 then ln(1 - ${w} * 1 / 3.0) end)`;
}

/**
 * L-impact-sql: the viewer's personal Impact of the office aliased `o`, unrounded numeric; null when
 * scale, pivot or term_factor is null. The viewer's issues are the same for every office, so they are
 * read in subqueries that do not name `o`: Postgres runs each of them once for the statement.
 */
export function personalImpactSql(viewerId: string, o: string): SQL {
  const office = sql.identifier(o);
  // L-impact-sql: the weights, the relevance scale and the cap are L-scoring-constants' values; TEST-impact-sql keeps them equal
  return scoredOnly(
    office,
    sql`least(100,
    100
    * (1 - coalesce((
          select exp(sum(case
                   when oi.issue_id = any((select array_agg(ui.issue_id) from user_issues ui
                                           where ui.user_id = ${viewerId}::uuid and ui.starred)::text[])
                   then ${issueTermSql('0.9')} else ${issueTermSql('0.7')} end))
          from office_issues oi
          where oi.office_id = ${office}.id
            and oi.issue_id = any((select array_agg(ui.issue_id) from user_issues ui
                                   where ui.user_id = ${viewerId}::uuid)::text[])), 1))
    * ${office}.scale * ${office}.pivot * ${office}.term_factor)`,
  );
}

/**
 * The same term in floating point for the office_issues row aliased `oi` and the user_issues row
 * aliased `ui`: near enough to choose the offices whose exact Impact is worth working out.
 */
export const issueTermEstimateSql = sql`ln(1 - (case when ui.starred then 0.9 else 0.7 end)::float8
        * oi.relevance / 3)`;

/** The single-issue Impact of the office aliased `o` for the office_issues row aliased `oi1` (left joined): a = 0.9; 0 when no row; null when unscored. */
export function singleIssueImpactSql(o: string, oi1: string): SQL {
  const office = sql.identifier(o);
  const row = sql.identifier(oi1);
  // L-impact-sql: the weights, the relevance scale and the cap are L-scoring-constants' values; TEST-impact-sql keeps them equal
  return scoredOnly(
    office,
    sql`least(100, 100 * (0.9 * coalesce(${row}.relevance, 0) / 3.0) * ${office}.scale * ${office}.pivot * ${office}.term_factor)`,
  );
}

/** Opportunity: impact × o.ease ÷ 100; null when either is null. */
export function opportunitySql(impact: SQL, o: string): SQL {
  const office = sql.identifier(o);
  // L-impact-sql: the weights, the relevance scale and the cap are L-scoring-constants' values; TEST-impact-sql keeps them equal
  return sql`(${impact}) * ${office}.ease / 100`;
}

/**
 * L-overall in SQL (02 section 5.3): Opportunity × o.pay_factor × o.confidence_factor, unrounded;
 * null when Opportunity or a stored factor is null. Never above 100 × o.overall_base.
 */
export function overallSql(opportunity: SQL, o: string): SQL {
  const office = sql.identifier(o);
  return sql`(${opportunity}) * ${office}.pay_factor * ${office}.confidence_factor`;
}
