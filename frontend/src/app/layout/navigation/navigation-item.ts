export type NavigationAccess = 'authenticated' | 'admin';

export interface NavigationItem {
  readonly id: string;
  readonly labelKey: string;
  readonly mobileLabelKey?: string;
  readonly route: string;
  readonly icon: string;
  readonly access: NavigationAccess;
}
