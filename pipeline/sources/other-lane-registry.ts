// Free multi-lane URL registry router (`data/discovered/other-lane-urls.json`).
//
// Routes all 138 verified official addresses across their respective free pipeline lanes:
// - `filings` (`candidates_and_notices`, `how_to_run`, `sample_ballots`) -> watched filing monitors
// - `ballot_measures` -> ballot-measure watch lane
// - `boundaries` (`district_lines`) -> GIS polygon layers ONLY (explicitly flagging PDF-only ward
//   maps as `pdf_map_only` so picture PDFs never enter polygon extraction)
// - `finance` (`campaign_money`) -> local campaign-finance disclosure registers
// - `results` (`results`) -> local election results lane
// - `pay` (`pay`) -> elected official compensation lane
// - `cycles` (`term_and_next_vote`) -> election cycle & term watch lane
//
// Also tracks durable reachability verdicts (`open`, `refused`, `dead`, `pdf_map_only`, `unchecked`)
// so dead or refusing addresses are recorded once and never searched again.
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import {
  loadHeldDiscoveriesSync,
  type HeldDiscoveriesIndex,
  type OtherLaneUrlEntry,
} from '../lib/held-discoveries.ts';
import {
  loadDiscoveredBallotMeasureSourcesSync,
  type DiscoveredBallotMeasureSource,
} from './measures/discovered-ballot-measures.ts';

export type OtherLaneDestination =
  'filings' | 'ballot_measures' | 'boundaries' | 'finance' | 'results' | 'pay' | 'cycles';

export type DistrictLineFormat = 'gis_map_layer' | 'pdf_map_only' | 'web_map_portal';

export type OtherLaneVerdict = 'open' | 'refused' | 'dead' | 'pdf_map_only' | 'unchecked';

export type RoutedOtherLaneEntry = {
  readonly destination: OtherLaneDestination;
  readonly entry: OtherLaneUrlEntry;
  readonly verdict: OtherLaneVerdict;
  readonly districtLineFormat?: DistrictLineFormat;
};

export type RoutedOtherLanesByDestination = {
  readonly filings: readonly RoutedOtherLaneEntry[];
  readonly ballotMeasures: readonly RoutedOtherLaneEntry[];
  readonly boundariesMapLayers: readonly RoutedOtherLaneEntry[];
  readonly boundariesPdfOnly: readonly RoutedOtherLaneEntry[];
  readonly finance: readonly RoutedOtherLaneEntry[];
  readonly results: readonly RoutedOtherLaneEntry[];
  readonly pay: readonly RoutedOtherLaneEntry[];
  readonly cycles: readonly RoutedOtherLaneEntry[];
  readonly skippedForbidden: number;
};

const GIS_MAP_LAYER_RE =
  /(?:FeatureServer|MapServer|arcgis\.com|integritygis\.com|\.geojson(?:\?|$)|\.topojson(?:\?|$)|\/gis\/|geoportal|opendata.*map|shape(?:file)?)/iu;

const PDF_URL_RE = /\.pdf(?:\?|$)|\/DocumentCenter\/View\/|\/ArchiveCenter\/ViewFile\//iu;

/** Classifies a district/ward boundary URL so static PDF pictures never enter GIS polygon extraction. */
export function classifyDistrictLineUrl(url: string): DistrictLineFormat {
  if (GIS_MAP_LAYER_RE.test(url)) return 'gis_map_layer';
  if (PDF_URL_RE.test(url)) return 'pdf_map_only';
  return 'web_map_portal';
}

/** Maps a raw `other-lane-urls.json` lane tag to its target free pipeline lane. */
export function destinationForOtherLane(lane: OtherLaneUrlEntry['lane']): OtherLaneDestination {
  switch (lane) {
    case 'candidates_and_notices':
    case 'how_to_run':
    case 'sample_ballots':
      return 'filings';
    case 'ballot_measures':
      return 'ballot_measures';
    case 'district_lines':
      return 'boundaries';
    case 'campaign_money':
      return 'finance';
    case 'results':
      return 'results';
    case 'pay':
      return 'pay';
    case 'term_and_next_vote':
      return 'cycles';
  }
}

/**
 * Routes all official entries from `data/discovered/other-lane-urls.json` (optionally filtered by
 * `state`) into their respective free lane queues while separating GIS boundary layers from static
 * PDF ward maps and filtering forbidden platforms.
 */
export function routeOtherLaneUrls(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
    readonly verdictsByUrl?: ReadonlyMap<string, OtherLaneVerdict>;
  } = {},
): RoutedOtherLanesByDestination {
  const index = opts.index ?? loadHeldDiscoveriesSync();
  const stateFilter = opts.state?.trim().toUpperCase();
  const verdicts = opts.verdictsByUrl;

  const filings: RoutedOtherLaneEntry[] = [];
  const ballotMeasures: RoutedOtherLaneEntry[] = [];
  const boundariesMapLayers: RoutedOtherLaneEntry[] = [];
  const boundariesPdfOnly: RoutedOtherLaneEntry[] = [];
  const finance: RoutedOtherLaneEntry[] = [];
  const results: RoutedOtherLaneEntry[] = [];
  const pay: RoutedOtherLaneEntry[] = [];
  const cycles: RoutedOtherLaneEntry[] = [];
  let skippedForbidden = 0;

  for (const entry of index.otherLanes.entries) {
    if (stateFilter !== undefined && entry.state !== stateFilter) continue;
    if (forbiddenPlatformOfUrl(entry.url) !== null) {
      skippedForbidden += 1;
      continue;
    }
    const destination = destinationForOtherLane(entry.lane);
    const recordedVerdict = verdicts?.get(entry.url);

    if (destination === 'boundaries') {
      const format = classifyDistrictLineUrl(entry.url);
      const verdict: OtherLaneVerdict =
        recordedVerdict ?? (format === 'pdf_map_only' ? 'pdf_map_only' : 'unchecked');
      const routed: RoutedOtherLaneEntry = {
        destination,
        entry,
        verdict,
        districtLineFormat: format,
      };
      if (format === 'pdf_map_only') boundariesPdfOnly.push(routed);
      else boundariesMapLayers.push(routed);
      continue;
    }

    const routed: RoutedOtherLaneEntry = {
      destination,
      entry,
      verdict: recordedVerdict ?? 'unchecked',
    };
    switch (destination) {
      case 'filings':
        filings.push(routed);
        break;
      case 'ballot_measures':
        ballotMeasures.push(routed);
        break;
      case 'finance':
        finance.push(routed);
        break;
      case 'results':
        results.push(routed);
        break;
      case 'pay':
        pay.push(routed);
        break;
      case 'cycles':
        cycles.push(routed);
        break;
    }
  }

  return {
    filings,
    ballotMeasures,
    boundariesMapLayers,
    boundariesPdfOnly,
    finance,
    results,
    pay,
    cycles,
    skippedForbidden,
  };
}

/**
 * Returns official candidate & filing notice watch targets (`candidates_and_notices`) for `state`
 * (or nationwide) to feed the universal free filing watch (`pipeline/filings/watched.ts`).
 */
export function discoveredFilingWatchUrls(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): readonly OtherLaneUrlEntry[] {
  const routed = routeOtherLaneUrls(opts);
  return routed.filings
    .filter((item) => item.entry.lane === 'candidates_and_notices')
    .map((item) => item.entry);
}

/**
 * Returns verified official county ballot-measure sources (`county_ballot_measures`) from
 * `data/discovered/exa-civic-lanes.json` for `state` (or nationwide when omitted).
 */
export function discoveredCountyBallotMeasureUrls(
  opts: { readonly state?: string; readonly excludedHosts?: ReadonlySet<string> } = {},
): readonly DiscoveredBallotMeasureSource[] {
  return loadDiscoveredBallotMeasureSourcesSync(opts);
}
