/**
 * Exercises responsive collapse state and listener cleanup with a simulated
 * media query. The tests drive breakpoint transitions and manual overrides
 * independently of CSS layout.
 */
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
  let matches: boolean;

  let changeListener:
    | ((event: MediaQueryListEvent) => void)
    | undefined;

  const addEventListener = vi.fn(
    (
      type: string,
      listener: (event: MediaQueryListEvent) => void
    ) => {
      if (type === 'change') {
        changeListener = listener;
      }
    }
  );

  const removeEventListener = vi.fn();

  beforeEach(() => {
    matches = true;
    changeListener = undefined;

    vi.clearAllMocks();

    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches,
        media: query,
        onchange: null,
        addEventListener,
        removeEventListener,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );

    TestBed.configureTestingModule({});
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  // Call the registered listener with a controlled match value so the service sees a breakpoint
  // change without resizing a viewport.
  function simulateViewportChange(isDesktop: boolean): void {
    matches = isDesktop;

    changeListener?.({
      matches: isDesktop,
      media: '(min-width: 1024px)'
    } as MediaQueryListEvent);
  }

  it('should create', () => {
    const service = TestBed.inject(SidebarService);

    expect(service).toBeTruthy();
  });

  it('should use the configured desktop breakpoint', () => {
    TestBed.inject(SidebarService);

    expect(window.matchMedia).toHaveBeenCalledWith(
      '(min-width: 1024px)'
    );
  });

  it('should initially expand the sidebar on desktop', () => {
    matches = true;

    const service = TestBed.inject(SidebarService);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should initially collapse the sidebar below the desktop breakpoint', () => {
    matches = false;

    const service = TestBed.inject(SidebarService);

    expect(service.isCollapsed()).toBe(true);
  });

  it('should collapse an expanded sidebar when toggled', () => {
    matches = true;

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.isCollapsed()).toBe(true);
  });

  it('should expand a collapsed sidebar when toggled', () => {
    matches = false;

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.isCollapsed()).toBe(false);
  });

  it('should restore the original state when toggled twice', () => {
    const service = TestBed.inject(SidebarService);
    const initialState = service.isCollapsed();

    service.toggle();
    service.toggle();

    expect(service.isCollapsed()).toBe(initialState);
  });

  it('should collapse when crossing below the desktop breakpoint', () => {
    matches = true;

    const service = TestBed.inject(SidebarService);

    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(true);
  });

  it('should expand when crossing above the desktop breakpoint', () => {
    matches = false;

    const service = TestBed.inject(SidebarService);

    simulateViewportChange(true);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should restore the desktop default after a manual override', () => {
    matches = false;

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.isCollapsed()).toBe(false);

    simulateViewportChange(true);
    simulateViewportChange(false);
    simulateViewportChange(true);

    expect(service.isCollapsed()).toBe(false);
  });

  it('should restore the tablet default after a manual override', () => {
    matches = true;

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.isCollapsed()).toBe(true);

    simulateViewportChange(false);
    simulateViewportChange(true);
    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(true);
  });

  it('should allow manual toggling after a viewport change', () => {
    const service = TestBed.inject(SidebarService);

    simulateViewportChange(false);

    expect(service.isCollapsed()).toBe(true);

    service.toggle();

    expect(service.isCollapsed()).toBe(false);
  });

  it('should register a media query change listener', () => {
    TestBed.inject(SidebarService);

    expect(addEventListener).toHaveBeenCalledTimes(1);

    expect(addEventListener).toHaveBeenCalledWith(
      'change',
      expect.any(Function)
    );
  });

  it('should remove the media query listener when destroyed', () => {
    TestBed.inject(SidebarService);

    const registeredListener = changeListener;

    expect(registeredListener).toBeDefined();

    TestBed.resetTestingModule();

    expect(removeEventListener).toHaveBeenCalledTimes(1);

    expect(removeEventListener).toHaveBeenCalledWith(
      'change',
      registeredListener
    );
  });

  it('should restore the responsive default when recreated', () => {
    matches = true;

    const service = TestBed.inject(SidebarService);

    service.toggle();

    expect(service.isCollapsed()).toBe(true);

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});

    const recreatedService = TestBed.inject(SidebarService);

    expect(recreatedService.isCollapsed()).toBe(false);
  });
});
