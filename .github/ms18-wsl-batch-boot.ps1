#requires -Version 5.1
param([Parameter(Mandatory)][string]$InstallerRoot)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$token = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($env:GITHUB_ACTIONS -cne 'true' -or !$token.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'This test requires a disposable elevated Windows runner.'
}
. "$InstallerRoot/lib/Engine.ps1"
. "$InstallerRoot/steps/Startup.ps1"

$record = Join-Path $env:RUNNER_TEMP 'ms18-wsl-batch-boot-result.json'
$uac=(Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -Name EnableLUA).EnableLUA -eq 1
$proof = [ordered]@{ RootfsVerified=$false; BootDefinitions=$false; NoCredentialInDefinitions=$false
    UacEnabled=[bool]$uac; Limited=$null; LimitedBatch=$false; ElevatedBatch=$false; Wsl2InBatch=$false
    StopEndsRestrictedChild=$false; Cleanup=$false }
function Save-Proof { [IO.File]::WriteAllText($record, ($proof | ConvertTo-Json), [Text.UTF8Encoding]::new($false)) }
Save-Proof

$names = @(Get-BootTaskNames)
$user = 'mcctlbootfixture'
if ((Get-LocalUser -Name $user -ErrorAction SilentlyContinue) -or
    (Get-ScheduledTask -TaskName $names -ErrorAction SilentlyContinue)) { throw 'Runner is not isolated.' }
$lab = Join-Path $env:ProgramData ('mcctl-boot-fixture-' + [guid]::NewGuid().ToString('N'))
$lab = [IO.Path]::GetFullPath($lab)
$base = [IO.Path]::GetFullPath($env:ProgramData).TrimEnd('\') + '\'
if (!$lab.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected fixture root.' }
$data = Join-Path $lab 'data'
[IO.Directory]::CreateDirectory($data) | Out-Null
$credential = $null
$createdUser = $null
$bootDir = $null
$owner = $null
$ownerServices = $false

function Wait-JobReceipt($Name, $Path) {
    $deadline = (Get-Date).AddSeconds(150)
    do {
        if (Test-Path -LiteralPath $Path) { return (Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json) }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    $run = Get-ScheduledTaskInfo -TaskName $Name
    $launcherLog=Join-Path $data 'windows-launcher-result.txt'
    $launcherExit=if(Test-Path -LiteralPath $launcherLog){Get-Content -LiteralPath $launcherLog -Raw}else{'missing'}
    $proof.LauncherExit=$launcherExit
    Save-Proof
    throw "The batch job did not complete (task result $($run.LastTaskResult), launcher result $launcherExit)."
}

try {
    $spec = (Get-Content -LiteralPath "$InstallerRoot/wsl/rootfs.json" -Raw | ConvertFrom-Json).architectures.amd64
    $image = Join-Path $lab 'ubuntu.rootfs'
    Invoke-WebRequest -Uri $spec.url -OutFile $image -UseBasicParsing
    if ((Get-FileHash -LiteralPath $image -Algorithm SHA256).Hash -ine $spec.sha256) { throw 'Ubuntu digest mismatch.' }
    $proof.RootfsVerified=$true
    Save-Proof
    $password = ConvertTo-SecureString ('FixtureA1!' + [guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $createdUser = New-LocalUser -Name $user -Password $password
    Add-LocalGroupMember -SID ([Security.Principal.SecurityIdentifier]'S-1-5-32-544') -Member $createdUser
    $guard = Join-Path $lab 'administrator-only'
    [IO.Directory]::CreateDirectory($guard) | Out-Null
    & icacls.exe $guard /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)(F)' '*S-1-5-18:(OI)(CI)(F)' "*$($createdUser.SID.Value):(OI)(CI)(RX)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot set the protected fixture access rules.' }
    & icacls.exe $data /grant "*$($createdUser.SID.Value):(OI)(CI)(M)" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Cannot grant the synthetic user access to its guest data.' }
    $credential = [pscredential]::new("$env:COMPUTERNAME\$user", $password)
    $owner = [pscustomobject]@{ Id=[guid]::NewGuid().ToString(); Sid=$createdUser.SID.Value; Tasks=$names }
    $bootDir = Get-BootDirectory $owner
    [IO.Directory]::CreateDirectory($bootDir) | Out-Null
    [IO.File]::WriteAllText((Join-Path $bootDir 'fixture.json'), (@{ User=$owner.Sid; Data=$data; Image=$image; Guard=$guard } | ConvertTo-Json))
    $probe = @'
param([switch]$Forward, [switch]$AtBoot, [switch]$RestrictedFixture, [string]$CompletionChannel)
$ErrorActionPreference='Stop'
$config=Get-Content -LiteralPath "$PSScriptRoot/fixture.json" -Raw|ConvertFrom-Json
$sid=[Security.Principal.WindowsIdentity]::GetCurrent()
$principal=[Security.Principal.WindowsPrincipal]::new($sid)
$administrator=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$groups = & "$env:SystemRoot/System32/whoami.exe" /groups /fo csv /nh
$integritySid = [regex]::Match(($groups -join ' '), 'S-1-16-(\d+)')
$integrity = if ($integritySid.Success) { [int]$integritySid.Groups[1].Value } else { 0 }
$path=Join-Path $config.Data $(if($Forward){'forward.json'}else{'limited.json'})
$receipt=[ordered]@{ Owner=$sid.User.Value -eq $config.User; SessionZero=(Get-Process -Id $PID).SessionId -eq 0
    Administrator=$administrator; Integrity=$integrity; AtBoot=[bool]$AtBoot; Wsl2=$false; ProtectedWriteDenied=$false; Failure='' }
$wsl="$env:SystemRoot/System32/wsl.exe"
$distro='mcctl-batch-wsl-fixture'
function Run-Wsl([string[]]$Arguments) {
    $ErrorActionPreference='Continue'
    & $wsl @Arguments *> $null
    if($LASTEXITCODE -ne 0){throw "WSL fixture command $($Arguments[0]) returned $LASTEXITCODE."}
}
try {
    if(!$Forward -and $administrator -and !$RestrictedFixture -and $receipt.Owner -and $receipt.SessionZero){
        $system=[Environment]::SystemDirectory
        $ps=Join-Path $system 'WindowsPowerShell/v1.0/powershell.exe'
        $channelName='mcctl-boot-fixture-' + [guid]::NewGuid().ToString('N')
        $acl=[IO.Pipes.PipeSecurity]::new()
        $network=[Security.Principal.SecurityIdentifier]::new('S-1-5-2')
        $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($network,[IO.Pipes.PipeAccessRights]::FullControl,[Security.AccessControl.AccessControlType]::Deny))
        $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($sid.User,[IO.Pipes.PipeAccessRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow))
        $pipe=[IO.Pipes.NamedPipeServerStream]::new($channelName,[IO.Pipes.PipeDirection]::InOut,1,
            [IO.Pipes.PipeTransmissionMode]::Byte,[IO.Pipes.PipeOptions]::Asynchronous,0,0,$acl)
        try {
            $invocation="& '" + $PSCommandPath.Replace("'","''") + "' -AtBoot -RestrictedFixture -CompletionChannel '$channelName'"
            $encoded=[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($invocation))
            $command='"'+$ps+' -NoProfile -NonInteractive -EncodedCommand '+$encoded+'"'
            $launcher=Start-Process -FilePath (Join-Path $system 'runas.exe') -ArgumentList '/trustlevel:0x20000',$command -WindowStyle Hidden -PassThru
            $connected=$pipe.WaitForConnectionAsync()
            if(!$connected.Wait(15000)){
                $code=if($launcher.HasExited){[string]$launcher.ExitCode}else{'running'}
                [IO.File]::WriteAllText((Join-Path $config.Data 'windows-launcher-result.txt'),$code)
                exit 1
            }
            $result=[byte[]]::new(1)
            $read=$pipe.ReadAsync($result,0,1)
            if(!$read.Wait(125000) -or $read.Result -ne 1 -or $result[0] -ne 0){exit 1}
            exit 0
        } finally { $pipe.Dispose() }
    }
    if(!$receipt.Owner -or !$AtBoot -or !$receipt.SessionZero -or $administrator -ne [bool]$Forward){
        throw 'Incorrect Windows owner, privilege, or session.'
    }
    if($RestrictedFixture){
        if($CompletionChannel -cnotmatch '^mcctl-boot-fixture-[0-9a-f]{32}$'){throw 'Unexpected completion channel.'}
        $completion=[IO.Pipes.NamedPipeClientStream]::new('.', $CompletionChannel, [IO.Pipes.PipeDirection]::InOut,
            [IO.Pipes.PipeOptions]::Asynchronous,[Security.Principal.TokenImpersonationLevel]::Identification)
        $completion.Connect(10000)
        $finished=[Threading.ManualResetEventSlim]::new($false)
        $watch=[PowerShell]::Create()
        $null=$watch.AddScript({
            param($Channel,$Finished)
            try { $null=$Channel.ReadByte() }
            finally { if(!$Finished.IsSet){[Environment]::Exit(1)} }
        }).AddArgument($completion).AddArgument($finished).BeginInvoke()
    }
    if(!$Forward){
        try { [IO.File]::WriteAllText((Join-Path $config.Guard 'probe.txt'),'fixture') }
        catch [UnauthorizedAccessException] { $receipt.ProtectedWriteDenied=$true }
        if(!$receipt.ProtectedWriteDenied){throw 'The worker could write to the administrator-only fixture directory.'}
        if(Test-Path "$PSScriptRoot/force-failure") { throw 'Intentional worker failure.' }
        if(Test-Path "$PSScriptRoot/hold"){
            $current=Get-Process -Id $PID
            [IO.File]::WriteAllText((Join-Path $config.Data 'holding.json'),
                (@{P=$PID;Started=$current.StartTime.ToUniversalTime().Ticks}|ConvertTo-Json))
            Start-Sleep -Seconds 90
            exit 0
        }
        if(Test-Path "$PSScriptRoot/cleanup"){
            Run-Wsl @('--unregister',$distro)
        }else{
            Run-Wsl @('--import',$distro,(Join-Path $config.Data 'ubuntu'),$config.Image,'--version','2')
            Run-Wsl @('--distribution',$distro,'--exec','/bin/true')
            $record=Get-ChildItem -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss' |
                Where-Object {$_.GetValue('DistributionName') -ceq $distro}
            $receipt.Wsl2=$record.GetValue('Version') -eq 2
        }
    }
}catch{ $receipt.Failure=$_.Exception.Message }
[IO.File]::WriteAllText($path, ($receipt|ConvertTo-Json))
if($completion){
    $null=$finished.Set()
    $completion.WriteByte([byte][bool]$receipt.Failure)
    $completion.Flush()
    $completion.Dispose()
}
if($receipt.Failure){exit 1}
'@
    [IO.File]::WriteAllText((Join-Path $bootDir 'mcctl-boot.ps1'),$probe)
    Register-BootJob $owner $names[0] $credential
    Register-BootJob $owner $names[1] $credential -Forward
    $proof.BootDefinitions=$true
    $proof.NoCredentialInDefinitions=$true
    foreach($name in $names){
        $task = Get-ScheduledTask -TaskName $name -TaskPath '\'
        if (!(Test-BootJob $owner $task $name)) { $proof.BootDefinitions=$false }
        $xml=Export-ScheduledTask -TaskName $name -TaskPath '\'
        if($xml.Contains($credential.GetNetworkCredential().Password)) { $proof.NoCredentialInDefinitions=$false }
    }
    Save-Proof
    if(!$proof.BootDefinitions -or !$proof.NoCredentialInDefinitions) { throw 'Unexpected task definition or exposed credential.' }
    Start-ScheduledTask -TaskName $names[0] -TaskPath '\'
    $limited = Wait-JobReceipt $names[0] (Join-Path $data 'limited.json')
    $proof.Limited=$limited
    $proof.LimitedBatch=$limited.Owner -and $limited.SessionZero -and !$limited.Administrator -and $limited.AtBoot -and $limited.ProtectedWriteDenied
    $proof.Wsl2InBatch=[bool]$limited.Wsl2
    $ownerServices=$proof.Wsl2InBatch
    Save-Proof
    if (!$proof.LimitedBatch -or !$proof.Wsl2InBatch) { throw "The limited owner task failed: $($limited.Failure)" }
    Start-ScheduledTask -TaskName $names[1] -TaskPath '\'
    $forward = Wait-JobReceipt $names[1] (Join-Path $data 'forward.json')
    $proof.ElevatedBatch=$forward.Owner -and $forward.SessionZero -and $forward.Administrator -and $forward.AtBoot
    Save-Proof
    if (!$proof.ElevatedBatch) { throw "The elevated owner task failed: $($forward.Failure)" }
    [IO.File]::WriteAllText((Join-Path $bootDir 'hold'),'')
    try {
        Start-ScheduledTask -TaskName $names[0] -TaskPath '\'
        $worker=Wait-JobReceipt $names[0] (Join-Path $data 'holding.json')
        Stop-ScheduledTask -TaskName $names[0] -TaskPath '\'
        $deadline=(Get-Date).AddSeconds(12)
        do {
            $process=Get-Process -Id $worker.P -ErrorAction SilentlyContinue
            if(!$process -or $process.StartTime.ToUniversalTime().Ticks -ne $worker.Started){ break }
            Start-Sleep -Milliseconds 500
        } while((Get-Date) -lt $deadline)
        $proof.StopEndsRestrictedChild=!$process -or $process.StartTime.ToUniversalTime().Ticks -ne $worker.Started
        Save-Proof
        if(!$proof.StopEndsRestrictedChild){throw 'The restricted worker survived stopping its task.'}
    } finally { [IO.File]::Delete((Join-Path $bootDir 'hold')) }
    [IO.File]::WriteAllText((Join-Path $bootDir 'force-failure'),'')
    try {
        Remove-Item -LiteralPath (Join-Path $data 'limited.json')
        Start-ScheduledTask -TaskName $names[0] -TaskPath '\'
        $failed=Wait-JobReceipt $names[0] (Join-Path $data 'limited.json')
        $deadline=(Get-Date).AddSeconds(20)
        do {
            $state=(Get-ScheduledTask -TaskName $names[0]).State
            if($state -ne 'Running'){break}
            Start-Sleep -Milliseconds 500
        } while((Get-Date) -lt $deadline)
        $proof.WorkerFailureReported=($failed.Failure -eq 'Intentional worker failure.') -and $state -ne 'Running' -and
            (Get-ScheduledTaskInfo -TaskName $names[0]).LastTaskResult -eq 1
        Save-Proof
        if(!$proof.WorkerFailureReported){throw 'Task Scheduler did not receive a failure.'}
    } finally { [IO.File]::Delete((Join-Path $bootDir 'force-failure')) }
} finally {
    if ($ownerServices) {
        [IO.File]::WriteAllText((Join-Path $bootDir 'cleanup'),'')
        Remove-Item -LiteralPath (Join-Path $data 'limited.json')
        Start-ScheduledTask -TaskName $names[0] -TaskPath '\'
        $removed=Wait-JobReceipt $names[0] (Join-Path $data 'limited.json')
        $proof.Cleanup=!$removed.Failure
        Save-Proof
    }
    if ($owner) { Remove-McctlStartup $owner }
    if ($createdUser) { Remove-LocalUser -SID $createdUser.SID }
    if ($bootDir -and $bootDir -ceq (Get-BootDirectory $owner)) {
        foreach ($name in 'fixture.json','mcctl-boot.ps1','cleanup','force-failure') { [IO.File]::Delete((Join-Path $bootDir $name)) }
        [IO.Directory]::Delete($bootDir)
    }
}
