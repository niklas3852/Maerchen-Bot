import type { SubmissionDetail } from '../../src/domain/submission.js';

export const baselineSubmission: SubmissionDetail = {
  id: '6b792d5e-27ac-47f6-8b87-8b5c01084ea0',
  reference: 'M-2026-WINTER01',
  guildId: '123456789012345678',
  authorId: '987654321098765432',
  authorTag: 'Winterfeder',
  origin: 'WEB_PORTAL',
  title: 'Die kleine Laterne im Schnee',
  embedColor: '#B52F52',
  status: 'IN_REVIEW',
  draftStage: 'COMPLETE',
  reviewVersion: 3,
  moderationMessageId: null,
  publicMessageId: null,
  reviewedBy: null,
  reviewedAt: null,
  createdAt: new Date('2026-11-28T12:00:00.000Z'),
  updatedAt: new Date('2026-11-28T12:05:00.000Z'),
  parts: [
    {
      id: '6e5485f0-87d1-4d3f-b71a-357cf0a2179d',
      submissionId: '6b792d5e-27ac-47f6-8b87-8b5c01084ea0',
      discordMessageId: 'text-part-one',
      origin: 'WEB_PORTAL',
      sourceId: 'text-part-one',
      content: 'Unter dem Apfelbaum stand eine kleine Laterne und wartete auf den ersten Schnee.',
      ordinal: 1,
      createdAt: new Date('2026-11-28T12:00:00.000Z')
    },
    {
      id: '5073c3d1-26f6-4c1c-9a1b-403fb8aa7f68',
      submissionId: '6b792d5e-27ac-47f6-8b87-8b5c01084ea0',
      discordMessageId: 'text-part-two',
      origin: 'WEB_PORTAL',
      sourceId: 'text-part-two',
      content: 'Als die Flocken kamen, leuchtete sie den Spatzen den Weg nach Hause.',
      ordinal: 2,
      createdAt: new Date('2026-11-28T12:01:00.000Z')
    }
  ],
  attachments: [
    {
      id: 'a7cfd904-706c-499b-8e97-13119bff0eef',
      submissionId: '6b792d5e-27ac-47f6-8b87-8b5c01084ea0',
      sourceMessageId: 'image-source',
      origin: 'WEB_PORTAL',
      sourceId: 'image-source',
      originalName: 'Laterne im Schnee.png',
      safeName: 'laterne-im-schnee.png',
      declaredMime: 'image/png',
      detectedMime: 'image/png',
      sizeBytes: 12_420,
      sha256: 'a'.repeat(64),
      storageKey: 'submissions/6b792d5e/laterne-im-schnee.png',
      scanStatus: 'CLEAN',
      ordinal: 1,
      createdAt: new Date('2026-11-28T12:02:00.000Z')
    },
    {
      id: '46bf6d97-b8ec-47a3-a3b9-a2ceec67caef',
      submissionId: '6b792d5e-27ac-47f6-8b87-8b5c01084ea0',
      sourceMessageId: 'avif-source',
      origin: 'WEB_PORTAL',
      sourceId: 'avif-source',
      originalName: 'winterhimmel.avif',
      safeName: 'winterhimmel.avif',
      declaredMime: 'image/avif',
      detectedMime: 'image/avif',
      sizeBytes: 8_112,
      sha256: 'b'.repeat(64),
      storageKey: 'submissions/6b792d5e/winterhimmel.avif',
      scanStatus: 'CLEAN',
      ordinal: 2,
      createdAt: new Date('2026-11-28T12:03:00.000Z')
    }
  ]
};

export function detailWith(overrides: Partial<SubmissionDetail>): SubmissionDetail {
  return {
    ...baselineSubmission,
    ...overrides,
    parts: overrides.parts ?? baselineSubmission.parts,
    attachments: overrides.attachments ?? baselineSubmission.attachments
  };
}
