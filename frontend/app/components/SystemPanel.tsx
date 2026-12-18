'use client';

import React, { useEffect, useState } from 'react';

import {
  ApiError,
  apiFetch,
  DEFAULT_TENANT,
  getAccessToken,
  getApiBase,
  getTenantId,
  setAccessToken,
  setApiBase,
  setTenantId,
} from '../../src/lib/api';
import {
  SystemConfigRead,
  SystemStatus,
  WorkerMonitorRead,
} from '../../src/lib/types';

function normalizeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unexpected error';
}

type SystemPanelProps = {
  systemStatus: SystemStatus | null;
  onStatus: (message: string | null) => void;
  onError: (message: string | null) => void;
  onTenantConnectionSaved: () => void;
  onSystemStatusRefresh: () => void;
};

type SecretField =
  | 'anthropic_api_key'
  | 'xai_api_key'
  | 'deepseek_api_key'
  | 'zai_api_key'
  | 'openai_api_key'
  | 'bedrock_aws_access_key_id'
  | 'bedrock_aws_secret_access_key'
  | 'bedrock_aws_session_token';

const secretFields: Array<[SecretField, string, keyof SystemConfigRead]> = [
  ['anthropic_api_key', 'Anthropic API key', 'anthropic_api_key_set'],
  ['xai_api_key', 'xAI API key', 'xai_api_key_set'],
  ['deepseek_api_key', 'DeepSeek API key', 'deepseek_api_key_set'],
  ['zai_api_key', 'Z.AI API key', 'zai_api_key_set'],
  ['openai_api_key', 'OpenAI API key', 'openai_api_key_set'],
  ['bedrock_aws_access_key_id', 'AWS access key ID', 'bedrock_access_key_set'],
  ['bedrock_aws_secret_access_key', 'AWS secret access key', 'bedrock_secret_key_set'],
  ['bedrock_aws_session_token', 'AWS session token (optional)', 'bedrock_session_token_set'],
];

// Public setup defaults. Protected settings replace them after authentication.
const providerDefaults = {
  llm_provider: 'openai' as SystemConfigRead['llm_provider'],
  openai_model: 'gpt-4o-mini',
  anthropic_model: 'claude-haiku-4-5',
  xai_model: 'grok-4.3',
  deepseek_model: 'deepseek-flash',
  zai_model: 'glm-5.3',
  bedrock_model_id: 'us.amazon.nova-lite-v1:0',
  bedrock_region: 'us-east-1',
  openai_max_tokens: 700,
  openai_timeout_seconds: 30,
};

const presetEndpoints = {
  openai: 'https://api.openai.com/v1/responses',
  bedrock: 'https://bedrock-runtime.{region}.amazonaws.com',
  anthropic: 'https://api.anthropic.com/v1/messages',
  xai: 'https://api.x.ai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  zai: 'https://api.z.ai/api/paas/v4/chat/completions',
};

function buildConfigPayload(config: SystemConfigRead): Record<string, unknown> {
  return {
    llm_provider: config.llm_provider,
    anthropic_model: config.anthropic_model,
    xai_model: config.xai_model,
    deepseek_model: config.deepseek_model,
    zai_model: config.zai_model,
    openai_model: config.openai_model,
    openai_max_tokens: config.openai_max_tokens,
    openai_temperature: config.openai_temperature,
    openai_timeout_seconds: config.openai_timeout_seconds,
    bedrock_model_id: config.bedrock_model_id,
    bedrock_region: config.bedrock_region,
    review_inline: config.review_inline,
    redis_url: config.redis_url,
    review_queue_name: config.review_queue_name,
    doc_repo_enabled: config.doc_repo_enabled,
    doc_repo_root: config.doc_repo_root,
    cors_allow_origins: config.cors_allow_origins,
    cors_allow_origin_regex: config.cors_allow_origin_regex,
    cors_allow_credentials: config.cors_allow_credentials,
    cors_allow_methods: config.cors_allow_methods,
    cors_allow_headers: config.cors_allow_headers,
    cors_max_age: config.cors_max_age,
    meta_agent_name: config.meta_agent_name,
    meta_agent_description: config.meta_agent_description,
    meta_agent_system_prompt: config.meta_agent_system_prompt,
    meta_agent_focus_areas: config.meta_agent_focus_areas,
    meta_agent_tone: config.meta_agent_tone,
    meta_agent_reference_notes: config.meta_agent_reference_notes,
    meta_agent_output_format: config.meta_agent_output_format,
    meta_agent_output_max_bullets: config.meta_agent_output_max_bullets,
    meta_agent_output_require_quote_excerpt: config.meta_agent_output_require_quote_excerpt,
    meta_agent_output_require_actionable: config.meta_agent_output_require_actionable,
    meta_agent_output_include_severity: config.meta_agent_output_include_severity,
    meta_agent_examples: config.meta_agent_examples,
    meta_max_directives_per_group: config.meta_max_directives_per_group,
    meta_global_dedupe_threshold: config.meta_global_dedupe_threshold,
  };
}

export function SystemPanel({
  systemStatus,
  onStatus,
  onError,
  onTenantConnectionSaved,
  onSystemStatusRefresh,
}: SystemPanelProps) {
  const [systemConfig, setSystemConfig] = useState<SystemConfigRead | null>(null);
  const [providerEdits, setProviderEdits] = useState<Partial<typeof providerDefaults>>({});
  const provider = { ...providerDefaults, ...systemConfig, ...providerEdits };
  const endpoints = systemConfig?.provider_endpoints ?? presetEndpoints;
  function editProvider(edits: Partial<typeof providerDefaults>) {
    setProviderEdits(current => ({ ...current, ...edits }));
  }
  const [secrets, setSecrets] = useState<Partial<Record<SecretField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [loadError, setLoadError] = useState('');
  const [workerMonitor, setWorkerMonitor] = useState<WorkerMonitorRead | null>(null);
  const [isWorkerMonitorLoading, setIsWorkerMonitorLoading] = useState(false);
  const [apiBase, setApiBaseState] = useState('');
  const [tenantId, setTenantIdState] = useState('');
  const [accessToken, setAccessTokenState] = useState('');

  useEffect(() => {
    setApiBaseState(getApiBase());
    setTenantIdState(getTenantId());
    setAccessTokenState(getAccessToken());
  }, []);

  async function loadSystemConfig() {
    try {
      const cfg = await apiFetch<SystemConfigRead>('/settings');
      setSystemConfig(cfg);
      setLoadError('');
    } catch (error) {
      setSystemConfig(null);
      const message = normalizeError(error);
      if (error instanceof ApiError && error.status === 401) {
        setLoadError('An administrator must authenticate. Save your access token in Client Connection below.');
        return;
      }
      setLoadError(/admin role required|admin access denied/i.test(message)
        ? 'Ask a system administrator to configure the LLM provider.'
        : `Could not load provider settings. ${message}`);
    }
  }

  async function loadWorkerMonitor() {
    setIsWorkerMonitorLoading(true);
    try {
      const monitor = await apiFetch<WorkerMonitorRead>('/admin/worker-monitor');
      setWorkerMonitor(monitor);
    } catch (error) {
      onError(normalizeError(error));
      setWorkerMonitor(null);
    } finally {
      setIsWorkerMonitorLoading(false);
    }
  }

  useEffect(() => {
    void loadSystemConfig();
    void loadWorkerMonitor();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const interval = setInterval(() => {
      void loadWorkerMonitor();
    }, 5000);
    return () => clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSystemConfigSave() {
    if (!systemConfig || saving) return;
    setSaving(true);
    setFeedback('');
    try {
      const payload = buildConfigPayload({ ...systemConfig, ...providerEdits });
      for (const [field] of secretFields) {
        if (secrets[field] !== undefined && field.startsWith(provider.llm_provider)) {
          payload[field] = secrets[field];
        }
      }
      const next = await apiFetch<SystemConfigRead>('/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      setSystemConfig(next);
      setProviderEdits({});
      setSecrets({});
      setFeedback('Settings saved.');
      onSystemStatusRefresh();
    } catch (error) {
      setFeedback(`Save failed. ${normalizeError(error)}`);
    } finally {
      setSaving(false);
    }
  }

  function handleTenantSave() {
    const resolvedApiBase =
      apiBase.trim() || (typeof window !== 'undefined' ? `${window.location.origin}/api` : getApiBase());
    if (resolvedApiBase !== getApiBase() || (tenantId || DEFAULT_TENANT) !== getTenantId()) {
      setProviderEdits({});
      setSecrets({});
    }
    setTenantId(tenantId || DEFAULT_TENANT);
    setApiBase(resolvedApiBase);
    setAccessToken(accessToken);
    onStatus('Connection settings saved.');
    setSystemConfig(null);
    void loadSystemConfig();
    void loadWorkerMonitor();
    onSystemStatusRefresh();
    onTenantConnectionSaved();
  }

  return (
        <div className="system-overlay">
          <div className="system-shell">
            <div className="system-header">
              <div>
                <div className="library-title">System Configuration</div>
                <div className="library-sub">
                  Manage provider, queue, storage, CORS, and local client connection settings.
                </div>
              </div>
              <div className="system-status-pills">
                <span className={`status-pill ${systemStatus?.redis.ok ? 'ok' : 'warn'}`}>
                  Redis {systemStatus?.redis.ok ? 'OK' : 'Down'}
                </span>
                <span
                  className={`status-pill ${
                    systemStatus && (systemStatus.llm?.ok ?? systemStatus.openai.ok) ? 'ok' : 'warn'
                  }`}
                >
                  LLM {systemStatus ? (systemStatus.llm?.ok ?? systemStatus.openai.ok) ? 'configured' : 'needs attention' : 'checking'}
                </span>
                <span className={`status-pill ${workerMonitor?.redis_ok ? 'ok' : 'warn'}`}>
                  Workers {workerMonitor?.redis_ok ? 'Online' : 'Unavailable'}
                </span>
              </div>
            </div>

            {systemStatus?.llm?.setup_required && (
              <div role="status">Configure the LLM provider to start reviewing documents. {systemStatus.llm.error}</div>
            )}
            {!systemConfig && <div role="status">{loadError || 'Loading settings…'}</div>}
            <div className="system-grid">
                <section className="system-card">
                  <div className="drawer-title">Configure your providers</div>
                  <label className="subtle" htmlFor="llm-provider">Provider</label>
                  <select
                    className="input"
                    id="llm-provider"
                    value={provider.llm_provider}
                    onChange={event => editProvider({ llm_provider: event.target.value as SystemConfigRead['llm_provider'] })}
                  >
                    <option value="openai">OpenAI</option>
                    <option value="bedrock">Amazon Bedrock</option>
                    <option value="anthropic">Anthropic</option>
                    <option value="xai">xAI</option>
                    <option value="deepseek">DeepSeek</option>
                    <option value="zai">Z.AI</option>
                  </select>
                  <div className="spacer" />
                  {endpoints[provider.llm_provider] && (
                    <p className="subtle">Provider endpoint <code>{endpoints[provider.llm_provider].replace('{region}', provider.bedrock_region)}</code></p>
                  )}
                  {provider.llm_provider !== 'bedrock' && <>
                    <label className="subtle" htmlFor="provider-model">Model ID</label>
                    <input className="input" id="provider-model"
                      value={provider[`${provider.llm_provider}_model`]}
                      onChange={(event) => editProvider({ [`${provider.llm_provider}_model`]: event.target.value })}
                    />
                  </>}
                  <div className="grid-two">
                    <div>
                      <label className="subtle">Max Tokens</label>
                      <input
                        className="input"
                        type="number"
                        value={provider.openai_max_tokens}
                        onChange={event => editProvider({ openai_max_tokens: Math.max(1, Number(event.target.value) || 1) })}
                      />
                    </div>
                    <div>
                      <label className="subtle">Timeout (sec)</label>
                      <input
                        className="input"
                        type="number"
                        value={provider.openai_timeout_seconds}
                        onChange={event => editProvider({ openai_timeout_seconds: Math.max(1, Number(event.target.value) || 1) })}
                      />
                    </div>
                  </div>
                  <div className="spacer" />
                  {provider.llm_provider === 'bedrock' && <>
                  <label className="subtle" htmlFor="bedrock-model">Bedrock Model ID</label>
                  <input
                    className="input"
                    id="bedrock-model"
                    value={provider.bedrock_model_id}
                    onChange={event => editProvider({ bedrock_model_id: event.target.value })}
                    placeholder="us.amazon.nova-lite-v1:0"
                  />
                  <div className="spacer" />
                  <label className="subtle" htmlFor="bedrock-region">Bedrock Region</label>
                  <input
                    className="input"
                    id="bedrock-region"
                    value={provider.bedrock_region}
                    onChange={event => editProvider({ bedrock_region: event.target.value })}
                    placeholder="us-east-1"
                  />
                  <div className="spacer" />
                  </>}
                  {systemConfig && <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={systemConfig.review_inline}
                      onChange={(event) =>
                        setSystemConfig((prev) =>
                          prev ? { ...prev, review_inline: event.target.checked } : prev
                        )
                      }
                    />
                    Run reviews inline (skip worker queue)
                  </label>}
                </section>

                <section className="system-card">
                  <div className="drawer-title">Provider credentials</div>
                  {provider.llm_provider === 'bedrock' && (
                    <p className="subtle">Use the worker’s AWS role or enter AWS credentials here.</p>
                  )}
                  {secretFields.filter(([field]) => field.startsWith(provider.llm_provider)).map(([field, label, flag]) => (
                    <div key={field} className="provider-secret">
                      <label className="subtle" htmlFor={field}>{label}</label>
                      <input id={field} className="input" type="password" autoComplete="new-password"
                        placeholder={secrets[field] === '' ? 'Will clear on save' : systemConfig?.[flag] ? 'Configured' : 'Enter credential'}
                        value={secrets[field] ?? ''}
                        onChange={(event) => setSecrets({ ...secrets, [field]: event.target.value || undefined })}
                      />
                      {systemConfig?.[flag] && <button className="ghost-button" type="button"
                        onClick={() => setSecrets({ ...secrets, [field]: secrets[field] === '' ? undefined : '' })}>
                        {secrets[field] === '' ? 'Undo clear' : 'Clear credential'}
                      </button>}
                    </div>
                  ))}
                </section>

              {systemConfig && (<>
                <section className="system-card">
                  <div className="drawer-title">Queue Monitor</div>
                  <div className="queue-stats-grid">
                    <div className="queue-stat">
                      <div className="subtle">Queue</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.name ?? 'review-jobs'}</div>
                    </div>
                    <div className="queue-stat">
                      <div className="subtle">Queued</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.queued ?? 0}</div>
                    </div>
                    <div className="queue-stat">
                      <div className="subtle">Running</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.started ?? 0}</div>
                    </div>
                    <div className="queue-stat">
                      <div className="subtle">Failed</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.failed ?? 0}</div>
                    </div>
                    <div className="queue-stat">
                      <div className="subtle">Deferred</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.deferred ?? 0}</div>
                    </div>
                    <div className="queue-stat">
                      <div className="subtle">Scheduled</div>
                      <div className="queue-stat-value">{workerMonitor?.queue?.scheduled ?? 0}</div>
                    </div>
                  </div>
                  <div className="spacer" />
                  <div className="drawer-title">Workers</div>
                  <div className="worker-list">
                    {(workerMonitor?.workers ?? []).length === 0 && (
                      <div className="subtle">
                        {isWorkerMonitorLoading ? 'Loading workers…' : 'No worker heartbeat detected.'}
                      </div>
                    )}
                    {(workerMonitor?.workers ?? []).map((worker) => (
                      <div className="worker-row" key={worker.name}>
                        <div>
                          <div className="history-msg">{worker.name}</div>
                          <div className="history-time">
                            state={worker.state}
                            {worker.current_job_id ? ` · job=${worker.current_job_id}` : ''}
                          </div>
                        </div>
                        <span className="pill">
                          {worker.last_heartbeat
                            ? new Date(worker.last_heartbeat).toLocaleTimeString()
                            : 'no heartbeat'}
                        </span>
                      </div>
                    ))}
                  </div>
                  {workerMonitor?.redis_error && (
                    <div className="subtle">Redis error: {workerMonitor.redis_error}</div>
                  )}
                </section>

                <section className="system-card system-card-span">
                  <div className="system-card-head">
                    <div className="drawer-title">Worker Logs</div>
                    <button
                      className="ghost-button"
                      type="button"
                      onClick={() => void loadWorkerMonitor()}
                      disabled={isWorkerMonitorLoading}
                    >
                      {isWorkerMonitorLoading ? 'Refreshing…' : 'Refresh Logs'}
                    </button>
                  </div>
                  <div className="worker-log-list">
                    {(workerMonitor?.logs ?? []).length === 0 && (
                      <div className="subtle">
                        {isWorkerMonitorLoading ? 'Loading logs…' : 'No worker events yet.'}
                      </div>
                    )}
                    {(workerMonitor?.logs ?? []).map((event) => (
                      <div className={`worker-log-row ${event.level}`} key={event.id}>
                        <div>
                          <div className="history-msg">
                            {event.message}
                            {event.document_title ? ` · ${event.document_title}` : ''}
                          </div>
                          <div className="history-time">
                            {new Date(event.timestamp).toLocaleString()} · {event.source}
                            {event.review_job_id ? ` · review #${event.review_job_id}` : ''}
                            {event.rq_job_id ? ` · rq ${event.rq_job_id}` : ''}
                          </div>
                          {event.detail && <div className="subtle worker-log-detail">{event.detail}</div>}
                        </div>
                        <span className={`status-pill ${event.level === 'error' ? 'warn' : 'neutral'}`}>
                          {event.level}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="system-card">
                  <div className="drawer-title">Queue & Storage</div>
                  <label className="subtle">Redis URL</label>
                  <input
                    className="input"
                    value={systemConfig.redis_url}
                    onChange={(event) =>
                      setSystemConfig((prev) => (prev ? { ...prev, redis_url: event.target.value } : prev))
                    }
                  />
                  <div className="spacer" />
                  <label className="subtle">Review Queue Name</label>
                  <input
                    className="input"
                    value={systemConfig.review_queue_name}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, review_queue_name: event.target.value } : prev
                      )
                    }
                  />
                  <div className="spacer" />
                  <label className="subtle">Document Repo Root</label>
                  <input
                    className="input"
                    value={systemConfig.doc_repo_root}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, doc_repo_root: event.target.value } : prev
                      )
                    }
                  />
                  <div className="spacer" />
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={systemConfig.doc_repo_enabled}
                      onChange={(event) =>
                        setSystemConfig((prev) =>
                          prev ? { ...prev, doc_repo_enabled: event.target.checked } : prev
                        )
                      }
                    />
                    Enable document git repository persistence
                  </label>
                </section>

                <section className="system-card">
                  <div className="drawer-title">CORS</div>
                  <label className="subtle">Allowed Origins (comma separated)</label>
                  <input
                    className="input"
                    value={systemConfig.cors_allow_origins}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, cors_allow_origins: event.target.value } : prev
                      )
                    }
                    placeholder="http://localhost:3000,https://opinion.zlyxy.me"
                  />
                  <div className="spacer" />
                  <label className="subtle">Allowed Origin Regex (optional)</label>
                  <input
                    className="input"
                    value={systemConfig.cors_allow_origin_regex ?? ''}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev
                          ? {
                              ...prev,
                              cors_allow_origin_regex: event.target.value.trim() || null
                            }
                          : prev
                      )
                    }
                    placeholder="https://.*\\.zlyxy\\.me"
                  />
                  <div className="grid-two">
                    <div>
                      <label className="subtle">Allow Methods</label>
                      <input
                        className="input"
                        value={systemConfig.cors_allow_methods}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev ? { ...prev, cors_allow_methods: event.target.value } : prev
                          )
                        }
                        placeholder="*"
                      />
                    </div>
                    <div>
                      <label className="subtle">Allow Headers</label>
                      <input
                        className="input"
                        value={systemConfig.cors_allow_headers}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev ? { ...prev, cors_allow_headers: event.target.value } : prev
                          )
                        }
                        placeholder="*"
                      />
                    </div>
                  </div>
                  <div className="grid-two">
                    <label className="toggle-row">
                      <input
                        type="checkbox"
                        checked={systemConfig.cors_allow_credentials}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev ? { ...prev, cors_allow_credentials: event.target.checked } : prev
                          )
                        }
                      />
                      Allow credentials
                    </label>
                    <div>
                      <label className="subtle">Max Age (sec)</label>
                      <input
                        className="input"
                        type="number"
                        value={systemConfig.cors_max_age}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev
                              ? { ...prev, cors_max_age: Math.max(0, Number(event.target.value) || 0) }
                              : prev
                          )
                        }
                      />
                    </div>
                  </div>
                </section>

                <section className="system-card">
                  <div className="drawer-title">Meta Agent</div>
                  <label className="subtle">Name</label>
                  <input
                    className="input"
                    value={systemConfig.meta_agent_name}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, meta_agent_name: event.target.value } : prev
                      )
                    }
                    placeholder="Meta Reviewer"
                  />
                  <div className="spacer" />
                  <label className="subtle">Description</label>
                  <input
                    className="input"
                    value={systemConfig.meta_agent_description}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, meta_agent_description: event.target.value } : prev
                      )
                    }
                    placeholder="Synthesizes reviewer comments into ranked directives."
                  />
                  <div className="spacer" />
                  <label className="subtle">System Prompt</label>
                  <textarea
                    className="input textarea"
                    rows={4}
                    value={systemConfig.meta_agent_system_prompt}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, meta_agent_system_prompt: event.target.value } : prev
                      )
                    }
                  />
                  <div className="spacer" />
                  <label className="subtle">Focus Areas (comma separated)</label>
                  <input
                    className="input"
                    value={systemConfig.meta_agent_focus_areas}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, meta_agent_focus_areas: event.target.value } : prev
                      )
                    }
                    placeholder="deduplication,conflict resolution,actionability"
                  />
                  <div className="grid-two">
                    <div>
                      <label className="subtle">Tone</label>
                      <input
                        className="input"
                        value={systemConfig.meta_agent_tone}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev ? { ...prev, meta_agent_tone: event.target.value } : prev
                          )
                        }
                        placeholder="decisive, practical"
                      />
                    </div>
                    <div>
                      <label className="subtle">Output Format</label>
                      <input
                        className="input"
                        value={systemConfig.meta_agent_output_format}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev ? { ...prev, meta_agent_output_format: event.target.value } : prev
                          )
                        }
                        placeholder="bullet_list"
                      />
                    </div>
                  </div>
                  <div className="spacer" />
                  <label className="subtle">Reference Notes (optional)</label>
                  <textarea
                    className="input textarea"
                    rows={3}
                    value={systemConfig.meta_agent_reference_notes ?? ''}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev
                          ? {
                              ...prev,
                              meta_agent_reference_notes: event.target.value.trim() || null
                            }
                          : prev
                      )
                    }
                  />
                  <div className="spacer" />
                  <label className="subtle">Examples (comma separated)</label>
                  <input
                    className="input"
                    value={systemConfig.meta_agent_examples}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev ? { ...prev, meta_agent_examples: event.target.value } : prev
                      )
                    }
                    placeholder="Use active voice,Always include next action"
                  />
                  <div className="grid-two">
                    <div>
                      <label className="subtle">Max bullets</label>
                      <input
                        className="input"
                        type="number"
                        value={systemConfig.meta_agent_output_max_bullets}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  meta_agent_output_max_bullets: Math.max(
                                    1,
                                    Number(event.target.value) || 1
                                  )
                                }
                              : prev
                          )
                        }
                      />
                    </div>
                    <div>
                      <label className="subtle">Max directives per group</label>
                      <input
                        className="input"
                        type="number"
                        value={systemConfig.meta_max_directives_per_group}
                        onChange={(event) =>
                          setSystemConfig((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  meta_max_directives_per_group: Math.max(
                                    1,
                                    Number(event.target.value) || 1
                                  )
                                }
                              : prev
                          )
                        }
                      />
                    </div>
                  </div>
                  <div className="spacer" />
                  <label className="subtle">Global dedupe threshold (0-1)</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min={0}
                    max={1}
                    value={systemConfig.meta_global_dedupe_threshold}
                    onChange={(event) =>
                      setSystemConfig((prev) =>
                        prev
                          ? {
                              ...prev,
                              meta_global_dedupe_threshold: Math.min(
                                1,
                                Math.max(0, Number(event.target.value) || 0)
                              )
                            }
                          : prev
                      )
                    }
                  />
                  <div className="spacer" />
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={systemConfig.meta_agent_output_require_actionable}
                      onChange={(event) =>
                        setSystemConfig((prev) =>
                          prev
                            ? {
                                ...prev,
                                meta_agent_output_require_actionable: event.target.checked
                              }
                            : prev
                        )
                      }
                    />
                    Require actionable directives
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={systemConfig.meta_agent_output_require_quote_excerpt}
                      onChange={(event) =>
                        setSystemConfig((prev) =>
                          prev
                            ? {
                                ...prev,
                                meta_agent_output_require_quote_excerpt: event.target.checked
                              }
                            : prev
                        )
                      }
                    />
                    Require quote excerpts
                  </label>
                  <label className="toggle-row">
                    <input
                      type="checkbox"
                      checked={systemConfig.meta_agent_output_include_severity}
                      onChange={(event) =>
                        setSystemConfig((prev) =>
                          prev
                            ? {
                                ...prev,
                                meta_agent_output_include_severity: event.target.checked
                              }
                            : prev
                        )
                      }
                    />
                    Include severity/priority guidance
                  </label>
                </section>

              </>)}
                <section className="system-card" id="client-connection">
                  <div className="drawer-title">Client Connection</div>
                  {systemStatus?.auth?.oidc_issuer_missing && (
                    <p role="status">To use an administrator token, configure OIDC_ISSUER_URL on the backend and restart the API.</p>
                  )}
                  <label className="subtle">API Base</label>
                  <input
                    className="input"
                    value={apiBase}
                    onChange={(event) => setApiBaseState(event.target.value)}
                    placeholder="https://odr.zlyxy.me/api"
                  />
                  <div className="spacer" />
                  <label className="subtle">Tenant ID</label>
                  <input
                    className="input"
                    value={tenantId}
                    onChange={(event) => setTenantIdState(event.target.value)}
                    placeholder={DEFAULT_TENANT}
                  />
                  <div className="spacer" />
                  <label className="subtle">OIDC/JWT Access Token</label>
                  <input
                    className="input"
                    type="password"
                    aria-label="OIDC/JWT Access Token"
                    value={accessToken}
                    onChange={(event) => setAccessTokenState(event.target.value)}
                    placeholder="Paste bearer token (stored in localStorage)"
                  />
                  <div className="spacer" />
                  <button className="ghost-button" type="button" onClick={handleTenantSave}>
                    Save Connection
                  </button>
                </section>
              </div>

            <div className="system-footer">
              <span role="status">{feedback}</span>
              <button className="primary-button" disabled={!systemConfig || saving} type="button" onClick={() => void handleSystemConfigSave()}>
                {saving ? 'Saving…' : 'Save Backend Settings'}
              </button>
            </div>
          </div>
        </div>
  );
}

export default SystemPanel;
