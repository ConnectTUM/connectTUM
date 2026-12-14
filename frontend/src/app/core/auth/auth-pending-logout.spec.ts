/**
 * Exercises logout marker persistence with storage and window doubles. The
 * fixtures model storage availability, reuse across service instances and
 * replacement by another writer.
 */
import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { AuthPendingLogout } from './auth-pending-logout';

describe('AuthPendingLogout', () => {
  const storageKey = 'connecttum.auth.pendingLogout';

  // Keeps marker data in a Map with spy-backed storage methods so tests can both simulate another
  // writer and inject failures.
  function createStorage() {
    const values = new Map<string, string>();

    const storage = {
      getItem: vi.fn(
        (key: string) => values.get(key) ?? null
      ),
      setItem: vi.fn(
        (key: string, value: string) => {
          values.set(key, value);
        }
      ),
      removeItem: vi.fn(
        (key: string) => {
          values.delete(key);
        }
      ),
    };

    return storage;
  }

  function createService(
    document: unknown
  ): AuthPendingLogout {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: document,
        },
      ],
    });

    return TestBed.inject(AuthPendingLogout);
  }

  function createServiceWithStorage(
    storage = createStorage()
  ) {
    const service = createService({
      defaultView: {
        localStorage: storage,
      },
    });

    return { service, storage };
  }

  describe('persistent storage', () => {
    it('starts without a pending logout', () => {
      const { service } = createServiceWithStorage();

      expect(service.isPending()).toBe(false);
    });

    it('detects an existing persistent marker', () => {
      const storage = createStorage();

      storage.setItem(storageKey, 'true');

      const { service } =
        createServiceWithStorage(storage);

      expect(service.isPending()).toBe(true);
    });

    it('persists the pending logout marker', () => {
      const { service, storage } =
        createServiceWithStorage();

      service.markPending();

      expect(storage.setItem)
        .toHaveBeenCalledExactlyOnceWith(
          storageKey,
          expect.stringMatching(/^logout:[0-9a-f]{32}$/)
        );

      expect(service.isPending()).toBe(true);
    });

    it('removes the persistent marker when cleared', () => {
      const { service, storage } =
        createServiceWithStorage();

      service.markPending();
      service.clear(service.getMarker()!);

      expect(storage.removeItem)
        .toHaveBeenCalledExactlyOnceWith(storageKey);

      expect(service.isPending()).toBe(false);
    });

    it('detects a marker created by another tab', () => {
      const { service, storage } =
        createServiceWithStorage();

      expect(service.isPending()).toBe(false);

      storage.setItem(storageKey, 'true');

      expect(service.isPending()).toBe(true);
    });

    it('detects marker removal by another tab', () => {
      const { service, storage } =
        createServiceWithStorage();

      service.markPending();

      expect(service.isPending()).toBe(true);

      storage.removeItem(storageKey);

      expect(service.isPending()).toBe(false);
    });

    it.each([
      '',
      'false',
      'TRUE',
      '1',
      'invalid',
    ])(
      'ignores the unsupported stored value "%s"',
      (value) => {
        const { service, storage } =
          createServiceWithStorage();

        storage.setItem(storageKey, value);

        expect(service.isPending()).toBe(false);
      }
    );

    it('preserves the marker across service recreation', () => {
      const storage = createStorage();

      const { service } =
        createServiceWithStorage(storage);

      service.markPending();

      TestBed.resetTestingModule();

      const { service: recreatedService } =
        createServiceWithStorage(storage);

      expect(recreatedService.isPending()).toBe(true);
    });
  });

  describe('storage failures', () => {
    it('uses an in-memory marker without a browser window', () => {
      const service = createService({
        defaultView: null,
      });

      expect(service.isPending()).toBe(false);

      service.markPending();

      expect(service.isPending()).toBe(true);

      service.clear(service.getMarker()!);

      expect(service.isPending()).toBe(false);
    });

    it('uses an in-memory marker when storage is unavailable', () => {
      const service = createService({
        defaultView: {},
      });

      service.markPending();

      expect(service.isPending()).toBe(true);

      service.clear(service.getMarker()!);

      expect(service.isPending()).toBe(false);
    });

    it('handles exceptions when accessing localStorage', () => {
      const service = createService({
        defaultView: {
          get localStorage(): Storage {
            throw new Error('Storage unavailable');
          },
        },
      });

      expect(service.isPending()).toBe(false);

      expect(() => {
        service.markPending();
      }).not.toThrow();

      expect(service.isPending()).toBe(true);

      expect(() => {
        service.clear(service.getMarker()!);
      }).not.toThrow();

      expect(service.isPending()).toBe(false);
    });

    it('retains the in-memory marker when persistence fails', () => {
      const { service, storage } =
        createServiceWithStorage();

      storage.setItem.mockImplementation(() => {
        throw new Error('Storage write failed');
      });

      expect(() => {
        service.markPending();
      }).not.toThrow();

      expect(service.isPending()).toBe(true);

      expect(storage.getItem(storageKey)).toBeNull();

      service.clear(service.getMarker()!);

      expect(service.isPending()).toBe(false);
    });

    it('handles storage read failures without throwing', () => {
      const { service, storage } =
        createServiceWithStorage();

      storage.getItem.mockImplementation(() => {
        throw new Error('Storage read failed');
      });

      expect(service.isPending()).toBe(false);
    });

    it('preserves the in-memory marker during storage read failures', () => {
      const { service, storage } =
        createServiceWithStorage();

      storage.setItem.mockImplementation(() => {
        throw new Error('Storage write failed');
      });

      storage.getItem.mockImplementation(() => {
        throw new Error('Storage read failed');
      });

      service.markPending();

      expect(service.isPending()).toBe(true);
    });

    it('continues detecting a persistent marker when removal fails', () => {
      const { service, storage } =
        createServiceWithStorage();

      service.markPending();

      storage.removeItem.mockImplementation(() => {
        throw new Error('Storage removal failed');
      });

      expect(() => {
        service.clear(service.getMarker()!);
      }).not.toThrow();

      expect(service.isPending()).toBe(true);
    });

    it('uses persistent storage again after a temporary write failure', () => {
      const { service, storage } =
        createServiceWithStorage();

      storage.setItem.mockImplementationOnce(() => {
        throw new Error('Temporary storage failure');
      });

      service.markPending();

      expect(service.isPending()).toBe(true);
      expect(storage.getItem(storageKey)).toBeNull();

      service.markPending();

      expect(storage.getItem(storageKey)).toMatch(/^logout:[0-9a-f]{32}$/);

      storage.removeItem(storageKey);

      expect(service.isPending()).toBe(false);
    });
  });

  // Use distinct marker identities to check that cleanup associated with an older logout preserves
  // a newer pending operation.
  describe('marker consistency', () => {
    it('generates a different identifier for each logout', () => {
      const { service } = createServiceWithStorage();
      service.markPending();
      const first = service.getMarker();
      service.markPending();
      expect(service.getMarker()).not.toBe(first);
    });

    it('preserves a newer persistent marker during older cleanup', () => {
      const { service } = createServiceWithStorage();
      service.markPending();
      const first = service.getMarker()!;
      service.markPending();
      const second = service.getMarker();
      service.clear(first);
      expect(service.getMarker()).toBe(second);
    });

    it('retains a known persistent marker during read failure', () => {
      const { service, storage } = createServiceWithStorage();
      service.markPending();
      const marker = service.getMarker();
      storage.getItem.mockImplementation(() => {
        throw new Error('Storage read failed');
      });
      expect(service.getMarker()).toBe(marker);
    });

    it('clears a legacy marker after cleanup', () => {
      const { service, storage } = createServiceWithStorage();
      storage.setItem(storageKey, 'true');
      service.clear('true');
      expect(service.isPending()).toBe(false);
    });
  });

});
