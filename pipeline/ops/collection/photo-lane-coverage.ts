// DN-86 photo lane coverage metric.
//
// Measures `knownFreePicturesShown` out of `knownFreePictures` (`share = knownFreePicturesShown /
// knownFreePictures`, or `null` when `knownFreePictures === 0`), alongside total office/holder
// counts for full transparency.
//
// Rules enforced here:
// - Never counts an office without a known free picture as a gap (`gapCount = knownFreePictures -
//   knownFreePicturesShown`).
// - Explicitly excludes Florida (`FL`) and California (`CA`) official portrait pages while
//   copyright/legal review is pending, and filters out pages carrying explicit copyright notices.
// - Emits aggregate counts only (zero personal names, URLs, or PII).
import { z } from 'zod';

/** States whose official portrait pages are excluded pending copyright/legal review (DN-86). */
export const PHOTO_EXCLUDED_STATES = ['FL', 'CA'] as const;

/** Detects explicit copyright restrictions on official portrait pages (e.g., Maitland/Lake City FL). */
export const COPYRIGHT_NOTICE_RE = /\b(?:copyright|all\s+rights\s+reserved)\b|©/iu;

/** Returns true when a portrait page's rights text indicates an explicit copyright notice. */
export function isCopyrightRestrictedPage(rightsNotice: string | null | undefined): boolean {
  if (!rightsNotice) return false;
  return COPYRIGHT_NOTICE_RE.test(rightsNotice);
}

export type PhotoLaneEntry = {
  readonly officeKey: string;
  readonly state: string;
  readonly officeType?: string;
  /** True when a verified free/open-license portrait is known to exist for this office/holder. */
  readonly hasKnownFreePicture: boolean;
  /** True when that known free picture is currently shown in our published data. */
  readonly freePictureShown: boolean;
  /** True (default) when the candidate photo originates from a local official portrait page. */
  readonly isOfficialPortraitPage?: boolean;
  /** Optional rights notice observed on the portrait page (e.g., "Copyright"). */
  readonly sourceRightsNotice?: string | null;
};

const NonNegInt = z.int().nonnegative();

export const PhotoLaneBucketSchema = z
  .strictObject({
    totalOffices: NonNegInt,
    knownFreePictures: NonNegInt,
    knownFreePicturesShown: NonNegInt,
    gapCount: NonNegInt,
    withoutKnownFreePicture: NonNegInt,
    excludedByStateReview: NonNegInt,
    excludedByCopyrightNotice: NonNegInt,
    share: z.number().min(0).max(1).nullable(),
  })
  .superRefine((bucket, ctx) => {
    if (bucket.knownFreePicturesShown > bucket.knownFreePictures) {
      ctx.addIssue({
        code: 'custom',
        message: 'knownFreePicturesShown cannot exceed knownFreePictures',
      });
    }
    if (bucket.gapCount !== bucket.knownFreePictures - bucket.knownFreePicturesShown) {
      ctx.addIssue({
        code: 'custom',
        message: 'gapCount must equal knownFreePictures - knownFreePicturesShown',
      });
    }
  });

export type PhotoLaneBucket = z.infer<typeof PhotoLaneBucketSchema>;

export const PhotoLaneCoverageReportSchema = z.strictObject({
  excludedStates: z.array(z.string().regex(/^[A-Z]{2}$/u)),
  overall: PhotoLaneBucketSchema,
  byState: z.record(z.string().regex(/^[A-Z]{2}$/u), PhotoLaneBucketSchema),
  byOfficeType: z.record(z.string().min(1), PhotoLaneBucketSchema),
});

export type PhotoLaneCoverageReport = z.infer<typeof PhotoLaneCoverageReportSchema>;

export type ComputePhotoLaneOptions = {
  readonly excludedStates?: readonly string[];
};

type MutableBucket = {
  totalOffices: number;
  knownFreePictures: number;
  knownFreePicturesShown: number;
  withoutKnownFreePicture: number;
  excludedByStateReview: number;
  excludedByCopyrightNotice: number;
};

function createBucket(): MutableBucket {
  return {
    totalOffices: 0,
    knownFreePictures: 0,
    knownFreePicturesShown: 0,
    withoutKnownFreePicture: 0,
    excludedByStateReview: 0,
    excludedByCopyrightNotice: 0,
  };
}

function finalizeBucket(b: MutableBucket): PhotoLaneBucket {
  const gapCount = b.knownFreePictures - b.knownFreePicturesShown;
  const share = b.knownFreePictures === 0 ? null : b.knownFreePicturesShown / b.knownFreePictures;
  return {
    totalOffices: b.totalOffices,
    knownFreePictures: b.knownFreePictures,
    knownFreePicturesShown: b.knownFreePicturesShown,
    gapCount,
    withoutKnownFreePicture: b.withoutKnownFreePicture,
    excludedByStateReview: b.excludedByStateReview,
    excludedByCopyrightNotice: b.excludedByCopyrightNotice,
    share,
  };
}

/**
 * Computes the DN-86 photo lane coverage report:
 * - Denominator is strictly `knownFreePictures` (`share = knownFreePicturesShown / knownFreePictures`).
 * - Offices without a known free picture are reported in `withoutKnownFreePicture` and never counted
 *   in `gapCount`.
 * - Official portrait pages in `FL` and `CA` (pending legal/copyright review) and pages carrying an
 *   explicit copyright notice are excluded from `knownFreePictures` and tracked transparently.
 */
export function computePhotoLaneCoverage(
  entries: readonly PhotoLaneEntry[],
  opts: ComputePhotoLaneOptions = {},
): PhotoLaneCoverageReport {
  const excludedStates = [
    ...new Set((opts.excludedStates ?? PHOTO_EXCLUDED_STATES).map((s) => s.trim().toUpperCase())),
  ].sort();
  const excludedSet = new Set(excludedStates);

  const overall = createBucket();
  const stateBuckets = new Map<string, MutableBucket>();
  const typeBuckets = new Map<string, MutableBucket>();

  const recordInto = (
    bucket: MutableBucket,
    outcome: 'shown' | 'gap' | 'no_known_free' | 'excluded_state' | 'excluded_copyright',
  ): void => {
    bucket.totalOffices += 1;
    switch (outcome) {
      case 'shown':
        bucket.knownFreePictures += 1;
        bucket.knownFreePicturesShown += 1;
        break;
      case 'gap':
        bucket.knownFreePictures += 1;
        break;
      case 'no_known_free':
        bucket.withoutKnownFreePicture += 1;
        break;
      case 'excluded_state':
        bucket.excludedByStateReview += 1;
        break;
      case 'excluded_copyright':
        bucket.excludedByCopyrightNotice += 1;
        break;
    }
  };

  for (const entry of entries) {
    const state = entry.state.trim().toUpperCase();
    const isOfficialPortrait = entry.isOfficialPortraitPage !== false;
    const hasCopyrightNotice = isCopyrightRestrictedPage(entry.sourceRightsNotice);

    let outcome: 'shown' | 'gap' | 'no_known_free' | 'excluded_state' | 'excluded_copyright';
    if (isOfficialPortrait && excludedSet.has(state)) {
      outcome = 'excluded_state';
    } else if (hasCopyrightNotice) {
      outcome = 'excluded_copyright';
    } else if (!entry.hasKnownFreePicture) {
      outcome = 'no_known_free';
    } else if (entry.freePictureShown) {
      outcome = 'shown';
    } else {
      outcome = 'gap';
    }

    recordInto(overall, outcome);

    let sb = stateBuckets.get(state);
    if (sb === undefined) {
      sb = createBucket();
      stateBuckets.set(state, sb);
    }
    recordInto(sb, outcome);

    if (entry.officeType && entry.officeType.trim() !== '') {
      const t = entry.officeType.trim();
      let tb = typeBuckets.get(t);
      if (tb === undefined) {
        tb = createBucket();
        typeBuckets.set(t, tb);
      }
      recordInto(tb, outcome);
    }
  }

  const byState: Record<string, PhotoLaneBucket> = {};
  for (const state of [...stateBuckets.keys()].sort()) {
    const b = stateBuckets.get(state);
    if (b !== undefined) byState[state] = finalizeBucket(b);
  }

  const byOfficeType: Record<string, PhotoLaneBucket> = {};
  for (const t of [...typeBuckets.keys()].sort()) {
    const b = typeBuckets.get(t);
    if (b !== undefined) byOfficeType[t] = finalizeBucket(b);
  }

  return PhotoLaneCoverageReportSchema.parse({
    excludedStates,
    overall: finalizeBucket(overall),
    byState,
    byOfficeType,
  });
}
