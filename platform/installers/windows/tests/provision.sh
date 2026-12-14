#!/usr/bin/env bash
# Run on the Docker host. All fixture writes and package installs run in a throwaway distro.
set -euo pipefail
case_name=${1:?Expected new, existing, blockers or migration}
installer=$(cd "$(dirname "$0")/.." && pwd)
image=ubuntu:24.04
if [[ $case_name == new ]]; then image=ubuntu:26.04; fi
container=$(docker run -d "$image" sleep infinity)
trap 'docker rm -f "$container" >/dev/null' EXIT
docker cp "$installer/wsl" "$container:/test"
run() { docker exec "$container" "$@"; }
case "$case_name" in
    new) user=builder; flags=(--new-distro) ;;
    existing|blockers|migration) user=alex; flags=() ;;
    *) exit 2 ;;
esac
version=3.1.1  # published fixture, independent of the version being developed
provision() {
    run bash -o pipefail -c 'cat /test/provision.sh | bash -s -- "$@"' bash "$@"
}
check() { provision --check "${flags[@]}" --user "$user" "${1:-$version}"; }
apply() { provision "${flags[@]}" --user "$user" "${1:-$version}"; }
snapshot() {
    run bash -o pipefail -c "find /usr /etc /root /home /var /opt /tmp -xdev -printf '%p %T@ %s\\n' | LC_ALL=C sort | sha256sum"
}

if [[ $case_name == blockers ]]; then
    run mkdir -p /mnt/wsl/docker-desktop/cli-tools/usr/bin
    run ln -s /mnt/wsl/docker-desktop/cli-tools/usr/bin/docker /usr/bin/docker
    user=root
    before=$(snapshot)
    check | jq -e '(.blockers | any(test("root"))) and (.blockers | any(contains("turn off integration for this distro in Docker Desktop, or choose a new distro")))'
    if apply; then echo 'Provisioning accepted blockers' >&2; exit 1; fi
    [[ $before == "$(snapshot)" ]]
    run useradd -m alex
    user=alex
    run rm /usr/bin/docker
    # The shared mount also exists in distros where integration is switched off.
    check | jq -e '.blockers == []'
    run bash -c 'printf "#!/bin/sh\necho 4.4.0-19041-Microsoft\n" >/usr/local/bin/uname && chmod +x /usr/local/bin/uname'
    check | jq -e '.blockers | any(test("WSL 1"))'
    run bash -c 'echo ID=arch > /etc/os-release'
    check | jq -e '.blockers | any(test("Ubuntu|Debian"))'
    exit
fi

if [[ $case_name == migration ]]; then
    run useradd -m alex
    run apt-get -qq update
    run env DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends docker.io containerd runc
    run bash -c 'mkdir -p /var/lib/docker/volumes/example/_data && echo keep >/var/lib/docker/volumes/example/_data/world'
    before=$(snapshot)
    check | jq -e '.blockers == [] and ([.changes[]] | join(" ") | contains("docker.io") and contains("containerd") and contains("runc")) and (.warnings | any(test("interrupt|stop"; "i") and test("container"; "i")))'
    [[ $before == "$(snapshot)" ]]

    # Model a user's installed workload with real Debian package relationships.
    run mkdir -p /tmp/dependent/DEBIAN
    install_consumer() {
        run bash -c 'printf "%s\n" "Package: mcctl-test-consumer" "Version: 1" "Architecture: all" "Maintainer: Test <test@example.org>" "$1" "Description: Installed workload" > /tmp/dependent/DEBIAN/control
            dpkg-deb --build /tmp/dependent /tmp/consumer.deb && dpkg -i /tmp/consumer.deb' bash "$1"
    }
    install_consumer 'Depends: docker.io'
    check | jq -e '.blockers | any(contains("mcctl-test-consumer"))'
    if apply; then echo 'Provisioning removed a Docker-dependent workload' >&2; exit 1; fi
    run dpkg-query -s mcctl-test-consumer | grep -Fx 'Status: install ok installed'
    run dpkg -r mcctl-test-consumer

    # This conflict only becomes visible once the official Docker repository is added.
    install_consumer 'Conflicts: docker-ce'
    if output=$(apply 2>&1); then echo 'Unexpected package removal accepted' >&2; exit 1; fi
    if ! grep -F 'Apt would remove unapproved package mcctl-test-consumer' <<<"$output"; then
        printf '%s\n' "$output" >&2
        exit 1
    fi
    for pkg in mcctl-test-consumer docker.io containerd runc; do
        run dpkg-query -s "$pkg" | grep -Fx 'Status: install ok installed'
    done
    run dpkg -r mcctl-test-consumer

    apply
    run dpkg-query -s docker-ce | grep -Fx 'Status: install ok installed'
    run docker compose version --short
    run grep -Fx keep /var/lib/docker/volumes/example/_data/world
    check | jq -e '.blockers == [] and .changes == []'
    exit
fi

if [[ $case_name == existing ]]; then
    run useradd -m alex
    run apt-get -qq update
    run env DEBIAN_FRONTEND=noninteractive apt-get -qq install -y --no-install-recommends nodejs
    run bash -c 'mkdir -p /home/alex/.nvm /srv/mcctl-data && echo precious > /srv/mcctl-data/world'
    run bash -c 'printf "[boot]\ncommand=echo keep\nsystemd=false\n[automount]\nenabled=false\n[user]\ndefault=alex\n" >/etc/wsl.conf'
    before=$(snapshot)
    check | jq -e '.existingInstall == false and .blockers == [] and (.warnings | any(test("nvm"))) and (.warnings | any(test("shell"))) and (.changes | any(test("Node.js 22")))'
    run env MCCTL_ROOT=/srv/mcctl-data bash /test/provision.sh --check --user alex "$version" | jq -e '.existingInstall'
    docker exec -w /srv -e MCCTL_ROOT=mcctl-data "$container" bash /test/provision.sh --check --user alex "$version" | jq -e '.existingInstall'
    [[ $before == "$(snapshot)" ]]
    run mkdir /home/alex/minecraft-servers
    check | jq -e '.existingInstall'
else
    before=$(snapshot)
    check | jq -e '.existingInstall == false and .blockers == [] and (.changes | length > 0)'
    [[ $before == "$(snapshot)" ]]
fi
if [[ $case_name == new ]]; then
    provision --check --new-distro --user daemon "$version" | jq -e '.blockers | any(test("system account"))'
    run bash -c 'printf "%s\n" "APT::Update::Pre-Invoke { \"false\"; };" >/etc/apt/apt.conf.d/99-mcctl-test'
    if failure=$(provision --progress "${flags[@]}" --user "$user" "$version" 2>&1); then
        echo 'Package index failure was ignored' >&2
        exit 1
    fi
    grep -Fx $'MCCTL_PROVISION\tfailed\tpackage-index' <<<"$failure"
    run rm /etc/apt/apt.conf.d/99-mcctl-test

    if ! progress=$(provision --progress "${flags[@]}" --user "$user" "$version"); then
        printf '%s\n' "$progress" >&2
        exit 1
    fi
    for item in docker-engine docker-cli containerd docker-buildx docker-compose nodejs npm pm2 mcctl sqlite; do
        grep -Fx "$(printf 'MCCTL_PROVISION\tverified\t%s' "$item")" <<<"$progress"
    done
else
    apply
fi
run bash -c '[[ $(/usr/bin/node -v) == v22.* ]] && dpkg --compare-versions "$(docker compose version --short | sed s/^v//)" ge 2.20.0'
run test -x /sbin/init
run test -x /usr/bin/systemctl
docker exec --user "$user" "$container" mcctl --version
run bash -c 'command -v pm2 && dpkg-query -W docker-ce build-essential python3'
run id -nG "$user" | tr ' ' '\n' | grep -Fx docker
run grep -Ex 'systemd[[:space:]]*=[[:space:]]*true' /etc/wsl.conf
run grep -Ex "default[[:space:]]*=[[:space:]]*$user" /etc/wsl.conf
if [[ $case_name == existing ]]; then
    run grep -Fx command='echo keep' /etc/wsl.conf
    run grep -Fx enabled=false /etc/wsl.conf
    run grep -Fx precious /srv/mcctl-data/world
fi
before=$(snapshot)
check | jq -e '.blockers == [] and .changes == []'
if [[ $case_name == new ]]; then
    progress=$(provision --progress --verify-only "${flags[@]}" --user "$user" "$version")
    grep -Fx $'MCCTL_PROVISION\treused\tdocker-engine' <<<"$progress"
    grep -Fx $'MCCTL_PROVISION\treused\tmcctl' <<<"$progress"
    grep -Fx $'MCCTL_PROVISION\treused\tsqlite' <<<"$progress"
else
    apply
fi
[[ $before == "$(snapshot)" ]]
if [[ $case_name == new ]]; then
    run bash -c "cd /tmp && npm pack '@minecraft-docker/mcctl@$version' --silent"
    tarball=/tmp/minecraft-docker-mcctl-$version.tgz
    apply "$tarball"
    check "$tarball" | jq -e '.blockers == [] and .changes == []'
    before=$(snapshot)
    apply "$tarball"
    [[ $before == "$(snapshot)" ]]
    # An unreleased tarball may carry the same version as a published release.
    check | jq -e '.changes | any(test("mcctl package"))'
    apply
    check | jq -e '.changes == []'

    native=$(run find /usr/local/lib/node_modules/@minecraft-docker/mcctl -name better_sqlite3.node -print -quit)
    run mv "$native" "$native.broken"
    run bash -c '
        other=/usr/local/lib/node_modules/other-cli
        mkdir -p "$other/node_modules/better-sqlite3"
        echo "{\"name\":\"other-cli\",\"version\":\"1.0.0\",\"dependencies\":{\"better-sqlite3\":\"1.0.0\"}}" >"$other/package.json"
        echo "{\"name\":\"better-sqlite3\",\"version\":\"1.0.0\",\"scripts\":{\"install\":\"touch /tmp/other-cli-rebuilt\"}}" >"$other/node_modules/better-sqlite3/package.json"
    '
    check | jq -e '.changes | any(test("Repair the native SQLite dependency"))'
    provision --progress "${flags[@]}" --user "$user" "$version" |
        grep -Fx $'MCCTL_PROVISION\tverified\tsqlite'
    run test -f "$native"
    run test ! -e /tmp/other-cli-rebuilt
    check | jq -e '.changes == []'
fi
if [[ $case_name == existing ]]; then
    # A system-wide Compose plugin may have been installed separately from apt.
    plugin=$(run dpkg-query -L docker-compose-plugin | grep '/docker-compose$')
    run install -D "$plugin" /usr/local/lib/docker/cli-plugins/docker-compose
    run dpkg -r docker-compose-plugin
    check | jq -e '.changes == []'
fi
