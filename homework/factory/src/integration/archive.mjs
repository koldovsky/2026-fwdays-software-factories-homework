import { randomUUID } from 'node:crypto';
import { renameSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { root } from '../runs/budget.mjs';
import { report } from '../runs/manager.mjs';
import { inspect } from '../storage/tasks.mjs';
import { directory } from '../verification/control.mjs';
import { ensure, json, sha256 } from '../verification/gates.mjs';
import { fingerprint, folder, read, save, scan } from '../workspace/files.mjs';
import { cloneAt, git, head } from '../workspace/git.mjs';
import { applySnapshot, loadSnapshot } from '../workspace/index.mjs';
import { stageCandidate } from './aichat-git.mjs';
import { temporary } from './local-git.mjs';

export function locations({taskId, evidenceHash}, create = false) {
  const parts = ['logs','integration',taskId,'archive',evidenceHash];
  const dir = directory(parts,create);
  return { path:parts.join('/'), dir, bundle:join(dir,'base.bundle'),
    completion:join(directory(['tasks',taskId]),'completion.md') };
}

export function confirmFile(file, content, create) {
  if (create && !inspect(file)) {
    const tmp = file + '.' + randomUUID() + '.tmp';
    save(tmp,content);
    renameSync(tmp,file);
  }
  ensure(read(file).equals(Buffer.from(content)),'Файл архіву змінено · ' + file);
}

// База містить лише історію, досяжну з HEAD чистого клону Run. Гілки розробника не експортуємо.
export function makeBundle(source, base, path) {
  ensure(head(source) === base,'Інша база архіву.');
  if (inspect(path)) return;
  const temp = path + '.' + randomUUID() + '.tmp';
  git(source,['bundle','create',temp,'HEAD']);
  renameSync(temp,path);
}

export function withBase(path, base, use) {
  const hash = sha256(read(path));
  return temporary(temp => {
    const repo = join(temp,'base');
    git(temp,['init','--bare','--initial-branch=main',repo]);
    git(repo,['bundle','verify',path]);
    git(repo,['fetch','--no-tags',path,'HEAD:refs/heads/main']);
    ensure(head(repo) === base && sha256(read(path)) === hash,'Архів містить іншу базу Git.');
    return use(repo,temp,hash);
  });
}

export function restoreBundle(path, base, use) {
  return withBase(path,base,(repo,temp,hash)=>{
    use(repo,temp);
    return hash;
  });
}

export function verifyMerge(task, data) {
  const {state} = task;
  const {binding:b} = data;
  const t = state.integration;
  ensure(state.status === 'COMPLETED' && state.g8 === 'APPROVED' && b.mode === 'aichat-files'
    && t?.status === 'MERGED' && t.merged === true && t.evidenceHash === b.evidenceHash
    && t.base === b.baseSha && t.tree === t.mergedTree && /^[a-f0-9]{64}$/.test(t.syncHash),
  'Потрібне підтверджене злиття AiChat з чинним G8.');
  const dir = directory(['logs','integration',b.taskId,'sync',b.evidenceHash]);
  const bytes = read(join(dir,t.syncHash + '.json'));
  const receipt = JSON.parse(bytes);
  ensure(sha256(bytes) === t.syncHash && receipt.taskId === b.taskId && receipt.runId === b.runId
    && receipt.candidateHash === b.candidateHash && ['repository','repositoryId','branch','base','head','tree',
      'evidenceHash','resultUrl','merged','status','mergedAt','mergeSha','mergedTree','mergeKind','mergeParents','mainSha']
      .every(k=>equal(receipt[k],t[k])), 'Невідповідність квитанції злиття.');
}

export function restoreAll(task, data, bundle) {
  const {binding:b} = data;
  const refs = Array.from({length:b.attempt},(_,i)=>report(b.runId,'attempt-' + (i+1) + '/builder.json').snapshot);
  ensure(equal(refs.at(-1),data.ref),'Змінилася прийнята спроба.');
  const bundleHash = restoreBundle(bundle,b.baseSha,(repo,temp)=>{
    for (const [i,ref] of refs.entries()) {
      ensure(ref.runId === b.runId && ref.attempt === i+1 && ref.baseSha === b.baseSha
        && ref.baselineHash === data.ref.baselineHash,'Чужий знімок Run.');
      const {patch,dir} = loadSnapshot(root,ref);
      confirmFile(join(dir,'replay.json'),json(ref),false);
      const cwd = join(temp,'attempt-' + ref.attempt);
      cloneAt(repo,b.baseSha,cwd);
      if (ref.attempt !== b.attempt) applySnapshot(cwd,patch,ref);
      else {
        const restored = stageCandidate({cwd,...fingerprint(cwd)},data);
        ensure(restored.tree === task.state.integration.mergedTree && equal(restored.changed,task.state.integration.changed),
          'Відновлений вміст не збігається зі злиттям.');
      }
    }
  });
  return { refs, bundleHash };
}

export function verifyArchive(task,data,create = false,markdown) {
  verifyMerge(task,data);
  const {binding:b} = data;
  const files = locations(b,create);
  if (create) makeBundle(directory(['workspaces',b.runId,'source']),b.baseSha,files.bundle);
  const {refs,bundleHash} = restoreAll(task,data,files.bundle);
  if (markdown !== undefined) confirmFile(files.completion,markdown,create);
  const manifest = { binding:b, taskHash:task.state.lastEventHash, syncHash:task.state.integration.syncHash,
    mergeSha:task.state.integration.mergeSha, tree:task.state.integration.tree, bundleHash,
    completionHash:sha256(read(files.completion)), refs };
  confirmFile(join(files.dir,'archive.json'),json(manifest),create);
  return { files, refs, receipt:json({runId:b.runId,archiveHash:sha256(json(manifest))}) };
}

// Дозволяємо лише відомі матеріали цього Run. Перевіряємо також допоміжні клони.
export function checkContents(work, inputs, refs) {
  scan(work);
  const names = readdirSync(work);
  const copies = names.filter(n=>/^verify-[a-zA-Z0-9]{6}$/.test(n));
  ensure(copies.length === refs.length && names.length === 4 + copies.length && names.includes('.owner')
    && names.includes('source') && !readdirSync(folder(work,'output')).length,
  'Зайві або відсутні дані робочого середовища.');
  const ctx = folder(work,'context');
  ensure(equal(readdirSync(ctx).sort(),Object.keys(inputs).sort()),'Невідомий контекст Run.');
  for (const [name,content] of Object.entries(inputs)) confirmFile(join(ctx,name),content,false);
  const checkGit = (cwd,base,staged) => {
    scan(folder(cwd,'.git'),name=>{
      ensure(/^(?:config|description|HEAD|index|packed-refs|hooks\/[\w-]+\.sample|info\/exclude|logs\/HEAD|(?:logs\/)?refs\/heads\/main|objects\/(?:[a-f0-9]{2}\/[a-f0-9]{38}|pack\/pack-[a-f0-9]{40}\.(?:pack|idx|rev)))$/.test(name),
        'Сторонні дані у службовій теці Git.');
    });
    ensure(head(cwd) === base && !git(cwd,['remote']).length
      && git(cwd,['show-ref']).toString().trim() === base + ' refs/heads/main','Сторонні зміни Git у клоні.');
    git(cwd,staged ? ['diff','--quiet'] : ['diff','--cached','--quiet',base]);
  };
  checkGit(folder(work,'source'),refs.at(-1).baseSha,false);
  const remaining = [...refs];
  for (const copy of copies) {
    const dir = folder(work,copy);
    ensure(equal(readdirSync(dir),['source']),'Сторонні файли у клоні перевірки.');
    const cwd = folder(dir,'source');
    const {candidateHash} = fingerprint(cwd);
    const i = remaining.findIndex(ref=>ref.candidateHash === candidateHash);
    ensure(i >= 0,'Змінено клон перевірки.');
    checkGit(cwd,remaining.splice(i,1)[0].baseSha,true);
  }
}
