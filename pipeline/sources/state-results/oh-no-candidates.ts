// Ohio certified no-candidate-filed ballot provenance (`oh-no-candidates`), village page
// discovery prioritization, and R.C. 3511.16 100-day / 46-day notice watch schedule.
//
// Strictly enforces the provenance invariant:
// - Certified county ballots with zero filed candidates record `"no candidate ran"` with the
//   certified election date and source URL, NEVER `"vacant"` or `"empty"` — an appointee or named
//   write-in may hold the seat unless an official village page or minutes confirms vacancy.
// - Villages with no-candidate seats (especially under 500 population) are prioritized first for
//   official website and minutes discovery.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { parseYaml } from '../../lib/yaml.ts';
import { repoRoot } from '../../lib/paths.ts';

export const OH_NO_CANDIDATES_FILE = 'data/results/oh-no-candidates-filed.yaml';

export const OH_NO_CANDIDATE_USER_LABEL =
  'No candidate ran on the certified ballot; seat may be filled by appointment, a named write-in, or remain vacant';

const BallotProofSchema = z.strictObject({
  election_date: IsoDateSchema,
  office_type_id: z.enum(['city-council', 'mayor']),
  seats_up: z.int().min(1),
  candidates_named: z.int().min(0),
  no_candidate_seats: z.int().min(1),
  source_url: SafeUrlSchema,
});

const PlaceEntrySchema = z.strictObject({
  unit_key: z.string().regex(/^census:\d{6}$/u),
  place: z.string().min(1).max(200),
  county: z.string().regex(/^[a-z]{3,20}$/u),
  population: z.int().min(0),
  council_seats: z.int().min(0),
  status: z.literal('no_candidates_filed'),
  vacant_assumed: z.literal(false),
  discovery_priority: z.enum(['high', 'normal']),
  ballots: z.array(BallotProofSchema).min(1),
});

export const OhNoCandidatesFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    state: z.literal('OH'),
    policy: z.string().min(20).max(1000),
    excluded_unusable_counties: z.array(z.string().regex(/^[a-z]{3,20}$/u)).min(1),
    places: z.array(PlaceEntrySchema).min(1),
  })
  .superRefine((doc, ctx) => {
    const excluded = new Set(doc.excluded_unusable_counties);
    const seen = new Set<string>();
    doc.places.forEach((place, idx) => {
      if (excluded.has(place.county)) {
        ctx.addIssue({
          code: 'custom',
          path: ['places', idx, 'county'],
          message: `county ${place.county} is in excluded_unusable_counties`,
        });
      }
      if (seen.has(place.unit_key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['places', idx, 'unit_key'],
          message: `duplicate unit_key ${place.unit_key}`,
        });
      }
      seen.add(place.unit_key);
    });
  });

export type OhNoCandidateBallotProof = z.infer<typeof BallotProofSchema>;
export type OhNoCandidatePlaceEntry = z.infer<typeof PlaceEntrySchema>;
export type OhNoCandidatesFile = z.infer<typeof OhNoCandidatesFileSchema>;

export type OhNoCandidateSeatProvenance = {
  readonly unitKey: string;
  readonly place: string;
  readonly county: string;
  readonly officeTypeId: 'city-council' | 'mayor';
  readonly status: 'no_candidates_filed';
  readonly assertsVacant: false;
  readonly message: string;
  readonly latestElectionDate: string;
  readonly totalNoCandidateSeats: number;
  readonly ballots: readonly OhNoCandidateBallotProof[];
};

export type OhVillageDiscoveryTarget = {
  readonly unitKey: string;
  readonly place: string;
  readonly county: string;
  readonly population: number;
  readonly priority: 'high' | 'normal';
  readonly totalNoCandidateSeats: number;
  readonly latestBallotDate: string;
  readonly sourceUrls: readonly string[];
};

let cachedFile: Promise<OhNoCandidatesFile> | null = null;

/** Loads and validates `data/results/oh-no-candidates-filed.yaml`. */
export function loadOhNoCandidatesFile(root: string = repoRoot()): Promise<OhNoCandidatesFile> {
  if (root === repoRoot() && cachedFile !== null) {
    return cachedFile;
  }
  const filePath = join(root, OH_NO_CANDIDATES_FILE);
  const promise = readFile(filePath, 'utf8').then((text) =>
    OhNoCandidatesFileSchema.parse(parseYaml(text, OH_NO_CANDIDATES_FILE)),
  );
  if (root === repoRoot()) {
    cachedFile = promise;
  }
  return promise;
}

/**
 * Returns certified `"no candidate ran"` provenance for an Ohio municipal office without ever
 * asserting that the seat is empty or vacant.
 */
export function ohNoCandidateProvenance(
  file: OhNoCandidatesFile,
  unitKey: string,
  officeTypeId: 'city-council' | 'mayor',
): OhNoCandidateSeatProvenance | null {
  const entry = file.places.find((p) => p.unit_key === unitKey);
  if (entry === undefined) return null;
  const matching = entry.ballots.filter((b) => b.office_type_id === officeTypeId);
  if (matching.length === 0) return null;
  const sorted = [...matching].sort((a, b) =>
    b.election_date < a.election_date ? -1 : b.election_date > a.election_date ? 1 : 0,
  );
  return {
    unitKey: entry.unit_key,
    place: entry.place,
    county: entry.county,
    officeTypeId,
    status: 'no_candidates_filed',
    assertsVacant: false,
    message: OH_NO_CANDIDATE_USER_LABEL,
    latestElectionDate: sorted[0]?.election_date ?? '',
    totalNoCandidateSeats: sorted.reduce((sum, b) => sum + b.no_candidate_seats, 0),
    ballots: sorted,
  };
}

/**
 * Orders Ohio municipalities with certified no-candidate-filed seats so small villages (especially
 * under 500 residents and those with multiple unfiled seats) are searched first for official
 * websites, council pages, and appointment minutes.
 */
export function ohVillageDiscoveryPriorityList(
  file: OhNoCandidatesFile,
): readonly OhVillageDiscoveryTarget[] {
  return file.places
    .map((entry): OhVillageDiscoveryTarget => {
      const totalNoCandidateSeats = entry.ballots.reduce((sum, b) => sum + b.no_candidate_seats, 0);
      const latestBallotDate =
        [...entry.ballots]
          .map((b) => b.election_date)
          .sort()
          .at(-1) ?? '2023-11-07';
      return {
        unitKey: entry.unit_key,
        place: entry.place,
        county: entry.county,
        population: entry.population,
        priority: entry.discovery_priority,
        totalNoCandidateSeats,
        latestBallotDate,
        sourceUrls: [...new Set(entry.ballots.map((b) => b.source_url))],
      };
    })
    .sort((a, b) => {
      if (a.priority !== b.priority) return a.priority === 'high' ? -1 : 1;
      const aSmall = a.population < 500 ? 0 : 1;
      const bSmall = b.population < 500 ? 0 : 1;
      if (aSmall !== bSmall) return aSmall - bSmall;
      if (a.totalNoCandidateSeats !== b.totalNoCandidateSeats) {
        return b.totalNoCandidateSeats - a.totalNoCandidateSeats;
      }
      if (a.population !== b.population) return a.population - b.population;
      return a.unitKey < b.unitKey ? -1 : a.unitKey > b.unitKey ? 1 : 0;
    });
}

// --- R.C. 3511.16 100-day and 46-day election notice watch schedule ------------------------------

export type OhRc3511NoticeWatch = {
  readonly electionDate: string;
  readonly noticeKind: '100_day' | '46_day';
  readonly watchDate: string;
  readonly statute: 'R.C. 3511.16';
  readonly statuteUrl: string;
  readonly description: string;
};

/**
 * Statutory R.C. 3511.16 Uniformed and Overseas Citizens Absentee Voting Act (UOCAVA) notice dates
 * for Ohio's November 2, 2027 municipal and township general election. Every Ohio county Board of
 * Elections must publish all offices on the ballot with certified candidates (and explicit
 * "No Valid Petition Filed" notices) 100 days and 46 days before the election.
 */
export const OH_RC_3511_16_WATCH_SCHEDULE: readonly OhRc3511NoticeWatch[] = Object.freeze([
  {
    electionDate: '2027-11-02',
    noticeKind: '100_day',
    watchDate: '2027-07-25',
    statute: 'R.C. 3511.16',
    statuteUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3511.16',
    description:
      'Ohio R.C. 3511.16 100-day notice for the November 2, 2027 general election listing all local races, filed candidates, and no-valid-petition notices.',
  },
  {
    electionDate: '2027-11-02',
    noticeKind: '46_day',
    watchDate: '2027-09-17',
    statute: 'R.C. 3511.16',
    statuteUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3511.16',
    description:
      'Ohio R.C. 3511.16 46-day final notice for the November 2, 2027 general election confirming certified candidates and unfiled seats before ballots finalize.',
  },
]);

/** Verified public Ohio county BOE R.C. 3511.16 notice URL patterns (official county hosts only). */
export const OH_RC_3511_16_KNOWN_COUNTY_NOTICES: readonly {
  readonly countyFips: string;
  readonly county: string;
  readonly sampleUrl: string;
  readonly notes: string;
}[] = Object.freeze([
  {
    countyFips: '39123',
    county: 'Ottawa County',
    sampleUrl: 'https://boe.ottawa.oh.gov/wp-content/uploads/2025/07/2025NovGen100day.pdf',
    notes:
      'Publishes 100-day and 45/46-day tables naming every local race and No Valid Petition Filed.',
  },
  {
    countyFips: '39063',
    county: 'Hancock County',
    sampleUrl:
      'https://hancockcountyohioelections.gov/wp-content/uploads/2025/07/100Day-Notice-G25.pdf',
    notes: 'Publishes 100-day notice PDF with every local race and filed candidates.',
  },
  {
    countyFips: '39115',
    county: 'Morgan County',
    sampleUrl: 'https://www.boe.ohio.gov/morgan/c/upload/FWAB_11November100Day.pdf',
    notes: 'Publishes recurring FWAB 100-day notice PDF at stable URL path.',
  },
]);
