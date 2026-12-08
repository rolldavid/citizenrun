import { ApiError } from '@citizenrun/shared';

// Client-generated ids (D-239, PC3C-03): a version 7 uuid whose embedded time lies within 24 hours
// before to 5 minutes after the server's time, both ends included.

export const CLIENT_ID_PAST_MS = 86_400_000; // D-239: 24 hours before server time
export const CLIENT_ID_FUTURE_MS = 300_000; // D-239: 5 minutes after server time

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The lower-case id; throws 400 invalid_request (fields.id invalid_format) unless a version 7 uuid, 422 id_out_of_window outside the window. */
export function checkClientId(id: string, now: Date): string {
  if (!UUID_V7.test(id)) {
    throw new ApiError('invalid_request', { fields: { id: 'invalid_format' } });
  }
  const lower = id.toLowerCase();
  // The first 48 bits are the Unix time in milliseconds.
  const at = parseInt(lower.replaceAll('-', '').slice(0, 12), 16);
  const nowMs = now.getTime();
  if (at < nowMs - CLIENT_ID_PAST_MS || at > nowMs + CLIENT_ID_FUTURE_MS) {
    throw new ApiError('id_out_of_window');
  }
  return lower;
}
