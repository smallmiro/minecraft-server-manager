# Code signing policy

The Windows installer is in development. Treat the first public builds as **unsigned previews**. No SignPath subscription, certificate or signed release has been confirmed.

## Responsibility

| Role | Members and duties |
| --- | --- |
| Authors | [Project contributors](https://github.com/smallmiro/minecraft-server-manager/graphs/contributors) submit code and tests through pull requests. |
| Reviewers | [@smallmiro](https://github.com/smallmiro) is the project maintainer. The review history of each pull request identifies the actual reviewers. |
| Signing approvers | No approvers have been designated. The maintainer must publish the approved roster here before enabling signing. |

Maintainers must use MFA on GitHub and on SignPath when enrolled. The maintainer must verify enrollment and permissions before applying. The application requires a human maintainer to accept the terms and provide their own contact details.

## Windows installer components

Review the [component list](platform/installers/windows/mcctl-components.txt) with the [NSIS script](platform/installers/windows/installer.nsi) before signing. CI compares the installed notices and payload files with the checkout and rejects unexpected files.

| Component | Evidence |
| --- | --- |
| mcctl scripts, manifest and notices | The installer includes the [project license](LICENSE) as `mcctl-LICENSE.txt` ([Apache-2.0](https://opensource.org/license/apache-2.0)). |
| NSIS installer and uninstaller, FileFunc header and zlib compressor | The build selects zlib explicitly. See the [NSIS license notes](https://nsis.sourceforge.io/License) and [Zlib license](https://opensource.org/license/zlib). |

The Ubuntu image and Linux packages are obtained separately. For any change to the compiler, compression, plug-ins or payload, check the upstream notices and the [Foundation conditions](https://signpath.org/terms) again. The maintainer must confirm the license and commercial dual-licensing status of the release components before applying.

## Release checks

1. Review the source, bundled licenses, change notices, privacy controls and uninstaller. Verify the clean Windows installation and removal checklist in the [installer guide](platform/installers/windows/README.md).
2. Use a reviewed version tag matching the project and CLI. GitHub Actions builds the executable. Never upload locally built binaries or submit artifacts from a pull request for signing.
3. For an unsigned preview, verify the asset label, SmartScreen notice, product name and version. Publish the digest of the distributed file.
4. After the project is approved, use this attribution on the download page and in the policy.

   Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org)

5. For each signed release, a designated team member must manually approve the request in SignPath after checking its origin and digest. Verify that `Get-AuthenticodeSignature` returns `Valid`, the publisher is SignPath Foundation, and the product name and version still match. Generate `SHA256SUMS` from the signed bytes. Block publication on any failure.

If an artifact or signing identity is suspect, suspend publication, contact the maintainer and signing provider, and investigate the source revision and CI run before resuming.

Read the [privacy policy](https://mcctl.mirolab.dev/privacy.html) and [SignPath Foundation terms](https://signpath.org/terms). The [application checklist](https://github.com/smallmiro/minecraft-server-manager/issues/893) tracks outstanding work.
