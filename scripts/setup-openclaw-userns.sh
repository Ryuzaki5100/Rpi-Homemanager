#!/usr/bin/env bash
# Install the Nix-built rootless user-namespace helpers as setuid root.
#
# Rootless Podman needs newuidmap/newgidmap, and those binaries must be setuid
# root. Nixpkgs builds them, but the Nix store cannot carry a setuid bit, so
# this one-time privileged step copies them out of the store. No apt packages
# are involved: the source is the flake's pinned nixpkgs.
#
#   ./scripts/setup-openclaw-userns.sh
#
# After this, `podman run --rm docker.io/library/busybox id` should work as a
# normal user.
set -euo pipefail

repo="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

if [ ! -r /etc/subuid ] || ! grep -q "^$(id -un):" /etc/subuid; then
  echo "warning: no /etc/subuid entry for $(id -un); rootless containers may fail" >&2
fi

shadow_out=$(nix eval --raw --impure --expr \
  "let f = builtins.getFlake (toString ${repo}); in f.inputs.nixpkgs.legacyPackages.\${builtins.currentSystem}.shadow.outPath")

for bin in newuidmap newgidmap; do
  if [ ! -x "$shadow_out/bin/$bin" ]; then
    echo "missing $shadow_out/bin/$bin" >&2
    exit 1
  fi
  echo "installing $bin from $shadow_out"
  sudo install -o root -g root -m 4755 "$shadow_out/bin/$bin" "/usr/local/bin/$bin"
done

echo
command -v newuidmap
ls -l "$(command -v newuidmap)" "$(command -v newgidmap)"
echo
echo "Rootless helpers installed. Verify with:"
echo "  podman run --rm docker.io/library/busybox:latest id"
