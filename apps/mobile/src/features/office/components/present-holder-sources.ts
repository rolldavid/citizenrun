import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { SourceLinkProps } from '@/ui/components/source-link';
import { formatList } from '@/ui/present';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { fieldLabel } from './present-office';
import type { HolderRow } from './present-office';

/** What a holder's source line stands behind: the name, else the dates in office, else the party. */
export type HolderLineKind = 'name' | 'term' | 'party';

export type HolderLine = Pick<SourceLinkProps, 'confidence' | 'text'> & {
  kind: HolderLineKind;
  /** The entry of the footing that is the source of the name; null where no proof of it is sent. */
  named: FieldProofProps['sources'][number] | null;
};

export type HolderSources = {
  /** The line under each row, in the order of the rows; null where the row has none of its own. */
  own: (SourceLinkProps | null)[];
  /** The lines under the whole list, each the source of several rows. */
  shared: SourceLinkProps[];
};

const SURE = { low: 0, medium: 1, high: 2 } as const;

type Sourced = { row: HolderRow; line: HolderLine; proof: FieldProofProps };

/** "Names: ..." where the line stands for every row, else "4 of 6 names: ...". */
function sharedText(
  kind: HolderLineKind,
  count: number,
  total: number,
  source: string,
  t: TFunction,
): string {
  const all = count === total;
  switch (kind) {
    case 'name':
      return all
        ? t('office:holder.names', { source })
        : t('office:holder.namesSome', { count, total, source });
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

/**
 * The footing of a source several holders share: each page once, with the day it was read, and the
 * names it was read for where it is not the page of them all. The confidence is the least of theirs.
 * What a page says of one person (the quoted text) is on that person's own page.
 */
function sharedProof(group: readonly Sourced[], t: TFunction): FieldProofProps | null {
  const [first] = group;
  if (first === undefined) {
    return null;
  }
  type Source = FieldProofProps['sources'][number];
  const named = new Map<string, { source: Source; rows: Set<HolderRow> }>();
  const also = new Map<string, Source>();
  const keyOf = (source: Source): string => JSON.stringify([source.url, source.checked]);
  for (const { row, line, proof } of group) {
    for (const source of proof.sources) {
      const key = keyOf(source);
      if (line.named !== null && source !== line.named) {
        also.set(key, source);
        continue;
      }
      const known = named.get(key) ?? { source, rows: new Set() };
      known.rows.add(row);
      named.set(key, known);
    }
  }
  let least = first.proof;
  for (const { proof } of group) {
    const { confidenceLevel: level } = proof;
    if (
      level !== undefined &&
      (least.confidenceLevel === undefined || SURE[level] < SURE[least.confidenceLevel])
    ) {
      least = proof;
    }
  }
  const derived = [...new Set(group.flatMap(({ proof }) => proof.derived ?? []))];
  return {
    ...first.proof,
    confidence: least.confidence,
    ...(least.confidenceLevel === undefined ? {} : { confidenceLevel: least.confidenceLevel }),
    label: fieldLabel('holder', t),
    value: t('office:holder.people', { count: group.length }),
    sources: [
      ...[...named.values()].map(({ source, rows }) => ({
        ...source,
        quote: null,
        value:
          rows.size === group.length
            ? null
            : formatList(
                [...rows].flatMap(({ person }) => person.name ?? []),
                t,
              ),
      })),
      ...[...also.entries()]
        .filter(([key]) => !named.has(key))
        .map(([, source]) => ({ ...source, quote: null, value: t('office:holder.alsoRead') })),
    ],
    derived: derived.length === 0 ? null : derived.join(' '),
    stale: group.map(({ proof }) => proof.stale).find((text) => text !== null) ?? null,
  };
}

/**
 * The source lines of the list of holders. A line that several rows share, the same source read on
 * the same day, is said once under the list, with how many of the rows it stands for where that is
 * not all of them. A row keeps a line of its own where its source is no other row's, and where its
 * sources disagree.
 */
export function presentHolderSources(
  rows: readonly HolderRow[],
  t: TFunction,
  openProof: (proof: FieldProofProps) => void,
): HolderSources {
  const groups = new Map<string, Sourced[]>();
  for (const row of rows) {
    const { line, proof } = row;
    if (line !== null && proof !== null && proof.disputed === null) {
      const key = JSON.stringify([line.kind, line.confidence, line.text]);
      groups.set(key, [...(groups.get(key) ?? []), { row, line, proof }]);
    }
  }
  const shared: SourceLinkProps[] = [];
  const covered = new Set<HolderRow>();
  for (const group of groups.values()) {
    const [first] = group;
    const proof = sharedProof(group, t);
    if (first === undefined || proof === null || group.length < 2) {
      continue;
    }
    for (const { row } of group) {
      covered.add(row);
    }
    shared.push({
      confidence: first.line.confidence,
      text: sharedText(first.line.kind, group.length, rows.length, first.line.text, t),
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
