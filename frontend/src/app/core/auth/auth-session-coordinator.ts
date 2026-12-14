import { DOCUMENT, DestroyRef, inject, Injectable } from '@angular/core';
import { defer, from, lastValueFrom, Observable, Subject } from 'rxjs';

/** Invalidation hints without credentials, identity, generation, or operation IDs. */
export type AuthSessionEvent = 'session-established' | 'session-ended';

/** Broadcast channel shared by participating tabs in the same storage partition. */
const SESSION_CHANNEL_NAME = 'connecttum.auth.events';

/** Lock shared by participating same-origin session operations. */
const SESSION_LOCK_NAME = 'connecttum.auth.session';

/**
 * Serializes participating session requests with Web Locks and relays
 * best-effort invalidation hints through BroadcastChannel. The two
 * capabilities are independent. Delivery can lag behind cookie changes,
 * and each tab resolves its own session state. A missing channel or a
 * channel error leaves the application operating without the affected hint.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthSessionCoordinator {
  private readonly document = inject(DOCUMENT);

  private readonly incomingEvents = new Subject<AuthSessionEvent>();

  /** Validated incoming messages. The stream retains no history. */
  readonly events$ = this.incomingEvents.asObservable();
  private channel: BroadcastChannel | null = null;

  constructor() {
    const Channel = this.document.defaultView?.BroadcastChannel;

    if (typeof Channel === 'function') {
      try {
        this.channel = new Channel(SESSION_CHANNEL_NAME);
        this.channel.onmessage = (message: MessageEvent<unknown>) => {
          if (
            message.data === 'session-established' ||
            message.data === 'session-ended'
          ) {
            this.incomingEvents.next(message.data);
          }
        };
      } catch {
        // Messaging is optional; local coordination remains available.
        this.channel = null;
      }
    }

    inject(DestroyRef).onDestroy(() => {
      this.channel?.close();
      this.channel = null;
      this.incomingEvents.complete();
    });
  }

  /** Send a hint to peers. Local state is updated by the caller. */
  publish(event: AuthSessionEvent): void {
    try {
      this.channel?.postMessage(event);
    } catch {
      // A messaging failure must not invalidate a successful operation.
    }
  }

  /**
   * Request the exclusive lock on subscription, then hold it until the
   * operation completes or errors. Participating operations emit one result.
   * Without Web Locks the operation runs directly on subscription.
   * Lock request errors propagate. Unsubscribing from the promise-backed
   * observable leaves the lock request and its callback running.
   */
  runExclusive<T>(operation: () => Observable<T>): Observable<T> {
    return defer(() => {
      const locks = this.document.defaultView?.navigator.locks;

      if (typeof locks?.request !== 'function') {
        return defer(operation);
      }

      // Return the completion promise to keep ownership through the full HTTP sequence.
      return from(
        locks.request(
          SESSION_LOCK_NAME,
          { mode: 'exclusive' },
          () => lastValueFrom(defer(operation))
        )
      );
    });
  }
}
