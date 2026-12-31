import { formatDate } from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { localDateOf } from '@/features/settings/components/instant-text';
import * as fixtures from '@/features/settings/view-models/settings-profile.fixtures';
import type { SettingsProfileViewModel } from '@/features/settings/view-models/settings-profile.types';
import { FIXTURE_PHOTO_URI } from '@/lib/view-models/__fixtures__/common';
import { renderWithProviders, setViewport } from '@/test/render';
import { ToastHost } from '@/ui/components/toast';

import { SettingsProfileScreenView } from './settings-profile-screen';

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

const FIXTURES: Readonly<Record<string, SettingsProfileViewModel>> = fixtures;
type Ready = Extract<SettingsProfileViewModel, { status: 'ready' }>;
type ProfileData = Ready['data'];

/** Renders the screen from one view-model, in place of whatever was drawn before. */
function draw(vm: SettingsProfileViewModel): HTMLElement {
  cleanup();
  setViewport(390, 844);
  renderWithProviders(
    <ToastHost>
      <SettingsProfileScreenView vm={vm} />
    </ToastHost>,
  );
  return screen.getByTestId('settings.profile');
}

/** Opens the screen in an app that is already running, as a person reaches it. */
function open(vm: SettingsProfileViewModel): void {
  cleanup();
  setViewport(390, 844);
  const view = renderWithProviders(<ToastHost>{null}</ToastHost>);
  act(() => {
    view.rerender(
      <ToastHost>
        <SettingsProfileScreenView vm={vm} />
      </ToastHost>,
    );
  });
}

/** A ready fixture with some of its data replaced. */
function withData(base: Ready, data: Partial<ProfileData>): Ready {
  return { ...base, data: { ...base.data, ...data } };
}

function valueOf(testID: string): string {
  const field = screen.getByTestId(testID);
  if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLTextAreaElement)) {
    throw new Error(`${testID} is no text field`);
  }
  return field.value;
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

describe('SettingsProfileScreenView', () => {
  it('renders every fixture', () => {
    expect(Object.keys(FIXTURES)).toHaveLength(15);
    for (const [name, vm] of Object.entries(FIXTURES)) {
      const root = draw(vm);
      expect(root.textContent, name).not.toContain('{{');
      const headings = within(root).getAllByRole('heading', { level: 1 });
      expect(
        headings.map((heading) => heading.textContent),
        name,
      ).toEqual(['Profile']);
    }
  });

  it('the fields start from the profile', () => {
    draw(fixtures.profileEdit);
    const { me } = fixtures.profileEdit.data;
    expect(valueOf('settings.profile-name')).toBe(me.name);
    expect(valueOf('settings.profile-bio')).toBe('Fixture bio text.');
    expect(valueOf('settings.profile-link')).toBe('https://example.test/fixture');
    expect(valueOf('settings.profile-handle')).toBe(me.handle);
    // A profile with no photo has none to take away, and neither has one with a new photo chosen.
    expect(screen.queryByTestId('settings.profile-remove-photo')).toBeNull();
    draw(fixtures.profileEditAvatarPending);
    expect(screen.getByTestId('settings.profile-remove-photo').textContent).toBe('Remove');
    draw(
      withData(fixtures.profileEditAvatarPending, { photo: fixtures.profileEditDirty.data.photo }),
    );
    expect(screen.queryByTestId('settings.profile-remove-photo')).toBeNull();
  });

  it('save waits for a change', () => {
    const onSave = vi.fn();
    draw(withData(fixtures.profileEdit, { onSave }));
    const { me } = fixtures.profileEdit.data;

    const waiting = screen.getByTestId('settings.profile-save');
    expect(waiting.textContent).toBe('No changes');
    expect(waiting.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(waiting);
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('settings.profile-name'), {
      target: { value: 'Another Name' },
    });
    const ready = screen.getByTestId('settings.profile-save');
    expect(ready.textContent).toBe('Save');
    expect(ready.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(ready);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenLastCalledWith({
      name: 'Another Name',
      bio: 'Fixture bio text.',
      link: 'https://example.test/fixture',
      handle: me.handle,
    });

    // Typing the profile's own text back leaves nothing to save.
    fireEvent.change(screen.getByTestId('settings.profile-name'), {
      target: { value: me.name },
    });
    expect(screen.getByTestId('settings.profile-save').textContent).toBe('No changes');
  });

  it('a new photo is no change to save', () => {
    draw(fixtures.profileEditDirty);
    const button = screen.getByTestId('settings.profile-save');
    expect(button.textContent).toBe('No changes');
    expect(button.getAttribute('aria-disabled')).toBe('true');
  });

  it('a save on its way waits', () => {
    const onSave = vi.fn();
    draw(withData(fixtures.profileEditSaving, { onSave }));
    const button = screen.getByTestId('settings.profile-save');
    expect(button.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('a handle that is not free cannot be saved', () => {
    const onSave = vi.fn();
    const onChange = vi.fn();
    draw(
      withData(fixtures.profileEdit, {
        onSave,
        handle: { check: 'taken', invalidReason: null, onChange },
      }),
    );
    fireEvent.change(screen.getByTestId('settings.profile-handle'), {
      target: { value: 'someone_else' },
    });
    expect(onChange).toHaveBeenLastCalledWith('someone_else');
    const root = screen.getByTestId('settings.profile');
    expect(root.textContent).toContain('Taken. Try another.');
    const button = screen.getByTestId('settings.profile-save');
    expect(button.textContent).toBe('Pick a handle that is free');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('field errors', () => {
    const root = draw(fixtures.profileEditFieldErrors);
    expect(root.textContent).toContain('Use 50 characters or fewer.');
    expect(root.textContent).toContain('Use a full https:// address.');
    expect(root.textContent).not.toContain('Use 160 characters or fewer.');

    const bio = draw(
      withData(fixtures.profileEdit, {
        save: { status: 'idle', fields: { bio: 'too_long' }, errorCode: null },
      }),
    );
    expect(bio.textContent).toContain('Use 160 characters or fewer.');

    // A refusal with no field of its own is said above the bar.
    const refused = draw(
      withData(fixtures.profileEdit, {
        save: { status: 'idle', fields: {}, errorCode: 'unavailable' },
      }),
    );
    expect(within(refused).getByRole('alert').textContent).toBe(
      "This isn't available right now. Try again in a few minutes.",
    );
  });

  it('refused words and a refused link are said under the field', () => {
    const NOT_ALLOWED = "That text can't be used. Change it and try again.";
    const NO_LINKS_YET = "New accounts can't add links to a bio yet.";
    // The bio the check refused.
    const bio = draw(fixtures.profileEditTextNotAllowed);
    expect(within(bio).getAllByText(NOT_ALLOWED)).toHaveLength(1);
    expect(bio.textContent).not.toContain("This request wasn't valid.");
    // The name it refused.
    const name = draw(
      withData(fixtures.profileEdit, {
        save: { status: 'idle', fields: { name: 'text_not_allowed' }, errorCode: null },
      }),
    );
    const line = within(name).getByText(NOT_ALLOWED);
    const before = (first: Element, second: Element): boolean =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(before(screen.getByTestId('settings.profile-name'), line)).toBe(true);
    expect(before(line, screen.getByTestId('settings.profile-bio'))).toBe(true);
    // A new account's link in the bio.
    const link = draw(fixtures.profileEditLinkNotAllowedYet);
    const refusal = within(link).getByText(NO_LINKS_YET);
    expect(before(screen.getByTestId('settings.profile-bio'), refusal)).toBe(true);
    expect(before(refusal, screen.getByTestId('settings.profile-link'))).toBe(true);
    expect(link.textContent).not.toContain(NOT_ALLOWED);
    // No refusal, no line.
    const plain = draw(fixtures.profileEdit);
    expect(plain.textContent).not.toContain(NOT_ALLOWED);
    expect(plain.textContent).not.toContain(NO_LINKS_YET);
  });

  it('a handle that is not allowed says so in its own line', () => {
    const HANDLE_NOT_ALLOWED = 'That handle is not allowed. Try another.';
    const onSave = vi.fn();
    const checked = draw(
      withData(fixtures.profileEdit, {
        onSave,
        handle: { check: 'invalid', invalidReason: 'not_allowed', onChange: vi.fn() },
      }),
    );
    expect(within(checked).getAllByText(HANDLE_NOT_ALLOWED)).toHaveLength(1);
    fireEvent.change(screen.getByTestId('settings.profile-handle'), {
      target: { value: 'not_this_one' },
    });
    const button = screen.getByTestId('settings.profile-save');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(onSave).not.toHaveBeenCalled();
    // A save the check refused for the handle reads the same sentence.
    const refused = draw(
      withData(fixtures.profileEdit, {
        save: { status: 'idle', fields: { handle: 'text_not_allowed' }, errorCode: null },
      }),
    );
    expect(within(refused).getAllByText(HANDLE_NOT_ALLOWED)).toHaveLength(1);
  });

  it('a held bio says so under the bio field', () => {
    const HELD = 'Bio in review';
    const held = draw(fixtures.profileEditBioHeld);
    const line = within(held).getByRole('img', {
      name: "Your bio is in review. Others can't see it yet.",
    });
    expect(line.textContent).toBe(HELD);
    const bio = screen.getByTestId('settings.profile-bio');
    expect(bio.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(
      line.compareDocumentPosition(screen.getByTestId('settings.profile-link')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    // The owner still sees and edits the bio.
    expect(valueOf('settings.profile-bio')).toBe(fixtures.profileEditBioHeld.data.me.bio);
    expect(draw(fixtures.profileEdit).textContent).not.toContain(HELD);
  });

  it('locked handle', () => {
    const root = draw(fixtures.profileEditHandleLocked);
    const { me } = fixtures.profileEditHandleLocked.data;
    const field = screen.getByTestId('settings.profile-handle');
    expect(valueOf('settings.profile-handle')).toBe(me.handle);
    expect(field.getAttribute('aria-disabled')).toBe('true');
    const day = localDateOf(me.handleChangeAvailableAt ?? '');
    expect(day).not.toBeNull();
    expect(root.textContent).toContain(
      `You can change your handle again on ${formatDate(day ?? '', 'en', 'long')}.`,
    );
    // The helper of a handle that can change is not drawn beside the date.
    expect(root.textContent).not.toContain('You can change it once every 30 days.');

    const open = draw(fixtures.profileEdit);
    expect(open.textContent).toContain('You can change it once every 30 days.');
    expect(screen.getByTestId('settings.profile-handle').getAttribute('aria-disabled')).toBeNull();
  });

  it('pending avatar', () => {
    expect(draw(fixtures.profileEditAvatarPending).textContent).toContain('Photo in review');
    expect(draw(fixtures.profileEdit).textContent).not.toContain('Photo in review');
  });

  it('the photo buttons', () => {
    const onChoosePhoto = vi.fn();
    const onRemovePhoto = vi.fn();
    // The fixture's profile has a photo, so there is one to take away.
    draw(withData(fixtures.profileEditAvatarPending, { onChoosePhoto, onRemovePhoto }));
    fireEvent.click(screen.getByTestId('settings.profile-change-photo'));
    expect(onChoosePhoto).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('settings.profile-remove-photo'));
    expect(onRemovePhoto).toHaveBeenCalledTimes(1);

    // A photo that did not go through says why.
    const failed = draw(
      withData(fixtures.profileEdit, {
        photo: { status: 'failed', previewUri: null, failure: 'photo_too_large' },
      }),
    );
    expect(within(failed).getByRole('alert').textContent).not.toBe('');

    // A photo on its way shows how much of it has gone, and its button waits.
    const sending = draw(
      withData(fixtures.profileEdit, {
        photo: {
          status: 'uploading',
          previewUri: FIXTURE_PHOTO_URI,
          sentBytes: 1,
          totalBytes: 4,
        },
      }),
    );
    expect(within(sending).getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByTestId('settings.profile-change-photo').getAttribute('aria-busy')).toBe(
      'true',
    );
  });

  it('saved toast', () => {
    open(fixtures.profileEditSaved);
    expect(screen.getByTestId('toast').textContent).toBe('Profile saved.');
    cleanup();

    // A save that goes through while the screen is open says so once.
    const view = renderWithProviders(
      <ToastHost>
        <SettingsProfileScreenView vm={fixtures.profileEditSaving} />
      </ToastHost>,
    );
    expect(screen.queryByTestId('toast')).toBeNull();
    act(() => {
      view.rerender(
        <ToastHost>
          <SettingsProfileScreenView vm={fixtures.profileEditSaved} />
        </ToastHost>,
      );
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(1);
    expect(screen.getByTestId('toast').textContent).toBe('Profile saved.');
  });

  it('asks nothing about AI screening, whatever is saved', () => {
    for (const vm of [
      fixtures.profileEdit,
      fixtures.profileEditSaving,
      fixtures.profileEditSaved,
    ]) {
      const root = draw(vm);
      expect(screen.queryByTestId('settings.ai-consent')).toBeNull();
      expect(document.body.querySelectorAll('[role="dialog"]')).toHaveLength(0);
      expect(root.textContent).not.toMatch(/\bAI\b|Anthropic|automated/i);
    }
  });

  it('generic states', () => {
    const loading = draw(fixtures.profileEditLoading);
    expect(loading.querySelectorAll('[role="progressbar"]')).toHaveLength(3);
    expect(screen.queryByTestId('settings.profile-save')).toBeNull();

    const onRetry = vi.fn();
    draw({ ...fixtures.profileEditError, onRetry });
    fireEvent.click(screen.getByTestId('settings.profile-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    expect(draw(fixtures.profileEditOffline).textContent).toContain('No connection.');

    // Shown from the cache: nothing can be saved, and the buttons say why.
    draw(fixtures.profileEditStale);
    const save = screen.getByTestId('settings.profile-save');
    expect(save.textContent).toBe('Needs a connection');
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByTestId('settings.profile-change-photo').getAttribute('aria-disabled')).toBe(
      'true',
    );
  });
});
