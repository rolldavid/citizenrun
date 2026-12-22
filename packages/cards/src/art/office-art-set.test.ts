import { describe, expect, it } from 'vitest';
import { OFFICE_ART, OFFICE_ART_META, PIN_GLYPHS } from '../generated/index.ts';

// CARD-office-art-final: every office drawing is final art. A source that copies a relative carries
// `data-placeholder-of`, which the generator writes as `placeholderOf`, so a copy cannot ship unseen.

const IDS = Object.keys(OFFICE_ART) as (keyof typeof OFFICE_ART)[];
/** The drawing a drawing copies, or null when it is its own. Typed wide: a final set holds no copy. */
const relativeOf = (id: keyof typeof OFFICE_ART): string | null =>
  OFFICE_ART_META[id].placeholderOf;

describe('office art set', () => {
  it('no office drawing is a placeholder', () => {
    expect(IDS.length).toBeGreaterThan(0);
    const placeholders = IDS.filter((id) => relativeOf(id) !== null);
    expect(placeholders).toEqual([]);
  });

  it('every spot is 10 to 24 units on its longer side and at least 6 on its shorter', () => {
    for (const id of IDS) {
      const [w, h] = OFFICE_ART_META[id].spot;
      expect(Math.max(w, h), id).toBeGreaterThanOrEqual(10);
      expect(Math.max(w, h), id).toBeLessThanOrEqual(24);
      expect(Math.min(w, h), id).toBeGreaterThanOrEqual(6);
    }
  });

  it('every drawing has a glyph and every glyph a drawing', () => {
    expect(Object.keys(PIN_GLYPHS).sort()).toEqual(Object.keys(OFFICE_ART).sort());
  });
});
