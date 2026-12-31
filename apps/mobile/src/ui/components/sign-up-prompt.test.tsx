import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { SignUpPrompt } from './sign-up-prompt';
import type { SignUpPromptProps } from './sign-up-prompt';
import { STATES } from './sign-up-prompt.fixtures';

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

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function draw(props: SignUpPromptProps, at: readonly [number, number] = EXPANDED): HTMLElement {
  cleanup();
  setViewport(...at);
  renderWithProviders(<SignUpPrompt {...props} />);
  act(() => {
    vi.advanceTimersByTime(500);
  });
  return screen.getByTestId(props.testID ?? 'signup.prompt');
}

describe('SignUpPrompt', () => {
  it('renders every state in both forms', () => {
    const errors = vi.spyOn(console, 'error');
    for (const at of [COMPACT, EXPANDED]) {
      for (const props of Object.values(STATES)) {
        const dialog = draw(props, at);
        const heading = screen.getByRole('heading', { level: 2 });
        // The heading is the dialog's name.
        expect(dialog.getAttribute('aria-label')).toBe(heading.textContent);
      }
    }
    expect(errors).not.toHaveBeenCalled();
  });

  it('says what was pressed before it says anything else', () => {
    const dialog = draw(STATES.run);
    const text = dialog.textContent;
    expect(text.startsWith('County Treasurer')).toBe(true);
    expect(text).toContain('Create an account to run for this office');
    // With nothing to show, the heading is first.
    expect(draw(STATES.noSubject).textContent.startsWith('Create an account to run')).toBe(true);
  });

  it('names the person a message or an offer of help goes to', () => {
    expect(draw(STATES.message).textContent).toContain('Create an account to message Dana Okafor');
    expect(draw(STATES.help).textContent).toContain('Create an account to help Dana Okafor');
  });

  it('calls back with the way that was chosen', () => {
    const onMethod = vi.fn();
    draw({ ...STATES.run, providers: { passkey: true, apple: true, google: true }, onMethod });
    for (const method of ['passkey', 'apple', 'google', 'email'] as const) {
      fireEvent.click(screen.getByTestId(`${STATES.run.testID}-${method}`));
      expect(onMethod).toHaveBeenLastCalledWith(method);
    }
    expect(onMethod).toHaveBeenCalledTimes(4);
  });

  it('leaves out a way that is not offered', () => {
    draw(STATES.emailOnly);
    expect(screen.queryByTestId(`${STATES.emailOnly.testID}-passkey`)).toBeNull();
    expect(screen.queryByTestId(`${STATES.emailOnly.testID}-apple`)).toBeNull();
    expect(screen.queryByTestId(`${STATES.emailOnly.testID}-google`)).toBeNull();
    expect(screen.getByTestId(`${STATES.emailOnly.testID}-email`)).toBeDefined();
  });

  it('starts the focus on the first way in, in both forms', () => {
    draw(STATES.run);
    expect(document.activeElement?.getAttribute('data-testid')).toBe(
      `${STATES.run.testID}-passkey`,
    );
  });

  it('closes by its button and by Escape', () => {
    const onClose = vi.fn();
    draw({ ...STATES.run, onClose });
    fireEvent.click(screen.getByTestId(`${STATES.run.testID}-close`));
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('has its close button as a sheet too', () => {
    const onClose = vi.fn();
    draw({ ...STATES.run, onClose }, COMPACT);
    fireEvent.click(screen.getByTestId(`${STATES.run.testID}-close`));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('log in is a press of its own', () => {
    const onLogIn = vi.fn();
    draw({ ...STATES.run, onLogIn });
    fireEvent.click(screen.getByTestId(`${STATES.run.testID}-log-in`));
    expect(onLogIn).toHaveBeenCalledTimes(1);
  });
});
