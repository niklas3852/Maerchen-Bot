import { describe, expect, it, vi } from 'vitest';

import type { SubmissionRepository } from '../src/db/repository.js';
import { clearDirectMessagePanel, renderDirectMessagePanel } from '../src/modules/intake/direct-message-panel.js';

describe('direct-message control panel', () => {
  it('edits the remembered panel instead of sending a second bot message', async () => {
    const message = {
      id: 'panel-1',
      author: { bot: true },
      edit: vi.fn(async () => message),
      delete: vi.fn(async () => undefined)
    };
    const channel = {
      isSendable: () => true,
      messages: { fetch: vi.fn(async () => message) },
      send: vi.fn(async () => message)
    };
    const repository = {
      getDirectMessagePanel: vi.fn(async () => ({ authorId: 'author-1', messageId: 'panel-1', submissionId: null })),
      recordDirectMessagePanel: vi.fn(async () => null),
      clearDirectMessagePanel: vi.fn(async () => null)
    } as unknown as SubmissionRepository;

    await renderDirectMessagePanel(
      channel as never,
      'author-1',
      'submission-1',
      { content: 'Aktualisierte Übersicht' },
      repository
    );

    expect(message.edit).toHaveBeenCalledOnce();
    expect(channel.send).not.toHaveBeenCalled();
    expect(repository.recordDirectMessagePanel).toHaveBeenCalledWith({
      authorId: 'author-1',
      messageId: 'panel-1',
      submissionId: 'submission-1'
    });
  });

  it('removes the remembered bot panel after an end-of-flow cleanup', async () => {
    const message = {
      id: 'panel-1',
      author: { bot: true },
      delete: vi.fn(async () => undefined)
    };
    const channel = {
      isSendable: () => true,
      messages: { fetch: vi.fn(async () => message) },
      send: vi.fn()
    };
    const repository = {
      getDirectMessagePanel: vi.fn(),
      recordDirectMessagePanel: vi.fn(),
      clearDirectMessagePanel: vi.fn(async () => ({ authorId: 'author-1', messageId: 'panel-1', submissionId: 'submission-1' }))
    } as unknown as SubmissionRepository;

    await clearDirectMessagePanel(channel as never, 'author-1', repository);

    expect(message.delete).toHaveBeenCalledOnce();
  });
});
