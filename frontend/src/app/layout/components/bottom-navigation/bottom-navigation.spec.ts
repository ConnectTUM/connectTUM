/**
 * Exercises primary links, active route indication and localized accessible
 * labels using a small Angular test router. Link visibility and selection
 * concern the navigation component.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it } from 'vitest';
import { BottomNavigation } from './bottom-navigation';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from '../../navigation/navigation.config';
import { getTranslocoTestingModule } from '../../../shared/testing/transloco-testing';

describe('BottomNavigation', () => {
  let fixture: ComponentFixture<BottomNavigation>;
  let component: BottomNavigation;
  let router: Router;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        BottomNavigation,
        getTranslocoTestingModule()
      ],
      providers: [
        provideRouter([
          { path: 'discover/study', children: [] },
          { path: 'discover/language', children: [] },
          { path: 'groups', children: [] },
          { path: 'profile', children: [] },
          { path: 'settings', children: [] },
          { path: 'admin/reports', children: [] },
          { path: 'admin/feedback', children: [] }
        ])
      ]
    }).compileComponents();

    router = TestBed.inject(Router);

    fixture = TestBed.createComponent(BottomNavigation);
    component = fixture.componentInstance;

    fixture.detectChanges();
    await fixture.whenStable();
  });

  function getElement(): HTMLElement {
    return fixture.nativeElement;
  }

  function getNavigationLinks(): HTMLAnchorElement[] {
    return Array.from(
      getElement().querySelectorAll<HTMLAnchorElement>(
        '.bottom-navigation-link'
      )
    );
  }

  function getNavigationLabels(): string[] {
    return Array.from(
      getElement().querySelectorAll('.bottom-navigation-label')
    ).map(element => element.textContent?.trim() ?? '');
  }

  async function navigateTo(url: string): Promise<void> {
    await router.navigateByUrl(url);

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function changeLanguage(language: 'en' | 'de'): Promise<void> {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang(language);

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should render a navigation landmark', () => {
    expect(
      getElement().querySelector('nav.bottom-navigation')
    ).not.toBeNull();
  });

  it('should provide an accessible navigation landmark label', () => {
    expect(
      getElement()
        .querySelector('nav.bottom-navigation')
        ?.getAttribute('aria-label')
    ).toBe('Main navigation');
  });

  it('should render exactly five primary navigation links', () => {
    expect(getNavigationLinks()).toHaveLength(5);
  });

  it('should render navigation links in the configured order', () => {
    const routes = getNavigationLinks().map(
      link => link.getAttribute('href')
    );

    expect(routes).toEqual(
      PRIMARY_NAVIGATION_ITEMS.map(item => item.route)
    );
  });

  it('should not render administrative navigation links', () => {
    const routes = getNavigationLinks().map(
      link => link.getAttribute('href')
    );

    for (const item of ADMIN_NAVIGATION_ITEMS) {
      expect(routes).not.toContain(item.route);
    }
  });

  it('should display the shortened English mobile labels', () => {
    expect(getNavigationLabels()).toEqual([
      'Study',
      'Language',
      'Groups',
      'Profile',
      'Settings'
    ]);
  });

  it('should use the regular label when no mobile label is configured', () => {
    const profileLink = getNavigationLinks().find(
      link => link.getAttribute('href') === '/profile'
    );

    expect(
      profileLink
        ?.querySelector('.bottom-navigation-label')
        ?.textContent?.trim()
    ).toBe('Profile');
  });

  it('should render the configured icon for every navigation item', () => {
    const links = getNavigationLinks();

    PRIMARY_NAVIGATION_ITEMS.forEach((item, index) => {
      const icon = links[index].querySelector('i');

      expect(icon).not.toBeNull();

      for (const className of item.icon.split(' ')) {
        expect(icon?.classList.contains(className)).toBe(true);
      }
    });
  });

  it('should hide decorative icons from assistive technologies', () => {
    for (const link of getNavigationLinks()) {
      expect(
        link.querySelector('i')?.getAttribute('aria-hidden')
      ).toBe('true');
    }
  });

  it('should highlight the currently active navigation destination', async () => {
    await navigateTo('/discover/study');

    const activeLink = getElement().querySelector(
      '.bottom-navigation-link-active'
    );

    expect(activeLink?.getAttribute('href')).toBe('/discover/study');
  });

  it('should highlight exactly one navigation destination', async () => {
    await navigateTo('/groups');

    expect(
      getElement().querySelectorAll('.bottom-navigation-link-active')
    ).toHaveLength(1);
  });

  it('should update the active destination when navigation changes', async () => {
    await navigateTo('/discover/study');

    expect(
      getElement()
        .querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/discover/study');

    await navigateTo('/settings');

    expect(
      getElement()
        .querySelector('.bottom-navigation-link-active')
        ?.getAttribute('href')
    ).toBe('/settings');
  });

  it('should mark the active navigation link with aria-current', async () => {
    await navigateTo('/profile');

    const activeLink = getElement().querySelector(
      '.bottom-navigation-link-active'
    );

    expect(activeLink?.getAttribute('aria-current')).toBe('page');
  });

  it('should not mark inactive navigation links with aria-current', async () => {
    await navigateTo('/profile');

    const inactiveLinks = getNavigationLinks().filter(
      link => link.getAttribute('href') !== '/profile'
    );

    for (const link of inactiveLinks) {
      expect(link.hasAttribute('aria-current')).toBe(false);
    }
  });

  it('should not highlight a primary destination on an administrative page', async () => {
    await navigateTo('/admin/reports');

    expect(
      getElement().querySelector('.bottom-navigation-link-active')
    ).toBeNull();
  });

  it('should navigate when a navigation link is clicked', async () => {
    const groupsLink = getNavigationLinks().find(
      link => link.getAttribute('href') === '/groups'
    );

    expect(groupsLink).toBeDefined();

    groupsLink!.click();

    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe('/groups');
  });

  it('should display the shortened German mobile labels', async () => {
    await changeLanguage('de');

    expect(getNavigationLabels()).toEqual([
      'Lernen',
      'Sprache',
      'Gruppen',
      'Profil',
      'Optionen'
    ]);
  });


  it('should translate the navigation landmark label', async () => {
    await changeLanguage('de');

    expect(
      getElement()
        .querySelector('nav.bottom-navigation')
        ?.getAttribute('aria-label')
    ).toBe('Hauptnavigation');
  });

  it('should preserve the active destination when the language changes', async () => {
    await navigateTo('/groups');
    await changeLanguage('de');

    const activeLink = getElement().querySelector(
      '.bottom-navigation-link-active'
    );

    expect(activeLink?.getAttribute('href')).toBe('/groups');
    expect(activeLink?.getAttribute('aria-current')).toBe('page');

    expect(
      activeLink
        ?.querySelector('.bottom-navigation-label')
        ?.textContent?.trim()
    ).toBe('Gruppen');
  });

  it('should restore English labels when switching back from German', async () => {
    await changeLanguage('de');
    await changeLanguage('en');

    expect(getNavigationLabels()).toEqual([
      'Study',
      'Language',
      'Groups',
      'Profile',
      'Settings'
    ]);
  });

  it('should allow visible navigation labels to provide the accessible names', () => {
    for (const link of getNavigationLinks()) {
      expect(link.hasAttribute('aria-label')).toBe(false);
      expect(link.hasAttribute('aria-labelledby')).toBe(false);

      expect(
        link.querySelector('.bottom-navigation-label')
          ?.textContent?.trim()
      ).toBeTruthy();
    }
  });

  it('should provide full destination descriptions for shortened English labels', () => {
    const descriptions = getNavigationLinks().map(
      link => link.getAttribute('aria-description')
    );

    expect(descriptions).toEqual([
      'Study Groups',
      'Language Practice',
      'My Groups',
      null,
      'Settings'
    ]);
  });

  it('should provide full destination descriptions for shortened German labels', async () => {
    await changeLanguage('de');

    const descriptions = getNavigationLinks().map(
      link => link.getAttribute('aria-description')
    );

    expect(descriptions).toEqual([
      'Lerngruppen',
      'Sprachpraxis',
      'Meine Gruppen',
      null,
      'Einstellungen'
    ]);
  });

  it('should not provide an additional description when no mobile label is configured', () => {
    const profileLink = getNavigationLinks().find(
      link => link.getAttribute('href') === '/profile'
    );

    expect(profileLink).toBeDefined();
    expect(profileLink?.hasAttribute('aria-description')).toBe(false);
  });


});
