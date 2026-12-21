import { usePathname } from 'expo-router';
import type { JSX } from 'react';

import { head } from '@/platform/head';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { InboxListPane } from '../components/inbox-list-pane';
import { useInboxT } from '../components/inbox-t';
import { MessagesSplitView } from '../components/messages-split';
import { MessagesPaneEmpty } from '../components/pane-empty';
import { inboxRouteInputFor } from '../view-models/inbox.build';
import type { InboxViewModel } from '../view-models/inbox.types';
import { useInboxViewModel } from '../view-models/use-inbox-view-model';

type Box = 'inbox' | 'requests';

/**
 * SCR-messages: every state of the inbox, drawn from its view-model. On a phone and a tablet it is
 * one screen. On a wide screen it is the list pane beside the right pane with no thread open, as
 * `/messages` opens there. `box` says which box the tabs show, which a state with no data cannot.
 */
export function InboxScreenView({
  vm,
  box = 'inbox',
}: {
  vm: InboxViewModel;
  box?: Box;
}): JSX.Element {
  const layout = useBreakpoint();
  if (layout.breakpoint !== 'expanded') {
    return <InboxListPane vm={vm} box={box} variant="screen" />;
  }
  return (
    <MessagesSplitView list={<InboxListPane vm={vm} box={box} variant="pane" />}>
      <MessagesPaneEmpty />
    </MessagesSplitView>
  );
}

/** SCR-messages-requests: the same screen with the Requests box showing. */
export function RequestsScreenView({ vm }: { vm: InboxViewModel }): JSX.Element {
  return <InboxScreenView vm={vm} box="requests" />;
}

/** The inbox or Requests as one screen, from the route: below the width that has two panes. */
function ConnectedInbox({
  box,
  share,
}: {
  box: Box;
  share: string | string[] | undefined;
}): JSX.Element {
  const pathname = usePathname();
  // While a thread covers this screen the route names no box: the screen keeps its own.
  const vm = useInboxViewModel(
    inboxRouteInputFor(pathname, share === undefined ? {} : { share }, box),
  );
  return <InboxListPane vm={vm} box={box} variant="screen" />;
}

/**
 * SCR-messages and SCR-messages-requests: the route's screen. On a wide screen the layout of
 * Messages already draws the list at the left, so the route draws only the right pane with no
 * thread open.
 */
export function InboxScreen({ box, share }: { box: Box; share?: string | string[] }): JSX.Element {
  const { t } = useInboxT();
  const layout = useBreakpoint();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('messages:title') })}</head.Title>
      {layout.breakpoint === 'expanded' ? (
        <MessagesPaneEmpty />
      ) : (
        <ConnectedInbox box={box} share={share} />
      )}
    </>
  );
}
