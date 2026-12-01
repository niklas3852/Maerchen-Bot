export const submissionStatuses = [
  'DRAFT',
  'IN_REVIEW',
  'APPROVED',
  'REJECTED',
  'PUBLISHING',
  'PUBLISHED',
  'PUBLISH_FAILED',
  'CANCELLED',
  'EXPIRED'
] as const;

export type SubmissionStatus = (typeof submissionStatuses)[number];
export type DraftStage = 'TITLE' | 'CONTENT' | 'COMPLETE';
export const submissionOrigins = ['DISCORD_DM', 'WEB_PORTAL'] as const;
export type SubmissionOrigin = (typeof submissionOrigins)[number];
export type JobType =
  | 'SEND_MODERATION_CARD'
  | 'PUBLISH_SUBMISSION'
  | 'NOTIFY_SUBMITTED'
  | 'NOTIFY_REJECTION'
  | 'NOTIFY_ADMIN'
  | 'PURGE_CANCELLED_CONTENT'
  | 'DELETE_STORAGE_OBJECTS';

export interface Submission {
  id: string;
  reference: string;
  guildId: string;
  authorId: string;
  authorTag: string;
  origin: SubmissionOrigin;
  title: string | null;
  embedColor: string;
  status: SubmissionStatus;
  draftStage: DraftStage;
  reviewVersion: number;
  moderationMessageId: string | null;
  publicMessageId: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface SubmissionPart {
  id: string;
  submissionId: string;
  discordMessageId: string;
  origin: SubmissionOrigin;
  sourceId: string;
  content: string;
  ordinal: number;
  createdAt: Date;
}

export interface SubmissionAttachment {
  id: string;
  submissionId: string;
  sourceMessageId: string;
  origin: SubmissionOrigin;
  sourceId: string;
  originalName: string;
  safeName: string;
  declaredMime: string | null;
  detectedMime: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  scanStatus: 'CLEAN';
  ordinal: number;
  createdAt: Date;
}

export interface SubmissionDetail extends Submission {
  parts: SubmissionPart[];
  attachments: SubmissionAttachment[];
}
