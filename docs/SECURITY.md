# Cat Conflict — security and hardening

Cat Conflict is a game, but it is also a network service. It is built so
that a bug in it — or in Go, or in a library — gives an attacker as little
as possible. Several **independent layers** each restrict the server on
their own; any one of them can be switched off or bypassed and the others
still hold.

| Layer | Where | What it does |
| --- | --- | --- |
| Small attack surface | the program | static files + 3 small JSON endpoints, no database, no templates, no outbound connections |
| HTTP hardening | `internal/server` | strict CSP, security headers, body limits, rate limits, same-origin writes, timeouts |
| Built-in sandbox | `internal/sandbox` | no_new_privs, no capabilities, Landlock, seccomp-bpf, no core dumps |
| systemd | `deploy/systemd/catconflict.service` | private namespaces, read-only system, syscall and socket filters, resource limits |
| MAC policy | `deploy/selinux/`, `deploy/apparmor/` | confined domain/profile: only its port, files and nothing to execute |
| Least-privilege files | `scripts/install.sh` | static system user, 0600 data, root-owned config and binary |

## 1. The program itself

* **What the server does:** serves the embedded web client, answers
  `/healthz`, `GET /api/config`, `GET /api/scores` and `POST /api/scores`,
  and writes one file (`scores.json`). It never executes programs, never
  opens outbound connections and never reads files outside its config, TLS
  and data paths.
* **Static binary:** built with `CGO_ENABLED=0 -trimpath`; the client is
  embedded with `go:embed`, so nothing under the web root can be modified
  on disk (unless `-static-dir` is used for development).
* **Only one dependency** outside the Go standard library:
  `golang.org/x/sys` (system call constants).

### HTTP

* `Content-Security-Policy: default-src 'self'; script-src 'self';
  style-src 'self'; … object-src 'none'; base-uri 'none';
  form-action 'self'; frame-ancestors <configurable>` — the client uses
  **no inline scripts or styles**, no `eval`, no external resources.
* `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Resource-Policy` and `Cross-Origin-Opener-Policy:
  same-origin`, a restrictive `Permissions-Policy` (only autoplay,
  fullscreen, gamepad and wake-lock for itself), and HSTS when serving TLS.
* Framing is controlled by `frame-ancestors` (`-frame-ancestors`, default
  `'self'`) instead of `X-Frame-Options`, so the arcade launcher can frame
  the game and nobody else can.
* Score submissions: `application/json` only (415 otherwise), ≤ 4 KiB
  (413), same origin (`Origin`/`Sec-Fetch-Site` checked, 403), names and
  fields validated, scores checked against what the level and difficulty
  allow, demo runs rejected, per-client token buckets
  (`-score-rate-limit`, `-score-burst`) on top of the general API limit
  (`-rate-limit`). `X-Forwarded-For` is only trusted from
  `-trusted-proxies`.
* Read/write/idle timeouts and header size limits guard against slow
  clients; method-not-allowed and unknown API paths get proper errors.
* `scores.json` is written atomically (temporary file, `fsync`, rename)
  with mode 0600.

> The Top 10 is a game feature, not an authenticated leaderboard: the
> server can only check that a score is *plausible*. Set
> `"allowScores": false` to make the lists read-only.

### TLS

`-tls-cert`/`-tls-key` enable HTTPS (TLS 1.2+, modern cipher suites, the
key is read before the sandbox closes the file system). `SIGHUP`, or the
`catconflict-certs-reload.path` unit, reloads the certificate after a
renewal without restarting. `-http-redirect-port` adds a plain-HTTP port
that only redirects to HTTPS and serves ACME challenges from
`-acme-webroot`. See [USAGE.md](USAGE.md#tls-certificates).

## 2. The built-in sandbox (`-sandbox`, on by default)

Applied once, right after the listening sockets are open and the
configuration, TLS material and assets are loaded:

1. **Root start-up only:** secure bits locked and the capability bounding
   set emptied, then switch to `-user`/`-group`; a later `setuid(0)` is
   verified to fail.
2. **No core dumps** (`RLIMIT_CORE=0`, `PR_SET_DUMPABLE=0`): no ptrace or
   `/proc/PID/mem` from other processes of the same user.
3. **`PR_SET_NO_NEW_PRIVS`** on every thread: no set-uid/file-capability
   gains, ever.
4. **All capabilities dropped** (ambient, inheritable, permitted,
   effective, bounding where possible) — also `CAP_NET_BIND_SERVICE` after
   binding a port below 1024.
5. **Landlock** (kernel ≥ 5.13, best ABI used): read-only access to the
   config and TLS files, read-write only to the data directory, **every TCP
   bind and connect denied** (ABI ≥ 4), abstract Unix sockets and signals
   scoped (ABI ≥ 6).
6. **seccomp-bpf** with `TSYNC` for all threads: foreign architectures and
   the x32 ABI killed; `execve`/`execveat`, `fork`/`vfork` (clone only with
   `CLONE_THREAD`), `ptrace`, mounts, namespaces, `bpf`, `io_uring`,
   keyrings, kernel modules, `kexec`, `set*id`, `capset` and more denied;
   only `AF_UNIX`, `AF_INET`, `AF_INET6` sockets.

Each mechanism can be switched with `-landlock`, `-seccomp`, `-drop-caps`,
`-no-new-privs` or all at once with `-sandbox=false`. Without
`-sandbox-strict` a mechanism the kernel lacks is logged and skipped; with
it the server refuses to start. The sandbox nests inside the arcade
launcher's own confinement.

## 3. systemd (`deploy/systemd/catconflict.service`)

`systemd-analyze security catconflict.service` scores about **1.1 (OK)**.
Highlights:

* `User=catconflict` (static system user), `UMask=0077`,
  `StateDirectory=catconflict` (0700), `ConfigurationDirectory` read-only.
* **No capabilities** (`CapabilityBoundingSet=`, `AmbientCapabilities=`),
  `NoNewPrivileges=yes`, `SecureBits=noroot-locked`, `PrivateUsers=yes`.
  Commented lines show how to allow `CAP_NET_BIND_SERVICE` for ports
  80/443 (or use a firewall redirect to 8080/8443 instead).
* File system: `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`,
  `PrivateDevices`, `ProtectProc=invisible`, `ProcSubset=pid`,
  `InaccessiblePaths=` for other data, **`NoExecPaths=/` with
  `ExecPaths=` only the binary**.
* Kernel: `ProtectKernelTunables/Modules/Logs`, `ProtectControlGroups`,
  `ProtectClock`, `ProtectHostname`, `LockPersonality`,
  `MemoryDenyWriteExecute`, `RestrictRealtime`, `RestrictSUIDSGID`,
  `PrivateIPC`, `RemoveIPC`, `KeyringMode=private`,
  `RestrictNamespaces=yes`.
* Network: `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
  `SocketBindDeny=any` + `SocketBindAllow=` only the game ports (adjust
  when you change ports). Optional `IPAddressAllow=` for LAN-only games.
* System calls: `SystemCallArchitectures=native`,
  `SystemCallFilter=@system-service` minus privileged groups, plus the few
  calls the built-in sandbox needs to tighten itself.
* Resources: `MemoryMax=512M`, `TasksMax=256`, `CPUQuota=200%`,
  `LimitNOFILE`, `LimitCORE=0`, `LimitFSIZE`.
* `ExecStartPre=… -check-config` refuses to start with a broken
  configuration.

## 4. SELinux and AppArmor

* **SELinux** (`deploy/selinux/`, built by `deploy/selinux/build.sh`,
  needs `selinux-policy-devel`): a confined domain `catconflict_t`
  entered from `catconflict_exec_t`. It may bind (never connect) its port
  — 8080 is already `http_cache_port_t`, other ports are labelled
  `catconflict_port_t` with `-p PORT` — read `catconflict_etc_t` and
  `catconflict_cert_t`, and manage `catconflict_var_lib_t`. It cannot
  execute anything, connect anywhere or read other services' data.
* **AppArmor** (`deploy/apparmor/usr.local.bin.catconflict`): an
  enforcing profile with the same rules for Debian/Ubuntu/SUSE.

`scripts/install.sh` installs whichever one the system uses. Check with
`ps -eZ | grep catconflict` (SELinux) or `aa-status` (AppArmor).

## 5. Files and permissions after `scripts/install.sh`

| Path | Owner / mode | Notes |
| --- | --- | --- |
| `/usr/local/bin/catconflict` | root:root 0755 | the only executable allowed |
| `/etc/catconflict/catconflict.json` | root:catconflict 0640 | read-only for the service |
| `/etc/catconflict/tls/` | root:catconflict 0750, key 0640 | from the certificate scripts |
| `/var/lib/catconflict/` | catconflict 0700 | `scores.json` (0600), ACME webroot |

## 6. In the browser

* All state (settings, profile, progress) lives in the player's own
  `localStorage`; the server stores only submitted scores (name, score,
  level, difficulty, clan, stars, duration, date) — no cookies, no
  tracking, no IP addresses on disk (they appear in logs only).
* No third-party requests; fonts are self-hosted (SIL OFL, see
  `web/fonts/`).

## Reporting a problem

Please open an issue on GitHub (or contact the maintainer privately for
anything sensitive) with steps to reproduce.

## Checklist for operators

```bash
catconflict -config /etc/catconflict/catconflict.json -check-config
systemd-analyze security catconflict.service
journalctl -u catconflict | grep -i sandbox     # what was applied
curl -sI http://localhost:8080/ | grep -i content-security
```
