import { BRAND, color, issue } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { Rect, Svg } from '@citizenrun/cards/primitives';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { canvasColorsFrom } from '../colors.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { altText } from '../model/run-against.ts';
import { t } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { buildPreviewElement } from './build-preview.tsx';
import type { PreviewInput } from './build-preview.tsx';

// CARD-preview-element: the office share, and the link preview of every other input.

beforeAll(() => {
  setStrictGlyphs(true);
});

const brand = { displayName: BRAND.displayName, slug: BRAND.slug };
const { data, link } = SHARE_FIXTURES.share;

/** The canvas colors of each theme, as a server builds them once from the token module. */
const COLORS: Readonly<Record<CardTheme, CanvasColors>> = {
  light: canvasColorsFrom('light', color.light, issue, color.light),
  dark: canvasColorsFrom('dark', color.dark, issue, color.light),
};

function shareInput(
  theme: CardTheme,
  overrides: Partial<{ link: typeof link; photoDataUri: string | null }> = {},
): Extract<PreviewInput, { type: 'office' }> {
  return {
    type: 'office',
    format: 'share',
    theme,
    data,
    photoDataUri: overrides.photoDataUri ?? null,
    link: overrides.link ?? link,
  };
}

function build(input: PreviewInput): ReturnType<typeof buildPreviewElement> {
  return buildPreviewElement(input, COLORS, t, FIXTURE_CTX, brand);
}

/** The element of a preview as primitives: its root. */
function rootOf(input: PreviewInput): Drawn {
  const [root] = draw(build(input).element);
  if (root === undefined) {
    throw new Error('The preview drew nothing.');
  }
  return root;
}

/** The fill of the ground: the first rectangle a canvas draws. */
function groundOf(input: PreviewInput): unknown {
  return elementsOf([rootOf(input)], Rect)[0]?.props;
}

function textOf(input: PreviewInput): (string | null)[] {
  return linesOf([rootOf(input)]).map((line) => line.text);
}

describe('buildPreviewElement', () => {
  it('an office share is 1080 by 1350', () => {
    const preview = build(shareInput('light'));
    expect(preview.width).toBe(1080);
    expect(preview.height).toBe(1350);
    expect(preview.alt).toBe(altText(data, t, FIXTURE_CTX));
    const root = rootOf(shareInput('light'));
    expect(root.type).toBe(Svg);
    expect(root.props).toMatchObject({ width: 1080, height: 1350, viewBox: '0 0 1080 1350' });
    expect(textOf(shareInput('light'))).toContain(t('cards:caution.shared'));
  });

  it('the theme picks the colors', () => {
    const ground = (theme: CardTheme): unknown => ({
      x: 0,
      y: 0,
      width: 1080,
      height: 1350,
      fill: COLORS[theme].surface,
    });
    expect(COLORS.dark.surface).not.toBe(COLORS.light.surface);
    expect(groundOf(shareInput('dark'))).toEqual(ground('dark'));
    expect(groundOf(shareInput('light'))).toEqual(ground('light'));
    // The alt text is the same whatever the theme.
    expect(build(shareInput('dark')).alt).toBe(build(shareInput('light')).alt);
  });

  it('the link is printed in the name’s casing when it is short enough', () => {
    const short = { host: `${BRAND.slug}.test`, path: '/o/x' };
    const printed = `${BRAND.displayName}.test/o/x`;
    expect(Array.from(printed).length).toBeLessThanOrEqual(22);
    expect(textOf(shareInput('light', { link: short }))).toContain(printed);
    // The fixture's own link is too long to print.
    for (const line of textOf(shareInput('light'))) {
      expect(line ?? '').not.toContain('/office/');
    }
  });

  it('the photo is the data URI given', () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    const withPhoto = rootOf(shareInput('light', { photoDataUri: photo }));
    expect(elementsOf([withPhoto], 'image').map((image) => image.props.href)).toEqual([photo]);
    expect(elementsOf([rootOf(shareInput('light'))], 'image')).toEqual([]);
  });

  it('every other input is a link preview, 1200 by 630, in the light colors', () => {
    const others: readonly PreviewInput[] = [
      { ...shareInput('light'), format: 'preview' },
      {
        type: 'person',
        format: 'preview',
        name: 'Fixture Person',
        status: 'filed',
        officeTitle: 'County Treasurer',
        officeCard: data,
        photoDataUri: null,
        link,
      },
      { type: 'user', format: 'preview', handle: 'fixture', name: null, link },
      {
        type: 'post',
        format: 'preview',
        handle: 'fixture',
        name: null,
        imageDataUri: null,
        caption: null,
        link,
      },
      { type: 'default', format: 'preview', link },
    ];
    for (const input of others) {
      const label = `${input.type}/${input.format}`;
      const preview = build(input);
      expect({ width: preview.width, height: preview.height }, label).toEqual({
        width: 1200,
        height: 630,
      });
      expect(preview.alt.trim(), label).not.toBe('');
      const root = rootOf(input);
      expect(root.type, label).toBe(Svg);
      expect(root.props, label).toMatchObject({
        width: 1200,
        height: 630,
        viewBox: '0 0 1200 630',
      });
      // The frame's ground is the light theme's, whatever theme the input names.
      expect(groundOf(input), label).toEqual({
        x: 0,
        y: 0,
        width: 1200,
        height: 630,
        fill: COLORS.light.bg,
      });
    }
    expect(groundOf({ ...shareInput('dark'), format: 'preview' })).toEqual(
      groundOf({ ...shareInput('light'), format: 'preview' }),
    );
    // An office's preview and a candidate's carry the office's caution line; a user's does not.
    expect(textOf({ ...shareInput('light'), format: 'preview' })).toContain(
      t('cards:caution.shared'),
    );
    expect(
      textOf({
        type: 'user',
        format: 'preview',
        handle: 'fixture',
        name: null,
        link: { host: 'x.test', path: '/u/fixture' },
      }),
    ).toEqual(['@fixture', '@fixture', 'x.test/u/fixture']);
  });
});
