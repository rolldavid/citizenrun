import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/settings/view-models/settings-privacy.fixtures';
import type { SettingsPrivacyViewModel } from '@/features/settings/view-models/settings-privacy.types';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';
import { opacity, space } from '@/ui/tokens';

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

/** "Who can message me": each choice and the sentence under it, in the order drawn. */
const MESSAGE_OPTIONS = [
  { label: 'Everyone', helper: "People you don't follow go to your requests." },
  { label: 'People I follow', helper: 'Only people you follow can start a conversation.' },
  {
    label: 'No one',
    helper: 'Nobody can start a conversation. Conversations you already have stay open.',
  },
] as const;

/** True when `second` stands after `first` in the page. */
function follows(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** The ids of the options a group shows as chosen. */
function checkedIn(groupId: string): (string | null)[] {
  return within(screen.getByTestId(groupId))
    .getAllByRole('radio')
    .filter((option) => option.getAttribute('aria-checked') === 'true')
    .map((option) => option.getAttribute('data-testid'));
}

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

const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  let drawn = 0;
  for (const role of CONTROL_ROLES) {
    const controls = screen.queryAllByRole(role);
    drawn += controls.length;
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      controls.length,
    );
  }
  // Every state has a control: a bare page would pass for a named one.
  expect(drawn, fixture).toBeGreaterThan(0);
}

describe('renders every fixture with named controls', () => {
  it.each(Object.entries(FIXTURES))('%s', (name, vm) => {
    draw(vm);
    expectNamedControls(name);
  });
});

describe('SettingsPrivacyScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(14);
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

  it('sets the sentence about the profile apart from the first switch', () => {
    draw(fixtures.privacyAll);
    const box = screen.getByTestId('settings.privacy-personalize').parentElement as HTMLElement;
    expect(window.getComputedStyle(box).marginTop).toBe(`${String(space.x6)}px`);
  });

  it('shows that a choice is being saved', () => {
    for (const [vm, held] of [
      [fixtures.privacyDmSaving, String(opacity.skeletonLow)],
      [fixtures.privacyAll, '1'],
    ] as const) {
      cleanup();
      setViewport(390, 844);
      renderWithProviders(
        <ToastHost>
          <SettingsPrivacyScreenView vm={vm} />
        </ToastHost>,
        { reducedMotion: true },
      );
      // The low point of the pulse, held while the group waits.
      expect(screen.getByTestId('settings.dm-policy').parentElement?.style.opacity).toBe(held);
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
      // One choice of a few: who can message the viewer. Nothing is left to be tagged in.
      expect(
        within(root)
          .getAllByRole('radiogroup')
          .map((group) => group.getAttribute('data-testid')),
      ).toEqual(['settings.dm-policy']);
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
        'Off: what you did in the feed before it closed does not train our models.',
      );
      fireEvent.click(control);
      expect(control.getAttribute('aria-checked')).toBe(String(vm.data.me.personalize));
    }
    expect(onSetPersonalize).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('a refused change says why once', () => {
    const sentence = "This isn't available right now. Try again in a few minutes.";
    cleanup();
    setViewport(390, 844);
    // A change that fails while the screen is open says so once.
    const view = renderWithProviders(
      <ToastHost>
        <SettingsPrivacyScreenView vm={fixtures.privacyDmSaving} />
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
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-following']);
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

  it('the message group has three options in order with their helpers', () => {
    draw(fixtures.privacyAll);
    const group = screen.getByRole('radiogroup', { name: 'Who can message me' });
    expect(group.getAttribute('data-testid')).toBe('settings.dm-policy');
    expect(within(group).getByText('Who can message me')).toBeTruthy();
    const options = within(group).getAllByRole('radio');
    expect(options).toHaveLength(MESSAGE_OPTIONS.length);
    for (const [index, { label, helper }] of MESSAGE_OPTIONS.entries()) {
      const option = options[index] as HTMLElement;
      expect(option.getAttribute('aria-label'), label).toBe(label);
      // The choice, then under it what it means for a new conversation.
      const words = within(option).getByText(label);
      const meaning = within(option).getByText(helper);
      expect(follows(words, meaning), label).toBe(true);
      expect(option.textContent, label).toBe(label + helper);
    }
  });

  it('privacyAll selects Everyone, privacyDmFollowing selects People I follow', () => {
    draw(fixtures.privacyAll);
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-everyone']);
    draw(fixtures.privacyDmFollowing);
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-following']);
    const { me } = fixtures.privacyAll.data;
    draw({
      ...fixtures.privacyAll,
      data: { ...fixtures.privacyAll.data, me: { ...me, dmPolicy: 'none' } },
    });
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-none']);
  });

  it("choosing No one calls onSetDmPolicy('none')", () => {
    const onSetDmPolicy = vi.fn();
    draw({
      ...fixtures.privacyAll,
      data: { ...fixtures.privacyAll.data, onSetDmPolicy },
    });
    fireEvent.click(screen.getByTestId('settings.dm-policy-none'));
    expect(onSetDmPolicy).toHaveBeenCalledExactlyOnceWith('none');
    // Not optimistic: the profile still says everyone.
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-everyone']);
    fireEvent.click(screen.getByTestId('settings.dm-policy-following'));
    expect(onSetDmPolicy).toHaveBeenLastCalledWith('following');
    // The choice already made asks for nothing.
    fireEvent.click(screen.getByTestId('settings.dm-policy-everyone'));
    expect(onSetDmPolicy).toHaveBeenCalledTimes(2);
  });

  it('ids settings.dm-policy-everyone, -following, -none', () => {
    draw(fixtures.privacyAll);
    const group = screen.getByTestId('settings.dm-policy');
    expect(
      within(group)
        .getAllByRole('radio')
        .map((option) => option.getAttribute('data-testid')),
    ).toEqual([
      'settings.dm-policy-everyone',
      'settings.dm-policy-following',
      'settings.dm-policy-none',
    ]);
  });

  it('the group is busy while a choice is on its way', () => {
    const onSetDmPolicy = vi.fn();
    draw({
      ...fixtures.privacyDmSaving,
      data: { ...fixtures.privacyDmSaving.data, onSetDmPolicy },
    });
    const busy = screen.getByTestId('settings.dm-policy').closest('[aria-busy="true"]');
    expect(busy).not.toBeNull();
    // It keeps the profile's value and takes no other choice meanwhile.
    expect(checkedIn('settings.dm-policy')).toEqual(['settings.dm-policy-everyone']);
    fireEvent.click(screen.getByTestId('settings.dm-policy-following'));
    fireEvent.click(screen.getByTestId('settings.dm-policy-none'));
    expect(onSetDmPolicy).not.toHaveBeenCalled();
    // At rest it is not busy.
    draw(fixtures.privacyAll);
    expect(screen.getByTestId('settings.dm-policy').closest('[aria-busy="true"]')).toBeNull();
  });

  it('with no connection who can message me cannot be changed', () => {
    const onSetDmPolicy = vi.fn();
    draw({
      ...fixtures.privacyStale,
      data: { ...fixtures.privacyStale.data, onSetDmPolicy },
    });
    fireEvent.click(screen.getByTestId('settings.dm-policy-following'));
    fireEvent.click(screen.getByTestId('settings.dm-policy-none'));
    expect(onSetDmPolicy).not.toHaveBeenCalled();
  });

  it('the group stands after the personalize switch', () => {
    for (const vm of [fixtures.privacyAll, fixtures.privacyDmFollowing, fixtures.privacyDmSaving]) {
      draw(vm);
      const personalize = screen.getByTestId('settings.privacy-personalize');
      const messages = screen.getByTestId('settings.dm-policy');
      expect(follows(screen.getByText(INTRO), personalize)).toBe(true);
      expect(follows(personalize, messages)).toBe(true);
    }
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

describe('The help switch', () => {
  it('shows the help switch only when it applies', () => {
    draw(fixtures.privacyAll);
    const on = screen.getByTestId('settings.privacy-help');
    expect(on.getAttribute('role')).toBe('switch');
    expect(on.getAttribute('aria-checked')).toBe('true');
    expect(on.textContent).toContain('Let people offer to help my campaign');
    expect(on.textContent).toContain("Off: the I'll help button does not show on your profile.");
    // The last control, after who can message the viewer.
    expect(follows(screen.getByTestId('settings.dm-policy'), on)).toBe(true);

    draw(fixtures.privacyHelpOff);
    expect(screen.getByTestId('settings.privacy-help').getAttribute('aria-checked')).toBe('false');

    for (const vm of [fixtures.privacyNoHelpSwitch, fixtures.privacyM1]) {
      draw(vm);
      expect(screen.queryByTestId('settings.privacy-help')).toBeNull();
      expect(screen.queryByText('Let people offer to help my campaign')).toBeNull();
    }
  });

  it('the help switch is busy while saving', () => {
    const onSetAcceptsHelp = vi.fn();
    draw({
      ...fixtures.privacySavingHelp,
      data: { ...fixtures.privacySavingHelp.data, onSetAcceptsHelp },
    });
    const control = screen.getByTestId('settings.privacy-help');
    expect(control.getAttribute('aria-busy')).toBe('true');
    // It keeps the profile's own value and takes no other press meanwhile.
    expect(control.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(control);
    expect(onSetAcceptsHelp).not.toHaveBeenCalled();
    // The other controls are not waiting.
    expect(screen.getByTestId('settings.privacy-personalize').getAttribute('aria-busy')).not.toBe(
      'true',
    );
    draw(fixtures.privacyAll);
    expect(screen.getByTestId('settings.privacy-help').getAttribute('aria-busy')).not.toBe('true');
  });

  it('turning it off calls onSetAcceptsHelp with false', () => {
    const onSetAcceptsHelp = vi.fn();
    draw({ ...fixtures.privacyAll, data: { ...fixtures.privacyAll.data, onSetAcceptsHelp } });
    const control = screen.getByTestId('settings.privacy-help');
    fireEvent.click(control);
    expect(onSetAcceptsHelp).toHaveBeenCalledExactlyOnceWith(false);
    // Not optimistic: the switch shows the profile's value until the profile changes.
    expect(control.getAttribute('aria-checked')).toBe('true');

    const onTurnOn = vi.fn();
    draw({
      ...fixtures.privacyHelpOff,
      data: { ...fixtures.privacyHelpOff.data, onSetAcceptsHelp: onTurnOn },
    });
    fireEvent.click(screen.getByTestId('settings.privacy-help'));
    expect(onTurnOn).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('with no connection the help switch cannot be changed', () => {
    const onSetAcceptsHelp = vi.fn();
    draw({
      ...fixtures.privacyAll,
      stale: true,
      data: { ...fixtures.privacyAll.data, onSetAcceptsHelp },
    });
    fireEvent.click(screen.getByTestId('settings.privacy-help'));
    expect(onSetAcceptsHelp).not.toHaveBeenCalled();
  });
});
