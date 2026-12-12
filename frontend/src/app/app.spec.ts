import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import {
  SwUpdate,
  UnrecoverableStateEvent,
  VersionEvent
} from '@angular/service-worker';
import { TranslocoService } from '@jsverse/transloco';
import { Subject } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';
import { App } from './app';
import { NetworkService } from './core/network/network.service';
import { AppUpdateService } from './core/pwa/app-update.service';
import { getTranslocoTestingModule } from './shared/testing/transloco-testing';

@Component({
  template: '<h1>First test page</h1>'
})
class FirstTestPage {}

@Component({
  template: '<h1>Second test page</h1>'
})
class SecondTestPage {}

describe('App', () => {
  let fixture: ComponentFixture<App>;
  let versionUpdates: Subject<VersionEvent>;
  let unrecoverable: Subject<UnrecoverableStateEvent>;

  beforeEach(async () => {
    versionUpdates = new Subject<VersionEvent>();
    unrecoverable = new Subject<UnrecoverableStateEvent>();

    vi.spyOn(window.navigator, 'onLine', 'get')
      .mockReturnValue(true);

    await TestBed.configureTestingModule({
      imports: [
        App,
        getTranslocoTestingModule()
      ],
      providers: [
        provideRouter([
          {
            path: 'first',
            component: FirstTestPage
          },
          {
            path: 'second',
            component: SecondTestPage
          }
        ]),
        {
          provide: SwUpdate,
          useValue: {
            isEnabled: true,
            versionUpdates: versionUpdates.asObservable(),
            unrecoverable: unrecoverable.asObservable()
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(App);

    await refresh();
  });

  afterEach(() => {
    TestBed.resetTestingModule();

    versionUpdates.complete();
    unrecoverable.complete();

    vi.restoreAllMocks();
  });

  function getElement(): HTMLElement {
    return fixture.nativeElement;
  }

  async function refresh(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function navigateTo(route: string): Promise<void> {
    await TestBed.inject(Router).navigateByUrl(route);
    await refresh();
  }

  async function goOffline(): Promise<void> {
    window.dispatchEvent(new Event('offline'));
    await refresh();
  }

  async function goOnline(): Promise<void> {
    window.dispatchEvent(new Event('online'));
    await refresh();
  }

  async function announceUpdate(): Promise<void> {
    versionUpdates.next({
      type: 'VERSION_READY',
      currentVersion: {
        hash: 'current-version'
      },
      latestVersion: {
        hash: 'latest-version'
      }
    });

    await refresh();
  }

  async function announceUnrecoverableState(): Promise<void> {
    unrecoverable.next({
      type: 'UNRECOVERABLE_STATE',
      reason: 'Test unrecoverable state'
    });

    await refresh();
  }

  function getOfflineBanner(): HTMLElement | null {
    return getElement().querySelector('.offline-banner');
  }

  function getUpdateBanner(): HTMLElement | null {
    return getElement().querySelector('.update-banner');
  }

  function getUpdateButton(): HTMLButtonElement {
    const button = getElement().querySelector<HTMLButtonElement>(
      '.update-banner button'
    );

    expect(button).not.toBeNull();

    return button!;
  }

  it('should create the app', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('should contain a router outlet', () => {
    expect(
      getElement().querySelector('router-outlet')
    ).not.toBeNull();
  });

  it('should contain the root router outlet inside the application viewport', () => {
    expect(
      getElement().querySelector('.app-viewport > router-outlet')
    ).not.toBeNull();
  });

  it('should render both banner components outside the application viewport', () => {
    const element = getElement();

    const offlineBanner =
      element.querySelector('app-offline-banner');

    const updateBanner =
      element.querySelector('app-update-banner');

    const viewport =
      element.querySelector('.app-viewport');

    expect(offlineBanner).not.toBeNull();
    expect(updateBanner).not.toBeNull();
    expect(viewport).not.toBeNull();

    expect(offlineBanner!.parentElement).toBe(element);
    expect(updateBanner!.parentElement).toBe(element);

    expect(viewport!.contains(offlineBanner)).toBe(false);
    expect(viewport!.contains(updateBanner)).toBe(false);
  });

  it('should render the banners before the application viewport', () => {
    const children = Array.from(getElement().children);

    const offlineBannerIndex = children.findIndex(
      element => element.matches('app-offline-banner')
    );

    const updateBannerIndex = children.findIndex(
      element => element.matches('app-update-banner')
    );

    const viewportIndex = children.findIndex(
      element => element.matches('.app-viewport')
    );

    expect(offlineBannerIndex).toBeGreaterThanOrEqual(0);
    expect(updateBannerIndex).toBeGreaterThan(offlineBannerIndex);
    expect(viewportIndex).toBeGreaterThan(updateBannerIndex);
  });

  it('should hide both notifications under normal conditions', () => {
    expect(getOfflineBanner()).toBeNull();
    expect(getUpdateBanner()).toBeNull();
  });

  it('should display the offline notification when connectivity is lost', async () => {
    await goOffline();

    expect(TestBed.inject(NetworkService).isOffline())
      .toBe(true);

    expect(getOfflineBanner()).not.toBeNull();

    expect(getOfflineBanner()?.textContent?.trim())
      .toBe(
        "You're offline. Some features are temporarily unavailable."
      );

    expect(getUpdateBanner()).toBeNull();
  });

  it('should hide the offline notification when connectivity is restored', async () => {
    await goOffline();

    expect(getOfflineBanner()).not.toBeNull();

    await goOnline();

    expect(TestBed.inject(NetworkService).isOnline())
      .toBe(true);

    expect(getOfflineBanner()).toBeNull();
  });

  it('should display the update notification when a new version is ready', async () => {
    await announceUpdate();

    expect(TestBed.inject(AppUpdateService).updateAvailable())
      .toBe(true);

    expect(getUpdateBanner()).not.toBeNull();

    expect(getUpdateBanner()?.textContent)
      .toContain('A new version of ConnectTUM is available.');

    expect(getUpdateButton().disabled).toBe(false);
  });

  it('should display both notifications when an update is available while offline', async () => {
    await announceUpdate();
    await goOffline();

    expect(getOfflineBanner()).not.toBeNull();
    expect(getUpdateBanner()).not.toBeNull();

    expect(getUpdateButton().disabled).toBe(true);
  });

  it('should preserve the update notification and enable its button when connectivity is restored', async () => {
    await announceUpdate();
    await goOffline();

    expect(getUpdateButton().disabled).toBe(true);

    await goOnline();

    expect(getOfflineBanner()).toBeNull();
    expect(getUpdateBanner()).not.toBeNull();

    expect(getUpdateButton().disabled).toBe(false);

    expect(TestBed.inject(AppUpdateService).updateAvailable())
      .toBe(true);
  });

  it('should prioritize recovery when an unrecoverable state occurs while offline', async () => {
    await announceUpdate();
    await goOffline();
    await announceUnrecoverableState();

    expect(TestBed.inject(AppUpdateService).unrecoverable())
      .toBe(true);

    expect(getOfflineBanner()).not.toBeNull();

    expect(
      getElement().querySelector('.update-banner--warning')
    ).not.toBeNull();

    expect(
      getElement().querySelectorAll('.update-banner').length
    ).toBe(1);

    expect(getUpdateButton().textContent?.trim())
      .toBe('Reload application');

    expect(getUpdateButton().disabled).toBe(true);
  });

  it('should preserve banner components across route navigation', async () => {
    await navigateTo('/first');

    const initialOfflineBanner =
      getElement().querySelector('app-offline-banner');

    const initialUpdateBanner =
      getElement().querySelector('app-update-banner');

    expect(initialOfflineBanner).not.toBeNull();
    expect(initialUpdateBanner).not.toBeNull();

    await navigateTo('/second');

    expect(
      getElement().querySelector('app-offline-banner')
    ).toBe(initialOfflineBanner);

    expect(
      getElement().querySelector('app-update-banner')
    ).toBe(initialUpdateBanner);

    expect(
      getElement()
        .querySelector('.app-viewport h1')
        ?.textContent?.trim()
    ).toBe('Second test page');
  });

  it('should preserve active notifications across route navigation', async () => {
    await navigateTo('/first');

    await announceUpdate();
    await goOffline();

    expect(getOfflineBanner()).not.toBeNull();
    expect(getUpdateBanner()).not.toBeNull();

    await navigateTo('/second');

    expect(getOfflineBanner()).not.toBeNull();
    expect(getUpdateBanner()).not.toBeNull();

    expect(getUpdateButton().disabled).toBe(true);

    expect(
      getElement()
        .querySelector('.app-viewport h1')
        ?.textContent?.trim()
    ).toBe('Second test page');
  });

  it('should translate both active notifications when the application language changes', async () => {
    await announceUpdate();
    await goOffline();

    TestBed.inject(TranslocoService).setActiveLang('de');

    await refresh();

    expect(getOfflineBanner()?.textContent?.trim())
      .toBe(
        'Du bist offline. Einige Funktionen sind vorübergehend nicht verfügbar.'
      );

    expect(
      getUpdateBanner()
        ?.querySelector('.update-message')
        ?.textContent?.trim()
    ).toBe(
      'Eine neue Version von ConnectTUM ist verfügbar.'
    );

    expect(getUpdateButton().textContent?.trim())
      .toBe('Jetzt aktualisieren');

    expect(getUpdateButton().disabled).toBe(true);
  });
});
