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
});
