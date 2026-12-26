import { cleanup, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { TrackRecord } from './track-record';
import type { TrackRecordProps } from './track-record';
import { GROUND, PREVIEW, STATES } from './track-record.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const views = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    View: (props: ReactNative.ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

const ALL: Readonly<Record<string, TrackRecordProps>> = STATES;

/** Draws one state in place of whatever was drawn before, and gives back its root. */
function draw(props: TrackRecordProps, textScale = 1): HTMLElement {
  cleanup();
  renderWithProviders(<TrackRecord {...props} />, { textScale });
  return screen.getByTestId(props.testID);
}

describe('TrackRecord', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries(ALL)) {
          cleanup();
          renderWithProviders(<TrackRecord {...props} />, { theme, textScale });
          const root = screen.getByTestId(props.testID);
          expect(root.textContent, state).not.toContain('{{');
          expect(root.textContent, state).not.toBe('');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('draws both halves under one name, and keeps the place of one that is not known', () => {
    const root = draw(STATES.row);
    expect(root.getAttribute('role')).toBe('group');
    expect(root.getAttribute('aria-label')).toBe('Track record of Dana Fixture');
    expect(root.textContent).toContain('3,812');
    expect(root.textContent).toContain('$4,123,456');
    const none = draw(STATES.notKnown).textContent;
    expect(none.match(/not known yet/gu)).toHaveLength(2);
    expect(none).not.toMatch(/\d/u);
  });

  it('each half is one element for a phone, read as its label and then its figure', () => {
    for (const props of [STATES.row, STATES.card, STATES.notKnown]) {
      views.props = [];
      const root = draw(props);
      expect(views.props.filter((view) => view['accessible'] === true)).toHaveLength(2);
      for (const half of [props.votes, props.money]) {
        const figure = half.figure ?? 'not known yet';
        expect(root.textContent).toContain(`${half.label} ${figure}`);
      }
    }
  });

  it('gives each figure the room it needs, so a long one takes a row of its own', () => {
    const { money } = STATES.card;
    const long = '$1,243,500,000';
    const root = draw({ ...STATES.card, money: { ...money, figure: long } });
    const widest = (text: string): number => {
      const half = within(root).getByText(text).closest<HTMLElement>('[style*="min-width"]');
      return parseFloat(half?.style.minWidth ?? '0');
    };
    expect(widest(long)).toBeGreaterThan(160);
  });

  it('gives both halves the same room, so a phone cuts no tag beside a longer figure', () => {
    // A phone shares a row out from the least width of each half: with one of its own, the half of a
    // short value would be the narrower one.
    const root = draw({ ...STATES.row, votes: STATES.notKnown.votes });
    const room = (text: string): string | undefined =>
      within(root).getByText(text).closest<HTMLElement>('[style*="min-width"]')?.style.minWidth;
    expect(room('$4,123,456')).toMatch(/^[1-9]/);
    expect(room('not known yet')).toBe(room('$4,123,456'));
  });

  it('a half switched off for everyone leaves the other alone, and with neither nothing is drawn', () => {
    expect(draw(STATES.votesOnly).textContent).not.toContain('Raised');
    cleanup();
    renderWithProviders(<TrackRecord {...STATES.votesOnly} votes={null} />);
    expect(screen.queryByTestId(STATES.votesOnly.testID)).toBeNull();
  });
});
