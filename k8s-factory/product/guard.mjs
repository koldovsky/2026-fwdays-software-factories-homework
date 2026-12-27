// CLI продукту: node guard.mjs file.yaml … · код 0 — чисто, 1 — є порушення, 2 — файл не прочитано.
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';
import { check } from './policy.mjs';

let code = 0;
for (const file of process.argv.slice(2)) {
  const docs = parseAllDocuments(readFileSync(file, 'utf8'));
  if (!docs.length || docs.some(doc => doc.errors.length)) {
    console.log(`${file} · YAML не прочитано`);
    code = 2;
    continue;
  }
  for (const manifest of docs.map(doc => doc.toJS()).filter(Boolean)) {
    const found = check(manifest).sort();
    console.log(`${manifest.kind}/${manifest.metadata?.name} · ${found.join(', ') || 'OK'}`);
    if (found.length && code === 0) code = 1;
  }
}
process.exitCode = process.argv.length > 2 ? code : 2;
