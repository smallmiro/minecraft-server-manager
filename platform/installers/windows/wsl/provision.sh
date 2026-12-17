#!/usr/bin/env bash
# Invoked in the target distro as root. --check writes only its JSON report to stdout.
set -Eeuo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C
usage() { echo 'Usage: provision.sh [--check | --verify-only] [--progress] [--new-distro] --user NAME VERSION|TARBALL' >&2; exit 2; }
check=false
verify_only=false
progress=false
new=false
user=
while (($#)); do
    case $1 in
        --check) check=true ;;
        --verify-only) verify_only=true ;;
        --progress) progress=true ;;
        --new-distro) new=true ;;
        --user) (($# >= 2)) || usage; user=$2; shift ;;
        -*) usage ;;
        *) break ;;
    esac
    shift
done
[[ $# == 1 && -n $user && $user != -* && $user != *:* ]] || usage
if $check && $verify_only; then usage; fi
(( EUID == 0 )) || { echo 'Run the provisioner as root.' >&2; exit 2; }
spec=$1
tar_digest=
if [[ -f $spec ]]; then
    spec=$(realpath -- "$spec")
    checksum=$(sha256sum < "$spec")
    tar_digest=${checksum%% *}
elif [[ $spec =~ ^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]+)?$ ]]; then
    npm_spec="@minecraft-docker/mcctl@$spec"
else
    usage
fi

# Generate the merged contents so the same comparison drives the plan and the write.
# Keep comments, blank lines and unrelated settings as supplied by the owner.
with_setting() {
    awk -v section="$1" -v key="$2" -v value="$3" '
        function finish() {
            if (inside && !seen_key) print key "=" value
        }
        /^[[:space:]]*\[/ {
            finish()
            name = $0
            sub(/^[[:space:]]*\[/, "", name)
            sub(/\].*$/, "", name)
            inside = tolower(name) == section
            if (inside) { seen_section = 1; seen_key = 0 }
        }
        inside && index($0, "=") {
            split($0, fields, "=")
            gsub(/[[:space:]]/, "", fields[1])
            if (tolower(fields[1]) == key) {
                seen_key = 1
                current = $0
                sub(/^[^=]*=[[:space:]]*/, "", current)
                sub(/[[:space:]]*([#;].*)?$/, "", current)
                if (current != value) sub(/=[[:space:]]*[^#;[:space:]]*/, "=" value)
            }
        }
        { print }
        END {
            finish()
            if (!seen_section) { print "[" section "]"; print key "=" value }
        }'
}

conf=/etc/wsl.conf
conf_input=/dev/null
[[ ! -e $conf ]] || conf_input=$conf
blockers=()
warnings=()
changes=()
kernel=$(uname -r)
case ${kernel,,} in
    *microsoft-standard*|*wsl2*) ;;
    *microsoft*) blockers+=('WSL 1 is unsupported. Convert the distro to WSL 2.');;
esac

ID=''
VERSION_CODENAME=''
# shellcheck disable=SC1091
[[ ! -r /etc/os-release ]] || source /etc/os-release
arch=$(dpkg --print-architecture 2>/dev/null || true)
case "${ID:-}:${VERSION_CODENAME:-}" in
    ubuntu:jammy|ubuntu:noble|ubuntu:resolute|debian:bookworm) ;;
    *) blockers+=('Select an Ubuntu or Debian release supported by Docker Engine and NodeSource Node.js 22 (Ubuntu 22.04/24.04/26.04 or Debian 12).');;
esac
if ! command -v apt-get >/dev/null || [[ $arch != amd64 && $arch != arm64 ]]; then
    blockers+=('The installer requires apt and an amd64 or arm64 distribution.')
fi

account=$(getent passwd "$user" || true)
IFS=: read -r account_name _ uid _ _ user_home user_shell <<< "$account"
if [[ $user == root || $uid == 0 ]]; then
    blockers+=('The default Linux user is root. Choose a distro with a non-root default user.')
elif $new && [[ ! $user =~ ^[a-z_][a-z0-9_-]{0,31}$ ]]; then
    blockers+=('Use a valid non-root Linux username for the new distro.')
elif $new && [[ -n $account ]] && { ((uid < 1000 || uid == 65534)) ||
    [[ $user_home != "/home/$user" || $user_shell != /bin/bash ]]; }; then
    blockers+=('Choose a login username instead of a Linux system account for the new distro.')
elif [[ -z $account ]]; then
    if $new; then
        changes+=('Create the selected Linux user.')
        user_home=/home/$user
    else
        blockers+=('The specified default Linux user does not exist.')
    fi
elif [[ $account_name != "$user" ]]; then
    blockers+=('Specify the default Linux username.')
fi
# /mnt/wsl/docker-desktop itself is shared with distros that have integration disabled.
desktop=false
for path in /usr/bin/docker /usr/local/bin/docker /var/run/docker.sock; do
    target=$(readlink -- "$path" || true)
    resolved=$(readlink -f -- "$path" || true)
    mount=$(findmnt -rn -o SOURCE -T "$path" 2>/dev/null || true)
    case "$target $resolved $mount" in *docker-desktop*) desktop=true;; esac
done
if $desktop; then
    blockers+=('Docker Desktop WSL integration is enabled: turn off integration for this distro in Docker Desktop, or choose a new distro.')
fi

existing=false
if [[ -n $user_home ]]; then
    data_root=${MCCTL_ROOT:-"$user_home/minecraft-servers"}
    if [[ -e $user_home/minecraft-servers || -e $data_root ]]; then existing=true; fi
    if [[ -d $user_home/.nvm ]]; then
        warnings+=("Interactive shells may use nvm's Node instead of Node 22, causing a better-sqlite3 native module mismatch.")
    fi
fi

set_systemd=false
set_default=false
if ! cmp -s "$conf_input" <(with_setting boot systemd true < "$conf_input"); then
    set_systemd=true
    changes+=('Enable systemd in /etc/wsl.conf.')
    warnings+=('The distro restarts and its open shells close.')
fi
if $new && ! cmp -s "$conf_input" <(with_setting user default "$user" < "$conf_input"); then
    set_default=true
    changes+=('Set the selected account as the default WSL user.')
fi

installed() { [[ $(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null) == installed ]]; }
need_init=false
if ! installed systemd || ! installed systemd-sysv; then
    need_init=true
    changes+=('Install systemd and its init entry point for WSL boot.')
fi
engine_ready() {
    local version
    installed docker-ce || return 1
    version=$(dpkg-query -W -f='${Version}' docker-ce)
    dpkg --compare-versions "${version#*:}" ge 24
}
compose_ready() {
    local version
    # Check a system-wide plugin; a plugin private to root is unavailable to the mcctl user.
    version=$(DOCKER_CONFIG=/var/empty docker compose version --short 2>/dev/null) || return 1
    dpkg --compare-versions "${version#v}" ge 2.20.0
}
docker_cli_ready() { installed docker-ce-cli && docker --version >/dev/null 2>&1; }
containerd_ready() { installed containerd.io && containerd --version >/dev/null 2>&1; }
buildx_ready() { DOCKER_CONFIG=/var/empty docker buildx version >/dev/null 2>&1; }
docker_packages=()
docker_components=()
if ! engine_ready; then docker_packages+=(docker-ce); docker_components+=(docker-engine); fi
if ! docker_cli_ready; then docker_packages+=(docker-ce-cli); docker_components+=(docker-cli); fi
if ! containerd_ready; then docker_packages+=(containerd.io); docker_components+=(containerd); fi
if ! buildx_ready; then docker_packages+=(docker-buildx-plugin); docker_components+=(docker-buildx); fi
if ! compose_ready; then docker_packages+=(docker-compose-plugin); docker_components+=(docker-compose); fi
need_docker=false
if $desktop || ((${#docker_packages[@]})); then
    need_docker=true
    changes+=("Install Docker Engine and the Compose plugin from Docker's apt repository.")
fi
join_group=false
if ! id -nG "$user" 2>/dev/null | tr ' ' '\n' | grep -Fx docker >/dev/null; then
    join_group=true
    changes+=('Add the user to the docker group.')
fi
enable_docker=false
if [[ $(cat /proc/1/comm) == systemd ]] && ! systemctl is-enabled --quiet docker; then
    enable_docker=true
    changes+=('Enable the Docker systemd service.')
fi
need_node=false
if [[ ! -x /usr/bin/npm || $(/usr/bin/node --version 2>/dev/null || true) != v22.* ]]; then
    need_node=true
    changes+=('Install system Node.js 22 and npm from NodeSource.')
fi
need_build=false
if ! installed build-essential || ! installed python3; then
    need_build=true
    changes+=('Install build-essential and python3 for native Node modules.')
fi
tools_packages=()
for pkg in ca-certificates curl; do
    if ! installed "$pkg"; then tools_packages+=("$pkg"); fi
done
if ((${#tools_packages[@]})); then
    changes+=('Install missing CA certificates and HTTP download tools.')
fi

# Record only installed replacements disclosed in this plan, including their architecture.
allowed_removals=()
docker_replacements=()
if $need_docker; then
    # Docker's apt packages replace the distribution engine, CLI and low-level runtimes.
    # containerd.io provides containerd and runc, so their clients can usually stay.
    check_dependents=()
    for pkg in docker.io docker-cli docker-doc docker-compose docker-compose-v2 docker-buildx podman-docker containerd runc; do
        if installed "$pkg"; then
            docker_replacements+=("$pkg")
            allowed_removals+=("$(dpkg-query -W -f='${Package}:${Architecture}' "$pkg")")
            case $pkg in containerd|runc) ;; *) check_dependents+=("$pkg");; esac
        fi
    done
    if ((${#docker_replacements[@]})); then
        changes+=("Remove these installed packages during the Docker CE migration: ${docker_replacements[*]}.")
        warnings+=('Replacing the Docker runtime can stop existing containers and interrupt workloads. Schedule downtime or choose a new distro.')
    fi
    if ((${#check_dependents[@]})); then
        # Simulations read the installed package database without creating apt caches.
        if preview=$(apt-get -s -o Dir::Log::Planner= -o Dir::Cache::pkgcache= -o Dir::Cache::srcpkgcache= -o APT::Get::AutomaticRemove=false remove "${check_dependents[@]}" 2>/dev/null); then
            while read -r pkg; do
                if [[ " ${docker_replacements[*]} " != *" $pkg "* ]]; then
                    blockers+=("Removing the distro Docker packages would also remove $pkg. Migrate that dependent package manually or choose a new distro.")
                fi
            done < <(awk '$1 == "Remv" {print $2}' <<<"$preview")
        else
            blockers+=('Apt cannot resolve the existing Docker packages. Repair the distro package dependencies or choose a new distro.')
        fi
    fi
fi
if $need_node; then
    # NodeSource bundles npm and replaces the distribution-specific Node libraries.
    node_replacements=()
    for pkg in npm nodejs-dev nodejs-doc nodejs-legacy libnode-dev libnode72 libnode108 libnode109 node-acorn; do
        if installed "$pkg"; then
            node_replacements+=("$pkg")
            allowed_removals+=("$(dpkg-query -W -f='${Package}:${Architecture}' "$pkg")")
        fi
    done
    if ((${#node_replacements[@]})); then
        changes+=("Apt may remove these installed Node packages when switching to NodeSource: ${node_replacements[*]}.")
    fi
fi

# Read package metadata without invoking npm or PM2, which create logs and user state.
global_version() {
    local bin package
    bin=$(command -v "$1") || return 1
    bin=$(realpath "$bin") || return 1
    package=$(dirname "$(dirname "$bin")")/package.json
    /usr/bin/node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1])); if (p.name !== process.argv[2]) process.exit(1); console.log(p.version)' "$package" "$2" 2>/dev/null
}
as_managed_user() {
    local group
    group=$(id -g "$user") || return 1
    # Switch for read-only probes without opening a PAM session.
    setpriv --reuid="$user" --regid="$group" --init-groups --reset-env -- "$@"
}
sqlite_ready() {
    local cli
    cli=$(command -v mcctl) || return 1
    as_managed_user /usr/bin/node -e '
        const { createRequire } = require("node:module");
        const { realpathSync } = require("node:fs");
        const Database = createRequire(realpathSync(process.argv[1]))("better-sqlite3");
        const db = new Database(":memory:");
        try {
          if (db.prepare("SELECT 1 AS ok").get().ok !== 1) process.exitCode = 1;
        } finally {
          db.close();
        }' "$cli"
}
managed_sqlite_directory() {
    local cli
    cli=$(command -v mcctl) || return 1
    as_managed_user /usr/bin/node -e '
        const { createRequire } = require("node:module");
        const { realpathSync } = require("node:fs");
        const { dirname, join } = require("node:path");
        const entry = realpathSync(process.argv[1]);
        const root = dirname(dirname(entry));
        const target = dirname(realpathSync(createRequire(entry).resolve("better-sqlite3/package.json")));
        if (root !== "/usr/local/lib/node_modules/@minecraft-docker/mcctl" ||
            target !== join(root, "node_modules", "better-sqlite3")) process.exit(1);
        process.stdout.write(target);' "$cli"
}
stamp=/var/lib/mcctl-installer/mcctl-tarball
mcctl_version=$(global_version mcctl @minecraft-docker/mcctl || true)
pm2_version=$(global_version pm2 pm2 || true)
install_mcctl=false
install_pm2=false
if [[ -n $tar_digest ]]; then
    mcctl_target=$spec
    if $need_node || [[ -z $mcctl_version || ! -r $stamp || $(cat "$stamp") != "$tar_digest $mcctl_version" ]]; then
        install_mcctl=true
    fi
else
    mcctl_target=$npm_spec
    if $need_node || [[ $mcctl_version != "$spec" || -e $stamp ]]; then install_mcctl=true; fi
fi
if $install_mcctl; then changes+=('Install the requested mcctl package globally.'); fi
repair_sqlite=false
if ! $install_mcctl && ! sqlite_ready >/dev/null 2>&1; then
    repair_sqlite=true
    changes+=('Repair the native SQLite dependency for the installed mcctl package.')
fi
if [[ ! $pm2_version =~ ^[0-9]+\. ]] || (( ${pm2_version%%.*} < 6 )); then
    install_pm2=true
    changes+=('Install PM2 globally.')
fi

# Variable portions of report strings are Debian package names.
json_array() {
    local item comma=
    printf '['
    for item in "$@"; do printf '%s"%s"' "$comma" "$item"; comma=,; done
    printf ']'
}
if $check; then
    printf '{"blockers":'; json_array "${blockers[@]}"
    printf ',"warnings":'; json_array "${warnings[@]}"
    printf ',"changes":'; json_array "${changes[@]}"
    printf ',"existingInstall":%s}\n' "$existing"
    exit 0
fi
if ((${#blockers[@]})); then printf '%s\n' "${blockers[@]}" >&2; exit 1; fi

# This protocol contains only installer-defined statuses and component names.
# npm diagnostics are reduced to a component name and an approved failure code.
report_progress() {
    $progress || return 0
    local state=$1 component
    shift
    for component in "$@"; do
        printf 'MCCTL_PROVISION\t%s\t%s\n' "$state" "$component" >&3
    done
}
active_components=()
exec 3>&1
start_progress() {
    active_components=("$@")
    report_progress installing "$@"
}
finish_progress() {
    report_progress verified "${active_components[@]}"
    active_components=()
}

run_npm_component() {
    local diagnostics=$1 component=$2 status code
    shift 2
    start_progress "$component"
    # Read the structured error without showing registry URLs, credentials,
    # filesystem paths, or package scripts in Windows output and logs.
    if PATH=/usr/bin:/bin:/usr/local/bin /usr/bin/npm --json --color=false --logs-max=0 "$@" >"$diagnostics" 2>"$diagnostics.stderr"; then
        return 0
    else
        status=$?
    fi
    code=$(head -c 65536 "$diagnostics" | /usr/bin/node -e '
        const [component, errorFile] = process.argv.slice(1);
        const fs = require("node:fs");
        let error = {};
        try { error = JSON.parse(fs.readFileSync(0, "utf8")).error ?? {}; } catch {}
        function sqliteBuildFailed() {
            const fd = fs.openSync(errorFile, "r");
            try {
                const bytes = Buffer.alloc(65536);
                const size = fs.readSync(fd, bytes, 0, bytes.length, null);
                const diagnostic = bytes.toString("utf8", 0, size);
                return /^npm (?:error|ERR!) path .*\/node_modules\/better-sqlite3(?:\/|\r?$)/m.test(diagnostic);
            } finally { fs.closeSync(fd); }
        }
        let result = component === "sqlite" ? "npm-sqlite" : "npm-install";
        switch (error.code) {
            case "E404": case "ETARGET": case "E401": case "E403":
                result = "npm-unavailable";
                break;
            case "ENOTFOUND": case "EAI_AGAIN": case "EAI_FAIL": case "ECONNREFUSED": case "ECONNRESET":
            case "ETIMEDOUT": case "ERR_SOCKET_TIMEOUT": case "EHOSTUNREACH": case "ENETUNREACH":
            case "E502": case "E503": case "E504":
                result = "npm-network";
                break;
            case "CERT_HAS_EXPIRED": case "SELF_SIGNED_CERT_IN_CHAIN": case "DEPTH_ZERO_SELF_SIGNED_CERT":
            case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY": case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
            case "ERR_TLS_CERT_ALTNAME_INVALID":
                result = "npm-tls";
                break;
            default:
                if (result === "npm-install" && sqliteBuildFailed()) result = "npm-sqlite";
        }
        process.stdout.write(result);
    ' "$component" "$diagnostics.stderr") || code=npm-install
    if $progress; then printf 'MCCTL_NPM_FAILURE\t%s\t%s\n' "$component" "$code" >&3; fi
    report_progress failed "$component"
    active_components=()
    printf 'npm could not complete %s (%s).\n' "$component" "$code" >&2
    return "$status"
}
trap 'report_progress failed "${active_components[@]}"' ERR

installed_state() {
    if "$1"; then printf verified; else printf reused; fi
}
verify_component() {
    local state=$1 component=$2
    shift 2
    if ! "$@" >/dev/null; then
        report_progress failed "$component"
        printf 'Could not verify %s.\n' "$component" >&2
        return 1
    fi
    report_progress "$state" "$component"
}
node_ready() { [[ $(/usr/bin/node --version 2>/dev/null) == v22.* ]]; }
pm2_ready() {
    local version
    version=$(global_version pm2 pm2) || return 1
    [[ $version =~ ^[0-9]+\. ]] && (( ${version%%.*} >= 6 )) &&
        as_managed_user /usr/bin/node --check "$(command -v pm2)"
}
mcctl_ready() {
    local version
    version=$(global_version mcctl @minecraft-docker/mcctl) || return 1
    if [[ -n $tar_digest ]]; then
        [[ -r $stamp && $(cat "$stamp") == "$tar_digest $version" ]] || return 1
    else
        [[ $version == "$spec" ]] || return 1
    fi
    [[ $(as_managed_user mcctl --version) == "mcctl version $version" ]]
}
verify_docker_component() {
    local component=$1 state=reused
    shift
    if [[ " ${docker_components[*]} " == *" $component "* ]]; then state=verified; fi
    verify_component "$state" "$component" "$@"
}
verify_dependencies() {
    local state pkg
    for pkg in ca-certificates curl; do
        state=reused
        if [[ " ${tools_packages[*]} " == *" $pkg "* ]]; then state=verified; fi
        verify_component "$state" "$pkg" installed "$pkg"
    done
    verify_component "$(installed_state "$need_init")" systemd systemctl --version
    verify_docker_component docker-engine engine_ready
    verify_docker_component docker-cli docker_cli_ready
    verify_docker_component containerd containerd_ready
    verify_docker_component docker-buildx buildx_ready
    verify_docker_component docker-compose compose_ready
    state=$(installed_state "$need_node")
    verify_component "$state" nodejs node_ready
    verify_component "$state" npm /usr/bin/npm --version
    state=$(installed_state "$need_build")
    verify_component "$state" build-essential installed build-essential
    verify_component "$state" python3 python3 --version
    verify_component "$(installed_state "$install_pm2")" pm2 pm2_ready
    state=$(installed_state "$install_mcctl")
    verify_component "$state" mcctl mcctl_ready
    if $repair_sqlite; then state=verified; fi
    verify_component "$state" sqlite sqlite_ready
}

if $verify_only; then
    if ((${#changes[@]})); then
        echo 'Dependencies changed after preflight. Review the provisioning plan again.' >&2
        exit 1
    fi
    verify_dependencies
    exit 0
fi
if ((${#changes[@]} == 0)); then
    if $progress; then verify_dependencies; fi
    exit 0
fi

# The Windows installer streams this script via bash -s. Keep apt, dpkg and npm
# away from the script stream and retain existing package configuration files.
apply_changes() {
    temp_dir=$(mktemp -d /tmp/mcctl-provision.XXXXXXXX)
    trap 'rm -rf -- "$temp_dir"' EXIT
    if $set_systemd || $set_default; then
        cat "$conf_input" > "$temp_dir/conf"
        if $set_systemd; then
            with_setting boot systemd true < "$temp_dir/conf" > "$temp_dir/merged"
            mv "$temp_dir/merged" "$temp_dir/conf"
        fi
        if $set_default; then
            with_setting user default "$user" < "$temp_dir/conf" > "$temp_dir/merged"
            mv "$temp_dir/merged" "$temp_dir/conf"
        fi
        # Atomic replacement in the same filesystem, preserving ownership, mode and symlinks.
        destination=$(realpath -m "$conf")
        temporary=$(mktemp "$(dirname "$destination")/.wsl.conf.XXXXXX")
        trap 'rm -f -- "$temporary"; rm -rf -- "$temp_dir"' EXIT
        cat "$temp_dir/conf" > "$temporary"
        if [[ -e $conf ]]; then
            chown --reference="$conf" "$temporary"
            chmod --reference="$conf" "$temporary"
        else
            chmod 0644 "$temporary"
        fi
        mv -fT "$temporary" "$destination"
    fi
    if $new && [[ -z $account ]]; then useradd --create-home --shell /bin/bash "$user"; fi

    export DEBIAN_FRONTEND=noninteractive
    if $need_docker || $need_node || $need_build || $need_init || ((${#tools_packages[@]})); then
        start_progress package-index
        apt-get -o APT::Update::Error-Mode=any update
        finish_progress
        packages=()
        package_components=()
        if ((${#tools_packages[@]})); then
            start_progress "${tools_packages[@]}"
            apt-get -o Dpkg::Options::=--force-confold install -y --no-remove --no-install-recommends "${tools_packages[@]}"
            active_components=()
        fi
        if $need_docker || $need_node; then install -d -m 0755 /etc/apt/keyrings; fi
        if $need_docker; then
            if ! apt-cache madison docker-ce | grep -F 'download.docker.com/linux/' >/dev/null; then
                start_progress docker-repository
                url="https://download.docker.com/linux/$ID"
                curl -fsSL --retry 3 "$url/gpg" -o "$temp_dir/docker.asc"
                install -m 0644 "$temp_dir/docker.asc" /etc/apt/keyrings/docker.asc
                echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.asc] $url $VERSION_CODENAME stable" > /etc/apt/sources.list.d/mcctl-docker.list
                finish_progress
            fi
            packages+=("${docker_packages[@]}")
            package_components+=("${docker_components[@]}")
            for pkg in "${docker_replacements[@]}"; do packages+=("$pkg-"); done
        fi
        if $need_node; then
            if ! apt-cache madison nodejs | grep -F 'deb.nodesource.com/node_22.x' >/dev/null; then
                start_progress nodejs-repository
                curl -fsSL --retry 3 https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o "$temp_dir/nodesource.asc"
                install -m 0644 "$temp_dir/nodesource.asc" /etc/apt/keyrings/mcctl-nodesource.asc
                echo "deb [arch=$arch signed-by=/etc/apt/keyrings/mcctl-nodesource.asc] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/mcctl-nodesource.list
                finish_progress
            fi
        fi
        if $need_docker || $need_node; then
            start_progress package-index
            apt-get -o APT::Update::Error-Mode=any update
            finish_progress
        fi
        if $need_node; then
            # Choose 22 even when Ubuntu or another configured repository offers a higher major.
            node_package=$(apt-cache madison nodejs | awk -F'|' '$3 ~ /deb\.nodesource\.com\/node_22\.x/ && !found {gsub(/ /,"",$2); print $2; found=1}')
            if [[ -z $node_package ]]; then
                report_progress failed nodejs
                echo 'NodeSource Node.js 22 package unavailable.' >&2
                exit 1
            fi
            packages+=("nodejs=$node_package")
            package_components+=(nodejs npm)
        fi
        if $need_init; then
            packages+=(systemd systemd-sysv)
            package_components+=(systemd)
        fi
        if $need_build; then
            packages+=(build-essential python3)
            package_components+=(build-essential python3)
        fi
        removal_guard=(--no-remove)
        if ((${#allowed_removals[@]})); then
            # APT hook protocol v3 exposes the resolver's actual transaction under the apt lock.
            # Abort before dpkg touches a package if a dependent or another architecture would be lost.
            guard="$temp_dir/check-removals"
            export MCCTL_ALLOWED_APT_REMOVALS=" ${allowed_removals[*]} "
            cat >"$guard" <<'HOOK'
#!/usr/bin/awk -f
NR == 1 {
    if ($0 != "VERSION 3") { print "Unsupported apt hook protocol" > "/dev/stderr"; failed=1 }
    next
}
!actions { if ($0 == "") actions=1; next }
$NF == "**REMOVE**" && !index(ENVIRON["MCCTL_ALLOWED_APT_REMOVALS"], " " $1 ":" $3 " ") {
    print "Apt would remove unapproved package " $1 ":" $3 ". Migrate it manually or choose a new distro." > "/dev/stderr"
    failed=1
}
END { if (!actions || failed) exit 1 }
HOOK
            chmod 0700 "$guard"
            removal_guard=(-o "DPkg::Pre-Install-Pkgs::=$guard" -o "DPkg::Tools::Options::$guard::Version=3")
        fi
        if ((${#packages[@]})); then
            start_progress "${package_components[@]}"
            apt-get -o Dpkg::Options::=--force-confold -o APT::Get::Purge=false -o APT::Get::AutomaticRemove=false \
                "${removal_guard[@]}" install -y --allow-downgrades --no-install-recommends "${packages[@]}"
            active_components=()
        fi
    fi
    if $join_group; then usermod -aG docker "$user"; fi
    if $enable_docker; then
        start_progress docker-service
        systemctl enable docker
        active_components=()
    fi
    if $install_mcctl; then
        run_npm_component "$temp_dir/npm-result.json" mcctl install -g --prefix /usr/local "$mcctl_target"
        if [[ -n $tar_digest ]]; then
            mcctl_version=$(global_version mcctl @minecraft-docker/mcctl)
            install -d /var/lib/mcctl-installer
            printf '%s %s\n' "$tar_digest" "$mcctl_version" > "$stamp"
        elif [[ -e $stamp ]]; then
            rm -f -- "$stamp"
        fi
        active_components=()
    fi
    if $install_pm2; then
        run_npm_component "$temp_dir/npm-result.json" pm2 install -g --prefix /usr/local pm2
        active_components=()
    fi
    if $repair_sqlite; then
        if ! directory=$(managed_sqlite_directory); then
            report_progress failed sqlite
            echo 'Reinstall the managed mcctl package before repairing its SQLite dependency.' >&2
            return 1
        fi
        run_npm_component "$temp_dir/npm-result.json" sqlite --prefix "$directory" run install
        active_components=()
    fi
}
if $progress; then
    # Preserve ERR/errexit while redirecting child diagnostics separately.
    apply_changes </dev/null >&2
else
    apply_changes </dev/null
fi
active_components=()
verify_dependencies
