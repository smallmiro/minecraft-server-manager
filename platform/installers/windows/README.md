# Windows setup

The Windows 11 terminal preview is available through the scoped npm launcher and a PowerShell ZIP that runs without Windows Node.js. Both use the same setup engine. Use a numbered release that lists the Windows terminal preview and follow the [Windows setup guide](../../../docs/getting-started/windows.md).

## Layout

- `install.ps1`, `steps/` and `lib/Engine.ps1` run setup and repair. Start from ordinary Windows PowerShell 5.1 under the Windows account that will run mcctl. The engine requests UAC for system changes.
- `inspect.ps1`, `start.ps1`, `network.ps1`, `tailscale.ps1` and `uninstall.ps1` provide the operations used by the [npm launcher](../../services/windows-installer). Message catalogs live in `locales/`.
- The ZIP and npm installer payload carry `version.txt`, the repository [LICENSE](../../../LICENSE) and [component notices](mcctl-components.txt).
- `wsl/rootfs.json` pins the Ubuntu images and their official Canonical archive URLs. If the primary download is unavailable, the archive must match the same SHA-256 digest. `wsl/provision.sh --check` checks eligibility before any provisioning. Checking a registered distribution can start it. Close running shells and back up data before consenting to changes.
- `uninstall.ps1` removes recorded integration. A reused distribution is always kept. Deleting a dedicated distribution requires a separate confirmation.
- `%LOCALAPPDATA%\mcctl\installer` holds the checkpoint, step log and Windows user-protected Linux credential. The npm launcher passes secrets through redirected stdin. After exit 3010, sign in as the same user to resume with the staged installer. Temporary dashboard resume credentials are cleared once dashboard initialization succeeds.

## Development and packaging

From the repository root, run these in Windows PowerShell 5.1 with Pester 5.7.1 installed.

```powershell
Import-Module Pester -RequiredVersion 5.7.1
Invoke-Pester -Path platform/installers/windows/tests -CI
```

On Windows, run `pnpm --filter @minecraft-docker/mcctl-wsl test` for the npm launcher tests and `python -m unittest discover -s platform/installers/windows/tests -p test_terminal_release.py` for the release tools. Use a disposable Windows 11 VM for installation, restart, repair and removal.

CI checks the version-pinned npm command, the shared PowerShell payload and the Node-free ZIP before publication. The numeric release tag publishes the matching guest CLI, the npm tarball with provenance, and the ZIP with its `SHA256SUMS` file. Use the original CI artifact for a publication retry.

## Legacy NSIS preview

The historical Windows Forms and NSIS preview is maintained for compatibility testing. Its sources are `installer.nsi`, `Wizard.ps1`, `lib/Wizard*.ps1`, `preview.py` and the launchers in `bootstrap/`. The terminal preview release publishes the npm launcher and PowerShell ZIP.

## Manual checks before release

1. Start with WSL disabled. Test cancellation, the reboot notice and resume on sign-in. Verify the downloaded ZIP hash and the version used by npm, the ZIP and the guest CLI.
2. Try a blocked target and an eligible target with existing data. Inspect warnings, consent, preserved data and hidden account fields.
3. Create a dedicated distribution. Check telemetry opt-out, a non-ASCII password, the log, child arguments, Open console and a Java Edition join from a second device on the trusted LAN.
4. Check startup after sign-in, unattended idle time, address refresh and a repeat repair. Compare the checkpoint and guest configuration hashes.
5. Exercise removal on both target types. Verify rollback of owned settings and survival of unrelated rules and files. Test deletion on a disposable copy with a verified backup.
6. Enroll a disposable Tailscale sidecar after local setup. From an authorized device on a different network, verify the HTTPS dashboard and a Java Edition join. Repeat after Windows sign-in and confirm that explicitly stopping the sidecar keeps it stopped on the next restart.
