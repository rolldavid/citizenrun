import type { ColorToken } from '@/ui/tokens';

import type { FieldProofProps } from './field-proof-sheet';
import type { InteractionPreviewState } from './pressable';
import type { WinPathProps } from './win-path';

const noop = (): void => undefined;

type Part = WinPathProps['parts'][number];

// Everything here is invented: the County Treasurer of Fixture Wren County, its holder Carol Wynn,
// and every page, amount and vote.
const RESULTS = 'https://elections.wrencounty.example/results-2024';
const FINANCE = 'https://finance.zz.example/committees/carol-wynn';
const FILING = 'https://elections.wrencounty.example/filing';
const ROLL_CALLS = 'https://wrencounty.example/board/roll-calls';

function proof(label: string, value: string, url: string, host: string): FieldProofProps {
  return {
    label,
    value,
    sources: [
      { publisher: host, url, quote: null, checked: 'Checked Mon, Nov 9, 2026', value: null },
    ],
    confidence: null,
    cadence: null,
    derived: null,
    ruleCitation: null,
    disputed: null,
    stale: null,
    onReport: noop,
    onClose: noop,
  };
}

const RESULT_SENTENCE = 'Won by 1,903 votes (5.5 points) in 2024.';
const MONEY_SENTENCE = 'Carol Wynn raised $152,000 for the 2025-26 race.';
const RECORD_SENTENCE = 'Carol Wynn has 7 recorded votes on Property taxes.';
const BALLOT_SENTENCE = 'File by Fri, Nov 27, 2026.';

const RESULT_PROOF = proof('Last time', RESULT_SENTENCE, RESULTS, 'elections.wrencounty.example');
const MONEY_PROOF = proof('Money', MONEY_SENTENCE, FINANCE, 'finance.zz.example');
const BALLOT_PROOF = proof(
  'To get on the ballot',
  BALLOT_SENTENCE,
  FILING,
  'elections.wrencounty.example',
);

const LAST_RESULT: Part = {
  key: 'last_result',
  label: 'Last time',
  summary: RESULT_SENTENCE,
  details: ['31.0% of registered voters cast a ballot in this race.'],
  links: [],
  unknown: null,
  mark: null,
  proof: RESULT_PROOF,
  open: false,
  onToggle: noop,
};

const VOTES_TO_WIN: Part = {
  key: 'votes_to_win',
  label: 'To win',
  summary: 'About 2,100 votes should win it next time (1,050 to 3,150).',
  details: ['Ease 64 of 100 (medium confidence).'],
  links: [],
  unknown: null,
  mark: null,
  proof: proof(
    'To win',
    'About 2,100 votes should win it next time (1,050 to 3,150).',
    RESULTS,
    'elections.wrencounty.example',
  ),
  open: false,
  onToggle: noop,
};

const MONEY: Part = {
  key: 'money',
  label: 'Money',
  summary: MONEY_SENTENCE,
  details: [
    '$21,000 came from donors who gave $200 or less.',
    '$98,000 came from individuals who gave more than $200.',
    '$15,000 came from committees (other committees).',
    '$5,000 came from party committees.',
    'Carol Wynn put in $13,000 of their own money ($13,000 as loans).',
    'Carol Wynn had $12,500 on hand on Thu, Oct 1, 2026.',
    'Largest sources by industry or group: Real estate 18.0% and Public employees 9.0% (62.0% of itemised money classified).',
    'Winners of this office usually raise about $98,000 (median of 23 winners, 2021-22 and 2017-18).',
  ],
  links: [],
  unknown: null,
  mark: null,
  proof: MONEY_PROOF,
  open: false,
  onToggle: noop,
};

const RECORD: Part = {
  key: 'record',
  label: 'On your issues',
  summary: RECORD_SENTENCE,
  details: [
    'Voted yes on Res. 2026-31, "A fixture board resolution", on Tue, Sep 15, 2026.',
    'Carol Wynn has 3 recorded votes on Housing costs.',
    'Voted yes on Res. 2026-18, "A fixture board resolution", on Tue, Sep 15, 2026.',
  ],
  links: [
    { label: 'Res. 2026-31', url: `${ROLL_CALLS}/res-2026-31`, host: 'wrencounty.example' },
    { label: 'Res. 2026-18', url: `${ROLL_CALLS}/res-2026-18`, host: 'wrencounty.example' },
  ],
  unknown: null,
  mark: null,
  // Each vote carries its own page: the part as a whole has no one source.
  proof: null,
  open: false,
  onToggle: noop,
};

const BALLOT: Part = {
  key: 'ballot',
  label: 'To get on the ballot',
  summary: BALLOT_SENTENCE,
  details: [
    'The filing fee is $50.',
    'You need 25 signatures.',
    'Every step, form and deadline is in the run plan.',
  ],
  links: [],
  unknown: null,
  mark: null,
  proof: BALLOT_PROOF,
  open: false,
  onToggle: noop,
};

const HEADLINE_RESULT = { text: RESULT_SENTENCE, proof: RESULT_PROOF };
const HEADLINE_MONEY = {
  text: 'Carol Wynn raised $152,000 for the 2025-26 race, the largest share from individuals who gave more than $200; winners here usually raise about $98,000.',
  proof: MONEY_PROOF,
};
// The sentence names a vote whose page is the record part's link; it has no footing of its own.
const HEADLINE_RECORD = {
  text: 'On Property taxes, Carol Wynn has 7 recorded votes, most recently yes on Res. 2026-31.',
  proof: null,
};
const HEADLINE_BALLOT = { text: BALLOT_SENTENCE, proof: BALLOT_PROOF };

const HEADLINE = [HEADLINE_RESULT, HEADLINE_MONEY, HEADLINE_RECORD, HEADLINE_BALLOT];
const PARTS = [LAST_RESULT, VOTES_TO_WIN, MONEY, RECORD, BALLOT];

const TITLE = 'What it takes to win';

export const STATES = {
  // Every part known, closed: the headline of 4 sentences, then one sentence a part.
  allKnown: {
    title: TITLE,
    headline: HEADLINE,
    parts: PARTS,
    onOpenLink: noop,
    testID: 'gallery.win-path-all-known',
  },
  // Money and the record not known yet: the unknown tag, and the page where we look.
  someUnknown: {
    title: TITLE,
    headline: [HEADLINE_RESULT, HEADLINE_BALLOT],
    parts: [
      LAST_RESULT,
      VOTES_TO_WIN,
      {
        ...MONEY,
        summary: null,
        details: [],
        proof: null,
        unknown: {
          text: 'not known yet',
          whereWeLook: { label: 'finance.zz.example', url: 'https://finance.zz.example/search' },
        },
      },
      {
        ...RECORD,
        summary: null,
        details: [],
        links: [],
        // No page to name: the tag stands alone.
        unknown: { text: 'not known yet', whereWeLook: null },
      },
      BALLOT,
    ],
    onOpenLink: noop,
    testID: 'gallery.win-path-some-unknown',
  },
  // One part open: its sentences on blocks of the page's ground, its links, then its source line.
  oneOpen: {
    title: TITLE,
    headline: HEADLINE,
    parts: [LAST_RESULT, VOTES_TO_WIN, MONEY, { ...RECORD, open: true }, BALLOT],
    onOpenLink: noop,
    testID: 'gallery.win-path-one-open',
  },
  // Money and the record switched off: neither part is passed, and the headline has 2 sentences.
  withoutMoneyAndRecord: {
    title: TITLE,
    headline: [HEADLINE_RESULT, HEADLINE_BALLOT],
    parts: [LAST_RESULT, VOTES_TO_WIN, BALLOT],
    onOpenLink: noop,
    testID: 'gallery.win-path-without-money-and-record',
  },
  // The deadline is past its freshness target: one caption under its sentence says so.
  stale: {
    title: TITLE,
    headline: HEADLINE,
    parts: [
      LAST_RESULT,
      VOTES_TO_WIN,
      MONEY,
      RECORD,
      {
        ...BALLOT,
        mark: { kind: 'stale', text: 'Last confirmed Mon, Aug 3.' },
        proof: {
          ...BALLOT_PROOF,
          sources: BALLOT_PROOF.sources.map((source) => ({
            ...source,
            checked: 'Last confirmed Mon, Aug 3, 2026, not confirmed since',
          })),
        },
      },
    ],
    onOpenLink: noop,
    testID: 'gallery.win-path-stale',
  },
  // Long names and the longest part open: at large text every sentence wraps and none is cut.
  textScale: {
    title: TITLE,
    headline: [
      HEADLINE_RESULT,
      {
        text: 'Carolina Wynn-Abernathy Featherstonehaugh raised $1,152,000 for the 2025-26 race, the largest share from individuals who gave more than $200; winners here usually raise about $980,000.',
        proof: MONEY_PROOF,
      },
      HEADLINE_BALLOT,
    ],
    parts: [
      LAST_RESULT,
      VOTES_TO_WIN,
      {
        ...MONEY,
        summary:
          'Carolina Wynn-Abernathy Featherstonehaugh raised $1,152,000 for the 2025-26 race.',
        open: true,
      },
      BALLOT,
    ],
    onOpenLink: noop,
    testID: 'gallery.win-path-text-scale',
  },
} as const satisfies Readonly<Record<string, WinPathProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
