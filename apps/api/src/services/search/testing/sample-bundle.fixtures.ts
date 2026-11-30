import type { Db } from '@citizenrun/db';
import {
  createMediaAssetWriter,
  diskReader,
  insertLoadingBundle,
  loadBundle,
} from '@citizenrun/db/bundle';
import { fixtureEnqueue, testMediaStore } from '@citizenrun/db/testing';
import { SAMPLE_MANIFEST_PATH } from './search-vocabulary.fixtures.ts';

// The committed sample loaded as seed step 020-sample-bundle loads it: the root manifest read
// relative to the sample folder, approved, with the media writer on the harness's media bucket.

const ROOT_MANIFEST = 'manifest.json';

/** Loads the committed sample bundle into the test database. */
export async function loadSampleBundle(db: Db, now: Date): Promise<void> {
  const reader = diskReader(SAMPLE_MANIFEST_PATH);
  const manifest = await reader.readManifest(ROOT_MANIFEST);
  const bundleId = await db.transaction((tx) =>
    insertLoadingBundle(tx, { version: manifest.version, kind: 'full' }),
  );
  if (bundleId === null) {
    throw new Error('The sample bundle row could not be inserted.');
  }
  const result = await loadBundle(db, reader, ROOT_MANIFEST, {
    bundleId,
    approved: true,
    now,
    enqueue: await fixtureEnqueue(),
    media: createMediaAssetWriter(testMediaStore()),
  });
  if (result.status !== 'loaded') {
    throw new Error(`The sample bundle ended ${result.status}.`);
  }
}
