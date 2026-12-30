import { isInAppEstimatesPath } from './estimateUrls.ts';
import type { SidebarNavSection } from './sidebarNav.ts';

export const DEFAULT_NAV_SECTION: SidebarNavSection = 'overview';
export const DEFAULT_APP_PATH = '/';

export const NAV_PATH_BY_SECTION: Record<SidebarNavSection, string> = {
  overview: '/',
  sales: '/sales-crm',
  third_party: '/third-party',
  jasons_sales: '/jasons-sales',
  jasons_schedule: '/jasons-schedule',
  installs: '/dispatch',
  install_schedule: '/install-schedule',
  plumbing: '/plumbing',
  chat: '/mary-jane',
  estimates: '/estimates',
  pricebook: '/pricebook',
  mass_save: '/mass-save',
  settings: '/settings',
  podium: '/podium',
  intake: '/intake',
};

const SECTION_BY_PATH = new Map<string, SidebarNavSection>(
  (Object.entries(NAV_PATH_BY_SECTION) as [SidebarNavSection, string][]).map(([section, path]) => [path, section])
);

export function normalizeAppPath(pathname: string): string {
  const trimmed = (pathname || '/').trim() || '/';
  const withSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  if (withSlash === '/') return '/';
  return withSlash.replace(/\/+$/, '') || '/';
}

export function pathForNav(section: SidebarNavSection): string {
  return NAV_PATH_BY_SECTION[section] || DEFAULT_APP_PATH;
}

export function navFromPath(pathname: string): SidebarNavSection {
  if (isInAppEstimatesPath(pathname)) return 'estimates';
  return SECTION_BY_PATH.get(normalizeAppPath(pathname)) || DEFAULT_NAV_SECTION;
}

export function isKnownAppPath(pathname: string): boolean {
  if (isInAppEstimatesPath(pathname)) return true;
  return SECTION_BY_PATH.has(normalizeAppPath(pathname));
}
