// Saved samples of the money stages: a fixture file and its sidecar `<name>.meta.json`
// (TEST-pipeline-parsers rule 2). Test and capture code only; no command imports it. A made-up
// fixture (`zz-` name, `Fixture` names, state `ZZ`) has no sidecar and is not written here.
import { basename } from 'node:path';
import { writeSavedSample } from './saved-sample.ts';
import type { Sidecar } from './saved-sample.ts';

/** What a capture states about a fixture; `sha256` is computed from the bytes. */
export type FixtureSidecar = Omit<Sidecar, 'sha256'>;

/** A fixture the writer refuses. The message names the rule, never a value. */
export class FixtureWriteError extends Error {
  override readonly name = 'FixtureWriteError';
}

/**
 * Writes `bytes` to `path` and the sidecar beside it. The sidecar is parsed with the strict
 * `SidecarSchema` before anything is written, so an unknown key, or `originalSha256` without
 * `transformations`, writes nothing. A made-up fixture's `zz-` name is refused: it has no sidecar.
 */
export async function writeFixture(
  path: string,
  bytes: Uint8Array,
  sidecar: FixtureSidecar,
): Promise<void> {
  if (basename(path).startsWith('zz-')) {
    throw new FixtureWriteError('a made-up zz- fixture has no sidecar');
  }
  await writeSavedSample(path, bytes, sidecar);
}
