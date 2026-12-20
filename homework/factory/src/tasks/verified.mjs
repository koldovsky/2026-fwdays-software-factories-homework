import { readTask } from '../storage/tasks.mjs';
import { verifyArchive } from '../storage/documents.mjs';
import { changedDocument } from './documents.mjs';
import { verifyRecord } from './journal.mjs';
import { ensure } from '../verification/gates.mjs';

// Для Dashboard і репетицій. Читання не відновлює і не змінює Task.
export function verifiedTask(id) {
  const record = readTask(id);
  const { state } = verifyRecord(id, record);
  ensure(state.revision === record.state.revision, 'Незавершена зміна стану Task.');
  verifyArchive(id, record.history);
  ensure(!changedDocument(id, state), 'Документ змінився.');
  return record;
}
