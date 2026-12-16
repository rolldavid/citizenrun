import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-privacy.fixtures';
import type { SettingsPrivacyViewModel } from '@/features/settings/view-models/settings-privacy.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import { SettingsPrivacyScreenView } from './settings-privacy-screen';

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
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const FIXTURES: Readonly<Record<string, SettingsPrivacyViewModel>> = fixtures;

const INTRO = 'Your issues, your districts and your private runs are never shown on your profile.';

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsPrivacyViewModel): HTMLElement {
  cleanup();
  setViewport(390, 844);
  renderWithProviders(
    <ToastHost>
      <SettingsPrivacyScreenView vm={vm} />
    </ToastHost>,
  );
  return screen.getByTestId('settings.privacy');
}

describe('SettingsPrivacyScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(10);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Privacy']);
    }
  });

  it('says what a profile never shows, and asks nothing about AI screening', () => {
    for (const vm of [fixtures.privacyM1, fixtures.privacyStale]) {
      const root = draw(vm);
      expect(root.textContent).toContain(INTRO);
      // The only switch controls personalization.
      expect(root.querySelectorAll('[role="checkbox"], input')).toHaveLength(0);
      expect(within(root).getAllByRole('switch')).toEqual([
        screen.getByTestId('settings.privacy-personalize'),
      ]);
      expect(within(root).getAllByRole('radiogroup')).toHaveLength(1);
      expect(screen.queryByTestId('settings.privacy-ai')).toBeNull();
      expect(root.textContent).not.toMatch(/\bAI\b|Anthropic|automated/i);
    }
  });

  it('changes personalization only when online and idle, without an optimistic flip', () => {
    const onSetPersonalize = vi.fn();
    for (const vm of [
      fixtures.privacyPersonalizeOff,
      fixtures.privacyPersonalizeSaving,
      fixtures.privacyStale,
    ]) {
      draw({ ...vm, data: { ...vm.data, onSetPersonalize } });
      const control = screen.getByTestId('settings.privacy-personalize');
      expect(control.textContent).toContain(
        'Off: your feed uses only your issues and your location.',
      );
      fireEvent.click(control);
      expect(control.getAttribute('aria-checked')).toBe(String(vm.data.me.personalize));
    }
    expect(onSetPersonalize).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('who can tag me is one choice of three', () => {
    draw(fixtures.privacyM1);
    const group = screen.getByRole('radiogroup', { name: 'Who can tag me' });
    expect(group.getAttribute('data-testid')).toBe('settings.privacy-tags');
    const options = within(group).getAllByRole('radio');
    expect(options.map((option) => option.getAttribute('data-testid'))).toEqual([
      'settings.privacy-tags-everyone',
      'settings.privacy-tags-following',
      'settings.privacy-tags-none',
    ]);
    expect(options.map((option) => option.textContent)).toEqual([
      'Everyone',
      'People I follow',
      'No one',
    ]);
    // The profile's own value is the one chosen.
    expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual([
      fixtures.privacyM1.data.me.tagPolicy === 'everyone' ? 'true' : 'false',
      fixtures.privacyM1.data.me.tagPolicy === 'following' ? 'true' : 'false',
      fixtures.privacyM1.data.me.tagPolicy === 'none' ? 'true' : 'false',
    ]);
    draw(fixtures.privacyTags);
    expect(screen.getByTestId('settings.privacy-tags-following').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByTestId('settings.privacy-tags-everyone').getAttribute('aria-checked')).toBe(
      'false',
    );
    // Under the sentence about what a profile never shows.
    const intro = screen.getByText(INTRO);
    const tags = screen.getByTestId('settings.privacy-tags');
    expect(intro.compareDocumentPosition(tags) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it('a choice is sent, and the group keeps the profile value until it is saved', () => {
    const onSetTagPolicy = vi.fn();
    draw({
      ...fixtures.privacyTags,
      data: { ...fixtures.privacyTags.data, onSetTagPolicy },
    });
    fireEvent.click(screen.getByTestId('settings.privacy-tags-none'));
    expect(onSetTagPolicy).toHaveBeenCalledTimes(1);
    expect(onSetTagPolicy).toHaveBeenLastCalledWith('none');
    // Not optimistic: the profile still says the people the viewer follows.
    expect(screen.getByTestId('settings.privacy-tags-following').getAttribute('aria-checked')).toBe(
      'true',
    );
    // The choice already made asks for nothing.
    fireEvent.click(screen.getByTestId('settings.privacy-tags-following'));
    expect(onSetTagPolicy).toHaveBeenCalledTimes(1);
  });

  it('the group is busy while a choice is on its way', () => {
    const onSetTagPolicy = vi.fn();
    draw({
      ...fixtures.privacyTagsSaving,
      data: { ...fixtures.privacyTagsSaving.data, onSetTagPolicy },
    });
    const group = screen.getByTestId('settings.privacy-tags');
    expect(group.closest('[aria-busy="true"]')).not.toBeNull();
    // It keeps the profile's value and takes no other choice meanwhile.
    expect(screen.getByTestId('settings.privacy-tags-following').getAttribute('aria-checked')).toBe(
      'true',
    );
    fireEvent.click(screen.getByTestId('settings.privacy-tags-everyone'));
    fireEvent.click(screen.getByTestId('settings.privacy-tags-none'));
    expect(onSetTagPolicy).not.toHaveBeenCalled();
    // At rest it is not busy.
    draw(fixtures.privacyTags);
    expect(screen.getByTestId('settings.privacy-tags').closest('[aria-busy="true"]')).toBeNull();
  });

  it('with no connection the choice cannot be changed', () => {
    const onSetTagPolicy = vi.fn();
    draw({
      ...fixtures.privacyStale,
      data: { ...fixtures.privacyStale.data, onSetTagPolicy },
    });
    fireEvent.click(screen.getByTestId('settings.privacy-tags-none'));
    fireEvent.click(screen.getByTestId('settings.privacy-tags-following'));
    expect(onSetTagPolicy).not.toHaveBeenCalled();
  });

  it('a refused change says why once', () => {
    const sentence = "This isn't available right now. Try again in a few minutes.";
    cleanup();
    setViewport(390, 844);
    // A change that fails while the screen is open says so once.
    const view = renderWithProviders(
      <ToastHost>
        <SettingsPrivacyScreenView vm={fixtures.privacyTagsSaving} />
      </ToastHost>,
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsPrivacyScreenView vm={fixtures.privacySaveFailed} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(screen.getByTestId('toast').textContent).toBe(sentence);
    // The radio keeps the profile's value.
    expect(screen.getByTestId('settings.privacy-tags-following').getAttribute('aria-checked')).toBe(
      'true',
    );
    // Drawn again with the same failure, it is not said a second time.
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsPrivacyScreenView vm={{ ...fixtures.privacySaveFailed }} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
  });

  it('generic states', () => {
    const loading = draw(fixtures.privacyLoading);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(within(loading).queryAllByRole('heading', { level: 2 })).toHaveLength(0);

    const onRetry = vi.fn();
    draw({ ...fixtures.privacyError, onRetry });
    fireEvent.click(screen.getByTestId('settings.privacy-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.privacyOffline).textContent).toContain('No connection.');
  });
});
