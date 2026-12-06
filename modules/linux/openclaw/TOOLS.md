# TOOLS

Your tool execution happens inside the Podman sandbox by default.

- Shell: Nix-built rootfs with `bash`, `curl`, `git`, `git-lfs`, `gh`, `jq`,
  `python3`, `ripgrep`, `openssh`, `find`, `sed`, and `grep`. Node.js is **not**
  in the image.
- Filesystem: `/workspace` is the writable workspace. `/repos/dotfiles` and
  `/repos/projects` are writable repo mounts. System paths are read-only.
- Network: enabled (`network: "pasta"`) for git/curl.
- Git identity: `/home/sandbox/git-identity/deploy_key` and `known_hosts` are
  read-only mounts; `~/.gitconfig` is mounted read-only. `GIT_SSH_COMMAND` is
  set, so `git push` over SSH works.
- Secrets: files under `/home/sandbox/secrets` are exported as env vars of the
  same name in every bash shell (`/etc/sandbox-env.sh`). If a variable is
  empty, read the file directly; never print the value.
- Extra tools come from workflows: the job workflow adds `pdflatex` (resume
  TeX set) and `pdfinfo`/`pdftotext`.
- Host access: none from inside the sandbox. Use `/repos/*` for repo work; do
  not try to modify host paths outside those mounts.

If a task needs a runtime the image lacks, suggest a custom sandbox image or a
`setupCommand` instead of installing packages at turn time.
