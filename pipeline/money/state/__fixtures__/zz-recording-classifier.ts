// A classifier double for the state adapters' tests: it records every text it is given, answers
// the codes it is told for fixture employer and organisation texts, and hashes contributors as the
// run's classifier does. Every text it sees is a fixture value.
import type { CategoryResult, ContributorText } from '../../categories/classify.ts';
import { NO_CATEGORY, contributorHasher } from '../rows-individuals.ts';
import type { StateClassifier } from '../types.ts';

export type RecordingClassifier = StateClassifier & {
  /** Every text passed to `classify`, in order. */
  readonly texts: ContributorText[];
  /** How many contributor hashes were made. */
  readonly hashes: () => number;
};

/**
 * `codes` maps an employer text to a rule code and an organisation's name to a cached (model)
 * proposal; any other text gets no category.
 */
export function recordingClassifier(
  codes: Readonly<Record<string, string>> = {},
): RecordingClassifier {
  const texts: ContributorText[] = [];
  const hasher = contributorHasher();
  let hashes = 0;
  return {
    texts,
    hashes: () => hashes,
    classify(text): CategoryResult {
      texts.push(text);
      if (text.kind === 'individual') {
        const code = text.employer === null ? undefined : codes[text.employer];
        return code === undefined ? NO_CATEGORY : { code, method: 'rule' };
      }
      const code = codes[text.name];
      return code === undefined ? NO_CATEGORY : { code, method: 'model' };
    },
    hash(name, zip) {
      hashes += 1;
      return hasher(name, zip);
    },
  };
}
