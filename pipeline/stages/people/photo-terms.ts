// The `data/photo_terms.yaml` gate for local officials' photos (D-333, PIPE-people-photos "Local
// official"): the default is "not allowed", and an entry takes no photo either, because a
// government site's reuse terms carry no licence id the photo record admits.
import type { PhotoTermsEntry } from '../../lib/data-files.ts';

export type { PhotoTermsEntry };

/** The register entry for a jurisdiction, or null when it has none (no photo, no request). */
export function photoTermsFor(
  jurisdictionKey: string,
  terms: readonly PhotoTermsEntry[],
): PhotoTermsEntry | null {
  return terms.find((entry) => entry.jurisdiction_key === jurisdictionKey) ?? null;
}
