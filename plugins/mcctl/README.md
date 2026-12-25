# mcctl plugin for Claude Code

Connects Claude Code to mcctl-api and teaches it how to operate Minecraft servers safely.

Requires the `mcctl` CLI on `PATH`, newer than v3.6.2 (`mcctl --help` lists `mcp`).

```text
/plugin marketplace add smallmiro/minecraft-server-manager
/plugin install mcctl@mcctl
```

Claude Code asks for the address and the API key of mcctl-api. Host setup, connection and security: [AI Remote Management](https://minecraft-server-manager.readthedocs.io/en/latest/advanced/ai-remote-management/).

Tools that delete, reset or restore are not included. The guide explains how to add them.
