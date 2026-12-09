import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SidebarService } from '../services/sidebar.service';
import { TranslocoDirective } from '@jsverse/transloco';
import { Sidebar } from '../components/sidebar/sidebar';

@Component({
  imports: [
    RouterOutlet,
    TranslocoDirective,
    Sidebar
  ],
  selector: 'app-shell',
  styleUrl: './app-shell.scss',
  templateUrl: './app-shell.html',
})
export class AppShell {
  protected readonly sidebarService = inject(SidebarService);

  protected skipToMainContent(
    event: MouseEvent,
    mainContent: HTMLElement
  ): void {
    event.preventDefault();
    mainContent.focus();
  }

}
