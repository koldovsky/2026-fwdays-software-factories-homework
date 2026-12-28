// Required Notice: Copyright (c) 2026 Vyacheslav Koldovskyy (https://dev-ai.dev)
// Adapted from Project Factory Next, src/adapters.mjs.
// License: https://polyformproject.org/licenses/noncommercial/1.0.0

import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { StringDecoder } from 'node:string_decoder';

// Process boundary of the factory: the runner delegates execution here, but
// retains responsibility for integrity checks, acceptance and retry decisions.
const DEFAULT_TIMEOUT_MS = 180000;
const DEFAULT_OUTPUT_BYTES = 1024 * 1024;
const MAX_PROMPT_BYTES = 1024 * 1024;

function nonemptyString(value, field) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new TypeError(`${field} must be a nonempty string without NUL bytes`);
  }
  return value;
}

function positiveInteger(value, field, maximum) {
  if (!Number.isSafeInteger(value) || value <= 0 || value > maximum) {
    throw new TypeError(`${field} must be a positive integer <= ${maximum}`);
  }
  return value;
}

function nativeCommand(value) {
  nonemptyString(value, 'executable');
  if (/\.(cmd|bat|ps1)$/i.test(value)) {
    throw new TypeError('Use a native executable, not a shell wrapper (.cmd, .bat or .ps1)');
  }
  return value;
}

function decodeCaptured(chunks) {
  const bytes = Buffer.concat(chunks);
  // Invalid UTF-8 can expand into replacement characters. Keep even decoded output within its budget,
  // and do not emit a replacement character for a valid code point cut by the capture boundary.
  const normalized = Buffer.from(bytes.toString('utf8'));
  return new StringDecoder('utf8').write(normalized.subarray(0, bytes.length));
}

/**
 * Construct the exact Claude invocation from the controller's approved scope.
 * The permitted filename is a literal, root-level JavaScript product file,
 * not a permission expression supplied by the builder. Fail closed if the
 * controller has not selected a supported filename.
 *
 * A completed runtime is not an accepted candidate.
 */
export function buildAgentInvocation(options) {
  const { adapter, candidateDir, allowedFile, prompt, model, maxBudgetUsd } = options;
  if (adapter !== 'claude') throw new TypeError('adapter must be claude');
  nonemptyString(candidateDir, 'candidateDir');
  if (!isAbsolute(candidateDir)) throw new TypeError('candidateDir must be absolute');
  // Reject path separators, traversal, wildcard and permission-rule syntax.
  if (typeof allowedFile !== 'string' ||
      !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.js$/.test(allowedFile) ||
      /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])\.js$/i.test(allowedFile)) {
    throw new TypeError('allowedFile must be one literal root-level JavaScript filename');
  }
  nonemptyString(prompt, 'prompt');
  if (Buffer.byteLength(prompt) > MAX_PROMPT_BYTES) throw new TypeError('prompt exceeds 1 MiB');
  if (model !== undefined) nonemptyString(model, 'model');
  const timeoutMs = positiveInteger(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 'timeoutMs', 86400000);
  if (maxBudgetUsd !== undefined) {
    if (typeof maxBudgetUsd !== 'number' || !Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) {
      throw new TypeError('maxBudgetUsd must be a finite positive number');
    }
  }
  const command = nativeCommand(options.executable ?? `${adapter}${process.platform === 'win32' ? '.exe' : ''}`);
  // Keep standard permission enforcement. A single leading slash in a CLI
  // Edit rule anchors it to Claude's primary working directory (candidateDir).
  // The rule also covers Write; do not grant blanket Edit or Write permission.
  // runAgent sets that working directory, and unapproved prompts are denied.
  const args = ['--print', '--output-format', 'json', '--input-format', 'text',
    '--restricted', '--strict-mcp-config', '--tools', 'Read,Edit,Write,Glob,Grep',
    '--permission-mode', 'default', '--permission-prompts', 'none',
    '--allowedTools', `Edit(/${allowedFile})`,
    '--disable-slash-commands', '--no-chrome', '--no-session-persistence'];
  if (model !== undefined) args.push('--model', model);
  if (maxBudgetUsd !== undefined) args.push('--max-budget-usd', String(maxBudgetUsd));
  return { command, args, stdin: prompt, timeoutMs };
}

// Both the evaluator and the agent need a minimal operating-system environment.
const COMMON_ENV = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC',
  'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA',
  'LANG', 'LC_ALL', 'TERM', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY',
  'SSL_CERT_FILE', 'SSL_CERT_DIR', 'http_proxy', 'https_proxy', 'no_proxy']);

/** Construct the evaluator environment without inheriting agent credentials. */
export function buildEvaluatorEnvironment(candidateDir, source = process.env) {
  if (!isAbsolute(nonemptyString(candidateDir, 'candidateDir'))) {
    throw new TypeError('candidateDir must be absolute');
  }
  return { ...selectEnvironment(source, COMMON_ENV), FACTORY_CANDIDATE_DIR: candidateDir };
}

function selectEnvironment(source, keys) {
  return Object.fromEntries(Object.entries(source).filter(([key, value]) =>
    typeof value === 'string' && keys.has(process.platform === 'win32' ? key.toUpperCase() : key)));
}

/** Credentials are scoped to the Claude process, not the evaluator.
 * This is an inheritance filter, not filesystem or OS-level isolation.
 */
export function buildAgentEnvironment(adapter, source = process.env) {
  if (adapter !== 'claude') throw new TypeError('adapter must be claude');
  const keys = new Set([...COMMON_ENV, 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR']);
  return { ...selectEnvironment(source, keys), DISABLE_AUTOUPDATER: '1' };
}

/** Run a native child with bounded capture and a deadline. No shell is created. */
export async function runBoundedProcess({ command, args = [], stdin = '', cwd, timeoutMs = DEFAULT_TIMEOUT_MS,
  maxOutputBytes = DEFAULT_OUTPUT_BYTES, env = selectEnvironment(process.env, COMMON_ENV) }) {
  nativeCommand(command);
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string' || arg.includes('\0'))) {
    throw new TypeError('args must be an array of strings without NUL bytes');
  }
  if (typeof stdin !== 'string') throw new TypeError('stdin must be a string');
  positiveInteger(timeoutMs, 'timeoutMs', 86400000);
  positiveInteger(maxOutputBytes, 'maxOutputBytes', 64 * 1024 * 1024);
  const startedAt = performance.now();
  return new Promise(resolve => {
    let child;
    let timer;
    let forceTimer;
    let closeTimer;
    let finished = false;
    let status;
    let capturedBytes = 0;
    let outputBytes = 0;
    let processError;
    const stdout = [];
    const stderr = [];
    const finish = (exitCode = null, signal = null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (!['timeout', 'output-limit', 'stdin-error'].includes(status)) clearTimeout(forceTimer);
      clearTimeout(closeTimer);
      resolve({ status: status ?? (exitCode === 0 ? 'completed' : 'failed'), exitCode, signal,
        stdout: decodeCaptured(stdout), stderr: decodeCaptured(stderr),
        durationMs: Math.round(performance.now() - startedAt), outputBytes,
        truncated: outputBytes > maxOutputBytes,
        // A forced stop is not proof that every descendant has terminated.
        // The runner must stop the run until the worker environment is verified.
        cleanupRequired: ['timeout', 'output-limit', 'stdin-error'].includes(status), ...(processError ? { error: processError } : {}) });
    };
    const stop = reason => {
      if (status || finished) return;
      status = reason;
      if (child?.pid) {
        if (process.platform === 'win32') {
          // Target only the process tree created by this invocation; never interpolate a shell command.
          const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' });
          killer.on('error', () => child.kill());
          killer.on('exit', code => { if (code !== 0) child.kill(); });
        } else {
          try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
          forceTimer = setTimeout(() => {
            try { process.kill(-child.pid, 'SIGKILL'); } catch { /* group already exited */ }
          }, 1000);
        }
      }
      // A descendant can hold pipes open. Do not hang forever; an OS supervisor owns final cleanup.
      closeTimer = setTimeout(() => {
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        child?.stdin?.destroy();
        child?.unref();
        processError = 'Process cleanup did not complete within 3 seconds; destroy the worker environment';
        finish();
      }, 3000);
    };
    const capture = destination => chunk => {
      outputBytes += chunk.length;
      const remaining = maxOutputBytes - capturedBytes;
      if (remaining > 0) {
        const kept = chunk.subarray(0, remaining);
        destination.push(kept);
        capturedBytes += kept.length;
      }
      if (outputBytes > maxOutputBytes) stop('output-limit');
    };
    try {
      child = spawn(command, args, { cwd, env, shell: false, windowsHide: true,
        detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      status = error.code === 'ENOENT' ? 'runtime-unavailable' : 'failed';
      processError = error.message;
      finish();
      return;
    }
    child.stdout.on('data', capture(stdout));
    child.stderr.on('data', capture(stderr));
    child.once('error', error => {
      status ??= error.code === 'ENOENT' ? 'runtime-unavailable' : 'failed';
      processError = error.code === 'ENOENT'
        ? `Runtime unavailable: ${command}. Install the native CLI or supply executable with its absolute path.`
        : error.message;
      finish();
    });
    child.once('close', finish);
    // Early authentication/usage failures can close stdin before the prompt has been written.
    child.stdin.on('error', error => {
      if (!['EPIPE', 'ERR_STREAM_DESTROYED'].includes(error.code)) {
        processError = error.message;
        stop('stdin-error');
      }
    });
    timer = setTimeout(() => stop('timeout'), timeoutMs);
    child.stdin.end(stdin);
  });
}

/**
 * Translate the factory's agent request into an external Claude Code process.
 * A zero exit code only means the CLI completed; the independent evaluator
 * and the runner decide whether the candidate satisfies the task contract.
 */
export async function runAgent(options) {
  const invocation = buildAgentInvocation(options);
  const result = await runBoundedProcess({
    ...invocation, cwd: options.candidateDir,
    maxOutputBytes: options.maxOutputBytes ?? DEFAULT_OUTPUT_BYTES,
    env: buildAgentEnvironment(options.adapter, options.env ?? process.env)
  });
  return { adapter: options.adapter, ...result };
}
