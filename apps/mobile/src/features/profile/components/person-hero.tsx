import type { JSX } from 'react';

import { Hero } from '@/ui/components/hero';
import { Portrait } from '@/ui/components/portrait';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { PERSON_TEST_IDS } from './person-test-ids';

/** The lines a name may take beside the portrait before the portrait gives way to it. */
const NAME_LINES = 3;

/**
 * The top of a person's page (C-Hero), as an office's: the bar, the name as the page's heading, what
 * is said of the person in two short lines, and the portrait or the initials on the white plate. No
 * word of a name breaks: a long one makes the plate smaller, and one longer still has it above.
 */
export function PersonHero({
  appBar,
  image,
  name,
  facts,
}: {
  appBar: AppBarProps;
  image: { key: string; url: string } | null;
  name: string;
  facts: readonly string[];
}): JSX.Element {
  const layout = useBreakpoint();
  return (
    <Hero
      appBar={appBar}
      form={layout.breakpoint === 'compact' ? 'bleed' : 'block'}
      title={name}
      titleRole="title"
      titleLines={NAME_LINES}
      lines={facts}
      drawing={<Portrait image={image} name={name} />}
      plate="fit"
      testID={PERSON_TEST_IDS.hero}
    />
  );
}
