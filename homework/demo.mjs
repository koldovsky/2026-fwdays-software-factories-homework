import { evaluate, confirm } from './control/check.mjs';

try {
  const [arg,...extra]=process.argv.slice(2);
  if (extra.length || !['fail','pass','check-fail'].includes(arg)) throw new Error('Оберіть fail або pass.');
  const mode=arg==='pass'?'pass':'fail';
  const current=evaluate(mode);
  const {decision,expected,actual,original}=confirm(mode,current);
  const {identity,verdict}=current;
  console.log([
    'TASK-002 · FR-002 → AC-002 · ' + (mode==='fail'?'Текстове порівняння':'Числове порівняння'),
    'Demo Target SHA-256  '+identity.candidateHash,
    'Demo Control SHA-256 '+identity.controlHash,
    'Кандидат RUN-002 · SHA-256 '+original,'',
    ...verdict.rows.map(r=>(r.passed?'PASS':'FAIL')+'  '+r.criterion+'  '+r.id),'',
    'Очікували   '+expected.join(', ')+' Б',
    'Отримали    '+actual.join(', ')+' Б',
    'G4 · '+verdict.passed+'/'+verdict.total+' · '+decision,
    'Усі спостереження збігаються з відкритим записом RUN-002.'
  ].join('\n'));
  if (arg==='check-fail' && decision==='REJECTED') process.exitCode=1;
} catch(error) {
  console.error('BLOCKED · '+error.message);
  process.exitCode=2;
}
