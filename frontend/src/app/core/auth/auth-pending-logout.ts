import { DOCUMENT, inject, Injectable } from '@angular/core';

const PENDING_LOGOUT_KEY = 'connecttum.auth.pendingLogout';
const MARKER_PATTERN = /^logout:[0-9a-f]{32}$/;

@Injectable({
  providedIn: 'root',
})
export class AuthPendingLogout {
  private readonly document = inject(DOCUMENT);

  private pendingInMemory: string | null = null;
  private lastKnownPersistent: string | null = null;

  isPending(): boolean {
    return this.getMarker() !== null;
  }

  getMarker(): string | null {
    const persistent = this.readPersistentMarker();
    return this.pendingInMemory ?? persistent;
  }

  markPending(): void {
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const marker = `logout:${Array.from(bytes, (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('')}`;

    this.pendingInMemory = marker;

    try {
      const storage = this.document.defaultView?.localStorage;

      if (storage !== undefined) {
        storage.setItem(PENDING_LOGOUT_KEY, marker);
        this.lastKnownPersistent = marker;
        this.pendingInMemory = null;
      }
    } catch {
      // Retain the in-memory fallback.
    }
  }

  clear(marker: string): void {
    if (this.pendingInMemory === marker) {
      this.pendingInMemory = null;
    }

    try {
      const storage = this.document.defaultView?.localStorage;
      const current = storage?.getItem(PENDING_LOGOUT_KEY) ?? null;
      this.lastKnownPersistent = this.validateMarker(current);

      if (storage !== undefined && current === marker) {
        storage.removeItem(PENDING_LOGOUT_KEY);
        this.lastKnownPersistent = null;
      }
    } catch {
      // Retain the last known persistent marker until storage can be checked.
    }
  }

  private readPersistentMarker(): string | null {
    try {
      const value = this.document.defaultView?.localStorage?.getItem(
        PENDING_LOGOUT_KEY
      ) ?? null;
      this.lastKnownPersistent = this.validateMarker(value);
    } catch {
      // A previously observed marker must not disappear on a read failure.
    }

    return this.lastKnownPersistent;
  }

  private validateMarker(value: string | null): string | null {
    return value !== null && (value === 'true' || MARKER_PATTERN.test(value))
      ? value
      : null;
  }
}
