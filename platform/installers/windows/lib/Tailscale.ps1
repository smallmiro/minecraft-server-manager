function Invoke-WindowsTailscale {
    [CmdletBinding()]
    param(
        $Context, $Owner,
        [Parameter(Mandatory)][ValidateSet('setup','status','start','stop')][string]$Action,
        [switch]$Json
    )

    $Action = $Action.ToLowerInvariant()
    if ($Json -and $Action -ne 'status') { throw 'Use -Json with Tailscale status.' }
    if (!$Owner.Ready) { throw 'Finish the Windows installation before configuring Tailscale.' }
    $state = $Context.State
    if ($Owner.Distro -cne $state.Distro) { throw 'The Windows installation owns a different WSL distribution.' }
    $user = $state.LinuxUser
    if ([string]::IsNullOrWhiteSpace($user) -or $user -match '^[-]|[\x00-\x1f"]' -or $user -ceq 'root') {
        throw 'The installation must record a non-root Linux account.'
    }
    $account = (Invoke-Linux $Context @('/usr/bin/getent', 'passwd', $user) -User $user) -split ':', 7
    if ($account.Count -ne 7 -or $account[0] -cne $user -or $account[2] -notmatch '^[1-9][0-9]*$') {
        throw 'The recorded Linux account is missing or is not a non-root account.'
    }

    $root = $state.LinuxRoot
    # Older dedicated installations left LinuxRoot blank and used the account's default directory.
    if (!$root -and $state.Mode -eq 'new' -and $account[5].StartsWith('/')) {
        $root = $account[5].TrimEnd('/') + '/minecraft-servers'
    }
    if ($root -notmatch '^/' -or $root -match '[\x00-\x1f]') {
        throw 'The installation does not record a usable mcctl data root. Run Repair.'
    }
    $arguments = @('--distribution', $state.Distro, '--user', $user, '--cd', '~', '--exec',
        '/usr/bin/env', "MCCTL_ROOT=$root", 'mcctl', 'tailscale', $Action)

    if ($Action -in 'setup','start') {
        # Keep the guest CLI attached to the terminal for masked input and router confirmation.
        $commandLine = ($arguments | ForEach-Object { ConvertTo-NativeArgument $_ }) -join ' '
        $child = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32/wsl.exe') `
            -ArgumentList $commandLine -NoNewWindow -Wait -PassThru
        if ($child.ExitCode -ne 0) { throw "Tailscale $Action failed (exit $($child.ExitCode))." }
        return
    }

    if (!$Json) { return (Invoke-Wsl $arguments).Output }
    try {
        $result = Invoke-Wsl ($arguments + '--json')
        $status = $result.Output | ConvertFrom-Json -ErrorAction Stop
    } catch {
        throw 'The guest did not return valid status for Tailscale. Check that WSL and Docker are running.'
    }
    $invalidStatus = 'The guest returned invalid status for Tailscale.'
    if ($status -isnot [pscustomobject] -or $status.setUp -isnot [bool] -or
        $status.container -isnot [string] -or $status.online -isnot [bool]) {
        throw $invalidStatus
    }
    foreach ($field in 'backendState','node','dnsName','tailnetIPv4','consoleUrl') {
        if ($null -ne $status.$field -and $status.$field -isnot [string]) { throw $invalidStatus }
    }
    foreach ($field in 'httpsCertificates','serveConfigured','proxyProtocol','proxyProtocolPending') {
        if ($null -ne $status.$field -and $status.$field -isnot [bool]) { throw $invalidStatus }
    }
    $status | Select-Object setUp, container, backendState, node, dnsName, tailnetIPv4, consoleUrl,
        httpsCertificates, serveConfigured, proxyProtocol, proxyProtocolPending, online |
        ConvertTo-Json -Depth 3 -Compress
}
