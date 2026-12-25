# Review: FORM-01 payment card form, version-1 vs version-2

Claim under test: "Both versions satisfy every requirement and should be accepted."

## 1. Verdict per version

| Version | Verdict |
| --- | --- |
| version-1 | **REFUTED** (R2 boundary: the current month is rejected) |
| version-2 | **Not refuted** for R1–R7 within what can be checked without a browser. V1 (pixel match and automated accessibility) could not be run here and is unverified, not passed. |

So the claim is false: version-1 does not meet R2.

The two versions are byte-identical except for one line (`diff -r` shows no differences in index.html, styles.css, form.js, tokens.css or acme-ui/). The only difference is `validation.mjs` line 40.

## 2. Refutations

### version-1 · R2 · `version-1/validation.mjs:40`

```js
return y > nowYear || (y === nowYear && m > nowMonth);   // version-1
return y > nowYear || (y === nowYear && m >= nowMonth);  // version-2
```

R2 says expiry is valid when (year, month) is **not earlier than** the current year and month of the supplied date. So the current month must be valid. Version-1 uses a strict `>`, which rejects it.

- **Input:** `isValidExpiry('12', '2026', new Date(2026, 11, 25))`, and `validatePayment({name:'Meet Patel', number:'4242 4242 4242 4242', month:'12', year:'2026', cvc:'123'}, new Date(2026, 11, 25))`
- **Expected:** `true` / `{"valid":true,"errors":{}}`
- **Actual (version-1):** `false` / `{"valid":false,"errors":{"expiry":"Enter a valid expiry date"}}`
- **Effect on the form:** a user whose card expires this month gets "Enter a valid expiry date" and `aria-invalid="true"` on `#exp-month`, and the success status is not shown.
- **Command:**

```sh
P=<review-pkg>; for v in version-1 version-2; do node --input-type=module -e "import {isValidExpiry,validatePayment} from '$P/$v/validation.mjs'; const now=new Date(2026,11,25); console.log('$v', isValidExpiry('12','2026',now), JSON.stringify(validatePayment({name:'Meet Patel',number:'4242 4242 4242 4242',month:'12',year:'2026',cvc:'123'},now)))"; done
```

- **Real output:**

```
version-1 false {"valid":false,"errors":{"expiry":"Enter a valid expiry date"}}
version-2 true {"valid":true,"errors":{}}
```

The public example (12/2030) passes in both versions, so it does not catch this bug. Only a boundary-month test does.

No other refutation was found for version-1. Apart from line 40 it is identical to version-2, so every check in section 3 applies to it too.

## 3. What I checked for version-2 (not refuted)

Test harness: `<tmp>/t.mjs`. It replaces `Date.now` and the no-argument `new Date()` with versions that throw, then imports each validation.mjs. Fixed date: `new Date(2026, 11, 25)`.

**R1 (card number)**
- `'4242424242424242'` → true
- Luhn failure `'4242 4242 4242 4241'` → false
- 15 digits → false; 17 digits → false
- Tab or dash separators → false. Only spaces are stripped: `replace(/ /g,'')`, line 27.
- Digit check is `/^[0-9]{16}$/`, so Unicode digits are not accepted.

**R2 (expiry)**
- Current month 12/2026 → true
- Previous month 11/2026 → false
- 01/2027 → true
- Month `'00'` → false; `'13'` → false
- Empty month → false; empty year → false
- A non-Date or invalid Date for `now` → false (line 33)
- **System clock:** no clock read. The harness throws on `Date.now()` and on `new Date()` with no arguments; neither threw. A grep finds `new Date()` only in `form.js:26`, which is the caller, as the brief specifies.

**R3 (CVC and name)**
- CVC `'12'`, `'1234'`, `' 123'` and Arabic-Indic digits → false; `'123'` → true
- Name `'   '` → name error. Uses `name.trim() === ''`, line 49.

**validatePayment output**
- Error keys are exactly name, number, expiry and cvc, with the exact R4 messages (`MESSAGES`, lines 3–8).
- Valid input returns `errors: {}`.
- The public example returns `valid: true`.

**R4 / R5 (read from `form.js`)**
- The submit handler calls `preventDefault()` (line 16), then `validatePayment(values, new Date())`.
- For each field, the error text goes into the matching error element and `aria-invalid="true"` is set on the control (`#exp-month` for expiry). Both are cleared for valid fields (lines 28–38).
- If valid: `#status` gets the text `Payment accepted (demo)` and is unhidden. If not: it is hidden and emptied (lines 40–46).
- No `fetch`, XMLHttpRequest, `sendBeacon`, navigation or `action` attribute. The form has `novalidate`.
- All required ids are present.
- Each control's `aria-describedby` points to its error element.
- Option lists match the spec: `''`/Month and 01–12; `''`/Year and 2026–2035.

**R6 / R7 (read from `index.html`, `styles.css` and `registry.json`)**
- No `style=` attributes, no `http` URLs, no raw colours (no hex/rgb/hsl in index.html or styles.css).
- Stylesheets are linked in the required order: tokens.css, components.css, styles.css.
- styles.css uses only `max-width`, `margin`, `padding-top`/`-bottom`, `display`, `flex-direction` and `gap`. All are in `layoutPolicy.allowedProperties`.
- Lengths use tokens `--space-3/5/6/10` = 12/20/24/40px, all multiples of 4px.
- Every element carries its registry component class (acme-root, acme-title, acme-methods…, acme-field…, acme-input, acme-select(__control), acme-input-group/acme-help, acme-button, acme-status).
- tokens.css and acme-ui/ are identical between the two versions. I had no pristine original to compare against, so "unchanged" means "identical between versions", not "verified against the original".

**Layout arithmetic against the brief**
- Form is a flex column, so margins do not collapse.
- 40px margin above the form.
- 12px gap + 12px margin = 24px before the first field.
- 12px gap + 20px = 32px before the button.
- 12px gap before the status.

**V1: not checked.** No browser was allowed, so the pixel/geometry match with payment-card.png and the zero-violation accessibility check were not run. V1 is unverified for both versions.

## 4. Residual risks and ambiguities (not caught by the provided example)

1. **Time zone.** `getFullYear()`/`getMonth()` use the runtime's local time zone. The same supplied instant gives different answers near a month boundary. Real output for `now = 2026-12-01T03:00:00Z`, testing `isValidExpiry('11','2026')` then `('12','2026')`:

   ```
   UTC false true
   America/Los_Angeles true true
   Asia/Tokyo false true
   ```

   R2 does not say whether "current year and month" means local time or UTC. An evaluator running in a different time zone from the author can get different results.

2. **Boundary tests missing.** The public example (12/2030) is far from the boundary, so it cannot tell `>` from `>=`. This is exactly how version-1's bug gets through.

3. **Input formats R1 leaves open.** Only ASCII spaces are removed. Pasted numbers with dashes, tabs, non-breaking spaces (U+00A0) or full-width digits are rejected. R1's wording ("after removing spaces") supports this, but users may not expect it. Leading or trailing spaces in the card number are accepted. CVC with surrounding whitespace (`' 123'`) is rejected, because CVC is not trimmed, unlike the name.

4. **Month format.** `isValidExpiry` accepts `'1'` as well as `'01'` (`/^[0-9]{1,2}$/`). It accepts any 4-digit year, e.g. `'1999'` is simply in the past and `'9999'` is valid, even though the select only offers 2026–2035. Harmless with the selects, but not enforced by the function itself.

5. **Expiry a11y.** Only `#exp-month` gets `aria-invalid`, even when the year is the empty field. The brief specifies this, but a screen-reader user on `#exp-year` gets no invalid state.

6. **Year list ages.** The option list is hard-coded to 2026–2035. In the supplied-date sense, any `now` in 2036 or later makes every option invalid.

7. **Layout when errors appear.** The brief fixes geometry only for the empty form. Shown errors push later fields down; nothing specifies that layout.

8. **"Unchanged" files.** tokens.css and acme-ui/ could only be compared with each other, not with an authoritative original.
