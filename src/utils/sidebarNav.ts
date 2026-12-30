export type SidebarNavSection =
  | 'estimates'
  | 'pricebook'
  | 'podium'
  | 'overview'
  | 'installs'
  | 'install_schedule'
  | 'sales'
  | 'plumbing'
  | 'mass_save'
  | 'jasons_sales'
  | 'jasons_schedule'
  | 'third_party'
  | 'intake'
  | 'chat'
  | 'settings';

export const ESTIMATES_NAV_IDS: SidebarNavSection[] = ['sales', 'third_party', 'jasons_sales', 'jasons_schedule'];
export const INSTALLS_NAV_IDS: SidebarNavSection[] = ['overview', 'installs', 'install_schedule'];
export const MORE_NAV_IDS: SidebarNavSection[] = ['estimates', 'pricebook', 'mass_save', 'settings', 'podium'];

export const SIDEBAR_GROUP_ITEMS = {
  estimates: ESTIMATES_NAV_IDS,
  installs: INSTALLS_NAV_IDS,
  workspace: ['plumbing', 'chat'] as SidebarNavSection[],
  more: MORE_NAV_IDS,
} as const;

export function isEstimatesNavActive(activeNav: SidebarNavSection): boolean {
  return ESTIMATES_NAV_IDS.includes(activeNav);
}

export function isInstallsNavActive(activeNav: SidebarNavSection): boolean {
  return INSTALLS_NAV_IDS.includes(activeNav);
}

export function isMoreNavActive(activeNav: SidebarNavSection): boolean {
  return MORE_NAV_IDS.includes(activeNav);
}

export function isEstimatesGroupOpen(estimatesNavOpen: boolean, activeNav: SidebarNavSection): boolean {
  return estimatesNavOpen || isEstimatesNavActive(activeNav);
}

export function isInstallsGroupOpen(installsNavOpen: boolean, activeNav: SidebarNavSection): boolean {
  return installsNavOpen || isInstallsNavActive(activeNav);
}

export function isMoreGroupOpen(moreNavOpen: boolean, activeNav: SidebarNavSection): boolean {
  return moreNavOpen || isMoreNavActive(activeNav);
}
