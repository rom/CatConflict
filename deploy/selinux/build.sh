#!/usr/bin/env bash
# Builds and installs the Cat Conflict SELinux policy module, labels the
# game port and the installed files.
#
# Usage: sudo deploy/selinux/build.sh [-p PORT]... [--build-only [-o FILE]] [--remove]
#   -p PORT       tcp port(s) to label catconflict_port_t (repeatable;
#                 default: none extra). Ports 80, 443, 8443 (http_port_t)
#                 and 8080 (http_cache_port_t, the default game port) are
#                 labelled by the base policy already and allowed by the
#                 module, so they are never relabelled.
#   --build-only  compile the module only, do not install it
#   -o FILE       where --build-only writes it (default ./catconflict.pp)
#   --remove      remove the module and the port labels
#   -h, --help    this help
#
# Requires selinux-policy-devel (Fedora/RHEL) or selinux-policy-dev (Debian),
# and policycoreutils(-python-utils) for semanage.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)

usage() { awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"; }
ports=() build_only=0 remove=0 out=./catconflict.pp
while [ $# -gt 0 ]; do
  case "$1" in
    -p) [ $# -ge 2 ] || { usage >&2; exit 2; }; ports+=("$2"); shift ;;
    --build-only) build_only=1 ;;
    -o) [ $# -ge 2 ] || { usage >&2; exit 2; }; out=$2; shift ;;
    --remove) remove=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done
for p in ${ports[@]+"${ports[@]}"}; do
  if ! [[ "$p" =~ ^[0-9]{1,5}$ ]] || [ "$p" -lt 1 ] || [ "$p" -gt 65535 ]; then
    echo "invalid port: $p" >&2
    exit 2
  fi
done

if [ "$remove" -eq 1 ]; then
  for p in ${ports[@]+"${ports[@]}"}; do semanage port -d -t catconflict_port_t -p tcp "$p" 2>/dev/null || true; done
  semodule -r catconflict 2>/dev/null || true
  echo "SELinux module catconflict removed."
  exit 0
fi

makefile=/usr/share/selinux/devel/Makefile
if ! command -v make >/dev/null || [ ! -f "$makefile" ]; then
  echo "error: SELinux policy development files not found ($makefile)." >&2
  echo "       Install selinux-policy-devel (Fedora/RHEL) or selinux-policy-dev (Debian)." >&2
  exit 1
fi

if [ "$build_only" -eq 0 ] && [ "$(id -u)" -ne 0 ]; then
  echo "run as root to install the module (or use --build-only)" >&2
  exit 1
fi

# build in a scratch directory, so the source tree stays clean
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp "$src/catconflict.te" "$src/catconflict.fc" "$src/catconflict.if" "$work/"
make -C "$work" -f "$makefile" catconflict.pp
if [ "$build_only" -eq 1 ]; then
  cp "$work/catconflict.pp" "$out"
  echo "built $out"
  exit 0
fi
semodule -i "$work/catconflict.pp"

for p in ${ports[@]+"${ports[@]}"}; do
  case "$p" in 80|443|8443|8080) continue ;; esac  # http_port_t / http_cache_port_t
  if ! semanage port -a -t catconflict_port_t -p tcp "$p" 2>/dev/null; then
    # already defined (by us or another type): re-label it
    semanage port -m -t catconflict_port_t -p tcp "$p"
  fi
done

for path in /usr/local/bin/catconflict /etc/catconflict /var/lib/catconflict; do
  if [ -e "$path" ]; then restorecon -RF "$path"; fi
done
for unit in /etc/systemd/system/catconflict*; do
  if [ -e "$unit" ]; then restorecon -F "$unit"; fi
done

cat <<MSG
SELinux module catconflict installed; extra tcp port(s) labelled: ${ports[*]:-none}.
Check:
  semodule -l | grep catconflict
  semanage port -l | grep catconflict
  ps -eZ | grep catconflict            (should show catconflict_t)
  ausearch -m AVC -ts recent -c catconflict
MSG
