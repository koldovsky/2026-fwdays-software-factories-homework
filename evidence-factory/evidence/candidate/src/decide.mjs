export function decide(evidence) {
  const sha = evidence?.merge?.sha;
  if (typeof sha !== 'string' || sha === '') {
    return { ready: false, reasons: ['NOT_MERGED'] };
  }

  const { ci, report } = evidence;
  const reasons = [];

  if (ci === undefined || ci === null) reasons.push('CI_MISSING');
  else if (ci.sha !== sha) reasons.push('CI_STALE');
  else if (ci.status !== 'success') reasons.push('CI_NOT_SUCCESS');

  if (report === undefined || report === null) reasons.push('REPORT_MISSING');
  else if (report.sha !== sha) reasons.push('REPORT_STALE');

  return { ready: reasons.length === 0, reasons };
}
