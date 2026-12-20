import { getTask } from './manager.mjs';
import { readDocument } from '../storage/documents.mjs';
import { fingerprint } from './journal.mjs';
import { isFilesTask } from '../projects/aichat/files-control.mjs';

// Після перегляду версія залишається в архіві. Показуємо лише чинні документи.
export function resumeTask(id) {
  const { task, state, request, notice } = getTask(id);
  if (notice) throw new Error(notice + ' Повторіть task resume після перевірки.');
  const { status, revision, documentVersions: versions, documentHashes: hashes = {}, approvals = {} } = state;
  function archived(kind) {
    const text = readDocument(id, 'versions/' + kind + '/v' + versions[kind] + '.md');
    if (text === null || fingerprint(text) !== hashes[kind]) throw new Error('Змінено версію ' + kind + '.');
    return text;
  }
  const documents = {};
  for (const kind of ['requirements', 'plan']) {
    if (!approvals[kind] && status !== kind.toUpperCase() + '_REVIEW') continue;
    documents[kind] = { version: versions[kind], approved: Boolean(approvals[kind]),
      sha256: hashes[kind], markdown: archived(kind) };
  }
  const files = isFilesTask(id);
  return { id, title: task.title, status, revision, synthetic: task.synthetic === true,
    request, decisions: versions.decisions ? archived('decisions') : null, question: state.questions[0] ?? null,
    documents, runId: state.activeRunId ?? state.lastRunId ?? null, g8: state.g8 ?? null,
    ...(files && state.resultApproval ? { resultApproval: state.resultApproval } : {}),
    ...(files && state.rework ? { rework: state.rework } : {}),
    ...(state.integration ? { integration: state.integration } : {}),
    nextActions: [...state.nextActions.filter(a => !files || a !== 'checks demo'),
      ...(files && status === 'ACCEPTED' ? ['integration publish --dry-run','integration publish'] : []),
      ...(files && status === 'INTEGRATING' && state.integration?.resultUrl ? ['integration sync'] : []),
      ...(files && status === 'COMPLETED' ? ['task proof','integration archive','integration cleanup'] : []),
      ...(files && status === 'PLANNING' && !state.questions.length ? ['project plan'] : []),
      ...(files && status === 'PREPARING_CHECKS' ? ['project prepare'] : []),
      ...(status === 'READY' ? (files ? ['run preflight', ...(state.control?.version === 2 ? ['run start'] : [])]
        : ['run start']) : []),
      ...(status === 'ACCEPTANCE_REVIEW' ? ['task proof','approve result','task defect'] : []),
      ...(task.synthetic && status === 'ANALYZING' ? ['agent analyze'] : []),
      ...(task.synthetic && status === 'PLANNING' && !state.questions.length ? ['agent plan'] : [])] };
}
