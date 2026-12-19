---
name: write-docs
description: Write, translate, review, or sync English and Korean MkDocs pages for Minecraft Server Manager, or prepare an explicitly requested GitHub Wiki sync.
---

# Write bilingual project documentation

Accept `create`, `translate`, `review`, `sync`, or `wiki-sync` with the requested path and options. Use the [documentation procedure](../../../.claude/skills/write-docs/SKILL.md#workflow) and [page templates](../../../.claude/skills/write-docs/references/templates.md) for repository conventions.

Keep the English `.md` page and Korean `.ko.md` page aligned. Verify commands against the implementation and check links, heading anchors, and MkDocs navigation. For `wiki-sync --dry-run`, report the page mapping and proposed changes. If the user authorizes publishing to the Wiki, follow the [Wiki mapping](../../../.claude/skills/write-docs/SKILL.md#sync-to-github-wiki) and verify the published changes.
