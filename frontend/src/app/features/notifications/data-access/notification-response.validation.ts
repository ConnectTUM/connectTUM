import { NotificationPage, NotificationResponse } from './notification.models';

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
}

export function isNotificationResponse(value: unknown): value is NotificationResponse {
  return record(value) &&
    typeof value['id'] === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value['id']) &&
    typeof value['kind'] === 'string' && value['kind'].trim().length > 0 &&
    record(value['payload']) && timestamp(value['created_at']) &&
    (value['read_at'] === null || timestamp(value['read_at']));
}

export function isNotificationPage(value: unknown): value is NotificationPage {
  if (!record(value)) return false;
  const items = value['items'];
  const count = value['unread_count'];
  return Array.isArray(items) && items.length <= 100 && Array.from(items).every(isNotificationResponse) &&
    new Set(items.map((item: NotificationResponse) => item.id)).size === items.length &&
    typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
}
