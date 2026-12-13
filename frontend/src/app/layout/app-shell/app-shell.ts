import { Component, inject } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { RouterOutlet } from '@angular/router';
import { SidebarService } from '../services/sidebar.service';
import { TranslocoDirective } from '@jsverse/transloco';
import { Sidebar } from '../components/sidebar/sidebar';
import { Header } from '../components/header/header';
import { BottomNavigation } from '../components/bottom-navigation/bottom-navigation';

import { MatchingStatus } from '../../features/matching/components/matching-status/matching-status';

@Component({
  imports: [
    RouterOutlet,
    TranslocoDirective,
    Sidebar,
    Header,
    BottomNavigation,
    MatchingStatus
  ],
  selector: 'app-shell',
  styleUrl: './app-shell.scss',
  templateUrl: './app-shell.html',
})
export class AppShell {
  protected readonly sidebarService = inject(SidebarService);

  private readonly auth = inject(AuthService);

  readonly isAdmin = this.auth.isAdmin;

  protected logout(): void {
    this.auth.requestLogout();
  }

  protected skipToMainContent(
    event: MouseEvent,
    mainContent: HTMLElement
  ): void {
    event.preventDefault();
    mainContent.focus();
  }

}
