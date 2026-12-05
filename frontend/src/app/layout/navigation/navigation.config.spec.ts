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
});
