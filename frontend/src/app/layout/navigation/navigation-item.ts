/** Audience classification for menu metadata. Route guards and the API enforce access. */
export type NavigationAccess = 'authenticated' | 'admin';

/** Shared link metadata for shell navigation and translated menu models. */
export interface NavigationItem {
  /** Stable tracking key independent of the label and URL. */
  readonly id: string;
  readonly labelKey: string;
  /** Optional compact label for the bottom bar, which falls back to `labelKey`. */
  readonly mobileLabelKey?: string;
  /** Absolute path within the Angular router. */
  readonly route: string;
  readonly icon: string;
  readonly access: NavigationAccess;
}
