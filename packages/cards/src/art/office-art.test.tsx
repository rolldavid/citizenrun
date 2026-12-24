import { describe, expect, it } from 'vitest';
import { Circle, G, Path, Rect, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { OFFICE_ART, OFFICE_ART_IDS, OFFICE_ART_META, PIN_GLYPHS } from '../generated/index.ts';
import type { OfficeArtId } from '../generated/index.ts';
import { OFFICE_TYPE_ILLUSTRATION } from '../generated/office-type-illustrations.ts';
import { draw, elementsOf, walk } from '../regions/testing/tree.ts';
import type { Drawn } from '../regions/testing/tree.ts';
import { hasOfficeType, illustrationFor } from './illustration.ts';
import { OfficeArt, OfficeArtSvg } from './office-art.tsx';

const FLAT = { ink: 'I', paper: 'P', tone: 'T', spot: 'S' };
const ROLES = { ...FLAT, body: ['B1', 'B2'] as const };

/**
 * The six drawings of the set that are drawn, with the size of their spot and how many shapes the
 * generated drawing has: its source's count, less one where two neighbours of one role were joined.
 */
const DRAWN = {
  'county-treasurer': { spot: [7, 23], shapes: 7 },
  'school-board': { spot: [12, 6], shapes: 6 },
  'water-district-board': { spot: [24, 8], shapes: 4 },
  'city-council': { spot: [12, 21], shapes: 4 },
  sheriff: { spot: [14, 8], shapes: 7 },
  'utility-commission': { spot: [14, 24], shapes: 4 },
} as const;

/** The drawing a drawing copies, or null when it is its own. Typed wide: a final set holds no copy. */
function relativeOf(id: OfficeArtId): OfficeArtId | null {
  return OFFICE_ART_META[id].placeholderOf;
}

function only(nodes: readonly Drawn[]): Drawn {
  const [node] = nodes;
  if (node === undefined || nodes.length !== 1) {
    throw new Error(`Expected one element, found ${String(nodes.length)}.`);
  }
  return node;
}

/** The shapes of a drawn tree: what is filled, in drawing order. */
function shapesOf(nodes: readonly Drawn[]): Drawn[] {
  return walk(nodes).filter(
    (node) => node.type === Path || node.type === Circle || node.type === Rect,
  );
}

/** What a drawing's shapes are, without the paint of each: its geometry. */
function geometryOf(nodes: readonly Drawn[]): unknown[] {
  return shapesOf(nodes).map(({ type, props: { fill: _fill, ...geometry } }) => ({
    type,
    geometry,
  }));
}

describe('illustrationFor', () => {
  it('maps the shared drawings', () => {
    expect(illustrationFor('us-senate')).toBe('congress');
    expect(illustrationFor('us-house')).toBe('congress');
    expect(illustrationFor('state-senate')).toBe('legislature');
    expect(illustrationFor('state-house')).toBe('legislature');
    expect(illustrationFor('party-precinct-committee')).toBe('party-committee');
    expect(illustrationFor('party-committee')).toBe('party-committee');
    expect(illustrationFor('county-treasurer')).toBe('county-treasurer');
  });

  it('falls back to the city council for an unknown type', () => {
    expect(illustrationFor('not-a-type')).toBe('city-council');
    expect(illustrationFor('constructor')).toBe('city-council');
    expect(hasOfficeType('not-a-type')).toBe(false);
    expect(hasOfficeType('constructor')).toBe(false);
    expect(hasOfficeType('county-treasurer')).toBe(true);
  });

  it('the table has 48 types and 41 drawings', () => {
    expect(Object.keys(OFFICE_TYPE_ILLUSTRATION)).toHaveLength(48);
    expect(new Set(Object.values(OFFICE_TYPE_ILLUSTRATION)).size).toBe(41);
    expect(Object.values(OFFICE_TYPE_ILLUSTRATION)).toContain('city-council');
  });
});

describe('OfficeArtSvg', () => {
  it('draws the 96 grid at the given size, whole', () => {
    const art = only(draw(<OfficeArtSvg id="county-treasurer" size={96} roles={ROLES} />));
    expect(art.type).toBe(Svg);
    expect(art.props).toEqual({
      width: 96,
      height: 96,
      viewBox: '0 0 96 96',
      ...svgRootProps(),
    });
    expect(shapesOf([art])).toHaveLength(DRAWN['county-treasurer'].shapes);
  });

  it('an unknown id draws the city council', () => {
    const council = geometryOf(draw(<OfficeArtSvg id="city-council" size={96} roles={ROLES} />));
    for (const id of ['no-such-drawing', 'constructor', '']) {
      expect(geometryOf(draw(<OfficeArtSvg id={id} size={96} roles={ROLES} />)), id).toEqual(
        council,
      );
    }
    expect(
      geometryOf(
        draw(<OfficeArt id="no-such-drawing" x={0} y={0} size={96} roles={ROLES} gradientId="g" />),
      ),
    ).toEqual(council);
  });
});

describe('OfficeArt', () => {
  it('places and scales the whole drawing', () => {
    const art = only(
      draw(
        <OfficeArt id="county-treasurer" x={614} y={86} size={400} roles={ROLES} gradientId="g" />,
      ),
    );
    expect(art.type).toBe(G);
    expect(art.props).toEqual({ transform: 'translate(614 86) scale(4.167)' });
    expect(shapesOf([art])).toHaveLength(7);
  });

  it('writes the place to one decimal and the scale to three', () => {
    const art = only(
      draw(<OfficeArt id="sheriff" x={10.26} y={0.04} size={100} roles={ROLES} gradientId="g" />),
    );
    expect(art.props.transform).toBe('translate(10.3 0) scale(1.042)');
    const exact = only(
      draw(<OfficeArt id="sheriff" x={0} y={0} size={540} roles={ROLES} gradientId="g" />),
    );
    expect(exact.props.transform).toBe('translate(0 0) scale(5.625)');
  });
});

describe("a drawing's body", () => {
  it.each([...OFFICE_ART_IDS])(
    '%s is painted by a linear gradient of the two body colors',
    (id) => {
      const drawn = draw(<OfficeArt id={id} x={0} y={0} size={96} roles={ROLES} gradientId="g7" />);
      const gradient = only(elementsOf(drawn, 'linearGradient'));
      // In the drawing's own 96-unit space, so it scales with the drawing.
      expect(gradient.props).toEqual({
        id: 'g7',
        gradientUnits: 'userSpaceOnUse',
        x1: 0,
        y1: 0,
        x2: 96,
        y2: 96,
      });
      expect(elementsOf(gradient.children, 'stop').map((stop) => stop.props)).toEqual([
        { offset: 0, stopColor: 'B1' },
        { offset: 1, stopColor: 'B2' },
      ]);
      const fills = shapesOf(drawn).map((shape) => shape.props.fill);
      expect(fills).toContain('url(#g7)');
      // The flat ink is never drawn beside the gradient, and nothing else is a reference.
      expect(fills).not.toContain('I');
      expect(new Set(fills.filter((fill) => fill !== 'url(#g7)'))).toEqual(
        new Set(['P', 'T', 'S'].filter((role) => fills.includes(role))),
      );
    },
  );

  it("every drawing's second surface is the tone it is given", () => {
    for (const id of OFFICE_ART_IDS) {
      const fills = shapesOf(
        draw(<OfficeArt id={id} x={0} y={0} size={96} roles={ROLES} gradientId="g" />),
      ).map((shape) => shape.props.fill);
      expect(fills, id).toContain('T');
    }
  });

  it('without the two body colors the body is the flat ink, and no gradient is declared', () => {
    const drawn = draw(<OfficeArtSvg id="sheriff" size={96} roles={FLAT} />);
    expect(elementsOf(drawn, 'linearGradient')).toEqual([]);
    expect(shapesOf(drawn).map((shape) => shape.props.fill)).toContain('I');
  });

  it('two drawings on one page have different gradient ids', () => {
    const drawn = draw(
      <>
        <OfficeArtSvg id="sheriff" size={96} roles={ROLES} />
        <OfficeArtSvg id="sheriff" size={96} roles={ROLES} />
        <OfficeArtSvg id="city-council" size={48} roles={ROLES} />
      </>,
    );
    const ids = elementsOf(drawn, 'linearGradient').map((gradient) => gradient.props.id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(/^cv[A-Za-z0-9]+a$/);
    }
    // Each drawing names its own gradient.
    drawn.forEach((svg, index) => {
      expect(shapesOf([svg]).map((shape) => shape.props.fill)).toContain(
        `url(#${String(ids[index])})`,
      );
    });
  });
});

describe('the office art set', () => {
  it('every id has a drawing and a glyph', () => {
    expect(OFFICE_ART_IDS).toHaveLength(41);
    expect(Object.keys(OFFICE_ART)).toEqual([...OFFICE_ART_IDS]);
    expect(Object.keys(PIN_GLYPHS)).toEqual([...OFFICE_ART_IDS]);
    expect(Object.keys(OFFICE_ART_META)).toEqual([...OFFICE_ART_IDS]);
    for (const id of OFFICE_ART_IDS) {
      expect(typeof OFFICE_ART[id], id).toBe('function');
      expect(typeof PIN_GLYPHS[id], id).toBe('function');
    }
  });

  it('no metadata has a crop line: a drawing is always whole', () => {
    for (const id of OFFICE_ART_IDS) {
      expect(Object.keys(OFFICE_ART_META[id]).sort(), id).toEqual(['placeholderOf', 'spot']);
    }
  });

  it('the six carry the size of their spot and the count of their shapes', () => {
    const drawn = OFFICE_ART_IDS.filter((id) => relativeOf(id) === null);
    expect(drawn).toEqual(expect.arrayContaining(Object.keys(DRAWN)));
    for (const [id, { spot, shapes }] of Object.entries(DRAWN)) {
      expect(OFFICE_ART_META[id as keyof typeof DRAWN], id).toEqual({ spot, placeholderOf: null });
      expect(shapesOf(draw(<OfficeArtSvg id={id} size={96} roles={ROLES} />)), id).toHaveLength(
        shapes,
      );
    }
  });

  it("every placeholder is its relative's drawing, with its relative's spot", () => {
    for (const id of OFFICE_ART_IDS) {
      const { spot } = OFFICE_ART_META[id];
      const placeholderOf = relativeOf(id);
      if (placeholderOf !== null) {
        expect(Object.keys(DRAWN), id).toContain(placeholderOf);
        expect(spot, id).toEqual(OFFICE_ART_META[placeholderOf].spot);
        expect(geometryOf(draw(<OfficeArtSvg id={id} size={96} roles={ROLES} />)), id).toEqual(
          geometryOf(draw(<OfficeArtSvg id={placeholderOf} size={96} roles={ROLES} />)),
        );
      }
    }
    // The patrol car stands in for nothing.
    const relatives = OFFICE_ART_IDS.map(relativeOf);
    expect(relatives).not.toContain('sheriff');
  });
});
