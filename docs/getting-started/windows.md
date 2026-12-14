# Windows 11 installation

Run mcctl in WSL 2 and manage the servers from your Windows browser. The installer sets up Docker Engine inside Linux. You can keep using Docker Desktop for other distributions.

## Start the setup wizard with one command

Use a normal, non-elevated Windows session. Review the [installation requirements](#before-installation) and back up your worlds first. These commands execute a downloaded script. Use them only if you trust this repository and the release. For a manual check, [download and verify the installer](#download-and-verify) instead.

Choose **one** command. The latest release must include the launcher you choose, the Windows executable and `SHA256SUMS`. Older releases without launchers return HTTP 404.

**Windows PowerShell or PowerShell 7**

```powershell
curl.exe -fsSL https://github.com/smallmiro/minecraft-server-manager/releases/latest/download/install.ps1 | powershell.exe -NoProfile -NonInteractive -STA -Command -
```

**Git Bash on Windows**

```bash
curl -fsSL https://github.com/smallmiro/minecraft-server-manager/releases/latest/download/install.sh | sh
```

For a specific release, replace `/releases/latest/download/` with `/releases/download/vX.Y.Z/`, using the exact tag from [GitHub Releases](https://github.com/smallmiro/minecraft-server-manager/releases). Run the command on the Windows host. The Git Bash launcher does not install mcctl in a Linux shell or WSL.

The launcher downloads the executable and checksum from the same tag, checks SHA-256 against the value built into the launcher, and checks the Windows product and file versions. This detects mismatched files. A checksum alone cannot identify the publisher. An unsigned preview asks for confirmation with **No** selected. Only choose **Yes** if you intend to test that build. The wizard still asks before making system changes. If a download or verification fails, stop and check the release assets.

## Download and verify

[Check GitHub Releases for the Windows installer](https://github.com/smallmiro/minecraft-server-manager/releases)

Look for **mcctl-setup-&lt;version&gt;.exe** and **SHA256SUMS** on the same release. If either file is missing, that release has no verified installer download. The wizard and Windows integration are in preview. A release labeled **unsigned preview** can trigger a SmartScreen warning. The project plans to sign through the SignPath Foundation after approval. Treat a file as unsigned until the release states otherwise and Windows verifies its signature.

[Code signing policy](https://github.com/smallmiro/minecraft-server-manager/blob/main/CODE_SIGNING_POLICY.md) · [Privacy policy](https://mcctl.mirolab.dev/privacy.html)

In PowerShell, from the folder containing the two downloads, replace the version with the one on the release. Compare the complete hash for that filename. Stop if it differs.

```powershell
$file = '.\mcctl-setup-<version>.exe'
Get-FileHash -Algorithm SHA256 -LiteralPath $file
Get-Content .\SHA256SUMS
Get-AuthenticodeSignature -FilePath $file
```

## Before installation

- Use Windows 11 22H2 (build 22621) or later. Sign in as a member of the local Administrators group. Start setup normally and approve the UAC prompt after reviewing the changes.
- Enable hardware virtualization in the firmware. Leave at least 2 GiB of RAM and 8 GiB of disk space free for setup. Running servers need more space and memory.
- Use WSL 2 NAT networking. Reserve TCP 5000 and 25565 and identify the Windows LAN IPv4 address with `ipconfig`.
- Back up worlds and save your work. Checking a registered distribution can start it. Provisioning can restart it and close its shells.

If you reuse a distribution, setup keeps its enabled PM2 startup unit. If setup reports a disabled unit, inspect it in that distribution with `systemctl cat "pm2-$(id -un)"` as the default Linux user. Enable it only if you want those services to start at boot, then retry. Choose a dedicated distribution to leave the unit disabled.

## Use the wizard

1. Open the verified installer. Resolve each failed check and select **Recheck**.
2. Choose **New distribution** for an isolated Ubuntu environment called `minecraft-os`. To reuse a WSL 2 distribution, choose an eligible Ubuntu 22.04, 24.04, 26.04, or Debian 12 installation with a non-root default user. Disable Docker Desktop integration for that distribution. Review the changes and confirm. Setup can replace conflicting Docker packages. It keeps detected mcctl data and skips both initialization commands.
3. For a new platform, enter the console administrator email, name and password. Use at least eight characters with an uppercase letter, a lowercase letter and a digit. Check the LAN IPv4 address. Leave the WSL memory cap blank to keep the current setting. Choose sign-in startup and AC sleep behavior. Clear the analytics checkbox to opt out. Existing installations retain their settings.
4. Select **Install**. If a restart is requested, save your work and sign back in with the same Windows account. Select **Open console** to reach [localhost:5000](http://localhost:5000). Sign in with the administrator account you created.

## Run from PowerShell

From the matching source release, open an ordinary Windows PowerShell 5.1 session in the repository root. The wizard features require a release containing the Windows integration scripts and matching CLI. Keep the files in place through any reboot.

```powershell
Set-Location .\platform\installers\windows
.\install.ps1 -AdminEmail admin@example.com -AdminName Admin -NoTelemetry
$LASTEXITCODE
```

Enter a unique password at the masked prompt. Automation can send one UTF-8 line on stdin. Exit 3010 means a restart is needed. The same account resumes via RunOnce. For an existing distribution, use `-UseExistingDistro Ubuntu-24.04` and review the plan before repeating with `-Yes`. Other options include `-HostIp`, `-MemoryGB`, `-NoAutoStart` and `-KeepAwake`.

## Connect and update

Create a server in the console after reviewing the [Minecraft EULA](https://www.minecraft.net/eula). Use a trusted Private LAN. For a server named `survival` and Windows address `192.168.1.42`, another device opens `http://192.168.1.42:5000`. In Minecraft Java Edition use **Multiplayer → Direct Connection** and enter **`survival.192.168.1.42.nip.io:25565`**. Match the server version and use your Minecraft account. The router needs the server name. Joining a sleeping server can take a minute.

For a reused platform, verify the existing `HOST_IP` or `HOST_IPS`, router hostnames and API bind address. Setup skips initialization and retains the previous settings. Reserve the Windows LAN address on your router if possible. Repair can refresh the WSL destination when it changes. It cannot replace the configured Windows LAN address.

For internet play you can enter an optional playit.gg key during new setup. Follow the [external access guide](../advanced/external-access.md) to configure the agent, tunnel and domain. Share only the assigned game address. Keep the HTTP console on your trusted network and the API on loopback.

Back up the worlds before updating. The installer manages the global CLI under `/usr/local` as root. Run **Repair** from the latest matching Windows setup first. Then run the service update as the usual Linux user. If it offers another global CLI update, cancel and check the installer version. Use your registered distribution name after `-d` for existing installations.

```powershell
wsl -d minecraft-os -- mcctl update
wsl -d minecraft-os -- mcctl status
```

## Changes and removal

Run setup again for **Repair** or **Uninstall**. For a packaged installation, use **Settings → Apps → Installed apps → mcctl → Uninstall**. From a source checkout run `.\uninstall.ps1 -KeepDistro` in the installer directory to keep the dedicated distribution.

| Component | Setup | Removal |
| --- | --- | --- |
| WSL and dedicated distro | Enables or updates WSL 2 and imports a verified Ubuntu image. | WSL remains enabled. Press Enter to keep the distro and worlds. Deletion requires its exact name and a new export path or explicit `SKIP`. Deleting it destroys every file inside. |
| Reused distro | Can enable systemd and install Docker Engine, Compose, Node.js 22, mcctl, PM2 and a PM2 boot service. | Keeps the distro, worlds, Docker, Node.js and systemd settings. Removes only identified installer-owned CLI, PM2 apps and startup unit when ownership checks pass. |
| `%USERPROFILE%\.wslconfig` | Sets `[general] instanceIdleTimeout=-1` and optional `[wsl2] memory` for all distros. Applies on the next WSL VM start. | Restores previous values or removes entries added by setup when they still match. Keeps unrelated edits. |
| Firewall | Adds `mcctl-console` and `mcctl-router` for TCP 5000 and 25565 on the selected address. Private by default. Headless `-PublicNetwork` also allows Public. | Removes recorded rules. |
| Port forwarding | Forwards the two LAN ports to WSL via IPv4 portproxy. Windows does not forward API 5001. New installations bind it to loopback. | Removes matching installer mappings. |
| Sign-in | Optional `mcctl-boot` starts WSL after user sign-in. Elevated `mcctl-forward` refreshes forwarding. Boot scripts live under Program Files. | Removes owned tasks and boot scripts. No automatic Windows sign-in. |
| AC power | Optionally disables AC sleep and hibernation timeouts on the active plan. Battery settings stay unchanged. | Restores recorded AC timeouts if still set to zero. |
| Setup files | Saves scripts in `%LOCALAPPDATA%\Programs\mcctl` and checkpoints in `%LOCALAPPDATA%\mcctl\installer`. Restart recovery uses a temporary Windows user-protected file. | Clears installer state and pending resume. Packaged removal clears installed scripts and the app entry. Diagnostic logs can remain. |

See [Windows troubleshooting](../troubleshooting/index.md#windows) for connection, startup and log checks.
