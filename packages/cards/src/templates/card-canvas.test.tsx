import { beforeAll, describe, expect, it } from 'vitest';
import { G, Rect, Svg, Text } from '@citizenrun/cards/primitives';
import { FIXTURE_CTX, RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { OfficeArt } from '../art/office-art.tsx';
import type { CanvasPage } from '../feed.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { altText } from '../model/run-against.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { BOLD, COLORS, modelOf, t } from '../regions/testing/support.ts';
import { draw, elementsOf, linesOf, marginProblems, walk } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { CardCanvas } from './card-canvas.tsx';

beforeAll(() => {
  setStrictGlyphs(true);
});

function pageOf(data: RunAgainstData): CanvasPage {
  return {
    key: 'run_against',
    officeId: data.office.id,
    template: 'run_against',
    model: modelOf(data),
    alt: altText(data, t, FIXTURE_CTX),
  };
}

function canvasOf(data: RunAgainstData, width = 540): Drawn {
  const [root] = draw(<CardCanvas page={pageOf(data)} colors={COLORS} width={width} />);
  if (root === undefined) {
    throw new Error('The canvas drew nothing.');
  }
  return root;
}

describe('CardCanvas', () => {
  it('one page', () => {
    const root = canvasOf(RUN_AGAINST_FIXTURES.known);
    expect(root.type).toBe(Svg);
    expect(root.props).toEqual({
      width: 540,
      height: 675,
      viewBox: '0 0 1080 1350',
      xmlns: 'http://www.w3.org/2000/svg',
      'aria-hidden': true,
      focusable: 'false',
    });
    expect(root.children[0]?.type).toBe(Rect);
    expect(root.children[0]?.props).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 1350,
      fill: 'c-surface',
    });
    // The drawing comes right after the paper, under every line of text.
    expect(root.children[1]?.type).toBe(G);
    expect(canvasOf(RUN_AGAINST_FIXTURES.known, 375).props).toMatchObject({
      width: 375,
      height: 468.8,
    });
  });

  it('draws the known card top to bottom', () => {
    const root = canvasOf(RUN_AGAINST_FIXTURES.known);
    expect(linesOf([root]).map((line) => line.text)).toEqual([
      'PROPERTY TAXES',
      'County',
      'Treasurer',
      'Fixture Wren County, ZZ',
      'Election Apr 6, 2027',
      'Carol Wynn',
      'holder since 2019',
      '$52,900',
      'a year · about 20 hours a week',
      'Votes to win',
      'about',
      '2,100',
      'Days to file',
      '12',
      'closes Fri, Nov 27',
      'Pay: wrencounty.example, Nov 9.',
      'Filing: wrencounty.example, Nov 9.',
    ]);
    const sources = linesOf([root]).slice(-2);
    expect(sources.map((line) => line.props)).toEqual([
      {
        x: 66,
        y: 1234,
        fontFamily: 'Plus Jakarta Sans',
        fontWeight: '400',
        fontSize: 40,
        fill: 'c-text-secondary',
      },
      {
        x: 66,
        y: 1282,
        fontFamily: 'Plus Jakarta Sans',
        fontWeight: '400',
        fontSize: 40,
        fill: 'c-text-secondary',
      },
    ]);
  });

  it('says unknown once in each slot, and never heavy', () => {
    const root = canvasOf(RUN_AGAINST_FIXTURES.allUnknown);
    const lines = linesOf([root]);
    expect(lines.map((line) => line.text)).toEqual([
      'RUN FOR COUNTY TREASURER',
      'County',
      'Treasurer',
      'Fixture Wren County, ZZ',
      'Election Apr 6, 2027',
      'not known yet',
      'pay',
      'Votes to win',
      'not known yet',
      'Days to file',
      'not known yet',
    ]);
    expect(lines.filter((line) => line.props.fontWeight === BOLD.fontWeight)).toEqual([]);
  });

  it('is a still of plain marks on every fixture', () => {
    for (const data of Object.values(RUN_AGAINST_FIXTURES)) {
      const all = walk([canvasOf(data)]);
      // While tracked text is switched off no line carries a letter spacing.
      expect(all.filter((node) => 'letterSpacing' in node.props)).toEqual([]);
      for (const node of all) {
        // One string per line of text: a line never holds another element.
        if (node.type === Text) {
          expect(node.text).not.toBeNull();
          expect(node.children).toEqual([]);
        }
        for (const [name, value] of Object.entries(node.props)) {
          expect(name.startsWith('on')).toBe(false);
          if (typeof value === 'number') {
            expect(Math.round(value * 10) / 10).toBe(value);
          }
        }
      }
    }
  });

  it('declares the wash and the body of the drawing, each under an id of its own', () => {
    for (const data of Object.values(RUN_AGAINST_FIXTURES)) {
      const root = canvasOf(data);
      const ids = elementsOf([root], 'linearGradient').map((gradient) => String(gradient.props.id));
      expect(ids).toHaveLength(2);
      expect(new Set(ids).size).toBe(2);
      const fills = walk([root]).map((node) => node.props.fill);
      for (const id of ids) {
        expect(fills).toContain(`url(#${id})`);
      }
    }
    // Two canvases drawn on one page share no id.
    const page = draw(
      <>
        <CardCanvas page={pageOf(RUN_AGAINST_FIXTURES.known)} colors={COLORS} width={540} />
        <CardCanvas page={pageOf(RUN_AGAINST_FIXTURES.known)} colors={COLORS} width={540} />
      </>,
    );
    const ids = elementsOf(page, 'linearGradient').map((gradient) => gradient.props.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
  });

  it('keeps every tile, drawing and glyph inside the margin, and draws no rule', () => {
    for (const data of Object.values(RUN_AGAINST_FIXTURES)) {
      const root = canvasOf(data);
      expect(marginProblems([root])).toEqual([]);
      // A filled rectangle is a tile: nothing thin enough to be a rule or a divider.
      const tiles = elementsOf([root], Rect).filter((rect) => rect.props.fill !== 'none');
      for (const tile of tiles) {
        expect(
          Math.min(Number(tile.props.width), Number(tile.props.height)),
        ).toBeGreaterThanOrEqual(56);
      }
    }
  });

  it('the margin check names a shape that leaves the margin box', () => {
    const outside = draw(
      <>
        <Rect x={40} y={936} width={462} height={240} fill="tile" />
        <OfficeArt
          id="sheriff"
          x={700}
          y={86}
          size={400}
          roles={{ ink: 'i', paper: 'p', tone: 't', spot: 's', body: ['a', 'b'] }}
          gradientId="a"
        />
        <G transform="translate(1060 73.5) scale(1.707)">{null}</G>
      </>,
    );
    expect(marginProblems(outside)).toEqual([
      'a box at 40, 936, 462 by 240',
      'a group at 700, 86, 400.032 square',
      'a group at 1060, 73.5, 40.968 square',
    ]);
  });

  it('draws the same tree twice', () => {
    expect(canvasOf(RUN_AGAINST_FIXTURES.known)).toEqual(canvasOf(RUN_AGAINST_FIXTURES.known));
  });
});
