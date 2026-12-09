import { Component, inject, input } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarService } from '../services/sidebar.service';
import { TranslocoDirective } from '@jsverse/transloco';
import { Sidebar } from '../components/sidebar/sidebar';
import { Header } from '../components/header/header';
import { BottomNavigation } from '../components/bottom-navigation/bottom-navigation';

@Component({
  imports: [
    RouterOutlet,
    TranslocoDirective,
    Sidebar,
    Header,
    BottomNavigation
  ],
  selector: 'app-shell',
  styleUrl: './app-shell.scss',
  templateUrl: './app-shell.html',
})
export class AppShell {
  protected readonly sidebarService = inject(SidebarService);

  readonly isAdmin = input(false);

  protected skipToMainContent(
    event: MouseEvent,
    mainContent: HTMLElement
  ): void {
    event.preventDefault();
    mainContent.focus();
  }

}
