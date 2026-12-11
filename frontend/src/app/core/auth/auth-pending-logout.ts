import { DOCUMENT, inject, Injectable } from '@angular/core';

const PENDING_LOGOUT_KEY = 'connecttum.auth.pendingLogout';

@Injectable({
  providedIn: 'root',
})
export class AuthPendingLogout {
  private readonly document = inject(DOCUMENT);

  private pendingInMemory = false;

  isPending(): boolean {
    if (this.pendingInMemory) {
      return true;
    }

    try {
      return this.document.defaultView?.localStorage.getItem(
        PENDING_LOGOUT_KEY
      ) === 'true';
    } catch {
      return false;
    }
  }

  markPending(): void {
    this.pendingInMemory = true;

    try {
      const storage = this.document.defaultView?.localStorage;

      if (storage !== undefined) {
        storage.setItem(PENDING_LOGOUT_KEY, 'true');

        this.pendingInMemory = false;
      }
    } catch {
      // Retain the in-memory fallback.
    }
  }

  clear(): void {
    this.pendingInMemory = false;

    try {
      this.document.defaultView?.localStorage.removeItem(
        PENDING_LOGOUT_KEY
      );
    } catch {
      // Persistent storage may be unavailable.
    }
  }
}
