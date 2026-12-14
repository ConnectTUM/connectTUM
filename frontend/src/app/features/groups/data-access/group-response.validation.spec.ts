/**
 * Exercises runtime guards for group and member payloads. Mixed lists verify
 * that acceptance depends on every supplied entry.
 */
import { describe, expect, it } from 'vitest';
import { GroupResponse } from './group.models';
import { isGroupResponse, isGroupResponseList, isGroupMemberResponse, isGroupMemberResponseList } from './group-response.validation';

const id = '550e8400-e29b-41d4-a716-446655440000';
const timestamp = '2026-12-01T10:00:00Z';
const group: GroupResponse = {
  id, type: 'study', description: null, max_members: 4, member_count: 1, is_member: false,
  course_code: null, course_name: 'Algorithms', study_objectives: ['exam_preparation'], academic_ambition: 'balanced',
  collaboration_preference: 'peer_collaboration', meeting_format: 'online', campus: null, weekday: 1,
  start_time: '16:00:00', end_time: '19:00:00', created_by: id,
  language: null, offered_level: null, desired_level: null,
  created_at: timestamp, updated_at: timestamp,
};
const member = { id, group_id: id, user_id: id, joined_at: timestamp };

describe('group response validation', () => {
  it('accepts valid study and language responses', () => {
    expect(isGroupResponse(group)).toBe(true);
    expect(isGroupResponse({ ...group, type: 'language', course_name: null,
      study_objectives: null, academic_ambition: null, collaboration_preference: null,
      meeting_format: null, campus: null, weekday: null, start_time: null, end_time: null,
      language: 'German', offered_level: 'B2', desired_level: 'C1' })).toBe(true);
  });

  it.each([null, [], {}, { ...group, id: 'invalid' }, { ...group, type: 'other' },
    { ...group, is_member: undefined }, { ...group, max_members: 1 }, { ...group, member_count: -1 },
    { ...group, study_objectives: [42] }, { ...group, study_objectives: undefined },
    { ...group, meeting_format: undefined }, { ...group, weekday: 8 }, { ...group, start_time: '25:00:00' },
    { ...group, description: undefined }, { ...group, updated_at: 'invalid' },
  ])('rejects invalid group %j', (value) => {
    expect(isGroupResponse(value)).toBe(false);
  });

  it('validates every list entry and accepts empty lists', () => {
    expect(isGroupResponseList([])).toBe(true);
    expect(isGroupResponseList([group])).toBe(true);
    expect(isGroupResponseList([group, {}])).toBe(false);
    expect(isGroupResponseList({ items: [group] })).toBe(false);
    expect(isGroupResponseList(new Array(1))).toBe(false);
  });

  it('validates member responses and lists', () => {
    expect(isGroupMemberResponse(member)).toBe(true);
    expect(isGroupMemberResponse({ ...member, user_id: null })).toBe(false);
    expect(isGroupMemberResponse({ ...member, joined_at: 'invalid' })).toBe(false);
    expect(isGroupMemberResponseList([])).toBe(true);
    expect(isGroupMemberResponseList([member])).toBe(true);
    expect(isGroupMemberResponseList([member, null])).toBe(false);
  });
});
