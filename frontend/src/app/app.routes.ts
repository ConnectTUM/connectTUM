import { Component } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard } from './core/auth/guards/auth.guard';
import { guestGuard } from './core/auth/guards/guest.guard';
import { onboardingGuard, profileRequiredGuard } from './features/onboarding/guards/onboarding.guard';
import { adminGuard } from './core/auth/guards/admin.guard';

/** Empty root view that lets App leave the protected shell before re-entering it. */
@Component({
  standalone: true,
  template: ''
})
class SessionTransition {}

/**
 * Root navigation table. The two empty-path layout routes leave child URLs at
 * the root. AuthLayout owns the guest and onboarding outlet. AppShell owns the
 * outlet for discovery, matching, groups, profile, settings and administration,
 * allowing its surrounding UI to persist across sibling navigations. Both
 * layouts and their children are lazy-loaded standalone components.
 *
 * View access metadata complements the child guards. App reads `access` along
 * the active route branch and `guestOnly`, `onboarding` and `profileRequired`
 * from the deepest active snapshot. PageTitleService uses the deepest available
 * `titleKey` for the shell header and falls back to `common.appName`.
 * Keep these values aligned with the route's guards and page. Check the return
 * destination allowlist in `frontend/src/app/core/auth/return-url.ts` when
 * changing paths that should survive a login or onboarding redirect.
 *
 * The child routes own their canActivate declarations. Onboarding pairs
 * authGuard with onboardingGuard, and the main feature pages pair authGuard
 * with profileRequiredGuard. Listing authGuard first gives its decision
 * priority even when Angular evaluates the guards concurrently. Administrator
 * pages use adminGuard alone. The API enforces authorization independently.
 */
export const routes: Routes = [
  {
    // Redirect only the bare root. The study discovery guards apply to the target.
    path: '',
    pathMatch: 'full',
    redirectTo: 'discover/study'
  },
  {
    path: '',
    loadComponent: () =>
      import('./features/auth/components/auth-layout/auth-layout')
        .then(m => m.AuthLayout),
    children: [
      // Onboarding shares the guest layout and requires an authenticated session.
      {
        path: 'onboarding',
        canActivate: [authGuard, onboardingGuard],
        data: { access: 'authenticated', onboarding: true },
        loadComponent: () => import('./features/onboarding/pages/onboarding/onboarding').then(m => m.Onboarding)
      },
      // Login, registration and email verification are guest entry points.
      {
        path: 'login',
        canActivate: [guestGuard],
        data: { guestOnly: true },
        loadComponent: () =>
          import('./features/auth/pages/login/login')
            .then(m => m.Login)
      },
      {
        path: 'register',
        canActivate: [guestGuard],
        data: { guestOnly: true },
        loadComponent: () => import('./features/auth/pages/register/register').then(m => m.Register)
      },
      {
        path: 'verify-email',
        canActivate: [guestGuard],
        data: { guestOnly: true },
        loadComponent: () => import('./features/auth/pages/verify-email/verify-email').then(m => m.VerifyEmail)
      }
    ]
  },
  {
    path: '',
    loadComponent: () =>
      import('./layout/app-shell/app-shell')
        .then(m => m.AppShell),
    children: [
      // Partner matching is a shell sibling of existing group discovery even
      // though its URL extends /discover/study.
      {
        path: 'discover/study/matching',
        canActivate: [authGuard, profileRequiredGuard],
        data: { access: 'authenticated', profileRequired: true, titleKey: 'matching.page.title' },
        loadComponent: () => import('./features/matching/pages/study-matching/study-matching').then(m => m.StudyMatching)
      },
      {
        path: 'discover/study',
        canActivate: [authGuard, profileRequiredGuard],
        data: {
          access: 'authenticated',
          profileRequired: true,
          titleKey: 'navigation.studyGroups'
        },
        loadComponent: () =>
          import('./features/discovery/pages/study-groups/study-groups')
            .then(m => m.StudyGroups)
      },
      {
        // Language discovery currently renders a translated heading and description.
        path: 'discover/language',
        canActivate: [authGuard, profileRequiredGuard],
        data: {
          access: 'authenticated',
          profileRequired: true,
          titleKey: 'navigation.languagePractice'
        },
        loadComponent: () =>
          import('./features/discovery/pages/language-practice/language-practice')
            .then(m => m.LanguagePractice)
      },
      {
        path: 'groups',
        canActivate: [authGuard, profileRequiredGuard],
        data: {
          access: 'authenticated',
          profileRequired: true,
          titleKey: 'navigation.myGroups'
        },
        loadComponent: () =>
          import('./features/groups/pages/my-groups/my-groups')
            .then(m => m.MyGroups)
      },
      {
        path: 'profile',
        canActivate: [authGuard, profileRequiredGuard],
        data: {
          access: 'authenticated',
          profileRequired: true,
          titleKey: 'navigation.profile'
        },
        loadComponent: () =>
          import('./features/profile/pages/profile/profile')
            .then(m => m.Profile)
      },
      {
        path: 'settings',
        canActivate: [authGuard, profileRequiredGuard],
        data: {
          access: 'authenticated',
          profileRequired: true,
          titleKey: 'navigation.settings'
        },
        loadComponent: () =>
          import('./features/settings/pages/settings/settings')
            .then(m => m.Settings)
      },
      {
        path: 'admin/reports',
        canActivate: [adminGuard],
        data: {
          access: 'admin',
          titleKey: 'navigation.reports'
        },
        loadComponent: () =>
          import('./features/admin/pages/reports/reports')
            .then(m => m.Reports)
      },
      {
        path: 'admin/feedback',
        canActivate: [adminGuard],
        data: {
          access: 'admin',
          titleKey: 'navigation.feedback'
        },
        loadComponent: () =>
          import('./features/admin/pages/feedback/feedback')
            .then(m => m.Feedback)
      }
    ]
  },
  {
    // Keep this internal transition outside both routed layouts.
    path: '__session-transition',
    pathMatch: 'full',
    component: SessionTransition
  },
  {
    // Public fallback for unmatched URLs, including unknown nested paths.
    path: '**',
    loadComponent: () =>
      import('./shared/pages/not-found/not-found')
        .then(m => m.NotFound)
  }
];
