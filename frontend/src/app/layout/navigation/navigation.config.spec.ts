/**
 * Checks navigation metadata for consistent identifiers, destinations, ordering
 * and access labels. Angular guard behavior is exercised by the routing suites.
 */
import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAVIGATION_ITEMS,
  PRIMARY_NAVIGATION_ITEMS
} from './navigation.config';

describe('Navigation configuration', () => {
  const allItems = [
    ...PRIMARY_NAVIGATION_ITEMS,
    ...ADMIN_NAVIGATION_ITEMS
  ];

  it('should contain five primary navigation items', () => {
    expect(PRIMARY_NAVIGATION_ITEMS).toHaveLength(5);
  });

  it('should contain two administrative navigation items', () => {
    expect(ADMIN_NAVIGATION_ITEMS).toHaveLength(2);
  });

  it('should contain unique navigation identifiers', () => {
    const ids = allItems.map(item => item.id);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('should contain unique navigation routes', () => {
    const routes = allItems.map(item => item.route);

    expect(new Set(routes).size).toBe(routes.length);
  });

  it('should use absolute navigation routes', () => {
    for (const item of allItems) {
      expect(item.route.startsWith('/')).toBe(true);
    }
  });

  it('should require authentication for primary navigation items', () => {
    for (const item of PRIMARY_NAVIGATION_ITEMS) {
      expect(item.access).toBe('authenticated');
    }
  });

  it('should require admin access for administrative navigation items', () => {
    for (const item of ADMIN_NAVIGATION_ITEMS) {
      expect(item.access).toBe('admin');
    }
  });

  it('should place study groups first in primary navigation', () => {
    expect(PRIMARY_NAVIGATION_ITEMS[0].id).toBe('study-groups');
  });

  it('should define mobile-specific labels for destinations requiring shorter labels', () => {
    const mobileLabelKeys = PRIMARY_NAVIGATION_ITEMS
      .filter(item => item.mobileLabelKey !== undefined)
      .map(item => item.mobileLabelKey);

    expect(mobileLabelKeys).toEqual([
      'mobile.studyGroups',
      'mobile.languagePractice',
      'mobile.myGroups',
      'mobile.settings'
    ]);
  });

  it('should use the regular navigation label for profile on mobile', () => {
    const profile = PRIMARY_NAVIGATION_ITEMS.find(
      item => item.id === 'profile'
    );

    expect(profile).toBeDefined();
    expect(profile?.mobileLabelKey).toBeUndefined();
  });

  it('should not define mobile bottom navigation labels for administrative destinations', () => {
    for (const item of ADMIN_NAVIGATION_ITEMS) {
      expect(item.mobileLabelKey).toBeUndefined();
    }
  });
});
