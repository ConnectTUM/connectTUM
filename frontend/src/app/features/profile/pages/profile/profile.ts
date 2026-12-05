import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

@Component({
  imports: [TranslocoDirective],
  selector: 'app-profile',
  styleUrl: './profile.scss',
  templateUrl: './profile.html',
})
export class Profile {}
