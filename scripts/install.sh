#!/usr/bin/env bash
# Installs Cat Conflict as a hardened systemd service. Safe to run again
# (upgrades the binary, units and policies; keeps configuration and data).
#
# Usage: sudo scripts/install.sh [options]
#   -b, --binary FILE  server binary to install (default: bin/catconflict,
#                      see 'make build'; must be built with CGO_ENABLED=0)
#   -c, --config FILE  default configuration copied to
#                      /etc/catconflict/catconflict.json if that does not exist
#                      (default: configs/catconflict.json)
#   -p, --port PORT    game port, for the SELinux port label (default: read
#                      from the configuration, else 8080)
#   --no-user          do not create the system user/group catconflict
#   --no-binary        do not install the binary
#   --no-config        do not create /etc/catconflict/catconflict.json
#   --no-docs          do not install documentation
#   --no-systemd       do not install the systemd units
#   --no-mac           do not install the SELinux module / AppArmor profile
#   --no-start         install and enable, but do not (re)start the service
#   -n, --dry-run      print what would be done
#   -h, --help         this help
#
# Installed:
#   /usr/local/bin/catconflict                    binary (root:root 0755)
#   /etc/catconflict/catconflict.json                  root:catconflict 0640
#   /etc/catconflict/tls/                         root:catconflict 0750
#   /var/lib/catconflict/                         catconflict 0700 (data)
#   /usr/local/share/doc/catconflict/             documentation
#   /etc/systemd/system/catconflict*.{service,path}
#   SELinux module catconflict (if SELinux is enabled) or the AppArmor
#   profile /etc/apparmor.d/usr.local.bin.catconflict (if AppArmor is)
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
die() { echo "install: $*" >&2; exit 1; }

bin=$root/bin/catconflict config_src=$root/configs/catconflict.json port=""
do_user=1 do_binary=1 do_config=1 do_docs=1 do_systemd=1 do_mac=1 do_start=1 dry=0
while [ $# -gt 0 ]; do
  case "$1" in
    -b|--binary) [ $# -ge 2 ] || die "$1 needs a file"; bin=$2; shift ;;
    -c|--config) [ $# -ge 2 ] || die "$1 needs a file"; config_src=$2; shift ;;
    -p|--port) [ $# -ge 2 ] || die "$1 needs a port"; port=$2; shift ;;
    --no-user) do_user=0 ;;
    --no-binary) do_binary=0 ;;
    --no-config) do_config=0 ;;
    --no-docs) do_docs=0 ;;
    --no-systemd) do_systemd=0 ;;
    --no-mac) do_mac=0 ;;
    --no-start) do_start=0 ;;
    -n|--dry-run) dry=1 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
  esac
  shift
done

run() {
  if [ "$dry" -eq 1 ]; then echo "+ $*"; else "$@"; fi
}

[ "$dry" -eq 1 ] || [ "$(id -u)" -eq 0 ] || die "run as root (sudo)"

user=catconflict
prefix_bin=/usr/local/bin/catconflict
etc=/etc/catconflict
data=/var/lib/catconflict
docdir=/usr/local/share/doc/catconflict
units=(catconflict.service catconflict-certs-reload.path catconflict-certs-reload.service)
have_systemd=0
[ -d /run/systemd/system ] && have_systemd=1

# --- user -------------------------------------------------------------------
if [ "$do_user" -eq 1 ]; then
  if ! getent group "$user" >/dev/null; then
    run groupadd --system "$user"
  fi
  if ! getent passwd "$user" >/dev/null; then
    nologin=$(command -v nologin || echo /usr/sbin/nologin)
    run useradd --system --gid "$user" --no-create-home --home-dir "$data" \
      --shell "$nologin" --comment "Cat Conflict game server" "$user"
    echo "created system user $user"
  fi
fi
grp=$user
getent group "$user" >/dev/null 2>&1 || grp=root

# --- binary -----------------------------------------------------------------
if [ "$do_binary" -eq 1 ]; then
  [ -f "$bin" ] || die "binary $bin not found; build it first: CGO_ENABLED=0 go build -o bin/catconflict ./cmd/catconflict"
  "$bin" -version >/dev/null 2>&1 || die "$bin does not run on this system (-version failed)"
  # install to a temporary name and rename: a running server keeps its inode
  run install -o root -g root -m 0755 "$bin" "$prefix_bin.new"
  run mv -f "$prefix_bin.new" "$prefix_bin"
  echo "installed $prefix_bin ($("$bin" -version 2>/dev/null | head -1))"
fi

# --- directories and configuration ----------------------------------------------
run install -d -o root -g "$grp" -m 0750 "$etc" "$etc/tls"
run install -d -o "$( [ "$grp" = root ] && echo root || echo "$user")" -g "$grp" -m 0700 "$data"
run install -d -o "$( [ "$grp" = root ] && echo root || echo "$user")" -g "$grp" -m 0755 "$data/acme"
for f in "$etc/tls/cert.pem" "$etc/tls/key.pem"; do
  [ -e "$f" ] || continue
  run chown root:"$grp" "$f"
  case "$f" in *key.pem) run chmod 0640 "$f" ;; *) run chmod 0644 "$f" ;; esac
done

if [ "$do_config" -eq 1 ] && [ ! -e "$etc/catconflict.json" ]; then
  if [ -f "$config_src" ]; then
    tmp=$(mktemp)
    # point the data directory at the state directory of the unit
    if grep -q '"dataDir"' "$config_src"; then
      sed -E 's#("dataDir"[[:space:]]*:[[:space:]]*)"[^"]*"#\1"/var/lib/catconflict"#' "$config_src" > "$tmp"
    else
      sed -E '0,/\{/s##{\n  "dataDir": "/var/lib/catconflict",#' "$config_src" > "$tmp"
    fi
    run install -o root -g "$grp" -m 0640 "$tmp" "$etc/catconflict.json"
    rm -f "$tmp"
    echo "created $etc/catconflict.json from $config_src"
  else
    echo "warning: $config_src not found; no $etc/catconflict.json created (defaults apply)" >&2
  fi
fi

if [ -x "$prefix_bin" ] && [ -e "$etc/catconflict.json" ] && [ "$dry" -eq 0 ]; then
  as_user=()
  if [ "$grp" != root ] && command -v setpriv >/dev/null; then
    as_user=(setpriv --reuid="$user" --regid="$user" --init-groups --)
  fi
  "${as_user[@]}" "$prefix_bin" -config "$etc/catconflict.json" -check-config \
    || die "configuration check failed: fix $etc/catconflict.json and run again"
fi

# --- documentation ------------------------------------------------------------
if [ "$do_docs" -eq 1 ]; then
  run install -d -o root -g root -m 0755 "$docdir"
  for f in "$root"/README.md "$root"/LICENSE "$root"/docs/*.md; do
    if [ -f "$f" ]; then run install -o root -g root -m 0644 "$f" "$docdir/"; fi
  done
fi

# --- systemd ------------------------------------------------------------------
if [ "$do_systemd" -eq 1 ]; then
  for u in "${units[@]}"; do
    run install -o root -g root -m 0644 "$root/deploy/systemd/$u" "/etc/systemd/system/$u"
  done
  if [ "$have_systemd" -eq 1 ]; then run systemctl daemon-reload; fi
fi

# --- mandatory access control ---------------------------------------------------
if [ "$do_mac" -eq 1 ]; then
  if command -v selinuxenabled >/dev/null && selinuxenabled; then
    if [ -z "$port" ] && [ -f "$etc/catconflict.json" ]; then
      port=$(sed -nE 's/.*"port"[[:space:]]*:[[:space:]]*([0-9]+).*/\1/p' "$etc/catconflict.json" | head -1)
    fi
    port=${port:-8080}
    if [ -f /usr/share/selinux/devel/Makefile ]; then
      run "$root/deploy/selinux/build.sh" -p "$port"
    else
      echo "warning: SELinux is enabled but selinux-policy-devel is missing; the server is not confined by SELinux" >&2
    fi
  elif [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null; then
    run install -o root -g root -m 0644 "$root/deploy/apparmor/usr.local.bin.catconflict" \
      /etc/apparmor.d/usr.local.bin.catconflict
    run apparmor_parser -r /etc/apparmor.d/usr.local.bin.catconflict
    echo "AppArmor profile catconflict loaded"
  else
    echo "no SELinux or AppArmor found: skipping the MAC policy (the built-in sandbox and systemd still apply)"
  fi
fi

# --- enable and start -----------------------------------------------------------
if [ "$do_systemd" -eq 1 ] && [ "$have_systemd" -eq 1 ]; then
  run systemctl enable catconflict.service catconflict-certs-reload.path
  if [ "$do_start" -eq 1 ]; then
    run systemctl restart catconflict.service
    run systemctl start catconflict-certs-reload.path
    if [ "$dry" -eq 0 ]; then systemctl --no-pager --lines=5 status catconflict.service || true; fi
  fi
elif [ "$do_systemd" -eq 1 ]; then
  echo "systemd is not running here: units installed but not enabled"
fi

cat <<MSG

Cat Conflict installed.
  configuration:  $etc/catconflict.json   (then: systemctl restart catconflict)
  TLS:            scripts/gen-selfsigned.sh  or  scripts/letsencrypt.sh -d DOMAIN
  logs:           journalctl -u catconflict -f
  hardening:      systemd-analyze security catconflict.service
                  grep -E 'NoNewPrivs|Seccomp|Cap' /proc/\$(pidof catconflict)/status
MSG
