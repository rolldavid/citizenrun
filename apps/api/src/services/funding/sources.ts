import type { CategoryBreakdownRead, DonorCategoryRead } from '@citizenrun/db/records';
import { MoneySourceLineSchema } from '@citizenrun/shared';
import type {
  CommitteeDetail,
  Logger,
  MoneyMethod,
  MoneySourceBreakdown,
  MoneySourceLine,
  MoneySourceLines,
  MoneySources,
} from '@citizenrun/shared';
import { shareBp } from '@citizenrun/shared/funding';
import { line } from '@citizenrun/shared/record';
import type { RenderedLine } from '@citizenrun/shared/record';

// Where the money comes from (D-946): the stored category breakdowns of a person's period or a
// committee's cycle as `MoneySources`, and the published scheme for the method page. Lines keep
// the scheme's order (F5, INV-73); a reader may order them by share (D-948), this builder never
// does. No field holds a count of contributors (INV-75).

/** One category of the loaded scheme, as the builder reads it. */
export type SchemeEntry = {
  code: string;
  kind: MoneySourceLine['kind'];
  name: string;
  sort: number;
  basisCode: string;
  basisUrl: string;
  schemeVersion: string;
};

/** The loaded scheme by code; a row of an unknown kind is left out. */
export function schemeOf(rows: readonly DonorCategoryRead[]): Map<string, SchemeEntry> {
  const scheme = new Map<string, SchemeEntry>();
  for (const row of rows) {
    const kind = MoneySourceLineSchema.shape.kind.safeParse(row.kind);
    if (kind.success) {
      scheme.set(row.code, {
        code: row.code,
        kind: kind.data,
        name: row.name,
        sort: row.sort,
        basisCode: row.basisCode,
        basisUrl: row.basisUrl,
        schemeVersion: row.schemeVersion,
      });
    }
  }
  return scheme;
}

const WITHHELD: ReadonlySet<string> = new Set(['few_contributors', 'no_count']);

function isCents(value: number | null): value is number {
  return value !== null && Number.isSafeInteger(value) && value >= 0;
}

function agreementOf(
  row: CategoryBreakdownRead,
): Pick<MoneySourceBreakdown, 'agreement' | 'secondSourceCents'> {
  if (row.agreement === 'agrees' || row.agreement === 'conflict') {
    return isCents(row.secondSourceCents)
      ? { agreement: row.agreement, secondSourceCents: row.secondSourceCents }
      : { agreement: 'no_second_source', secondSourceCents: null };
  }
  return { agreement: 'no_second_source', secondSourceCents: null };
}

function breakdownOf(
  row: CategoryBreakdownRead,
  givers: MoneySourceBreakdown['givers'],
  scheme: ReadonlyMap<string, SchemeEntry>,
  log: Logger,
): MoneySourceBreakdown | null {
  const base = row.baseCents;
  if (row.withheld !== null || !isCents(base)) {
    return null;
  }
  const lines = row.lines.flatMap((line): Array<MoneySourceLine & { sort: number }> => {
    const entry = scheme.get(line.code);
    if (entry === undefined || !isCents(line.cents) || line.cents > base) {
      return [];
    }
    return [
      {
        code: entry.code,
        kind: entry.kind,
        name: entry.name,
        cents: line.cents,
        shareBp: shareBp(line.cents, base),
        sort: entry.sort,
      },
    ];
  });
  if (lines.length !== row.lines.length) {
    log.warn('funding.category_unknown', { key: row.key });
  }
  const notClassified = isCents(row.notClassifiedCents) ? row.notClassifiedCents : null;
  const classifiedShareBp =
    row.smallerIncludesNotClassified || base === 0 || notClassified === null || notClassified > base
      ? null
      : shareBp(base - notClassified, base);
  return {
    givers,
    baseCents: base,
    lines: lines
      .sort((a, b) => a.sort - b.sort)
      .map(({ code, kind, name, cents, shareBp: share }) => ({
        code,
        kind,
        name,
        cents,
        shareBp: share,
      })),
    smallerCents: isCents(row.smallerCents) ? row.smallerCents : null,
    smallerIncludesNotClassified: row.smallerIncludesNotClassified,
    notClassifiedCents: row.smallerIncludesNotClassified ? null : notClassified,
    classifiedShareBp,
    ...agreementOf(row),
  };
}

/**
 * The `MoneySources` of one person's period or one committee's cycle: at most one row per giver
 * kind. Lines in the scheme's `sort` order, each share by L-money-category-shares `shareBp`; a
 * withheld individuals row sends `individualsWithheld` and no amount; a line whose code the
 * scheme lacks is left out and logged with the row key only. Null when neither row exists.
 */
export function toMoneySources(
  rows: readonly CategoryBreakdownRead[],
  scheme: ReadonlyMap<string, SchemeEntry>,
  log: Logger,
): MoneySources | null {
  const individuals = rows.find((r) => r.givers === 'individuals');
  const committees = rows.find((r) => r.givers === 'committees');
  const present = [individuals, committees].filter(
    (r): r is CategoryBreakdownRead => r !== undefined,
  );
  // The newer row gives the receipt; on a tie, the individuals row.
  const newest = present.reduce<CategoryBreakdownRead | undefined>(
    (best, r) => (best === undefined || r.checkedAt > best.checkedAt ? r : best),
    undefined,
  );
  if (newest === undefined) {
    return null;
  }
  const withheld = individuals?.withheld ?? null;
  return {
    individuals:
      individuals === undefined ? null : breakdownOf(individuals, 'individuals', scheme, log),
    individualsWithheld:
      withheld !== null && WITHHELD.has(withheld)
        ? (withheld as NonNullable<MoneySources['individualsWithheld']>)
        : null,
    committees:
      committees === undefined ? null : breakdownOf(committees, 'committees', scheme, log),
    schemeVersion: newest.schemeVersion,
    sourceUrl: newest.sourceUrl,
    checkedAt: newest.checkedAt,
  };
}

/** A committee's `sources`: its federal rows per cycle, newest first; a cycle with nothing to send is left out. */
export function committeeSources(
  rows: readonly CategoryBreakdownRead[],
  scheme: ReadonlyMap<string, SchemeEntry>,
  log: Logger,
): Array<{ cycle: number } & MoneySources> {
  const byCycle = new Map<number, CategoryBreakdownRead[]>();
  for (const row of rows) {
    if (row.scope !== 'federal') {
      continue;
    }
    byCycle.set(row.cycle, [...(byCycle.get(row.cycle) ?? []), row]);
  }
  return [...byCycle.entries()]
    .sort(([a], [b]) => b - a)
    .flatMap(([cycle, ofCycle]) => {
      const sources = toMoneySources(ofCycle, scheme, log);
      return sources === null ? [] : [{ cycle, ...sources }];
    });
}

type SplitEntry = NonNullable<MoneyMethod['donorCategories']>['split'][number];

function bp(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000
    ? value
    : null;
}

/** One scope's stored `category_split` (12a section 4) in the wire's form; a malformed entry is left out. */
export function splitOf(scope: string, stored: unknown): SplitEntry[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return (stored as unknown[]).flatMap((entry): SplitEntry[] => {
    if (typeof entry !== 'object' || entry === null) {
      return [];
    }
    const e = entry as Record<string, unknown>;
    const cycle = e['cycle'];
    const givers = e['givers'];
    const ruleBp = bp(e['rule_bp']);
    const modelBp = bp(e['model_bp']);
    const reviewBp = bp(e['review_bp']);
    const filedCodeBp = bp(e['filed_code_bp']);
    const notClassifiedBp = bp(e['not_classified_bp']);
    if (
      typeof cycle !== 'number' ||
      !Number.isSafeInteger(cycle) ||
      (givers !== 'individuals' && givers !== 'committees') ||
      ruleBp === null ||
      modelBp === null ||
      reviewBp === null ||
      filedCodeBp === null ||
      notClassifiedBp === null
    ) {
      return [];
    }
    return [{ scope, cycle, givers, ruleBp, modelBp, reviewBp, filedCodeBp, notClassifiedBp }];
  });
}

/** E-FND-04's `donorCategories`: the scheme in `sort` order and the given scopes' splits; null before a bundle carries the scheme. */
export function donorCategoriesOf(
  schemeRows: readonly DonorCategoryRead[],
  splits: ReadonlyArray<{ scope: string; split: unknown }>,
): MoneyMethod['donorCategories'] {
  const scheme = [...schemeOf(schemeRows).values()].sort((a, b) => a.sort - b.sort);
  const first = scheme[0];
  if (first === undefined) {
    return null;
  }
  return {
    schemeVersion: first.schemeVersion,
    categories: scheme.map((c) => ({
      code: c.code,
      kind: c.kind,
      name: c.name,
      basisCode: c.basisCode,
      basisUrl: c.basisUrl,
    })),
    split: splits.flatMap((s) => splitOf(s.scope, s.split)),
  };
}

/**
 * One giver kind's breakdown as sent lines (D-946, D-948), the server's order: the classified share
 * and the total, with the other amount the filers' summaries give for the same where the two differ;
 * one line per published category by share descending then code, the smaller categories, the
 * not-classified share, and the method line. Null when that breakdown is not sent (withheld under
 * five contributors, or none stored). Shares are computed by code from the stored amounts; no
 * individual is named.
 */
export function sourceLinesOf(
  sources: MoneySources | null,
  givers: MoneySourceBreakdown['givers'],
): MoneySourceLines | null {
  const breakdown = sources?.[givers] ?? null;
  if (breakdown === null || breakdown.baseCents <= 0) {
    return null;
  }
  const base = breakdown.baseCents;
  const lines = [];
  if (breakdown.classifiedShareBp !== null) {
    lines.push(line('money.sources_classified', { classifiedBp: breakdown.classifiedShareBp }));
  }
  lines.push(
    line(givers === 'individuals' ? 'money.sources_individuals' : 'money.sources_committees', {
      amountCents: base,
    }),
  );
  if (breakdown.agreement === 'conflict' && breakdown.secondSourceCents !== null) {
    lines.push(line('money.sources_as_reported', { amountCents: breakdown.secondSourceCents }));
  }
  const groups = [...breakdown.lines]
    .sort((a, b) => b.shareBp - a.shareBp || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))
    .map((entry) => ({
      code: entry.code,
      line: line('money.sources_group', { group: entry.name, shareBp: entry.shareBp }),
    }));
  if (breakdown.smallerCents !== null && breakdown.smallerCents > 0) {
    groups.push({
      code: 'smaller',
      line: line('money.sources_smaller', { shareBp: shareBp(breakdown.smallerCents, base) }),
    });
  }
  // When the smaller line already holds the not-classified amount, it is not split out again.
  if (breakdown.notClassifiedCents !== null && !breakdown.smallerIncludesNotClassified) {
    groups.push({
      code: 'not_classified',
      line: line('money.sources_unclassified', {
        shareBp: shareBp(breakdown.notClassifiedCents, base),
      }),
    });
  }
  return {
    lines,
    groups,
    method: line(
      givers === 'individuals' ? 'money.sources_method' : 'money.sources_committees_method',
      {},
    ),
  };
}

/** Why no category of the individuals' gifts is given; null where they are, and with no such row. */
export function sourcesWithheldLine(sources: MoneySources | null): RenderedLine | null {
  switch (sources?.individualsWithheld ?? null) {
    case 'few_contributors':
      return line('money.sources_few', {});
    case 'no_count':
      return line('money.sources_no_count', {});
    case null:
      return null;
  }
}

/** A committee's sources as sentences, per cycle in the order given; a cycle with none is left out. */
export function committeeSourceLines(
  sources: ReadonlyArray<{ cycle: number } & MoneySources>,
): NonNullable<CommitteeDetail['sourceLines']> {
  return sources.flatMap((entry) => {
    const lines = {
      individuals: sourceLinesOf(entry, 'individuals'),
      committees: sourceLinesOf(entry, 'committees'),
      withheld: sourcesWithheldLine(entry),
    };
    return Object.values(lines).every((value) => value === null)
      ? []
      : [{ cycle: entry.cycle, ...lines }];
  });
}
