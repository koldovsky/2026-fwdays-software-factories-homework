import { modelName } from './providers.mjs';

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const price = n => Number.isFinite(n) && n >= 0 ? n : null;
export function reason(message) {
  if (/quota|usage limit|rate.limit|429\b|credit balance|hit your limit|overloaded_error/i.test(message)) return 'QUOTA';
  if (/not logged in|login required|unauthorized|authentication|invalid api key|401\b/i.test(message)) return 'AUTH';
  if (/budget_usd|budget exceeded|max_budget/i.test(message)) return 'BUDGET';
  if (/timed out|connection reset|unavailable|network error|retryable|503\b/i.test(message)) return 'TRANSIENT';
  if (/sandbox|permission denied|not permitted|access is denied/i.test(message)) return 'PERMISSION';
  return 'PROVIDER';
}

function tokens(provider, u) {
  const codex = provider === 'codex';
  const cacheRead = count(codex ? u?.cached_input_tokens : u?.cache_read_input_tokens);
  let input = count(u?.input_tokens);
  if (codex) input = input !== null && cacheRead !== null && input >= cacheRead ? input - cacheRead : null;
  return { input, output: count(u?.output_tokens), cacheRead, cacheWrite: codex && u ? 0 : count(u?.cache_creation_input_tokens) };
}

// Зберігаємо лише останню відповідь до перевірки форми та лічильники. Текст подій не журналюємо.
export function eventStream(provider, projectResponse = value => value, textOnly = false) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let pending = '', answer, usage, model = null, fault, started = false, done = false, reportedUsd = null, events = 0;
  const tools = { shell: 0, mcp: 0, files: 0, denied: 0 };
  function line(raw) {
    if (!raw.trim()) return;
    const e = JSON.parse(raw);
    if (typeof e?.type !== 'string') throw new Error('FORMAT');
    events++;
    const codex = provider === 'codex';
    if (textOnly) {
      if (e.type === 'turn.started') started = true;
      if (codex && !started && e.type === 'item.completed' && e.item?.type === 'error'
          && e.item.message?.startsWith('Ignoring malformed agent role definition: duplicate agent role name ')) return;
      if (codex && e.type.startsWith('item.') && !['agent_message', 'reasoning'].includes(e.item?.type)) {
        throw new Error('Unexpected agent tool');
      }
      if (!codex && (e.type === 'assistant' && e.message?.content?.some(item => item.type === 'tool_use')
        || e.type === 'system' && e.subtype === 'init' && (e.tools?.length || e.mcp_servers?.length))) {
        throw new Error('Unexpected agent tool');
      }
    }
    if (done && (codex || e.type === 'result' || e.type === 'assistant')) throw new Error('FORMAT');
    const name = e.model ?? e.message?.model;
    if (modelName(name) && name !== 'unknown') model = name;
    if (codex && e.type === 'item.completed') {
      const item = e.item;
      if (item.type === 'agent_message') answer = item.text;
      if (item.type === 'command_execution') tools.shell++;
      if (item.type === 'mcp_tool_call') tools.mcp++;
      if (item.type === 'file_change') tools.files++;
    }
    if (!codex && e.type === 'assistant') {
      for (const item of e.message?.content ?? []) {
        if (item.type !== 'tool_use') continue;
        if (['Read', 'Edit', 'Write'].includes(item.name)) tools.files++;
        if (['Bash', 'PowerShell'].includes(item.name)) tools.shell++;
        if (item.name?.startsWith('mcp__')) tools.mcp++;
      }
    }
    if (e.type === 'error' || (codex && e.type === 'turn.failed')) {
      fault = reason(JSON.stringify(e));
    }
    if (codex ? e.type === 'turn.completed' : e.type === 'result') {
      done = true;
      usage = e.usage;
      if (!codex) {
        if (e.is_error !== false || e.subtype !== 'success') fault = reason(JSON.stringify(e));
        reportedUsd = price(e.total_cost_usd);
        answer = e.structured_output ?? e.result;
        if (Array.isArray(e.permission_denials)) tools.denied = e.permission_denials.length;
      }
    }
  }
  return {
    push(chunk) {
      const parts = (pending + decoder.decode(chunk, { stream: true })).split('\n');
      pending = parts.pop();
      for (const data of parts) line(data);
    },
    finish(exitCode, stderr, stopped) {
      try { line(pending + decoder.decode()); } catch { fault = 'FORMAT'; }
      let response = null;
      try {
        const parsed = typeof answer === 'string' ? JSON.parse(answer) : answer;
        if (['COMPLETED', 'NEEDS_INPUT', 'FAILED'].includes(parsed?.status)) response = projectResponse(parsed);
      } catch { /* Невалідна відповідь не відкриває перевірку. */ }
      let issue = stopped ?? fault;
      if (!issue && exitCode !== 0) issue = reason(stderr);
      if (!issue && (!done || !response)) issue = 'FORMAT';
      const status = ({ TIMEOUT: 'TIMEOUT', STOP: 'CANCELLED', OUTPUT_LIMIT: 'BUDGET_EXCEEDED',
        BUDGET: 'BUDGET_EXCEEDED' })[issue] ?? (issue ? 'ERROR' : response.status);
      return { status, reason: issue ?? null, events, model, tools, tokens: tokens(provider, usage), reportedUsd,
        response: issue ? null : response };
    },
  };
}
