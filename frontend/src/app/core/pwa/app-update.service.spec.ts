/**
 * Exercises update state and subscription cleanup with a simulated SwUpdate
 * provider. The event subjects drive Angular’s update interface without service
 * worker installation, asset caching or offline execution.
 */
import { TestBed } from '@angular/core/testing';
import {
  SwUpdate,
  VersionEvent,
  UnrecoverableStateEvent
} from '@angular/service-worker';
import { Subject } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppUpdateService } from './app-update.service';

describe('AppUpdateService', () => {
  let versionUpdates: Subject<VersionEvent>;
  let unrecoverable: Subject<UnrecoverableStateEvent>;

  let swUpdateMock: {
    isEnabled: boolean;
    versionUpdates: Subject<VersionEvent>;
    unrecoverable: Subject<UnrecoverableStateEvent>;
  };

  // Create fresh event sources so each test controls which notifications the service observes
  // after injection.
  beforeEach(() => {
    versionUpdates = new Subject<VersionEvent>();
    unrecoverable = new Subject<UnrecoverableStateEvent>();

    swUpdateMock = {
      isEnabled: true,
      versionUpdates,
      unrecoverable
    };

    TestBed.configureTestingModule({
      providers: [
        {
          provide: SwUpdate,
          useValue: swUpdateMock
        }
      ]
    });
  });

  it('should be created', () => {
    const service = TestBed.inject(AppUpdateService);

    expect(service).toBeTruthy();
  });

  it('should initialize without an available update or unrecoverable state', () => {
    const service = TestBed.inject(AppUpdateService);

    expect(service.updateAvailable()).toBe(false);
    expect(service.unrecoverable()).toBe(false);
  });

  it('should not announce an update when a new version is only detected', () => {
    const service = TestBed.inject(AppUpdateService);

    versionUpdates.next({
      type: 'VERSION_DETECTED',
      version: {
        hash: 'new-version'
      }
    });

    expect(service.updateAvailable()).toBe(false);
  });

  it('should announce an update when a new version is ready', () => {
    const service = TestBed.inject(AppUpdateService);

    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: {
        hash: 'current-version'
      },
      latestVersion: {
        hash: 'new-version'
      }
    });

    expect(service.updateAvailable()).toBe(true);
  });

  it('should not announce an update when installation fails', () => {
    const service = TestBed.inject(AppUpdateService);

    versionUpdates.next({
      type: 'VERSION_INSTALLATION_FAILED',
      version: {
        hash: 'new-version'
      },
      error: 'Installation failed'
    });

    expect(service.updateAvailable()).toBe(false);
  });

  it('should detect an unrecoverable application state', () => {
    const service = TestBed.inject(AppUpdateService);

    unrecoverable.next({
      type: 'UNRECOVERABLE_STATE',
      reason: 'A required application resource is unavailable'
    });

    expect(service.unrecoverable()).toBe(true);
  });

  it('should ignore service worker events when disabled', () => {
    swUpdateMock.isEnabled = false;

    const service = TestBed.inject(AppUpdateService);

    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: {
        hash: 'current-version'
      },
      latestVersion: {
        hash: 'new-version'
      }
    });

    unrecoverable.next({
      type: 'UNRECOVERABLE_STATE',
      reason: 'Resource unavailable'
    });

    expect(service.updateAvailable()).toBe(false);
    expect(service.unrecoverable()).toBe(false);
  });

  it('should unsubscribe from events on destruction', () => {
    TestBed.inject(AppUpdateService);

    expect(versionUpdates.observed).toBe(true);
    expect(unrecoverable.observed).toBe(true);

    TestBed.resetTestingModule();

    expect(versionUpdates.observed).toBe(false);
    expect(unrecoverable.observed).toBe(false);
  });
});
