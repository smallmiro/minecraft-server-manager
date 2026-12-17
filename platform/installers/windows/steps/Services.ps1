function Read-SecretLine($Prompt) {
    if ([Console]::IsInputRedirected) { return [Console]::ReadLine() }
    $secure = Read-Host $Prompt -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

function Test-DistroPort($Context, [int]$Port) {
    # Docker publishes 25565 even when there are no game servers yet.
    $probe = 'exec 3<>/dev/tcp/127.0.0.1/' + $Port
    return (Invoke-Linux $Context @('bash', '-c', $probe) -User root -AllowFailure).ExitCode -eq 0
}

function Test-ConsoleHttp {
    try {
        return (Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:5000' -TimeoutSec 5 -ErrorAction Stop).StatusCode -eq 200
    } catch { return $false }
}

function Get-ServiceReport($Context) {
    $result = Invoke-Linux $Context @('mcctl','console','service','status','--json') -AllowFailure
    if ($result.ExitCode -notin 0,1 -or !$result.Output) { return $null }
    $json = $result.Output.Trim()
    if (!$json.StartsWith('{')) {
        # Only the legacy update-checker box may precede a service report.
        # Windows PowerShell 5.1 reads BOM-less scripts as the local code page.
        $rows = $json -split '\r?\n', 8
        if ($rows.Count -ne 8 -or $rows[6] -ne '') { return $null }
        $box = $rows[0..5] -replace '^\x1b\[33m(.*)\x1b\[0m$', '$1'
        if ($box[0] -cnotmatch '^\u250c\u2500{41}\u2510$' -or
            $box[1] -cnotmatch '^\u2502 {41}\u2502$' -or
            $box[2].Length -ne 43 -or
            $box[2] -cnotmatch '^\u2502  Update available: [0-9]+\.[0-9]+\.[0-9]+ \u2192 [0-9]+\.[0-9]+\.[0-9]+ {2,}\u2502$' -or
            $box[3] -cnotmatch '^\u2502  Run: npm i -g @minecraft-docker/mcctl  \u2502$' -or
            $box[4] -cne $box[1] -or $box[5] -cnotmatch '^\u2514\u2500{41}\u2518$') { return $null }
        $json = $rows[7].TrimStart()
        if (!$json.StartsWith('{')) { return $null }
    }
    try { $report = $json | ConvertFrom-Json -ErrorAction Stop } catch { return $null }
    # Status returns 1 for an unhealthy API even when its console owns port 5000.
    if ($report.healthy -isnot [bool] -or ($result.ExitCode -eq 1 -and $report.healthy)) { return $null }
    return $report
}

function Test-Router($Context) {
    $result = Invoke-Linux $Context @('docker','ps','--filter','label=io.mcctl.role=router',
        '--filter','publish=25565/tcp','--format','{{.Names}}') -User root -AllowFailure
    return $result.ExitCode -eq 0 -and ($result.Output -split '\r?\n') -contains 'mc-router' -and (Test-DistroPort $Context 25565)
}

function Test-ManagedListener($Context, $Port) {
    if ($Port -eq 25565) { return Test-Router $Context }
    if (!$Context.State.DistroId) {
        $Context.State.LinuxUser = Get-DefaultLinuxUser $Context
        if ($Context.State.LinuxUser -eq 'root') { return $false }
        $Context.State.LinuxRoot = Get-LinuxDataRoot $Context
    }
    $status = Get-ServiceReport $Context
    # A health-only report cannot establish ownership. Reject collection-valued
    # fields before PowerShell can compare them elementwise.
    return $status.console -is [pscustomobject] -and $status.console.status -is [string] -and
        $status.console.url -is [string] -and $status.console.status -eq 'online' -and
        $status.console.url -eq "http://localhost:$Port"
}

function Test-McctlHealth($Context, [switch]$GuestConsole) {
    $console = if ($GuestConsole) {
        # The interactive Windows localhost relay may not be present at the sign-in screen.
        (Invoke-Linux $Context @('curl','--fail','--silent','--output','/dev/null','--max-time','5',
            'http://127.0.0.1:5000/') -AllowFailure).ExitCode -eq 0
    } else { Test-ConsoleHttp }
    return $console -and (Test-Router $Context) -and (Get-ServiceReport $Context).healthy -eq $true
}

function Test-Pm2StartupEnabled($Context) {
    $unit = 'pm2-' + $Context.State.LinuxUser
    return (Invoke-Linux $Context @('systemctl', 'is-enabled', '--quiet', $unit) -User root -AllowFailure).ExitCode -eq 0
}

function Test-McctlServices($Context) {
    if ($Context.State.Completed -notcontains 'Services') { return $false }
    return (Test-McctlHealth $Context) -and (Test-Pm2StartupEnabled $Context)
}

function Assert-UnattendedCli($Context) {
    $help = Invoke-Linux $Context @('mcctl','--help')
    if ($help -notmatch '--host-ip' -or $help -notmatch '--password-stdin' -or $help -notmatch '--no-telemetry') {
        throw 'The installed CLI lacks unattended init support. Rerun with -McctlSpec pointing to a release or WSL tarball containing #888.'
    }
}

function Test-InitFiles($Context, $DataRoot, [string[]]$Files) {
    foreach ($file in $Files) {
        $result = Invoke-Linux $Context @('test', '-s', "$DataRoot/$file") -AllowFailure
        if ($result.ExitCode -ne 0) { return $false }
    }
    return $true
}

function Install-McctlServices($Context) {
    # pm2 startup rewrites the unit even when it is already enabled. Preserve
    # user customizations and the original ownership stamp across repairs.
    $reuseUnit = $Context.State.Mode -eq 'existing' -and (Test-Pm2StartupEnabled $Context)
    if ($Context.State.Mode -eq 'existing' -and !$reuseUnit -and (Get-GuestFileStamp $Context Unit)) {
        $unit = 'pm2-' + $Context.State.LinuxUser
        throw "Existing $unit is not enabled. Review it with systemctl cat $unit and enable it before retrying, or use a dedicated distribution."
    }
    $account = Invoke-Linux $Context @('getent', 'passwd', $Context.State.LinuxUser)
    $userHome = ($account -split ':')[5]
    if (!$userHome -or !$userHome.StartsWith('/')) { throw 'Could not resolve the mcctl Linux home directory.' }
    if (!$Context.State.ExistingInstall) {
        $dataRoot = $Context.State.LinuxRoot
        if (!$dataRoot) { $dataRoot = "$userHome/minecraft-servers" }
        Assert-UnattendedCli $Context
        if (!(Test-InitFiles $Context $dataRoot @('docker-compose.yml','.mcctl.json'))) {
            $init = @('mcctl', 'init', '--host-ip', $Context.State.HostIp)
            if ($Context.State.NoTelemetry) { $init += '--no-telemetry' }
            if ($Context.PlayitKey) {
                Invoke-Linux $Context ($init + '--playit-key-stdin') -InputLine $Context.PlayitKey | Out-Null
                $Context.PlayitKey = $null
            } else {
                Invoke-Linux $Context ($init + '--no-playit') | Out-Null
            }
        }
        if (!(Test-InitFiles $Context $dataRoot @('.mcctl-admin.yml','ecosystem.config.cjs'))) {
            if (!$Context.State.AdminEmail -or !$Context.State.AdminName) { throw 'Supply -AdminEmail and -AdminName for console init.' }
            if (!$Context.Password) {
                $prompt = if ($Context.Messages) { $Context.Messages.AdminPassword } else { 'Console admin password' }
                $Context.Password = Read-SecretLine $prompt
            }
            if (!$Context.Password) { throw 'A console admin password is required on stdin or at the prompt.' }
            $console = @('mcctl','console','init','--services','api,console','--admin-email',$Context.State.AdminEmail,
                '--admin-name',$Context.State.AdminName,'--access-mode','internal','--password-stdin')
            Invoke-Linux $Context $console -InputLine $Context.Password | Out-Null
        }
    }
    Clear-RebootCredentials $Context
    Invoke-Linux $Context @('mcctl','router','start') | Out-Null
    Invoke-Linux $Context @('mcctl','console','service','start','--console') | Out-Null
    if (!$reuseUnit) {
        Invoke-Linux $Context @('/usr/bin/env','PATH=/usr/bin:/usr/local/bin:/usr/sbin:/bin:/sbin',
            'pm2','startup','systemd','-u',$Context.State.LinuxUser,'--hp',$userHome) -User root | Out-Null
    }
}

function Wait-McctlHealth($Context) {
    for ($attempt = 0; $attempt -lt 30; $attempt++) {
        if (Test-McctlHealth $Context) { return }
        Start-Sleep -Seconds 2
    }
    throw 'Verification failed. Check mcctl console service status and mcctl router status inside the selected distro.'
}
