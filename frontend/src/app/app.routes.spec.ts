/**
 * Integrates the production route table, Angular guards and routed components
 * with RouterTestingHarness. Auth and profile signals control access decisions
 * while real language and theme services exercise preference changes across
 * navigation.
 */
import { GroupApiService } from './features/groups/data-access/group-api.service';
import { of } from 'rxjs';
import { NotificationStateService } from './features/notifications/data-access/notification-state.service';
import { MatchingStateService } from './features/matching/data-access/matching-state.service';
import { ProfileService } from './features/profile/data-access/profile.service';
import { ProfileState } from './features/profile/data-access/profile-state';
import { AuthState } from './core/auth/auth-state';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './app.routes';
import { AuthLayout } from './features/auth/components/auth-layout/auth-layout';
import { AuthApiService } from './core/auth/auth-api.service';
import { AuthService } from './core/auth/auth.service';
import { AppShell } from './layout/app-shell/app-shell';
import { NotFound } from './shared/pages/not-found/not-found';
import { getTranslocoTestingModule } from './shared/testing/transloco-testing';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from './layout/navigation/navigation.config';
import { computed, signal } from '@angular/core';
import { SidebarService } from './layout/services/sidebar.service';
import { PageTitleService } from './layout/services/page-title.service';
import { TranslocoService } from '@jsverse/transloco';
import { ThemeService } from './core/theme/theme.service';
import { LanguageService } from './core/i18n/language.service';

describe('Application routing', () => {
  const user = { id: 'student', email: 'student@tum.de', role: 'admin' as const, status: 'active' as const, suspended_until: null };
  const authState = signal<AuthState>({ status: 'authenticated', user });
  const complete = signal(true);
  const readyProfile = {
      id: 'student', first_name: 'Test', last_name: 'Student',
      degree_program: 'Informatics', degree_level: 'Bachelor', semester: 3,
      native_language: 'German', bio: null, academic_goals: null, learning_languages: null,
      created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
      is_complete: true
    };
  const profileState = signal<ProfileState>({ status: 'ready', profile: readyProfile });
  beforeEach(async () => {
    complete.set(true);
    profileState.set({ status: 'ready', profile: readyProfile });
    authState.set({ status: 'authenticated', user });
    localStorage.setItem('connecttum.theme', 'system');
    localStorage.setItem('connecttum.language', 'en');

    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );

    // TestBed builds the router and components from the actual routes. The injected signals
    // control auth and profile changes, while stubbed feature clients keep navigation local.
    await TestBed.configureTestingModule({
      imports: [getTranslocoTestingModule()],
      providers: [
        { provide: NotificationStateService, useValue: { unreadCount: signal(0), notifications: signal([]), busy: signal(false), loaded: signal(true), error: signal(null), hasMore: signal(false) } },
        { provide: MatchingStateService, useValue: { refresh: () => undefined, state: signal(null), busy: signal(false), error: signal(null) } },
        provideRouter(routes),
        { provide: GroupApiService, useValue: { getMyGroups: () => of([]) } },
        { provide: AuthApiService, useValue: { register: vi.fn(), resendCode: vi.fn() } },
        { provide: AuthService, useValue: { state: authState,
            currentUser: computed(() => {
              const state = authState();
              return state.status === 'authenticated' ? state.user : null;
            }),
            sessionGeneration: 1,
            requestLogout: vi.fn(),
            isAdmin: computed(() => {
              const state = authState();
              return state.status === 'authenticated' && state.user.role === 'admin';
            }),
            login: vi.fn(), verifyEmail: vi.fn() } },
        {
          provide: ProfileService,
          useValue: {
            isComplete: complete.asReadonly(),
            state: profileState.asReadonly(),
            profile: signal(null).asReadonly(),
            retryProfile: vi.fn(),
            updateProfile: vi.fn()
          }
        },
        {
          provide: SidebarService,
          useValue: {
            isCollapsed: signal(false).asReadonly(),
            toggle: () => undefined
          }
        }
      ]
    }).compileComponents();

    TestBed.inject(ThemeService);
    TestBed.inject(LanguageService);
  });

  // Reset the Angular test module and release the browser state used by the preference tests.
  afterEach(() => {
    TestBed.resetTestingModule();

    localStorage.removeItem('connecttum.theme');
    localStorage.removeItem('connecttum.language');

    document.documentElement.classList.remove('app-dark');
    document.documentElement.removeAttribute('lang');

    vi.unstubAllGlobals();
  });

  it('should render login outside the application shell', async () => {
    authState.set({ status: 'unauthenticated' });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/login', AuthLayout);
    expect(harness.routeNativeElement?.querySelector('app-login')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-sidebar')).toBeNull();
  });

  it.each([
    ['/register', 'app-register'],
    ['/verify-email', 'app-verify-email']
  ])('should render %s outside the application shell', async (url, selector) => {
    authState.set({ status: 'unauthenticated' });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, AuthLayout);
    expect(harness.routeNativeElement?.querySelector(selector)).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-sidebar')).toBeNull();
  });

  it('should redirect the root route to study groups', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/', AppShell);

    expect(TestBed.inject(Router).url)
      .toBe('/discover/study');

    expect(
      harness.routeNativeElement
        ?.querySelector('app-study-groups')
    ).not.toBeNull();
  });

  const destinations = [
    {
      route: '/discover/study',
      selector: 'app-study-groups'
    },
    {
      route: '/discover/language',
      selector: 'app-language-practice'
    },
    {
      route: '/groups',
      selector: 'app-my-groups'
    },
    {
      route: '/profile',
      selector: 'app-profile'
    },
    {
      route: '/settings',
      selector: 'app-settings'
    },
    {
      route: '/admin/reports',
      selector: 'app-reports'
    },
    {
      route: '/admin/feedback',
      selector: 'app-feedback'
    }
  ];

  for (const destination of destinations) {
    it(`should render ${destination.route} inside the shell`, async () => {
      const harness = await RouterTestingHarness.create();

      await harness.navigateByUrl(destination.route, AppShell);

      expect(
        harness.routeNativeElement
          ?.querySelector(destination.selector)
      ).not.toBeNull();
    });
  }

  it('should preserve the shell when navigating between feature pages', async () => {
    const harness = await RouterTestingHarness.create();

    const initialShell = await harness.navigateByUrl(
      '/discover/study',
      AppShell
    );

    const nextShell = await harness.navigateByUrl(
      '/groups',
      AppShell
    );

    expect(nextShell).toBe(initialShell);

    expect(
      harness.routeNativeElement
        ?.querySelector('app-my-groups')
    ).not.toBeNull();

    expect(
      harness.routeNativeElement
        ?.querySelector('app-study-groups')
    ).toBeNull();
  });

  it('should provide routes for every configured navigation item', async () => {
    const harness = await RouterTestingHarness.create();

    const navigationItems = [
      ...PRIMARY_NAVIGATION_ITEMS,
      ...ADMIN_NAVIGATION_ITEMS
    ];

    for (const item of navigationItems) {
      await harness.navigateByUrl(item.route, AppShell);

      expect(TestBed.inject(Router).url)
        .toBe(item.route);
    }
  });

  it('should display the not-found page for an unknown route', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/invalid', NotFound);

    expect(
      harness.routeNativeElement?.querySelector('h1')?.textContent?.trim()
    ).toBe('Page not found');
  });

  it('should display the not-found page for an unknown nested route', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/unknown/nested/path', NotFound);

    expect(
      harness.routeNativeElement?.querySelector('h1')?.textContent?.trim()
    ).toBe('Page not found');
  });

  it('should resolve the default page title after the root redirect', async () => {
    const harness = await RouterTestingHarness.create();
    const pageTitleService = TestBed.inject(PageTitleService);

    await harness.navigateByUrl('/', AppShell);

    expect(pageTitleService.titleKey()).toBe('navigation.studyGroups');
  });

  it('should resolve the correct page title for every navigation destination', async () => {
    const harness = await RouterTestingHarness.create();
    const pageTitleService = TestBed.inject(PageTitleService);

    const navigationItems = [
      ...PRIMARY_NAVIGATION_ITEMS,
      ...ADMIN_NAVIGATION_ITEMS
    ];

    for (const item of navigationItems) {
      await harness.navigateByUrl(item.route, AppShell);

      expect(pageTitleService.titleKey()).toBe(item.labelKey);
    }
  });

  it('should display the default header title after the root redirect', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/', AppShell);

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Study Groups');
  });

  it('should display the correct header title for every navigation destination', async () => {
    const harness = await RouterTestingHarness.create();
    const transloco = TestBed.inject(TranslocoService);

    const navigationItems = [
      ...PRIMARY_NAVIGATION_ITEMS,
      ...ADMIN_NAVIGATION_ITEMS
    ];

    for (const item of navigationItems) {
      await harness.navigateByUrl(item.route, AppShell);

      expect(
        harness.routeNativeElement
          ?.querySelector('.header-title')
          ?.textContent?.trim()
      ).toBe(transloco.translate(item.labelKey));
    }
  });

  it('should preserve the header component when navigating between feature pages', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/discover/study', AppShell);

    const initialHeader =
      harness.routeNativeElement?.querySelector('app-header');

    expect(initialHeader).not.toBeNull();

    await harness.navigateByUrl('/groups', AppShell);

    expect(
      harness.routeNativeElement?.querySelector('app-header')
    ).toBe(initialHeader);

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('My Groups');
  });

  it('should navigate to the profile page through the header account menu', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/discover/study', AppShell);

    const profileLink =
      harness.routeNativeElement
        ?.querySelector<HTMLButtonElement>('.header-profile');

    expect(profileLink).not.toBeNull();

    profileLink!.click();
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const link = document.body.querySelector<HTMLAnchorElement>('a[href="/profile"]');
    expect(link).not.toBeNull();
    link!.click();

    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(router.url).toBe('/profile');

    expect(
      harness.routeNativeElement?.querySelector('app-profile')
    ).not.toBeNull();

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Profile');
  });

  it('should preserve the active language in the header across navigation', async () => {
    const harness = await RouterTestingHarness.create();
    const transloco = TestBed.inject(TranslocoService);

    await harness.navigateByUrl('/discover/study', AppShell);

    transloco.setActiveLang('de');

    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Lerngruppen');

    await harness.navigateByUrl('/groups', AppShell);

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Meine Gruppen');
  });

  it('should highlight the default bottom navigation destination after the root redirect', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/', AppShell);

    expect(
      harness.routeNativeElement
        ?.querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/discover/study');
  });

  it('should synchronize the sidebar and bottom navigation for every primary destination', async () => {
    const harness = await RouterTestingHarness.create();

    for (const item of PRIMARY_NAVIGATION_ITEMS) {
      await harness.navigateByUrl(item.route, AppShell);

      expect(
        harness.routeNativeElement
          ?.querySelector('.sidebar-link-active')
          ?.getAttribute('href')
      ).toBe(item.route);

      expect(
        harness.routeNativeElement
          ?.querySelector('.bottom-navigation-link-active')
          ?.getAttribute('href')
      ).toBe(item.route);
    }
  });

  it('should synchronize the header and sidebar when navigating through the bottom navigation', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/discover/study', AppShell);

    const groupsLink =
      harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
        '.bottom-navigation-link[href="/groups"]'
      );

    expect(groupsLink).not.toBeNull();

    groupsLink!.click();

    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(router.url).toBe('/groups');

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('My Groups');

    expect(
      harness.routeNativeElement
        ?.querySelector('.sidebar-link-active')
        ?.getAttribute('href')
    ).toBe('/groups');

    expect(
      harness.routeNativeElement
        ?.querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/groups');
  });

  it('should update the bottom navigation when navigating through the header account menu', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/discover/study', AppShell);

    const profileLink =
      harness.routeNativeElement?.querySelector<HTMLButtonElement>(
        '.header-profile'
      );

    expect(profileLink).not.toBeNull();

    profileLink!.click();
    harness.detectChanges();
    await harness.fixture.whenStable();
    harness.detectChanges();
    const link = document.body.querySelector<HTMLAnchorElement>('a[href="/profile"]');
    expect(link).not.toBeNull();
    link!.click();

    await harness.fixture.whenStable();
    harness.detectChanges();

    expect(
      harness.routeNativeElement
        ?.querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/profile');
  });

  it('should preserve the bottom navigation component across feature navigation', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/discover/study', AppShell);

    const initialBottomNavigation =
      harness.routeNativeElement?.querySelector(
        'app-bottom-navigation'
      );

    expect(initialBottomNavigation).not.toBeNull();

    await harness.navigateByUrl('/settings', AppShell);

    expect(
      harness.routeNativeElement?.querySelector(
        'app-bottom-navigation'
      )
    ).toBe(initialBottomNavigation);
  });

  it('should not highlight a bottom navigation destination on administrative pages', async () => {
    const harness = await RouterTestingHarness.create();

    for (const item of ADMIN_NAVIGATION_ITEMS) {
      await harness.navigateByUrl(item.route, AppShell);

      expect(
        harness.routeNativeElement?.querySelector(
          '.bottom-navigation-link-active'
        )
      ).toBeNull();
    }
  });

  async function refreshSettings(
    harness: RouterTestingHarness
  ): Promise<void> {
    harness.detectChanges();
    await harness.fixture.whenStable();

    harness.detectChanges();
    await harness.fixture.whenStable();

    harness.detectChanges();
  }

  // Exercise the rendered preference controls and let the routed fixture settle so the shell and
  // page observe the same service update.
  async function selectSettingsOption(
    harness: RouterTestingHarness,
    groupLabelId: string,
    optionLabel: string
  ): Promise<void> {
    const group = harness.routeNativeElement
      ?.querySelector<HTMLElement>(
        `p-selectbutton[aria-labelledby="${groupLabelId}"]`
      );

    expect(group).not.toBeNull();
    expect(group).toBeDefined();

    const option = Array.from(
      group!.querySelectorAll<HTMLElement>('[role="button"]')
    ).find(
      button => button.textContent?.trim() === optionLabel
    );

    expect(option).toBeDefined();

    option!.click();

    await refreshSettings(harness);
  }

  function getSelectedSettingsOptions(
    harness: RouterTestingHarness,
    groupLabelId: string
  ): string[] {
    const group = harness.routeNativeElement
      ?.querySelector<HTMLElement>(
        `p-selectbutton[aria-labelledby="${groupLabelId}"]`
      );

    expect(group).not.toBeNull();
    expect(group).toBeDefined();

    return Array.from(
      group!.querySelectorAll<HTMLElement>(
        '[role="button"][aria-pressed="true"]'
      )
    ).map(option => option.textContent?.trim() ?? '');
  }

  it('should navigate to Settings through the sidebar', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/discover/study', AppShell);

    const settingsLink =
      harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
        '.sidebar-link[href="/settings"]'
      );

    expect(settingsLink).not.toBeNull();
    expect(settingsLink).toBeDefined();

    settingsLink!.click();

    await harness.fixture.whenStable();
    await refreshSettings(harness);

    expect(router.url).toBe('/settings');

    expect(
      harness.routeNativeElement?.querySelector('app-settings')
    ).not.toBeNull();

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Settings');

    expect(
      harness.routeNativeElement
        ?.querySelector('.sidebar-link-active')
        ?.getAttribute('href')
    ).toBe('/settings');
  });

  it('should navigate to Settings through the bottom navigation', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/discover/study', AppShell);

    const settingsLink =
      harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
        '.bottom-navigation-link[href="/settings"]'
      );

    expect(settingsLink).not.toBeNull();
    expect(settingsLink).toBeDefined();

    settingsLink!.click();

    await harness.fixture.whenStable();
    await refreshSettings(harness);

    expect(router.url).toBe('/settings');

    expect(
      harness.routeNativeElement?.querySelector('app-settings')
    ).not.toBeNull();

    expect(
      harness.routeNativeElement
        ?.querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/settings');

    expect(
      harness.routeNativeElement
        ?.querySelector('.sidebar-link-active')
        ?.getAttribute('href')
    ).toBe('/settings');
  });

  it('should update the header title when changing language through Settings', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Einstellungen');

    expect(TestBed.inject(LanguageService).language()).toBe('de');

    expect(document.documentElement.lang).toBe('de');

    expect(localStorage.getItem('connecttum.language')).toBe('de');
  });

  it('should update sidebar navigation labels when changing language through Settings', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    const labels = Array.from(
      harness.routeNativeElement!.querySelectorAll(
        'nav[aria-label="Hauptnavigation"] .sidebar-link-label'
      )
    ).map(label => label.textContent?.trim());

    expect(labels).toEqual([
      'Lerngruppen',
      'Sprachpraxis',
      'Meine Gruppen',
      'Profil',
      'Einstellungen'
    ]);
  });

  it('should update bottom navigation labels when changing language through Settings', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    const labels = Array.from(
      harness.routeNativeElement!.querySelectorAll(
        '.bottom-navigation-label'
      )
    ).map(label => label.textContent?.trim());

    expect(labels).toEqual([
      'Lernen',
      'Sprache',
      'Gruppen',
      'Profil',
      'Optionen'
    ]);
  });

  it('should preserve the language selected in Settings across feature navigation', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    await harness.navigateByUrl('/discover/study', AppShell);

    expect(
      harness.routeNativeElement
        ?.querySelector('.header-title')
        ?.textContent?.trim()
    ).toBe('Lerngruppen');

    expect(
      harness.routeNativeElement
        ?.querySelector('app-study-groups h1')
        ?.textContent?.trim()
    ).toBe('Lerngruppen');

    expect(TestBed.inject(LanguageService).language()).toBe('de');

    expect(localStorage.getItem('connecttum.language')).toBe('de');
  });

  it('should restore the selected language when returning to Settings', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    await harness.navigateByUrl('/groups', AppShell);
    await harness.navigateByUrl('/settings', AppShell);

    await refreshSettings(harness);

    expect(
      getSelectedSettingsOptions(harness, 'language-label')
    ).toEqual(['Deutsch']);
  });

  it('should apply and persist theme changes made through Settings', async () => {
    const harness = await RouterTestingHarness.create();
    const themeService = TestBed.inject(ThemeService);

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'theme-label',
      'Dark'
    );

    expect(themeService.preference()).toBe('dark');
    expect(themeService.resolvedTheme()).toBe('dark');

    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(true);

    expect(localStorage.getItem('connecttum.theme')).toBe('dark');

    await selectSettingsOption(
      harness,
      'theme-label',
      'Light'
    );

    expect(themeService.preference()).toBe('light');
    expect(themeService.resolvedTheme()).toBe('light');

    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(false);

    expect(localStorage.getItem('connecttum.theme')).toBe('light');
  });

  it('should preserve the theme selected in Settings across feature navigation', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'theme-label',
      'Dark'
    );

    await harness.navigateByUrl('/groups', AppShell);

    expect(TestBed.inject(ThemeService).preference()).toBe('dark');

    expect(
      document.documentElement.classList.contains('app-dark')
    ).toBe(true);

    expect(localStorage.getItem('connecttum.theme')).toBe('dark');
  });

  it('should restore the selected theme when returning to Settings', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    await selectSettingsOption(
      harness,
      'theme-label',
      'Dark'
    );

    await harness.navigateByUrl('/profile', AppShell);
    await harness.navigateByUrl('/settings', AppShell);

    await refreshSettings(harness);

    expect(
      getSelectedSettingsOptions(harness, 'theme-label')
    ).toEqual(['Dark']);
  });

  it('should preserve the application shell when changing preferences', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/settings', AppShell);
    await refreshSettings(harness);

    const initialShell =
      harness.routeNativeElement?.querySelector('.app-shell');

    const initialHeader =
      harness.routeNativeElement?.querySelector('app-header');

    const initialSidebar =
      harness.routeNativeElement?.querySelector('app-sidebar');

    const initialBottomNavigation =
      harness.routeNativeElement?.querySelector(
        'app-bottom-navigation'
      );

    const initialSettings =
      harness.routeNativeElement?.querySelector('app-settings');

    expect(initialShell).toBeTruthy();
    expect(initialHeader).toBeTruthy();
    expect(initialSidebar).toBeTruthy();
    expect(initialBottomNavigation).toBeTruthy();
    expect(initialSettings).toBeTruthy();

    await selectSettingsOption(
      harness,
      'theme-label',
      'Dark'
    );

    await selectSettingsOption(
      harness,
      'language-label',
      'Deutsch'
    );

    expect(router.url).toBe('/settings');

    expect(
      harness.routeNativeElement?.querySelector('.app-shell')
    ).toBe(initialShell);

    expect(
      harness.routeNativeElement?.querySelector('app-header')
    ).toBe(initialHeader);

    expect(
      harness.routeNativeElement?.querySelector('app-sidebar')
    ).toBe(initialSidebar);

    expect(
      harness.routeNativeElement?.querySelector('app-bottom-navigation')
    ).toBe(initialBottomNavigation);

    expect(
      harness.routeNativeElement?.querySelector('app-settings')
    ).toBe(initialSettings);

    expect(TestBed.inject(ThemeService).preference()).toBe('dark');
    expect(TestBed.inject(LanguageService).language()).toBe('de');
  });

  it.each(['/discover/study', '/discover/language', '/groups', '/profile', '/settings', '/admin/reports', '/admin/feedback'])('redirects guests from %s to login', async destination => {
    authState.set({ status: 'unauthenticated' });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(destination, AuthLayout);
    const router = TestBed.inject(Router);
    expect(router.url.split('?')[0]).toBe('/login');
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe(destination);
  });

  it.each(['/login', '/register', '/verify-email'])('redirects authenticated users from %s', async destination => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(destination, AppShell);
    expect(TestBed.inject(Router).url).toBe('/discover/study');
  });

  it.each(['/admin/reports', '/admin/feedback'])('rejects student access to %s', async destination => {
    authState.set({ status: 'authenticated', user: { ...user, role: 'student' } });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(destination, AppShell);
    expect(TestBed.inject(Router).url).toBe('/discover/study');
  });

  it.each(['/discover/study', '/discover/language', '/groups', '/profile', '/settings'])('redirects incomplete students from %s to onboarding', async destination => {
    authState.set({ status: 'authenticated', user: { ...user, role: 'student' } });
    complete.set(false);
    profileState.set({ status: 'ready', profile: { ...readyProfile, is_complete: false, semester: null } });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(destination, AuthLayout);
    const router = TestBed.inject(Router);
    expect(router.url.split('?')[0]).toBe('/onboarding');
    expect(router.parseUrl(router.url).queryParams['returnUrl']).toBe(destination);
    expect(harness.routeNativeElement?.querySelector('app-onboarding')).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-sidebar')).toBeNull();
  });

  it('allows a complete student to access the shell', async () => {
    authState.set({ status: 'authenticated', user: { ...user, role: 'student' } });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/groups', AppShell);
    expect(TestBed.inject(Router).url).toBe('/groups');
  });

  it.each(['student', 'admin'] as const)('redirects an eligible %s away from onboarding', async role => {
    authState.set({ status: 'authenticated', user: { ...user, role } });
    complete.set(role === 'student');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/onboarding?returnUrl=%2Fgroups', AppShell);
    expect(TestBed.inject(Router).url).toBe('/groups');
  });

  it('allows an incomplete administrator to access administrative pages', async () => {
    complete.set(false);
    profileState.set({ status: 'ready', profile: { ...readyProfile, is_complete: false, semester: null } });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/admin/reports', AppShell);
    expect(TestBed.inject(Router).url).toBe('/admin/reports');
  });

  it('preserves the destination in authentication links', async () => {
    authState.set({ status: 'unauthenticated' });
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    const destination = '/groups?tab=joined#details';
    await harness.navigateByUrl(destination, AuthLayout);
    for (const page of ['/register', '/verify-email']) {
      const link = harness.routeNativeElement?.querySelector<HTMLAnchorElement>(`a[href^="${page}?"]`);
      expect(link).not.toBeNull();
      const href = link!.getAttribute('href')!;
      expect(router.parseUrl(href).queryParams['returnUrl']).toBe(destination);
    }
  });
});
