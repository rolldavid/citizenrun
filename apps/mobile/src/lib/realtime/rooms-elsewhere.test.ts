import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createRoomsElsewhere } from './rooms-elsewhere';

const ROOM_ID = '01890000-0000-4000-8000-00000000000a';
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.9);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('asks for the count within the time the server names, a whole minute in a crowded room', async () => {
  const client = new QueryClient();
  const reads = vi.spyOn(client, 'invalidateQueries');
  const elsewhere = createRoomsElsewhere(client);
  elsewhere.frame({ type: 'room', roomId: ROOM_ID, revision: 9, spreadMs: MINUTE });
  await vi.advanceTimersByTimeAsync(0.9 * MINUTE - 1);
  expect(reads).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(reads).toHaveBeenCalled();
  elsewhere.stop();
  client.clear();
});
