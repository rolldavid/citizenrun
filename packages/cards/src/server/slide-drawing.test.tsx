import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FONT_FILES } from '@citizenrun/shared';
import { SLIDE_FONT_FILES, SLIDE_FONT_IDS, SLIDE_FONTS } from '@citizenrun/shared/slide';
import type { SlideBox, SlideDesign } from '@citizenrun/shared/slide';
import { SlideDrawing } from '../slide/drawing.tsx';
import { measureSlideText } from '../slide/measure.ts';

const ASSETS = join(import.meta.dirname, '../../assets');
const SLIDE_FONT_DIR = join(ASSETS, 'slide-fonts');

const BOX: SlideBox = {
  text: 'Vote <now>\nTuesday',
  font: 'anton',
  tone: 'white',
  plate: 'fill',
  align: 'left',
  x: 0.5,
  y: 0.5,
  scale: 1.5,
  wrap: 948,
  rotation: 10,
};
const DESIGN: SlideDesign = { v: 1, ratio: 'portrait', background: 'dawn', boxes: [BOX] };

describe('the slide font files', () => {
  it('are the committed ones, each with its licence', () => {
    const lines = readFileSync(join(SLIDE_FONT_DIR, 'SHA256SUMS'), 'utf8').trim().split('\n');
    const listed = lines.map((line) => {
      const [sum = '', name = ''] = line.split('  ');
      const bytes = readFileSync(join(SLIDE_FONT_DIR, name));
      expect(createHash('sha256').update(bytes).digest('hex'), name).toBe(sum);
      return name;
    });
    const present = readdirSync(SLIDE_FONT_DIR).filter((name) =>
      /\.(ttf|woff2|otf|txt)$/.test(name),
    );
    expect(listed.toSorted()).toEqual(present.toSorted());
    const fonts = SLIDE_FONT_FILES.flatMap((name) => [`${name}.ttf`, `${name}.woff2`]);
    expect(listed.filter((name) => !name.endsWith('.txt')).toSorted()).toEqual(fonts.toSorted());
    expect(listed.filter((name) => name.endsWith('.txt'))).toHaveLength(SLIDE_FONT_FILES.length);
  });

  it('are drawn as wide as the layout measured them', () => {
    const text = 'Register to vote by 12 May';
    const fontFiles = [
      ...SLIDE_FONT_FILES.map((name) => join(SLIDE_FONT_DIR, `${name}.ttf`)),
      join(ASSETS, 'fonts', `${FONT_FILES.extrabold}.ttf`),
    ];
    for (const id of SLIDE_FONT_IDS) {
      const { family, weight } = SLIDE_FONTS[id];
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2000" height="200"><text x="20" y="120" font-family="${family}" font-weight="${String(weight)}" font-size="100" style="font-kerning:none">${text}</text></svg>`;
      const drawn = new Resvg(svg, { font: { fontFiles, loadSystemFonts: false } }).getBBox();
      const measured = measureSlideText(text, id, 100);
      // The box round the ink leaves out the space beside the first and last letters.
      expect(Math.abs((drawn?.width ?? 0) - measured), id).toBeLessThan(20);
    }
  });
});

describe('SlideDrawing', () => {
  it('draws the background, the plate and escaped words', () => {
    const markup = renderToStaticMarkup(
      <SlideDrawing design={DESIGN} photoHref={null} width={540} />,
    );
    expect(markup).toContain('viewBox="0 0 1080 1350"');
    expect(markup).toContain('height="675"');
    expect(markup).toContain('linearGradient');
    expect(markup).toContain('rotate(10) scale(1.5)');
    expect(markup).toContain('Vote &lt;now&gt;');
    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toContain('<image');
  });

  it('draws words over a photo without a background', () => {
    const markup = renderToStaticMarkup(
      <SlideDrawing
        design={{ ...DESIGN, background: null }}
        photoHref="data:image/jpeg;base64,AA=="
        width={540}
      />,
    );
    expect(markup).toContain('<image');
    expect(markup).not.toContain('linearGradient');
  });
});
