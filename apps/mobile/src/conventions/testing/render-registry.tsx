import type { RenderResult } from '@testing-library/react';
import { isValidElement } from 'react';
import type { ReactElement } from 'react';

import { SCREEN_FIXTURES } from '@/features/dev';
import { loadOfficePage } from '@/features/office/components/office-page-loader';
import { loadPostReady } from '@/features/post/components/post-ready-loader';
import { loadPersonPage } from '@/features/profile/components/person-page-loader';
import { loadUserPage } from '@/features/profile/components/user-page-loader';
import { renderWithProviders, setViewport } from '@/test/render';

/** The phone-sized window every registered fixture is drawn in. */
const COMPACT = [390, 844] as const;

export type RegisteredFixture = {
  screenId: string;
  name: string;
  vm: unknown;
  render: () => RenderResult;
};

/**
 * The view-model a registry element is drawn from: the `vm` prop of the screen view, read through
 * the context provider that fixes the time of a screen's fixtures, when it has one.
 */
function vmOf(element: ReactElement): unknown {
  const props: unknown = element.props;
  if (typeof props !== 'object' || props === null) {
    return undefined;
  }
  if ('vm' in props) {
    return props.vm;
  }
  if ('children' in props && isValidElement(props.children)) {
    return vmOf(props.children);
  }
  return undefined;
}

/**
 * Every fixture registered under these screen ids, in the registry's order, rendered with the
 * providers the registry's ScreenView needs (the same wrapper the capture route uses).
 */
export function registeredFixtures(screenIds: readonly string[]): readonly RegisteredFixture[] {
  return screenIds.flatMap((screenId) => {
    const entry = SCREEN_FIXTURES[screenId];
    if (entry === undefined) {
      throw new Error(`the screen registry has no ${screenId}`);
    }
    return entry.fixtures.map((name): RegisteredFixture => {
      const drawn = entry.render(name);
      if (drawn === null) {
        throw new Error(`${screenId} draws nothing for ${name}`);
      }
      return {
        screenId,
        name,
        vm: vmOf(drawn),
        render: () => {
          setViewport(...COMPACT);
          return renderWithProviders(drawn);
        },
      };
    });
  });
}

/**
 * Loads the code of every page that loads on demand: a post, a person, an office and an account.
 * A test that draws registered fixtures waits for this first, so each case draws the page itself
 * and not its loading blocks. The loaders stay out of the features' indexes, which other routes
 * import, so a test outside a page's feature reaches them here.
 */
export async function loadOnDemandPages(): Promise<void> {
  await Promise.all([loadPostReady(), loadPersonPage(), loadOfficePage(), loadUserPage()]);
}

/** Elements whose data-testid matches, in document order. */
export function byTestIdPattern(root: ParentNode, pattern: RegExp): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-testid]')].filter((element) =>
    pattern.test(element.getAttribute('data-testid') ?? ''),
  );
}
