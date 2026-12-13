import { inject, Injectable } from '@angular/core';
import { defer, forkJoin, map, Observable } from 'rxjs';

import { GroupApiService } from '../../groups/data-access/group-api.service';
import { Weekday, GroupResponse, StudyPreferenceFilters } from '../../groups/data-access/group.models';

import { STUDY_OBJECTIVES, StudyObjective } from '../../groups/data-access/study-preferences.models';

export interface StudySearchSlot {
  weekday: Weekday;
  available_from: string;
  available_until: string;
}

export interface StudySearchCriteria extends StudyPreferenceFilters {
  course: string;
  study_objectives: StudyObjective[];
  slots: readonly StudySearchSlot[];
}

const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

@Injectable({ providedIn: 'root' })
export class StudyGroupSearchService {
  private readonly api = inject(GroupApiService);

  search(criteria: StudySearchCriteria): Observable<GroupResponse[]> {
    return defer(() => {
      const course = criteria.course.trim();
      if (!course || course.length > 150 || !criteria.study_objectives.length || criteria.study_objectives.some(item => !STUDY_OBJECTIVES.includes(item)) || new Set(criteria.study_objectives).size !== criteria.study_objectives.length || !criteria.slots.length) {
        throw new Error('Invalid study search criteria');
      }
      const slots = new Map<string, StudySearchSlot>();
      for (const slot of criteria.slots) {
        if (!Number.isInteger(slot.weekday) || slot.weekday < 1 || slot.weekday > 7 ||
            !timePattern.test(slot.available_from) || !timePattern.test(slot.available_until) ||
            slot.available_from >= slot.available_until) {
          throw new Error('Invalid study search time slot');
        }
        slots.set(`${slot.weekday}:${slot.available_from}:${slot.available_until}`, slot);
      }
      return forkJoin([...slots.values()].map(slot => this.api.searchStudyGroups({
        course,
        study_objectives: criteria.study_objectives,
        ...(criteria.academic_ambition ? { academic_ambition: criteria.academic_ambition } : {}),
        ...(criteria.collaboration_preference ? { collaboration_preference: criteria.collaboration_preference } : {}),
        ...(criteria.meeting_format ? { meeting_format: criteria.meeting_format } : {}),
        ...(criteria.campus && criteria.meeting_format !== 'online' ? { campus: criteria.campus } : {}),
        weekday: slot.weekday,
        available_from: slot.available_from,
        available_until: slot.available_until,
      }))).pipe(map(results => {
        const groups = new Map<string, GroupResponse>();
        for (const group of results.flat()) {
          if (!groups.has(group.id)) groups.set(group.id, group);
        }
        return [...groups.values()];
      }));
    });
  }
}
