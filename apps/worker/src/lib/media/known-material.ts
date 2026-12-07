// The seam for a known-material hash-matching service (D-280). A real adapter, once a service is
// granted and adopted, replaces the launch implementation in this file only.

export type KnownMaterialAnswer = 'match' | 'no_match';

/** subjectId is the media or upload id, kept only by a test double's record. */
export type KnownMaterialMatcher = (
  bytes: Uint8Array,
  subjectId?: string,
) => Promise<KnownMaterialAnswer>;

/** D-280: the launch implementation. No hash-matching service is adopted (OI-hash-matching), so nothing matches. */
export const matchKnownMaterial: KnownMaterialMatcher = () => Promise.resolve('no_match');
