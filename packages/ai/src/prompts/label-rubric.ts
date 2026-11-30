// The rubric block of the label calls (PIPE-rubric step 3; PIPE-ai-label). Deterministic: the same
// rubric gives the same bytes, so pass A and pass B can share the cache. Model input, not
// user-facing text.
import { LABEL_RULES_V1 } from './label-v1.ts';

export type RubricForPrompt = {
  readonly issues: readonly {
    readonly id: string;
    readonly topicName: string;
    readonly families: readonly {
      readonly id: string;
      readonly topicName: string;
      readonly effectPhrase: string;
      readonly reversePhrase: string;
      readonly outcomeName: string;
      readonly exclusions: readonly string[];
      readonly country: string | null;
      readonly counted: readonly string[];
      readonly notCounted: readonly string[];
    }[];
  }[];
};

const CONGRESS_TYPES: Readonly<Record<string, string>> = {
  hr: 'H.R.',
  s: 'S.',
  hres: 'H.Res.',
  sres: 'S.Res.',
  hjres: 'H.J.Res.',
  sjres: 'S.J.Res.',
  hconres: 'H.Con.Res.',
  sconres: 'S.Con.Res.',
};

const CONGRESS_KEY = /^congress:([1-9]\d{0,2}):([a-z]+):([1-9]\d*)$/;
const OPEN_STATES_KEY = /^openstates:(ocd-bill\/[0-9a-f-]+)$/;

function ordinal(n: number): string {
  const lastTwo = n % 100;
  if (lastTwo >= 11 && lastTwo <= 13) {
    return `${String(n)}th`;
  }
  switch (n % 10) {
    case 1:
      return `${String(n)}st`;
    case 2:
      return `${String(n)}nd`;
    case 3:
      return `${String(n)}rd`;
    default:
      return `${String(n)}th`;
  }
}

/** A measure key as the prompt shows it: `H.R. 6126 (118th Congress)`, `Open States bill <id>`. */
export function measureKeyDisplay(key: string): string {
  const congress = CONGRESS_KEY.exec(key);
  if (congress !== null) {
    const type = CONGRESS_TYPES[congress[2] ?? ''];
    if (type !== undefined) {
      return `${type} ${congress[3] ?? ''} (${ordinal(Number(congress[1]))} Congress)`;
    }
  }
  const openStates = OPEN_STATES_KEY.exec(key);
  if (openStates !== null) {
    return `Open States bill ${openStates[1] ?? ''}`;
  }
  throw new RangeError('not a measure key');
}

function listOrNone(values: readonly string[]): string {
  return values.length === 0 ? 'none' : values.join('; ');
}

function byCodeUnits(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** The rubric: issues in the given order, families in id order, an empty line between families. */
export function labelRubricBlock(r: RubricForPrompt): string {
  const issues = r.issues.map((issue) => {
    const families = [...issue.families]
      .sort(byCodeUnits)
      .map((family) =>
        [
          `Family ${family.id}: ${family.topicName}`,
          `Advances: a yes vote would ${family.effectPhrase}`,
          `Reverses: a yes vote would ${family.reversePhrase}`,
          `Outcome: ${family.outcomeName}`,
          `Country: ${family.country ?? 'none'}`,
          `Exclusions: ${listOrNone(family.exclusions)}`,
          `Measures of this family: ${listOrNone(family.counted.map(measureKeyDisplay))}`,
          `Not measures of this family: ${listOrNone(family.notCounted.map(measureKeyDisplay))}`,
        ].join('\n'),
      );
    return [`Issue ${issue.id}: ${issue.topicName}`, families.join('\n\n')]
      .filter((part) => part !== '')
      .join('\n');
  });
  return ['Rubric', issues.join('\n\n')].filter((part) => part !== '').join('\n');
}

/** The fixed (system) block of `label_a` and `label_b`: the rules, then the rubric. */
export function labelFixedBlock(r: RubricForPrompt): string {
  return `${LABEL_RULES_V1}\n\n${labelRubricBlock(r)}`;
}
