import { NavigationItem } from './navigation-item';

/**
 * Ordered destinations shared by the sidebar and bottom navigation for both
 * authenticated roles. Matching has its own route and entry points within
 * primary study discovery and the global matching status.
 */
export const PRIMARY_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    id: 'study-groups',
    labelKey: 'navigation.studyGroups',
    mobileLabelKey: 'mobile.studyGroups',
    route: '/discover/study',
    icon: 'pi pi-book',
    access: 'authenticated'
  },
  {
    id: 'language-practice',
    labelKey: 'navigation.languagePractice',
    mobileLabelKey: 'mobile.languagePractice',
    route: '/discover/language',
    icon: 'pi pi-language',
    access: 'authenticated'
  },
  {
    id: 'my-groups',
    labelKey: 'navigation.myGroups',
    mobileLabelKey: 'mobile.myGroups',
    route: '/groups',
    icon: 'pi pi-users',
    access: 'authenticated'
  },
  {
    id: 'profile',
    labelKey: 'navigation.profile',
    route: '/profile',
    icon: 'pi pi-user',
    access: 'authenticated'
  },
  {
    id: 'settings',
    labelKey: 'navigation.settings',
    mobileLabelKey: 'mobile.settings',
    route: '/settings',
    icon: 'pi pi-cog',
    access: 'authenticated'
  }
];

/**
 * Ordered destinations shared by the sidebar's administrator group and the
 * mobile header menu. These consumers gate the whole group with the role
 * signal. Access to the routes is controlled separately by adminGuard.
 */
export const ADMIN_NAVIGATION_ITEMS: readonly NavigationItem[] = [
  {
    id: 'reports',
    labelKey: 'navigation.reports',
    route: '/admin/reports',
    icon: 'pi pi-flag',
    access: 'admin'
  },
  {
    id: 'feedback',
    labelKey: 'navigation.feedback',
    route: '/admin/feedback',
    icon: 'pi pi-inbox',
    access: 'admin'
  }
];
