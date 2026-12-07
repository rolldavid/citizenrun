import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import type * as ReactNative from 'react-native';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { MediaBoxContext } from './media-tap-layer';
import { PostStateBlock } from './post-state-block';
import type { PostStateBlockProps } from './post-state-block';
import { GROUND, PREVIEW, STATES } from './post-state-block.fixtures';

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

// A spinner would be React Native's own: the stand-in fails any state that draws one.
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactNative>();
  return {
    ...actual,
    ActivityIndicator: (): never => {
      throw new Error('a post state block never draws a spinner');
    },
  };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'processing',
  'held',
  'removed',
  'failed',
  'failedNoRetry',
  'longText',
] as const;

const ALL: Readonly<Record<StateName, PostStateBlockProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one block, in place of whatever was drawn before. */
function draw(props: PostStateBlockProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PostStateBlock {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('PostStateBlock', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const block = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // It fills the 4:5 box it is given.
          expect(block.style.width, name).toBe('100%');
          expect(block.getAttribute('style') ?? '', name).toMatch(/aspect-ratio: ?0\.8\b/);
          expect(within(block).getByText(props.text), name).toBeTruthy();
          // Every state but the skeleton stands on the well.
          if (props.state !== 'processing') {
            expect(block.style.backgroundColor, name).toBe(written(color[theme].well));
          }
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.processing).toMatchObject({ state: 'processing', text: 'Processing' });
    expect(STATES.held).toMatchObject({
      state: 'held',
      text: 'Being reviewed. Only you can see this for now.',
    });
    expect(STATES.removed).toMatchObject({
      state: 'removed',
      text: 'This post was removed for breaking the content policy.',
    });
    expect(STATES.failed).toMatchObject({
      state: 'failed',
      text: 'We could not process this post.',
    });
    expect(STATES.failed.onRetry).toBeTypeOf('function');
    expect('onRetry' in STATES.failedNoRetry).toBe(false);
    expect(STATES.longText.text).toHaveLength(200);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // A held post is a polite notice, and a failed one an alert, each named by its sentence.
    expect(within(draw(STATES.held)).getByRole('status').textContent).toContain(STATES.held.text);
    expect(within(draw(STATES.failed)).getByRole('alert').textContent).toContain(
      STATES.failed.text,
    );
    expect(within(draw(STATES.failed)).getByRole('button', { name: 'Try again' })).toBeTruthy();
    // The skeleton is one busy progress bar.
    expect(within(draw(STATES.processing)).getByRole('progressbar').getAttribute('aria-busy')).toBe(
      'true',
    );
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      expect(props.testID, state).toMatch(TEST_ID);
      expect(props.testID, state).toBe(`gallery.post-state-block-${kebab(state)}`);
      expect(draw(props).getAttribute('data-testid'), state).toBe(props.testID);
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const block = draw(ALL[state], { reducedMotion: true });
      // Nothing in a block is scaled, turned or moved.
      const moved = [...block.querySelectorAll<HTMLElement>('*')]
        .map((part) => part.style.transform)
        .filter((transform) => transform !== '' && transform !== 'scale(1)');
      expect(moved, state).toEqual([]);
      expect(within(block).getByText(ALL[state].text), state).toBeTruthy();
    }
  });

  it('each state says what it is', () => {
    // Processing: the post's own skeleton, and one caption line at its bottom left.
    const processing = draw(STATES.processing);
    expect(within(processing).getByRole('progressbar').getAttribute('aria-busy')).toBe('true');
    const line = within(processing).getByText('Processing');
    expect(parseFloat(line.style.fontSize)).toBe(typography.caption.style.fontSize);
    expect(line.style.color).toBe(written(color.light.text));
    const placed = line.parentElement;
    expect(placed?.style.position).toBe('absolute');
    expect(placed?.style.left).toBe(`${String(space.x4)}px`);
    expect(placed?.style.bottom).toBe(`${String(space.x4)}px`);
    expect(within(processing).queryByRole('status')).toBeNull();
    expect(within(processing).queryByRole('alert')).toBeNull();

    // Held: an information notice.
    const held = draw(STATES.held);
    expect(within(held).getByRole('status').textContent).toContain(
      'Being reviewed. Only you can see this for now.',
    );
    expect(within(held).queryByRole('alert')).toBeNull();
    expect(within(held).queryByRole('button')).toBeNull();

    // Removed: one sentence in the secondary color, and no notice.
    const removed = draw(STATES.removed);
    const sentence = within(removed).getByText(
      'This post was removed for breaking the content policy.',
    );
    expect(sentence.style.color).toBe(written(color.light.textSecondary));
    expect(parseFloat(sentence.style.fontSize)).toBe(typography.body.style.fontSize);
    expect(within(removed).queryByRole('status')).toBeNull();
    expect(within(removed).queryByRole('alert')).toBeNull();

    // Failed: an error notice.
    const failed = draw(STATES.failed);
    expect(within(failed).getByRole('alert').textContent).toContain(
      'We could not process this post.',
    );
    // The sentence and the notice stand at the middle of the box, inside the card's padding.
    for (const block of [held, removed, failed]) {
      const middle = block.firstElementChild;
      expect(middle instanceof HTMLElement && middle.style.justifyContent).toBe('center');
      expect(middle instanceof HTMLElement && middle.style.paddingLeft).toBe(
        `${String(space.cardPadding)}px`,
      );
    }
  });

  it('retry', () => {
    const onRetry = vi.fn();
    const failed = draw({ ...STATES.failed, onRetry });
    const retry = screen.getByTestId('gallery.post-state-block-failed-retry');
    expect(within(failed).getByRole('button', { name: 'Try again' })).toBe(retry);
    fireEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    // Without a way to try again there is no button.
    const plain = draw(STATES.failedNoRetry);
    expect(within(plain).queryByRole('button')).toBeNull();
    expect(screen.queryByTestId('gallery.post-state-block-failed-no-retry-retry')).toBeNull();
    expect(within(plain).getByRole('alert')).toBeTruthy();
  });

  it('no spinner', () => {
    // The stand-in for React Native's spinner throws, so drawing every state is the check.
    for (const state of STATE_NAMES) {
      const block = draw(ALL[state]);
      expect(block.querySelector('[role="progressbar"]') !== null, state).toBe(
        state === 'processing',
      );
    }
  });

  it('the box is no link and takes no double tap', () => {
    const onDoubleTap = vi.fn();
    for (const state of STATE_NAMES) {
      cleanup();
      renderWithProviders(
        <MediaBoxContext
          value={{ href: '/p/fixture-1', onDoubleTap, onOpen: null, testID: 'probe.card-media' }}
        >
          <PostStateBlock {...ALL[state]} />
        </MediaBoxContext>,
      );
      // It reads nothing of the box it stands in: no press layer, and no link.
      expect(screen.queryByTestId('probe.card-media'), state).toBeNull();
      expect(screen.queryByRole('link'), state).toBeNull();
      fireEvent.click(screen.getByTestId(ALL[state].testID));
      fireEvent.click(screen.getByTestId(ALL[state].testID));
    }
    expect(onDoubleTap).not.toHaveBeenCalled();
  });
});
