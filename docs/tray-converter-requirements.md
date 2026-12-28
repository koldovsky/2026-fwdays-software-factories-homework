# Keyboard layout converter for Windows · requirements

**Status: draft 1 for owner review.** Items marked **Decide** need the owner's answer before the architect writes the specification. Items marked **Proposed** are defaults the owner may change.

**Written for:** the factory's architect agent, which turns this into a specification with acceptance criteria, and the owner, who reviews that specification.

The conversion rules are the ones in [KBD-01](KBD-01.md). They are copied here because the new project's repository will not contain KBD-01. KBD-01 left global hotkeys, selection replacement and layout changes for later. This project adds them.

## 1. Purpose

A small Windows program that runs in the system tray. When the user presses a hotkey, it converts text typed with the wrong keyboard layout, from English to Russian or back, in whatever window has focus.

Users: the owner's team, on Windows 10 or 11, typing in English and Russian. It is an internal tool.

## 2. Scope

### In version 1

- A tray icon while the program runs, with a right-click menu: Settings and Exit.
- One or more hotkeys that start a conversion. Default: F2.
- Conversion of the last word before the caret, or of all selected text.
- A settings window for the hotkeys.

### Out of scope

- Changing the active Windows keyboard layout.
- Converting automatically while typing.
- Converting text inside this program's own windows.
- Other languages or layouts, spell checking, learning from the user.
- Starting with Windows, an installer, automatic updates, cloud sync.
- Converting in windows that run with higher rights than the program. Windows does not let a normal program send keys to them. This is a known limit, not a defect.

## 3. Platform and stack

- Windows 10 and Windows 11, 64-bit. No administrator rights needed.
- **Proposed:** C# on .NET 10. The tray icon and settings window use Windows Forms.
- **Proposed:** the conversion, the hotkey definitions and the settings file sit in a library that uses no Windows-only API, so its tests run without a desktop. Keyboard input, clipboard and tray code sit in the application project.
- **Proposed:** reuse the KBD-01 C# library for the conversion, as KBD-01 intended for a later desktop app. The owner may choose a rebuild instead (decision 2).

## 4. Conversion rules

### 4.1 What is converted

- **No selection:** the last word before the caret. It is the final run of non-whitespace characters, found by skipping the whitespace between the word and the caret. Only this word changes. Everything before it and all whitespace stay exactly as they are.
- **Selection:** the whole selection. Every mapped character changes, in every word. The punctuation rule in 4.3 applies inside each run of non-whitespace characters.

Example: with `Hello Ghbdtn` before the caret and nothing selected, the result is `Hello Привет`. With the whole text selected, the result is `Руддщ Привет`.

### 4.2 Letters

- An English letter becomes the Russian letter on the same physical key and Shift state of the ЙЦУКЕН layout. A Russian letter becomes the English letter on the same key of the US QWERTY layout. Both directions apply.
- Each character maps on its own, from the original input only. A word may mix scripts, and each character converts independently.
- Characters with no mapping, such as digits, emoji and characters outside both layouts, stay unchanged.
- The full key table comes from the standard Windows US English QWERTY and Russian ЙЦУКЕН layouts. The architect derives it and places it in the specification for the owner to review.

### 4.3 Punctuation with two mappings

For each punctuation mark with two possible mappings, take its source layout from the nearest English or Russian letter in the same run of non-whitespace characters. On a tie, use the letter before it. If that run has no letter, keep the mark unchanged. A symbol with only one mapping, such as `#`, always converts on its own.

The owner does not care how distances count emoji and other characters outside the basic plane. Checks do not judge it.

### 4.4 Public examples

Acceptance checks must pass these examples in both directions. Two conversions need not restore the original input, so check exact expected outputs in each direction.

| Typed under | Intended layout | Input | Expected output |
| --- | --- | --- | --- |
| English | Russian | `ghbdtn` | `привет` |
| English | Russian | `Ghbdtn` | `Привет` |
| English | Russian | `Hello Ghbdtn` | `Hello Привет` |
| Russian | English | `Привет Руддщ` | `Привет Hello` |
| English | Russian | `,fyfy` | `банан` |
| English | Russian | `Ghbdtn/` | `Привет.` |
| English | Russian | `#` | `№` |
| Russian | English | `№` | `#` |
| Russian | English | `Руддщ` | `Hello` |

Boundary examples. JSON strings make whitespace visible. Compare the entire result without trimming it.

| Input | Expected output | What it checks |
| --- | --- | --- |
| `"Ghbdtn\r\nHello Ghbdtn\t\n"` | `"Ghbdtn\r\nHello Привет\t\n"` | Convert only the last word of the entire stream. Preserve both line endings. |
| `"Ghbdtn"` | `"Привет"` | Add no final newline. |
| `"Hello\tGhbdtn/  \r\n"` | `"Hello\tПривет.  \r\n"` | Preserve the prefix, tab, spaces and Windows line ending. |
| `"Ghbdtn мир"` | `"Ghbdtn vbh"` | Convert the Russian word even though the preceding word uses Latin letters. |
| `"Ghbdtn vbh"` | `"Ghbdtn мир"` | Reverse the conversion while preserving the prefix. |
| `"Gривет"` | `"Пhbdtn"` | Swap a Latin G and five Cyrillic letters independently. |
| `"Пhbdtn"` | `"Gривет"` | A second pass restores this mixed-script example. |
| `"Ghbdtn 😊"` | `"Ghbdtn 😊"` | An unmapped final word must never cause a search backwards. |
| `"Gh😊bdtn"` | `"Пр😊ивет"` | Preserve an unmapped character inside the word. |
| `" \t\r\n"` | `" \t\r\n"` | Preserve whitespace-only input. |
| `""` | `""` | Preserve empty input. |

Punctuation examples:

| Input | Expected output | Reason |
| --- | --- | --- |
| `,fyfy` | `банан` | The following `f` selects the English comma key. |
| `Привет.` | `Ghbdtn/` | The preceding `т` selects the Russian period key. |
| `a.ф` | `фюa` | The letters are equally close. Latin `a` selects the English period key. |
| `ф.a` | `a/ф` | The same tie in reverse uses Russian `ф`. |
| `a..ф` | `фю/a` | Each period uses its own nearest letter. |
| `Hello ...` | `Hello ...` | The last word has no letters. Earlier words give no hint. |

**Control defect.** A program that converts the whole line instead of the last word is defective. It turns `Hello Ghbdtn` into `Руддщ Привет` when no selection exists. The checks must reject it for changing the prefix.

## 5. Hotkeys

- **R5.1** A configured hotkey starts one conversion, following section 4.
- **R5.2** The hotkey press does not reach the program that has focus. With F2 as the default, F2 stops renaming files in Explorer while the program runs.
- **R5.3** Holding the key does not repeat the conversion. One press means one conversion, because a second pass can change the text again.
- **R5.4** The conversion waits until the hotkey's modifier keys are released. Otherwise the program's own keystrokes would run with Shift or Ctrl held down.
- **R5.5** If the focused control has no text that can be read or replaced, the hotkey does nothing: no change and no sound.
- **R5.6** Hotkeys do nothing inside this program's own windows.

## 6. Replacing text

- **R6.1** After a conversion, the caret stays at the end of the converted text. A converted selection stays selected. **Proposed.**
- **R6.2** The original text is never lost. The program removes the original only when it has the replacement ready. If it cannot finish, the original text remains.
- **R6.3** If the program uses the clipboard, it puts back the previous clipboard text afterwards. Other clipboard formats may be lost (see decision 1).
- **R6.4** A last word longer than 256 characters stays unchanged. **Proposed.** This limit applies to copy-and-replace in decision 1.

## 7. Tray icon and menu

- **R7.1** The icon appears in the notification area when the program starts and stays there until Exit.
- **R7.2** The icon's tooltip shows the program's name.
- **R7.3** A right click opens a menu with two items: **Settings** and **Exit**. **Proposed:** Settings above Exit, the usual Windows order.
- **R7.4** A left click does nothing. **Proposed.**
- **R7.5** Exit removes the icon, releases the hotkeys and ends the program. No process keeps running.
- **R7.6** Only one copy runs. A second start ends at once without changing anything. **Proposed.**

## 8. Settings window

- **R8.1** Settings opens from the menu. If it is already open, it comes to the front.
- **R8.2** The window lists the current hotkeys. The user can add a hotkey by pressing the key combination, remove one, or reset the list to F2.
- **R8.3** A hotkey is a function key from F1 to F12 on its own, or a key combined with Ctrl or Alt. **Proposed:** refuse these on their own: a letter, digit, space, Enter, Tab, Backspace, Delete or arrow key. Also refuse Shift with a letter or digit, because that types a capital or symbol, and any combination with the Windows key. A Ctrl or Alt combination shows a warning that other programs lose that shortcut while this program runs.
- **R8.4** A duplicate in the list is refused. A combination that Windows refuses to register is refused with a message, and the previous list stays.
- **R8.5** Saving applies the new hotkeys at once, without a restart. Closing without saving changes nothing.
- **R8.6** Settings are stored as a JSON file in the user's application data folder, `%APPDATA%\KeyboardLayoutConverter\settings.json`. **Proposed.** If the file is missing or broken, the program uses F2 and shows a notice in the settings window.
- **R8.7** Version 1 has no other settings.

## 9. Privacy and safety

- **R9.1** The program never writes typed, selected or converted text to disk, to a log or to the network. Its log records only events such as start, exit, a hotkey change and errors, without any text.
- **R9.2** The program makes no network connection.
- **R9.3** The program keeps no record of keys that are not part of a conversion. This holds for copy-and-replace. Keystroke memory would break it (decision 1).
- **R9.4** The program runs as the current user and asks for no extra rights.

## 10. Acceptance

Each rule is judged in one of two ways. "Automatic" means a test the factory runs. "Owner" means the owner checks by hand, and the factory sends that task to human review, as the plan requires.

| ID | Acceptance | Judged by |
| --- | --- | --- |
| A1 | Every example in 4.4 passes in both directions. The whole-line defect fails the prefix check. | Automatic: library tests, any OS |
| A2 | With no selection, in a text box on Windows, the last word before the caret converts and the rest stays unchanged. | Automatic: desktop test with a test window and simulated keys |
| A3 | With a selection, the whole selection converts. Example: `Hello Ghbdtn` becomes `Руддщ Привет`. | Automatic: desktop test |
| A4 | One press converts once. Holding the key converts once. The test window receives no F2. | Automatic: desktop test |
| A5 | A failed replacement leaves the original text in place. | Automatic if the test can force a failure, otherwise owner review |
| A6 | The icon is visible while the program runs. Right click shows Settings and Exit. Exit removes the icon and ends the process. | Automatic for the process end. Owner for the icon and menu |
| A7 | Works in the applications the owner names, such as Notepad, a browser text field and an Office document. | Owner, by hand |
| A8 | Settings: default F2; add and remove; invalid and duplicate keys refused; applied without restart; kept after restart. | Automatic for validation and storage. Owner for the window |
| A9 | No network code. Only the settings file and the log are written, and the log holds no typed text. | Owner review of the code |
| A10 | A second start does nothing. | Automatic |

Desktop tests need an unlocked Windows session. The Linux container of the production factory cannot run A2 to A4, the window part of A8, or A6 for the icon.

## 11. Decisions

### Decision 1 · How the program reads the text

The owner chooses one of three methods.

| Method | How it works | Works in | Consequence |
| --- | --- | --- | --- |
| **A · Copy and replace** (recommended) | Selects backwards from the caret, copies the selection, finds the last word, selects exactly that word and types the converted word over it. Then restores the clipboard text. | Most text boxes and editors. Fails where Shift+Left or Ctrl+C does nothing, such as some terminals and games. | Keeps no record of typing. Uses the clipboard briefly. |
| **B · Keystroke memory** | Remembers the letters typed since the last click or cursor key. The hotkey deletes them with Backspace and types the converted word. | Anywhere typing works. | Records every key typed while the program runs, passwords included. Some antivirus products flag such programs. |
| **C · Reading the text** | Asks the focused text box, through Windows accessibility, for the text before the caret. | Depends on the application. Standard controls and Office are good. Some applications expose little text. | No clipboard and no key record. Coverage varies by application. |

Example: in Notepad, type `Hello Ghbdtn`, then press F2. All three methods give `Hello Привет`. They differ in what they remember while you type, and in which applications they can read.

**Recommendation: A.** It is the only method that keeps no record of typing, and it works in the places the owner needs. The factory tests it in a real text box on Windows. If A fails in an application you use, C can be added later.

### Decision 2 · Where the conversion comes from

- **Reuse (proposed):** the KBD-01 C# library. One converter serves both, and the factory builds the tray, hotkey and settings parts.
- **Rebuild:** the factory writes the conversion again from section 4. That tests more of the factory and gives two independent converters to compare. It costs an extra agent run and may differ from the etalon.

## 12. Known limits to accept

- While the program runs, F2 is taken in every application (R5.2).
- Windows with higher rights than the program cannot be converted (section 2).
- With copy-and-replace, other clipboard formats such as images may be lost (R6.3).
