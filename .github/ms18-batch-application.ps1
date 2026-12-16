#requires -Version 5.1
param(
    [Parameter(Mandatory)][string]$Artifacts,
    [Parameter(Mandatory)][string]$GuestPackages,
    [switch]$UninstallOnly,
    [switch]$LanToggleOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($env:GITHUB_ACTIONS -cne 'true' -or !$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Use a disposable elevated hosted Windows runner.'
}
$zip = Join-Path $Artifacts 'mcctl-wsl-3.3.1.zip'
$launcher = Join-Path $Artifacts 'minecraft-docker-mcctl-wsl-3.3.1.tgz'
$guest = Join-Path $GuestPackages 'minecraft-docker-mcctl-3.3.1.tgz'
$zipDigest = 'B1586C3D2125ED57E80E21EC9B1346F28D3A6C5E89F7FE908605EE423E3C73BD'
$launcherDigest = '8E7BC416B9A039CB55029172BCAB0CA6869B19DDBAEB54F780DD588EB73FF894'
$guestDigest = '1AB645892B28AB6415EE7C404BB226C888885BB6671F3C3CD2E812FACD03D7A9'
if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -cne $zipDigest -or
    (Get-FileHash -LiteralPath $launcher -Algorithm SHA256).Hash -cne $launcherDigest -or
    (Get-FileHash -LiteralPath $guest -Algorithm SHA256).Hash -cne $guestDigest) {
    throw 'The Windows or guest package differs from the reviewed boot candidate.'
}
$lab = Join-Path $env:ProgramData ('mcctl-boot-app-' + [guid]::NewGuid().ToString('N'))
$payload = Join-Path $lab 'payload'
$npmRoot = Join-Path $lab 'npm'
$data = Join-Path $lab 'data'
Expand-Archive -LiteralPath $zip -DestinationPath $payload
[IO.Directory]::CreateDirectory($data) | Out-Null
[IO.Directory]::CreateDirectory($npmRoot) | Out-Null
& npm.cmd install --prefix $npmRoot --ignore-scripts --no-audit --no-fund $launcher | Out-Null
if ($LASTEXITCODE) { throw 'Could not install the reviewed Windows launcher.' }
$node = (Get-Command node.exe -ErrorAction Stop).Source
[IO.File]::WriteAllText((Join-Path $lab 'node.txt'),$node)
Copy-Item -LiteralPath $guest -Destination (Join-Path $lab 'candidate-cli.tgz')
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ms18-batch-application-owner.ps1') -Destination $lab
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ms18-startup-prompt.ps1') -Destination $lab
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ms18-idle-client.cjs') -Destination $lab
. "$payload/lib/Engine.ps1"
. "$payload/steps/Windows.ps1"
. "$payload/steps/Startup.ps1"
. "$payload/steps/Network.ps1"

$name = 'mcctlbootapp'
$names = @(Get-BootTaskNames)
if ((Get-LocalUser -Name $name -ErrorAction SilentlyContinue) -or (Get-MachineState) -or
    (Get-ScheduledTask -TaskName ($names + @('mcctl-boot','mcctl-forward')) -ErrorAction SilentlyContinue) -or
    (Get-NetFirewallRule -Name 'mcctl-console','mcctl-router' -ErrorAction SilentlyContinue)) {
    throw 'The runner already has a fixture user or mcctl integration.'
}
$proofFile = Join-Path $env:RUNNER_TEMP 'mcctl-batch-application-proof.json'
$deviceGuard = Get-CimInstance -Namespace 'root\Microsoft\Windows\DeviceGuard' -ClassName Win32_DeviceGuard -ErrorAction SilentlyContinue
$proof = [ordered]@{
    Windows = (Get-CimInstance Win32_OperatingSystem).Caption
    AppControlEnforced = $deviceGuard.UserModeCodeIntegrityPolicyEnforcementStatus -eq 2
    ZipSha256 = $zipDigest
    LauncherSha256 = $launcherDigest
    GuestCliSha256 = $guestDigest
    Prepared = $false
    ReadinessRegressionReproduced = $false
    FixedStatusJson = $false
    BootDefinitions = $false
    CredentialsAbsentFromTaskXml = $false
    StartupStatusBeforeRun = $null
    StartupStatusAfterRun = $null
    BootTasksSucceeded = $false
    ConsoleReadyLog = $false
    Peer = $null
    WrongPasswordPreservedTasks = $false
    CancelledPasswordPreservedTasks = $false
    FailureStatus = $null
    LanControls = $null
    StartupRecoveredAfterFailure = $false
    UninstallOnly = [bool]$UninstallOnly
    DisabledBootKeptSignInTasks = $false
    ManualStart = $null
    KeepDistro = $null
    NoInteractiveFixtureSession = $false
    CleanedUp = $false
}
function Save-Proof {
    [IO.File]::WriteAllText($proofFile, ($proof | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
}

function Invoke-BootTaskRun([string]$Name) {
    $before = (Get-ScheduledTaskInfo -TaskName $Name).LastRunTime
    Start-ScheduledTask -TaskName $Name
    $deadline = (Get-Date).AddSeconds(90)
    do {
        $job = Get-ScheduledTask -TaskName $Name
        $info = Get-ScheduledTaskInfo -TaskName $Name
        if ($job.State -eq 'Ready' -and $info.LastRunTime -gt $before) { return $info.LastTaskResult }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    throw 'The owned boot task did not report a new completed run.'
}

$created = $null
$phases = [Collections.Generic.List[string]]::new()
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$folder = $scheduler.GetFolder('\')
function Invoke-OwnerPhase([string]$Phase, [int]$Minutes) {
    $task = 'mcctl-lab-' + $created.SID.Value.Split('-')[-1] + '-' + $Phase
    $definition = $scheduler.NewTask(0)
    $definition.RegistrationInfo.Description = $lab
    $definition.Principal.UserId = $credential.UserName
    $definition.Principal.LogonType = 1
    $definition.Principal.RunLevel = 1
    $definition.Settings.ExecutionTimeLimit = ('PT{0}M' -f $Minutes)
    $action = $definition.Actions.Create(0)
    $action.Path = Get-BootPowerShellPath
    $action.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' +
        (Join-Path $lab 'ms18-batch-application-owner.ps1') + '" -Phase ' + $Phase
    if ($LanToggleOnly -and $Phase -eq 'Prepare') { $action.Arguments += ' -KeepWslRunning' }
    $null = $folder.RegisterTaskDefinition($task,$definition,2,$credential.UserName,
        $credential.GetNetworkCredential().Password,1,$null)
    $phases.Add($task)
    Start-ScheduledTask -TaskName $task
    $file = Join-Path $data ($Phase + '.json')
    $deadline = (Get-Date).AddMinutes($Minutes)
    do {
        if ((Test-Path -LiteralPath $file) -and (Get-ScheduledTask -TaskName $task).State -eq 'Ready') {
            $result = Get-Content -LiteralPath $file -Raw -Encoding UTF8 | ConvertFrom-Json
            if ($result.Error) { throw "$Phase failed at $($result.Stage): $($result.Error)" }
            return $result
        }
        $job = Get-ScheduledTaskInfo -TaskName $task
        if ($job.LastTaskResult -notin 0,0x00041301,0x00041303) {
            throw "$Phase task returned $($job.LastTaskResult) without a receipt."
        }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    throw "$Phase did not produce a receipt."
}

Save-Proof
try {
    $password = ConvertTo-SecureString ('FixtureA1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $created = New-LocalUser -Name $name -Password $password
    Add-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]'S-1-5-32-544') -Member $created
    $credential = [pscredential]::new("$env:COMPUTERNAME\$name", $password)
    $identity = $created.SID.Value
    & icacls.exe $lab /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)(F)' '*S-1-5-18:(OI)(CI)(F)' "*${identity}:(OI)(CI)(RX)" | Out-Null
    if ($LASTEXITCODE) { throw 'Unable to protect the test payload.' }
    & icacls.exe $data /grant "*${identity}:(OI)(CI)(M)" | Out-Null
    if ($LASTEXITCODE) { throw 'Unable to grant fixture access to its private receipts.' }
    [IO.File]::WriteAllText((Join-Path $lab 'owner.txt'),$identity)

    $prepared = Invoke-OwnerPhase Prepare 16
    $owner = Get-MachineState
    if (!$owner.Ready -or $owner.Sid -ne $identity -or $owner.DistroId -ne $prepared.DistroId) {
        throw 'The prepared WSL integration does not belong to the test account.'
    }
    $proof.Prepared = if ($LanToggleOnly) { [bool]$prepared.InitialWorldReady } else { [bool]$prepared.WslStopped }
    $proof.ReadinessRegressionReproduced = [bool]$prepared.BannerBeforeFix
    $proof.FixedStatusJson = [bool]$prepared.FixedStatusJson
    Save-Proof
    if (!$proof.Prepared -or !$proof.ReadinessRegressionReproduced -or !$proof.FixedStatusJson) {
        throw 'The WSL preparation proof is incomplete.'
    }
    if ($LanToggleOnly) {
        $proof.LanControls = Invoke-OwnerPhase LanControls 10
        Save-Proof
        return
    }

    Set-McctlBootStartup $owner $payload $credential
    $owner = Get-MachineState
    $proof.BootDefinitions = $true
    $proof.CredentialsAbsentFromTaskXml = $true
    foreach ($task in $names) {
        if (!(Test-BootJob $owner (Get-ScheduledTask -TaskName $task) $task)) { $proof.BootDefinitions = $false }
        $xml = Export-ScheduledTask -TaskName $task
        if ($xml.Contains($credential.GetNetworkCredential().Password)) { $proof.CredentialsAbsentFromTaskXml = $false }
    }
    $proof.StartupStatusBeforeRun = Get-McctlBootStartupStatus $owner $payload
    Save-Proof
    if (!$proof.BootDefinitions -or !$proof.CredentialsAbsentFromTaskXml -or $proof.StartupStatusBeforeRun -ne 'runUnverified') {
        throw 'The installed boot task definition or initial status failed verification.'
    }
    $since = (Get-Date).AddSeconds(-2)
    Start-ScheduledTask -TaskName $names[1]
    Start-ScheduledTask -TaskName $names[0]
    $deadline = (Get-Date).AddMinutes(5)
    do {
        $proof.BootTasksSucceeded = @($names | Where-Object {
            $task = Get-ScheduledTask -TaskName $_
            $info = $task | Get-ScheduledTaskInfo
            $task.State -eq 'Ready' -and $info.LastTaskResult -eq 0 -and $info.LastRunTime -ge $since
        }).Count -eq $names.Count
        if ($proof.BootTasksSucceeded) { break }
        Start-Sleep -Seconds 3
    } while ((Get-Date) -lt $deadline)
    $proof.StartupStatusAfterRun = Get-McctlBootStartupStatus $owner $payload
    Save-Proof
    if (!$proof.BootTasksSucceeded -or $proof.StartupStatusAfterRun -ne 'enabled') {
        $results = ($names | ForEach-Object { "$_=$((Get-ScheduledTaskInfo -TaskName $_).LastTaskResult)" }) -join ', '
        throw "The production tasks did not complete: $results."
    }
    $sessions = & { $ErrorActionPreference = 'Continue'; & "$env:SystemRoot/System32/quser.exe" 2>$null }
    $proof.NoInteractiveFixtureSession = @($sessions | Select-String -Pattern "\b$name\b").Count -eq 0
    Save-Proof
    if (!$UninstallOnly) {
        $proof.Peer = Invoke-OwnerPhase Peer 8
        $proof.ConsoleReadyLog = [bool]$proof.Peer.ConsoleReadyLog
    }
    $bad = [pscredential]::new($credential.UserName, (ConvertTo-SecureString ('IncorrectA1!' + [guid]::NewGuid()) -AsPlainText -Force))
    $rejected = $false
    try { Set-McctlBootStartup $owner $payload $bad }
    catch { $rejected = [bool]$_.Exception.Data['BootCredentialRejected'] }
    $proof.WrongPasswordPreservedTasks = $rejected -and (Get-McctlBootStartupStatus (Get-MachineState) $payload) -eq 'enabled'
    Save-Proof
    if ((!$UninstallOnly -and !$proof.ConsoleReadyLog) -or !$proof.NoInteractiveFixtureSession -or !$proof.WrongPasswordPreservedTasks) {
        throw 'The post-startup validation is incomplete.'
    }
    $cancelled = Invoke-OwnerPhase CancelStartup 3
    $proof.CancelledPasswordPreservedTasks = [bool]$cancelled.TasksAndServicesKept
    Save-Proof
    if (!$proof.CancelledPasswordPreservedTasks) { throw 'Cancelling the startup password prompt changed the installation.' }

    # An active installer operation prevents only the worker from entering the fixture.
    $profile = Get-CimInstance Win32_UserProfile | Where-Object SID -eq $identity
    $directory = Join-Path $profile.LocalPath 'AppData/Local/mcctl/installer'
    $saved = Get-Content -LiteralPath (Join-Path $directory 'state.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($saved.DistroId -cne $owner.DistroId -or $saved.Integration.Id -cne $owner.Id) {
        throw 'The Windows lock path does not belong to the disposable installation.'
    }
    $lock = [IO.File]::Open((Join-Path $directory 'install.lock'),'Open','ReadWrite','None')
    try { $failedResult = Invoke-BootTaskRun $names[0] }
    finally { $lock.Dispose() }
    if ($failedResult -ne 1) { throw "The blocked boot worker returned $failedResult." }
    $proof.FailureStatus = Invoke-OwnerPhase FailureStatus 3
    Save-Proof
    $proof.StartupRecoveredAfterFailure = (Invoke-BootTaskRun $names[0]) -eq 0 -and
        (Get-McctlBootStartupStatus (Get-MachineState) $payload) -eq 'enabled'
    if (!$proof.StartupRecoveredAfterFailure) { throw 'Startup did not recover after the fixture released its lock.' }

    $loginJobs = 'mcctl-boot','mcctl-forward'
    $originalTasks = @{}
    foreach ($task in $loginJobs) {
        $definition = Get-ScheduledTask -TaskName $task -TaskPath '\'
        if (!(Test-LoginJob $owner $definition $task)) { throw 'The expected Windows sign-in task was not installed.' }
        $originalTasks[$task] = Export-ScheduledTask -TaskName $task -TaskPath '\'
    }
    $disabled = Invoke-OwnerPhase Disable 3
    $proof.DisabledBootKeptSignInTasks = $disabled.Disabled -and
        !(Get-ScheduledTask -TaskName $names -ErrorAction SilentlyContinue) -and
        @($loginJobs | Where-Object { (Export-ScheduledTask -TaskName $_ -TaskPath '\') -ceq $originalTasks[$_] }).Count -eq $loginJobs.Count
    Save-Proof
    if (!$proof.DisabledBootKeptSignInTasks) { throw 'Disabling at-boot startup changed the original sign-in tasks.' }
    $manualError = $null
    if (!$UninstallOnly) {
        try { $proof.ManualStart = Invoke-OwnerPhase Manual 6 } catch { $manualError = $_ }
    }
    Save-Proof
    Set-McctlBootStartup (Get-MachineState) $payload $credential
    if ((Get-McctlBootStartupStatus (Get-MachineState) $payload) -cne 'runUnverified') {
        throw 'The boot tasks must be installed again before testing uninstall.'
    }
    $proof.KeepDistro = Invoke-OwnerPhase KeepDistro 8
    Save-Proof
    if ($manualError) { throw $manualError }
} finally {
    try {
        if ($created -and ($phases -match '-Prepare$')) {
            foreach ($task in $names) {
                if ((Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue).State -eq 'Running') {
                    Stop-ScheduledTask -TaskName $task
                }
            }
            $cleanup = Invoke-OwnerPhase Cleanup 2
            $proof.CleanedUp = [bool]$cleanup.Removed
            if (!$proof.CleanedUp) { throw 'The fixture resources were not removed.' }
        }
    } finally {
        foreach ($task in $phases) {
            if ((Get-ScheduledTask -TaskName $task).Description -ceq $lab) {
                Unregister-ScheduledTask -TaskName $task -Confirm:$false
            }
        }
        if ($created) { Remove-LocalUser -SID $created.SID }
        Save-Proof
    }
}
if (!$proof.CleanedUp) { throw 'The fixture resources were not removed.' }
