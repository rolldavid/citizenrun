import { cleanup, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size } from '@/ui/tokens';

import { AttachmentPreview } from './attachment-preview';
import type { AttachmentPreviewProps } from './attachment-preview';
import { GROUND, PREVIEW, STATES } from './attachment-preview.fixtures';

// The image library draws nothing in jsdom. The stand-in keeps the props each picture is drawn with.
const images = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('expo-image', () => ({
  Image: (props: Record<string, unknown>): ReactElement => {
    images.props.push({ ...props });
    return createElement('div', { 'data-photo': props['recyclingKey'] });
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = Object.keys(STATES) as StateName[]; // the keys of an object literal
const ALL: Readonly<Record<StateName, AttachmentPreviewProps>> = STATES;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one preview, in place of whatever was drawn before, and waits for its picture. */
async function draw(
  props: AttachmentPreviewProps,
  options: RenderWithProvidersOptions = {},
): Promise<HTMLElement> {
  cleanup();
  images.props = [];
  renderWithProviders(<AttachmentPreview {...props} />, options);
  // The picture arrives once the image library has loaded.
  await waitFor(() => {
    expect(document.querySelectorAll('[data-photo]')).toHaveLength(1);
  });
  return screen.getByTestId(props.testID);
}

afterEach(() => {
  images.props = [];
});

describe('AttachmentPreview', () => {
  it('the fixtures hold the two states', () => {
    expect(STATE_NAMES).toEqual(['photo', 'video']);
    expect(STATES.photo.media.kind).toBe('photo');
    expect(STATES.video.media.kind).toBe('video');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it.each(STATE_NAMES)('every state renders: %s', async (state) => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3]) {
        const square = await draw(ALL[state], { theme, textScale });
        const name = `${theme} ${String(textScale)}`;
        // The square is the well under its media, and never grows with the text.
        expect(square.style.backgroundColor, name).toBe(written(color[theme].well));
        expect(square.style.width, name).toBe(`${String(size.attachmentPreview)}px`);
        expect(square.style.height, name).toBe(`${String(size.attachmentPreview)}px`);
        expect(square.querySelectorAll('[data-photo]'), name).toHaveLength(1);
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('a photo fills a 56-point square', async () => {
    const square = await draw(STATES.photo);
    expect(size.attachmentPreview).toBe(56);
    expect(square.style.width).toBe('56px');
    expect(square.style.height).toBe('56px');
    expect(square.style.borderRadius).toBe(`${String(radius.none)}px`);
    // The soft keyline, one point wide, and the photo cut to the square inside it.
    expect(square.style.borderWidth).toBe(`${String(rule.hairline)}px`);
    expect(square.style.borderColor).toBe(written(color.light.ruleSoft));
    expect(square.style.overflow).toBe('hidden');
    const drawn = images.props.at(-1);
    expect(drawn?.['source']).toEqual({ uri: STATES.photo.media.uri });
    expect(drawn?.['contentFit']).toBe('cover');
    expect(drawn?.['style']).toMatchObject({
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
  });

  it("a video shows the caller's surface", async () => {
    cleanup();
    renderWithProviders(
      <AttachmentPreview
        media={{ kind: 'video', surface: <div data-surface="first-frame" /> }}
        testID="gallery.attachment-preview-video"
      />,
    );
    const square = screen.getByTestId('gallery.attachment-preview-video');
    const surface = square.querySelector<HTMLElement>('[data-surface="first-frame"]');
    expect(surface).not.toBeNull();
    // The surface stands in a box that fills the square, and the preview draws no picture of its own.
    const box = surface?.parentElement;
    expect(box?.parentElement).toBe(square);
    expect(box?.style.position).toBe('absolute');
    expect(images.props).toHaveLength(0);
    // The fixture's stand-in surface is drawn the same way.
    const fixture = await draw(STATES.video);
    expect(fixture.querySelectorAll('[data-photo]')).toHaveLength(1);
    expect(images.props.at(-1)?.['contentFit']).toBe('cover');
  });

  it.each(STATE_NAMES)(
    'nothing is drawn over the media and nothing is pressable: %s',
    async (state) => {
      const square = await draw(ALL[state]);
      // One child: the media. No words, no badge, no control.
      expect(square.childElementCount).toBe(1);
      expect(square.textContent).toBe('');
      expect(screen.queryAllByRole('button')).toHaveLength(0);
      expect(screen.queryAllByRole('link')).toHaveLength(0);
      expect(
        square.querySelector('button, a, [role="button"], [role="link"], [tabindex]'),
      ).toBeNull();
      // No press reaches it, and nothing dims or rounds it.
      expect(window.getComputedStyle(square).pointerEvents).toBe('none');
      expect(square.style.opacity).toBe('');
      for (const part of square.querySelectorAll<HTMLElement>('*')) {
        expect(part.style.opacity).toBe('');
        expect(part.style.borderRadius).toBe('');
      }
    },
  );

  it.each(STATE_NAMES)('the preview is hidden from screen readers: %s', async (state) => {
    const square = await draw(ALL[state]);
    expect(square.getAttribute('aria-hidden')).toBe('true');
    expect(square.getAttribute('role')).toBeNull();
    expect(square.getAttribute('aria-label')).toBeNull();
    // A photo inside it has no name of its own either.
    expect(images.props.at(-1)?.['alt']).toBe('');
    expect(images.props.at(-1)?.['accessibilityLabel']).toBe('');
  });

  it.each(STATE_NAMES)('the testID is on the square: %s', async (state) => {
    const props = ALL[state];
    expect(props.testID).toMatch(TEST_ID);
    expect(props.testID).toBe(`gallery.attachment-preview-${state}`);
    const square = await draw(props);
    expect(square.getAttribute('data-testid')).toBe(props.testID);
    expect(document.querySelectorAll(`[data-testid="${props.testID}"]`)).toHaveLength(1);
    expect(square.style.width).toBe(`${String(size.attachmentPreview)}px`);
  });
});
