# AGENTS.md

## 1. Encoding Safety (Vietnamese UTF-8 Guard)
For any task that reads, writes, edits, generates, refactors, reviews, migrates, or converts text files, always follow the `vietnamese-utf8-guard` skill.
- Always read and write text files as UTF-8.
- Preserve Vietnamese text exactly; never introduce mojibake.
- Validate every modified text file as UTF-8 before finishing.

## 2. Operating Procedure
For any non-trivial task (complex features, refactoring, or architectural changes), always refer to and follow the principles in:
- [.agents/AGENT_FLOW.md](file:///.agents/AGENT_FLOW.md)
- [.agents/ARCHITECTURE.md](file:///.agents/ARCHITECTURE.md)

## 3. Coding & Design Standards
Always follow these specialized skills for their respective domains:
- **Programming (General)**: Follow `clean-code` patterns.
- **Node.js**: Follow `nodejs-best-practices` for structure, error handling, and performance.
- **UI/UX**: Follow `web-design-guidelines` for typography, spacing, and aesthetics.
- **Debugging**: Follow `systematic-debugging` methodology for root cause analysis.

## 4. Priority
1. Encoding safety and Vietnamese text integrity.
2. System stability and architectural adherence.
3. Clean, maintainable, and pragmatic code.