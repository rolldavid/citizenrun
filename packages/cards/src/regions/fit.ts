import { CANVAS, glowClear } from '../canvas.ts';
import { measureText } from '../layout-text.ts';
import { overflowsBigSlot } from '../model/figures.ts';
import type { FactModel, KickerModel, OfficeTopModel } from '../model/region-models.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { layoutBigNumber } from './big-number.tsx';
import { FACT_COLUMNS, layoutFact } from './facts.tsx';
import { capitals, layoutKicker } from './kicker.tsx';
import type { Ground, KickerLayout } from './kicker.tsx';
import { STICKER_MAX_WIDTH, stickerWidth } from './office-top.tsx';
import { layoutSources } from './sources.tsx';

// The fit checks of the regions: one sentence per line of catalog text that leaves its slot. A
// title, a place or a holder line cut when it is drawn is data, and is no problem here.

/** The most code points each catalog string of a canvas may have. */
const BUDGET = CANVAS.budget;

/** The length of a string in code points. */
function lengthOf(text: string): number {
  return Array.from(text).length;
}

/** One sentence when a poster's kicker pill reaches into the glow; [] on paper and when it keeps clear. */
export function kickerGlowProblems(layout: KickerLayout): string[] {
  const { pill } = layout;
  return pill === null || glowClear(pill.x + pill.width, pill.y)
    ? []
    : ['the kicker pill reaches into the glow'];
}

/** The fit problems of a kicker row on its ground: its label's budget, a cut label, and on a poster the glow. */
export function kickerFitProblems(model: KickerModel, ground: Ground): string[] {
  const label = capitals(model.label);
  const budget = ground === 'poster' ? BUDGET.kickerPoster : BUDGET.kicker;
  // Measured beside a tile whenever the model names an issue: the narrower of the two rows.
  const layout = layoutKicker(model, model.issueId !== null, ground);
  const glow = kickerGlowProblems(layout);
  if (lengthOf(label) > budget) {
    return [`kicker label "${label}" is over ${String(budget)} characters`, ...glow];
  }
  return [...(layout.label.cut ? [`kicker label "${label}" is cut`] : []), ...glow];
}

function stickerProblems(model: OfficeTopModel): string[] {
  if (model.sticker === null) {
    return [];
  }
  const label = capitals(model.sticker);
  if (lengthOf(label) > BUDGET.sticker) {
    return [`sticker "${label}" is over ${String(BUDGET.sticker)} characters`];
  }
  return stickerWidth(model.sticker) > STICKER_MAX_WIDTH
    ? [`sticker "${label}" is wider than the holder column`]
    : [];
}

function bigProblems(model: RunAgainstModel): string[] {
  const { big } = model;
  const layout = layoutBigNumber(big);
  const problems: string[] = [];
  if (big.kind === 'figure' && overflowsBigSlot(big.value, big.aboutWord)) {
    problems.push(`big number "${big.value}" does not fit its tile`);
  }
  if (big.kind === 'unknown') {
    if (lengthOf(big.phrase) > BUDGET.unknown) {
      problems.push(`unknown phrase "${big.phrase}" is over ${String(BUDGET.unknown)} characters`);
    } else if (layout.phrase !== null && layout.phrase.width > layout.tile.width) {
      problems.push(`unknown phrase "${big.phrase}" does not fit its tile`);
    }
  }
  if (lengthOf(big.caption) > BUDGET.caption) {
    problems.push(`caption "${big.caption}" is over ${String(BUDGET.caption)} characters`);
  } else if (layout.caption.cut) {
    problems.push(`caption "${big.caption}" does not fit its tile`);
  }
  return problems;
}

/** One sentence per estimate word over its budget, each word once. */
function aboutWordProblems(model: RunAgainstModel): string[] {
  const words = [
    model.big.kind === 'figure' ? model.big.aboutWord : null,
    ...model.facts.map((fact) => (fact.kind === 'figure' ? fact.aboutWord : null)),
  ].filter((word): word is string => word !== null);
  return [...new Set(words)]
    .filter((word) => lengthOf(word) > BUDGET.aboutWord)
    .map((word) => `estimate word "${word}" is over ${String(BUDGET.aboutWord)} characters`);
}

function factProblems(fact: FactModel, column: { x: number; width: number }): string[] {
  const layout = layoutFact(fact, column);
  const problems: string[] = [];
  if (fact.kind === 'phrase') {
    const smallest = CANVAS.type.unknown.at(-1) ?? CANVAS.type.unknown[0];
    if (lengthOf(fact.phrase) > BUDGET.unknown) {
      problems.push(`fact phrase "${fact.phrase}" is over ${String(BUDGET.unknown)} characters`);
    } else if (measureText(fact.phrase, { face: 'medium', size: smallest }) > column.width) {
      problems.push(`fact phrase "${fact.phrase}" does not fit its tile`);
    }
  } else if (layout.figure?.fits === false) {
    problems.push(`fact figure "${fact.value}" does not fit its tile`);
  }
  const flagged = fact.kind === 'figure' && fact.flag;
  const labelBudget = flagged ? BUDGET.factLabelFlag : BUDGET.factLabel;
  if (lengthOf(fact.label) > labelBudget) {
    problems.push(`fact label "${fact.label}" is over ${String(labelBudget)} characters`);
  } else if (layout.label.cut) {
    problems.push(
      flagged
        ? `flag label "${fact.label}" does not fit its tile`
        : `fact label "${fact.label}" does not fit its tile`,
    );
  }
  if (fact.dateLine !== null) {
    if (lengthOf(fact.dateLine) > BUDGET.dateLine) {
      problems.push(`date line "${fact.dateLine}" is over ${String(BUDGET.dateLine)} characters`);
    } else if (layout.dateLine?.cut === true) {
      problems.push(`date line "${fact.dateLine}" does not fit its tile`);
    }
  }
  return problems;
}

function sourceProblems(model: RunAgainstModel): string[] {
  return layoutSources(model.sources).flatMap((line) => {
    if (lengthOf(line.text) > BUDGET.source) {
      return [`source line "${line.text}" is over ${String(BUDGET.source)} characters`];
    }
    return line.width > CANVAS.measure
      ? [`source line "${line.text}" does not fit the measure`]
      : [];
  });
}

/**
 * Whether a canvas's kicker holds data. The Run-for label names the office, which the region cuts
 * when it is drawn, so its two kicker checks are not made; a catalog label is checked as ever.
 */
export type FitOptions = { kickerHoldsData: boolean };

const CATALOG_KICKER: FitOptions = { kickerHoldsData: false };

/** One sentence per fit problem of the run-against canvas; [] when every line keeps to its slot. */
export function runAgainstFitProblems(
  model: RunAgainstModel,
  opts: FitOptions = CATALOG_KICKER,
): string[] {
  return [
    ...officeTopFitProblems(model.top, opts),
    ...bigProblems(model),
    ...aboutWordProblems(model),
    ...factProblems(model.facts[0], FACT_COLUMNS[0]),
    ...factProblems(model.facts[1], FACT_COLUMNS[1]),
    ...sourceProblems(model),
  ];
}

/** The same for an office top drawn alone (the hero). */
export function officeTopFitProblems(
  model: OfficeTopModel,
  opts: FitOptions = CATALOG_KICKER,
): string[] {
  return [
    ...(opts.kickerHoldsData ? [] : kickerFitProblems(model.kicker, 'paper')),
    ...stickerProblems(model),
  ];
}
