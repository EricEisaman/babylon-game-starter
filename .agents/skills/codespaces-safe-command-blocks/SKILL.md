---
name: codespaces-safe-command-blocks
description: Safe paste-ready Codespaces terminal blocks. Use when composing or guiding command, file-edit, commit, push, or crash-recovery steps.
---

# Codespaces Safe Command Blocks

Guide one specific action at a time. Wait for output before advancing.

Crash cause stays unverified unless output proves it.

## Block shape

- One mutation per block. Append, cleanup, commit, push stay separate.
- Target 25 lines or fewer. Split larger writes into chunks.
- Keep lines short. Prefer plain ASCII in pasted literals.
- No heredocs for file creation or editing.

## Composition check

- Exactly one fenced block carries the action.
- Count backtick runs in the payload before sending.
- The outer fence is longer than the longest inner run.
- Triple-backtick payload requires a four-backtick wrapper.
- Verify quotes, brackets, braces, and fences close once.
- If it renders as fragments, stop, recompose, and chunk the write.

## Paste hazards

- Avoid unicode regex in pasted cleanup commands.
- Avoid entity-trigger proper names inside code literals.
- Use abbreviations in literals when markup injection is a risk.
- Never combine append, cleanup, and multi-grep verification.
- Long single lines count as risk even when line count stays low.

## File writes

- Append with printf chunks. Checkpoint line count and tail.
- Confirm landed state before the next chunk.
- Edit, verify, commit, and push in separate blocks.
- Preserve full files. No truncation to make a block fit.

## Crash recovery

- Never rerun a crashed block blindly.
- Diagnose landed state: line count, tail, status.
- Resume from what landed, not from the intended block.
- Shrink the next block. Separate mutation from verification.

## Done check

- Output proves the mutation landed.
- Status shows only intended paths.
- Next step waits for user output.
