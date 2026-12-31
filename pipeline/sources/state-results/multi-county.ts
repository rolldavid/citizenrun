// Multi-county district vote aggregation for county-scoped results exports: any unit spanning two
// or more counties is held until every listed county has reported for the same election date, then
// candidate votes and write-in totals are summed across all participating counties before choosing
// any winner. Works both within one county-scoped source and across multiple county-scoped sources
// contributing slices of the same district on the same election date.
import type { ContestOffice } from '../../filings/types.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { resultSourceKey } from './aggregate.ts';
import { isCountyScopedSource, siteCountyFips } from './contest.ts';
import type { ResolvedResultContest } from './contest.ts';
import { CrossCountyContestAggregator } from './county-canvass-pdf.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export type ResolvedCountyEntry = {
  readonly stored: StoredExport;
  readonly tally: ContestTally;
  readonly contest: ResolvedResultContest;
};

export type AggregatedMultiCountyContest<E extends ResolvedCountyEntry> = {
  readonly sourceKey: string;
  readonly tally: ContestTally;
  readonly contest: ResolvedResultContest;
  readonly entries: readonly E[];
};

export type PendingMultiCountyGroup<E extends ResolvedCountyEntry> = {
  readonly date: string;
  readonly sourceKey: string;
  readonly expectedCounties: readonly string[];
  readonly entries: readonly E[];
};

export type MultiCountyPartition<E extends ResolvedCountyEntry> = {
  /** Single-county contests (or all contests on non-county-scoped sources). */
  readonly ordinary: readonly E[];
  /** Multi-county contests whose participating counties all reported and were summed. */
  readonly combined: readonly AggregatedMultiCountyContest<E>[];
  /** Multi-county groups missing one or more counties within this source (candidates for cross-source joining). */
  readonly pending: readonly PendingMultiCountyGroup<E>[];
  /** Individual county-slice entries withheld because counties were missing, unknown, or duplicated. */
  readonly withheldCount: number;
};

/**
 * Extracts the canonical county key for a county export: first a leading 5-digit county FIPS
 * prefix on the stored object key, then resolving `tally.jurisdictionText` against the state's
 * county units, finally falling back to `tally.jurisdictionText`.
 */
export function countyKeyOfExport(
  stored: Pick<StoredExport, 'objectKey'>,
  tally: Pick<ContestTally, 'jurisdictionText'>,
  units: readonly UnitIndexEntry[] = [],
): string | null {
  const base = stored.objectKey.split('/').at(-1) ?? '';
  const fips = /^(\d{5})-/u.exec(base)?.[1];
  if (fips !== undefined) return fips;
  if (units.length > 0) {
    const resolved = siteCountyFips(tally.jurisdictionText, units);
    if (resolved !== null) return resolved;
  }
  return tally.jurisdictionText;
}

function contestSourceKey(contest: ResolvedResultContest, date: string): string {
  return resultSourceKey(
    contest.officeSlug,
    date,
    contest.kind,
    contest.kind === 'primary' || contest.kind === 'primary_runoff' ? contest.party : null,
    contest.seatKey,
  );
}

/**
 * Separates resolved contests of one source and election date into ordinary single-county contests,
 * complete multi-county sums, and pending partial multi-county slices. On a county-scoped source,
 * any office whose unit lists two or more `countyGeoids` is held unless every listed county is
 * present for that same date, with no duplicate or unexpected county.
 */
export function aggregateMultiCountyContests<E extends ResolvedCountyEntry>(input: {
  readonly source: Pick<StateResultsSource, 'id' | 'countyScoped'>;
  readonly date: string;
  readonly entries: readonly E[];
  readonly offices: ReadonlyMap<string, Pick<ContestOffice, 'jurisdictionKey'>>;
  readonly units: readonly UnitIndexEntry[];
}): MultiCountyPartition<E> {
  if (!isCountyScopedSource(input.source)) {
    return { ordinary: input.entries, combined: [], pending: [], withheldCount: 0 };
  }
  const unitCountyGeoids = new Map<string, readonly string[]>(
    input.units.map((u) => [u.key, u.countyGeoids]),
  );
  const sharedGroups = new Map<
    string,
    {
      readonly expectedCounties: readonly string[];
      readonly entries: E[];
    }
  >();
  const ordinary: E[] = [];
  for (const entry of input.entries) {
    const office = input.offices.get(entry.contest.officeSlug);
    const expectedCounties =
      office === undefined ? undefined : unitCountyGeoids.get(office.jurisdictionKey);
    if (expectedCounties !== undefined && expectedCounties.length >= 2) {
      const sourceKey = contestSourceKey(entry.contest, input.date);
      let group = sharedGroups.get(sourceKey);
      if (group === undefined) {
        group = { expectedCounties, entries: [] };
        sharedGroups.set(sourceKey, group);
      }
      group.entries.push(entry);
    } else {
      ordinary.push(entry);
    }
  }

  const combined: AggregatedMultiCountyContest<E>[] = [];
  const pending: PendingMultiCountyGroup<E>[] = [];
  let withheldCount = 0;

  if (sharedGroups.size > 0) {
    const aggregator = new CrossCountyContestAggregator();
    for (const [sourceKey, group] of sharedGroups) {
      aggregator.register({
        contestKey: sourceKey,
        electionDate: input.date,
        expectedCounties: group.expectedCounties,
      });
      let invalid = false;
      for (const entry of group.entries) {
        const county = countyKeyOfExport(entry.stored, entry.tally, input.units);
        if (county === null) {
          invalid = true;
          break;
        }
        try {
          aggregator.addCountyTally({
            electionDate: input.date,
            contestKey: sourceKey,
            county,
            tally: entry.tally,
          });
        } catch {
          invalid = true;
          break;
        }
      }
      if (invalid) {
        withheldCount += group.entries.length;
        continue;
      }
      const status = aggregator.resolve(input.date, sourceKey);
      if (status.status !== 'complete') {
        withheldCount += group.entries.length;
        pending.push({
          date: input.date,
          sourceKey,
          expectedCounties: group.expectedCounties,
          entries: group.entries,
        });
        continue;
      }
      const [first] = group.entries;
      if (first === undefined) continue;
      combined.push({
        sourceKey,
        tally: status.tally,
        contest: first.contest,
        entries: group.entries,
      });
    }
  }

  return { ordinary, combined, pending, withheldCount };
}

/**
 * Joins pending multi-county slices collected across multiple county-scoped sources on the same
 * election date (for example, one county's ElectionStats CSV and a neighboring county's canvass
 * PDF for a shared school district). Emits a summed tally only when every expected county of the
 * district is present across the combined slices with no duplicate or unexpected county.
 */
export function aggregateCrossSourceMultiCounty<E extends ResolvedCountyEntry>(input: {
  readonly groups: readonly PendingMultiCountyGroup<E>[];
  readonly units: readonly UnitIndexEntry[];
}): {
  readonly combined: readonly (AggregatedMultiCountyContest<E> & { readonly date: string })[];
  readonly stillPendingCount: number;
} {
  const merged = new Map<
    string,
    {
      readonly date: string;
      readonly sourceKey: string;
      readonly expectedCounties: Set<string>;
      readonly entries: E[];
    }
  >();
  for (const group of input.groups) {
    const key = `${group.date}\u0000${group.sourceKey}`;
    let acc = merged.get(key);
    if (acc === undefined) {
      acc = {
        date: group.date,
        sourceKey: group.sourceKey,
        expectedCounties: new Set(group.expectedCounties),
        entries: [],
      };
      merged.set(key, acc);
    } else {
      for (const county of group.expectedCounties) acc.expectedCounties.add(county);
    }
    acc.entries.push(...group.entries);
  }

  const combined: (AggregatedMultiCountyContest<E> & { readonly date: string })[] = [];
  let stillPendingCount = 0;

  for (const group of merged.values()) {
    const expectedCounties = [...group.expectedCounties];
    if (expectedCounties.length < 2) {
      stillPendingCount += group.entries.length;
      continue;
    }
    const aggregator = new CrossCountyContestAggregator();
    aggregator.register({
      contestKey: group.sourceKey,
      electionDate: group.date,
      expectedCounties,
    });
    let invalid = false;
    for (const entry of group.entries) {
      const county = countyKeyOfExport(entry.stored, entry.tally, input.units);
      if (county === null) {
        invalid = true;
        break;
      }
      try {
        aggregator.addCountyTally({
          electionDate: group.date,
          contestKey: group.sourceKey,
          county,
          tally: entry.tally,
        });
      } catch {
        invalid = true;
        break;
      }
    }
    if (invalid) {
      stillPendingCount += group.entries.length;
      continue;
    }
    const status = aggregator.resolve(group.date, group.sourceKey);
    if (status.status !== 'complete') {
      stillPendingCount += group.entries.length;
      continue;
    }
    const [first] = group.entries;
    if (first === undefined) continue;
    combined.push({
      date: group.date,
      sourceKey: group.sourceKey,
      tally: status.tally,
      contest: first.contest,
      entries: group.entries,
    });
  }

  return { combined, stillPendingCount };
}
