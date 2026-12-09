import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { routes } from './app.routes';
import { AppShell } from './layout/app-shell/app-shell';
import { NotFound } from './shared/pages/not-found/not-found';
import { getTranslocoTestingModule } from './shared/testing/transloco-testing';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from './layout/navigation/navigation.config';
import { signal } from '@angular/core';
import { SidebarService } from './layout/services/sidebar.service';
import { PageTitleService } from './layout/services/page-title.service';
import { TranslocoService } from '@jsverse/transloco';

describe('Application routing', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [getTranslocoTestingModule()],
      providers: [
        provideRouter(routes),
        {
          provide: SidebarService,
          useValue: {
            isCollapsed: signal(false).asReadonly(),
            toggle: () => undefined
          }
        }
      ]
    }).compileComponents();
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

  it('should navigate to the profile page through the header profile link', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);

    await harness.navigateByUrl('/discover/study', AppShell);

    const profileLink =
      harness.routeNativeElement
        ?.querySelector<HTMLAnchorElement>('.header-profile');

    expect(profileLink).not.toBeNull();

    profileLink!.click();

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

  it('should update the bottom navigation when navigating through the header profile link', async () => {
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/discover/study', AppShell);

    const profileLink =
      harness.routeNativeElement?.querySelector<HTMLAnchorElement>(
        '.header-profile'
      );

    expect(profileLink).not.toBeNull();

    profileLink!.click();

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
});
