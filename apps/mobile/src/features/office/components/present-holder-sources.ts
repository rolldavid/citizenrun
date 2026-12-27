import { assertNever } from '@citizenrun/shared';
import type { FieldMeta, TFunction } from '@citizenrun/shared';

import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import type { HeldName } from '@/lib/view-models/depth.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { SourceLinkProps } from '@/ui/components/source-link';
import {
  formatList,
  listAndCheck,
  oldListLine,
  oldestCheck,
  proofDayWords,
  sheetDayWords,
  sourceDayLine,
  sourceDomain,
  noAddressWords,
} from '@/ui/present';
import type { ProofCtx } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { fieldLabel } from './present-office';
import type { HolderRow } from './present-office';

/**
 * What a holder's source line stands behind: the name, read from a page that names the holder or
 * worked out from a result, else the dates in office, else the party.
 */
export type HolderLineKind = 'name' | 'result' | 'term' | 'party';

/** One reading of a page. */
type Read = Pick<FieldMeta, 'sourceUrl' | 'checkedAt' | 'ruleCitation' | 'sourceWithheld'>;

export type HolderLine = Pick<SourceLinkProps, 'confidence' | 'text'> & {
  kind: HolderLineKind;
  /** The readings the line stands on. */
  reads: readonly Read[];
  /** The day of the list the name stands on, and the month or year the line says where it is old. */
  list?: Pick<HeldName, 'statedOn' | 'statedBy'> & { old: string | null };
  /** The line's source is past its target. */
  stale: boolean;
  /** The line is of this row alone, whatever the others say. */
  alone: boolean;
  /** What the footing says of the line's own facts, and of nothing else in the row. */
  parts: readonly FieldProofProps[];
};

export type HolderSources = {
  /** The line under each row, in the order of the rows; null where the row has none of its own. */
  own: (SourceLinkProps | null)[];
  /** The lines under the whole list, each the source of several rows. */
  shared: SourceLinkProps[];
};

const SURE = { low: 0, medium: 1, high: 2 } as const;

type Sourced = { row: HolderRow; line: HolderLine; proof: FieldProofProps; first: Read };

/** "Names: ..." where the line stands for every row, else "4 of 6 names: ...". */
function sharedText(group: readonly Sourced[], total: number, t: TFunction, ctx: ProofCtx): string {
  const [head, ...rest] = group.flatMap(({ line }) => line.reads.map((read) => read.checkedAt));
  const [one] = group;
  if (head === undefined || one === undefined) {
    return '';
  }
  const { kind, stale } = one.line;
  const count = group.length;
  const all = count === total;
  // One day for them all: the oldest, so nothing is said to be read later than it was.
  const checkedAt = oldestCheck(head, rest, ctx);
  const old = one.line.list?.old ?? null;
  if (old !== null) {
    const source = oldListLine(old, { checkedAt, stale }, t, ctx);
    return all ? source : t('office:holder.namesSomeListed', { count, total, source });
  }
  const day = proofDayWords({ checkedAt, stale }, t, ctx);
  const source = sourceDayLine(one.first, day, t);
  switch (kind) {
    case 'name':
      return all
        ? t('office:holder.names', { source })
        : t('office:holder.namesSome', { count, total, source });
    case 'result':
      return all
        ? t('office:holder.results', { day })
        : t('office:holder.resultsSome', { count, total, day });
    case 'term':
      return all
        ? t('office:holder.terms', { source })
        : t('office:holder.termsSome', { count, total, source });
    case 'party':
      return all
        ? t('office:holder.parties', { source })
        : t('office:holder.partiesSome', { count, total, source });
    default:
      return assertNever(kind);
  }
}

/** The least sure of the lines of a group; null where one of them states none. */
function leastSure(group: readonly Sourced[]): SourceLinkProps['confidence'] {
  let least: SourceLinkProps['confidence'] = null;
  for (const { line } of group) {
    if (line.confidence !== null && (least === null || SURE[line.confidence] < SURE[least])) {
      least = line.confidence;
    }
  }
  return least;
}

/**
 * The footing of a source several holders share: each page once with the days it was read, and the
 * names it was read for where it is not the page of them all. It says of them only what is true of
 * each: what else is known of one of them is on that person's own page (D-1140).
 */
function sharedProof(
  group: readonly Sourced[],
  t: TFunction,
  ctx: ProofCtx,
): FieldProofProps | null {
  const [one] = group;
  if (one === undefined) {
    return null;
  }
  type Page = {
    url: string | null;
    withheld: boolean;
    checks: [string, ...string[]];
    rows: Set<HolderRow>;
    list: HolderLine['list'];
  };
  // One page may have lists of different days.
  const pages = new Map<string, Page>();
  for (const { row, line } of group) {
    for (const { sourceUrl, checkedAt, sourceWithheld } of line.reads) {
      const withheld = sourceWithheld === true;
      const url = sourceDomain(sourceUrl) === null ? null : sourceUrl;
      const key = JSON.stringify([url, line.list?.statedOn ?? null, line.list?.statedBy ?? null]);
      const known = pages.get(key);
      if (known === undefined) {
        pages.set(key, {
          url,
          withheld,
          checks: [checkedAt],
          rows: new Set([row]),
          list: line.list,
        });
      } else {
        known.withheld &&= withheld;
        known.checks.push(checkedAt);
        known.rows.add(row);
      }
    }
  }
  const parts = group.flatMap(({ line }) => line.parts);
  let least: FieldProofProps | null = null;
  for (const part of parts) {
    if (
      part.confidenceLevel !== undefined &&
      (least?.confidenceLevel === undefined ||
        SURE[part.confidenceLevel] < SURE[least.confidenceLevel])
    ) {
      least = part;
    }
  }
  const [first] = parts;
  const { confidenceLevel: _own, ...proof } = one.proof;
  const derived = first?.derived ?? null;
  return {
    ...proof,
    label: fieldLabel('holder', t),
    value: t('office:holder.people', { count: group.length }),
    sources: [...pages.values()].map(({ url, withheld, checks, rows, list }) => ({
      publisher: sourceDomain(url) ?? noAddressWords(withheld, t),
      url,
      quote: null,
      checked: listAndCheck(
        list ?? { statedOn: null, statedBy: null },
        sheetDayWords(checks, one.line.stale, t, ctx),
        t,
        ctx,
      ),
      value:
        rows.size === group.length
          ? null
          : formatList(
              [...rows].flatMap(({ person }) => person.name ?? []),
              t,
            ),
    })),
    confidence: least?.confidence ?? null,
    ...(least?.confidenceLevel === undefined ? {} : { confidenceLevel: least.confidenceLevel }),
    cadence: parts.every((part) => part.cadence === first?.cadence)
      ? (first?.cadence ?? null)
      : null,
    derived: parts.every((part) => part.derived === derived) ? derived : null,
    ruleCitation: parts.every((part) => part.ruleCitation === first?.ruleCitation)
      ? (first?.ruleCitation ?? null)
      : null,
    stale: null,
    disputed: null,
  };
}

/**
 * The source lines of the list of holders. Rows whose names stand on one site share one line under
 * the list, whatever days they were read on: it has the oldest day, and how many of the rows it
 * stands for where that is not all of them. Names from election results share one line too, from
 * whatever pages. Old lists of two months have a line each. A name past its target never shares a line with one that is not, and a row keeps a
 * line of its own where no other row has its source, and where its sources disagree.
 */
export function presentHolderSources(
  rows: readonly HolderRow[],
  t: TFunction,
  ctx: ProofCtx,
  openProof: (proof: FieldProofProps) => void,
): HolderSources {
  const groups = new Map<string, Sourced[]>();
  for (const row of rows) {
    const { line, proof } = row;
    const first = line?.reads[0];
    if (line === null || first === undefined || proof === null) {
      continue;
    }
    if (!line.alone && proof.disputed === null) {
      const site = sourceDomain(first.sourceUrl);
      const key = JSON.stringify([
        line.kind,
        line.stale,
        line.list?.old ?? null,
        ...(line.kind === 'result' ? [] : [site, site === null ? first.ruleCitation : null]),
      ]);
      groups.set(key, [...(groups.get(key) ?? []), { row, line, proof, first }]);
    }
  }
  const shared: SourceLinkProps[] = [];
  const covered = new Set<HolderRow>();
  for (const group of groups.values()) {
    const proof = sharedProof(group, t, ctx);
    if (proof === null || group.length < 2) {
      continue;
    }
    for (const { row } of group) {
      covered.add(row);
    }
    shared.push({
      confidence: leastSure(group),
      text: sharedText(group, rows.length, t, ctx),
      onPress: () => {
        openProof(proof);
      },
      testID: `${OFFICE_TEST_IDS.holderSources}-${String(shared.length + 1)}`,
    });
  }
  return {
    own: rows.map((row) => {
      const { line, proof } = row;
      return line === null || proof === null || covered.has(row)
        ? null
        : {
            confidence: line.confidence,
            text: line.text,
            onPress: () => {
              openProof(proof);
            },
            // Every holder's row of this kind has the same id.
            testID: DEPTH_TEST_IDS.officeHolderTerm,
          };
    }),
    shared,
  };
}
