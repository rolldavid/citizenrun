// The Legistar Web API's bodies, office records, persons and events as the readers return them.
// Ids are the API's integer ids written as decimal strings; dates are the date part the API
// writes (local midnight with no zone, never converted); instants are ISO 8601 UTC.

/** One body of a client (the council, a committee, a board). */
export type LegistarBody = {
  readonly id: string;
  readonly name: string;
  readonly typeName: string | null;
  readonly active: boolean;
};

/** One seat held on a body for a span of time, as the client records it. No contact field. */
export type LegistarOfficeRecord = {
  readonly recordId: string;
  readonly personId: string;
  readonly personName: string;
  readonly bodyId: string;
  readonly title: string | null;
  readonly memberType: string | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly lastModified: string | null;
};

/** A person's names and active flag. No contact field is read. */
export type LegistarPerson = {
  readonly id: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly fullName: string;
  readonly active: boolean;
};

/** One meeting of a body. `time` and `comment` are as the client writes them. */
export type LegistarEvent = {
  readonly id: string;
  readonly bodyId: string;
  readonly bodyName: string | null;
  readonly date: string;
  readonly time: string | null;
  readonly comment: string | null;
  readonly lastModified: string | null;
  readonly url: string | null;
};
