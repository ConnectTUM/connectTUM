import { DOCUMENT, inject, Injectable } from '@angular/core';

/** Guided search waits for submitted criteria. Browse and search opens with listings and offers both workflows. */
export type StudyDiscoveryVariant = 'guided-search' | 'browse-and-search';

/**
 * Resolves the discovery experience for the application instance. The last valid
 * choice can survive reloads in the tab's session storage. The key has no
 * account scope, and selection depends only on the explicit override, the
 * remembered value and the default. The page owns its current browse/search mode.
 */
@Injectable({ providedIn: 'root' })
export class StudyDiscoveryVariantService {
  private readonly document = inject(DOCUMENT);
  private readonly storageKey = 'connecttum.study-discovery-variant';
  private assignment: StudyDiscoveryVariant = this.restore();

  /**
   * Apply and remember a recognized `variant` query value. An absent or invalid
   * value preserves the in-memory choice, including when storage is unavailable.
   */
  resolve(value: unknown): StudyDiscoveryVariant {
    if (this.isVariant(value)) {
      this.assignment = value;
      try {
        this.document.defaultView?.sessionStorage.setItem(this.storageKey, value);
      } catch {
        // Retain the assignment in memory when storage is unavailable.
      }
    }
    return this.assignment;
  }

  /** Restore a recognized stored choice, with guided search as the deterministic fallback. */
  private restore(): StudyDiscoveryVariant {
    try {
      const value = this.document.defaultView?.sessionStorage.getItem(this.storageKey);
      if (this.isVariant(value)) return value;
    } catch {
      // Fall back to the default variant.
    }
    return 'guided-search';
  }

  private isVariant(value: unknown): value is StudyDiscoveryVariant {
    return value === 'guided-search' || value === 'browse-and-search';
  }
}
