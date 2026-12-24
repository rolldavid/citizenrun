import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/create.fixtures';
import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { markNavigationReady, resetNavigationState } from '@/lib/navigation';
import { NowOverrideContext } from '@/lib/now';
import { videoFake } from '@/test/platform/video';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';
import type { LazyCropper } from '@/ui/components/lazy-media-input';
import { gutter, size, space } from '@/ui/tokens';

import { boxWidthFor } from '../components/create-frame';

import { CreateScreenView } from './create-screen';
import { loadCreateLater } from '../components/create-later-loader';

/** What the screen hands the cropper. */
type CropperProps = Parameters<typeof LazyCropper>[0];

const cropper = vi.hoisted((): { props: CropperProps[] } => ({ props: [] }));

// The cropper and the composer arrive on demand and draw with gestures jsdom has none of. A
// stand-in takes the cropper's place and keeps what the screen hands it.
vi.mock('@/ui/components/lazy-media-input', () => ({
  LazyCropper: (props: CropperProps): ReactElement => {
    cropper.props.push(props);
    return createElement('div', {
      'data-testid': props.testID,
      'data-uri': props.image.uri,
      'data-ratio': props.ratio,
    });
  },
  LazyComposer: (): null => null,
}));

// The image library does not load in this environment: this stands in for the view a photo is
// drawn with.
vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement =>
    createElement('div', { 'data-photo': props['recyclingKey'] }),
}));

// The screen frame asks the router whether it is in front.
vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused, useTestNavigation } = await import('@/test/router');
  return {
    ...routerModule,
    Link: TestLink,
    useIsFocused: useTestIsFocused,
    useNavigation: useTestNavigation,
  };
});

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

const FIXTURES: Readonly<Record<string, CreateViewModel>> = fixtures;
const NAMES = Object.keys(FIXTURES);
/** Noon on Sunday, November 15 in New York: the time the fixtures are written for. */
const NOW = new Date('2026-11-15T17:00:00.000Z');
const COMPACT = [430, 932] as const;
const MEDIUM = [820, 1180] as const;
const EXPANDED = [1440, 900] as const;
/** The screen's own ids, and the app bar's back. */
const TEST_ID = /^(?:post|shell)\.[a-z0-9-]+$/u;
/** A catalog key that reached the screen untranslated. */
const KEY = /\b(?:post|common|errors|office|cards):[a-z]/u;

const BY_NAME: Readonly<Record<keyof typeof fixtures, CreateViewModel>> = fixtures;

function fixture(name: keyof typeof fixtures): CreateViewModel {
  return BY_NAME[name];
}

/** Renders the screen from one view-model, in place of whatever was drawn before, at its own width. */
function draw(vm: CreateViewModel, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  cropper.props = [];
  const viewport = vm.presentation === 'dialog' ? EXPANDED : COMPACT;
  setViewport(viewport[0], viewport[1]);
  renderWithProviders(
    <NowOverrideContext.Provider value={NOW}>
      <CreateScreenView vm={vm} />
    </NowOverrideContext.Provider>,
    options,
  );
  return screen.getByTestId(vm.presentation === 'dialog' ? 'post.create-dialog' : 'post.create');
}

/** What a screen reader calls an element: its label, or the words in it. */
function nameOf(element: Element): string {
  return (element.getAttribute('aria-label') ?? element.textContent).trim();
}

/** Every control drawn, in the screen and in what stands over it. */
function controls(): HTMLElement[] {
  return [
    ...screen.queryAllByRole('button'),
    ...screen.queryAllByRole('link'),
    ...screen.queryAllByRole('checkbox'),
    ...screen.queryAllByRole('radio'),
    ...screen.queryAllByRole('textbox'),
    ...screen.queryAllByRole('searchbox'),
  ];
}

/** The strip's controls: its thumbnails, its add cell and its remove button, in the order drawn. */
function stripButtons(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[data-testid^="post.media-strip-"]')];
}

/** The height the element keeps for a finger: its own least height, or that of the box it draws. */
function targetHeight(element: HTMLElement): number {
  const box =
    element.style.minHeight !== ''
      ? element
      : element.querySelector<HTMLElement>('[style*="min-height"]');
  return box === null ? 0 : Number.parseFloat(box.style.minHeight);
}

/** The screen from one view-model, as it is handed to the page. */
function screenOf(vm: CreateViewModel): ReactElement {
  return (
    <NowOverrideContext.Provider value={NOW}>
      <CreateScreenView vm={vm} />
    </NowOverrideContext.Provider>
  );
}

/**
 * Tells a view its size, as the page does once it is laid out. jsdom lays nothing out, so the
 * handler the page keeps on the element is called directly.
 */
function layOut(view: Element | null | undefined, width: number, height: number): void {
  const handler: unknown =
    view === null || view === undefined ? undefined : Reflect.get(view, '__reactLayoutHandler');
  if (typeof handler !== 'function') {
    throw new Error('the view listens for no layout');
  }
  act(() => {
    Reflect.apply(handler, view, [{ nativeEvent: { layout: { x: 0, y: 0, width, height } } }]);
  });
}

/** The 4:5 box the cropper stands in: the view the frame sizes. */
function cropBox(): HTMLElement {
  const box = screen.getByTestId('post.cropper').parentElement;
  if (box === null) {
    throw new Error('the cropper stands in no box');
  }
  return box;
}

/** What the cropper draws under its stage: the ratio control and the room above it. */
const RATIO_ROW = space.x4 + size.segmented;
/** The box is four wide by five high. */
const BOX = 4 / 5;

// What draws the loaded screen arrives on demand: loaded first, every case draws it at once.
beforeAll(async () => {
  await loadCreateLater();
}, 60_000);

beforeEach(() => {
  markNavigationReady();
  videoFake.reset();
});

afterEach(() => {
  resetRouterMock();
  resetNavigationState();
});

/** The roles of everything a person can press, tick, choose or type in. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on the page has a name a screen reader says. */
function expectNamedControls(said: string): void {
  for (const role of CONTROL_ROLES) {
    expect(
      screen.queryAllByRole(role, { name: /\S/u }),
      `${said}: a ${role} with no name`,
    ).toHaveLength(screen.queryAllByRole(role).length);
  }
}

describe('CreateScreenView', () => {
  it('the fixtures cover the three stages in both forms', () => {
    expect(NAMES).toHaveLength(35);
    const stages = new Set(Object.values(FIXTURES).map((vm) => `${vm.presentation} ${vm.stage}`));
    expect([...stages].sort()).toEqual([
      'dialog details',
      'dialog pick',
      'screen crop',
      'screen details',
      'screen pick',
    ]);
  });

  it.each(NAMES)('renders every fixture with named controls: %s', (name) => {
    const vm = FIXTURES[name];
    if (vm === undefined) throw new Error(`no fixture ${name}`);
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(vm, { theme });
      const where = `${name} ${theme}`;
      const words = document.body.textContent;
      // Every word comes from the catalog: no key and no unfilled slot reaches the screen.
      expect(words, where).not.toContain('{{');
      expect(words, where).not.toMatch(KEY);
      // The frame is the stage's: a screen with its title on a phone, a dialog named by it.
      if (vm.presentation === 'dialog') {
        expect(root.getAttribute('role'), where).toBe('dialog');
        expect(root.getAttribute('aria-label'), where).toBe('New post');
        expect(screen.queryByTestId('post.create'), where).toBeNull();
      } else {
        expect(screen.getByRole('heading', { level: 1, name: 'New post' }), where).toBeTruthy();
      }
      // Every control has a role, a name and an id a test can find it by.
      expectNamedControls(where);
      const drawn = controls();
      expect(drawn.length, where).toBeGreaterThan(0);
      for (const control of drawn) {
        expect(nameOf(control), where).not.toBe('');
        expect(control.getAttribute('data-testid') ?? '', `${where}: ${nameOf(control)}`).toMatch(
          TEST_ID,
        );
      }
      // The stage's own controls keep a target a finger can hit.
      for (const id of [
        'post.file-input',
        'post.capture',
        'post.drop-zone',
        'post.crop-confirm',
        'post.submit',
        'post.tag-row',
        'post.keep',
        'post.discard',
      ]) {
        const control = screen.queryByTestId(id);
        if (control !== null) {
          expect(targetHeight(control), `${where}: ${id}`).toBeGreaterThanOrEqual(size.target);
        }
      }
      // Each stage draws its own parts and none of another's.
      expect(screen.queryByTestId('post.cropper') !== null, where).toBe(vm.stage === 'crop');
      expect(screen.queryByTestId('post.media-strip-remove') !== null, where).toBe(
        vm.stage === 'crop',
      );
      expect(screen.queryByTestId('post.caption-field') !== null, where).toBe(
        vm.stage === 'details',
      );
      expect(screen.queryByTestId('post.details-preview') !== null, where).toBe(
        vm.stage === 'details',
      );
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('choosing is a button on a phone and a drop zone in the dialog', () => {
    const onChoose = vi.fn();
    draw({ ...fixture('createPick'), onChoose });
    const choose = screen.getByTestId('post.file-input');
    expect(nameOf(choose)).toBe('Choose photos or a video');
    expect(screen.queryByTestId('post.drop-zone')).toBeNull();
    // No footer on this stage: the two buttons are the stage.
    expect(screen.queryByTestId('post.crop-confirm')).toBeNull();
    expect(screen.queryByTestId('post.submit')).toBeNull();
    fireEvent.click(choose);
    expect(onChoose).toHaveBeenCalledTimes(1);

    draw({ ...fixture('createPickDialog'), onChoose });
    expect(screen.queryByTestId('post.file-input')).toBeNull();
    const zone = screen.getByTestId('post.drop-zone');
    expect(nameOf(zone)).toBe('Choose photos or a video');
    expect(screen.getByText('Drag photos or a video here')).toBeTruthy();
    expect(screen.getByText('Up to 10 photos, or one video up to 60 seconds.')).toBeTruthy();
    fireEvent.click(zone);
    expect(onChoose).toHaveBeenCalledTimes(2);
  });

  it('is a dialog with the drop zone at medium and expanded', () => {
    for (const viewport of [MEDIUM, EXPANDED]) {
      cleanup();
      setViewport(viewport[0], viewport[1]);
      renderWithProviders(screenOf(fixture('createPickDialog')));
      const dialog = screen.getByRole('dialog', { name: 'New post' });
      // The zone's one control is the way to choose: no button of the phone's form is drawn.
      expect(dialog.contains(screen.getByTestId('post.drop-zone')), String(viewport[0])).toBe(true);
      expect(screen.queryByTestId('post.file-input'), String(viewport[0])).toBeNull();
    }
  });

  it('the drop zone stands whole, clear of the edges of its pane', () => {
    draw(fixture('createPickDialog'), { theme: 'light' });
    const zone = screen.getByRole('group', { name: 'Drag photos or a video here' });
    // The dialog's own ground shows round the zone, so its edge and its corners are its own.
    expect(zone.parentElement?.style.padding).toBe(`${String(space.x4)}px`);
    // A preview fills the pane from edge to edge.
    draw(fixture('createDialogDetails'), { theme: 'light' });
    const pane = screen
      .getByTestId('post.details-preview')
      .closest<HTMLElement>('[style*="position: absolute"]');
    expect(pane?.style.padding ?? '').toBe('');
  });

  it('a file held over the page names the zone by what dropping does', () => {
    draw(fixture('createPickDialog'));
    expect(screen.getByRole('group', { name: 'Drag photos or a video here' })).toBeTruthy();
    draw(fixture('createPickDragging'));
    const zone = screen.getByRole('group', { name: 'Drop photos or a video to post' });
    expect(zone.contains(screen.getByTestId('post.drop-zone'))).toBe(true);
    // The words drawn stay as they were: the edge alone changes.
    expect(screen.getByText('Drag photos or a video here')).toBeTruthy();
  });

  it('the camera is offered only where the device has one', () => {
    const onCapture = vi.fn();
    draw({ ...fixture('createPick'), onCapture });
    const capture = screen.getByTestId('post.capture');
    expect(nameOf(capture)).toBe('Take a photo or video');
    expect(screen.queryByTestId('post.capture-menu')).toBeNull();
    fireEvent.click(capture);
    const menu = screen.getByTestId('post.capture-menu');
    expect(within(menu).getAllByRole('menuitem').map(nameOf)).toEqual(['Photo', 'Video']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Video' }));
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(onCapture).toHaveBeenCalledWith('video');

    draw({ ...fixture('createPick'), capabilities: { capture: false, drop: false } });
    expect(screen.getByTestId('post.file-input')).toBeTruthy();
    expect(screen.queryByTestId('post.capture')).toBeNull();
    for (const name of [
      'createPickDialog',
      'createPickDragging',
      'createWebVideoPaused',
    ] as const) {
      draw(fixture(name));
      expect(screen.queryByTestId('post.capture'), name).toBeNull();
    }
  });

  it('a pick under way keeps the button busy', () => {
    draw(fixture('createPicking'));
    expect(screen.getByTestId('post.file-input').getAttribute('aria-busy')).toBe('true');
    draw(fixture('createPick'));
    expect(screen.getByTestId('post.file-input').getAttribute('aria-busy')).not.toBe('true');
  });

  it('the paused banner is a status with the switch message', () => {
    const onChoose = vi.fn();
    draw({ ...fixture('createPaused'), onChoose });
    const banner = screen.getByTestId('post.paused-banner');
    expect(banner.getAttribute('role')).toBe('status');
    expect(banner.textContent).toBe('Posting is paused for maintenance.');
    // The one button says why it cannot be pressed, and the camera is not offered.
    const choose = screen.getByTestId('post.file-input');
    expect(nameOf(choose)).toBe('Posting is paused');
    expect(choose.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(choose);
    expect(onChoose).not.toHaveBeenCalled();
    expect(screen.queryByTestId('post.capture')).toBeNull();

    // A switch with no message of its own reads the sentence of its code.
    const paused = fixture('createPaused');
    draw({
      ...paused,
      flags: { ...paused.flags, postingOpen: { enabled: false, message: null } },
    });
    expect(screen.getByTestId('post.paused-banner').textContent).toBe(
      'Posting is paused for now. Try again later.',
    );
    draw(fixture('createPick'));
    expect(screen.queryByTestId('post.paused-banner')).toBeNull();
  });

  it('paused web video is said once and choosing stays open', () => {
    const onChoose = vi.fn();
    draw({ ...fixture('createWebVideoPaused'), onChoose });
    const banner = screen.getByTestId('post.paused-banner');
    expect(banner.textContent).not.toBe('');
    // The refusal reads the same sentence, so it is not drawn a second time.
    expect(screen.queryByTestId('post.failure')).toBeNull();
    expect(document.body.textContent.split(banner.textContent)).toHaveLength(2);
    const zone = screen.getByTestId('post.drop-zone');
    expect(nameOf(zone)).toBe('Choose photos or a video');
    fireEvent.click(zone);
    expect(onChoose).toHaveBeenCalledTimes(1);
  });

  it('the cropper holds the selected photo and the strip chooses it', () => {
    const onCropChange = vi.fn();
    const onRemoveMedia = vi.fn();
    const onAddMore = vi.fn();
    const many = fixture('createCropMany');
    draw({ ...many, onCropChange, onRemoveMedia, onAddMore });
    // The first photo on entry.
    expect(screen.getByTestId('post.cropper').getAttribute('data-uri')).toBe(
      many.media[0]?.previewUri,
    );
    expect(cropper.props.at(-1)).toMatchObject({ ratio: 'portrait', initialCrop: null });
    const strip = screen.getByRole('list');
    const cells = stripButtons().map(nameOf);
    expect(cells).toEqual([
      'Photo 1 of 4',
      'Photo 2 of 4',
      'Photo 3 of 4',
      'Photo 4 of 4',
      'Add photos',
      'Remove photo 1',
    ]);
    fireEvent.click(within(strip).getByRole('button', { name: 'Photo 3 of 4' }));
    expect(stripButtons().map(nameOf).at(-1)).toBe('Remove photo 3');
    expect(screen.getByTestId('post.cropper').getAttribute('data-uri')).toBe(
      many.media[2]?.previewUri,
    );
    // The crop is reported for the photo under the frame.
    const crop = { x: 0, y: 0, width: 100, height: 125 };
    act(() => {
      cropper.props.at(-1)?.onChange(crop);
    });
    expect(onCropChange).toHaveBeenCalledWith(many.media[2]?.id, crop);
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 3' }));
    expect(onRemoveMedia).toHaveBeenCalledWith(many.media[2]?.id);
    fireEvent.click(screen.getByRole('button', { name: 'Add photos' }));
    expect(onAddMore).toHaveBeenCalledTimes(1);
  });

  it('a removed photo hands the frame to the next, else the one before', () => {
    cleanup();
    const many = fixture('createCropMany');
    setViewport(COMPACT[0], COMPACT[1]);
    const view = renderWithProviders(<CreateScreenView vm={many} />);
    const shown = (): string | null => screen.getByTestId('post.cropper').getAttribute('data-uri');
    fireEvent.click(screen.getByRole('button', { name: 'Photo 3 of 4' }));
    expect(shown()).toBe(many.media[2]?.previewUri);
    // Without the third, the fourth takes its place.
    const without = many.media.filter((_item, index) => index !== 2);
    view.rerender(<CreateScreenView vm={{ ...many, media: without }} />);
    expect(shown()).toBe(many.media[3]?.previewUri);
    // Without that one too, there is no next: the one before.
    view.rerender(<CreateScreenView vm={{ ...many, media: without.slice(0, 2) }} />);
    expect(shown()).toBe(many.media[1]?.previewUri);
    expect(nameOf(screen.getByTestId('post.media-strip-remove'))).toBe('Remove photo 2');
  });

  it('next is busy while the photos are prepared', () => {
    const onNext = vi.fn();
    draw({ ...fixture('createCropPreparing'), onNext });
    const next = screen.getByTestId('post.crop-confirm');
    expect(nameOf(next)).toBe('Next');
    expect(next.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(next);
    expect(onNext).not.toHaveBeenCalled();

    draw({ ...fixture('createCropOne'), onNext });
    expect(screen.getByTestId('post.crop-confirm').getAttribute('aria-busy')).not.toBe('true');
    fireEvent.click(screen.getByTestId('post.crop-confirm'));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('the caption is typed on the screen and posted as typed', () => {
    const onPost = vi.fn();
    const onCaptionChange = vi.fn();
    const details = fixture('createDetails');
    draw({ ...details, onPost, onCaptionChange });
    const field = screen.getByTestId('post.caption-field');
    if (!(field instanceof HTMLTextAreaElement)) throw new Error('the caption is not a text area');
    expect(field.value).toBe(details.draftCaption);
    expect(screen.getByLabelText('Caption')).toBe(field);
    fireEvent.change(field, { target: { value: 'Signed at the clerk today.' } });
    expect(onCaptionChange).toHaveBeenLastCalledWith('Signed at the clerk today.');
    expect(field.value).toBe('Signed at the clerk today.');
    const post = screen.getByTestId('post.submit');
    expect(nameOf(post)).toBe('Post');
    fireEvent.click(post);
    expect(onPost).toHaveBeenCalledTimes(1);
    expect(onPost).toHaveBeenCalledWith('Signed at the clerk today.');
  });

  it('a draft that arrives late is taken up until something is typed', () => {
    cleanup();
    setViewport(COMPACT[0], COMPACT[1]);
    const details = { ...fixture('createDetails'), draftCaption: '' };
    const view = renderWithProviders(<CreateScreenView vm={details} />);
    const value = (): string => {
      const field = screen.getByTestId('post.caption-field');
      return field instanceof HTMLTextAreaElement ? field.value : '';
    };
    expect(value()).toBe('');
    view.rerender(<CreateScreenView vm={{ ...details, draftCaption: 'A saved draft.' }} />);
    expect(value()).toBe('A saved draft.');
    fireEvent.change(screen.getByTestId('post.caption-field'), { target: { value: 'Typed.' } });
    view.rerender(<CreateScreenView vm={{ ...details, draftCaption: 'Another draft.' }} />);
    expect(value()).toBe('Typed.');
  });

  it('the preview is a still: a photo, or a video that never plays', () => {
    draw(fixture('createDetails'));
    const photo = screen.getByTestId('post.details-preview');
    expect(photo.getAttribute('aria-hidden')).toBe('true');
    expect(photo.querySelectorAll('[data-photo]')).toHaveLength(1);

    draw(fixture('createDetailsVideo'));
    const still = screen.getByTestId('post.details-preview');
    expect(still.contains(screen.getByTestId('post.details-preview-video'))).toBe(true);
    expect(videoFake.calls).toEqual([
      { op: 'mount', itemId: 'composer-preview', muted: true, playing: false },
    ]);
  });

  it('post says why while an earlier post is still being sent', () => {
    const onPost = vi.fn();
    draw({ ...fixture('createUploadBusy'), onPost });
    const post = screen.getByTestId('post.submit');
    expect(nameOf(post)).toBe('Finish or discard the post being sent');
    expect(post.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(post);
    expect(onPost).not.toHaveBeenCalled();
  });

  it('the tag row counts the tags and opens the picker', () => {
    draw(fixture('createDetails'));
    const row = screen.getByTestId('post.tag-row');
    expect(nameOf(row)).toBe('Tag offices and people');
    expect(screen.queryByTestId('post.tag-office-search')).toBeNull();
    fireEvent.click(row);
    expect(screen.getByRole('heading', { name: 'Tag offices and people' })).toBeTruthy();
    expect(screen.getByLabelText('Search offices and people')).toBeTruthy();

    draw(fixture('createDetailsTags'));
    expect(screen.getByTestId('post.tag-row').textContent).toContain('3 tags');
  });

  it('the picker lists offices and accounts and searches as typed', () => {
    const onQueryChange = vi.fn();
    const onToggle = vi.fn();
    const picker = fixture('createTagPicker');
    draw({ ...picker, tagPicker: { ...picker.tagPicker, onQueryChange, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const rows = within(sheet).getAllByRole('checkbox');
    expect(rows).toHaveLength(4);
    expect(sheet.textContent).toContain('City Council, Ward 3');
    expect(sheet.textContent).toContain('Bell Fixture');
    expect(sheet.textContent).toContain('@test_bell');
    fireEvent.click(rows[2] as HTMLElement);
    expect(onToggle).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText('Search offices and people'), {
      target: { value: 'ward' },
    });
    expect(onQueryChange).toHaveBeenLastCalledWith('ward');

    draw(fixture('createTagPickerEmpty'));
    expect(screen.getByTestId('post.tag-sheet').textContent).toContain('No matches.');
    draw(fixture('createTagPickerLoading'));
    expect(within(screen.getByTestId('post.tag-sheet')).queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('lists people in the tag picker', () => {
    const onToggle = vi.fn();
    const picker = fixture('createTagPickerPeople');
    draw({ ...picker, tagPicker: { ...picker.tagPicker, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const rows = within(sheet).getAllByRole('checkbox');
    // The view-model's order: the office, the two people, the account.
    expect(rows.map((row) => row.getAttribute('data-testid'))).toEqual([
      'post.tag-office-office',
      'post.tag-office-person',
      'post.tag-office-person',
      'post.tag-office-user',
    ]);
    const [office, lee, ortiz, account] = rows;
    if (office === undefined || lee === undefined || ortiz === undefined || account === undefined) {
      throw new Error('the picker lists four rows');
    }
    // A person is named by the name alone: nothing is known here of an office or a party.
    expect(nameOf(lee)).toBe('Fixture Candidate Lee');
    expect(nameOf(ortiz)).toBe('Fixture Candidate Ortiz');
    expect(nameOf(account)).toContain('Bell Fixture');
    const text = sheet.textContent;
    const at = (words: string): number => text.indexOf(words);
    expect(at('Fixture Candidate Lee')).toBeGreaterThan(at(nameOf(office).split('.')[0] ?? ''));
    expect(at('Fixture Candidate Ortiz')).toBeGreaterThan(at('Fixture Candidate Lee'));
    expect(at('Bell Fixture')).toBeGreaterThan(at('Fixture Candidate Ortiz'));
    // No photo: the row leads with the person's initials, and nobody is chosen yet.
    expect(sheet.querySelector('img')).toBeNull();
    expect(rows.map((row) => row.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'false',
    ]);
    expect(sheet.querySelector('[data-testid^="post.tag-office-chosen-"]')).toBeNull();
    // A press hands the person's id to the view-model, which makes the tag.
    fireEvent.click(lee);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('01890000-0000-7000-8000-000000000921');
  });

  it('shows a chosen person as a chip', () => {
    const onToggle = vi.fn();
    const picker = fixture('createTagPickerPersonChosen');
    draw({ ...picker, tagPicker: { ...picker.tagPicker, onToggle } });
    const sheet = screen.getByTestId('post.tag-sheet');
    const id = '01890000-0000-7000-8000-000000000921';
    const chip = within(sheet).getByTestId(`post.tag-office-chosen-${id}`);
    expect(chip.textContent).toBe('Fixture Candidate Lee');
    // The chip's close control is a target of its own, named by the person it removes.
    const remove = within(sheet).getByTestId(`post.tag-office-chosen-${id}-remove`);
    expect(remove.getAttribute('role')).toBe('button');
    expect(nameOf(remove)).toBe('Remove Fixture Candidate Lee');
    // The person's row under it is checked, and the other rows are not.
    expect(
      within(sheet)
        .getAllByRole('checkbox')
        .map((row) => row.getAttribute('aria-checked')),
    ).toEqual(['false', 'true', 'false', 'false']);
    fireEvent.click(remove);
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(id);
    // One tag, counted on the row that opens the picker.
    expect(screen.getByTestId('post.tag-row').textContent).toContain('1 tag');
    expect(screen.queryByTestId('post.tag-limit')).toBeNull();
  });

  it('five tags is the most, and the line under the picker says so', () => {
    draw(fixture('createTagLimit'));
    const limit = screen.getByTestId('post.tag-limit');
    expect(limit.textContent).toBe('5 tags is the most.');
    expect(screen.getByTestId('post.tag-sheet').contains(limit)).toBe(true);
    // Fewer than five: no line.
    draw(fixture('createTagPicker'));
    expect(screen.queryByTestId('post.tag-limit')).toBeNull();
  });

  it('the discard question ends in the destructive action, which is not focused', () => {
    const onDiscard = vi.fn();
    const onKeepEditing = vi.fn();
    draw({ ...fixture('createDiscard'), onDiscard, onKeepEditing });
    const dialog = screen.getByTestId('post.discard-dialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(within(dialog).getByRole('heading', { name: 'Discard this post?' })).toBeTruthy();
    expect(dialog.textContent).toContain('Your photos and caption will not be saved.');
    const buttons = within(dialog).getAllByRole('button');
    expect(buttons.map((button) => button.getAttribute('data-testid'))).toEqual([
      'post.keep',
      'post.discard',
    ]);
    expect(buttons.map(nameOf)).toEqual(['Keep editing', 'Discard']);
    expect(document.activeElement).not.toBe(screen.getByTestId('post.discard'));
    fireEvent.click(screen.getByTestId('post.keep'));
    expect(onKeepEditing).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('post.discard'));
    expect(onDiscard).toHaveBeenCalledTimes(1);

    draw(fixture('createCropMany'));
    expect(screen.queryByTestId('post.discard-dialog')).toBeNull();
  });

  it('the question standing over the dialog does not close it', () => {
    const onBack = vi.fn();
    cleanup();
    setViewport(EXPANDED[0], EXPANDED[1]);
    const details = { ...fixture('createDialogDetails'), onBack };
    const view = renderWithProviders(<CreateScreenView vm={details} />);
    expect(screen.getByTestId('post.create-dialog')).toBeTruthy();
    // The question opens over the dialog: one dialog asks the other to close, and it stays.
    view.rerender(<CreateScreenView vm={{ ...details, confirmDiscard: true }} />);
    expect(screen.getByTestId('post.discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    // With the question answered, the scrim of the dialog asks again as before.
    view.rerender(<CreateScreenView vm={details} />);
    fireEvent.click(screen.getByTestId('post.create-dialog-scrim'));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('the dialog holds the media at the left and the controls at the right', () => {
    const onPost = vi.fn();
    const dialog = draw({ ...fixture('createDialogDetails'), onPost });
    const preview = screen.getByTestId('post.details-preview');
    const field = screen.getByTestId('post.caption-field');
    const post = screen.getByTestId('post.submit');
    for (const part of [preview, field, post]) {
      expect(dialog.contains(part)).toBe(true);
    }
    // The media comes first; the caption, the tag row and the button stand in the pane after it.
    expect(preview.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    const pane = field.closest<HTMLElement>(`[style*="width: ${String(size.messagesList)}px"]`);
    expect(pane?.contains(post)).toBe(true);
    expect(pane?.contains(preview)).toBe(false);
    fireEvent.click(post);
    expect(onPost).toHaveBeenCalledTimes(1);
  });

  it('the box gives way until it and what stands under it fit the room', () => {
    // Nothing to fit while the room is not known.
    expect(boxWidthFor(null, RATIO_ROW)).toBeNull();
    for (const room of [364, 540, 738]) {
      const width = boxWidthFor(room, RATIO_ROW) ?? 0;
      expect(width / BOX + RATIO_ROW, String(room)).toBeLessThanOrEqual(room);
      // And no narrower than it has to be: a point wider would not fit.
      expect((width + 1) / BOX + RATIO_ROW, String(room)).toBeGreaterThan(room);
    }
    // Never under the narrowest canvas: past that the stage scrolls.
    expect(boxWidthFor(120, RATIO_ROW)).toBe(size.canvasMinCell);
  });

  it('in a short window the dialog keeps the ratio control in its frame, clear of the edge', () => {
    // A medium window wider than it is tall: at the pane's width the box alone would be taller
    // than the dialog may be.
    const short = [1000, 700] as const;
    cleanup();
    setViewport(short[0], short[1]);
    renderWithProviders(screenOf({ ...fixture('createCropMany'), presentation: 'dialog' }));
    const box = cropBox();
    // The control under the photo ends as far from the dialog's edge as the button beside it.
    expect(box.parentElement?.style.paddingBottom).toBe(`${String(space.x4)}px`);
    const width = Number.parseFloat(box.style.maxWidth);
    layOut(box, width, width / BOX + RATIO_ROW);
    const fitted = Number.parseFloat(cropBox().style.maxWidth);
    // The dialog is at most nine tenths of the window's height.
    expect(fitted / BOX + RATIO_ROW + space.x4).toBeLessThanOrEqual(0.9 * short[1]);
    expect(fitted).toBeGreaterThanOrEqual(size.canvasMinCell);

    // In a window with the room for it, the box is the one a post's dialog has: four fifths of
    // the window's height, and never wider than a canvas of the feed.
    const dialog = draw({ ...fixture('createCropMany'), presentation: 'dialog' });
    expect(dialog.contains(cropBox())).toBe(true);
    const widest = Math.floor(BOX * 0.8 * EXPANDED[1]);
    expect(widest).toBeLessThan(size.feedColumnWide);
    expect(Number.parseFloat(cropBox().style.maxWidth)).toBe(widest);
  });

  it('on a phone the photo under the cropper keeps the full width of the screen', () => {
    // Where the views stand in the window: the media under the app bar, the footer above the tab
    // bar. Whatever room that leaves, the photo is not drawn narrower to fit it.
    const MEDIA_TOP = 109;
    const FOOT_TOP = 669;
    const place = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function placed(this: HTMLElement): DOMRect {
        const top =
          this.querySelector('[data-testid="post.cropper"]') !== null
            ? MEDIA_TOP
            : this.querySelector('[data-testid="post.crop-confirm"]') !== null
              ? FOOT_TOP
              : 0;
        return new DOMRect(0, top, 0, 0);
      });
    // Anything the page reads of the window on a timer runs on the test's clock.
    vi.useFakeTimers();
    try {
      for (const phone of [
        [360, 740],
        [402, 874],
        [430, 932],
      ] as const) {
        const where = `${String(phone[0])} by ${String(phone[1])}`;
        const side = phone[0] < gutter.narrowBelow ? gutter.narrow : gutter.regular;
        /** The box of the cropper runs from edge to edge, and nothing narrows it. */
        const fullBleed = (when: string): void => {
          const box = cropBox();
          const at = `${where}, ${when}`;
          // Out of the column's gutter at both sides, by the whole gutter.
          expect(box.style.marginLeft, at).toBe(`${String(-side)}px`);
          expect(box.style.marginRight, at).toBe(`${String(-side)}px`);
          // No width of its own, and no place in the middle of a wider row.
          expect(box.style.maxWidth, at).toBe('');
          expect(box.style.width, at).toBe('');
          expect(box.style.alignItems, at).toBe('');
          expect(box.parentElement?.style.alignItems, at).not.toBe('center');
        };
        cleanup();
        cropper.props = [];
        setViewport(phone[0], phone[1]);
        const view = renderWithProviders(screenOf(fixture('createCropMany')));
        fullBleed('at first');
        act(() => {
          vi.advanceTimersByTime(50);
        });
        fullBleed('once the page has read the window');

        // The strip and its button follow the cropper down the page, which scrolls: they are
        // reached there, and the footer holds the stage's one button alone.
        const page = screen.getByTestId('post.create-scroll');
        const crop = screen.getByTestId('post.cropper');
        expect(page.contains(crop), where).toBe(true);
        expect(stripButtons().map(nameOf).at(-1), where).toBe('Remove photo 1');
        for (const button of stripButtons()) {
          expect(page.contains(button), `${where}: ${nameOf(button)}`).toBe(true);
          expect(
            crop.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
            `${where}: ${nameOf(button)}`,
          ).not.toBe(0);
        }
        expect(page.contains(screen.getByTestId('post.crop-confirm')), where).toBe(false);

        // On to the details and back: the box is the same from its first frame, so the cropper
        // that starts from the photo's saved crop is never laid out at another width first.
        view.rerender(screenOf(fixture('createDetails')));
        expect(screen.queryByTestId('post.cropper'), where).toBeNull();
        view.rerender(screenOf(fixture('createCropMany')));
        fullBleed('back from the details');
        act(() => {
          vi.advanceTimersByTime(50);
        });
        fullBleed('back from the details, once the page has read the window');

        // A notice above the button takes room from the stage, and none from the photo.
        view.rerender(screenOf({ ...fixture('createFailedPrepareFailed'), stage: 'crop' }));
        act(() => {
          vi.advanceTimersByTime(50);
        });
        fullBleed('with a notice above the button');
      }
    } finally {
      vi.useRealTimers();
      place.mockRestore();
    }
  });

  it('a stage change in the dialog leaves the focus in the dialog, at the start of the stage', () => {
    cleanup();
    setViewport(EXPANDED[0], EXPANDED[1]);
    const view = renderWithProviders(screenOf(fixture('createPickDialog')));
    const dialog = screen.getByTestId('post.create-dialog');
    const row = dialog.firstElementChild;
    // On opening the row is no stop: the first control takes the focus.
    expect(row?.hasAttribute('tabindex')).toBe(false);
    const zone = screen.getByTestId('post.drop-zone');
    act(() => {
      zone.focus();
    });
    expect(document.activeElement).toBe(zone);

    // A photo is chosen: the drop zone, which had the focus, is gone.
    const crop: CreateViewModel = { ...fixture('createCropMany'), presentation: 'dialog' };
    view.rerender(screenOf(crop));
    expect(document.activeElement).toBe(row);
    expect(row?.contains(screen.getByTestId('post.cropper'))).toBe(true);
    // Once the focus moves on, the row is no stop again.
    const next = screen.getByTestId('post.crop-confirm');
    act(() => {
      next.focus();
    });
    expect(row?.hasAttribute('tabindex')).toBe(false);

    // Next: the button that had the focus is now the one that posts, and does not keep it.
    view.rerender(screenOf(fixture('createDialogDetails')));
    expect(document.activeElement).toBe(row);
    expect(document.activeElement).not.toBe(screen.getByTestId('post.submit'));

    // Back to the cropper: the caption field, which had the focus, is gone.
    act(() => {
      screen.getByTestId('post.caption-field').focus();
    });
    view.rerender(screenOf(crop));
    expect(document.activeElement).toBe(row);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('a failure is one sentence with the one way to put it right', () => {
    const onOpenSettings = vi.fn();
    const onCapture = vi.fn();
    draw({ ...fixture('createFailedPhotosBlocked'), onOpenSettings });
    const blocked = screen.getByTestId('post.failure');
    expect(blocked.textContent).toContain(
      'Photo access is off for this app. Allow it in Settings to choose photos.',
    );
    fireEvent.click(screen.getByTestId('post.failure-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(nameOf(screen.getByTestId('post.failure-settings'))).toBe('Open settings');

    draw({ ...fixture('createFailedCameraBlocked'), onOpenSettings });
    fireEvent.click(screen.getByTestId('post.failure-settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(2);

    // A camera that was not allowed is asked for again, for what was being taken.
    draw({ ...fixture('createFailedCameraDenied'), onCapture });
    expect(screen.getByTestId('post.failure').textContent).toContain(
      'Allow camera access to take photos and videos.',
    );
    fireEvent.click(screen.getByTestId('post.capture'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Video' }));
    expect(onCapture).toHaveBeenLastCalledWith('video');
    const allow = screen.getByTestId('post.failure-allow');
    expect(nameOf(allow)).toBe('Allow');
    fireEvent.click(allow);
    expect(onCapture).toHaveBeenCalledTimes(2);
    expect(onCapture).toHaveBeenLastCalledWith('video');

    // The others say what happened and offer nothing.
    for (const [name, sentence] of [
      ['createFailedPhotosOrVideo', 'Choose up to 10 photos or one video.'],
      ['createFailedVideoTooLong', 'Videos can be up to 60 seconds. Choose a shorter clip.'],
      ['createFailedPhotoTooLarge', 'This photo is too large to post.'],
      ['createFailedPrepareFailed', "We couldn't prepare this file. Try another one."],
      ['createFailedLinksNotAllowed', "New accounts can't include links yet."],
    ] as const) {
      draw(fixture(name));
      const notice = screen.getByTestId('post.failure');
      expect(notice.textContent, name).toContain(sentence);
      expect(within(notice).queryAllByRole('button'), name).toHaveLength(0);
    }
  });

  it('a notice above the footer stands clear of what scrolls under it', () => {
    draw(fixture('createFailedPhotoTooLarge'));
    const room = screen.getByTestId('post.failure').parentElement;
    expect(room?.style.paddingTop).toBe(`${String(space.x3)}px`);
    expect(room?.style.paddingBottom).toBe(`${String(space.x3)}px`);
  });

  it('keeping the first ten photos is told, not a failure', () => {
    draw(fixture('createFailedTooManyPhotos'));
    const notice = screen.getByTestId('post.failure');
    expect(notice.textContent).toContain('You can post up to 10 photos. We kept the first 10.');
    // Ten photos: no cell adds more, and the stage goes on.
    expect(screen.queryByRole('button', { name: 'Add photos' })).toBeNull();
    expect(screen.getByTestId('post.crop-confirm').getAttribute('aria-disabled')).not.toBe('true');
    // An error's notice is an alert; this one is not.
    expect(notice.getAttribute('role')).not.toBe('alert');
    draw(fixture('createFailedUnsupportedFormat'));
    expect(screen.getByTestId('post.failure').getAttribute('role')).toBe('alert');
  });

  it('back asks the view-model, which asks before work is lost', () => {
    const onBack = vi.fn();
    draw({ ...fixture('createCropMany'), onBack });
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
