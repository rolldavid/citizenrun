import { MAP_LEGEND, MapMetaSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { buildMapMeta } from './map-meta.ts';
import { mapSources } from './style.ts';

const ORIGIN = 'https://example.test';

describe('buildMapMeta', () => {
  it('passes MapMetaSchema with the legend, the cluster zoom, the styles and the sources', () => {
    const meta = buildMapMeta(ORIGIN, 'abc123');
    expect(MapMetaSchema.parse(meta)).toEqual(meta);
    expect(meta.tileVersion).toBe('abc123');
    expect(meta.legend).toEqual(MAP_LEGEND);
    expect(meta.clusterBelowZoom).toBe(13);
    expect(meta.styles).toEqual({
      light: 'https://example.test/map/style-light.json',
      dark: 'https://example.test/map/style-dark.json',
    });
    expect(meta.sources).toEqual(mapSources(ORIGIN, 'abc123'));
  });

  it("with no current version the version is 'none'", () => {
    const meta = buildMapMeta(ORIGIN, 'none');
    expect(MapMetaSchema.parse(meta).tileVersion).toBe('none');
    expect(meta.sources.every((source) => source.tiles.includes('/tiles/none/'))).toBe(true);
  });

  it('the legend is a copy', () => {
    const meta = buildMapMeta(ORIGIN, 'abc123');
    expect(meta.legend.opportunity).not.toBe(MAP_LEGEND.opportunity);
  });
});
