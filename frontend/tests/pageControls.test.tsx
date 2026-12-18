// @vitest-environment jsdom

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

let mockPathname = '/';
let reviewStatus = 'completed';
let setupRequired = false;
let reviewMessage: string | null = null;
let mockSearchParams = new URLSearchParams();
let metaLatestScenario: 'missing' | 'available' | 'pending' | 'failed' = 'missing';
let metaStatusPollSequence: Array<'running' | 'completed' | 'failed' | 'not_found'> = [];
let metaStatusPollRequestCount = 0;
let metaStatusReachedCompletion = false;

function applyMockRoute(next: string) {
  const parsed = new URL(next, 'http://localhost');
  mockPathname = parsed.pathname;
  mockSearchParams = new URLSearchParams(parsed.search);
}

const pushMock = vi.fn((next: string) => {
  applyMockRoute(next);
});
const replaceMock = vi.fn((next: string) => {
  applyMockRoute(next);
});

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: pushMock, replace: replaceMock }),
  useSearchParams: () => ({
    get: (key: string) => mockSearchParams.get(key),
    has: (key: string) => mockSearchParams.has(key),
    toString: () => mockSearchParams.toString()
  })
}));

import HomePage from '../app/page';

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

describe('page controls', () => {
  beforeEach(() => {
    reviewStatus = 'completed';
    setupRequired = false;
    reviewMessage = null;
    mockPathname = '/';
    mockSearchParams = new URLSearchParams();
    metaLatestScenario = 'missing';
    metaStatusPollSequence = [];
    metaStatusPollRequestCount = 0;
    metaStatusReachedCompletion = false;
    pushMock.mockClear();
    replaceMock.mockClear();
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
        setItem: (key: string, value: string) => {
          store.set(key, value);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
        clear: () => {
          store.clear();
        }
      }
    });
    const personasPayload = [
      {
        id: 1,
        tenant_id: 'local-dev',
        name: 'Clarity Editor',
        description: 'Improves flow',
        system_prompt: 'Review for clarity',
        focus_areas: ['structure'],
        tone: 'direct',
        reference_notes: null,
        output_requirements: {
          format: 'bullet_list',
          max_bullets: 4,
          require_quote_excerpt: true,
          require_actionable: true,
          include_severity: false
        },
        examples: [],
        is_default: true,
        is_system_locked: true,
        sort_order: 10,
        color_theme: '#1d8a7a',
        group_id: null,
        is_active: true,
        created_at: new Date().toISOString()
      }
    ];
    const documentLibraryPayload = [
      {
        id: 101,
        title: 'Design Notes',
        latest_version_number: 1,
        latest_version_created_at: new Date().toISOString(),
        latest_review_status: 'completed',
        latest_review_job_id: 501
      }
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/personas/bundle/export')) {
        return json({
          schema_version: 'v1',
          exported_at: new Date().toISOString(),
          personas: []
        });
      }
      if (url.endsWith('/personas/bundle/import') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        if (body.dry_run) {
          return json({ created: 1, updated: 0, renamed: 0, skipped: 0, errors: [] });
        }
        return json({ created: 1, updated: 0, renamed: 0, skipped: 0, errors: [] });
      }
      if (url.endsWith('/documents/library')) return json(documentLibraryPayload);
      if (url.endsWith('/documents') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        return json(
          {
            id: 303,
            tenant_id: 'local-dev',
            title: body.title ?? 'Uploaded Doc',
            is_archived: false,
            archived_at: null,
            created_at: new Date().toISOString()
          },
          201
        );
      }
      if (url.endsWith('/documents')) return json([]);
      if (url.endsWith('/documents/101/history')) {
        return json([
          {
            sha: 'abcdef1234567',
            message: 'Update design notes',
            authored_at: new Date().toISOString()
          }
        ]);
      }
      if (url.includes('/review-jobs') && (!init?.method || init.method === 'GET')) {
        const parsed = new URL(url, 'http://localhost');
        const versionId = Number(parsed.searchParams.get('document_version_id') ?? '0');
        if (versionId === 703) {
          return json([
            {
              id: 888,
              tenant_id: 'local-dev',
              document_version_id: 703,
              status: 'completed',
              trigger: 'upload',
              provider: 'openai',
              model: 'gpt-4o-mini',
              completed_at: new Date().toISOString(),
              created_at: new Date().toISOString()
            }
          ]);
        }
        return json([
          {
            id: 501,
            tenant_id: 'local-dev',
            document_version_id: 401,
            status: reviewStatus,
            status_message: reviewMessage,
            trigger: 'upload',
            provider: 'openai',
            model: 'gpt-4o-mini',
            completed_at: new Date().toISOString(),
            created_at: new Date().toISOString()
          }
        ]);
      }
      if (url.endsWith('/review-jobs') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        const versionId = Number(body.document_version_id ?? 401);
        return json(
          {
            id: versionId === 703 ? 888 : 777,
            tenant_id: 'local-dev',
            document_version_id: versionId,
            status: 'queued',
            trigger: body.trigger ?? 'manual',
            provider: 'openai',
            model: 'gpt-4o-mini',
            completed_at: null,
            created_at: new Date().toISOString()
          },
          201
        );
      }
      if (url.endsWith('/documents/101/versions')) {
        return json([
          {
            id: 401,
            tenant_id: 'local-dev',
            document_id: 101,
            version_label: 'Initial upload',
            content: '# Design Notes',
            created_at: new Date().toISOString()
          }
        ]);
      }
      if (url.endsWith('/documents/303/versions') && init?.method === 'POST') {
        return json(
          {
            id: 703,
            tenant_id: 'local-dev',
            document_id: 303,
            version_label: 'Initial upload',
            content: '# Uploaded',
            created_at: new Date().toISOString()
          },
          201
        );
      }
      if (url.endsWith('/documents/303/versions')) {
        return json([
          {
            id: 703,
            tenant_id: 'local-dev',
            document_id: 303,
            version_label: 'Initial upload',
            content: '# Uploaded',
            created_at: new Date().toISOString()
          }
        ]);
      }
      if (url.endsWith('/documents/202/versions')) {
        return json([
          {
            id: 402,
            tenant_id: 'local-dev',
            document_id: 202,
            version_label: 'Imported',
            content: '# Imported Bundle',
            created_at: new Date().toISOString()
          }
        ]);
      }
      if (url.includes('/comments?document_version_id=401&review_job_id=501')) {
        return json([]);
      }
      if (url.includes('/comments?document_version_id=703')) {
        return json([]);
      }
      if (url.includes('/comments?document_version_id=401') && !url.includes('review_job_id=')) {
        return json([
          {
            id: 601,
            tenant_id: 'local-dev',
            persona_id: 1,
            document_version_id: 401,
            review_job_id: 500,
            text: 'Clarify this section.',
            start_offset: 0,
            end_offset: 10,
            excerpt: 'Design',
            created_at: new Date().toISOString()
          }
        ]);
      }
      if (url.includes('/meta-reviews/latest?')) {
        const parsed = new URL(url, 'http://localhost');
        const targetsPrimaryVersion = parsed.searchParams.get('document_version_id') === '401';
        const includeComments = parsed.searchParams.get('include_comments') !== 'false';
        const asAvailable = () =>
          json({
            id: 901,
            tenant_id: 'local-dev',
            document_version_id: 401,
            review_job_id: 501,
            input_hash: 'meta-hash',
            status: 'completed',
            is_synthesized: true,
            provider: 'openai',
            model: 'gpt-4o-mini',
            error_message: null,
            created_at: new Date().toISOString(),
            summary: {
              verdict: 'problems',
              attention_points: [
                {
                  meta_comment_id: 9501,
                  location: 'Opening, paragraph 1',
                  reason: 'Clarify the opening section to reduce ambiguity.',
                  priority: 'high',
                  start_offset: 0,
                  end_offset: 10,
                  source_comment_ids: [601]
                }
              ],
              clean_sections: [],
              clean_statement: 'No section is clean enough to skip yet.'
            },
            comments: [
              {
                id: 9501,
                content: 'Clarify the opening section to reduce ambiguity.',
                category: 'clarity',
                priority: 'high',
                impact: 'high',
                effort: 'low',
                confidence: 0.88,
                why_now: 'Readers may misinterpret scope.',
                recommended_change: 'Add a one-sentence framing statement.',
                verification_step: 'Re-run clarity reviewer and confirm no repeat issue.',
                status: 'open',
                assignee: null,
                due_at: null,
                rank_score: 8.4,
                start_offset: 0,
                end_offset: 10,
                order_index: 0,
                is_unsynthesized: false,
                sources: [
                  {
                    id: 9701,
                    comment_id: 601,
                    reviewer_name: 'Clarity Editor',
                    reviewer_id: 1,
                    original_comment_text: 'Clarify this section.'
                  }
                ]
              }
            ]
          });
        const asPending = () =>
          json({
            id: 902,
            tenant_id: 'local-dev',
            document_version_id: 401,
            review_job_id: 501,
            input_hash: 'meta-pending',
            status: 'running',
            is_synthesized: false,
            provider: 'openai',
            model: 'gpt-4o-mini',
            error_message: null,
            created_at: new Date().toISOString(),
            summary: null,
            comments: []
          });
        const asFailed = () =>
          json({
            id: 904,
            tenant_id: 'local-dev',
            document_version_id: 401,
            review_job_id: 501,
            input_hash: 'meta-failed',
            status: 'failed',
            is_synthesized: false,
            provider: 'openai',
            model: 'gpt-4o-mini',
            error_message: 'Provider timeout',
            created_at: new Date().toISOString(),
            summary: null,
            comments: []
          });

        if (!targetsPrimaryVersion) {
          return json({ detail: 'Meta review run not found' }, 404);
        }

        if (!includeComments) {
          metaStatusPollRequestCount += 1;
          const nextPollState = metaStatusPollSequence.shift() ?? null;
          if (nextPollState === 'running') {
            return asPending();
          }
          if (nextPollState === 'completed') {
            metaStatusReachedCompletion = true;
            return json({
              id: 901,
              tenant_id: 'local-dev',
              document_version_id: 401,
              review_job_id: 501,
              input_hash: 'meta-hash',
              status: 'completed',
              is_synthesized: true,
              provider: 'openai',
              model: 'gpt-4o-mini',
              error_message: null,
              created_at: new Date().toISOString(),
              summary: null,
              comments: []
            });
          }
          if (nextPollState === 'failed') {
            return asFailed();
          }
          if (nextPollState === 'not_found') {
            return json({ detail: 'Meta review run not found' }, 404);
          }

          if (metaStatusReachedCompletion || metaLatestScenario === 'available') return asAvailable();
          if (metaLatestScenario === 'pending') return asPending();
          if (metaLatestScenario === 'failed') return asFailed();
          return json({ detail: 'Meta review run not found' }, 404);
        }

        if (metaStatusReachedCompletion || metaLatestScenario === 'available') return asAvailable();
        if (metaLatestScenario === 'pending') return asPending();
        if (metaLatestScenario === 'failed') return asFailed();
        return json({ detail: 'Meta review run not found' }, 404);
      }
      if (url.endsWith('/meta-reviews') && init?.method === 'POST') {
        return json(
          {
            id: 903,
            tenant_id: 'local-dev',
            document_version_id: 401,
            review_job_id: 501,
            input_hash: 'meta-created',
            status: 'completed',
            is_synthesized: true,
            provider: 'openai',
            model: 'gpt-4o-mini',
            error_message: null,
            created_at: new Date().toISOString(),
            summary: {
              verdict: 'clean',
              attention_points: [],
              clean_sections: ['Entire document'],
              clean_statement: 'Entire document is clean — no significant issues found.'
            },
            comments: []
          },
          201
        );
      }
      if (url.endsWith('/personas') && (!init?.method || init.method === 'GET')) {
        return json(personasPayload);
      }
      if (url.endsWith('/personas') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'));
        return json({
          ...personasPayload[0],
          id: 2,
          name: body.name,
          system_prompt: body.system_prompt
        }, 201);
      }
      if (url.endsWith('/reset-defaults') && init?.method === 'POST') return json(personasPayload);
      if (url.includes('/personas/') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body || '{}'));
        return json({ ...personasPayload[0], ...body });
      }
      if (url.includes('/personas/') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/status')) {
        return json({
          redis: { ok: true, error: null },
          llm: { provider: 'openai', ok: !setupRequired, setup_required: setupRequired, error: null, model: 'gpt-4o-mini' },
          openai: { ok: true },
          review_queue: 'review-jobs',
          doc_repo_enabled: true
        });
      }
      if (url.endsWith('/settings') && (!init?.method || init.method === 'GET')) {
        return json({
          llm_provider: 'openai',
          anthropic_model: 'claude-haiku-4-5',
          xai_model: 'grok-4.3',
          deepseek_model: 'deepseek-flash',
          zai_model: 'glm-5.3',
          openai_model: 'gpt-4o-mini',
          openai_max_tokens: 700,
          openai_temperature: 0.2,
          openai_timeout_seconds: 30,
          bedrock_model_id: 'anthropic.claude-3-5-haiku-20241022-v1:0',
          bedrock_region: 'us-east-1',
          review_inline: false,
          redis_url: 'redis://localhost:6379/0',
          review_queue_name: 'review-jobs',
          doc_repo_enabled: true,
          doc_repo_root: '.run/doc-repos',
          cors_allow_origins: 'http://localhost:3000,https://opinion.zlyxy.me',
          cors_allow_origin_regex: null,
          cors_allow_credentials: false,
          cors_allow_methods: '*',
          cors_allow_headers: '*',
          cors_max_age: 600,
          meta_agent_name: 'Meta Reviewer',
          meta_agent_description: 'Synthesizes reviewer comments into ranked directives.',
          meta_agent_system_prompt: 'Synthesize reviewer comments into concise actions.',
          meta_agent_focus_areas: 'deduplication,conflict resolution,actionability',
          meta_agent_tone: 'decisive, practical',
          meta_agent_reference_notes: null,
          meta_agent_output_format: 'bullet_list',
          meta_agent_output_max_bullets: 5,
          meta_agent_output_require_quote_excerpt: false,
          meta_agent_output_require_actionable: true,
          meta_agent_output_include_severity: true,
          meta_agent_examples: '',
          meta_max_directives_per_group: 5,
          meta_global_dedupe_threshold: 0.72,
          openai_api_key_set: false,
          bedrock_access_key_set: false,
          bedrock_secret_key_set: false,
          bedrock_session_token_set: false
        });
      }
      if (url.endsWith('/settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body || '{}'));
        return json({
          ...body,
          llm_provider: body.llm_provider ?? 'openai',
          openai_model: body.openai_model ?? 'gpt-4o-mini',
          openai_max_tokens: body.openai_max_tokens ?? 700,
          openai_temperature: body.openai_temperature ?? 0.2,
          openai_timeout_seconds: body.openai_timeout_seconds ?? 30,
          bedrock_model_id: body.bedrock_model_id ?? 'anthropic.claude-3-5-haiku-20241022-v1:0',
          bedrock_region: body.bedrock_region ?? 'us-east-1',
          review_inline: body.review_inline ?? false,
          redis_url: body.redis_url ?? 'redis://localhost:6379/0',
          review_queue_name: body.review_queue_name ?? 'review-jobs',
          doc_repo_enabled: body.doc_repo_enabled ?? true,
          doc_repo_root: body.doc_repo_root ?? '.run/doc-repos',
          cors_allow_origins: body.cors_allow_origins ?? 'http://localhost:3000,https://opinion.zlyxy.me',
          cors_allow_origin_regex: body.cors_allow_origin_regex ?? null,
          cors_allow_credentials: body.cors_allow_credentials ?? false,
          cors_allow_methods: body.cors_allow_methods ?? '*',
          cors_allow_headers: body.cors_allow_headers ?? '*',
          cors_max_age: body.cors_max_age ?? 600,
          meta_agent_name: body.meta_agent_name ?? 'Meta Reviewer',
          meta_agent_description:
            body.meta_agent_description ?? 'Synthesizes reviewer comments into ranked directives.',
          meta_agent_system_prompt:
            body.meta_agent_system_prompt ?? 'Synthesize reviewer comments into concise actions.',
          meta_agent_focus_areas:
            body.meta_agent_focus_areas ?? 'deduplication,conflict resolution,actionability',
          meta_agent_tone: body.meta_agent_tone ?? 'decisive, practical',
          meta_agent_reference_notes: body.meta_agent_reference_notes ?? null,
          meta_agent_output_format: body.meta_agent_output_format ?? 'bullet_list',
          meta_agent_output_max_bullets: body.meta_agent_output_max_bullets ?? 5,
          meta_agent_output_require_quote_excerpt:
            body.meta_agent_output_require_quote_excerpt ?? false,
          meta_agent_output_require_actionable:
            body.meta_agent_output_require_actionable ?? true,
          meta_agent_output_include_severity:
            body.meta_agent_output_include_severity ?? true,
          meta_agent_examples: body.meta_agent_examples ?? '',
          meta_max_directives_per_group: body.meta_max_directives_per_group ?? 5,
          meta_global_dedupe_threshold: body.meta_global_dedupe_threshold ?? 0.72,
          openai_api_key_set: false,
          bedrock_access_key_set: false,
          bedrock_secret_key_set: false,
          bedrock_session_token_set: false
        });
      }
      if (url.endsWith('/documents/import-bundle') && init?.method === 'POST') {
        return json(
          {
            document_id: 202,
            version_id: 402,
            review_job_id: null,
            comments_imported: 1,
            personas_created: 0,
            meta_comments_imported: 0
          },
          201
        );
      }
      if (url.endsWith('/health')) return json({ status: 'ok' });
      if (url.endsWith('/admin/worker-monitor')) {
        return json({
          redis_ok: true,
          redis_error: null,
          queue: {
            name: 'review-jobs',
            queued: 1,
            started: 1,
            scheduled: 0,
            deferred: 0,
            failed: 0,
            finished: 3
          },
          workers: [
            {
              name: 'worker-a',
              state: 'busy',
              queues: ['review-jobs'],
              current_job_id: 'rq-123',
              last_heartbeat: new Date().toISOString()
            }
          ],
          logs: [
            {
              id: 'log-1',
              timestamp: new Date().toISOString(),
              level: 'info',
              source: 'review',
              message: 'Review job #501 is completed',
              detail: null,
              review_job_id: 501,
              rq_job_id: null,
              document_title: 'Design Notes'
            }
          ]
        });
      }
      if (url.endsWith('/admin/overview')) {
        return json({
          tenant_id: 'local-dev',
          repository: {
            enabled: true,
            root: '.run/doc-repos',
            tenant_root: '.run/doc-repos/local-dev',
            repository_count: 1
          },
          users: { total: 1, admins: 1, active: 1 },
          documents: { total: 1, archived: 0, active: 1 },
          jobs: { in_progress: 0, completed: 1, failed: 0, recent_total: 1 },
          in_progress_jobs: [],
          recent_jobs: [
            {
              id: 501,
              document_version_id: 401,
              document_id: 101,
              document_title: 'Design Notes',
              status: 'completed',
              trigger: 'upload',
              provider: 'openai',
              model: 'gpt-4o-mini',
              created_at: new Date().toISOString(),
              completed_at: new Date().toISOString()
            }
          ],
          recent_actions: [
            {
              id: 1,
              actor_user_id: 1,
              actor_email: 'admin@local',
              action: 'permission.update',
              target_type: 'permission',
              target_id: 1,
              details: 'level=viewer',
              created_at: new Date().toISOString()
            }
          ]
        });
      }
      if (url.includes('/admin/users')) {
        if (!init?.method || init.method === 'GET') {
          return json([
            {
              id: 1,
              tenant_id: 'local-dev',
              name: 'Local Admin',
              email: 'admin@local',
              role: 'admin',
              is_active: true,
              created_at: new Date().toISOString()
            }
          ]);
        }
        if (init.method === 'POST') {
          const body = JSON.parse(String(init.body || '{}'));
          return json(
            {
              id: 2,
              tenant_id: 'local-dev',
              name: body.name,
              email: body.email,
              role: body.role,
              is_active: true,
              created_at: new Date().toISOString()
            },
            201
          );
        }
      }
      if (url.includes('/admin/permissions')) {
        if (!init?.method || init.method === 'GET')
          return json([
            {
              id: 1,
              tenant_id: 'local-dev',
              document_id: 101,
              user_id: 1,
              permission_level: 'viewer',
              created_at: new Date().toISOString(),
              user_name: 'Local Admin',
              user_email: 'admin@local'
            }
          ]);
        if (init.method === 'POST') {
          const body = JSON.parse(String(init.body || '{}'));
          return json(
            {
              id: 1,
              tenant_id: 'local-dev',
              document_id: body.document_id,
              user_id: body.user_id,
              permission_level: body.permission_level,
              created_at: new Date().toISOString(),
              user_name: 'Local Admin',
              user_email: 'admin@local'
            },
            201
          );
        }
      }
      if (init?.method === 'POST' || init?.method === 'PATCH' || init?.method === 'DELETE') {
        return json({}, 204);
      }
      return json({});
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('opens library overlay from top nav', async () => {
    mockPathname = '/library';
    render(<HomePage />);
    expect(await screen.findByText('Review Ledger')).toBeTruthy();
  });

  it('routes brand logo to library', async () => {
    render(<HomePage />);
    const brand = await screen.findByRole('link', { name: /opinionated doc reviewer/i });
    expect(brand.getAttribute('href')).toBe('/library');
  });

  it('defaults to meta mode when latest meta directives are available', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(await screen.findByText('Problems')).toBeTruthy();
    expect(await screen.findByText('Top attention points')).toBeTruthy();
    expect(await screen.findByText('What is fine')).toBeTruthy();
    expect(await screen.findByText('Clarify the opening section to reduce ambiguity.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('keeps meta mode and shows explicit error state when latest meta synthesis failed', async () => {
    metaLatestScenario = 'failed';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(await screen.findByText('Unable to load meta directives right now.')).toBeTruthy();
    expect(await screen.findByText('Meta synthesis failed: Provider timeout')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('shows explicit pending state while meta synthesis is still running', async () => {
    metaLatestScenario = 'pending';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(await screen.findByText('Meta directives are still being synthesized…')).toBeTruthy();
    expect(await screen.findByText('Meta directives are still being synthesized.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('polls lightweight meta status while pending and hydrates full directives on completion', async () => {
    metaLatestScenario = 'pending';
    metaStatusPollSequence = ['running', 'completed'];
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Meta directives are still being synthesized.')).toBeTruthy();
    expect(await screen.findByText('Meta review loaded (1 directives).')).toBeTruthy();
    expect(await screen.findByText('Clarify the opening section to reduce ambiguity.')).toBeTruthy();

    const calls = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((args) =>
      String(args[0])
    );
    const statusPollCalls = calls.filter(
      (url) => url.includes('/meta-reviews/latest?') && url.includes('include_comments=false')
    );
    expect(statusPollCalls.length).toBeGreaterThan(0);
    expect(statusPollCalls.some((url) => url.includes('review_job_id=501'))).toBe(true);

    const hydratedCalls = calls.filter(
      (url) => url.includes('/meta-reviews/latest?') && !url.includes('include_comments=false')
    );
    expect(hydratedCalls.length).toBeGreaterThan(1);
  });

  it('bounds pending meta polling and pauses auto-refresh after max attempts', async () => {
    metaLatestScenario = 'pending';
    metaStatusPollSequence = Array.from({ length: 16 }, () => 'running');
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    await waitFor(
      () => {
        expect(
          screen.getByText(
            'Meta directives are still being synthesized. Auto-refresh paused to avoid noisy polling.'
          )
        ).toBeTruthy();
      },
      { timeout: 5000 }
    );

    expect(metaStatusPollRequestCount).toBe(8);
  });

  it('recompute retries meta synthesis from failed state and keeps meta mode active', async () => {
    metaLatestScenario = 'failed';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Unable to load meta directives right now.')).toBeTruthy();
    const recompute = await screen.findByRole('button', { name: 'Recompute' });
    fireEvent.click(recompute);

    expect(await screen.findByText('No meta directives produced for this version.')).toBeTruthy();
    expect(await screen.findByText('Clean')).toBeTruthy();
    expect(await screen.findByText('No significant issues found.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();

    const postCall = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls
      .slice()
      .reverse()
      .find((args) => String(args[0]).endsWith('/meta-reviews') && args[1]?.method === 'POST');
    expect(postCall).toBeTruthy();
    const body = JSON.parse(String(postCall?.[1]?.body ?? '{}'));
    expect(body).toMatchObject({
      document_version_id: 401,
      review_job_id: 501,
      force: true
    });
  });

  it('recompute from missing meta run after manual toggle does not regress to individual mode', async () => {
    metaLatestScenario = 'missing';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(
      await screen.findByText('Anchored reviewer comments for this document version.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Meta' }));
    expect(await screen.findByText('Verdict, top attention points, and clean sections.', {}, { timeout: 3000 })).toBeTruthy();
    expect(
      (await screen.findAllByText('No meta directives available for this run yet. Recompute to synthesize now.', {}, { timeout: 3000 })).length
    ).toBeGreaterThan(0);

    fireEvent.click(await screen.findByRole('button', { name: 'Recompute' }));
    expect(await screen.findByText('No meta directives produced for this version.')).toBeTruthy();
    expect(await screen.findByText('Clean')).toBeTruthy();
    expect(await screen.findByText('No significant issues found.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
  });

  it('falls back to individual mode when meta is missing, while preserving manual mode toggle', async () => {
    metaLatestScenario = 'missing';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(
      await screen.findByText('Anchored reviewer comments for this document version.')
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Meta' }));
    expect(await screen.findByText('Verdict, top attention points, and clean sections.', {}, { timeout: 3000 })).toBeTruthy();
    expect(
      (await screen.findAllByText('No meta directives available for this run yet. Recompute to synthesize now.', {}, { timeout: 3000 })).length
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: 'Individual' }));
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeTruthy();
  });

  it.each([
    ['retrying', 'Retry in progress', 'Attempt 2 of 3.'],
    ['partial', 'Review incomplete', '1 of 2 reviewers failed.'],
    ['failed', 'Review failed', 'The provider denied access.']
  ])('shows the selected review outcome for %s', async (status, heading, message) => {
    reviewStatus = status;
    reviewMessage = message;
    mockSearchParams = new URLSearchParams('doc=101&mode=meta');
    render(<HomePage />);
    expect(await screen.findByText(heading)).toBeTruthy();
    expect(await screen.findByText(message)).toBeTruthy();
  });

  it('restores individual mode from URL query state', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101&mode=individual');
    render(<HomePage />);

    expect(
      await screen.findByText('Anchored reviewer comments for this document version.')
    ).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeTruthy();
  });

  it('persists and restores selected meta directive via URL query state', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101&mode=meta&directive=9501');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector('.comment-card[data-meta-id="9501"].selected')).toBeTruthy();
    });

    replaceMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Individual' }));
    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('mode=individual') && !url.includes('directive='))).toBe(true);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Meta' }));
    const directiveCard = await waitFor(() => {
      const directiveCard = document.querySelector<HTMLElement>('.comment-card[data-meta-id="9501"]');
      expect(directiveCard).toBeTruthy();
      if (!directiveCard) throw new Error('Expected meta directive card #9501');
      return directiveCard;
    });
    fireEvent.click(directiveCard);
    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('mode=meta') && url.includes('directive=9501'))).toBe(true);
    });
  });

  it('clears invalid directive IDs from URL state gracefully', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101&mode=meta&directive=9999');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(await screen.findByText('Requested directive #9999 is not available for this run.')).toBeTruthy();

    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('mode=meta') && !url.includes('directive='))).toBe(true);
    });
  });

  it('drills down from a meta directive source into the linked reviewer comment', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101&mode=meta&directive=9501');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    fireEvent.click((await screen.findAllByText('Show sources (1)'))[0]);
    expect(await screen.findByText('Anchor excerpt: “Design”')).toBeTruthy();

    replaceMock.mockClear();
    fireEvent.click(await screen.findByRole('button', { name: 'Jump to source #601' }));

    expect(
      await screen.findByText('Anchored reviewer comments for this document version.')
    ).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeTruthy();
    await waitFor(() => {
      expect(document.querySelector('.comment-card[data-comment-id="601"].selected')).toBeTruthy();
    });
    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('mode=individual') && !url.includes('directive='))).toBe(true);
    });
  });

  it('supports drill-down roundtrip back to meta mode without breaking meta-first flow', async () => {
    metaLatestScenario = 'available';
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    render(<HomePage />);

    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();

    fireEvent.click((await screen.findAllByText('Show sources (1)'))[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Jump to source #601' }));
    expect(await screen.findByRole('button', { name: 'Refresh' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Meta' }));
    expect(await screen.findByText('Verdict, top attention points, and clean sections.')).toBeTruthy();
    expect(await screen.findByText('Clarify the opening section to reduce ambiguity.')).toBeTruthy();
  });

  it('refresh confirms and requests a fresh full review without a previous reviewer filter', async () => {
    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=101');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    render(<HomePage />);
    const refresh = await screen.findByRole('button', { name: 'Refresh' });
    const starts = () => vi.mocked(fetch).mock.calls.filter(([url, init]) =>
      String(url).endsWith('/review-jobs') && init?.method === 'POST');
    fireEvent.click(refresh);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(starts()).toHaveLength(0);
    fireEvent.click(refresh);
    await waitFor(() => expect(starts()).toHaveLength(1));
    expect(JSON.parse(String(starts()[0][1]?.body))).toEqual({ document_version_id: 401, trigger: 'manual' });
    confirm.mockRestore();
  });

  it('updates URL immediately after upload and restores uploaded context from URL', async () => {
    mockPathname = '/';
    mockSearchParams = new URLSearchParams();
    render(<HomePage />);

    const uploadInput = document.querySelector(
      'input[type="file"][accept=".md,.markdown,.txt,text/markdown,text/plain"]'
    );
    expect(uploadInput).toBeTruthy();

    replaceMock.mockClear();
    const uploadFile = {
      name: 'uploaded.md',
      text: async () => '# Uploaded\n\nBody'
    };
    fireEvent.change(uploadInput as HTMLInputElement, { target: { files: [uploadFile] } });

    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('doc=303'))).toBe(true);
    });

    (global.fetch as unknown as ReturnType<typeof vi.fn>).mockClear();
    cleanup();

    mockPathname = '/';
    mockSearchParams = new URLSearchParams('doc=303');
    render(<HomePage />);

    expect(
      await screen.findByText('No meta directives found for this run yet. Showing individual reviewer comments.')
    ).toBeTruthy();

    await waitFor(() => {
      const calls = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((args) =>
        String(args[0])
      );
      expect(calls.some((url) => url.includes('/documents/303/versions'))).toBe(true);
    });
  });

  it('redirects the review workspace to provider setup before an automatic run', async () => {
    setupRequired = true;
    mockSearchParams = new URLSearchParams('doc=101&run=1');
    render(<HomePage />);
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/system?setup=provider'));
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
      String(url).endsWith('/review-jobs') && init?.method === 'POST')).toBe(false);
  });

  it.each([
    ['anthropic', 'Anthropic', 'claude-haiku-4-5'],
    ['xai', 'xAI', 'grok-4.3'],
    ['deepseek', 'DeepSeek', 'deepseek-flash'],
    ['zai', 'Z.AI', 'glm-5.3']
  ])('loads the %s preset and saves its edited model and credential', async (id, label, model) => {
    mockPathname = '/system';
    render(<HomePage />);
    fireEvent.change(await screen.findByLabelText('Provider'), {target: {value: id}});
    expect((screen.getByLabelText('Model ID') as HTMLInputElement).value).toBe(model);
    expect(screen.queryByLabelText('Bedrock Region')).toBeNull();
    expect(screen.queryByLabelText('OpenAI API key')).toBeNull();
    fireEvent.change(screen.getByLabelText('Model ID'), {target: {value: 'custom'}});
    fireEvent.change(screen.getByLabelText(label + ' API key'), {target: {value: 'placeholder'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save Backend Settings'}));
    await screen.findByText('Settings saved.');
    const put = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url).endsWith('/settings') && init?.method === 'PUT');
    const body = JSON.parse(String(put?.[1]?.body));
    expect(body.llm_provider).toBe(id);
    expect(body[id + '_model']).toBe('custom');
    expect(body[id + '_api_key']).toBe('placeholder');
    expect(body.openai_api_key).toBeUndefined();
  });

  it('shows credentials for the selected provider and saves them together', async () => {
    mockPathname = '/system';
    setupRequired = true;
    render(<HomePage />);
    const key = await screen.findByLabelText('OpenAI API key');
    expect(key.getAttribute('type')).toBe('password');
    fireEvent.change(key, {target: {value: 'unused'}});
    fireEvent.change(screen.getByLabelText('Provider'), {target: {value: 'bedrock'}});
    expect(screen.queryByLabelText('OpenAI API key')).toBeNull();
    fireEvent.change(screen.getByLabelText('AWS access key ID'), {target: {value: 'test-id'}});
    fireEvent.change(screen.getByLabelText('AWS secret access key'), {target: {value: 'test-secret'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save Backend Settings'}));
    expect(await screen.findByText('Settings saved.')).toBeTruthy();
    const call = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url).endsWith('/settings') && init?.method === 'PUT');
    const payload = JSON.parse(String(call?.[1]?.body));
    expect(payload.llm_provider).toBe('bedrock');
    expect(payload.bedrock_aws_secret_access_key).toBe('test-secret');
    expect(payload.openai_api_key).toBeUndefined();
    expect((screen.getByLabelText('AWS secret access key') as HTMLInputElement).value).toBe('');
  });

  it('saves system settings to localStorage', async () => {
    mockPathname = '/system';
    render(<HomePage />);
    const apiInput = await screen.findByPlaceholderText('https://odr.zlyxy.me/api');
    const tenantInput = await screen.findByPlaceholderText('local-dev');

    fireEvent.change(apiInput, { target: { value: 'https://opinion.zlyxy.me/api' } });
    fireEvent.change(tenantInput, { target: { value: 'beta-tenant' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Connection' }));

    await waitFor(() => {
      expect(window.localStorage.getItem('odr_api_base')).toBe('https://opinion.zlyxy.me/api');
      expect(window.localStorage.getItem('odr_tenant_id')).toBe('beta-tenant');
    });
  });

  it('creates a new agent from agents page', async () => {
    mockPathname = '/agents';
    render(<HomePage />);

    fireEvent.click(await screen.findByRole('button', { name: 'New Agent' }));
    fireEvent.change(screen.getByPlaceholderText('Reviewer name'), {
      target: { value: 'Security Hawk' }
    });
    fireEvent.change(screen.getByPlaceholderText('How this agent should review and respond...'), {
      target: { value: 'Find security issues' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Agent' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Agent' })).toBeTruthy();
    });
  });

  it('duplicates an existing agent into a create draft', async () => {
    mockPathname = '/agents';
    render(<HomePage />);

    await screen.findByText('Clarity Editor');
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));

    expect(await screen.findByDisplayValue('Clarity Editor Copy')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create Agent' })).toBeTruthy();
  });

  it('quick toggles active status from the agent list', async () => {
    mockPathname = '/agents';
    render(<HomePage />);

    await screen.findByText('Clarity Editor');
    fireEvent.click(await screen.findByRole('button', { name: 'Disable' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Enable' })).toBeTruthy();
    });
    const patchCall = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
      (args) =>
        String(args[0]).includes('/personas/1') &&
        args[1]?.method === 'PATCH' &&
        String(args[1]?.body ?? '').includes('"is_active":false')
    );
    expect(patchCall).toBeTruthy();
  });

  it('filters agent list by search', async () => {
    mockPathname = '/agents';
    render(<HomePage />);

    await screen.findByText('Clarity Editor');
    fireEvent.change(await screen.findByPlaceholderText('Search agents'), {
      target: { value: 'not-a-match' }
    });

    expect(await screen.findByText('No agents match your search.')).toBeTruthy();
  });

  it.each(['/admin', '/library', '/history', '/agents', '/system'])('keeps %s open when a provider is missing', async path => {
    mockPathname = path;
    setupRequired = true;
    render(<HomePage />);
    await screen.findByText(/LLM provider issue/i);
    expect(replaceMock).not.toHaveBeenCalledWith('/system?setup=provider');
    expect(pushMock).not.toHaveBeenCalledWith('/system?setup=provider');
  });

  it('keeps Client Connection available after a 401 and reloads settings with the saved token', async () => {
    mockPathname = '/system';
    mockSearchParams = new URLSearchParams('setup=provider');
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (String(url).endsWith('/settings') && new Headers(init?.headers).get('Authorization') !== 'Bearer test-token') {
        return Promise.resolve(json({detail: 'Missing bearer token'}, 401));
      }
      return original(url, init);
    });
    render(<HomePage />);
    expect(await screen.findByText(/An administrator must authenticate/)).toBeTruthy();
    const selector = screen.getByLabelText('Provider') as HTMLSelectElement;
    expect(Array.from(selector.options, option => option.value)).toEqual(['openai', 'bedrock', 'anthropic', 'xai', 'deepseek', 'zai']);
    fireEvent.change(selector, {target: {value: 'deepseek'}});
    expect((screen.getByLabelText('Model ID') as HTMLInputElement).value).toBe('deepseek-flash');
    fireEvent.change(screen.getByLabelText('DeepSeek API key'), {target: {value: 'test-draft'}});
    const save = screen.getByRole('button', {name: 'Save Backend Settings'}) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('OIDC/JWT Access Token'), {target: {value: 'test-token'}});
    fireEvent.click(screen.getByRole('button', {name: 'Save Connection'}));
    await waitFor(() => expect(save.disabled).toBe(false));
    expect((screen.getByLabelText('DeepSeek API key') as HTMLInputElement).value).toBe('test-draft');
    fireEvent.click(save);
    await screen.findByText('Settings saved.');
  });

  it('shows an Add User authentication failure beside the form', async () => {
    mockPathname = '/admin';
    const original = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((url, init) =>
      String(url).endsWith('/admin/users') ? Promise.resolve(json({detail: 'Missing bearer token'}, 401)) : original(url, init));
    render(<HomePage />);
    expect(await screen.findByRole('link', {name: 'Open Client Connection'})).toBeTruthy();
    expect((screen.getByRole('button', {name: 'Add User'}) as HTMLButtonElement).disabled).toBe(true);
  });

  it('adds a user and displays the saved record after refresh', async () => {
    mockPathname = '/admin';
    const original = vi.mocked(fetch).getMockImplementation()!;
    let saved: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation((url, init) => {
      if (String(url).endsWith('/admin/users')) {
        if (init?.method === 'POST') {
          saved = {...JSON.parse(String(init.body)), id: 42, created_at: new Date().toISOString()};
          return Promise.resolve(json(saved, 201));
        }
        return Promise.resolve(json(saved ? [saved] : []));
      }
      return original(url, init);
    });
    render(<HomePage />);
    fireEvent.change(await screen.findByPlaceholderText('Name'), {target: {value: 'Casey'}});
    fireEvent.change(screen.getByPlaceholderText('Email'), {target: {value: 'casey@example.org'}});
    fireEvent.click(screen.getByRole('button', {name: 'Add User'}));
    expect(await screen.findByText('Created casey@example.org.')).toBeTruthy();
    expect(await screen.findByText('Casey · casey@example.org')).toBeTruthy();
  });

  it('opens admin overlay from route', async () => {
    mockPathname = '/admin';
    render(<HomePage />);
    expect(await screen.findByText('Administrator')).toBeTruthy();
    expect(await screen.findByText('Repository')).toBeTruthy();
    expect(await screen.findByText('Permission Matrix')).toBeTruthy();
    expect(await screen.findByText('Recent Admin Actions')).toBeTruthy();
    expect((await screen.findAllByText('Design Notes')).length).toBeGreaterThan(0);
    expect(await screen.findByText('level=viewer')).toBeTruthy();
    expect(await screen.findByText('permission.update · permission #1')).toBeTruthy();
  });

  it('opens history overlay from route', async () => {
    mockPathname = '/history';
    render(<HomePage />);
    expect(await screen.findByText('Review Runs')).toBeTruthy();
    expect(await screen.findByText('Document Commits')).toBeTruthy();
    expect(await screen.findByText('Update design notes')).toBeTruthy();
  });

  it('previews and applies agent import bundle', async () => {
    mockPathname = '/agents';
    render(<HomePage />);

    const fileInput = document.querySelector('input[type="file"][accept="application/json,.json"]');
    expect(fileInput).toBeTruthy();
    const bundle = {
      name: 'agents.json',
      text: async () =>
        JSON.stringify({
          schema_version: 'v1',
          personas: []
        })
    };
    fireEvent.change(fileInput as HTMLInputElement, { target: { files: [bundle] } });

    expect(await screen.findByText(/Import Preview: agents.json/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apply Import' }));
    expect(await screen.findByText(/Import complete:/i)).toBeTruthy();
  });

  it('imports review bundle from library and updates URL to imported document context', async () => {
    mockPathname = '/library';
    render(<HomePage />);

    const importInput = document.querySelector(
      'input[type="file"][accept="application/json,.json,application/zip,.zip"]'
    );
    expect(importInput).toBeTruthy();
    const bundle = {
      name: 'review_bundle.json',
      text: async () =>
        JSON.stringify({
          schema_version: 'odr.review-bundle.v2',
          document: { title: 'Imported doc' },
          version: { version_label: 'Imported', content: 'hello world' },
          comments: [
            {
              persona_name: 'Clarity Editor',
              text: 'Clarify',
              start_offset: 0,
              end_offset: 5
            }
          ]
        })
    };
    replaceMock.mockClear();
    fireEvent.change(importInput as HTMLInputElement, { target: { files: [bundle] } });

    await screen.findByText(/Imported 1 review bundle/i);
    await waitFor(() => {
      const urls = replaceMock.mock.calls.map((call) => String(call[0]));
      expect(urls.some((url) => url.includes('doc=202'))).toBe(true);
    });
  });
});
