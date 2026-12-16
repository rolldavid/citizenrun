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

/** L-impact-sql: the viewer's personal Impact of the office aliased `o`, unrounded numeric; null when scale, pivot or term_factor is null. */
export function personalImpactSql(viewerId: string, o: string): SQL {
  const office = sql.identifier(o);
  // L-impact-sql: the weights, the relevance scale and the cap are L-scoring-constants' values; TEST-impact-sql keeps them equal
  return scoredOnly(
    office,
    sql`least(100,
    100
    * (1 - coalesce((
          select exp(sum(ln(1 - (case when ui.starred then 0.9 else 0.7 end) * oi.relevance / 3.0)))
          from office_issues oi
          join user_issues ui on ui.issue_id = oi.issue_id and ui.user_id = ${viewerId}::uuid
          where oi.office_id = ${office}.id), 1))
    * ${office}.scale * ${office}.pivot * ${office}.term_factor)`,
  );
}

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
