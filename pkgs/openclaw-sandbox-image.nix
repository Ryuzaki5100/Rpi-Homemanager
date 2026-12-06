{ pkgs, extraPackages ? [ ] }:

# Nix-built stand-in for OpenClaw's `openclaw-sandbox:bookworm-slim` image.
# Keeps the Pi setup free of Docker Hub / apt dependencies: the rootfs is a
# buildEnv from the pinned nixpkgs and the tarball is loaded into rootless
# Podman by a systemd user oneshot service.
#
# extraPackages: added by OpenClaw workflows (modules/linux/openclaw/workflows),
# e.g. TeX for resume builds. Secrets are not baked in: files bind-mounted at
# /home/sandbox/secrets/<NAME> are exported as $NAME by /etc/sandbox-env.sh,
# which bash reads through BASH_ENV (non-interactive) and /etc/profile (login).
pkgs.dockerTools.buildImage {
  name = "openclaw-sandbox";
  tag = "nix";

  copyToRoot = pkgs.buildEnv {
    name = "openclaw-sandbox-root";
    paths = with pkgs; [
      bashInteractive
      coreutils
      cacert
      curl
      git
      git-lfs
      gh
      jq
      python3
      ripgrep
      openssh
      findutils
      gnused
      gnugrep
    ] ++ extraPackages;
    pathsToLink = [ "/bin" ];
  };

  extraCommands = ''
    mkdir -p etc/ssl/certs home/sandbox tmp var/tmp run
    cp -L ${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt etc/ssl/certs/ca-bundle.crt
    cat > etc/passwd <<'EOF'
root:x:0:0:root:/root:/bin/bash
sandbox:x:1000:1000:sandbox:/home/sandbox:/bin/bash
EOF
    cat > etc/group <<'EOF'
root:x:0:
sandbox:x:1000:
EOF
    # Mount points for the read-only git identity binds, plus an ssh config so
    # both `git` (GIT_SSH_COMMAND) and raw `ssh` use the mounted key.
    mkdir -p home/sandbox/.ssh home/sandbox/git-identity
    touch home/sandbox/git-identity/deploy_key \
      home/sandbox/git-identity/known_hosts home/sandbox/.gitconfig
    cat > home/sandbox/.ssh/config <<'EOF'
Host github.com
  IdentityFile /home/sandbox/git-identity/deploy_key
  UserKnownHostsFile /home/sandbox/git-identity/known_hosts
  StrictHostKeyChecking yes
  BatchMode yes
EOF
    mkdir -p home/sandbox/secrets
    cat > etc/sandbox-env.sh <<'EOF'
for f in /home/sandbox/secrets/*; do
  [ -f "$f" ] && [ -r "$f" ] && export "$(basename "$f")=$(cat "$f")"
done
unset f
EOF
    printf '. /etc/sandbox-env.sh\n' > etc/profile
    chmod 0644 etc/sandbox-env.sh etc/profile
    chmod 0755 home/sandbox/.ssh home/sandbox/git-identity home/sandbox/secrets
    chmod 0644 home/sandbox/.ssh/config
    chmod 0777 home/sandbox
    chmod 1777 tmp var/tmp
  '';

  config = {
    User = "1000:1000";
    WorkingDir = "/home/sandbox";
    Cmd = [ "/bin/sleep" "infinity" ];
    Env = [
      "PATH=/bin"
      "HOME=/home/sandbox"
      "BASH_ENV=/etc/sandbox-env.sh"
      "SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
      "NIX_SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
      "GIT_SSL_CAINFO=/etc/ssl/certs/ca-bundle.crt"
    ];
  };
}
