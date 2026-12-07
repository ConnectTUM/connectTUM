import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./layout/app-shell/app-shell').then(m => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: 'discover/study'
      },
      {
        path: 'discover/study',
        loadComponent: () =>
          import('./features/discovery/pages/study-groups/study-groups')
            .then(m => m.StudyGroups)
      },
      {
        path: 'discover/language',
        loadComponent: () =>
          import('./features/discovery/pages/language-practice/language-practice')
            .then(m => m.LanguagePractice)
      },
      {
        path: 'groups',
        loadComponent: () =>
          import('./features/groups/pages/my-groups/my-groups')
            .then(m => m.MyGroups)
      },
      {
        path: 'profile',
        loadComponent: () =>
          import('./features/profile/pages/profile/profile')
            .then(m => m.Profile)
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/pages/settings/settings')
            .then(m => m.Settings)
      },
      {
        path: 'admin/reports',
        loadComponent: () =>
          import('./features/admin/pages/reports/reports')
            .then(m => m.Reports)
      },
      {
        path: 'admin/feedback',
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
]
