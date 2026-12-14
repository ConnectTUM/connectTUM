/**
 * Exercises route highlighting, localized navigation and preservation of
 * accessible labels and focus when collapsed. Role and collapse inputs are
 * controlled independently of route authorization and responsive layout.
 */
import { signal, WritableSignal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sidebar } from './sidebar';
import { SidebarService } from '../../services/sidebar.service';
import { getTranslocoTestingModule } from '../../../shared/testing/transloco-testing';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from '../../navigation/navigation.config';

describe('Sidebar', () => {
  let fixture: ComponentFixture<Sidebar>;
  let component: Sidebar;
  let collapsedState: WritableSignal<boolean>;
  let toggleSidebar: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    collapsedState = signal(false);

    toggleSidebar = vi.fn(() => {
      collapsedState.update(value => !value);
    });

    await TestBed.configureTestingModule({
      imports: [
        Sidebar,
        getTranslocoTestingModule()
      ],
      providers: [
        provideRouter([
          {
            path: 'discover/study',
            children: []
          },
          {
            path: 'discover/language',
            children: []
          },
          {
            path: 'groups',
            children: []
          },
          {
            path: 'profile',
            children: []
          },
          {
            path: 'settings',
            children: []
          },
          {
            path: 'admin/reports',
            children: []
          },
          {
            path: 'admin/feedback',
            children: []
          }
        ]),
        {
          provide: SidebarService,
          useValue: {
            isCollapsed: collapsedState.asReadonly(),
            toggle: toggleSidebar
          }
        }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(Sidebar);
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
        '.sidebar-link'
      )
    );
  }

  function getToggleButton(): HTMLButtonElement {
    return getElement().querySelector<HTMLButtonElement>(
      '.sidebar-toggle'
    )!;
  }

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should display the application branding when expanded', () => {
    expect(
      getElement().querySelector('.sidebar-brand')
        ?.textContent?.trim()
    ).toBe('ConnectTUM');
  });

  it('should render all primary navigation items', () => {
    expect(getNavigationLinks()).toHaveLength(
      PRIMARY_NAVIGATION_ITEMS.length
    );
  });

  it('should render the configured primary navigation routes', () => {
    const routes = getNavigationLinks().map(
      link => link.getAttribute('href')
    );

    expect(routes).toEqual(
      PRIMARY_NAVIGATION_ITEMS.map(item => item.route)
    );
  });

  it('should display the translated primary navigation labels', () => {
    const labels = Array.from(
      getElement().querySelectorAll('.sidebar-link-label')
    ).map(element => element.textContent?.trim());

    expect(labels).toEqual([
      'Study Groups',
      'Language Practice',
      'My Groups',
      'Profile',
      'Settings'
    ]);
  });

  it('should render an icon for every navigation item', () => {
    const links = getNavigationLinks();

    PRIMARY_NAVIGATION_ITEMS.forEach((item, index) => {
      const icon = links[index].querySelector('i');

      expect(icon).not.toBeNull();

      for (const className of item.icon.split(' ')) {
        expect(icon?.classList.contains(className))
          .toBe(true);
      }
    });
  });

  it('should hide decorative navigation icons from assistive technologies', () => {
    for (const link of getNavigationLinks()) {
      expect(
        link.querySelector('i')?.getAttribute('aria-hidden')
      ).toBe('true');
    }
  });

  it('should provide an accessible primary navigation landmark', () => {
    expect(
      getElement().querySelector('nav')
        ?.getAttribute('aria-label')
    ).toBe('Main navigation');
  });

  it('should hide administrative navigation by default', () => {
    const routes = getNavigationLinks().map(
      link => link.getAttribute('href')
    );

    expect(routes).not.toContain('/admin/reports');
    expect(routes).not.toContain('/admin/feedback');

    expect(
      getElement().querySelector('.sidebar-divider')
    ).toBeNull();
  });

  it('should display administrative navigation for administrators', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(getNavigationLinks()).toHaveLength(
      PRIMARY_NAVIGATION_ITEMS.length +
      ADMIN_NAVIGATION_ITEMS.length
    );

    const routes = getNavigationLinks().map(
      link => link.getAttribute('href')
    );

    expect(routes).toContain('/admin/reports');
    expect(routes).toContain('/admin/feedback');
  });

  it('should separate administrative navigation from primary navigation', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.sidebar-divider')
    ).not.toBeNull();

    expect(
      getElement().querySelectorAll('nav')
    ).toHaveLength(2);
  });

  it('should provide an accessible administration landmark', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    expect(
      getElement().querySelector(
        'nav[aria-label="Administration"]'
      )
    ).not.toBeNull();
  });

  it('should hide administrative navigation when administrator access is removed', () => {
    fixture.componentRef.setInput('isAdmin', true);
    fixture.detectChanges();

    fixture.componentRef.setInput('isAdmin', false);
    fixture.detectChanges();

    expect(getNavigationLinks()).toHaveLength(
      PRIMARY_NAVIGATION_ITEMS.length
    );

    expect(
      getElement().querySelector('.sidebar-divider')
    ).toBeNull();
  });

  it('should not apply the collapsed class when expanded', () => {
    expect(
      getElement().querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should apply the collapsed class when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);
  });

  it('should hide the application branding when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      getElement().querySelector('.sidebar-brand')
    ).toBeNull();
  });

  it('should hide visible navigation labels when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      getElement().querySelectorAll('.sidebar-link-label')
    ).toHaveLength(0);
  });

  it('should retain all navigation destinations when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    expect(getNavigationLinks()).toHaveLength(
      PRIMARY_NAVIGATION_ITEMS.length
    );
  });

  it('should retain accessible navigation labels when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    const labels = getNavigationLinks().map(
      link => link.getAttribute('aria-label')
    );

    expect(labels).toEqual([
      'Study Groups',
      'Language Practice',
      'My Groups',
      'Profile',
      'Settings'
    ]);
  });

  it('should restore visible labels when expanded again', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    collapsedState.set(false);
    fixture.detectChanges();

    expect(
      getElement().querySelectorAll('.sidebar-link-label')
    ).toHaveLength(PRIMARY_NAVIGATION_ITEMS.length);
  });

  it('should provide an accessible collapse action when expanded', () => {
    expect(
      getToggleButton().getAttribute('aria-label')
    ).toBe('Collapse sidebar');

    expect(
      getToggleButton().getAttribute('aria-expanded')
    ).toBe('true');
  });

  it('should provide an accessible expand action when collapsed', () => {
    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      getToggleButton().getAttribute('aria-label')
    ).toBe('Expand sidebar');

    expect(
      getToggleButton().getAttribute('aria-expanded')
    ).toBe('false');
  });

  it('should delegate sidebar toggling to SidebarService', () => {
    getToggleButton().click();

    expect(toggleSidebar).toHaveBeenCalledTimes(1);
  });

  it('should update the rendered sidebar when toggled', () => {
    getToggleButton().click();
    fixture.detectChanges();

    expect(
      getElement().querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(true);

    getToggleButton().click();
    fixture.detectChanges();

    expect(
      getElement().querySelector('.sidebar')
        ?.classList.contains('sidebar-collapsed')
    ).toBe(false);
  });

  it('should highlight the active navigation destination', async () => {
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/discover/study');

    fixture.detectChanges();
    await fixture.whenStable();

    const activeLink = getElement().querySelector(
      '.sidebar-link-active'
    );

    expect(activeLink?.getAttribute('href'))
      .toBe('/discover/study');
  });

  it('should update active navigation highlighting after navigation', async () => {
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/discover/study');
    fixture.detectChanges();
    await fixture.whenStable();

    await router.navigateByUrl('/groups');
    fixture.detectChanges();
    await fixture.whenStable();

    const activeLinks = getElement().querySelectorAll(
      '.sidebar-link-active'
    );

    expect(activeLinks).toHaveLength(1);

    expect(activeLinks[0].getAttribute('href'))
      .toBe('/groups');
  });

  it('should identify the active page for assistive technologies', async () => {
    const router = TestBed.inject(Router);

    await router.navigateByUrl('/profile');

    fixture.detectChanges();
    await fixture.whenStable();

    const currentLinks = getElement().querySelectorAll(
      'a[aria-current="page"]'
    );

    expect(currentLinks).toHaveLength(1);

    expect(currentLinks[0].getAttribute('href'))
      .toBe('/profile');
  });

  it('should update navigation labels when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const labels = Array.from(
      getElement().querySelectorAll('.sidebar-link-label')
    ).map(element => element.textContent?.trim());

    expect(labels).toEqual([
      'Lerngruppen',
      'Sprachpraxis',
      'Meine Gruppen',
      'Profil',
      'Einstellungen'
    ]);
  });

  it('should translate the toggle action when the language changes', async () => {
    const transloco = TestBed.inject(TranslocoService);

    transloco.setActiveLang('de');

    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(
      getToggleButton().getAttribute('aria-label')
    ).toBe('Seitenleiste einklappen');

    collapsedState.set(true);
    fixture.detectChanges();

    expect(
      getToggleButton().getAttribute('aria-label')
    ).toBe('Seitenleiste erweitern');
  });

  it('should identify the navigation region controlled by the toggle', () => {
    const controlledId =
      getToggleButton().getAttribute('aria-controls');

    expect(controlledId).toBe('sidebar-navigation-content');

    expect(
      getElement().querySelector('#sidebar-navigation-content')
    ).not.toBeNull();
  });

  it('should retain keyboard focus on the toggle after collapsing', () => {
    const toggleButton = getToggleButton();

    toggleButton.focus();
    toggleButton.click();

    fixture.detectChanges();

    expect(document.activeElement).toBe(toggleButton);
  });

  it('should retain administrative navigation when collapsed', () => {
    fixture.componentRef.setInput('isAdmin', true);
    collapsedState.set(true);

    fixture.detectChanges();

    const links = getNavigationLinks();

    expect(links).toHaveLength(
      PRIMARY_NAVIGATION_ITEMS.length +
      ADMIN_NAVIGATION_ITEMS.length
    );

    const accessibleLabels = links.map(
      link => link.getAttribute('aria-label')
    );

    expect(accessibleLabels).toContain('Reports');
    expect(accessibleLabels).toContain('Feedback');
  });

});
