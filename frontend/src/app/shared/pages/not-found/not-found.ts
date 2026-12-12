import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { TranslocoDirective } from '@jsverse/transloco';

@Component({
  selector: 'app-not-found',
  imports: [
    RouterLink,
    ButtonModule,
    TranslocoDirective
  ],
  templateUrl: './not-found.html',
  styleUrl: './not-found.scss'
})

export class NotFound {}
