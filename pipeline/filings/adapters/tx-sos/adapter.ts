// The Texas Secretary of State adapter: the candidate-information application's lists of every
// current election (party primaries, runoffs, the general and special elections), state, district
// and county offices and the parties' county and precinct chairs, read from the public interface the
// application's page reads (civix.ts).
import type { FilingAdapter, MultiPartSource } from '../../types.ts';
import { combineTxParts, fetchTxLists, parseTxLists } from './civix.ts';
import { TX_SOS_SOURCE_ID, TX_STATE } from './export.ts';

/** The Texas adapter. */
export const txSos: FilingAdapter & MultiPartSource = {
  id: TX_SOS_SOURCE_ID,
  state: TX_STATE,
  class: 'fragmented',
  conditional: false,
  // The lists carry each county's offices on the ballot (county judge, commissioners, justices of
  // the peace) and the parties' county and precinct chairs.
  coversLocalOffices: true,
  fetch: fetchTxLists,
  parse: parseTxLists,
  combineParts: combineTxParts,
};
