import { cloneElement } from 'react';
import type { JSX, ReactElement } from 'react';

// The router's link, for a test that reads the order of a press. The router hands its one child
// the address, the link role and a press handler of its own, which runs after the child's: it
// follows the address and keeps the browser from loading the page. This stand-in does the same and
// writes down each address it follows, in the list a test writes its own steps in.

/** What happened, in order: a test's own notes, and `follow <address>` for each link followed. */
export const pressOrder: string[] = [];

type Pressed = { preventDefault?: () => void } | undefined;
type ChildProps = { onPress?: (event: Pressed) => void };

export type FollowingLinkProps = {
  href: string;
  asChild?: boolean;
  target?: string;
  rel?: string;
  children: ReactElement<ChildProps>;
};

/** Stands in for expo-router's Link: the child renders as a link that is followed after its own press. */
export function FollowingLink({ href, target, rel, children }: FollowingLinkProps): JSX.Element {
  const own = children.props.onPress;
  return cloneElement(children, {
    href,
    role: 'link',
    ...(target === undefined ? {} : { hrefAttrs: { target, rel } }),
    onPress: (event: Pressed) => {
      own?.(event);
      // jsdom loads no page, and the router keeps a browser from loading one.
      event?.preventDefault?.();
      pressOrder.push(`follow ${href}`);
    },
  } as Record<string, unknown>); // the child's props are not known to the stand-in
}
