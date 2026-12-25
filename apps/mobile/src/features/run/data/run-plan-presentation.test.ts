import { afterEach, describe, expect, it } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { officeUnderPlanOptions, runPlanScreenOptions } from './run-plan-presentation';

afterEach(() => {
  linksFake.reset();
});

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

  it('compact on the web leaves the page under the plan in place, and the plan draws its sheet', () => {
    linksFake.setRouteSheet('transparentModal');
    expect(runPlanScreenOptions('compact')).toEqual({
      presentation: 'transparentModal',
      animation: 'none',
      headerShown: false,
    });
    for (const breakpoint of ['medium', 'expanded'] as const) {
      expect(runPlanScreenOptions(breakpoint)).toEqual({
        presentation: 'card',
        headerShown: false,
      });
    }
  });

  it('medium and expanded are pages', () => {
    for (const breakpoint of ['medium', 'expanded'] as const) {
      const options = runPlanScreenOptions(breakpoint);
      expect(options).toEqual({ presentation: 'card', headerShown: false });
      expect(Object.keys(options).some((key) => key.startsWith('sheet'))).toBe(false);
    }
  });
});

describe('officeUnderPlanOptions', () => {
  const root = (...inside: string[]): Parameters<typeof officeUnderPlanOptions>[1] => ({
    routes: [
      {
        state: {
          routes: [
            { key: 'home' },
            { key: 'office-1', state: { routes: inside.map((name) => ({ name })) } },
            { key: 'office-2' },
          ],
        },
      },
    ],
  });
  const THROUGH = { presentation: 'transparentModal', animation: 'none' };

  it('shows the page the plan was opened from while the office holds nothing but the plan', () => {
    linksFake.setRouteSheet('transparentModal');
    expect(officeUnderPlanOptions('compact', root('run'), 'office-1')).toEqual(THROUGH);
    // The office's own page stands in it: a page like any other.
    expect(officeUnderPlanOptions('compact', root('index', 'run'), 'office-1')).toEqual({});
    expect(officeUnderPlanOptions('compact', root('run', 'index'), 'office-1')).toEqual({});
    expect(officeUnderPlanOptions('compact', root('index'), 'office-1')).toEqual({});
    expect(officeUnderPlanOptions('compact', root('run'), 'office-2')).toEqual({});
    expect(officeUnderPlanOptions('compact', root('run'), undefined)).toEqual({});
    expect(officeUnderPlanOptions('compact', { routes: [] }, 'office-1')).toEqual({});
  });

  it('leaves phones and wider windows as they are', () => {
    expect(officeUnderPlanOptions('compact', root('run'), 'office-1')).toEqual({});
    linksFake.setRouteSheet('transparentModal');
    for (const breakpoint of ['medium', 'expanded'] as const) {
      expect(officeUnderPlanOptions(breakpoint, root('run'), 'office-1')).toEqual({});
    }
  });
});
