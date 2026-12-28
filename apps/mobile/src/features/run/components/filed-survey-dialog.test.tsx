import { brandVariant } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appVariant } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';

import { FiledSurveyDialog } from './filed-survey-dialog';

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
const BODY = 'We count answers, not people. Your answer is not linked to you.';

/** The dialog, open unless told otherwise, with the answers it is given. */
function draw(open = true): ReturnType<typeof vi.fn<(answer: 'yes' | 'no' | null) => void>> {
  cleanup();
  const onAnswer = vi.fn<(answer: 'yes' | 'no' | null) => void>();
  renderWithProviders(<FiledSurveyDialog open={open} onAnswer={onAnswer} />);
  return onAnswer;
}

/** A press and release of Escape, as a key press sends them to the page. */
function pressEscape(): void {
  fireEvent.keyDown(document, { key: 'Escape' });
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Escape' });
}

beforeEach(() => {
  setViewport(...COMPACT);
});
afterEach(() => {
  cleanup();
  setViewport(...COMPACT);
});

describe('FiledSurveyDialog', () => {
  it('asks the question', () => {
    for (const viewport of [COMPACT, EXPANDED]) {
      setViewport(viewport[0], viewport[1]);
      draw();
      // The product is named by the brand, never by a word of the catalog.
      const appName = brandVariant(appVariant()).displayName;
      expect(appName).not.toBe('');
      const title = `Did you file using ${appName}?`;
      const dialog = screen.getByRole('dialog', { name: title });
      expect(dialog.getAttribute('data-testid')).toBe('run.survey-dialog');
      expect(within(dialog).getByRole('heading', { name: title })).toBeTruthy();
      expect(within(dialog).getByText(BODY)).toBeTruthy();
      expect(dialog.textContent).not.toContain('{{');
      // The way out, then the two answers; nothing else can be pressed in it.
      expect(
        within(dialog)
          .getAllByRole('button')
          .map((button) => [button.getAttribute('data-testid'), button.textContent]),
      ).toEqual([
        ['run.survey-skip', 'Skip'],
        ['run.survey-no', 'No'],
        ['run.survey-yes', 'Yes'],
      ]);
    }
  });

  it('answers yes', () => {
    const onAnswer = draw();
    fireEvent.click(screen.getByTestId('run.survey-yes'));
    expect(onAnswer.mock.calls).toEqual([['yes']]);
  });

  it('answers no', () => {
    const onAnswer = draw();
    fireEvent.click(screen.getByTestId('run.survey-no'));
    expect(onAnswer.mock.calls).toEqual([['no']]);
  });

  it('skips', () => {
    const skipped = draw();
    fireEvent.click(screen.getByTestId('run.survey-skip'));
    expect(skipped.mock.calls).toEqual([[null]]);
    const escaped = draw();
    pressEscape();
    expect(escaped.mock.calls).toEqual([[null]]);
    // A press on the scrim behind it is the same as Skip.
    const dismissed = draw();
    fireEvent.click(screen.getByTestId('run.survey-dialog-scrim'));
    expect(dismissed.mock.calls).toEqual([[null]]);
  });

  it('gives the two answers the same weight', () => {
    draw();
    const yes = screen.getByTestId('run.survey-yes');
    const no = screen.getByTestId('run.survey-no');
    const skip = screen.getByTestId('run.survey-skip');
    /** What a button's look is made of: its ground, its rule and the color of its words. */
    const look = (button: HTMLElement): string[] => {
      const words = button.querySelector<HTMLElement>('[dir]') ?? button;
      const { backgroundColor, borderColor, borderWidth, boxShadow } = button.style;
      return [backgroundColor, borderColor, borderWidth, boxShadow, words.style.color];
    };
    // Yes and No are the same button with a different word, and neither is the quiet way out.
    expect(look(yes)).toEqual(look(no));
    expect(look(yes)).not.toEqual(look(skip));
    // Neither is busy, disabled or marked as the chosen one.
    for (const answer of [yes, no]) {
      expect(answer.getAttribute('aria-disabled')).not.toBe('true');
      expect(answer.getAttribute('aria-busy')).not.toBe('true');
      expect(answer.getAttribute('aria-pressed')).toBeNull();
    }
    // A question, never a warning: no answer is a destructive one.
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('renders nothing when closed', () => {
    const onAnswer = draw(false);
    expect(screen.queryByTestId('run.survey-dialog')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(BODY)).toBeNull();
    pressEscape();
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
