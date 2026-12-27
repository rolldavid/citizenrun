import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { CANVAS } from '../canvas.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { layoutBigNumber } from '../regions/big-number.tsx';
import { FACT_GAP } from '../regions/facts.tsx';
import { layoutOfficeTop } from '../regions/office-top.tsx';
import { officeWith, t } from '../regions/testing/support.ts';
import {
  buildLandingCardModel,
  landingCanvasHeight,
  landingCardLift,
  landingCardSteps,
} from './landing-card.ts';
import type { RunAgainstModel } from './run-against.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

const MOST = landingCardSteps(null);

function modelOf(title: string): RunAgainstModel {
  return buildLandingCardModel(officeWith({ title }), t, FIXTURE_CTX);
}

describe('the canvas of the landing card', () => {
  it('names the place alone and no person', () => {
    const { top } = modelOf('Sheriff');
    expect(top.place).not.toMatch(/, [A-Z]{2}$/);
    expect(top.photoHref).toBeNull();
    expect(top.sticker).toBeNull();
  });

  it('the figure tile follows the drawing, a gap under it', () => {
    const model = modelOf('Sheriff');
    const { capTop } = layoutBigNumber(model.big);
    const { art } = layoutOfficeTop(model.top, capTop);
    if (art === null) throw new Error('the card draws no drawing');
    expect(landingCardSteps(model)).toBe(MOST);
    expect(capTop - landingCardLift(MOST) - (art.y + art.size)).toBe(FACT_GAP);
  });

  it('no title is met by the tile under it', () => {
    for (const title of [
      'Sheriff',
      'County Treasurer',
      'Soil and Water Conservation District Supervisor',
      'Commissioner of the General Land Office and Public Records',
      'Associate Justice of the Supreme Court of Appeals, Division Three, Position Four',
    ]) {
      const model = modelOf(title);
      const { capTop } = layoutBigNumber(model.big);
      const { bottom } = layoutOfficeTop(model.top, capTop);
      const steps = landingCardSteps(model);
      expect(steps, title).toBeGreaterThanOrEqual(0);
      if (steps > 0) {
        expect(capTop - landingCardLift(steps) - bottom, title).toBeGreaterThan(FACT_GAP);
      }
    }
  });

  it('is as high as what is left of the canvas', () => {
    expect(landingCanvasHeight(CANVAS.width, 0)).toBe(CANVAS.height);
    expect(landingCanvasHeight(CANVAS.width / 2, MOST)).toBe(
      (CANVAS.height - landingCardLift(MOST)) / 2,
    );
  });
});
