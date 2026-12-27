// CLI продукту: node guard.mjs file.yaml … · код 0 — чисто, 1 — є порушення, 2 — файл не прочитано.
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { check } from './policy.mjs';

// Kubernetes читає YAML 1.1: `privileged: yes` та `<<: *root` означають true. Читаємо так само, інакше це обхід.
function read(file) {
  const docs = parseAllDocuments(readFileSync(file, 'utf8'), { version: '1.1', merge: true });
  if (!docs.length || docs.some(doc => doc.errors.length || doc.directives.yaml.version !== '1.1')) throw Error('YAML');
  return docs.map(doc => doc.toJS()).filter(Boolean).flatMap(unfold);
}
const unfold = manifest => /List$/.test(manifest.kind) && Array.isArray(manifest.items) ? manifest.items.filter(Boolean).flatMap(unfold) : [manifest];

let code = process.argv.length > 2 ? 0 : 2;
for (const file of process.argv.slice(2)) {
  try {
    for (const manifest of read(file)) {
      const found = check(manifest).sort();
      console.log(`${manifest.kind}/${manifest.metadata?.name} · ${found.join(', ') || 'OK'}`);
      if (found.length && code === 0) code = 1;
    }
  } catch {
    console.log(`${file} · не прочитано`);
    code = 2;
  }
}
process.exitCode = code;
