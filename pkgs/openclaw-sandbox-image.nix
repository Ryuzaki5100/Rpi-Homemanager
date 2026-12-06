{ pkgs }:

# Nix-built stand-in for OpenClaw's `openclaw-sandbox:bookworm-slim` image.
# Keeps the Pi setup free of Docker Hub / apt dependencies: the rootfs is a
# buildEnv from the pinned nixpkgs and the tarball is loaded into rootless
# Podman by a systemd user oneshot service.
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
    ];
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
    chmod 0755 home/sandbox/.ssh home/sandbox/git-identity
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
      "SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
      "NIX_SSL_CERT_FILE=/etc/ssl/certs/ca-bundle.crt"
      "GIT_SSL_CAINFO=/etc/ssl/certs/ca-bundle.crt"
    ];
  };
}
