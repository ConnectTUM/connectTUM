/**
 * Exercises recovery dispatch and listener cleanup using synthetic document and
 * window events, a writable connectivity signal and an AuthService spy. Session
 * outcomes are controlled by the recovery observable.
 */
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { NetworkService } from '../network/network.service';
import { AuthLifecycleService } from './auth-lifecycle.service';
import { AuthService } from './auth.service';

describe('AuthLifecycleService', () => {
  const online = signal(true);
  const recoverSession = vi.fn();

  beforeEach(() => {
    online.set(true);

    recoverSession.mockReset();
    recoverSession.mockReturnValue(of(undefined));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: NetworkService,
          useValue: {
            isOnline: online.asReadonly(),
          },
        },
        {
          provide: AuthService,
          useValue: {
            recoverSession,
          },
        },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  // Inject the lifecycle service and run Angular synchronization to establish the initial
  // connectivity observation before changing it.
  function initialize(): void {
    TestBed.inject(AuthLifecycleService);
    TestBed.tick();
  }

  it('does not initiate recovery on initialization', () => {
    initialize();

    expect(recoverSession).not.toHaveBeenCalled();
  });

  it('recovers when the document becomes visible', () => {
    vi.spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible');

    initialize();

    document.dispatchEvent(
      new Event('visibilitychange')
    );

    expect(recoverSession)
      .toHaveBeenCalledExactlyOnceWith(true);
  });

  it('does not recover when the document becomes hidden', () => {
    vi.spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');

    initialize();

    document.dispatchEvent(
      new Event('visibilitychange')
    );

    expect(recoverSession).not.toHaveBeenCalled();
  });

  it('recovers when the browser fires pageshow', () => {
    initialize();

    window.dispatchEvent(new Event('pageshow'));

    expect(recoverSession)
      .toHaveBeenCalledExactlyOnceWith(true);
  });

  it('passes offline status to recovery', () => {
    online.set(false);

    initialize();

    window.dispatchEvent(new Event('pageshow'));

    expect(recoverSession)
      .toHaveBeenCalledExactlyOnceWith(false);
  });

  it('does not initiate recovery when connectivity is lost', async () => {
    initialize();

    online.set(false);
    TestBed.tick();

    await Promise.resolve();

    expect(recoverSession).not.toHaveBeenCalled();
  });

  it('recovers when connectivity returns', async () => {
    initialize();

    online.set(false);
    TestBed.tick();

    online.set(true);
    TestBed.tick();

    await Promise.resolve();

    expect(recoverSession)
      .toHaveBeenCalledExactlyOnceWith(true);
  });

  it('recovers when an initially offline application reconnects', async () => {
    online.set(false);

    initialize();

    expect(recoverSession).not.toHaveBeenCalled();

    online.set(true);
    TestBed.tick();

    await Promise.resolve();

    expect(recoverSession)
      .toHaveBeenCalledExactlyOnceWith(true);
  });

  it('does not recover repeatedly while connectivity remains unchanged', async () => {
    initialize();

    online.set(true);
    TestBed.tick();
    TestBed.tick();

    await Promise.resolve();

    expect(recoverSession).not.toHaveBeenCalled();
  });

  it('handles recovery errors without an unhandled exception', () => {
    recoverSession.mockReturnValue(
      throwError(() => new Error('Recovery failed'))
    );

    initialize();

    expect(() => {
      window.dispatchEvent(new Event('pageshow'));
    }).not.toThrow();

    expect(recoverSession).toHaveBeenCalledTimes(1);
  });

  it('removes browser event listeners on destruction', () => {
    vi.spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('visible');

    initialize();

    TestBed.resetTestingModule();

    document.dispatchEvent(
      new Event('visibilitychange')
    );

    window.dispatchEvent(new Event('pageshow'));

    expect(recoverSession).not.toHaveBeenCalled();
  });

  // Tear down the service before the reconnect work can run so a late call would be observable in
  // the recovery spy.
  it('does not execute queued recovery after destruction', async () => {
    online.set(false);

    initialize();

    online.set(true);
    TestBed.tick();

    TestBed.resetTestingModule();

    await Promise.resolve();

    expect(recoverSession).not.toHaveBeenCalled();
  });
});
