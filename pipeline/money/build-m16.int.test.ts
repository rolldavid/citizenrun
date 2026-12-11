import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { defineBuildM16Suite } from './build-m16-cases.ts';

defineBuildM16Suite('money-build federal additions (integration)', {
  getBucket: async (name) => (await getTestBucket(name)).bucket,
  reset: resetStorage,
  runId: testRunId,
});
