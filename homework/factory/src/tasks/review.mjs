import { transitionTask } from '../state/transitions.mjs';

const reasons = {
  REQUEST_CLARIFICATION: 'Потрібне уточнення вимог',
  ANSWER: 'Відповідь збережено у рішеннях',
  SUBMIT_REQUIREMENTS: 'Вимоги подано на погодження',
  SUBMIT_PLAN: 'План подано на погодження',
  APPROVE_REQUIREMENTS: 'Вимоги погоджено',
  APPROVE_PLAN: 'План погоджено',
};

export function availableActions(status, questions = []) {
  const commands = ['task show', 'history'];
  if (status === 'IN_PROGRESS') return [...commands, 'run status'];
  if (status === 'CANCELLED' || status === 'COMPLETED') return commands;
  const additional = {
    DRAFT: ['task continue'],
    ANALYZING: ['task ask', 'task validate', 'task submit'],
    CLARIFYING: ['task answer'],
    REQUIREMENTS_REVIEW: ['task validate', 'approve requirements', 'task revise'],
    PLANNING: questions.length ? ['task answer', 'task revise'] : ['task validate', 'task submit', 'task revise'],
    PLAN_REVIEW: ['task validate', 'approve plan', 'task revise'],
    PREPARING_CHECKS: ['task validate', 'task revise'],
    READY: ['checks verify', 'checks demo', 'task revise'],
    ACCEPTANCE_REVIEW: ['run status', 'task revise'],
    ACCEPTED: ['task proof', 'integration publish', 'task revise'],
    INTEGRATING: ['task proof', 'integration publish', 'integration sync', 'task defect', 'task revise'],
    NEEDS_ATTENTION: ['run status', 'run start', 'task revise'],
  };
  return [...commands, ...(additional[status] ?? []), 'task cancel'];
}

export function nextVersion(state, kind) {
  return (state.documentVersions[kind] ?? 0) + 1;
}

/** Відтворюємо наслідки перевіреної події без повторного читання чернеток. */
export function applyReview(state, type, details) {
  if (type === 'ACCEPT_RESULT') {
    const { binding } = details;
    const file = 'approvals/result-v' + (state.revision + 1) + '.json';
    if (binding.mode === 'aichat-files' && (state.control?.version !== 2
        || binding.controlHash !== state.control.sha256 || !Number.isSafeInteger(binding.attempt)
        || binding.attempt < 1 || !/^[a-f0-9]{40}$/.test(binding.baseSha)
        || ![binding.runHash, binding.patchHash, binding.proofHash, binding.policyHash]
          .every(hash => /^[a-f0-9]{64}$/.test(hash)))) {
      throw new Error('Неповна прив’язка G8 до версії AiChat.');
    }
    if (state.g8 !== 'PENDING' || binding.runId !== state.lastRunId || binding.candidateHash !== state.candidateHash
        || ![binding.evidenceHash, details.files[file]].every(hash => /^[a-f0-9]{64}$/.test(hash))) {
      throw new Error('Невідповідність G8 та результату Run.');
    }
    const next = transitionTask(state, type, { approved: true, candidateSha: state.candidateHash,
      approvedSha: binding.candidateHash });
    return { state: { ...next, g8: 'APPROVED', resultApproval: { file, binding } },
      reason: 'G8 погоджено для ' + binding.runId +
        (binding.mode === 'aichat-files' ? ' · AiChat · без публікації' : ' · локальний стенд') };
  }
  if (type === 'REPORT_DEFECT' || type === 'REQUEST_CHANGES') {
    const next = transitionTask(state, type, details);
    next.rework = { runId: state.lastRunId, reason: details.reason, baseSha: details.baseSha };
    delete next.g8;
    delete next.resultApproval;
    delete next.candidateHash;
    delete next.integration;
    return { state: next, reason: details.reason };
  }
  if (type === 'START_INTEGRATION') {
    if (state.g8 !== 'APPROVED' || state.resultApproval?.binding.evidenceHash !== details.evidenceHash
        || !/^[a-f0-9]{40}$/.test(details.head)) throw new Error('Відсутнє чинне G8.');
    const next = transitionTask(state, type, { approvalValid: true, candidateValid: true, baseValid: true });
    const binding = state.resultApproval.binding;
    if (binding.mode === 'aichat-files') {
      if (details.branch !== 'factory/' + binding.taskId || details.base !== binding.baseSha
          || !/^[a-f0-9]{40}$/.test(details.tree) || !/^[a-f0-9]{64}$/.test(details.bodyHash)
          || !Number.isSafeInteger(details.repositoryId) || !details.repository) throw new Error('Інша ціль AiChat.');
      return { state:{ ...next, integration:details }, reason:'GitHub · ' + details.branch + ' · ' + details.head };
    }
    return { state: { ...next, integration: details }, reason: 'Інтеграція в локальну гілку ' + details.branch };
  }
  if (type === 'OBSERVE_PR' || type === 'CONFIRM_MERGE') {
    const previous = state.integration;
    if (previous?.repository && (!details.resultUrl?.startsWith('https://github.com/' + previous.repository + '/pull/')
        || !/\/pull\/[1-9]\d*$/.test(details.resultUrl))) throw new Error('Інший URL GitHub.');
    if (!previous || previous.head !== details.head || previous.branch !== details.branch
        || (previous.resultUrl && previous.resultUrl !== details.resultUrl)) throw new Error('Підміна PR.');
    if (previous.repository && type === 'CONFIRM_MERGE') {
      const parents = details.mergeKind === 'MERGE_COMMIT' ? [previous.base,previous.head]
        : details.mergeKind === 'SQUASH_COMPATIBLE' ? [previous.base] : null;
      if (!previous.resultUrl || !parents || details.status !== 'MERGED' || details.mergedTree !== previous.tree
          || JSON.stringify(details.mergeParents) !== JSON.stringify(parents)
          || ![details.mainSha,details.mergeSha].every(sha => /^[a-f0-9]{40}$/.test(sha))
          || [previous.base,previous.head].includes(details.mergeSha)
          || !Number.isFinite(Date.parse(details.mergedAt)) || !/^[a-f0-9]{64}$/.test(details.syncHash)) {
        throw new Error('Неповний доказ злиття AiChat.');
      }
    }
    const next = transitionTask(state, type, details);
    next.integration = { ...previous, ...details };
    return { state: next, reason: details.resultUrl + ' · ' + details.status };
  }
  if (type === 'RETRY') {
    return { state: transitionTask(state, type, details), reason: details.source
      ? `Обрано ${details.source.runId}, спроба ${details.source.attempt}` : 'Обрано чисту базу' };
  }
  if (type === 'RUN_FAILED' || type === 'RUN_CANCELLED') {
    const next = transitionTask(state, type, details);
    if (details.contextHash !== state.contextHash || !/^[a-f0-9]{64}$/.test(details.runHash)) {
      throw new Error('Немає зв’язку з активним Run.');
    }
    delete next.contextHash;
    return { state: { ...next, lastRunId: details.runId }, reason: details.reason };
  }
  if (type === 'START_RUN' || type === 'RUN_PASSED') {
    const { runId, contextHash, runHash, candidateHash } = details;
    if (!/^RUN-\d{3,}$/.test(runId) || !/^[a-f0-9]{64}$/.test(contextHash)
        || !/^[a-f0-9]{64}$/.test(runHash)) throw new Error('Неповне посилання на Run.');
    const next = transitionTask(state, type, details);
    if (type === 'START_RUN') {
      return { state: { ...next, contextHash }, reason: details.mode === 'aichat-files'
        ? `Запущено ${runId} в окремому клоні AiChat` : `Запущено ${runId} на навчальному репозиторії` };
    }
    if (state.contextHash !== contextHash || !/^[a-f0-9]{64}$/.test(candidateHash)) {
      throw new Error('Немає підтвердженого кандидата цього Run.');
    }
    delete next.contextHash;
    return { state: { ...next, lastRunId: runId, candidateHash, g8: 'PENDING' },
      reason: details.mode === 'aichat-files' ? `${runId} пройшов G0–G7 AiChat. G8 очікує рішення людини`
        : `${runId} пройшов навчальні перевірки. G8 очікує рішення людини` };
  }
  if (type === 'SEAL_CHECKS') {
    const { anchor, criteria, explicit } = details;
    if (!state.approvals?.plan || !state.approvals.requirements || !Number.isSafeInteger(anchor.version)
        || anchor.version <= (state.lastControlVersion ?? 0) || !/^[0-9a-f]{64}$/.test(anchor.sha256)
        || (anchor.version > 1 && explicit !== true)) throw new Error('Потрібне погодження нової версії Control.');
    const next = transitionTask(state, type, {
      checksValid: true, coverageComplete: Number.isSafeInteger(criteria) && criteria > 0, controlSealed: true,
      replaceApproved: explicit === true && details.previous?.sha256 === state.control?.sha256
        && details.previous?.version === state.control?.version,
    });
    return {
      state: { ...next, checksVersion: anchor.version, lastControlVersion: anchor.version, control: anchor },
      reason: `Зафіксовано Control v${anchor.version}, критеріїв — ${criteria}`,
    };
  }
  const { kind, question, answer, reason, version, sha256, files } = details;
  const submit = type === 'SUBMIT_REQUIREMENTS' || type === 'SUBMIT_PLAN';
  const approve = type === 'APPROVE_REQUIREMENTS' || type === 'APPROVE_PLAN';
  const revise = type === 'REVISE_REQUIREMENTS' || type === 'REVISE_PLAN';
  if (!Object.hasOwn(reasons, type) && !revise) throw new Error('Невідома подія погодження.');
  if ((submit || approve || revise) && (!['requirements', 'plan'].includes(kind)
      || !type.endsWith('_' + kind.toUpperCase()))) throw new Error('Невідповідний тип документа.');
  const next = transitionTask(state, type, { question, answer, reason, validated: submit, approved: approve });
  const versions = { ...state.documentVersions };
  const hashes = { ...state.documentHashes };
  const approvals = { ...state.approvals };
  if (kind === 'plan' && (!approvals.requirements || details.requirementsVersion !== approvals.requirements.version)) {
    throw new Error('Змінилася погоджена версія вимог.');
  }
  if (type === 'ANSWER' || revise) {
    versions.decisions = nextVersion(state, 'decisions');
    hashes.decisions = files['decisions.md'];
  }
  if (submit) {
    if (version !== nextVersion(state, kind) || files[kind + '.md'] !== sha256) {
      throw new Error('Невірна версія або відбиток подання.');
    }
    versions[kind] = version;
    hashes[kind] = sha256;
  }
  if (approve) {
    if (versions[kind] !== version || hashes[kind] !== sha256) throw new Error('Застаріле погодження.');
    approvals[kind] = { version, sha256, file: `approvals/${kind}-v${version}.json` };
  }
  if (revise) {
    delete next.resultApproval;
    delete next.integration;
    delete next.rework;
    if (kind === 'requirements') delete approvals.requirements;
    delete approvals.plan;
    next.checksVersion = null;
    delete next.control;
    delete next.candidateHash;
    delete next.g8;
  }
  return {
    state: { ...next, documentVersions: versions, documentHashes: hashes, approvals },
    reason: revise ? reason : type === 'REQUEST_CLARIFICATION' && state.status === 'PLANNING'
      ? 'Потрібне технічне уточнення' : reasons[type],
  };
}
