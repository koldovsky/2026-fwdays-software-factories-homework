// DOM wiring only. Validation lives in validation.mjs. Nothing is sent over the network.
import { validatePayment } from './validation.mjs';

const form = document.getElementById('payment-form');
const status = document.getElementById('status');

// error key -> [control id, error element id]
const FIELDS = {
  name: ['name', 'name-error'],
  number: ['card-number', 'card-number-error'],
  expiry: ['exp-month', 'expiry-error'],
  cvc: ['cvc', 'cvc-error'],
};

form.addEventListener('submit', (event) => {
  event.preventDefault();

  const values = {
    name: document.getElementById('name').value,
    number: document.getElementById('card-number').value,
    month: document.getElementById('exp-month').value,
    year: document.getElementById('exp-year').value,
    cvc: document.getElementById('cvc').value,
  };

  const { valid, errors } = validatePayment(values, new Date());

  for (const [key, [controlId, errorId]] of Object.entries(FIELDS)) {
    const control = document.getElementById(controlId);
    const errorEl = document.getElementById(errorId);
    if (errors[key]) {
      errorEl.textContent = errors[key];
      control.setAttribute('aria-invalid', 'true');
    } else {
      errorEl.textContent = '';
      control.removeAttribute('aria-invalid');
    }
  }

  if (valid) {
    status.textContent = 'Payment accepted (demo)';
    status.hidden = false;
  } else {
    status.hidden = true;
    status.textContent = '';
  }
});
