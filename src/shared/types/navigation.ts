export type AppRouteId =
  | 'home'
  | 'reports'
  | 'report-lost'
  | 'report-found'
  | 'matches'
  | 'notifications'
  | 'profile'
  | 'admin';

export interface RouteMeta {
  id: AppRouteId;
  label: string;
  shortLabel: string;
  group: 'primary' | 'intake' | 'utility' | 'admin';
  description: string;
}

export const APP_ROUTES: Record<AppRouteId, RouteMeta> = {
  home: {
    id: 'home',
    label: 'Home',
    shortLabel: 'Home',
    group: 'primary',
    description: 'Report lost or found items and track recent updates',
  },
  reports: {
    id: 'reports',
    label: 'My Reports',
    shortLabel: 'My Reports',
    group: 'primary',
    description: 'View, edit, or close your lost and found reports',
  },
  'report-lost': {
    id: 'report-lost',
    label: 'Report Lost Item',
    shortLabel: 'Lost',
    group: 'intake',
    description: 'Tell us what you lost in three quick steps',
  },
  'report-found': {
    id: 'report-found',
    label: 'Report Found Item',
    shortLabel: 'Found',
    group: 'intake',
    description: 'Log a found item safely to help reunite it with its owner',
  },
  matches: {
    id: 'matches',
    label: 'Matches',
    shortLabel: 'Matches',
    group: 'primary',
    description: 'Review potential matches and verify ownership',
  },
  notifications: {
    id: 'notifications',
    label: 'Notifications',
    shortLabel: 'Alerts',
    group: 'utility',
    description: 'Updates on your reports and matches',
  },
  profile: {
    id: 'profile',
    label: 'Profile',
    shortLabel: 'Profile',
    group: 'primary',
    description: 'Your account, sign-in settings, and help contact',
  },
  admin: {
    id: 'admin',
    label: 'Admin',
    shortLabel: 'Admin',
    group: 'admin',
    description: 'Authorized administrator oversight and system diagnostics',
  },
};

export function normalizeHashRoute(rawHash: string): AppRouteId {
  const cleaned = rawHash.replace(/^#\/?/, '').trim();
  if (cleaned === 'landing' || cleaned === '') return 'home';
  if (cleaned === 'dashboard') return 'reports';
  if (cleaned === 'investigations' || cleaned === 'verification' || cleaned === 'recovery') {
    return 'matches';
  }
  if (cleaned in APP_ROUTES) {
    return cleaned as AppRouteId;
  }
  return 'home';
}
