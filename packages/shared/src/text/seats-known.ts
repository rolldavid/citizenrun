/**
 * Whether an office's number of seats is said not to be known (D-1111). Only `false` says so: an
 * answer from a server that does not send the field yet says nothing about it.
 */
export function seatsNotKnown(office: { seatsKnown?: boolean }): boolean {
  return office.seatsKnown === false;
}
