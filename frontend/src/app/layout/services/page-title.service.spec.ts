/**
 * Exercises title-key selection with an Angular router and synthetic route
 * data. The routes isolate ancestor fallback, redirects, cancelled navigation
 * and initialization after navigation.
 */
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { PageTitleService } from './page-title.service';

describe('PageTitleService', () => {
  let service: PageTitleService;
  let router: Router;

  // Include nested, untitled and invalid entries to distinguish the deepest usable title from a
  // simple leaf lookup.
  const testRoutes: Routes = [
    {
      path: '',
      pathMatch: 'full',
      redirectTo: 'discover/study'
    },
    {
      path: 'discover/study',
      data: {
        titleKey: 'navigation.studyGroups'
      },
      children: []
    },
    {
      path: 'discover/language',
      data: {
        titleKey: 'navigation.languagePractice'
      },
      children: []
    },
    {
      path: 'groups',
      data: {
        titleKey: 'navigation.myGroups'
      },
      children: [
        {
          path: 'details',
          data: {
            titleKey: 'groups.details'
          },
          children: [
            {
              path: 'chat',
              data: {
                titleKey: 'groups.chat'
              },
              children: []
            }
          ]
        },
        {
          path: 'untitled',
          children: []
        }
      ]
    },
    {
      path: 'profile',
      data: {
        titleKey: 'navigation.profile'
      },
      children: []
    },
    {
      path: 'untitled',
      children: []
    },
    {
      path: 'empty-title',
      data: {
        titleKey: ''
      },
      children: []
    },
    {
      path: 'whitespace-title',
      data: {
        titleKey: '   '
      },
      children: []
    },
    {
      path: 'invalid-title',
      data: {
        titleKey: 123
      },
      children: []
    },
    {
      path: 'blocked',
      data: {
        titleKey: 'blocked.title'
      },
      canActivate: [() => false],
      children: []
    },
    {
      path: '**',
      children: []
    }
  ];

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(testRoutes)
      ]
    });

    router = TestBed.inject(Router);
    service = TestBed.inject(PageTitleService);
  });

  it('should create', () => {
    expect(service).toBeTruthy();
  });

  it('should initially use the application name as the fallback title', () => {
    expect(service.titleKey()).toBe('common.appName');
  });

  it('should resolve the title after navigation', async () => {
    await router.navigateByUrl('/discover/study');

    expect(service.titleKey()).toBe('navigation.studyGroups');
  });

  it('should update the title when navigating between pages', async () => {
    await router.navigateByUrl('/discover/study');

    expect(service.titleKey()).toBe('navigation.studyGroups');

    await router.navigateByUrl('/discover/language');

    expect(service.titleKey()).toBe('navigation.languagePractice');

    await router.navigateByUrl('/profile');

    expect(service.titleKey()).toBe('navigation.profile');
  });

  it('should resolve the destination title after a redirect', async () => {
    await router.navigateByUrl('/');

    expect(router.url).toBe('/discover/study');
    expect(service.titleKey()).toBe('navigation.studyGroups');
  });

  it('should prefer a child route title over its parent title', async () => {
    await router.navigateByUrl('/groups/details');

    expect(service.titleKey()).toBe('groups.details');
  });

  it('should resolve the deepest available route title', async () => {
    await router.navigateByUrl('/groups/details/chat');

    expect(service.titleKey()).toBe('groups.chat');
  });

  it('should retain the parent title when a child has no title', async () => {
    await router.navigateByUrl('/groups/untitled');

    expect(service.titleKey()).toBe('navigation.myGroups');
  });

  it('should fall back to the application name when no title is defined', async () => {
    await router.navigateByUrl('/untitled');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should ignore empty title keys', async () => {
    await router.navigateByUrl('/empty-title');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should ignore whitespace-only title keys', async () => {
    await router.navigateByUrl('/whitespace-title');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should ignore non-string title keys', async () => {
    await router.navigateByUrl('/invalid-title');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should reset the title when navigating to an untitled route', async () => {
    await router.navigateByUrl('/profile');

    expect(service.titleKey()).toBe('navigation.profile');

    await router.navigateByUrl('/untitled');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should use the fallback title for unknown routes', async () => {
    await router.navigateByUrl('/unknown-page');

    expect(service.titleKey()).toBe('common.appName');
  });

  it('should preserve the current title when navigation is cancelled', async () => {
    await router.navigateByUrl('/profile');

    const result = await router.navigateByUrl('/blocked');

    expect(result).toBe(false);
    expect(service.titleKey()).toBe('navigation.profile');
  });

  it('should preserve the page title when query parameters change', async () => {
    await router.navigateByUrl('/discover/study');

    await router.navigateByUrl('/discover/study?subject=informatics');

    expect(service.titleKey()).toBe('navigation.studyGroups');
  });

  it('should preserve the page title when the URL fragment changes', async () => {
    await router.navigateByUrl('/profile');

    await router.navigateByUrl('/profile#preferences');

    expect(service.titleKey()).toBe('navigation.profile');
  });
});

describe('PageTitleService late initialization', () => {
  it('should resolve the current title when instantiated after navigation', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: 'settings',
            data: {
              titleKey: 'navigation.settings'
            },
            children: []
          }
        ])
      ]
    });

    const router = TestBed.inject(Router);

    await router.navigateByUrl('/settings');

    const service = TestBed.inject(PageTitleService);

    expect(service.titleKey()).toBe('navigation.settings');
  });
});
