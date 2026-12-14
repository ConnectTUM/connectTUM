import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';

/**
 * Placeholder for `/discover/language`. Renders a translated heading and
 * description only. Language discovery and creation have no frontend workflow.
 */
@Component({
  imports: [TranslocoDirective],
  selector: 'app-language-practice',
  styleUrl: './language-practice.scss',
  templateUrl: './language-practice.html',
})
export class LanguagePractice {}
