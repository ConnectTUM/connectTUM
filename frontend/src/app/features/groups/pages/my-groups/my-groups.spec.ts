/**
 * Exercises membership list rendering, empty and error states, and local
 * category filtering. The GroupApiService replacement provides only the
 * membership list, so details and leave behavior are outside this fixture.
 */
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MyGroups } from './my-groups';
import { GroupApiService } from '../../data-access/group-api.service';
import { GroupResponse } from '../../data-access/group.models';
import { getTranslocoTestingModule } from '../../../../shared/testing/transloco-testing';

const study: GroupResponse = {
  id: 'study', type: 'study', description: null, max_members: 2, member_count: 2,
  is_member: true, course_code: null, course_name: 'Algorithms', study_objectives: ['exam_preparation'],
  academic_ambition: 'balanced', collaboration_preference: 'peer_collaboration', meeting_format: 'online',
  campus: null, weekday: 1, start_time: '10:00', end_time: '11:00', created_by: null,
  language: null, offered_level: null, desired_level: null, created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
};
const language: GroupResponse = { ...study, id: 'language', type: 'language', language: 'German', course_name: null };

describe('MyGroups', () => {
  const getMyGroups = vi.fn<GroupApiService['getMyGroups']>();
  let fixture: ComponentFixture<MyGroups>;

  beforeEach(async () => {
    getMyGroups.mockReset();
    getMyGroups.mockReturnValue(of([]));
    await TestBed.configureTestingModule({
      imports: [MyGroups, getTranslocoTestingModule()],
      providers: [provideRouter([]), { provide: GroupApiService, useValue: { getMyGroups } }],
    }).compileComponents();
    fixture = TestBed.createComponent(MyGroups);
  });

  async function render(): Promise<HTMLElement> {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('displays category controls without a duplicate page heading', async () => {
    const element = await render();
    expect(element.querySelector('h1')).toBeNull();
    expect(element.querySelectorAll('.categories button')).toHaveLength(3);
  });

  it('shows discovery links when there are no memberships', async () => {
    const element = await render();
    expect(element.querySelector('a[href="/discover/study"]')).not.toBeNull();
    expect(element.querySelector('a[href="/discover/language"]')).not.toBeNull();
  });

  // Use a full study membership alongside a language membership to distinguish membership
  // visibility from discovery capacity. The request count checks that filtering stays local.
  it('renders full joined groups and filters categories locally', async () => {
    getMyGroups.mockReturnValue(of([study, language]));
    const element = await render();
    expect(element.querySelector('app-study-group-card')).not.toBeNull();
    expect(element.querySelector('.language-card')).not.toBeNull();
    element.querySelectorAll<HTMLButtonElement>('.categories button')[2].click();
    fixture.detectChanges();
    expect(element.querySelector('app-study-group-card')).toBeNull();
    expect(element.querySelector('.language-card')).not.toBeNull();
    expect(getMyGroups).toHaveBeenCalledTimes(1);
  });

  it('offers retry after a failed request', async () => {
    getMyGroups.mockReturnValueOnce(throwError(() => new Error('offline')));
    const element = await render();
    expect(element.querySelector('[role="alert"]')).not.toBeNull();
    element.querySelector<HTMLButtonElement>('.empty-state button')?.click();
    fixture.detectChanges();
    expect(getMyGroups).toHaveBeenCalledTimes(2);
    expect(element.querySelector('[role="alert"]')).toBeNull();
  });
});
