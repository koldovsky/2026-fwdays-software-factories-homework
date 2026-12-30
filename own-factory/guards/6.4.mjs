import { join } from 'node:path';

const compared = change => async copy => {
  await copy.ready();
  await copy.factory('run');
  const [{ dir }] = copy.runs();
  await change?.(copy, dir);
  const { exit, codes } = await copy.factory('report', '--check');
  const [, detail] = copy.out.match(/REPORT_MISMATCH · (.+)/) ?? [];
  return { exit, codes, fields: detail?.split(', ').map(item => item.split(': ')[1]) ?? [] };
};

export default {
  title: 'the numbers on the dashboard match the raw event log',
  kind: 'refusal',
  limit: 'The same controller writes the reports and the events, so the check finds an edit or a bug in the sums, not a forged log.',
  cases: [
    { name: 'the dashboard and the events agree', run: compared(), expected: { exit: 0, codes: ['OK REPORT_MATCHES'], fields: [] } },
    { name: 'one number on the page is changed', run: compared((copy, dir) => copy.edit(join(dir, '..', 'index.html'), text => text.replace('запусків: 1', 'запусків: 2'))),
      expected: { exit: 1, codes: ['BLOCKED REPORT_MISMATCH'], fields: ['index.html'] } },
    { name: 'the cost in a report is lowered and the page is built again', run: compared(async (copy, dir) => {
      copy.edit(join(dir, 'report.json'), text => text.replace('"costCents": 45', '"costCents": 5'));
      await copy.factory('report');
    }), expected: { exit: 1, codes: ['BLOCKED REPORT_MISMATCH'], fields: ['total', 'perAccepted'] } },
  ],
};
