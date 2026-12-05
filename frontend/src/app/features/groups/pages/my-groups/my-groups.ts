import { Component } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco'

@Component({
  imports: [TranslocoDirective],
  selector: 'app-my-groups',
  styleUrl: './my-groups.scss',
  templateUrl: './my-groups.html',
})
export class MyGroups {}
