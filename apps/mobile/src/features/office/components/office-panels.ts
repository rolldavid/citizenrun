/** The two panels of the effort section: what a score was worked out from. */
export type OfficePanel = 'ease' | 'impact';

/** Which of the panels are open. */
export type OfficePanels = Readonly<Record<OfficePanel, boolean>>;

export const NO_PANEL_OPEN: OfficePanels = { ease: false, impact: false };
