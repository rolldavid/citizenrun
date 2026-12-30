import { describe, expect, it } from 'vitest';
import { watchedDiscoveredFilingUrls } from '../filings/watched.ts';
import {
  classifyDistrictLineUrl,
  discoveredFilingWatchUrls,
  routeOtherLaneUrls,
} from './other-lane-registry.ts';

describe('other-lane official URLs free registry router', () => {
  it('routes all 138 verified official other-lane URLs into their respective free lanes', () => {
    const routed = routeOtherLaneUrls();
    const total =
      routed.filings.length +
      routed.ballotMeasures.length +
      routed.boundariesMapLayers.length +
      routed.boundariesPdfOnly.length +
      routed.finance.length +
      routed.results.length +
      routed.pay.length +
      routed.cycles.length +
      routed.skippedForbidden;
    expect(total).toBe(138);

    // Filings lane holds candidates_and_notices (44) + how_to_run (6) + sample_ballots (5) = 55
    expect(routed.filings.length).toBe(55);
    expect(routed.ballotMeasures.length).toBe(24);
    expect(routed.boundariesMapLayers.length + routed.boundariesPdfOnly.length).toBe(19);
    expect(routed.finance.length).toBe(15);
    expect(routed.results.length).toBe(16);
    expect(routed.cycles.length).toBe(7);
    expect(routed.pay.length).toBe(2);
  });

  it('strictly separates GIS map layers from static PDF ward maps', () => {
    expect(
      classifyDistrictLineUrl(
        'https://maps.example.gov/arcgis/rest/services/Wards/FeatureServer/0',
      ),
    ).toBe('gis_map_layer');
    expect(classifyDistrictLineUrl('https://sample.integritygis.com/H5/Index.html')).toBe(
      'gis_map_layer',
    );
    expect(
      classifyDistrictLineUrl('https://samplecity.example.gov/DocumentCenter/View/125/Ward-Map'),
    ).toBe('pdf_map_only');
    expect(classifyDistrictLineUrl('https://samplecity.example.gov/maps/ward-boundaries.pdf')).toBe(
      'pdf_map_only',
    );

    const routed = routeOtherLaneUrls();
    expect(routed.boundariesPdfOnly.every((item) => item.verdict === 'pdf_map_only')).toBe(true);
  });

  it('wires candidates_and_notices directly into pipeline/filings/watched.ts', () => {
    const filingUrls = discoveredFilingWatchUrls();
    const watched = watchedDiscoveredFilingUrls();
    expect(filingUrls).toHaveLength(44);
    expect(watched).toEqual(filingUrls);
  });

  it('preserves dead and refused verdicts so failed addresses are never re-searched', () => {
    const firstMeasure = routeOtherLaneUrls().ballotMeasures[0];
    expect(firstMeasure).toBeDefined();
    if (firstMeasure === undefined) return;
    const routed = routeOtherLaneUrls({
      verdictsByUrl: new Map([[firstMeasure.entry.url, 'refused']]),
    });
    expect(routed.ballotMeasures[0]?.verdict).toBe('refused');
  });
});
