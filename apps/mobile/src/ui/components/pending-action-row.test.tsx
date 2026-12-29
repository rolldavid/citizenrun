import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { PendingActionRow } from './pending-action-row';
import type { PendingActionRowProps } from './pending-action-row';
import { STATES } from './pending-action-row.fixtures';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

function draw(props: PendingActionRowProps): HTMLElement {
  cleanup();
  renderWithProviders(<PendingActionRow {...props} />);
  return screen.getByTestId('pending-action');
}

describe('PendingActionRow', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const props of Object.values(STATES)) {
        cleanup();
        renderWithProviders(<PendingActionRow {...props} />, { theme });
        expect(screen.getByTestId('pending-action')).toBeDefined();
      }
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('says what comes next as one line', () => {
    const row = draw(STATES.run);
    expect(row.textContent).toBe('Next, after you sign upRun for County Treasurer');
    expect(row.getAttribute('aria-label')).toBe(
      'Next, after you sign up. Run for County Treasurer',
    );
    expect(draw(STATES.message).textContent).toContain('Dana Okafor');
  });

  it('names the office of a chat, its place and that the chat is a community discussion', () => {
    const row = draw(STATES.discussOffice);
    expect(row.getAttribute('aria-label')).toBe(
      'Community discussion. County Treasurer. Wren County, Ohio',
    );
    expect(draw(STATES.discussNoSubject).textContent).toBe('Community discussionJoin the chat');
  });

  it('has words for an action whose subject is not known', () => {
    expect(draw(STATES.noSubject).textContent).toBe('Next, after you sign upRun for this office');
  });

  it('is not a control', () => {
    expect(draw(STATES.run).querySelectorAll('a, button, [tabindex]')).toHaveLength(0);
  });
});
