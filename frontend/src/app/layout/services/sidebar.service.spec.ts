import { TestBed } from '@angular/core/testing';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';
import { SidebarService } from './sidebar.service';

describe('SidebarService', () => {
  const storageKey = 'connecttum.sidebar';

  let mediaQuery: MediaQueryList;
  let changeListener:
    ((event: MediaQueryListEvent) => void) | undefined;

  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();

  function mockViewport(isDesktop: boolean): void {
    mediaQuery = {
      matches: isDesktop,
      media: '(min-width: 1024px)',
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener,
      removeEventListener,
      dispatchEvent: vi.fn()
    };

    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue(mediaQuery)
    );
  }

  function simulateViewportChange(isDesktop: boolean): void {
    changeListener?.({
      matches: isDesktop,
      media: mediaQuery.media
    } as MediaQueryListEvent);
  }

  beforeEach(() => {
    localStorage.removeItem(storageKey);

    vi.clearAllMocks();

    changeListener = undefined;

    addEventListener.mockImplementation(
      (
        type: string,
        listener: (event: MediaQueryListEvent) => void
      ) => {
        if (type === 'change') {
          changeListener = listener;
        }
      }
    );

    mockViewport(true);

    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();

    vi.restoreAllMocks();
    vi.unstubAllGlobals();

    localStorage.removeItem(storageKey);
  });

  it('should be created', () => {
    const service = TestBed.inject(SidebarService);

    expect(service).toBeTruthy();
  });

  it('should default to the automatic preference', () => {
    const service = TestBed.inject(SidebarService);

    expect(service.preference()).toBe('auto');
  });

  it('should be expanded by default on desktop', () => {
    const service = TestBed.inject(SidebarService);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should be collapsed by default below the desktop breakpoint', () => {
    mockViewport(false);

    const service = TestBed.inject(SidebarService);

    expect(service.isCollapsed()).toBe(true);
  });

  it('should restore a stored collapsed preference', () => {
    localStorage.setItem(storageKey, 'collapsed');

    const service = TestBed.inject(SidebarService);

    expect(service.preference()).toBe('collapsed');
    expect(service.isCollapsed()).toBe(true);
  });

  it('should restore a stored expanded preference', () => {
    mockViewport(false);

    localStorage.setItem(storageKey, 'expanded');

    const service = TestBed.inject(SidebarService);

    expect(service.preference()).toBe('expanded');
    expect(service.isCollapsed()).toBe(false);
  });

  it('should fall back to auto for an invalid stored preference', () => {
    localStorage.setItem(storageKey, 'invalid');

    const service = TestBed.inject(SidebarService);

    expect(service.preference()).toBe('auto');
    expect(service.isCollapsed()).toBe(false);
  });

  it('should collapse an expanded sidebar when toggled', () => {
    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.preference()).toBe('collapsed');
    expect(service.isCollapsed()).toBe(true);
  });

  it('should expand a collapsed sidebar when toggled', () => {
    mockViewport(false);

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.preference()).toBe('expanded');
    expect(service.isCollapsed()).toBe(false);
  });

  it('should persist the selected preference', () => {
    const service = TestBed.inject(SidebarService);

    service.setPreference('collapsed');

    expect(localStorage.getItem(storageKey))
      .toBe('collapsed');
  });

  it('should persist preference changes made through toggle', () => {
    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(localStorage.getItem(storageKey))
      .toBe('collapsed');

    service.toggle();

    expect(localStorage.getItem(storageKey))
      .toBe('expanded');
  });

  it('should react to viewport changes in automatic mode', () => {
    const service = TestBed.inject(SidebarService);

    expect(service.isCollapsed()).toBe(false);

    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(true);

    simulateViewportChange(true);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should remain expanded when explicitly expanded', () => {
    const service = TestBed.inject(SidebarService);

    service.setPreference('expanded');

    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should remain collapsed when explicitly collapsed', () => {
    mockViewport(false);

    const service = TestBed.inject(SidebarService);

    service.setPreference('collapsed');

    simulateViewportChange(true);

    expect(service.isCollapsed()).toBe(true);
  });

  it('should restore responsive behaviour when switching back to auto', () => {
    const service = TestBed.inject(SidebarService);

    service.setPreference('expanded');

    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(false);

    service.setPreference('auto');

    expect(service.preference()).toBe('auto');
    expect(service.isCollapsed()).toBe(true);
    expect(localStorage.getItem(storageKey)).toBe('auto');
  });

  it('should fall back to auto when reading local storage fails', () => {
    vi.spyOn(Storage.prototype, 'getItem')
      .mockImplementation(() => {
        throw new Error('Storage unavailable');
      });

    const service = TestBed.inject(SidebarService);

    expect(service.preference()).toBe('auto');
  });

  it('should update the preference even when writing to local storage fails', () => {
    const service = TestBed.inject(SidebarService);

    vi.spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('Storage unavailable');
      });

    expect(() => service.setPreference('collapsed'))
      .not.toThrow();

    expect(service.preference()).toBe('collapsed');
    expect(service.isCollapsed()).toBe(true);
  });

  it('should remove the media query listener on destruction', () => {
    TestBed.inject(SidebarService);

    const registeredListener = changeListener;

    expect(registeredListener).toBeDefined();

    expect(addEventListener).toHaveBeenCalledWith(
      'change',
      registeredListener
    );

    TestBed.resetTestingModule();

    expect(removeEventListener).toHaveBeenCalledWith(
      'change',
      registeredListener
    );
  });
});
