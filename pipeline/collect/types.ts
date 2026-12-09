// The shapes of a collect recipe and its outcome (PIPE-collect, D-1005).
import type { ChallengeMarker } from '../lib/fetch/challenge.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import type { BrowserPath, CollectedVia, ManifestWriter } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';

export type CollectKind = 'render' | 'download' | 'postback' | 'json' | 'form' | 'mirror' | 'check';

export type CollectedFile = {
  readonly key: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly contentType: string;
  readonly url: string;
  readonly finalUrl: string;
  readonly fetchedAt: string;
  readonly via: CollectedVia;
  readonly capture: { readonly url: string; readonly capturedAt: string } | null;
};

export type CollectOutcome =
  | {
      readonly result: 'saved' | 'unchanged';
      readonly files: readonly CollectedFile[];
      readonly rows: number | null;
    }
  | { readonly result: 'challenge'; readonly host: string; readonly marker: ChallengeMarker | null }
  | { readonly result: 'disallowed'; readonly reason: string }
  | { readonly result: 'not_enabled' | 'error'; readonly reason: string };

export type CollectContext = {
  readonly run: RunContext;
  readonly fetcher: PipelineFetcher;
  readonly browser: () => Promise<BrowserPath>;
  readonly manifest: ManifestWriter;
  readonly state: string;
  readonly local: boolean;
};

export type CollectRecipe = {
  readonly id: string;
  readonly sourceId: string;
  readonly state: string;
  readonly kind: CollectKind;
  readonly hosts: readonly string[];
  /** Where a saved file goes: a candidate list's raw/filings key, a dataset edition, or collected/. */
  readonly sink: 'raw_filings' | 'dataset' | 'collected';
  run(ctx: CollectContext): Promise<CollectOutcome>;
};
