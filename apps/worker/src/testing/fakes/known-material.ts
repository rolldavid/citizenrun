import type { KnownMaterialAnswer, KnownMaterialMatcher } from '../../lib/media/known-material.ts';

/** One call as the stub recorded it: the subject id (null when none was passed) and the byte count, never the bytes. */
export type KnownMaterialCall = { subjectId: string | null; byteLength: number };

/**
 * The known-material matcher in tests (TEST-fake-known-material): answers `answer`, the launch
 * implementation's 'no_match' by default, and records each call without its bytes.
 */
export function stubKnownMaterial(
  answer: KnownMaterialAnswer = 'no_match',
): KnownMaterialMatcher & { readonly calls: KnownMaterialCall[] } {
  const calls: KnownMaterialCall[] = [];
  const matcher: KnownMaterialMatcher = (bytes, subjectId) => {
    calls.push({ subjectId: subjectId ?? null, byteLength: bytes.byteLength });
    return Promise.resolve(answer);
  };
  return Object.assign(matcher, { calls });
}
