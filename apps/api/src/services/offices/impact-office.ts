import {
  headlinePower,
  impact,
  impactLevel,
  IMPACT_WEIGHT_LOGGED_OUT,
  IMPACT_WEIGHT_OTHER,
  IMPACT_WEIGHT_STARRED,
  roundHalfAwayFromZero,
} from '@citizenrun/shared';
import type { OfficeDetail, UserIssue } from '@citizenrun/shared';

// L-impact-office: the office page's Impact block, the headline issue with its own weight and the
// inputs of the "why" panel. The numbers are contracts/05's functions; nothing here computes a sort
// key (the lists use L-impact-sql).

export type ImpactBlockInput = {
  mode: 'personal' | 'single_issue';
  /** The viewer's user_issues; [] in single_issue mode. */
  viewerIssues: readonly UserIssue[];
  /** The summary's, single_issue mode. */
  impactIssueId: string | null;
  /** The summary's. */
  headlineIssueId: string | null;
  /** The summary's unrounded Impact. */
  impactExact: number | null;
  officeIssues: readonly { issueId: string; relevance: 1 | 2 | 3 }[];
  issueSort: ReadonlyMap<string, number>;
  officePowers: readonly {
    powerId: string;
    name: string;
    relevance: 1 | 2 | 3;
    issueIds: readonly string[];
  }[];
  scale: number | null;
  pivot: number | null;
  termFactor: number | null;
  districtPopulation: number | null;
  districtPopulationSource: string | null;
  jurisdictionPopulation: number | null;
  jurisdictionPopulationSource: string | null;
};

/** issue id → the ids of the office's powers that serve it. */
function powersByIssue(officePowers: ImpactBlockInput['officePowers']): Map<string, string[]> {
  const byIssue = new Map<string, string[]>();
  for (const power of officePowers) {
    for (const issueId of power.issueIds) {
      const list = byIssue.get(issueId);
      if (list === undefined) {
        byIssue.set(issueId, [power.powerId]);
      } else {
        list.push(power.powerId);
      }
    }
  }
  return byIssue;
}

function headlineOf(
  input: ImpactBlockInput,
  relevance: ReadonlyMap<string, 1 | 2 | 3>,
): OfficeDetail['headlineIssue'] {
  const { headlineIssueId: issueId, scale, pivot, termFactor } = input;
  if (issueId === null || scale === null || pivot === null || termFactor === null) {
    return null;
  }
  const r = relevance.get(issueId);
  if (r === undefined) {
    return null;
  }
  // Rule 5: the issue's own a, 0.9 starred and 0.7 otherwise; 0.9 in single-issue mode.
  const starred = input.viewerIssues.some((issue) => issue.issueId === issueId && issue.starred);
  let a = starred ? IMPACT_WEIGHT_STARRED : IMPACT_WEIGHT_OTHER;
  if (input.mode === 'single_issue') {
    a = IMPACT_WEIGHT_LOGGED_OUT;
  }
  const exact = impact(
    [{ issueId, starred: a === IMPACT_WEIGHT_STARRED }],
    new Map([[issueId, r]]),
    scale,
    pivot,
    termFactor,
  );
  const label = impactLevel(exact);
  if (exact === null || label === null) {
    return null;
  }
  const powerId = headlinePower(issueId, input.officePowers, powersByIssue(input.officePowers));
  const power =
    powerId === null ? undefined : input.officePowers.find((item) => item.powerId === powerId);
  return {
    issueId,
    a,
    relevance: r,
    impact: roundHalfAwayFromZero(exact),
    impactLabel: label,
    powerId: power?.powerId ?? null,
    powerName: power?.name ?? null,
  };
}

function sortOf(issueSort: ReadonlyMap<string, number>, issueId: string): number {
  const sort = issueSort.get(issueId);
  if (sort === undefined) {
    throw new RangeError('Every viewer issue needs its sort.');
  }
  return sort;
}

/** The office page's headlineIssue and impactInputs (L-impact-office rules 1 to 5, R-159). */
export function buildImpactBlock(
  input: ImpactBlockInput,
): Pick<OfficeDetail, 'headlineIssue' | 'impactInputs'> {
  const relevance = new Map(input.officeIssues.map((row) => [row.issueId, row.relevance]));
  let issues: OfficeDetail['impactInputs']['issues'];
  if (input.mode === 'personal') {
    issues = [...input.viewerIssues]
      .sort((x, y) => sortOf(input.issueSort, x.issueId) - sortOf(input.issueSort, y.issueId))
      .map((issue) => ({
        issueId: issue.issueId,
        starred: issue.starred,
        a: issue.starred ? IMPACT_WEIGHT_STARRED : IMPACT_WEIGHT_OTHER,
        relevance: relevance.get(issue.issueId) ?? 0,
      }));
  } else {
    issues =
      input.impactIssueId === null
        ? []
        : [
            {
              issueId: input.impactIssueId,
              starred: false,
              a: IMPACT_WEIGHT_LOGGED_OUT,
              relevance: relevance.get(input.impactIssueId) ?? 0,
            },
          ];
  }
  // T:559: the district's population, else the jurisdiction's, with the source of the same row.
  const fromDistrict = input.districtPopulation !== null;
  return {
    headlineIssue: headlineOf(input, relevance),
    impactInputs: {
      issues,
      scale: input.scale,
      pivot: input.pivot,
      termFactor: input.termFactor,
      population: fromDistrict ? input.districtPopulation : input.jurisdictionPopulation,
      populationSource: fromDistrict
        ? input.districtPopulationSource
        : input.jurisdictionPopulation === null
          ? null
          : input.jurisdictionPopulationSource,
      label: impactLevel(input.impactExact),
    },
  };
}
