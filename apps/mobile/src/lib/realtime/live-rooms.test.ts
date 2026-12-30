import { afterEach, expect, it, vi } from 'vitest';

import { liveRooms } from './live-rooms';
import type { RoomsReader } from './live-rooms';

const reader = () =>
  ({ opened: vi.fn(), closed: vi.fn(), frame: vi.fn() }) satisfies Record<
    keyof RoomsReader,
    unknown
  >;

afterEach(() => {
  liveRooms.read(null);
  liveRooms.readElsewhere(null);
  liveRooms.readBeside(null);
});

it('tells the private chats what the page of Chats hears, and hears them alone where none is', () => {
  const [page, beside] = [reader(), reader()];
  expect(liveRooms.reader()).toBeNull();
  liveRooms.readBeside(beside);
  liveRooms.reader()?.opened();
  liveRooms.read(page);
  liveRooms.reader()?.opened();
  liveRooms.reader()?.frame({ type: 'chat_out' });
  liveRooms.reader()?.closed(1006);
  expect(page.opened).toHaveBeenCalledTimes(1);
  expect(beside.opened).toHaveBeenCalledTimes(2);
  for (const heard of [page, beside]) {
    expect(heard.frame).toHaveBeenCalledExactlyOnceWith({ type: 'chat_out' });
    expect(heard.closed).toHaveBeenCalledExactlyOnceWith(1006);
  }
  liveRooms.readBeside(null);
  liveRooms.reader()?.opened();
  expect(beside.opened).toHaveBeenCalledTimes(2);
});
