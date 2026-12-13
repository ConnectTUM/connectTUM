import { Component } from '@angular/core';
import { Routes } from '@angular/router';
import { authGuard } from './core/auth/guards/auth.guard';
import { guestGuard } from './core/auth/guards/guest.guard';
import { onboardingGuard, profileRequiredGuard } from './features/onboarding/guards/onboarding.guard';
import { adminGuard } from './core/auth/guards/admin.guard';

@Component({
  standalone: true,
  template: ''
})
class SessionTransition {}

export const routes: Routes = [
  {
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
      {
        path: 'onboarding',
        canActivate: [authGuard, onboardingGuard],
        data: { access: 'authenticated', onboarding: true },
        loadComponent: () => import('./features/onboarding/pages/onboarding/onboarding').then(m => m.Onboarding)
      },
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
    path: '__session-transition',
    pathMatch: 'full',
    component: SessionTransition
  },
  {
    path: '**',
    loadComponent: () =>
      import('./shared/pages/not-found/not-found')
        .then(m => m.NotFound)
  }
];
