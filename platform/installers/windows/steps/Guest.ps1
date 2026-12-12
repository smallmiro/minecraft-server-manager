function Get-GuestFileStamp($Context, [ValidateSet('Cli','Unit')]$Kind) {
    $path = if ($Kind -eq 'Cli') { '/usr/local/lib/node_modules/@minecraft-docker/mcctl/package.json' }
        else { "/etc/systemd/system/pm2-$($Context.State.LinuxUser).service" }
    # Record identity and content. A reinstall can have exactly the same version.
    $probe = 'if [ -e "$1" ] || [ -L "$1" ]; then stat -c "%d:%i:%Z" -- "$1"; sha256sum -- "$1"; fi'
    return Invoke-Linux $Context @('bash','-ec',$probe,'--',$path) -User root
}

function Get-GuestApps($Context) {
    # Filter in the guest. PM2 environments can contain secrets and both NAME and name,
    # which Windows PowerShell 5.1 cannot load into its case-insensitive dictionaries.
    $filter = 'const apps = JSON.parse(require("fs").readFileSync(0, "utf8"));
        console.log(JSON.stringify(apps.map(({name, pm2_env: e}) =>
            ({name, pm2_env: {created_at:e.created_at, pm_cwd:e.pm_cwd}}))))'
    # On first use the PM2 daemon prints a banner on stdout unless silenced.
    $json = Invoke-Linux $Context @('bash','-o','pipefail','-c','pm2 --silent "$1" | node -e "$2"','--','jlist',$filter)
    if (!$json.TrimStart().StartsWith('[')) { throw 'Cannot inspect PM2 applications.' }
    foreach ($app in ($json | ConvertFrom-Json -ErrorAction Stop)) {
        if ($app) { [pscustomobject]@{ Name=$app.name; Created=$app.pm2_env.created_at; Root=$app.pm2_env.pm_cwd } }
    }
}

function Initialize-GuestRecord($Context) {
    $state = $Context.State
    if ($state.Mode -ne 'existing' -or $state.Guest -or $state.Completed -contains 'Provision') { return }
    $unit = Get-GuestFileStamp $Context Unit
    $cli = Get-GuestFileStamp $Context Cli
    $hasPM2 = Invoke-Linux $Context @('bash','-c','command -v pm2 >/dev/null') -AllowFailure
    $apps = @()
    if ($hasPM2.ExitCode -eq 0) { $apps = @(Get-GuestApps $Context | ForEach-Object { $_.Name }) }
    $record = [pscustomobject]@{
        ExistingCli=[bool]$cli; ExistingUnit=[bool]$unit; ExistingApps=$apps
        Cli=$null; Unit=$null; Apps=@(); Captured=$false
    }
    $state | Add-Member NoteProperty Guest $record
    Save-InstallState $Context
}

function Save-GuestServices($Context) {
    $state = $Context.State
    $record = $state.Guest
    if (!$record -or $record.Captured -or $state.Mode -ne 'existing' -or $state.Completed -contains 'Services') { return }
    if (!$record.ExistingUnit) { $record.Unit = Get-GuestFileStamp $Context Unit }
    $record.Apps = @(Get-GuestApps $Context | Where-Object {
        $_.Name -in 'mcctl-api','mcctl-console' -and $_.Root -ceq $state.LinuxRoot -and
        $_.Created -and $_.Name -notin $record.ExistingApps
    })
    $record.Captured = $true
    Save-InstallState $Context
}
