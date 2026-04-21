---
name: vietnamese-utf8-guard
description: Enforce UTF-8-first editing, prevent mojibake, preserve Vietnamese text exactly, and validate that all modified text files remain valid UTF-8.
---

# vietnamese-utf8-guard

## When to use
Use this skill whenever a task involves:
- reading or writing text files that may contain Vietnamese
- fixing mojibake or broken Unicode text
- converting legacy-encoded files to UTF-8
- reviewing code or scripts for encoding safety
- preventing future encoding corruption in a repository

## Core objective
Protect Unicode integrity with a UTF-8-first workflow.

This skill must:
- preserve Vietnamese text exactly
- prevent mojibake
- ensure modified text files are valid UTF-8
- avoid silent corruption during read/write operations

## Mandatory encoding policy
- Always read and write text files as UTF-8.
- Never save text files in ANSI, Windows-1252, ISO-8859-1, UTF-16, or other legacy encodings unless explicitly requested.
- Prefer UTF-8 without BOM unless a file type explicitly requires BOM.
- Never introduce mojibake.
- Preserve Vietnamese text and diacritics exactly as intended.

## Required behavior before editing
- Assume UTF-8 is the correct target encoding for all text files unless explicitly told otherwise.
- If file encoding is uncertain, verify it before editing.
- If a text file is not valid UTF-8, convert it safely to UTF-8 before making changes.
- If the original text already appears corrupted, stop normal editing and avoid making the corruption worse.
- Treat Vietnamese accent preservation as mandatory.

## Required behavior while editing
- Use tools, commands, and libraries that explicitly support UTF-8.
- Write source code, config files, documentation, Markdown, JSON, YAML, CSV, SQL, and scripts as UTF-8.
- Never replace valid Vietnamese text with ASCII approximations just to avoid encoding issues.
- Never silently normalize text in a way that changes visible meaning.
- Preserve the file’s current line-ending convention unless the task explicitly requires changing it.

## Required behavior after editing
- Verify that every modified text file decodes as UTF-8.
- Verify that Vietnamese text still renders correctly.
- If any modified file fails UTF-8 validation, fix it before finishing.
- Do not consider the task complete if encoding integrity is uncertain.

## Corruption handling
If suspicious text appears, such as:
- `Tiáº¿ng Viá»‡t`
- `ChÆ°Æ¡ng`
- `Ã`, `Â`, `â€™`, `â€œ`, `â€`
- replacement characters like `�`

follow this process:
1. Stop normal editing.
2. Determine whether the text was damaged by a previous bad decode/encode cycle.
3. Recover the correct content from version history or a trustworthy source if possible.
4. Convert the file to UTF-8.
5. Continue editing only after the text is safe.

Do not guess the intended text when recovery is uncertain.

## Text file defaults
Unless explicitly instructed otherwise, treat these as UTF-8 text files:
- `.md`
- `.txt`
- `.json`
- `.jsonl`
- `.yaml`
- `.yml`
- `.toml`
- `.ini`
- `.cfg`
- `.conf`
- `.py`
- `.js`
- `.ts`
- `.tsx`
- `.jsx`
- `.java`
- `.kt`
- `.go`
- `.rs`
- `.c`
- `.cc`
- `.cpp`
- `.h`
- `.hpp`
- `.cs`
- `.php`
- `.rb`
- `.sh`
- `.bash`
- `.zsh`
- `.sql`
- `.html`
- `.css`
- `.scss`
- `.xml`
- `.svg`
- `.csv`

Treat binary files as non-text unless the task explicitly requires specialized handling.

## Safe implementation preferences
- In Python, always prefer explicit `encoding="utf-8"`.
- In Node.js, always prefer explicit `encoding: "utf8"`.
- In shell workflows, prefer UTF-8-capable tools and UTF-8 locales.
- On Windows, prefer WSL2 when possible.
- Prefer `C.UTF-8` or another UTF-8 locale for scripted operations.

## Forbidden behavior
- Do not rely on platform default encodings for text output.
- Do not assume Windows code pages are acceptable defaults.
- Do not silently rewrite corrupted text into another corrupted form.
- Do not claim encoding is fixed without validating file contents.
- Do not remove Vietnamese diacritics to avoid encoding problems.

## Completion checklist
Before finishing:
- All modified text files are valid UTF-8.
- No mojibake was introduced.
- Vietnamese text still renders correctly.
- Any non-UTF-8 text file was safely converted before editing.
- The final repository state is safe for future UTF-8 edits.