// CLI продукту: node guard.mjs file.yaml … · код 0 — чисто, 1 — є порушення, 2 — файл не прочитано.
import { readFileSync } from 'node:fs';
import { parseAllDocuments, visit } from 'yaml';
import { check } from './policy.mjs';

// Kubernetes читає YAML 1.1, де `privileged: yes` означає true. Конструкції, які парсери тлумачать по-різному
// (явні теги, merge-ключі, інша версія YAML), не вгадуємо: такий файл отримує код 2, а не «чисто».
function ambiguous(doc) {
  let found = doc.errors.length > 0 || doc.directives.yaml.version !== '1.1';
  visit(doc, {
    Node: (_, node) => { if (node.tag) found = true; },
    Pair: (_, { key }) => { if ((key?.source ?? key?.value) === '<<') found = true; },
  });
  return found;
}
// Як і kubectl, вважаємо списком будь-який об’єкт із полем items.
function unfold(manifest) {
  if (typeof manifest?.kind !== 'string') throw Error('немає kind');
  if (!('items' in manifest)) return [manifest];
  if (!Array.isArray(manifest.items)) throw Error('items не є списком');
  return manifest.items.flatMap(unfold);
}
function read(file) {
  const docs = parseAllDocuments(readFileSync(file, 'utf8'), { version: '1.1' });
  if (!docs.length || docs.some(ambiguous)) throw Error('неоднозначний YAML');
  return docs.map(doc => doc.toJS()).filter(manifest => manifest !== null).flatMap(unfold);
}

let code = process.argv.length > 2 ? 0 : 2;
for (const file of process.argv.slice(2)) {
  try {
    const manifests = read(file);
    if (!manifests.length) throw Error('порожньо');
    for (const manifest of manifests) {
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
