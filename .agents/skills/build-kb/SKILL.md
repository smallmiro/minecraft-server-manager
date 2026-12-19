---
name: build-kb
description: Rebuild the detailed Minecraft Server Manager LLM knowledge base from source after a major release. Use for deep source analysis of docs/documentforllmagent.md.
---

# Build the detailed LLM knowledge base

Read the [knowledge base specification](../../../.claude/skills/build-kb/references/kb-spec.md) before analyzing the sources. Take the version from `platform/services/cli/package.json` and compare the existing knowledge base to the source. Collect the specified analysis and fill the gaps in `docs/documentforllmagent.md` in English. If delegation is requested, run the independent analysis tasks with available agents and combine their evidence. The main session can analyze each area directly.

From the repository root, run `bash .claude/skills/build-kb/scripts/verify-kb.sh`. Verify the version, section and line counts, examples, and coverage before reporting completion.
