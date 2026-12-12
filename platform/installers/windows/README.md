# Windows setup

The Windows 11 installer uses the Unicode NSIS stub with zlib compression. This is the NSIS option proposed in [#892](https://github.com/smallmiro/minecraft-server-manager/issues/892). The [NSIS license](https://nsis.sourceforge.io/License) and the ability to run as the current user motivated the choice. Signing approval is still pending.

## Layout

- `installer.nsi` packages the scripts in `%LOCALAPPDATA%\Programs\mcctl`, sets the product name and release version, and connects Installed apps to the uninstaller. The 32-bit stub starts the native Windows PowerShell via Sysnative.
- `Wizard.ps1` and `lib/Wizard*.ps1` implement the five Windows Forms pages. `privacy.txt` is readable offline.
- `install.ps1`, `steps/` and `lib/Engine.ps1` run the same checks for the wizard and the headless installer. The engine requests UAC for system work. Start setup from a normal Windows session with a local administrator account.
- `mcctl-LICENSE.txt` is a copy of the repository [LICENSE](../../../LICENSE). [mcctl-components.txt](mcctl-components.txt) describes the packaged code and the dependencies obtained during setup. Both files are installed next to the wizard and verified during the CI smoke test.
- `wsl/rootfs.json` pins the Ubuntu images. `wsl/provision.sh --check` checks eligibility before any provisioning. Checking a registered distribution can start it. Close running shells and back up data before consenting to changes.
- `uninstall.ps1` removes recorded integration. A reused distribution is always kept. Deleting a dedicated distribution requires a separate confirmation.
- `%LOCALAPPDATA%\mcctl\installer` holds the checkpoint and step log. After exit 3010, sign in as the same user to resume. The wizard sends secrets on redirected stdin. Reboot recovery uses a temporary user-protected CLIXML file.

## Development and packaging

From the repository root, run these in Windows PowerShell 5.1 with Pester 5.7.1 installed.

```powershell
Import-Module Pester -RequiredVersion 5.7.1
Invoke-Pester -Path platform/installers/windows/tests -CI
```

To inspect the UI from a checkout, run `powershell.exe -NoProfile -STA -File .\platform\installers\windows\Wizard.ps1`. Cancel before installing on a development machine. Use a disposable Windows 11 VM for actual installation, restart, repair and removal. Keep the checkout in place across a restart.

CI runs `makensis.exe /DVERSION=<major.minor.patch> installer.nsi` from this directory. It supplies the matching published CLI version, including support for `--playit-key-stdin`. Only CI artifacts are eligible for distribution. Do not attach a local build to a release.

## Release launchers

The Windows workflow runs `python preview.py --prepare vX.Y.Z` after the packaged smoke test and checksum generation. It writes the executable, its `SHA256SUMS`, and the two release launchers into `release-assets/`. The checkout's `install.ps1` remains the headless installer. The downloadable `install.ps1` and `install.sh` contain the same PowerShell launcher from `bootstrap/Launcher.ps1`. Keep it ASCII and preserve the terminating blank line for Windows PowerShell stdin.

The tag workflow reconstructs both scripts from the tagged source and compares their bytes with the artifact. It checks existing assets before writing, then uploads missing checksums, executable and launchers in that order. A retry needs the original CI artifact. Only numeric `vX.Y.Z` releases publish Windows assets.

Run `python -m unittest discover -s tests -p test_preview.py` from this directory. On Windows the test runs both stdin commands with an offline fixture. See the [one-line installation commands](../../../docs/getting-started/windows.md). Before publishing signed installers, replace the preview-only signature checks in both the build and launcher with the approved signing policy, then hash the final signed bytes.

## Manual checks before release

1. Start with WSL disabled. Test cancellation, the reboot prompt and resume on sign-in. Verify the version and product name on the executable.
2. Try a blocked target and an eligible target with existing data. Inspect warnings, consent, preserved data and hidden account fields.
3. Create a dedicated distribution. Check telemetry opt-out, a non-ASCII password, the log, child arguments, Open console and a Java Edition join from a second device on the trusted LAN.
4. Check startup after sign-in, unattended idle time, address refresh and a repeat repair. Compare the checkpoint and guest configuration hashes.
5. Exercise Installed apps removal on both target types. Verify rollback of owned settings and survival of unrelated rules and files. Test deletion only on a disposable copy with a verified backup.
