/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
export const QUIET_BLOCK = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;
