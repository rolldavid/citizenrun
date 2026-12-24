// The announcement bar's copy and return period, in one config file.
export const GET_APP_BAR = {
  textKey: 'nudges:bar.text', // "Deadline alerts, the camera and one-tap calendar are in the app."
  shortTextKey: 'nudges:bar.textShort', // "Get deadline alerts", on a phone
  buttonKey: 'nudges:bar.button', // "Get the app"
  returnAfterDays: 14, // the storage rule of appBar.closedAt holds the same number
} as const;
