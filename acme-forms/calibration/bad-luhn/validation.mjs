// Pure validation for FORM-01. No DOM, no clock: the caller passes `now`.
export const MESSAGES = {
  name: 'Enter the name on the card',
  number: 'Enter a valid card number',
  expiry: 'Enter a valid expiry date',
  cvc: 'Enter a 3-digit code',
};

export function isValidCardNumber(text) {
  if (typeof text !== 'string') return false;
  const digits = text.replace(/ /g, '');
  if (!/^\d{16}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
  }
  return digits.length === 16; // DEFECT: Luhn checksum ignored
}

export function isValidExpiry(month, year, now) {
  if (!/^\d{2}$/.test(month ?? '') || !/^\d{4}$/.test(year ?? '')) return false;
  const m = Number(month);
  const y = Number(year);
  if (m < 1 || m > 12) return false;
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  return y > currentYear || (y === currentYear && m >= currentMonth);
}

export function isValidCvc(text) {
  return typeof text === 'string' && /^\d{3}$/.test(text);
}

export function validatePayment({ name, number, month, year, cvc }, now) {
  const errors = {};
  if (typeof name !== 'string' || name.trim() === '') errors.name = MESSAGES.name;
  if (!isValidCardNumber(number)) errors.number = MESSAGES.number;
  if (!isValidExpiry(month, year, now)) errors.expiry = MESSAGES.expiry;
  if (!isValidCvc(cvc)) errors.cvc = MESSAGES.cvc;
  return { valid: Object.keys(errors).length === 0, errors };
}
