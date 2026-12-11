import { DOCUMENT, DestroyRef, inject, Injectable } from '@angular/core';
import { defer, from, lastValueFrom, Observable, Subject } from 'rxjs';

export type AuthSessionEvent = 'session-established' | 'session-ended';

const SESSION_CHANNEL_NAME = 'connecttum.auth.events';
const SESSION_LOCK_NAME = 'connecttum.auth.session';

@Injectable({
  providedIn: 'root',
})
export class AuthSessionCoordinator {
  private readonly document = inject(DOCUMENT);

  private readonly incomingEvents = new Subject<AuthSessionEvent>();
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

  publish(event: AuthSessionEvent): void {
    try {
      this.channel?.postMessage(event);
    } catch {
      // A messaging failure must not invalidate a successful operation.
    }
  }

  // Authentication operations emit one result and complete.
  runExclusive<T>(operation: () => Observable<T>): Observable<T> {
    return defer(() => {
      const locks = this.document.defaultView?.navigator.locks;

      if (typeof locks?.request !== 'function') {
        return defer(operation);
      }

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
