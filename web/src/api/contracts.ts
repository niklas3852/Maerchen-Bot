export type SubmissionStatus =
  | 'DRAFT'
  | 'IN_REVIEW'
  | 'APPROVED'
  | 'REJECTED'
  | 'PUBLISHING'
  | 'PUBLISHED'
  | 'PUBLISH_FAILED'
  | 'CANCELLED'
  | 'EXPIRED';

export type SubmissionOrigin = 'DISCORD_DM' | 'WEB_PORTAL';

export type PortalUser = {
  id: string;
  tag: string;
  avatarUrl?: string;
};

export type Submission = {
  id: string;
  reference: string;
  authorTag: string;
  origin: SubmissionOrigin;
  title: string | null;
  embedColor: string;
  status: SubmissionStatus;
  draftStage: 'TITLE' | 'CONTENT' | 'COMPLETE';
  moderationMessageId?: string;
  publicMessageId?: string;
  publicPostUrl?: string;
  reviewedAt?: string;
  createdAt: string;
  updatedAt: string;
  textPartCount: number;
  attachmentCount: number;
};

export type TextPart = {
  id: string;
  content: string;
  ordinal: number;
  createdAt: string;
};

export type Attachment = {
  id: string;
  originalName: string;
  safeName: string;
  mime: string;
  sizeBytes: number;
  ordinal: number;
  createdAt: string;
  previewUrl?: string;
};

export type AuditEvent = {
  eventType: string;
  createdAt: string;
};

export type SubmissionDetail = Submission & {
  parts: TextPart[];
  attachments: Attachment[];
  auditEvents: AuditEvent[];
};

export type SubmissionPreview = {
  reference: string;
  title: string;
  author: string;
  text: string;
  attachments: Attachment[];
  embedColor: string;
  createdAt: string;
};

export type SubmissionFilter = 'all' | 'draft' | 'ready' | 'review' | 'approved' | 'published' | 'rejected' | 'archived';

export type StatusPresentation = {
  label: string;
  tone: 'draft' | 'review' | 'approved' | 'published' | 'rejected' | 'quiet';
  nextAction: string;
};

export type TimelineEntry = {
  label: string;
  detail: string;
  at: string;
  state: 'complete' | 'current' | 'quiet';
};

const statusPresentations: Record<SubmissionStatus, StatusPresentation> = {
  DRAFT: { label: 'Entwurf', tone: 'draft', nextAction: 'Weiter bearbeiten' },
  IN_REVIEW: { label: 'Eingesendet', tone: 'review', nextAction: 'Status ansehen' },
  APPROVED: { label: 'Angenommen', tone: 'approved', nextAction: 'Veröffentlichung abwarten' },
  REJECTED: { label: 'Abgelehnt', tone: 'rejected', nextAction: 'Details ansehen' },
  PUBLISHING: { label: 'Wird veröffentlicht', tone: 'review', nextAction: 'Status ansehen' },
  PUBLISHED: { label: 'Veröffentlicht', tone: 'published', nextAction: 'Beitrag öffnen' },
  PUBLISH_FAILED: { label: 'Veröffentlichung wird geprüft', tone: 'review', nextAction: 'Status ansehen' },
  CANCELLED: { label: 'Archiviert', tone: 'quiet', nextAction: 'Archiv ansehen' },
  EXPIRED: { label: 'Archiviert', tone: 'quiet', nextAction: 'Archiv ansehen' }
};

const auditLabels: Record<string, string> = {
  DRAFT_CREATED: 'Entwurf erstellt',
  WEB_DRAFT_CREATED: 'Entwurf erstellt',
  WEB_DRAFT_UPDATED: 'Entwurf gespeichert',
  WEB_ATTACHMENT_ADDED: 'Anhang hinzugefügt',
  WEB_ATTACHMENT_REMOVED: 'Anhang entfernt',
  WEB_ATTACHMENTS_REORDERED: 'Bildreihenfolge geändert',
  WEB_SUBMITTED_FOR_REVIEW: 'An das Team gesendet',
  WEB_DRAFT_CANCELLED: 'Entwurf archiviert',
  APPROVED: 'Vom Team angenommen',
  REJECTED: 'Vom Team abgelehnt',
  PUBLISHED: 'Im Märchenland veröffentlicht',
  MODERATION_APPROVED: 'Vom Team angenommen',
  MODERATION_REJECTED: 'Vom Team abgelehnt',
  PUBLICATION_STARTED: 'Veröffentlichung gestartet',
  PUBLICATION_COMPLETED: 'Im Märchenland veröffentlicht',
  PUBLICATION_FAILED: 'Veröffentlichung wird geprüft'
};

export function presentationFor(submission: Submission): StatusPresentation {
  if (submission.status === 'DRAFT' && submission.draftStage === 'COMPLETE') {
    return { label: 'Bereit zur Bestätigung', tone: 'draft', nextAction: 'Prüfen & einsenden' };
  }
  return statusPresentations[submission.status];
}

export function matchesFilter(submission: Submission, filter: SubmissionFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'draft':
      return submission.status === 'DRAFT' && submission.draftStage !== 'COMPLETE';
    case 'ready':
      return submission.status === 'DRAFT' && submission.draftStage === 'COMPLETE';
    case 'review':
      return ['IN_REVIEW', 'APPROVED', 'PUBLISHING', 'PUBLISH_FAILED'].includes(submission.status);
    case 'approved':
      return submission.status === 'APPROVED';
    case 'published':
      return submission.status === 'PUBLISHED';
    case 'rejected':
      return submission.status === 'REJECTED';
    case 'archived':
      return ['CANCELLED', 'EXPIRED'].includes(submission.status);
  }
}

export function timelineFor(detail: SubmissionDetail): TimelineEntry[] {
  const events = detail.auditEvents.map((event) => ({
    label: auditLabels[event.eventType] ?? 'Status aktualisiert',
    detail: event.eventType === 'WEB_SUBMITTED_FOR_REVIEW'
      ? 'Unsere Moderatoren schauen sich deine Einsendung jetzt an und prüfen, ob sie unseren Richtlinien entspricht.'
      : '',
    at: event.createdAt,
    state: 'complete' as const
  }));

  if (events.length > 0) {
    return events;
  }

  return [
    { label: 'Entwurf erstellt', detail: '', at: detail.createdAt, state: 'complete' },
    {
      label: presentationFor(detail).label,
      detail: detail.status === 'IN_REVIEW' ? 'Deine Einsendung wartet im Discord-Moderationsablauf.' : '',
      at: detail.updatedAt,
      state: 'current'
    }
  ];
}

export function combinedSubmissionText(parts: readonly string[]): string {
  return parts.map((part) => part.trim()).filter(Boolean).join('\n\n');
}

export function submissionTextLength(parts: readonly string[]): number {
  // Discord and DOM maxlength use UTF-16 code units. This intentionally does
  // not use Array.from(), because emoji outside the BMP take two code units.
  return combinedSubmissionText(parts).length;
}

export function validationErrors(title: string, parts: readonly string[], attachmentCount: number): string[] {
  const errors: string[] = [];
  const normalizedTitle = title.trim();
  const characterCount = submissionTextLength(parts);

  if (!normalizedTitle) errors.push('Gib deiner Einsendung einen Titel.');
  if (normalizedTitle.length > 180) errors.push('Der Titel darf höchstens 180 Zeichen haben.');
  if (characterCount > 4_096) errors.push('Dein gesamter Text darf höchstens 4.096 Zeichen haben, damit er vollständig in die Discord-Nachricht passt.');
  if (attachmentCount > 10) errors.push('Eine Discord-Nachricht kann höchstens 10 Bilder enthalten.');
  if (!parts.some((part) => part.trim()) && attachmentCount === 0) {
    errors.push('Füge mindestens einen Textteil oder einen Anhang hinzu.');
  }
  return errors;
}

export function formatDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '–';
  return new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
