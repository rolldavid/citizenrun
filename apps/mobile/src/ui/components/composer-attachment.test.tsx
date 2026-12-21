import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, rule, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { ComposerAttachment } from './composer-attachment';
import type { ComposerAttachmentProps } from './composer-attachment';
import { Text } from './text';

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

// The image library draws nothing in jsdom: this stands in for its view, and says what it was given.
vi.mock('expo-image', () => ({
  Image: (props: { source?: { uri?: string }; contentFit?: string }): ReactElement =>
    createElement('div', { 'data-photo': props.source?.uri, 'data-fit': props.contentFit }),
}));

const ID = 'probe.attachment';
/** A fixture address: nothing is fetched. */
const URI = 'data:image/png;base64,fixture';

const PHOTO = {
  kind: 'photo',
  uri: URI,
  status: 'ready',
  statusText: null,
  onRemove: (): void => undefined,
  testID: ID,
} as const satisfies ComposerAttachmentProps;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one attachment, in place of whatever was drawn before, and gives back its root. */
function draw(
  props: ComposerAttachmentProps,
  options: RenderWithProvidersOptions = {},
): HTMLElement {
  cleanup();
  renderWithProviders(<ComposerAttachment {...props} />, options);
  return screen.getByTestId(props.testID);
}

describe('ComposerAttachment', () => {
  it('photo preview and remove', async () => {
    const onRemove = vi.fn();
    const root = draw({ ...PHOTO, onRemove });
    // The picked photo, cut to fill a square of 56 with square corners and a soft keyline.
    const preview = screen.getByTestId(`${ID}-preview`);
    expect(preview.style.width).toBe(`${String(size.attachmentPreview)}px`);
    expect(preview.style.height).toBe(`${String(size.attachmentPreview)}px`);
    expect(preview.style.borderRadius).toBe(`${String(radius.none)}px`);
    expect(preview.style.borderWidth).toBe(`${String(rule.hairline)}px`);
    expect(preview.style.borderColor).toBe(written(color.light.ruleSoft));
    const photo = await screen.findByText(
      (_text, element) => element?.getAttribute('data-photo') === URI,
    );
    expect(photo.getAttribute('data-fit')).toBe('cover');
    expect(preview.contains(photo)).toBe(true);
    // The close button, named by the design system's own word, beside the photo and not on it.
    const close = screen.getByTestId(`${ID}-remove`);
    expect(close.getAttribute('role')).toBe('button');
    expect(close.getAttribute('aria-label')).toBe('Remove');
    expect(preview.contains(close)).toBe(false);
    expect(root.contains(close)).toBe(true);
    fireEvent.click(close);
    expect(onRemove).toHaveBeenCalledTimes(1);
    // The caller's own name for it.
    draw({ ...PHOTO, removeLabel: 'Remove the photo' });
    expect(screen.getByRole('button', { name: 'Remove the photo' })).toBe(
      screen.getByTestId(`${ID}-remove`),
    );
  });

  it('uploading keeps the photo whole', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(
        { ...PHOTO, status: 'uploading', statusText: 'Uploading the photo' },
        { theme },
      );
      const sentence = within(root).getByText('Uploading the photo');
      expect(sentence.style.fontFamily).toBe(typography.caption.style.fontFamily);
      expect(sentence.style.color, theme).toBe(written(color[theme].textSecondary));
      // The photo is at full strength, with nothing drawn over it and no icon beside its sentence.
      const preview = screen.getByTestId(`${ID}-preview`);
      for (const part of [root, preview, ...preview.querySelectorAll<HTMLElement>('*')]) {
        expect(['', '1'], theme).toContain(part.style.opacity);
      }
      expect(preview.textContent).toBe('');
      expect(preview.querySelectorAll('svg, [role="button"]')).toHaveLength(0);
      expect(sentence.parentElement?.parentElement?.querySelectorAll('svg')).toHaveLength(0);
    }
  });

  it('failed', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(
        { ...PHOTO, status: 'failed', statusText: 'The photo did not upload.' },
        { theme },
      );
      const sentence = within(root).getByText('The photo did not upload.');
      expect(sentence.style.color, theme).toBe(written(color[theme].danger));
      // The warning icon stands before the sentence, in the same color.
      const line = sentence.parentElement?.parentElement;
      const icons = line?.querySelectorAll<SVGElement>('svg') ?? [];
      expect(icons).toHaveLength(1);
      expect(icons[0]?.outerHTML, theme).toContain(color[theme].danger);
      expect(screen.getByTestId(`${ID}-preview`).style.opacity).toBe('');
    }
  });

  it('ready shows no sentence', () => {
    const root = draw(PHOTO);
    expect(root.textContent).toBe('');
    expect(screen.queryByTestId(`${ID}-status`)).toBeNull();
    // Only the close button draws an icon.
    expect(root.querySelectorAll('svg')).toHaveLength(1);
  });

  it('shared', () => {
    const onRemove = vi.fn();
    const root = draw({
      kind: 'shared',
      card: (
        <Text role="label" testID="probe.card">
          City Council, Ward 3
        </Text>
      ),
      onRemove,
      testID: ID,
    });
    // The caller's card, then the close button at its end.
    const card = screen.getByTestId('probe.card');
    const close = screen.getByTestId(`${ID}-remove`);
    expect(root.contains(card)).toBe(true);
    expect(root.style.flexDirection).toBe('row');
    expect(card.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(close.getAttribute('aria-label')).toBe('Remove');
    expect(screen.queryByTestId(`${ID}-preview`)).toBeNull();
    fireEvent.click(close);
    expect(onRemove).toHaveBeenCalledTimes(1);
  });
});
