import { inject, Injectable } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router
} from '@angular/router';
import {
  distinctUntilChanged,
  filter,
  map,
  startWith
} from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class PageTitleService {
  private readonly router = inject(Router);

  readonly titleKey = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.resolveTitleKey()),
      startWith(this.resolveTitleKey()),
      distinctUntilChanged()
    ),
    {
      requireSync: true
    }
  );

  private resolveTitleKey(): string {
    let route: ActivatedRouteSnapshot | null =
      this.router.routerState.snapshot.root;

    let titleKey = 'common.appName';

    while (route) {
      const routeTitleKey: unknown = route.data['titleKey'];

      if (
        typeof routeTitleKey === 'string' &&
        routeTitleKey.trim().length > 0
      ) {
        titleKey = routeTitleKey;
      }

      route = route.firstChild;
    }

    return titleKey;
  }
}
