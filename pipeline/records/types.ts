// The shared types of stage 13's ingest and the records method they call (PIPE-records). Types
// only: the ingest stages take a RecordsMethod as a parameter, so they build without its rules.
import type { z } from 'zod';
import type {
  DatedVersionSchema,
  RecordsRollCallRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';

export type RollCallRow = z.infer<typeof RecordsRollCallRowSchema>;
export type SelectionRow = z.infer<typeof SelectionRowSchema>;
export type VersionRow = z.infer<typeof RecordsVersionRowSchema>;
export type VersionMapRow = z.infer<typeof VersionMapRowSchema>;
export type DatedVersion = z.infer<typeof DatedVersionSchema>;

/** A roll call as the source gives it, before the method classifies, ties and decides it. */
export type IngestRollCall = Omit<
  RollCallRow,
  | 'kind'
  | 'yes_relation'
  | 'fast_track_statute'
  | 'rule_id'
  | 'contest'
  | 'version_key'
  | 'not_counted_reason'
>;

/** A roll call with its motion rule's outcome and its contest. */
export type ClassifiedRollCall = IngestRollCall &
  Pick<RollCallRow, 'kind' | 'yes_relation' | 'fast_track_statute' | 'rule_id' | 'contest'>;

export type BodyTier = 'congress' | 'state' | 'local';

export type TextToLabelInput =
  | {
      readonly tier: 'congress';
      readonly versionKey: string;
      readonly text: string;
      readonly crsSummary: string | null;
      readonly labelBlockChars: number;
    }
  | {
      readonly tier: 'state';
      readonly abstract: string | null;
      readonly rawText: string | null;
      readonly title: string;
    }
  | {
      readonly tier: 'local';
      readonly title: string;
      /** The matter's text at the action; null when the source has none. */
      readonly text: string | null;
      // Never set: a reader of the state fields over the whole union reads undefined here.
      readonly abstract?: never;
      readonly rawText?: never;
    };

export type TextUnit = {
  readonly text: string;
  readonly sha256: string;
  readonly division: string | null;
};

export type TextToLabel = {
  readonly basis: 'whole' | 'abstract' | 'capped' | 'title';
  /** One unit, or one per division of a larger bill; empty for 'title'. */
  readonly units: readonly TextUnit[];
  /** PIPE-version-match rule 6. */
  readonly codeHalf: { readonly mixed: boolean; readonly quote: string | null };
  /** True when rule 5 split a Congress bill at the CRS summary's division headings. */
  readonly unitsFromSummary: boolean;
};

/**
 * The method steps 2 to 5 and 7 of PIPE-records (PIPE-motion-rules, PIPE-records-select,
 * PIPE-version-match). The ingest stages take it as a parameter; the order of calls is theirs.
 */
export interface RecordsMethod {
  classify(input: {
    bodyKey: string;
    rollCalls: readonly IngestRollCall[];
  }): readonly ClassifiedRollCall[];
  select(input: {
    bodyKey: string;
    tier: BodyTier;
    rollCalls: readonly ClassifiedRollCall[];
  }): readonly SelectionRow[];
  tieVersions(input: {
    bodyKey: string;
    tier: BodyTier;
    rollCalls: readonly ClassifiedRollCall[];
    versions: readonly VersionRow[];
    today: string;
  }): readonly VersionMapRow[];
  decide(input: {
    bodyKey: string;
    rollCalls: readonly ClassifiedRollCall[];
    versionMap: readonly VersionMapRow[];
  }): readonly RollCallRow[];
  textToLabel(input: TextToLabelInput): TextToLabel;
  /** Characters of the label fixed block, for the 55,000-token estimate. */
  labelBlockChars(): number;
}
