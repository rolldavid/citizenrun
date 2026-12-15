// The root configuration with the duration-balanced shard sequencer and the evidence reporter
// (D-1038). The CI test jobs run `pnpm test` and `pnpm test:integration` with
// `--config scripts/ci-timing/vitest.shard.config.ts`, so the project selection stays the one
// those scripts name; without --shard it runs everything, as the unsplit fallback.
import { resolve } from 'node:path';
import { defineConfig, mergeConfig } from 'vitest/config';
import base from '../../vitest.config.ts';
import { ShardReporter } from './reporter.ts';
import { DurationSequencer } from './sequencer.ts';

export default mergeConfig(
  base,
  defineConfig({
    root: resolve(import.meta.dirname, '../..'),
    test: {
      sequence: { sequencer: DurationSequencer },
      reporters: [
        'default',
        ...(process.env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []),
        new ShardReporter(),
      ],
    },
  }),
);
