// L-record-lines: which record template applies for given counts.
import type { ClaimCounts } from './claim-rule.ts';
import { DIRECTION_LINE_MIN } from './constants.ts';
import type { RenderedLine } from './templates.ts';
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
  /** prior_office_votes only; ignored until that kind is built. */
  priorOffice: { officeTitle: string; fromYear: number; toYear: number } | null;
};

const DIRECTIONS: readonly YesMeans[] = ['advances', 'reverses'];

function phraseOf(direction: YesMeans, phrases: { effect: string; reverse: string }): string {
  return direction === 'advances' ? phrases.effect : phrases.reverse;
}

/** The family's lines, in display order. */
export function familyLines(i: FamilyLinesInput): RenderedLine[] {
  if (i.kind === 'prior_office_votes') {
    throw new RangeError('prior_office_votes');
  }
  const { counts, phrases, bodyName } = i;
  if (i.kind === 'sponsorship') {
    const sponsored: RenderedLine[] = [];
    for (const direction of DIRECTIONS) {
      const of = counts[direction].of;
      if (of >= 1) {
        sponsored.push({
          template: 'record.sponsored',
          values: { count: of, phrase: phraseOf(direction, phrases) },
        });
      }
    }
    return sponsored;
  }
  const m = counts.mCounted;
  if (m === 0) {
    return i.relatedRows >= 1
      ? [{ template: 'record.listed_only', values: { count: i.relatedRows } }]
      : [];
  }
  const lines: RenderedLine[] = [];
  if (m < DIRECTION_LINE_MIN) {
    lines.push({ template: 'record.one_or_two', values: { count: m } });
  } else {
    const firstYear = counts.years?.from ?? null;
    const lastYear = counts.years?.to ?? null;
    for (const direction of DIRECTIONS) {
      const n = counts[direction].of;
      if (n < 1) {
        continue;
      }
      const x = counts[direction].for;
      const phrase = phraseOf(direction, phrases);
      if (n >= 2 && (x === n || x === 0)) {
        lines.push({
          template: x === n ? 'record.all_for' : 'record.all_against',
          values: { count: n, phrase, firstYear, lastYear, body: bodyName },
        });
      } else {
        lines.push({
          template: 'record.direction_line',
          values: { x, count: n, phrase, firstYear, lastYear, body: bodyName },
        });
      }
      if (counts.fastTrack[direction] >= 1) {
        lines.push({
          template: 'record.fast_track_note',
          values: { count: counts.fastTrack[direction] },
        });
      }
      lines.push({
        template: 'record.body_line',
        values: { body: bodyName, j: counts.bodyPassed[direction], count: n },
      });
    }
  }
  if ((counts.advances.of >= 1 && counts.reverses.of >= 1) || counts.category !== null) {
    lines.push({
      template: 'record.side_line',
      values: { k: counts.kSide, count: m, outcome: phrases.outcome },
    });
  }
  if (counts.category === 'mostly_for') {
    lines.push({ template: 'record.category_for', values: { outcome: phrases.outcome } });
  } else if (counts.category === 'mostly_against') {
    lines.push({ template: 'record.category_against', values: { outcome: phrases.outcome } });
  } else if (m === 3 || m === 4) {
    lines.push({ template: 'record.too_few', values: {} });
  }
  if (i.notVoting >= 1) {
    lines.push({ template: 'record.absences', values: { count: i.notVoting } });
  }
  return lines;
}

/** The side rule shown behind a tap, or null when no side line is shown. */
export function sideRule(i: FamilyLinesInput): RenderedLine | null {
  return familyLines(i).some((line) => line.template === 'record.side_line')
    ? {
        template: 'record.side_rule',
        values: { effect: i.phrases.effect, reverse: i.phrases.reverse },
      }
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
    lines.push({
      template: 'record.composition',
      values: {
        count: i.counted,
        body: i.bodyName,
        sinceYear: i.sinceYear,
        a: i.rBackedDOpposed,
        b: i.dBackedROpposed,
        c: i.both,
      },
    });
  }
  if (i.proceduralOnly >= 1) {
    lines.push({ template: 'record.composition_procedural', values: { count: i.proceduralOnly } });
  }
  return lines;
}

/** The plain-words line of a roll-call row, or null. */
export function rowPlainWords(kind: RollCallKind, yesRelation: YesRelation): RenderedLine | null {
  if (yesRelation === 'stopped_measure') {
    return { template: 'record.yes_stopped_measure', values: {} };
  }
  if (kind === 'procedure' || kind === 'special_rule') {
    return { template: 'record.procedural_vote', values: {} };
  }
  return null;
}

/** The effect phrase of a row on a directed body. */
export function rowEffect(
  yesMeans: YesMeans,
  phrases: { effect: string; reverse: string },
): RenderedLine {
  return { template: 'record.effect', values: { phrase: phraseOf(yesMeans, phrases) } };
}
