import type { ColorToken } from '@/ui/tokens';

import type { FieldProofSheetProps } from './field-proof-sheet';
import type { InteractionPreviewState } from './pressable';

const noop = (): void => undefined;

// Every source here is invented: the pages of Fixture Wren County.
const BUDGET = 'https://www.wrencounty.example/budget-2026';
const RESULTS = 'https://elections.wrencounty.example/results-2024';
const ROLL = 'https://voters.zz.example/officials';
const CODE = 'https://code.zz.example/title-12/chapter-4';

export const STATES = {
  // One source, read as it is written.
  single: {
    proof: {
      label: 'Pays',
      value: '$52,900 a year',
      sources: [
        {
          publisher: 'wrencounty.example',
          url: BUDGET,
          quote: 'The treasurer is paid $52,900 a year.',
          checked: 'Checked Mon, Nov 9, 2026',
          value: null,
        },
      ],
      confidence: 'High confidence',
      confidenceLevel: 'high',
      cadence: 'Checked daily',
      derived: null,
      ruleCitation: null,
      disputed: null,
      stale: null,
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-single',
  },
  // A value nobody published as such: it was worked out, and the sheet says from what.
  derived: {
    proof: {
      label: 'Holder since',
      value: '2025',
      sources: [
        {
          publisher: 'elections.wrencounty.example',
          url: RESULTS,
          quote: 'County Treasurer: Carol Wynn, 2,140 votes. Elected.',
          checked: 'Checked Mon, Nov 9, 2026',
          value: null,
        },
      ],
      confidence: 'Medium confidence',
      confidenceLevel: 'medium',
      cadence: 'Checked when the source publishes',
      derived: 'Worked out from the 2024 result.',
      ruleCitation: null,
      disputed: null,
      stale: null,
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-derived',
  },
  // Two sources that say different things: each is named with what it says, and none is picked.
  disputed: {
    proof: {
      label: 'Party',
      value: 'Democratic and Independent',
      sources: [
        {
          publisher: 'elections.wrencounty.example',
          url: RESULTS,
          quote: 'Ben Holloway (Democratic)',
          checked: 'Checked Mon, Nov 9, 2026',
          value: 'Democratic',
        },
        {
          publisher: 'voters.zz.example',
          url: ROLL,
          quote: null,
          checked: 'Checked Mon, Oct 12, 2026',
          value: 'Independent',
        },
      ],
      confidence: 'Medium confidence',
      confidenceLevel: 'medium',
      cadence: 'Checked weekly',
      derived: null,
      ruleCitation: null,
      disputed: 'These sources disagree. We show both until one is corrected.',
      stale: null,
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-disputed',
  },
  // A date counted from a rule in the law: the rule is named under the source.
  computed: {
    proof: {
      label: 'Filing closes',
      value: 'Fri, Nov 20',
      sources: [
        {
          publisher: 'code.zz.example',
          url: CODE,
          quote: 'A declaration of candidacy is filed no later than 88 days before the election.',
          checked: 'Checked Mon, Nov 9, 2026',
          value: null,
        },
      ],
      confidence: 'High confidence',
      confidenceLevel: 'high',
      cadence: 'Checked every hour while filing is open',
      derived: null,
      ruleCitation: 'Fixture Code 12-4-101',
      disputed: null,
      stale: null,
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-computed',
  },
  // A default no source backs yet, seen signed out: no link, and no way to report from here.
  noSource: {
    proof: {
      label: 'Hours',
      value: 'about 20 a week',
      sources: [
        {
          publisher: 'A default value with no source yet',
          url: null,
          quote: null,
          checked: 'Checked Mon, Nov 9, 2026',
          value: null,
        },
      ],
      confidence: 'Low confidence',
      confidenceLevel: 'low',
      cadence: null,
      derived: null,
      ruleCitation: null,
      disputed: null,
      stale: null,
      onReport: null,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-no-source',
  },
  // A value past its freshness target: the sheet says how old it is and how often it is checked.
  stale: {
    proof: {
      label: 'Pays',
      value: '$52,900 a year',
      sources: [
        {
          publisher: 'wrencounty.example',
          url: BUDGET,
          quote: 'The treasurer is paid $52,900 a year.',
          checked: 'Checked Mon, Mar 2, 2026',
          value: null,
        },
      ],
      confidence: 'High confidence',
      confidenceLevel: 'high',
      cadence: 'Checked daily',
      derived: null,
      ruleCitation: null,
      disputed: null,
      stale: 'This was last checked Mon, Mar 2, 2026, longer ago than we aim for. Checked daily.',
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-stale',
  },
  // The longest of everything, for large text: nothing is cut and the sheet scrolls.
  textScale: {
    proof: {
      label: 'What the office controls',
      value: 'Property assessments, appeals and the county roll, up to $1,250,000 a year',
      sources: [
        {
          publisher: 'record.office-of-the-clerk-and-recorder.fixture-wren-county-zz.example',
          url: 'https://record.office-of-the-clerk-and-recorder.fixture-wren-county-zz.example/charter',
          quote:
            'The assessor shall determine the value of all taxable property in the county, hear appeals of those values, and keep the roll of assessed property open to the public at all reasonable hours.',
          checked: 'Checked Mon, Nov 9, 2026',
          value: 'Property assessments, appeals and the county roll',
        },
        {
          publisher: 'code.zz.example',
          url: CODE,
          quote: null,
          checked: 'Checked Mon, Oct 12, 2026',
          value: 'Property assessments and the county roll',
        },
      ],
      confidence: 'Medium confidence',
      confidenceLevel: 'medium',
      cadence: 'Checked every hour while filing is open',
      derived: 'Worked out from the term length set by law.',
      ruleCitation: 'Fixture Charter of Wren County, article 12, section 4, as amended in 2019',
      disputed: 'These sources disagree. We show both until one is corrected.',
      stale: 'This was last checked Mon, Oct 12, 2026, longer ago than we aim for. Checked daily.',
      onReport: noop,
      onClose: noop,
    },
    testID: 'gallery.field-proof-sheet-text-scale',
  },
} as const satisfies Readonly<Record<string, FieldProofSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
