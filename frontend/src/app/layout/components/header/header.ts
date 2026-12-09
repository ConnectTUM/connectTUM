import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { TooltipModule } from 'primeng/tooltip';
import { PageTitleService } from '../../services/page-title.service';

@Component({
  selector: 'app-header',
  imports: [
    RouterLink,
    TranslocoDirective,
    TooltipModule
  ],
  templateUrl: './header.html',
  styleUrl: './header.scss'
})
export class Header {
  private readonly pageTitleService = inject(PageTitleService);

  protected readonly titleKey = this.pageTitleService.titleKey;
}
