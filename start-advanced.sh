#!/usr/bin/env bash
# CKast Advanced - PC audio LAN server (Linux version of start-advanced.bat).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="${ROOT}/pc-broadcaster"
export PORT="${PORT:-8080}"
export CKAST_MEDIA_DIR="${CKAST_MEDIA_DIR:-${HOME}/Videos/CKast}"

fail() { echo "[!] $*" >&2; exit 1; }

echo "==================================================="
echo "  CKast Advanced - PC Audio LAN Server"
echo "==================================================="
echo

# nvm only puts Node on the PATH of interactive shells.
if ! command -v node >/dev/null && [ -s "${NVM_DIR:-${HOME}/.nvm}/nvm.sh" ]; then
    set +eu
    . "${NVM_DIR:-${HOME}/.nvm}/nvm.sh"
    set -eu
fi
command -v node >/dev/null || fail "Node.js is missing. Install version 20 or newer from https://nodejs.org"
for tool in mpv ffmpeg ffprobe; do
    command -v "${tool}" >/dev/null || fail "${tool} is missing. On Ubuntu run: sudo apt install mpv ffmpeg"
done

if [ ! -d "${APP}/node_modules/express" ]; then
    echo "[*] First start: installing packages..."
    (cd "${APP}" && npm ci --omit=dev)
fi

mkdir -p "${CKAST_MEDIA_DIR}"

# Replace an earlier CKast server, but never stop some other program.
port_pids() { ss -Hltnp "sport = :${PORT}" | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u || true; }
port_busy() { [ -n "$(ss -Hltn "sport = :${PORT}")" ]; }
if port_busy; then
    for pid in $(port_pids); do
        case "$(readlink "/proc/${pid}/cwd" || true)|$(tr '\0' ' ' < "/proc/${pid}/cmdline")" in
            */pc-broadcaster\|*server.js*)
                echo "[*] Stopping the CKast server that is already running (PID ${pid})..."
                kill "${pid}" ;;
        esac
    done
    for _ in $(seq 50); do port_busy || break; sleep 0.1; done
    port_busy && fail "Port ${PORT} is used by another program. Close it and try again (the TV only looks on port 8080)."
fi

echo "[*] Movie folder: ${CKAST_MEDIA_DIR}"
echo "[*] Laptop IP addresses:"
ip -4 -o addr show scope global | awk '{ sub(/\/.*/, "", $4); print "    --> " $4 "  (" $2 ")" }'
echo
echo "[*] If the TV does not find this laptop, enter its IP in the CKast TV app settings."
echo "[*] PC subtitle picker: http://127.0.0.1:${PORT}/subtitles/"
echo "[*] Press Ctrl+C to stop."
echo

cd "${APP}"
exec node server.js
