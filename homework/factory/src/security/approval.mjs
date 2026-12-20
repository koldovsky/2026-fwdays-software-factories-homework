import { verify } from 'node:crypto';
import { ensure } from '../verification/gates.mjs';

// Контролер сам збирає очікувані дані. Від підписувача приймаємо лише відокремлений підпис.
export function approvalBytes({ taskId, runId, scope, candidateHash, controlHash, policyHash }) {
  ensure(/^TASK-\d{3,}$/.test(taskId) && /^RUN-\d{3,}$/.test(runId)
    && ['accept', 'high', 'critical'].includes(scope)
    && [candidateHash, controlHash, policyHash].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s)),
  'Неповні дані погодження.');
  return Buffer.from(JSON.stringify(['factory-approval-v1', taskId, runId, scope, candidateHash, controlHash, policyHash]));
}

export function approvalVerifier(trustedKey) {
  ensure(trustedKey?.type === 'public' && trustedKey.asymmetricKeyType === 'ed25519', 'Немає довіреного ключа.');
  return (expected, signature) => Buffer.isBuffer(signature) && signature.length === 64
    && verify(null, approvalBytes(expected), trustedKey, signature);
}
