import { civicFormKey, civicPhotoKey } from '@citizenrun/shared/storage';
import type { MediaObjectStore } from './assets.ts';
import { chunk } from './chunk.ts';

// Only metadata requests to the app's own media bucket can overlap. Keep actual file reads,
// checksums, decoding and writes serial, with the same memory limits and manifest order.
const HEADS_PER_BATCH = 6;
export async function* assetPresence<T extends { kind: 'photo' | 'form'; sha256: string }>(
  values: Iterable<T>,
  store: Pick<MediaObjectStore, 'exists'>,
) {
  for (const group of chunk([...values], HEADS_PER_BATCH)) {
    const reads = await Promise.allSettled(
      group.map(async (asset) => {
        const mediaKey =
          asset.kind === 'photo' ? civicPhotoKey(asset.sha256) : civicFormKey(asset.sha256);
        return { asset, mediaKey, present: await store.exists(mediaKey) };
      }),
    );
    // Drain all outstanding requests before a failure can hand off to a retry. A failed
    // request is never evidence of an absent file.
    for (const read of reads) {
      if (read.status === 'rejected') throw read.reason;
      yield read.value;
    }
  }
}
