# Windows 11 terminal setup

The mcctl Windows terminal preview runs Minecraft servers in WSL 2 and opens the dashboard in your Windows browser.

!!! note "Preview availability"
    Use a numbered release that explicitly announces the **Windows terminal preview**. Use the npm version and ZIP listed for that release. Check the release notes for availability and signing status. The preview PowerShell scripts are unsigned. `SHA256SUMS` lets you check the ZIP against the release, and publisher trust still depends on where you downloaded it. [GitHub Releases](https://github.com/smallmiro/minecraft-server-manager/releases)

## Before installation

- The installer selects a pinned Ubuntu WSL image for x64 (AMD64) or Arm64 Windows. CI checks both hashes against Canonical's signed checksums and runs the provisioning tests on Linux. The preview's hands-on Windows 11 checks cover x64.
- Use Windows 11 22H2 (build 22621) or later, with hardware virtualization enabled. Sign in with a member of the local Administrators group and open **Windows PowerShell 5.1** normally. Review the proposed system changes and approve UAC when Windows asks.
- Free at least 2 GiB of RAM and 8 GiB of disk space for setup. Plan additional resources for your Minecraft worlds and players.
- Use WSL 2 in NAT mode and back up existing worlds. Checking a registered distro can start it. Provisioning can restart it and close its Linux shells. [Microsoft WSL networking](https://learn.microsoft.com/en-us/windows/wsl/networking)

## Choose an installation channel

The two channels use the same PowerShell installer. The interface uses the Windows display language when it supports it (`en`, `ko`, `ja`) and falls back to English. Use the optional override shown below to choose another language. The installer remembers the selection through reboot.

### npm with Windows Node.js

With Node.js 18 or later and npm installed **on Windows**, run the version published in the terminal preview release notes. For example, enter the npm version without the release tag's leading `v` when prompted. In Clack, choose the WSL distro, select dashboard and Minecraft LAN access separately, and decide whether to start mcctl at Windows sign-in.

```powershell
$Version = Read-Host 'Published Windows npm package version'
if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') { throw 'Enter the published version as X.Y.Z.' }
npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" install
```

To override the display language, add `--locale en`, `--locale ko` or `--locale ja` to the command. Keep the version to use in a new PowerShell session.

### PowerShell ZIP without Windows Node.js

From the same numbered terminal preview release, download the versioned PowerShell ZIP and `SHA256SUMS` into one folder. Do this only when the release includes both assets. In Windows PowerShell, open the download folder and enter the ZIP's exact filename when prompted.

```powershell
$Zip = Read-Host 'Downloaded ZIP filename'
Get-FileHash -Algorithm SHA256 -LiteralPath $Zip
Get-Content -LiteralPath .\SHA256SUMS
```

Compare all 64 hexadecimal characters against the line for that exact ZIP. Stop if the line is missing or the hash differs. After verification, extract the ZIP to a new folder and run the packaged installer. This example uses the dedicated `minecraft-os` distro for a fresh install, keeps access local and leaves startup manual. The ZIP supplies the matching guest mcctl version.

```powershell
$Destination = [System.IO.Path]::GetFileNameWithoutExtension($Zip)
Expand-Archive -LiteralPath $Zip -DestinationPath $Destination
Set-Location -LiteralPath $Destination
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

Change either LAN flag to `Enabled` to allow that service during setup. Omit `-NoAutoStart` if you want the Windows sign-in task. The installer selects an active Windows LAN IPv4 address. To specify another local address during ZIP setup, append `-HostIp` followed by that address.

To reuse a compatible WSL 2 distro with the ZIP, first run this command with its registered name and read the proposed changes. Repeat the command with `-Yes` only after approving the plan.

```powershell
$ExistingDistro = Read-Host 'Existing WSL distribution name'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -UseExistingDistro $ExistingDistro -LanConsole Disabled -LanMinecraft Disabled -NoAutoStart
```

If the distro needs a new dashboard administrator, include `-AdminName` and `-AdminEmail` with your values when approving the plan. Enter the password when the installer prompts you.

Append `-Locale en`, `-Locale ko` or `-Locale ja` after the script path to override the display language. Keep the verified files available through setup and use them again for maintenance. `-ExecutionPolicy Bypass` applies only to the PowerShell process started for the verified script. If Group Policy or application control blocks the unsigned scripts, check `Get-ExecutionPolicy -List` and follow your administrator's policy. [PowerShell execution policies](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies?view=powershell-5.1)

## Complete setup and sign in

1. For a fresh installation with the dedicated distro, the installer enables or updates WSL 2 as needed and verifies the official Ubuntu **26.04.1 LTS** image against the pinned SHA-256 for your architecture before importing it as `minecraft-os`. A previous mcctl installation uses its saved distro name. To reuse an existing distro, choose an eligible WSL 2 installation of Ubuntu 22.04, 24.04, 26.04 or Debian 12 with a non-root default user. Review the read-only checks and proposed changes before approving them. Disable Docker Desktop integration for that distro if enabled.
2. For a fresh distro, choose an Ubuntu user and enter and confirm its password at the masked prompts. This is the default non-root Linux login. If prompted to initialize the web console, create a separate dashboard administrator with its own name, email and password. Use a different password from the Linux account, with at least eight characters including an uppercase letter, a lowercase letter and a digit. Existing accounts, settings and worlds are reused on repair.
3. Setup checks systemd and installs or reuses Docker Engine, Docker CLI, containerd, Buildx, Docker Compose plugin, Node.js 22 with npm, PM2, CA certificates, download tools, `build-essential`, Python 3 and the matching mcctl CLI **inside WSL**. Each component shows whether it is in progress, waiting, reused, verified or failed. Setup verifies the Docker daemon, Compose and mcctl's native SQLite dependency. The installer adds the selected Linux user to the `docker` group if needed and verifies Docker access as that user. The group gives its members root-equivalent access inside the distro. [Docker group permissions](https://docs.docker.com/engine/install/linux-postinstall/#manage-docker-as-a-non-root-user)
4. If Windows needs to restart to enable WSL, save your work and sign back in with the **same Windows account**. Setup resumes with the same pinned installer and saved choices. When the dashboard is ready, setup opens [http://localhost:5000](http://localhost:5000). Sign in with the dashboard administrator account. To follow along with the server setup below, create a server after reviewing the [Minecraft EULA](https://www.minecraft.net/eula).

For a release that offers automatic restart, confirm the prompt to start a 30-second countdown. Press Ctrl+C to cancel and restart manually later. To request the same behavior from automation, add `--restart` to the npm `install` or `repair` command, or pass `-RestartWhenReady` to `install.ps1`. Without the flag, non-interactive setup still returns `3010` when Windows requires a restart.

Setup stores non-secret choices and progress in `%LOCALAPPDATA%\mcctl\installer\state.json`. It saves the new Linux password separately in `credentials.clixml`, protected by Windows DPAPI for the installing Windows user. Temporary dashboard credentials are protected during reboot resume and cleared after dashboard initialization. Uninstall removes the saved installer credentials.

## Create and connect to your first server

Open the dashboard and choose **Servers** to create a Minecraft Java server, or run the commands below from Windows PowerShell. If you reused another WSL distribution, substitute its name for `minecraft-os`.

```powershell
wsl.exe --distribution minecraft-os --exec mcctl create
wsl.exe --distribution minecraft-os --exec mcctl status
```

Enter a name such as `survival` and choose the server type and Minecraft version in the setup prompts. Start the server from the dashboard if it was created without starting. Use the same Minecraft Java version on your client, then follow the LAN connection steps below to join the world.

## Start after a restart

The optional Windows sign-in task starts services in the background when the installing Windows user signs in. Startup checks WSL, Docker, the Minecraft router and the dashboard, and refreshes enabled LAN forwarding if WSL's address changed. To start manually and open the dashboard when it is ready, run the command below from the same Windows account. Keep the Windows host awake while people need access.

For npm, re-enter the same `$Version` in a fresh session. For the ZIP, open the verified script folder.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" start --open
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start.ps1 -Open
    ```

### Start before Windows sign-in

On a dedicated host, enable startup before sign-in after setup is complete. Run the command from the Windows account that installed mcctl. Approve the administrator prompt and enter the Windows account password in the masked prompt. Task Scheduler stores the credential. Use the account password instead of a Windows Hello PIN.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup enable
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup status
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" startup disable
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action enable
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action status
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\startup.ps1 -Action disable
    ```

Run the enable command again after changing the Windows account password. Use `status` to check the configuration, then reboot and verify the LAN dashboard and Minecraft connection from another device before signing in to Windows. Startup runs while the host is awake and uses the existing LAN settings.

Run `startup status` (npm) or `startup.ps1 -Action status` (ZIP) to see whether the most recent scheduled run failed or still needs verification.

If either service is unavailable after reboot, check **Last Run Result** for `mcctl-boot-at-startup` and `mcctl-forward-at-startup` in Task Scheduler. A result of `0x0` means the task completed successfully. Check that **Last Run Time** falls between the reboot and sign-in. After signing in, look for a `Console ready` entry from that same interval in `%LOCALAPPDATA%\mcctl\installer\boot.log`. Use the manual start commands above to restore access while you investigate the scheduled tasks.

## Connect from another PC on your LAN

Manage dashboard TCP **5000** and Minecraft Java TCP **25565** separately from Windows. Use a trusted **Private** network profile. Public access is an explicit installer option. The installer creates Windows forwarding only for enabled LAN services. Keep the internal API on TCP **5001** bound to loopback. For a reused distro, verify the API bind address and any existing Windows forwarding rules for that port.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" network --lan-console on --lan-minecraft on
    ```

    The first command shows status and offers to update it interactively. For enabled, working services it displays addresses that include the selected Windows LAN IP. The second enables both services. Omit either flag to leave that service's setting as it is or use `off` to disable it.

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\network.ps1 -LanConsole Enabled -LanMinecraft Enabled
    ```

    The first command shows status and the selected Windows LAN IPv4 address. The second enables both services. Specify one switch to change that service independently, or use `Disabled` to turn it off.

For a Windows LAN address of `192.168.1.42` and a server named `survival`, check both connections from another PC on the same network.

1. Open `http://192.168.1.42:5000` in a browser and sign in with a dashboard account.
2. In Minecraft Java Edition, choose **Multiplayer → Direct Connection**, enter `survival.192.168.1.42.nip.io:25565` and join the world. Use the server's Java Edition version. The router uses the server name in the hostname. A sleeping server may take a minute to wake.

## Optional remote access with Tailscale

You can enable Tailscale after the local dashboard is working. The mcctl sidecar runs inside WSL and needs no additional Windows inbound rule or public router forwarding. In the Tailscale admin console, enable **MagicDNS** and **HTTPS Certificates**, then create a one-time tagged auth key. In your tailnet policy, grant the intended users or devices access to the sidecar tag on TCP **443** for the dashboard and **25565** for Minecraft. [Tailscale grants](https://tailscale.com/docs/features/access-control/grants/grants-explained)

Run the commands for your installer channel from the installing Windows account. Enter the auth key at the guest's masked prompt.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale setup
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" tailscale status
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action setup
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tailscale.ps1 -Action status
    ```

From an authorized tailnet device on another network, use the displayed HTTPS dashboard URL and sign in with a dashboard account. In Minecraft Java Edition, use `<server>.<tailnet-IPv4>.nip.io:25565`, for example `survival.100.64.0.5.nip.io:25565` for the sidecar address `100.64.0.5`. Start the Windows installation after reboot to check the same node reconnects with its retained identity. [mcctl Tailscale sidecar](../advanced/networking.md#tailscale-sidecar-recommended)

## Recover from a failure {#recovery}

The failure screen shows the component, stage, diagnostic, first recovery step and `%LOCALAPPDATA%\mcctl\installer\install.log`. Use **Open installation log** to inspect the details. **Search Google for a fix** opens your browser only when selected. The query uses the component, sanitized diagnostic and installer version when available. Passwords, keys, usernames, private IPs and local paths are removed. After fixing the cause, choose **Retry** to recheck completed stages and continue, or **Exit** to return later.

| Symptom | What to check |
| --- | --- |
| Virtualization or WSL feature check fails | Check **Task Manager → Performance → CPU → Virtualization** and enable it in your firmware if needed. Run `wsl.exe --status`, `wsl.exe --version` and `wsl.exe --list --verbose`. If setup requests a reboot or reports code `3010`, restart and sign back in as the installing Windows user. |
| APT or DNS fails in WSL | Check that the Windows host has internet access. If the distro is already registered, run `wsl.exe -d minecraft-os -- getent hosts download.docker.com` using your distro name. Check VPN, proxy and DNS settings before retrying. |
| Windows blocks an unsigned script | Check the exact release and ZIP hash. Inspect `Get-ExecutionPolicy -List`. If Group Policy, SmartScreen or application control prevents execution, ask the administrator for an approved installation path. |
| Port 5000 or 25565 is already in use | Run `Get-NetTCPConnection -State Listen -LocalPort 5000,25565`. Look up the owning process with `Get-Process -Id <PID>` before deciding whether to free the port. If it belongs to this installation, check network status and run Repair. |
| Local dashboard works but a LAN connection times out | Check the selected Windows LAN address, the Private profile, the individual LAN toggle and router client isolation. Run `Test-NetConnection 192.168.1.42 -Port 5000` or `Test-NetConnection survival.192.168.1.42.nip.io -Port 25565` on the other PC with your addresses. Start again to refresh a changed WSL address. |
| Tailscale can't authenticate or connect | Check sidecar status, MagicDNS and HTTPS certificates. For an expired or rejected enrollment key, generate a new one-time tagged key. If the sidecar is connected but a client is denied, check its tailnet membership and grants to the sidecar tag and port. Local access is available while you resolve the tailnet issue. |

To repair an existing setup, use the same release and Windows account. Repair rechecks the saved distro and completed stages using the existing accounts and data.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" repair
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
    ```

### Minecraft download times out inside Docker

If WSL can reach Mojang but the Minecraft container times out while downloading Vanilla, check whether another Docker bridge uses the same IPv4 subnet. Run these read-only commands in the installed WSL distro. Set `root` to the affected mcctl data directory and `network` to its current `MINECRAFT_NETWORK`. The last probe uses the project's router address when available.

```bash
root=${MCCTL_ROOT:-"$HOME/minecraft-servers"}
network=minecraft-net
compose=(docker compose --project-directory "$root" --env-file "$root/.env" -f "$root/docker-compose.yml")
docker network inspect --format '{{.Id}} {{json .IPAM.Config}} {{json .Options}}' "$network"
ip -4 route show scope link
if router_id=$("${compose[@]}" ps -q router) && [ -n "$router_id" ] &&
    router_ip=$(docker inspect --format "{{with index .NetworkSettings.Networks \"$network\"}}{{.IPAddress}}{{end}}" "$router_id") &&
    [ -n "$router_ip" ]; then
    ip -4 route get "$router_ip"
fi
```

Compare the network's IPv4 subnet with the connected routes. A subnet on two bridge interfaces indicates a conflict. For a custom bridge name, check `com.docker.network.bridge.name` in the inspect output. Docker's automatic bridge name for a user-defined bridge generally uses `br-` followed by the first 12 characters of the network ID. If the route to the router selects the competing interface, the subnet needs to change. [Docker bridge options](https://docs.docker.com/engine/network/drivers/bridge/#options)

1. Stop and remove the affected project's containers with `"${compose[@]}" --profile tailscale down` in the same shell. This keeps the external Docker network and world data. [Docker Compose down](https://docs.docker.com/reference/cli/docker/compose/down/)
2. Choose an unused private IPv4 CIDR and a new Docker network name. Use `docker network create --driver bridge --subnet CIDR NAME`, with your actual CIDR and name. Set `MINECRAFT_NETWORK` and `MINECRAFT_SUBNET` in the installation's `.env` to those values.
3. Run `mcctl up --root "$root"` and retry the Minecraft server. If this installation uses Tailscale, run `mcctl tailscale setup --root "$root"` to allocate a sidecar address on the new subnet while reusing its saved node state. Add `--no-proxy-protocol` if you had turned off PROXY protocol. Check that Vanilla finishes downloading and that a player can enter the world.

## Uninstall and keep your worlds

Back up your worlds first. Run the commands below to keep the distro and its worlds. For a dedicated distro, omit `--keep-distro` or `-KeepDistro` to request the backup and deletion prompts. To remove it and all files inside it, take the offered backup or [export the distro with WSL](https://learn.microsoft.com/en-us/windows/wsl/basic-commands#export-a-distribution), check the backup, and explicitly confirm the exact distro name. For a reused distro, the installer preserves its registration and unrelated packages and PM2 services. WSL stays enabled.

=== "npm"

    ```powershell
    npx.cmd --yes "@minecraft-docker/mcctl-wsl@$Version" uninstall --keep-distro
    ```

=== "PowerShell ZIP"

    ```powershell
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1 -KeepDistro
    ```

| Windows change | What uninstall does |
| --- | --- |
| Windows Firewall and IPv4 port forwarding | Removes rules and mappings owned by this installation. |
| Reboot resume and optional Windows sign-in startup | Clears installer-owned resume and scheduled tasks and their scripts. |
| WSL idle settings and an optional memory cap in `%USERPROFILE%\.wslconfig` | Restores recorded values still owned by the installer and preserves unrelated edits. Changes take effect at the next WSL VM start. |
| Optional AC power plan change | Restores the installer-owned change to the recorded settings. |
| Installer state and secrets | Clears saved credentials and resume state. Diagnostic logs can remain. |
