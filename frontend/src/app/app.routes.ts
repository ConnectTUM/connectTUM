import { Routes } from '@angular/router';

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
        path: 'login',
        loadComponent: () =>
          import('./features/auth/pages/login/login')
            .then(m => m.Login)
      },
      {
        path: 'register',
        loadComponent: () => import('./features/auth/pages/register/register').then(m => m.Register)
      },
      {
        path: 'verify-email',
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
        path: 'discover/study',
        data: {
          titleKey: 'navigation.studyGroups'
        },
        loadComponent: () =>
          import('./features/discovery/pages/study-groups/study-groups')
            .then(m => m.StudyGroups)
      },
      {
        path: 'discover/language',
        data: {
          titleKey: 'navigation.languagePractice'
        },
        loadComponent: () =>
          import('./features/discovery/pages/language-practice/language-practice')
            .then(m => m.LanguagePractice)
      },
      {
        path: 'groups',
        data: {
          titleKey: 'navigation.myGroups'
        },
        loadComponent: () =>
          import('./features/groups/pages/my-groups/my-groups')
            .then(m => m.MyGroups)
      },
      {
        path: 'profile',
        data: {
          titleKey: 'navigation.profile'
        },
        loadComponent: () =>
          import('./features/profile/pages/profile/profile')
            .then(m => m.Profile)
      },
      {
        path: 'settings',
        data: {
          titleKey: 'navigation.settings'
        },
        loadComponent: () =>
          import('./features/settings/pages/settings/settings')
            .then(m => m.Settings)
      },
      {
        path: 'admin/reports',
        data: {
          titleKey: 'navigation.reports'
        },
        loadComponent: () =>
          import('./features/admin/pages/reports/reports')
            .then(m => m.Reports)
      },
      {
        path: 'admin/feedback',
        data: {
          titleKey: 'navigation.feedback'
        },
        loadComponent: () =>
          import('./features/admin/pages/feedback/feedback')
            .then(m => m.Feedback)
      }
    ]
  },
  {
    path: '**',
    loadComponent: () =>
      import('./shared/pages/not-found/not-found')
        .then(m => m.NotFound)
  }
];
