export function decide(evidence) {
  const sha = evidence?.merge?.sha;
  if (typeof sha !== 'string' || !sha) return { ready: false, reasons: ['NOT_MERGED'] };
  const reasons = [];
  if (!evidence.ci) reasons.push('CI_MISSING');
  else if (evidence.ci.status !== 'success') reasons.push('CI_NOT_SUCCESS');
  if (!evidence.report) reasons.push('REPORT_MISSING');
  else if (evidence.report.sha !== sha) reasons.push('REPORT_STALE');
  return { ready: reasons.length === 0, reasons };
}
