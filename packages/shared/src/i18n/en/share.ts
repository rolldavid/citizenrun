// The controls that open the share window, and what stands where a shared card is still loading. The
// words of the window itself load with it (`on-demand/share.ts`).
export const share = {
  button: 'Share',
  buttonNamed: 'Share {{name}}',
  // After a person follows an office, once in a visit.
  seat: {
    ask: 'Know someone who should run?',
    share: 'Share this seat',
  },
  cardFailed: 'The card did not load.',
  // Names a tile of a grid until its card's own words have come.
  tile: 'What {{name}} shared',
  // In a thread, under the words of a shared card.
  by: 'Shared by @{{handle}}',
  // In a thread, for something shared that this version of the app does not know.
  unknownItem: 'This version of the app cannot show this yet.',
};
