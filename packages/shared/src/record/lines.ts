// L-record-lines: which record template applies for given counts. Every line is a catalog template
// id with exactly that template's values.
import type { RenderedLine } from '../schemas/record.ts';
import type { ClaimCounts } from './claim-rule.ts';
import { DIRECTION_LINE_MIN } from './constants.ts';
import { line } from './templates.ts';
import type { ClaimKind, RollCallKind, YesMeans, YesRelation } from './vocab.ts';

export type FamilyLinesInput = {
  kind: ClaimKind;
  counts: ClaimCounts;
  notVoting: number;
  /** Rows listed under this family. */
  relatedRows: number;
  /** Rubric data. */
  phrases: { effect: string; reverse: string; outcome: string };
  bodyName: string;
  /** prior_office_votes only: the earlier office's title and the membership's years. */
  priorOffice: { officeTitle: string; fromYear: number; toYear: number } | null;
};

const DIRECTIONS: readonly YesMeans[] = ['advances', 'reverses'];

function phraseOf(direction: YesMeans, phrases: { effect: string; reverse: string }): string {
  return direction === 'advances' ? phrases.effect : phrases.reverse;
}

/** The direction lines of a family with at least DIRECTION_LINE_MIN counted votes. */
function directionLines(i: FamilyLinesInput): RenderedLine[] {
  const { counts, phrases, bodyName } = i;
  const firstYear = counts.years?.from ?? null;
  const lastYear = counts.years?.to ?? null;
  const prior = i.kind === 'prior_office_votes' ? i.priorOffice : null;
  const lines: RenderedLine[] = [];
  for (const direction of DIRECTIONS) {
    const n = counts[direction].of;
    if (n < 1) {
      continue;
    }
    const x = counts[direction].for;
    const phrase = phraseOf(direction, phrases);
    const shared = { count: n, phrase, firstYear, lastYear, body: bodyName };
    if (prior !== null) {
      // An earlier office's family carries that office's title and the membership's years.
      lines.push(
        line('record.prior_office', {
          office: prior.officeTitle,
          fromYear: prior.fromYear,
          toYear: prior.toYear,
          x,
          count: n,
          phrase,
        }),
      );
    } else if (n >= 2 && x === n) {
      lines.push(line('record.all_for', shared));
    } else if (n >= 2 && x === 0) {
      lines.push(line('record.all_against', shared));
    } else {
      lines.push(line('record.direction_line', { x, ...shared }));
    }
    if (counts.fastTrack[direction] >= 1) {
      lines.push(line('record.fast_track_note', { count: counts.fastTrack[direction] }));
    }
    lines.push(
      line('record.body_line', { body: bodyName, j: counts.bodyPassed[direction], count: n }),
    );
  }
  return lines;
}

/** The family's lines, in display order. */
export function familyLines(i: FamilyLinesInput): RenderedLine[] {
  if (i.kind === 'prior_office_votes' && i.priorOffice === null) {
    throw new RangeError('a prior office family needs its office');
  }
  const { counts, phrases } = i;
  if (i.kind === 'sponsorship') {
    const sponsored: RenderedLine[] = [];
    for (const direction of DIRECTIONS) {
      const of = counts[direction].of;
      if (of >= 1) {
        sponsored.push(
          line('record.sponsored', { count: of, phrase: phraseOf(direction, phrases) }),
        );
      }
    }
    return sponsored;
  }
  const m = counts.mCounted;
  if (m === 0) {
    return i.relatedRows >= 1 ? [line('record.listed_only', { count: i.relatedRows })] : [];
  }
  const lines: RenderedLine[] =
    m < DIRECTION_LINE_MIN ? [line('record.one_or_two', { count: m })] : directionLines(i);
  if ((counts.advances.of >= 1 && counts.reverses.of >= 1) || counts.category !== null) {
    lines.push(line('record.side_line', { k: counts.kSide, count: m, outcome: phrases.outcome }));
  }
  if (counts.category === 'mostly_for') {
    lines.push(line('record.category_for', { outcome: phrases.outcome }));
  } else if (counts.category === 'mostly_against') {
    lines.push(line('record.category_against', { outcome: phrases.outcome }));
  } else if (m === 3 || m === 4) {
    lines.push(line('record.too_few', {}));
  }
  if (i.notVoting >= 1) {
    lines.push(line('record.absences', { count: i.notVoting }));
  }
  return lines;
}

/** The side rule shown behind a tap, or null when no side line is shown. */
export function sideRule(i: FamilyLinesInput): RenderedLine | null {
  return familyLines(i).some((shown) => shown.template === 'record.side_line')
    ? line('record.side_rule', { effect: i.phrases.effect, reverse: i.phrases.reverse })
    : null;
}

/** The body's composition lines, or [] with no counted measure and none decided only on procedure. */
export function compositionLines(i: {
  counted: number;
  rBackedDOpposed: number;
  dBackedROpposed: number;
  both: number;
  proceduralOnly: number;
  sinceYear: number;
  bodyName: string;
}): RenderedLine[] {
  const lines: RenderedLine[] = [];
  if (i.counted >= 1) {
    lines.push(
      line('record.composition', {
        count: i.counted,
        body: i.bodyName,
        sinceYear: i.sinceYear,
        a: i.rBackedDOpposed,
        b: i.dBackedROpposed,
        c: i.both,
      }),
    );
  }
  if (i.proceduralOnly >= 1) {
    lines.push(line('record.composition_procedural', { count: i.proceduralOnly }));
  }
  return lines;
}

/** The plain-words line of a roll-call row, or null. */
export function rowPlainWords(kind: RollCallKind, yesRelation: YesRelation): RenderedLine | null {
  if (yesRelation === 'stopped_measure') {
    return line('record.yes_stopped_measure', {});
  }
  if (kind === 'procedure' || kind === 'special_rule') {
    return line('record.procedural_vote', {});
  }
  return null;
}

/** The effect phrase of a row on a directed body. */
export function rowEffect(
  yesMeans: YesMeans,
  phrases: { effect: string; reverse: string },
): RenderedLine {
  return line('record.effect', { phrase: phraseOf(yesMeans, phrases) });
}
