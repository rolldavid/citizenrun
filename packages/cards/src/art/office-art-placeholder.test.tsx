import { describe, expect, it, vi } from 'vitest';
import { Circle, Path, Rect } from '@citizenrun/cards/primitives';
import { OFFICE_ART_META } from '../generated/office-ids.ts';
import type * as Generated from '../generated/office-ids.ts';
import { draw, walk } from '../regions/testing/tree.ts';
import { OfficeArt } from './office-art.tsx';

// No source is a copy once the set is final, so a copy is made here: the state treasurer becomes a
// placeholder of the county treasurer, and the wrapper must still draw it like any drawing.
vi.mock('../generated/office-ids.ts', async (importOriginal) => {
  const generated = await importOriginal<typeof Generated>();
  return {
    ...generated,
    OFFICE_ART_META: {
      ...generated.OFFICE_ART_META,
      'state-treasurer': {
        ...generated.OFFICE_ART_META['state-treasurer'],
        placeholderOf: 'county-treasurer',
      },
    },
  };
});

const ROLES = { ink: 'I', paper: 'P', tone: 'T', spot: 'S' };

/** The fills of a drawing's shapes, in drawing order. */
function fillsOf(id: string): unknown[] {
  return walk(draw(<OfficeArt id={id} x={0} y={0} size={96} roles={ROLES} gradientId="g" />))
    .filter((node) => node.type === Path || node.type === Circle || node.type === Rect)
    .map((node) => node.props.fill);
}

describe('office art placeholder', () => {
  it('a placeholder draws the tone it is given', () => {
    expect(OFFICE_ART_META['state-treasurer'].placeholderOf).toBe('county-treasurer');
    for (const id of ['state-treasurer', 'county-treasurer']) {
      const fills = fillsOf(id);
      expect(fills, id).toContain('T');
      expect(new Set(fills), id).toEqual(
        new Set(['I', 'P', 'T', 'S'].filter((role) => fills.includes(role))),
      );
    }
  });
});
