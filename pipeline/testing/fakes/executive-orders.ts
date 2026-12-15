/**
 * FakeAi scripts for an executive document (PIPE-ai-label 5.4 for an executive order): a made-up
 * order's title and text, and the answers of its two passes in three cases: both passes agree;
 * pass B confirms the issue and family but not the direction; pass A quotes only the title.
 * Nothing here is a real order.
 */
import type { FakeScript } from './ai.ts';

export const ORDER_FIXTURE_ISSUE = 'policing-justice';
export const ORDER_FIXTURE_FAMILY = 'policing-justice.police-oversight';
export const ORDER_FIXTURE_OTHER_FAMILY = 'policing-justice.bail-sentencing';
export const ORDER_FIXTURE_TITLE = 'Strengthening Fixture Oversight of Local Police Departments';
export const ORDER_FIXTURE_QUOTE =
  'The Attorney General shall establish an independent review board for complaints against fixture police departments.';
export const ORDER_FIXTURE_TEXT = [
  'By the authority vested in me as President by the Constitution and the laws of the United States of America, it is hereby ordered:',
  'Section 1. Purpose. This order sets out fixture procedures.',
  `Sec. 2. Review. ${ORDER_FIXTURE_QUOTE}`,
  'Sec. 3. General Provisions. Nothing in this order shall be construed to impair any fixture authority.',
].join('\n');

/** Pass A's answer: one label of the fixture family with this direction and quote. */
export function orderPassA(
  quote: string,
  yesMeans: 'advances' | 'reverses' | 'unclear' = 'advances',
): FakeScript {
  return {
    kind: 'json',
    value: {
      labels: [
        {
          issue: ORDER_FIXTURE_ISSUE,
          family: ORDER_FIXTURE_FAMILY,
          country: null,
          yes_means: yesMeans,
          quote,
        },
      ],
      has_unrelated_provisions: { value: false, quote: null },
      binding: true,
    },
  };
}

/** Pass B's answer: one line of `family` with this direction, cited from the order's text. */
export function orderPassB(
  family: string,
  direction: 'advances' | 'reverses' | 'none',
): FakeScript {
  return {
    kind: 'lines',
    lines: [
      {
        line: `${ORDER_FIXTURE_ISSUE}, ${family}, none, ${direction}, clean`,
        citedText: ORDER_FIXTURE_QUOTE,
      },
    ],
  };
}

/** Both passes agree on issue, family and direction. */
export const ORDER_BOTH_AGREE = {
  passA: orderPassA(ORDER_FIXTURE_QUOTE, 'advances'),
  passB: orderPassB(ORDER_FIXTURE_FAMILY, 'advances'),
} as const;

/** Pass B confirms the issue and family and gives another direction. */
export const ORDER_PASS_B_OTHER_DIRECTION = {
  passA: orderPassA(ORDER_FIXTURE_QUOTE, 'advances'),
  passB: orderPassB(ORDER_FIXTURE_FAMILY, 'none'),
} as const;

/** Pass B agrees on the issue only: its line names another family of it. */
export const ORDER_PASS_B_OTHER_FAMILY = {
  passA: orderPassA(ORDER_FIXTURE_QUOTE, 'advances'),
  passB: orderPassB(ORDER_FIXTURE_OTHER_FAMILY, 'advances'),
} as const;

/** Pass A's quote stands only in the order's title, never in its text. */
export const ORDER_TITLE_ONLY = {
  passA: orderPassA(ORDER_FIXTURE_TITLE, 'advances'),
} as const;
