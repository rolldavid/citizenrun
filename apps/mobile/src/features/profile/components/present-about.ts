import { PERSON_FACT_KINDS, assertNever } from '@citizenrun/shared';
import type { FactStatedBy, PersonFactKind, TFunction } from '@citizenrun/shared';

import type { FactLine } from '@/lib/view-models/over-time.types';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { FieldProofBind } from '@/ui/present/present-field-proof';
import { joinDots, proofOfLines, sourceOfLine } from '@/ui/present/present-over-time';

import { PERSON_TEST_IDS } from './person-test-ids';
import type { PresentCtx } from './present-person';

/** One line under the portrait: a kind of fact, its words, and the sheet of its sources. */
export type AboutLine = {
  kind: PersonFactKind;
  label: string;
  text: string;
  proof: FieldProofProps;
  testID: string;
};

/** The letters of a line's words before the rest of its facts is only counted. */
const LINE_MAX = 72;

function kindLabel(kind: PersonFactKind, t: TFunction): string {
  switch (kind) {
    case 'job':
      return t('profile:about.kind.job');
    case 'education':
      return t('profile:about.kind.education');
    case 'military_service':
      return t('profile:about.kind.militaryService');
    case 'public_service':
      return t('profile:about.kind.publicService');
    case 'official_evaluation':
      return t('profile:about.kind.officialEvaluation');
    default:
      return assertNever(kind);
  }
}

/** Who says so; null for a word a later server sends. */
function statedBy(by: FactStatedBy, t: TFunction): string | null {
  switch (by) {
    case 'person':
      return t('profile:about.by.person');
    case 'ballot':
      return t('profile:about.by.ballot');
    case 'official_page':
      return t('profile:about.by.officialPage');
    case 'dataset':
      return t('profile:about.by.dataset');
    default:
      return null;
  }
}

/**
 * The words of one fact in the pieces a line may end between. An evaluation is said with who made
 * it, or, where no office is named, with the site it stands on; with neither it is not said at all.
 */
function wordsOf(fact: FactLine, t: TFunction): string[] {
  const { kind, values, issuer, year, source } = fact;
  const plain = values.filter((value) => value.trim() !== '');
  const [first, ...rest] = plain;
  if (first === undefined) {
    return [];
  }
  const joined = (words: readonly string[]): string =>
    words.reduce((said, detail) => t('profile:about.detail', { fact: said, detail }));
  const dated = year === null ? [] : [String(year)];
  if (kind === 'official_evaluation') {
    const by = issuer ?? source.host;
    return by === null
      ? []
      : [
          t('profile:about.evaluation', {
            issuer: joined([by, ...dated]),
            evaluation: joined([first, ...rest]),
          }),
        ];
  }
  const details = [...(issuer === null ? [] : [issuer]), ...dated];
  return details.length === 0 ? plain : [joined([first, ...rest, ...details])];
}

/** As many of the pieces as stay short, and how many more there are. The first always stands. */
function shortened(pieces: readonly string[], t: TFunction): string {
  let count = 1;
  let length = pieces[0]?.length ?? 0;
  while (count < pieces.length) {
    length += pieces[count]?.length ?? 0;
    if (length > LINE_MAX) {
      break;
    }
    count += 1;
  }
  const more = pieces.length - count;
  const shown = pieces.slice(0, count);
  return joinDots(more === 0 ? shown : [...shown, t('common:overTime.more', { count: more })], t);
}

/**
 * What is known of a person beside the office, one line for each kind in one fixed order, for
 * everybody alike. Nothing where nothing is known. A line opens every fact of its kind, each with
 * who states it, the words of its source and the day it was read.
 */
export function presentAbout(
  facts: readonly FactLine[],
  t: TFunction,
  ctx: PresentCtx,
  bind: FieldProofBind,
): AboutLine[] {
  return PERSON_FACT_KINDS.flatMap((kind): AboutLine[] => {
    const said = facts
      .filter((fact) => fact.kind === kind)
      .map((fact) => ({ fact, words: wordsOf(fact, t) }))
      .filter(({ words }) => words.length > 0);
    const pieces = [...new Set(said.flatMap(({ words }) => words))];
    if (pieces.length === 0) {
      return [];
    }
    const label = kindLabel(kind, t);
    const proof = proofOfLines(
      { label, value: joinDots(pieces, t) },
      said.map(({ fact, words }) => {
        const by = statedBy(fact.statedBy, t);
        // The head of the sheet has the words of the only fact already.
        const parts = [...(said.length === 1 ? [] : words), ...(by === null ? [] : [by])];
        return sourceOfLine(fact.source, parts.length === 0 ? null : joinDots(parts, t), t, ctx);
      }),
      said.map(({ fact }) => fact.source.confidence),
      t,
      bind,
    );
    return [
      {
        kind,
        label,
        text: shortened(pieces, t),
        proof,
        testID: `${PERSON_TEST_IDS.about}-${kind}`,
      },
    ];
  });
}
