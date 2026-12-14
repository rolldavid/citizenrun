// PIPE-records-bundle Tests on the storage harness: as PIPE-money-bundle, one failing fixture per
// record gate, and the cases of the s13-records stage output the writer reads.
import { beforeEach, describe } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { recordsBundleCases } from './bundle-cases.ts';

beforeEach(async () => {
  await resetStorage();
});

describe('records-bundle on the store', () => {
  recordsBundleCases(
    async (name) => (await getTestBucket(name === 'a' ? 'data' : 'target')).bucket,
  );
});
