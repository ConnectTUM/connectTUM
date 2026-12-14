/**
 * Exercises the coordinator’s adapter contract using simulated BroadcastChannel
 * and Web Locks interfaces supplied through DOCUMENT. Message delivery and lock
 * timing are driven by the fixtures in one test context.
 */
import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  firstValueFrom,
  of,
  Subject,
  throwError,
} from 'rxjs';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AuthSessionCoordinator } from './auth-session-coordinator';

describe('AuthSessionCoordinator', () => {
  const lockName = 'connecttum.auth.session';

  function createCoordinator(
    locks?: { request: unknown }
  ): AuthSessionCoordinator {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: {
            defaultView: {
              navigator: { locks },
            },
          },
        },
      ],
    });

    return TestBed.inject(AuthSessionCoordinator);
  }

  describe('cross-tab messaging', () => {
    // Captures published events and exposes the inbound handler for direct message delivery
    // without creating another tab.
    function createMessagingCoordinator() {
      const channel = {
        onmessage: null as ((event: MessageEvent) => void) | null,
        postMessage: vi.fn(),
        close: vi.fn(),
      };

      const Channel = vi.fn(function () {
        return channel;
      });

      TestBed.configureTestingModule({
        providers: [
          {
            provide: DOCUMENT,
            useValue: {
              defaultView: {
                navigator: {},
                BroadcastChannel: Channel,
              },
            },
          },
        ],
      });

      const coordinator = TestBed.inject(
        AuthSessionCoordinator
      );

      return { coordinator, channel, Channel };
    }

    it('opens the authentication event channel', () => {
      const { Channel } = createMessagingCoordinator();

      expect(Channel).toHaveBeenCalledExactlyOnceWith(
        'connecttum.auth.events'
      );
    });

    it.each([
      'session-established',
      'session-ended',
    ] as const)(
      'publishes the %s event',
      (event) => {
        const { coordinator, channel } =
          createMessagingCoordinator();

        coordinator.publish(event);

        expect(
          channel.postMessage
        ).toHaveBeenCalledExactlyOnceWith(event);
      }
    );

    it.each([
      'session-established',
      'session-ended',
    ] as const)(
      'delivers the incoming %s event',
      (event) => {
        const { coordinator, channel } =
          createMessagingCoordinator();

        const next = vi.fn();

        coordinator.events$.subscribe({ next });

        channel.onmessage?.(
          new MessageEvent('message', { data: event })
        );

        expect(next).toHaveBeenCalledExactlyOnceWith(
          event
        );
      }
    );

    it.each([
      null,
      undefined,
      42,
      '',
      'unknown-event',
      { type: 'session-established' },
      ['session-ended'],
    ])(
      'ignores unsupported incoming data: %j',
      (data) => {
        const { coordinator, channel } =
          createMessagingCoordinator();

        const next = vi.fn();

        coordinator.events$.subscribe({ next });

        channel.onmessage?.(
          new MessageEvent('message', { data })
        );

        expect(next).not.toHaveBeenCalled();
      }
    );

    it('does not rebroadcast incoming events', () => {
      const { channel } = createMessagingCoordinator();

      channel.onmessage?.(
        new MessageEvent('message', {
          data: 'session-established',
        })
      );

      expect(channel.postMessage).not.toHaveBeenCalled();
    });

    it('allows publishing when BroadcastChannel is unavailable', () => {
      const coordinator = createCoordinator();

      expect(() => {
        coordinator.publish('session-established');
      }).not.toThrow();
    });

    it('tolerates channel initialization failure', () => {
      const Channel = vi.fn(function () {
        throw new Error('Channel unavailable');
      });

      TestBed.configureTestingModule({
        providers: [
          {
            provide: DOCUMENT,
            useValue: {
              defaultView: {
                navigator: {},
                BroadcastChannel: Channel,
              },
            },
          },
        ],
      });

      const coordinator = TestBed.inject(
        AuthSessionCoordinator
      );

      expect(() => {
        coordinator.publish('session-ended');
      }).not.toThrow();
    });

    it('tolerates message publishing failure', () => {
      const { coordinator, channel } =
        createMessagingCoordinator();

      channel.postMessage.mockImplementation(() => {
        throw new Error('Unable to publish message');
      });

      expect(() => {
        coordinator.publish('session-established');
      }).not.toThrow();
    });

    it('closes the channel and completes the event stream on destruction', () => {
      const { coordinator, channel } =
        createMessagingCoordinator();

      const complete = vi.fn();

      coordinator.events$.subscribe({ complete });

      TestBed.resetTestingModule();

      expect(channel.close).toHaveBeenCalledTimes(1);
      expect(complete).toHaveBeenCalledTimes(1);

      coordinator.publish('session-ended');

      expect(channel.postMessage).not.toHaveBeenCalled();
    });
  });

  describe('fallback without Web Locks', () => {
    it('executes an operation when Web Locks is unavailable', async () => {
      const coordinator = createCoordinator();
      const operation = vi.fn(() => of('result'));

      const result = await firstValueFrom(
        coordinator.runExclusive(operation)
      );

      expect(result).toBe('result');
      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('executes an operation when lock request is unavailable', async () => {
      const coordinator = createCoordinator({
        request: undefined,
      });

      const result = await firstValueFrom(
        coordinator.runExclusive(() => of('result'))
      );

      expect(result).toBe('result');
    });

    it('does not execute an unsubscribed operation', () => {
      const coordinator = createCoordinator();
      const operation = vi.fn(() => of('result'));

      coordinator.runExclusive(operation);

      expect(operation).not.toHaveBeenCalled();
    });

    it('propagates operation failures', async () => {
      const coordinator = createCoordinator();
      const error = new Error('Operation failed');

      await expect(
        firstValueFrom(
          coordinator.runExclusive(
            () => throwError(() => error)
          )
        )
      ).rejects.toBe(error);
    });
  });

  // Fake lock callbacks expose acquisition and release separately. A Subject can emit before
  // completing so the test observes whether the callback retains the lock through completion.
  describe('exclusive lock execution', () => {
    it('does not request a lock before subscription', () => {
      const request = vi.fn();
      const coordinator = createCoordinator({ request });
      const operation = vi.fn(() => of('result'));

      coordinator.runExclusive(operation);

      expect(request).not.toHaveBeenCalled();
      expect(operation).not.toHaveBeenCalled();
    });

    it('requests the correct exclusive lock', async () => {
      const request = vi.fn(
        (
          _name: string,
          _options: LockOptions,
          callback: () => Promise<string>
        ) => callback()
      );

      const coordinator = createCoordinator({ request });
      const operation = vi.fn(() => of('result'));

      const result = await firstValueFrom(
        coordinator.runExclusive(operation)
      );

      expect(request).toHaveBeenCalledExactlyOnceWith(
        lockName,
        { mode: 'exclusive' },
        expect.any(Function)
      );

      expect(operation).toHaveBeenCalledTimes(1);
      expect(result).toBe('result');
    });

    it('waits until the lock is acquired', async () => {
      let acquireLock!: () => void;

      const lockAvailable = new Promise<void>((resolve) => {
        acquireLock = resolve;
      });

      const request = vi.fn(
        async (
          _name: string,
          _options: LockOptions,
          callback: () => Promise<string>
        ) => {
          await lockAvailable;
          return callback();
        }
      );

      const coordinator = createCoordinator({ request });
      const operation = vi.fn(() => of('result'));

      const result = firstValueFrom(
        coordinator.runExclusive(operation)
      );

      expect(request).toHaveBeenCalledTimes(1);
      expect(operation).not.toHaveBeenCalled();

      acquireLock();

      await expect(result).resolves.toBe('result');

      expect(operation).toHaveBeenCalledTimes(1);
    });

    it('holds the lock until the operation completes', async () => {
      const operation = new Subject<string>();
      const released = vi.fn();

      const request = vi.fn(
        async (
          _name: string,
          _options: LockOptions,
          callback: () => Promise<string>
        ) => {
          try {
            return await callback();
          } finally {
            released();
          }
        }
      );

      const coordinator = createCoordinator({ request });

      const result = firstValueFrom(
        coordinator.runExclusive(() => operation)
      );

      expect(released).not.toHaveBeenCalled();

      operation.next('result');

      expect(released).not.toHaveBeenCalled();

      operation.complete();

      await expect(result).resolves.toBe('result');

      expect(released).toHaveBeenCalledTimes(1);
    });

    it('releases the lock when the operation fails', async () => {
      const released = vi.fn();
      const error = new Error('Operation failed');

      const request = vi.fn(
        async (
          _name: string,
          _options: LockOptions,
          callback: () => Promise<string>
        ) => {
          try {
            return await callback();
          } finally {
            released();
          }
        }
      );

      const coordinator = createCoordinator({ request });

      await expect(
        firstValueFrom(
          coordinator.runExclusive(
            () => throwError(() => error)
          )
        )
      ).rejects.toBe(error);

      expect(released).toHaveBeenCalledTimes(1);
    });

    it('releases the lock when the operation throws synchronously', async () => {
      const released = vi.fn();
      const error = new Error('Operation failed');

      const request = vi.fn(
        async (
          _name: string,
          _options: LockOptions,
          callback: () => Promise<string>
        ) => {
          try {
            return await callback();
          } finally {
            released();
          }
        }
      );

      const coordinator = createCoordinator({ request });

      await expect(
        firstValueFrom(
          coordinator.runExclusive<string>(() => {
            throw error;
          })
        )
      ).rejects.toBe(error);

      expect(released).toHaveBeenCalledTimes(1);
    });

    it('does not execute the operation when lock acquisition fails', async () => {
      const error = new Error('Lock acquisition failed');

      const request = vi.fn(
        () => Promise.reject(error)
      );

      const coordinator = createCoordinator({ request });
      const operation = vi.fn(() => of('result'));

      await expect(
        firstValueFrom(
          coordinator.runExclusive(operation)
        )
      ).rejects.toBe(error);

      expect(operation).not.toHaveBeenCalled();
    });
  });
});
