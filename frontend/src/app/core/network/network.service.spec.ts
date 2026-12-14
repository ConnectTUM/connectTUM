/**
 * Exercises the browser online hint, synthetic connectivity events and listener
 * cleanup. The navigator getter and dispatched events provide controlled inputs
 * without testing API reachability.
 */
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkService } from './network.service';

describe('NetworkService', () => {
  beforeEach(() => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });

  it('should be created', () => {
    const service = TestBed.inject(NetworkService);

    expect(service).toBeTruthy();
  });

  it('should initialize as online when the browser is online', () => {
    const service = TestBed.inject(NetworkService);

    expect(service.isOnline()).toBe(true);
    expect(service.isOffline()).toBe(false);
  });

  it('should initialize as offline when the browser is offline', () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);

    const service = TestBed.inject(NetworkService);

    expect(service.isOnline()).toBe(false);
    expect(service.isOffline()).toBe(true);
  });

  it('should detect when the browser goes offline', () => {
    const service = TestBed.inject(NetworkService);

    window.dispatchEvent(new Event('offline'));

    expect(service.isOnline()).toBe(false);
    expect(service.isOffline()).toBe(true);
  });

  it('should detect when the browser comes back online', () => {
    const service = TestBed.inject(NetworkService);

    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));

    expect(service.isOnline()).toBe(true);
    expect(service.isOffline()).toBe(false);
  });

  it('should remove event listeners on destruction', () => {
    const addListenerSpy = vi.spyOn(window, 'addEventListener');
    const removeListenerSpy = vi.spyOn(window, 'removeEventListener');

    TestBed.inject(NetworkService);

    const onlineListener = addListenerSpy.mock.calls.find(
      ([type]) => type === 'online'
    )?.[1];

    const offlineListener = addListenerSpy.mock.calls.find(
      ([type]) => type === 'offline'
    )?.[1];

    expect(onlineListener).toBeDefined();
    expect(offlineListener).toBeDefined();

    TestBed.resetTestingModule();

    expect(removeListenerSpy).toHaveBeenCalledWith(
      'online', onlineListener
    );

    expect(removeListenerSpy).toHaveBeenCalledWith(
      'offline', offlineListener
    );
  });
});
