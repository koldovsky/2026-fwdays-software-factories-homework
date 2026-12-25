import { validatePayment } from './validation.mjs';

const form = document.getElementById('payment-form');
const status = document.getElementById('status');

const FIELDS = {
  name: { input: 'name', error: 'name-error' },
  number: { input: 'card-number', error: 'card-number-error' },
  expiry: { input: 'exp-month', error: 'expiry-error' },
  cvc: { input: 'cvc', error: 'cvc-error' },
};

function readValues() {
  return {
    name: form.elements.name.value,
    number: form.elements['card-number'].value,
    month: form.elements['exp-month'].value,
    year: form.elements['exp-year'].value,
    cvc: form.elements.cvc.value,
  };
}

function render(errors) {
  for (const [key, { input, error }] of Object.entries(FIELDS)) {
    const control = document.getElementById(input);
    const message = document.getElementById(error);
    if (errors[key]) {
      message.textContent = errors[key];
      control.setAttribute('aria-invalid', 'true');
    } else {
      message.textContent = '';
      control.removeAttribute('aria-invalid');
    }
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const { valid, errors } = validatePayment(readValues(), new Date());
  render(errors);
  status.hidden = !valid;
  status.textContent = valid ? 'Payment accepted (demo)' : '';
});
