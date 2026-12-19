---
name: deploy-website
description: Test, publish, and verify the Minecraft Server Manager landing page through the two existing GitHub Pages publishers when deployment is authorized.
---

# Deploy the landing page

Follow the [landing page runbook](../../../.claude/skills/deploy-website/SKILL.md#deploy-the-landing-page). Run the website build and tests. The deployment steps require authorization to merge the website PR, promote its revision to `main`, and run GitHub Actions in the publishing repositories. Use the Git and `gh` commands in the runbook against those repositories.

Verify both Pages runs and compare each published `source.json` website tree with the intended Git tree. Check the locales, canonical URLs, and redirect Worker when in scope. Report the verified revision and URLs.
