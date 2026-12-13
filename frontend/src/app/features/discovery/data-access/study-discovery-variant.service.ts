import { DOCUMENT, inject, Injectable } from '@angular/core';

export type StudyDiscoveryVariant = 'guided-search' | 'browse-and-search';

@Injectable({ providedIn: 'root' })
export class StudyDiscoveryVariantService {
  private readonly document = inject(DOCUMENT);
  private readonly storageKey = 'connecttum.study-discovery-variant';
  private assignment: StudyDiscoveryVariant = this.restore();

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
