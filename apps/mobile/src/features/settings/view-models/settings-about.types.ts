// SCR-settings-about
export type SettingsAboutViewModel = {
  appVersion: string;
  /** Null while they load: what stands below them waits, so that nothing moves. */
  sources: readonly { name: string; url: string | null }[] | null;
  links: readonly {
    id:
      | 'privacy'
      | 'terms'
      | 'contentPolicy'
      | 'childSafety'
      | 'dmca'
      | 'credits'
      | 'notices'
      | 'support'
      | 'deleteAccount'
      | 'reportIntimateImage'
      | 'howWeCount'
      | 'corrections';
    url: string;
  }[];
  onOpen: (url: string) => void;
};
