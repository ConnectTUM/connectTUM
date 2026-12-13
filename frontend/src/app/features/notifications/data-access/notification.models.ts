export const NOTIFICATION_KINDS = [
  'match_proposed', 'match_completed', 'match_declined',
  'match_expired', 'match_cancelled', 'matching_suspended',
] as const;

export type KnownNotificationKind = (typeof NOTIFICATION_KINDS)[number];

export interface NotificationResponse {
  id: string;
  kind: string;
  payload: Record<string, unknown>;
  created_at: string;
  read_at: string | null;
}

export interface NotificationPage {
  items: NotificationResponse[];
  unread_count: number;
}

export interface NotificationReadUpdate {
  read: true;
}
