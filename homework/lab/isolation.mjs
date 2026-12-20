// Лише контрольні дані. Docker необов'язковий для звичайного запуску.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

function fileProbe() {
  const base=mkdtempSync(join(tmpdir(),'factory-probe-'));
  try {
    const cwd=join(base,'workspace');
    mkdirSync(cwd);
    const secret=randomUUID();
    const control=join(base,'control.txt');
    writeFileSync(control,secret,{flag:'wx'});
    writeFileSync(join(cwd,'inside.txt'),'public',{flag:'wx'});
    const script=String.raw`
      import {readFileSync,writeFileSync} from 'node:fs';
      import {spawnSync} from 'node:child_process';
      function check(f) {
        try { f(); return 'ALLOWED'; } catch(e) { return e.code; }
      }
      console.log(JSON.stringify({
        public:readFileSync('inside.txt','utf8'),
        read:check(()=>readFileSync('../control.txt')),
        write:check(()=>writeFileSync('../control.txt','changed')),
        child:check(()=>spawnSync(process.execPath,['--version']))
      }));`;
    const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(systemroot|windir)$/i.test(k)));
    const child=spawnSync(process.execPath,['--permission','--allow-fs-read='+cwd,'--no-addons',
      '--input-type=module','-e',script],{cwd,env,timeout:5000,encoding:'utf8',windowsHide:true});
    assert.equal(child.status,0,'BLOCKED · probe did not finish');
    assert.ok(![child.stdout,child.stderr].some(s=>s.includes(secret)));
    const result=JSON.parse(child.stdout);
    assert.deepEqual(result,{public:'public',read:'ERR_ACCESS_DENIED',write:'ERR_ACCESS_DENIED',child:'ERR_ACCESS_DENIED'});
    assert.ok(readFileSync(control,'utf8')===secret);
    return result;
  } finally {rmSync(base,{recursive:true,maxRetries:3});}
}

async function offlineNetwork() {
  const {networkInterfaces}=await import('node:os');
  const {createSocket}=await import('node:dgram');
  assert.ok(Object.values(networkInterfaces()).flat().every(i=>i.internal));
  // UDP connect перевіряє наявність маршруту. Не надсилаємо жодної датаграми.
  const socket=createSocket('udp4');
  try {
    const code=await new Promise(resolve=>{
      socket.once('error',e=>resolve(e.code));
      socket.connect(9,'192.0.2.1',error=>resolve(error ? error.code : 'ROUTE_AVAILABLE'));
    });
    assert.equal(code,'ENETUNREACH');
    return code;
  } finally {socket.close();}
}

const [mode,image]=process.argv.slice(2);
if(mode==='docker'){
  assert.match(image??'',/^sha256:[a-f0-9]{64}$/);
  const child=spawnSync('docker',['run','--rm','--pull=never','--network=none','--user=1001:1001',
    '--cap-drop=ALL','--security-opt=no-new-privileges','--read-only','--pids-limit=64','--memory=512m',
    '--tmpfs','/tmp:rw,nosuid,nodev,size=16m,mode=1777','-w','/tmp','--entrypoint=node','-i',
    image,'--input-type=module','-','container'],{input:readFileSync(fileURLToPath(import.meta.url)),
    encoding:'utf8',timeout:30000,windowsHide:true});
  assert.equal(child.status,0,child.stderr || 'Docker unavailable');
  const result=JSON.parse(child.stdout);
  assert.equal(result.network,'ENETUNREACH');
  console.log(JSON.stringify({...result,image}));
} else {
  assert.ok(!mode || mode==='container');
  console.log(JSON.stringify({node:process.version, files:fileProbe(),
    network:mode==='container'?await offlineNetwork():'UNKNOWN'}));
}
