/**
 * Exercises root rendering and recovery with a test route table, controlled
 * session state and simulated browser events. The fixture checks viewport
 * visibility, route replacement and banner persistence without running
 * application bootstrap initializers.
 */
import { Component, inject, OnDestroy, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import {
  SwUpdate,
  UnrecoverableStateEvent,
  VersionEvent
} from '@angular/service-worker';
import { TranslocoService } from '@jsverse/transloco';
import { Observable, of, Subject, throwError } from 'rxjs';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';
import { ProfileService } from './features/profile/data-access/profile.service';
import { App } from './app';
import { AuthError } from './core/auth/auth-error';
import { AuthService } from './core/auth/auth.service';
import { authGuard } from './core/auth/guards/auth.guard';
import { adminGuard } from './core/auth/guards/admin.guard';
import { AuthState } from './core/auth/auth-state';
import { NetworkService } from './core/network/network.service';
import { AppUpdateService } from './core/pwa/app-update.service';
import { getTranslocoTestingModule } from './shared/testing/transloco-testing';

@Component({
  selector: 'app-first-test-page',
  template: '<h1>First test page</h1>'
})
class FirstTestPage {}

@Component({
  selector: 'app-second-test-page',
  template: '<h1>Second test page</h1>'
})
class SecondTestPage {}

// Capture the account at construction and record destruction so tests can distinguish a hidden
// page instance from one replaced after an ownership change.
@Component({
  selector: 'app-owned-test-page',
  template: '<p class="private-owner">{{ ownerId }}</p>'
})
class OwnedTestPage implements OnDestroy {
  static destroyed: string[] = [];
  readonly owner = inject(AuthService).state();
  readonly ownerId = this.owner.status === 'authenticated' ? this.owner.user.id : '';

  ngOnDestroy(): void {
    OwnedTestPage.destroyed.push(this.ownerId);
  }
}

describe('App', () => {
  let fixture: ComponentFixture<App>;
  const authState = signal<AuthState>({ status: 'unauthenticated' });
  const recoverSession = vi.fn<(online?: boolean, mode?: 'automatic' | 'manual') => Observable<void>>();
  let versionUpdates: Subject<VersionEvent>;
  let unrecoverable: Subject<UnrecoverableStateEvent>;

  beforeEach(async () => {
    authState.set({ status: 'unauthenticated' });
    OwnedTestPage.destroyed = [];
    recoverSession.mockReset();
    recoverSession.mockReturnValue(of(undefined));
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
        { provide: ProfileService, useValue: { isComplete: signal(true) } },
        {
          provide: AuthService,
          useValue: { state: authState, recoverSession }
        },
        provideRouter([
          {
            path: 'groups',
            component: FirstTestPage,
            canActivate: [() => authState().status !== 'unavailable']
          },
          {
            path: 'login',
            data: { guestOnly: true },
            component: SecondTestPage
          },
          { path: 'register', component: SecondTestPage, data: { guestOnly: true } },
          { path: 'verify-email', component: SecondTestPage, data: { guestOnly: true } },
          {
            path: 'profile',
            component: OwnedTestPage,
            canActivate: [authGuard],
            data: { access: 'authenticated' }
          },
          {
            path: 'admin/reports',
            component: OwnedTestPage,
            canActivate: [adminGuard],
            data: { access: 'admin' }
          },
          {
            path: 'discover/study',
            component: SecondTestPage,
            canActivate: [authGuard],
            data: { access: 'authenticated' }
          },
          {
            path: 'first',
            component: FirstTestPage
          },
          {
            path: 'second',
            component: SecondTestPage
          },
          { path: '**', component: SecondTestPage }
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

  // Run change detection around stabilization so queued routing, signal effects and translated
  // bindings are reflected before reading the DOM.
  async function refresh(): Promise<void> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function navigateTo(route: string): Promise<void> {
    await TestBed.inject(Router).navigateByUrl(route);
    await refresh();
  }

  // Dispatch connectivity events and emit update events through the SwUpdate stub. These inputs
  // model browser signals without changing connectivity or installing a worker.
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
  async function rejectNavigation(): Promise<void> {
    authState.set({ status: 'unavailable' });
    expect(await TestBed.inject(Router).navigateByUrl('/groups')).toBe(false);
    await refresh();
  }

  function recoveryButtons(): HTMLButtonElement[] {
    return Array.from(getElement().querySelectorAll<HTMLButtonElement>(
      'app-session-status button'
    ));
  }

  it('should hide the viewport while initializing and show it after resolution', async () => {
    authState.set({ status: 'initializing' });
    await refresh();
    expect(getElement().textContent).toContain('Restoring your session');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
    authState.set({ status: 'unauthenticated' });
    await refresh();
    expect(getElement().querySelector('app-session-status')).toBeNull();
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

  it('should show recovery after rejected navigation', async () => {
    await rejectNavigation();
    expect(getElement().textContent).toContain('Session temporarily unavailable');
    expect(recoveryButtons()).toHaveLength(2);
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
  });

  it('should disable retry offline', async () => {
    await rejectNavigation();
    await goOffline();
    expect(recoveryButtons()[0].disabled).toBe(true);
    recoveryButtons()[0].click();
    expect(recoverSession).not.toHaveBeenCalled();
    await goOnline();
    expect(recoveryButtons()[0].disabled).toBe(false);
  });

  // Keep the recovery Subject pending across repeated clicks so the in-progress guard is exercised
  // before the observable settles.
  it('should prevent duplicate retries while recovery is running', async () => {
    await rejectNavigation();
    const response = new Subject<void>();
    recoverSession.mockReturnValue(response);
    const button = recoveryButtons()[0];
    button.click();
    button.click();
    await refresh();
    expect(recoverSession).toHaveBeenCalledTimes(1);
    expect(recoveryButtons().every(item => item.disabled)).toBe(true);
    response.complete();
    await refresh();
    expect(recoveryButtons()[0].disabled).toBe(false);
  });

  it('should keep recovery available after a failed retry', async () => {
    await rejectNavigation();
    const response = new Subject<void>();
    recoverSession.mockReturnValue(response);
    recoveryButtons()[0].click();
    response.error(new Error('Recovery failed'));
    await refresh();
    expect(recoveryButtons()[0].disabled).toBe(false);
  });

  it('requests manual session recovery when retry is clicked', async () => {
    await rejectNavigation();
    recoveryButtons()[0].click();
    await refresh();
    expect(recoverSession).toHaveBeenCalledExactlyOnceWith(true, 'manual');
  });

  it.each([
    { code: 'REFRESH_COOLDOWN_ACTIVE', message: 'The service is temporarily limiting requests.' },
    { code: 'REFRESH_BLOCKED', message: 'Session recovery is blocked.' }
  ] as const)('announces $code and keeps login available', async ({ code, message }) => {
    await rejectNavigation();
    recoverSession.mockReturnValue(throwError(() => new AuthError(code)));
    recoveryButtons()[0].click();
    await refresh();
    expect(getElement().querySelector('app-session-status [role="status"]')?.textContent).toContain(message);
    expect(recoveryButtons()[1].disabled).toBe(false);
  });

  it('clears restriction feedback on the next retry', async () => {
    await rejectNavigation();
    recoverSession.mockReturnValueOnce(throwError(() => new AuthError('REFRESH_COOLDOWN_ACTIVE')));
    recoveryButtons()[0].click();
    await refresh();
    expect(getElement().textContent).toContain('The service is temporarily limiting requests.');
    recoveryButtons()[0].click();
    await refresh();
    expect(getElement().textContent).not.toContain('The service is temporarily limiting requests.');
  });

  it('does not retain restriction feedback after session resolution', async () => {
    await rejectNavigation();
    recoverSession.mockReturnValueOnce(throwError(() => new AuthError('REFRESH_BLOCKED')));
    recoveryButtons()[0].click();
    await refresh();
    expect(getElement().textContent).toContain('Session recovery is blocked.');
    authState.set({ status: 'unauthenticated' });
    await refresh();
    await rejectNavigation();
    expect(getElement().textContent).not.toContain('Session recovery is blocked.');
  });

  it('should resume rejected navigation after automatic resolution', async () => {
    await rejectNavigation();
    authState.set({ status: 'unauthenticated' });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/groups');
    expect(getElement().querySelector('app-session-status')).toBeNull();
    expect(recoverSession).not.toHaveBeenCalled();
  });

  it('should preserve the destination when choosing manual login', async () => {
    await rejectNavigation();
    recoveryButtons()[1].click();
    await refresh();
    const router = TestBed.inject(Router);
    expect(router.url.split('?')[0]).toBe('/login');
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/groups');
    expect(getElement().querySelector('app-session-status')).toBeNull();
  });

  const student = { id: 'student', email: 'student@tum.de', role: 'student' as const, status: 'active' as const, suspended_until: null };

  it('redirects an active protected page after confirmed session loss', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    authState.set({ status: 'unauthenticated' });
    await refresh();
    const router = TestBed.inject(Router);
    expect(router.url.split('?')[0]).toBe('/login');
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe('/profile');
  });

  it('hides an active protected page during temporary session loss and restores it', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    authState.set({ status: 'unavailable' });
    await refresh();
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
    expect(getElement().querySelector('app-session-status')).not.toBeNull();
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/profile');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

  it('redirects an active administrator page after demotion', async () => {
    authState.set({ status: 'authenticated', user: { ...student, role: 'admin' } });
    await navigateTo('/admin/reports');
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/discover/study');
  });

  it('resumes a real guarded navigation after session recovery', async () => {
    authState.set({ status: 'unavailable' });
    await navigateTo('/profile');
    expect(getElement().querySelector('app-session-status')).not.toBeNull();
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/profile');
    expect(getElement().querySelector('app-session-status')).toBeNull();
  });

  const otherStudent = { ...student, id: 'other-student', email: 'other@tum.de' };

  function privatePage(): HTMLElement | null {
    return getElement().querySelector('.private-owner');
  }

  it('preserves the component instance during same-user recovery', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    const original = privatePage();
    expect(original?.textContent).toBe(student.id);
    authState.set({ status: 'unavailable' });
    await refresh();
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
    authState.set({ status: 'authenticated', user: { ...student } });
    await refresh();
    expect(privatePage()).toBe(original);
    expect(OwnedTestPage.destroyed).toEqual([]);
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

  it('destroys the previous account component and restores the original destination', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile?tab=details#bio');
    const original = privatePage();
    expect(original?.textContent).toBe(student.id);
    authState.set({ status: 'unavailable' });
    await refresh();
    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();
    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(privatePage()).not.toBe(original);
    expect(privatePage()?.textContent).toBe(otherStudent.id);
    expect(TestBed.inject(Router).url).toBe('/profile?tab=details#bio');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

  it('replaces components even when the identity changes without an intermediate rendered state', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();
    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(privatePage()?.textContent).toBe(otherStudent.id);
  });

  it('destroys private components on confirmed logout', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    authState.set({ status: 'unauthenticated' });
    await refresh();
    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(privatePage()).toBeNull();
    expect(TestBed.inject(Router).url.split('?')[0]).toBe('/login');
  });

  it('does not recreate an administrator page for a different student account', async () => {
    authState.set({ status: 'authenticated', user: { ...student, role: 'admin' } });
    await navigateTo('/admin/reports');
    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();
    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(privatePage()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/discover/study');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

  it.each(['login', 'register', 'verify-email'])('redirects an active %s page after authentication', async (page) => {
    await navigateTo(`/${page}?returnUrl=%2Fprofile%3Ftab%3Ddetails%23bio`);
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/profile?tab=details#bio');
  });

  it.each(['/login', '/login?returnUrl=https%3A%2F%2Fexample.com'])('uses the default destination from %s', async (url) => {
    await navigateTo(url);
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/discover/study');
  });

  it('does not redirect a public page after authentication', async () => {
    await navigateTo('/first');
    authState.set({ status: 'authenticated', user: student });
    await refresh();
    expect(TestBed.inject(Router).url).toBe('/first');
  });

  function spyOnReplacementReload() {
    // Avoid real browser navigation in jsdom while verifying the fallback target.
    return vi.spyOn(fixture.componentInstance as unknown as {
      reloadProtectedDestination(destination: string): void;
    }, 'reloadProtectedDestination').mockImplementation(() => undefined);
  }

  // Fail navigation at different stages of replacement to observe whether the old view stays
  // hidden, when it is destroyed, and which destination is passed to the reload fallback.
  it('keeps the previous account hidden when leaving the protected tree fails', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile?tab=details#bio');
    const router = TestBed.inject(Router);
    const reload = spyOnReplacementReload();
    const navigation = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(false);

    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();
    await refresh();

    expect(navigation).toHaveBeenCalledTimes(1);
    expect(navigation).toHaveBeenCalledWith('/__session-transition', { skipLocationChange: true });
    expect(reload).toHaveBeenCalledExactlyOnceWith('/profile?tab=details#bio');
    expect(privatePage()?.textContent).toBe(student.id);
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
  });

  it('keeps the transitional page hidden when reentering the destination fails', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    const router = TestBed.inject(Router);
    const reload = spyOnReplacementReload();
    const navigate = router.navigateByUrl.bind(router);
    vi.spyOn(router, 'navigateByUrl').mockImplementation((url, extras) => {
      return url === '/__session-transition' ? navigate(url, extras) : Promise.resolve(false);
    });

    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();

    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(router.url).toBe('/__session-transition');
    expect(reload).toHaveBeenCalledExactlyOnceWith('/profile');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
  });

  it('falls back safely when transitional navigation rejects with an error', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    const reload = spyOnReplacementReload();
    const error = new Error('Test navigation failure');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockRejectedValue(error);

    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();

    expect(log).toHaveBeenCalledWith('Protected route replacement failed', error);
    expect(reload).toHaveBeenCalledExactlyOnceWith('/profile');
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(true);
  });

  it('accepts an intervening navigation to a safe public page without reloading', async () => {
    authState.set({ status: 'authenticated', user: student });
    await navigateTo('/profile');
    const router = TestBed.inject(Router);
    const reload = spyOnReplacementReload();
    const navigate = router.navigateByUrl.bind(router);
    vi.spyOn(router, 'navigateByUrl').mockImplementation(async (url, extras) => {
      if (url === '/__session-transition') {
        await navigate('/first');
        return false;
      }
      return navigate(url, extras);
    });

    authState.set({ status: 'authenticated', user: otherStudent });
    await refresh();

    expect(router.url).toBe('/first');
    expect(OwnedTestPage.destroyed).toEqual([student.id]);
    expect(reload).not.toHaveBeenCalled();
    expect(getElement().querySelector<HTMLElement>('.app-viewport')?.hidden).toBe(false);
  });

});
