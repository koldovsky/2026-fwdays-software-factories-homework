// Pure validation functions. Never read the system clock here: `now` is always passed in.

export const MESSAGES = Object.freeze({
  name: 'Enter the name on the card',
  number: 'Enter a valid card number',
  expiry: 'Enter a valid expiry date',
  cvc: 'Enter a 3-digit code',
});

function luhn(digits) {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export function isValidCardNumber(text) {
  if (typeof text !== 'string') return false;
  const digits = text.replace(/ /g, '');
  return /^[0-9]{16}$/.test(digits) && luhn(digits);
}

export function isValidExpiry(month, year, now) {
  if (typeof month !== 'string' || typeof year !== 'string') return false;
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) return false;
  if (!/^[0-9]{1,2}$/.test(month) || !/^[0-9]{4}$/.test(year)) return false;
  const m = Number(month);
  const y = Number(year);
  if (m < 1 || m > 12) return false;
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  return y > nowYear || (y === nowYear && m >= nowMonth);
}

export function isValidCvc(text) {
  return typeof text === 'string' && /^[0-9]{3}$/.test(text);
}

export function validatePayment({ name, number, month, year, cvc } = {}, now) {
  const errors = {};
  if (typeof name !== 'string' || name.trim() === '') errors.name = MESSAGES.name;
  if (!isValidCardNumber(number)) errors.number = MESSAGES.number;
  if (!isValidExpiry(month, year, now)) errors.expiry = MESSAGES.expiry;
  if (!isValidCvc(cvc)) errors.cvc = MESSAGES.cvc;
  return { valid: Object.keys(errors).length === 0, errors };
}
