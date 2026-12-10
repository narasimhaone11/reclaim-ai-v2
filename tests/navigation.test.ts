import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  APP_ROUTES,
  normalizeHashRoute,
  type AppRouteId,
} from '../src/shared/types/navigation.ts';

describe('APP_ROUTES configuration', () => {
  it('defines all eight simplified application routes', () => {
    const expectedRoutes: AppRouteId[] = [
      'home',
      'reports',
      'report-lost',
      'report-found',
      'matches',
      'notifications',
      'profile',
      'admin',
    ];

    for (const routeId of expectedRoutes) {
      assert.ok(APP_ROUTES[routeId], `Missing route metadata for ${routeId}`);
      assert.ok(APP_ROUTES[routeId].label.length > 0);
      assert.ok(APP_ROUTES[routeId].description.length > 0);
    }

    assert.equal(Object.keys(APP_ROUTES).length, 8);
  });

  it('normalizes legacy and unknown hash routes cleanly', () => {
    assert.equal(normalizeHashRoute(''), 'home');
    assert.equal(normalizeHashRoute('#landing'), 'home');
    assert.equal(normalizeHashRoute('#/dashboard'), 'reports');
    assert.equal(normalizeHashRoute('#investigations'), 'matches');
    assert.equal(normalizeHashRoute('#verification'), 'matches');
    assert.equal(normalizeHashRoute('#recovery'), 'matches');
    assert.equal(normalizeHashRoute('#report-lost'), 'report-lost');
    assert.equal(normalizeHashRoute('#admin'), 'admin');
    assert.equal(normalizeHashRoute('#unknown-route'), 'home');
  });
});
