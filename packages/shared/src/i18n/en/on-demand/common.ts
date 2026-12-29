// What the run plan says after a press of "Add to calendar", and the app when dates of an ended run stay.
// The app loads them with the plan's content and with the host of those dates.
export const common = {
  device: {
    calendar: {
      added_one: 'Added {{count}} date to your calendar.',
      added_other: 'Added {{count}} dates to your calendar.',
      updated: 'Updated in your calendar.',
      already: 'Already in your calendar.',
      partial: '{{done}} of {{total}} added. Try again adds the rest.',
      unchecked:
        "We couldn't check every date in your calendar. Some may still show an old day or hour. Try again.",
      changed_one:
        '{{count}} date changed since you added it. Delete the old one in your calendar, then add the new one.',
      changed_other:
        '{{count}} dates changed since you added them. Delete the old ones in your calendar, then add the new ones.',
      addChanged_one: 'Add the new date',
      addChanged_other: 'Add the new dates',
      againNote: 'Deleted them there? Dates you still have will show twice.',
      addAgain: 'Add them again',
      maybeThere: 'Added these before? Adding them again can make copies.',
      left: "We couldn't remove every date from your calendar. We'll try again when you open the app.",
      kept: 'Dates of a run you stopped may still be in your calendar. Delete them there.',
      stays: 'Dates you added stay in your calendar. Delete them there.',
      noUpdatesIos:
        "If a filing date changes, we'll tell you. Update the event in your calendar yourself.",
      blocked: 'Calendar access is off for this app. Turn it on in Settings.',
      failed: "We couldn't add the dates. Try again.",
    },
  },
} as const;
