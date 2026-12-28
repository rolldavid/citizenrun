import type { BundleFileName } from './manifest.ts';

// D-1135: the parts of the data that arrive on their own. A full edition brings several, the other
// kinds one each, and each is followed by itself, so that a filings load never hides that no
// officeholder has reached the app.

export const EDITION_LANES = [
  'calendar',
  'people',
  'results',
  'filings',
  'records',
  'money',
] as const;
export type EditionLane = (typeof EDITION_LANES)[number];

/** The lane of each file of a full or a filings edition. */
const FILE_LANES: Readonly<Record<BundleFileName, EditionLane>> = {
  jurisdictions: 'calendar',
  districts: 'calendar',
  district_registrations: 'calendar',
  district_fallbacks: 'calendar',
  offices: 'calendar',
  office_powers: 'calendar',
  office_pay_years: 'calendar',
  elections: 'calendar',
  filing_tracks: 'calendar',
  finance_report_deadlines: 'calendar',
  elector_contests: 'calendar',
  forms: 'calendar',
  contact_points: 'calendar',
  power_phrases: 'calendar',
  search_synonyms: 'calendar',
  field_report_resolutions: 'calendar',
  zip_centroids: 'calendar',
  geometry: 'calendar',
  people: 'people',
  person_aliases: 'people',
  given_name_aliases: 'people',
  parties: 'people',
  officeholders: 'people',
  legislative_committees: 'people',
  committee_memberships: 'people',
  campaign_links: 'people',
  person_facts: 'people',
  office_past_terms: 'people',
  person_merges: 'people',
  results: 'results',
  filings: 'filings',
};

/** What the lanes are read from: a manifest of any kind. */
type LaneManifest = {
  readonly kind: string;
  readonly files: readonly {
    readonly name: string;
    readonly path: string;
    readonly sha256: string;
  }[];
  readonly datasets: Readonly<Record<string, { readonly downloaded_on: string }>>;
  readonly filing_sources?: readonly { readonly fetched_at: string | null }[];
};

export type LaneContent = {
  /** The files of the lane and their checksums as one text: equal texts are equal data. */
  readonly files: string;
  /**
   * The day, or for filings the instant, the oldest source was read. A manifest dates its data sets
   * as a whole, so the lanes of a full edition other than filings share one day. Null when unknown.
   */
  readonly oldestSource: string | null;
};

const oldest = (dates: readonly (string | null)[]): string | null =>
  dates.filter((date) => date !== null).sort()[0] ?? null;

function laneOf(kind: string, file: string): EditionLane | null {
  if (kind === 'money' || kind === 'records') {
    return kind;
  }
  return Object.hasOwn(FILE_LANES, file) ? FILE_LANES[file as BundleFileName] : null;
}

/** The lanes an edition brings, each with its files and its oldest source. */
export function lanesOf(manifest: LaneManifest): Map<EditionLane, LaneContent> {
  const files = new Map<EditionLane, string[]>();
  for (const file of manifest.files) {
    const lane = laneOf(manifest.kind, file.name);
    if (lane !== null) {
      // The parts of a kind bundle share a name and differ in their file names, whose folder is the
      // edition's own and says nothing.
      const part = file.path.slice(file.path.lastIndexOf('/') + 1);
      files.set(lane, [
        ...(files.get(lane) ?? []),
        `${file.name}/${part}:${file.sha256.toLowerCase()}`,
      ]);
    }
  }
  const datasets = oldest(Object.values(manifest.datasets).map((entry) => entry.downloaded_on));
  const filings = oldest((manifest.filing_sources ?? []).map((entry) => entry.fetched_at));
  return new Map(
    EDITION_LANES.flatMap((lane) => {
      const own = files.get(lane);
      return own === undefined
        ? []
        : [
            [
              lane,
              {
                files: own.sort().join(' '),
                oldestSource: lane === 'filings' ? filings : datasets,
              },
            ] as const,
          ];
    }),
  );
}
