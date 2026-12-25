# FORM-01 · Payment card form — assembly brief (Acme UI 1.0.0)

Approved design: `design-inputs/payment-card.png` (328×620 CSS px, 1x, white page). Assemble exactly this screen from the components in `acme-ui/registry.json`. You write `index.html`, `styles.css` (layout only), `form.js` (behaviour) and `validation.mjs` (pure validation). Do not edit `tokens.css`, `acme-ui/`, `fonts/` or `design-inputs/`.

## Composition, top to bottom

| Element (id) | Acme UI component | Content |
| --- | --- | --- |
| `body` | Root | — |
| `#title` | Title (`h1`) | "Credit Card Details" |
| `#payment-methods` | MethodPicker; its chips container has id `payment-chips` | label "Payment" / "Method" on two lines, 4 chips |
| Name field | Field + Input `#name` | label "Name on card", placeholder "Meet Patel", `autocomplete="cc-name"` |
| Card number field | Field + Input `#card-number` | label "Card number", placeholder "0000 0000 0000 0000", `inputmode="numeric"`, `autocomplete="cc-number"` |
| Expiry field | Field + `acme-field__row` with two Select: `#exp-month`, `#exp-year` | label "Card expiration" (`for="exp-month"`), year select `aria-label="Year"`, one error `#expiry-error` for both |
| Security code field | Field + InputWithIcon, Input `#cvc` | label "Card Security Code", placeholder "Code", `inputmode="numeric"`, `autocomplete="cc-csc"` |
| `#submit` | Button | "Continue" |
| `#status` | Status | hidden until success |

Errors: `#name-error`, `#card-number-error`, `#expiry-error`, `#cvc-error` use the Field error element; each control references its error with `aria-describedby`. Wrap everything after the title in `<form id="payment-form" novalidate>`.

## Layout you own (styles.css), measured from the design

- Content column: 280px wide, centred (x = 24 in the 328px viewport), 24px from the top.
- Title: 24px line → 40px gap → MethodPicker at y 88 (64px high) → 24px gap → first field.
- Fields repeat every 88px: label (20px) + 8px + control (48px) + 12px gap. Controls start at y 204, 292, 380, 468.
- 32px between the last field's control (ends at y 516) and the button (y 548).
- Beware collapsing vertical margins: two adjacent margins of 12px and 20px give 20px, not 32px. Prefer flex/gap or a single margin.
- Status (when shown): 12px below the button.

## Behaviour (form.js)

- On submit: prevent the native submit, call `validatePayment(values, new Date())`, then for every invalid field put the message into its error element and set `aria-invalid="true"` on the control (`#exp-month` for expiry); clear both for valid fields.
- All valid: no errors, `#status` visible with "Payment accepted (demo)". Otherwise `#status` hidden and empty.
- Nothing is sent anywhere; no navigation.

Messages: "Enter the name on the card", "Enter a valid card number", "Enter a valid expiry date", "Enter a 3-digit code".
