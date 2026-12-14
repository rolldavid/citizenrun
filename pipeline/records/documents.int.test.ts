// PIPE-records-documents with PIPE-records-bundle on the storage harness: the stage's output over
// the made-up readers, published in a records bundle with its publishers block and texts.
import { beforeEach, describe } from 'vitest';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { recordsDocumentsBundleCases } from './bundle-documents-cases.ts';

beforeEach(async () => {
  await resetStorage();
});

describe('records-documents and the records bundle on the store', () => {
  let n = 0;
  recordsDocumentsBundleCases(async () => {
    n += 1;
    return (await getTestBucket(n % 2 === 0 ? 'target' : 'data')).bucket;
  });
});
