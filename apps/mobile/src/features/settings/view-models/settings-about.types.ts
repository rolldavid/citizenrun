// SCR-settings-about
export type SettingsAboutViewModel = {
  appVersion: string;
  sources: readonly { name: string; url: string | null }[];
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
