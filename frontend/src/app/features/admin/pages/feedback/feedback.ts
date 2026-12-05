import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

@Component({
  imports: [TranslocoDirective],
  selector: 'app-feedback',
  styleUrl: './feedback.scss',
  templateUrl: './feedback.html',
})
export class Feedback {}
