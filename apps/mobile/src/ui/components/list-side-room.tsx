import { createContext, useContext, useEffect } from 'react';
import type { JSX, ReactNode } from 'react';

/** Takes the room an item asks for beside itself; null outside a list. */
const SideRoomContext = createContext<((room: number) => void) | null>(null);

/** Only C-List renders it: around its items, with the function that takes what they ask for. */
export function ListSideRoomProvider(props: {
  onAsk: (room: number) => void;
  children: ReactNode;
}): JSX.Element {
  return <SideRoomContext.Provider value={props.onAsk}>{props.children}</SideRoomContext.Provider>;
}

/**
 * Tells the list an item stands in that the item draws a control `room` points past each side of
 * its own box (a carousel's pager buttons). A list cuts what leaves its scroller, so it widens the
 * scroller by that much on each side and keeps its items where they were. Outside a list, and with
 * no room asked, it does nothing.
 */
export function useListSideRoom(room: number): void {
  const ask = useContext(SideRoomContext);
  useEffect(() => {
    if (room > 0) ask?.(room);
  }, [ask, room]);
}

/** The room a list keeps at each of its sides for what stands at its edges; none by default. */
const EdgeRoomContext = createContext(0);

/**
 * Only a component that draws a C-List flush with its own edges renders it, around that list (the
 * grid of C-MediaGrid): the list widens its scroller by `room` on each side and insets its content
 * by the same, so a focus ring round a control at the list's edge is drawn whole and nothing moves.
 */
export function ListEdgeRoom(props: { room: number; children: ReactNode }): JSX.Element {
  return <EdgeRoomContext.Provider value={props.room}>{props.children}</EdgeRoomContext.Provider>;
}

/** The room the list drawn here keeps at each side; 0 outside `ListEdgeRoom`. */
export function useListEdgeRoom(): number {
  return useContext(EdgeRoomContext);
}
