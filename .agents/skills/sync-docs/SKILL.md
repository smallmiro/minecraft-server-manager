---
name: sync-docs
description: Reconcile Minecraft Server Manager's project guides, README, optional PRD, and lightweight LLM knowledge base with the current codebase.
---

# Sync project documentation

Use the [sync procedure](../../../.claude/skills/sync-docs/SKILL.md#procedure) as the reference for the files, evidence, and review checklist. Read the [knowledge base generation guide](../../../.claude/skills/sync-docs/references/kb-generation.md) for the lightweight document. If the current knowledge base is a detailed source-based edition, preserve that depth and use [build-kb](../build-kb/SKILL.md) for a full rebuild.

Keep shared project rules and client-specific entry points in `AGENTS.md`. Keep detailed workflow procedures in the client skills and development guides. Verify the documented commands and links. Refresh the pinned upstream reference through [update-docs](../update-docs/SKILL.md) when that is part of the request.
