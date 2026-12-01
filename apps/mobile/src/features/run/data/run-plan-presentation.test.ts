import { describe, expect, it } from 'vitest';

import { runPlanScreenOptions } from './run-plan-presentation';

describe('runPlanScreenOptions', () => {
  it('compact is a full-height form sheet with a grabber', () => {
    expect(runPlanScreenOptions('compact')).toEqual({
      presentation: 'formSheet',
      sheetAllowedDetents: [1],
      sheetGrabberVisible: true,
      sheetCornerRadius: 0,
      headerShown: false,
    });
  });

  it('medium and expanded are pages', () => {
    for (const breakpoint of ['medium', 'expanded'] as const) {
      const options = runPlanScreenOptions(breakpoint);
      expect(options).toEqual({ presentation: 'card', headerShown: false });
      expect(Object.keys(options).some((key) => key.startsWith('sheet'))).toBe(false);
    }
  });
});
