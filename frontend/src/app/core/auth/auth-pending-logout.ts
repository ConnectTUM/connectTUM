import { DOCUMENT, inject, Injectable } from '@angular/core';

/** Origin-local logout intent, available across reloads when storage works. */
const PENDING_LOGOUT_KEY = 'connecttum.auth.pendingLogout';

/** Format for operation identifiers stored by the current implementation. */
const MARKER_PATTERN = /^logout:[0-9a-f]{32}$/;

/**
 * Records outstanding logout cleanup without storing credentials or account IDs.
 * Each intent gets an opaque identifier so cleanup can detect a replacement.
 * A marker indicates unresolved cleanup, including when a failed HTTP request
 * may already have deleted the browser cookie. Storage is read on demand,
 * without a storage event listener. The in-memory fallback is tab-local.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthPendingLogout {
  private readonly document = inject(DOCUMENT);

  /** Local intent retained when persistence is unavailable or fails. */
  private pendingInMemory: string | null = null;

  /** Last successful observation, used when a later storage operation fails. */
  private lastKnownPersistent: string | null = null;

  /** Check the latest observable pending status at an authentication boundary. */
  isPending(): boolean {
    return this.getMarker() !== null;
  }

  /** Re-read shared storage on demand. A local fallback takes precedence. */
  getMarker(): string | null {
    const persistent = this.readPersistentMarker();
    return this.pendingInMemory ?? persistent;
  }

  /**
   * Create a fresh intent using browser crypto and persist it when storage
   * permits. The storage fallback assumes identifier generation succeeded.
   */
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

  /**
   * Clear the intent captured when cleanup began if it still matches.
   * The storage read and removal are separate operations, so another tab can
   * replace the value between them. The marker carries no session identity.
   */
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

  /** Accept the legacy boolean string as well as current identifiers. */
  private validateMarker(value: string | null): string | null {
    return value !== null && (value === 'true' || MARKER_PATTERN.test(value))
      ? value
      : null;
  }
}
