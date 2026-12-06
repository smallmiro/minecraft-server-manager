#!/usr/bin/env bash
# Invoked in the target distro as root. --check writes only its JSON report to stdout.
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export LC_ALL=C
usage() { echo 'Usage: provision.sh [--check] [--new-distro] --user NAME VERSION|TARBALL' >&2; exit 2; }
check=false
new=false
user=
while (($#)); do
    case $1 in
        --check) check=true ;;
        --new-distro) new=true ;;
        --user) (($# >= 2)) || usage; user=$2; shift ;;
        -*) usage ;;
        *) break ;;
    esac
    shift
done
[[ $# == 1 && -n $user && $user != -* && $user != *:* ]] || usage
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
    ubuntu:jammy|ubuntu:noble|debian:bookworm) ;;
    *) blockers+=('Select an Ubuntu or Debian release supported by Docker Engine and NodeSource Node.js 22 (Ubuntu 22.04/24.04 or Debian 12).');;
esac
if ! command -v apt-get >/dev/null || [[ $arch != amd64 && $arch != arm64 ]]; then
    blockers+=('The installer requires apt and an amd64 or arm64 distribution.')
fi

account=$(getent passwd "$user" || true)
IFS=: read -r account_name _ uid _ _ user_home _ <<< "$account"
if [[ $user == root || $uid == 0 ]]; then
    blockers+=('The default Linux user is root. Choose a distro with a non-root default user.')
elif $new && [[ $user != mcctl ]]; then
    blockers+=('A new distro must use the mcctl account.')
elif [[ -z $account ]]; then
    if $new; then
        changes+=('Create the mcctl user.')
        user_home=/home/mcctl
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
if $new && ! cmp -s "$conf_input" <(with_setting user default mcctl < "$conf_input"); then
    set_default=true
    changes+=('Set mcctl as the default WSL user.')
fi

installed() { [[ $(dpkg-query -W -f='${db:Status-Status}' "$1" 2>/dev/null) == installed ]]; }
need_init=false
if ! installed systemd || ! installed systemd-sysv; then
    need_init=true
    changes+=('Install systemd and its init entry point for WSL boot.')
fi
docker_ready() {
    local version compose
    installed docker-ce || return 1
    version=$(dpkg-query -W -f='${Version}' docker-ce)
    # Check a system-wide plugin; a plugin private to root is unavailable to the mcctl user.
    compose=$(DOCKER_CONFIG=/var/empty docker compose version --short 2>/dev/null) || return 1
    dpkg --compare-versions "${version#*:}" ge 24 && dpkg --compare-versions "${compose#v}" ge 2.20.0
}
need_docker=false
if $desktop || ! docker_ready; then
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
stamp=/var/lib/mcctl-installer/mcctl-tarball
mcctl_version=$(global_version mcctl @minecraft-docker/mcctl || true)
pm2_version=$(global_version pm2 pm2 || true)
npm_packages=()
if [[ -n $tar_digest ]]; then
    if $need_node || [[ -z $mcctl_version || ! -r $stamp || $(cat "$stamp") != "$tar_digest $mcctl_version" ]]; then
        npm_packages+=("$spec")
    fi
elif $need_node || [[ $mcctl_version != "$spec" || -e $stamp ]]; then
    npm_packages+=("$npm_spec")
fi
if ((${#npm_packages[@]})); then changes+=('Install the requested mcctl package globally.'); fi
if [[ ! $pm2_version =~ ^[0-9]+\. ]] || (( ${pm2_version%%.*} < 6 )); then
    npm_packages+=(pm2)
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
if ((${#changes[@]} == 0)); then exit 0; fi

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
            with_setting user default mcctl < "$temp_dir/conf" > "$temp_dir/merged"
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
    if $need_docker || $need_node || $need_build || $need_init; then
        apt-get update
        packages=()
        if $need_docker || $need_node; then
            apt-get -o Dpkg::Options::=--force-confold install -y --no-remove --no-install-recommends ca-certificates curl
            install -d -m 0755 /etc/apt/keyrings
        fi
        if $need_docker; then
            if ! apt-cache madison docker-ce | grep -F 'download.docker.com/linux/' >/dev/null; then
                url="https://download.docker.com/linux/$ID"
                curl -fsSL --retry 3 "$url/gpg" -o "$temp_dir/docker.asc"
                install -m 0644 "$temp_dir/docker.asc" /etc/apt/keyrings/docker.asc
                echo "deb [arch=$arch signed-by=/etc/apt/keyrings/docker.asc] $url $VERSION_CODENAME stable" > /etc/apt/sources.list.d/mcctl-docker.list
            fi
            packages+=(docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin)
            for pkg in "${docker_replacements[@]}"; do packages+=("$pkg-"); done
        fi
        if $need_node; then
            if ! apt-cache madison nodejs | grep -F 'deb.nodesource.com/node_22.x' >/dev/null; then
                curl -fsSL --retry 3 https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key -o "$temp_dir/nodesource.asc"
                install -m 0644 "$temp_dir/nodesource.asc" /etc/apt/keyrings/mcctl-nodesource.asc
                echo "deb [arch=$arch signed-by=/etc/apt/keyrings/mcctl-nodesource.asc] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/mcctl-nodesource.list
            fi
        fi
        if $need_docker || $need_node; then apt-get update; fi
        if $need_node; then
            # Choose 22 even when Ubuntu or another configured repository offers a higher major.
            node_package=$(apt-cache madison nodejs | awk -F'|' '$3 ~ /deb\.nodesource\.com\/node_22\.x/ && !found {gsub(/ /,"",$2); print $2; found=1}')
            [[ -n $node_package ]] || { echo 'NodeSource Node.js 22 package unavailable.' >&2; exit 1; }
            packages+=("nodejs=$node_package")
        fi
        if $need_init; then packages+=(systemd systemd-sysv); fi
        if $need_build; then packages+=(build-essential python3); fi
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
        apt-get -o Dpkg::Options::=--force-confold -o APT::Get::Purge=false -o APT::Get::AutomaticRemove=false \
            "${removal_guard[@]}" install -y --allow-downgrades --no-install-recommends "${packages[@]}"
    fi
    if $need_docker && ! docker_ready; then echo 'Docker Engine or Compose version is unsupported.' >&2; exit 1; fi
    if $join_group; then usermod -aG docker "$user"; fi
    if $enable_docker; then systemctl enable docker; fi
    if ((${#npm_packages[@]})); then
        # Use /usr/bin/node for npm and native build scripts, including on hosts with other Node installs.
        PATH=/usr/bin:/bin:/usr/local/bin /usr/bin/npm install -g --prefix /usr/local "${npm_packages[@]}"
        if [[ -n $tar_digest ]]; then
            mcctl_version=$(global_version mcctl @minecraft-docker/mcctl)
            install -d /var/lib/mcctl-installer
            printf '%s %s\n' "$tar_digest" "$mcctl_version" > "$stamp"
        elif [[ -e $stamp ]]; then
            rm -f -- "$stamp"
        fi
    fi
}
apply_changes </dev/null
