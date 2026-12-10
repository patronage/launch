#!/bin/sh
set -eu

# OrbStack isolates the guest from the Mac. This namespace also removes all
# guest network interfaces from the executor before it receives any requests.
exec /usr/bin/unshare --net /usr/bin/setpriv \
  --reuid=deepsec-runner --regid=deepsec-runner --clear-groups \
  --no-new-privs --inh-caps=-all --ambient-caps=-all --bounding-set=-all \
  /usr/bin/env -i HOME=/home/deepsec-runner CODEX_HOME=/home/deepsec-runner/.codex \
  USER=deepsec-runner LOGNAME=deepsec-runner SHELL=/bin/bash PATH=/usr/bin:/bin LC_ALL=C \
  "$@"
