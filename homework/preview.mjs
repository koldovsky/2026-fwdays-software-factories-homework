import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { evaluate, confirm } from './control/check.mjs';

export function preview() {
  const files=new Map();
  for (const path of ['view/index.html','view/page.mjs','view/style.css',
    'target/model.mjs','target/numeric.mjs','target/lexical.mjs']) {
    const type=path.endsWith('.css')?'text/css':path.endsWith('.html')?'text/html':'text/javascript';
    files.set(path.endsWith('.html')?'/':'/'+path,[type,readFileSync(new URL(path,import.meta.url))]);
  }
  const traces=['fail','pass'].map(mode=>{
    const result=evaluate(mode);
    const {decision}=confirm(mode,result);
    const {passed,total}=result.verdict;
    return {decision,passed,total,hash:result.identity.candidateHash};
  });
  const data=JSON.parse(readFileSync(new URL('./control/fixtures.json',import.meta.url)));
  files.set('/data.json',['application/json',JSON.stringify({traces,files:data.find(c=>c.id==='bytes').input.files})]);
  return createServer((req,res)=>{
    const entry=files.get(req.url);
    if (!entry || req.method!=='GET') return res.writeHead(404).end();
    res.writeHead(200,{'Content-Type':entry[0]+'; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});
    res.end(entry[1]);
  });
}

const server=preview();
server.listen(0,'127.0.0.1',()=>{
  console.log('Відкрийте http://127.0.0.1:'+server.address().port+'/   ·   Ctrl+C для зупинки');
});
