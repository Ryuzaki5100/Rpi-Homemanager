{
  description = "Home Manager configuration";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    dripfetch = {
      url = "github:a-shygun/dripfetch?dir=packaging/nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    pebble = {
      url = "github:pebble-dev/pebble.nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    learnharness-tui = {
      url = "github:Ryuzaki5100/learnharness-tui";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # Job application engine (private repo, fetched over SSH).
    job-autopilot = {
      url = "git+ssh://git@github.com/Ryuzaki5100/job-autopilot";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # Project hub (local repo, not pushed): `hub` CLI/TUI + home-manager module.
    project-hub = {
      url = "git+file:///Users/ryuzaki/projects/project-hub";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    # First-party declarative OpenClaw (gateway + plugins + systemd unit).
    # Deliberately does NOT follow our nixpkgs: its prebuilt Node fallback only
    # covers x86_64-linux and aarch64-darwin, so on the Pi we borrow its newer
    # nixpkgs Node 24.22+ (a source build with aarch64-linux support) below.
    nix-openclaw.url = "github:openclaw/nix-openclaw";
  };

  outputs =
    {
      nixpkgs,
      home-manager,
      dripfetch,
      pebble,
      learnharness-tui,
      job-autopilot,
      nix-openclaw,
      project-hub,
      ...
    }:
    let
      # Platforms we keep structurally in sync. x86_64-linux is supported by the
      # module tree but not currently exercised by a real machine.
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "aarch64-darwin"
      ];

      # Resolve the invoking user dynamically (whoami at eval time) so the
      # same flake works on any machine/OS with a working Nix+flakes setup.
      # Falls back to the historic default when USER is unset (e.g. cron, sudo,
      # or pure evaluation where getEnv returns "").
      currentUser = builtins.getEnv "USER";
      userName = if currentUser == "" then "ryuzaki" else currentUser;

      # Custom packages, exposed on the pinned nixpkgs through an overlay so
      # both `packages.<system>` and the Home Manager configuration see them.
      mkPkgs =
        system:
        let
          # nix-openclaw only declares x86_64-linux and aarch64-darwin. Two
          # gaps block the Pi:
          #   1. nodejs-24.nix falls back to an official prebuilt Node that
          #      only exists for those two systems;
          #   2. pnpm-12.nix downloads a prebuilt @pnpm/exe binary and only
          #      lists darwin-arm64 / linux-x64.
          # (1) is fixed by a nodejs_24 override scoped to the OpenClaw
          # package set (below). (2) needs a one-line addition to its platform
          # table; @pnpm/exe.linux-arm64 does exist, so patch a copy of the
          # overlay's nix/ tree and import that.
          openclawOverlayBase =
            if system == "aarch64-linux" then
              let
                base = nixpkgs.legacyPackages.${system};
                patchedNixOpenclaw = base.runCommandLocal "nix-openclaw-aarch64-pnpm" { } ''
                  cp -r ${nix-openclaw.outPath}/nix/. $out
                  chmod -R u+w $out
                  substituteInPlace $out/packages/pnpm-12.nix --replace-fail \
                    '      x86_64-linux = {' \
                    '      aarch64-linux = {
                             package = "exe.linux-arm64";
                             hash = "sha512-qML/8aCXslh8td/w4U+HJNqUcZ2+m6EfTbWScIzZRmyPsRFN+xB4LP1U/hymxc1iSJiKtG56HJx2fvUErWFIGw==";
                           };
                           x86_64-linux = {'
                '';
              in
              import (patchedNixOpenclaw + "/overlay.nix") {
                openclawToolPkgs = { };
                qmdPkgs = { };
              }
            else
              nix-openclaw.overlays.default;

          # Scope the Node override to the OpenClaw fixpoint only. Applying it
          # to the whole package set changed unrelated derivations (e.g.
          # webkitgtk, via foliate) and forced a from-source WebKit rebuild.
          # Build OpenClaw's packages in their own pkgs instance, then inject
          # the resulting attributes into the main fixpoint.
          openclawBasePkgs =
            if system == "aarch64-linux" then
              (import nixpkgs {
                inherit system;
                config.allowUnfree = true;
              }).extend (_final: _prev: {
                nodejs_24 =
                  nix-openclaw.inputs.nixpkgs.legacyPackages.${system}.nodejs_24;
              })
            else
              import nixpkgs {
                inherit system;
                config.allowUnfree = true;
              };

          openclawPackages = openclawOverlayBase openclawBasePkgs openclawBasePkgs;
        in
        import nixpkgs {
          inherit system;
          # Mirrors home.nix's nixpkgs.config: passing `pkgs` explicitly to
          # homeManagerConfiguration bypasses the module's config, so the
          # real import needs it (claude-code is unfree).
          config.allowUnfree = true;
          overlays = [
            (_final: _prev: openclawPackages)
            (final: prev:
              let
                pebblePython = prev.python3.override {
                  packageOverrides = pyFinal: pyPrev: {
                    libpebble2 = pyFinal.callPackage "${pebble}/derivations/libpebble2.nix" { };
                    rsa = pyPrev.rsa.overrideAttrs (old: {
                      version = "4.9.1";
                      src = prev.fetchPypi {
                        pname = "rsa";
                        version = "4.9.1";
                        hash = "sha256-572/21SX2kwH39NVMOGpAmWdtv8kHjnZlTytBuvQrnU=";
                      };
                      doCheck = false;
                      dontCheck = true;
                      checkPhase = "true";
                      pytestCheckPhase = "true";
                    });
                  };
                };
                pypkjs = prev.callPackage ./pkgs/pypkjs.nix {
                  python3Packages = pebblePython.pkgs;
                };
              in
              {
                obsitui = prev.callPackage ./pkgs/obsitui.nix { };
                nixvim-editor = prev.callPackage ./pkgs/nixvim-editor.nix { };
                srl-tui = prev.callPackage ./pkgs/srl-tui.nix { };
                gmail-mcp-auth = prev.callPackage ./pkgs/gmail-mcp-auth.nix { };
                bitchat-cli = prev.callPackage ./pkgs/bitchat-cli.nix { };
                archify = prev.callPackage ./pkgs/archify.nix { };
                openclaw-sandbox-image = prev.callPackage ./pkgs/openclaw-sandbox-image.nix {
                  pkgs = prev;
                };
                prodev = prev.callPackage ./pkgs/prodev.nix { };
                learnharness = prev.callPackage ./pkgs/learnharness.nix { };
                lhtui = learnharness-tui.packages.${system}.default;
                retrocrt = prev.callPackage ./pkgs/retrocrt.nix { };
                noclip = prev.callPackage ./pkgs/noclip.nix { };
                lore-ingest = prev.callPackage ./pkgs/lore-ingest.nix { };
                pebble-sdk = prev.callPackage ./pkgs/pebble-sdk { };
                inherit pypkjs;
                pebble-tool = prev.callPackage ./pkgs/pebble-tool.nix {
                  inherit pebble pypkjs;
                  python3Packages = pebblePython.pkgs;
                };
                # Patch upstream so Ctrl+C exits cleanly instead of dumping a
                # KeyboardInterrupt traceback (its run() loop only has a finally).
                dripfetch = dripfetch.packages.${system}.default.overrideAttrs (old: {
                  patches = (old.patches or [ ]) ++ [ ./pkgs/dripfetch-kbinterrupt.patch ];
                });
              })
          ];
        };

      # Home Manager config for the *current* host, so the same
      # `home-manager switch --impure --flake .#$(whoami)` works on Linux and
      # macOS. `builtins.currentSystem` is impure-only in modern Nix; under a
      # pure evaluation (e.g. `nix flake check`) we fall back to aarch64-linux.
      defaultSystem = "aarch64-linux";
      system = if builtins ? currentSystem then builtins.currentSystem else defaultSystem;
      pkgs = mkPkgs system;

      # One Home Manager configuration per platform, so pure evaluation (no
      # `--impure`) can target a specific host unambiguously:
      #   home-manager switch --flake ~/dotfiles#${userName}-aarch64-darwin
      mkHome =
        targetSystem: user:
        let
          pkgs' = mkPkgs targetSystem;
        in
        home-manager.lib.homeManagerConfiguration {
          pkgs = pkgs';
          modules = [
            ./home.nix
          ];
          extraSpecialArgs = {
            # Pass pkgs as a special arg so the platform aggregator
            # (modules/default.nix) can branch on pkgs.stdenv.hostPlatform during
            # `imports` evaluation (module args from _module.args would recurse).
            pkgs = pkgs';
            inherit (pkgs') obsitui nixvim-editor;
            inherit pebble nix-openclaw job-autopilot project-hub;
          };
        };

      # A bare `home-manager switch --flake .` evaluates purely, where
      # `builtins.currentSystem` does not exist. Without a warning that case
      # silently targets `defaultSystem` (aarch64-linux) and then fails with an
      # opaque "platform mismatch" on a Darwin host. Warn instead of failing
      # blind, and point at the explicit per-system attributes below.
      warnIfPure =
        value:
        if builtins ? currentSystem then
          value
        else
          nixpkgs.lib.warn ''
            Pure evaluation: builtins.currentSystem is unavailable, so this
            attribute falls back to ${defaultSystem}. On a Darwin host that
            fails with "platform mismatch". Use
            `home-manager switch --impure --flake .#${userName}` or select an
            explicit platform attribute: ${nixpkgs.lib.concatMapStringsSep ", " (
              s: "#${userName}-${s}"
            ) systems}.
          '' value;
    in
    {
      packages = nixpkgs.lib.genAttrs systems (
        system:
        let
          pkgs' = mkPkgs system;
        in
        {
          inherit (pkgs')
            obsitui
            nixvim-editor
            srl-tui
            gmail-mcp-auth
            bitchat-cli
            archify
            openclaw-sandbox-image
            prodev
            learnharness
            lhtui
            retrocrt
            noclip
            lore-ingest
            dripfetch
            pebble-sdk
            pebble-tool
            pypkjs
            ;
        }
      );

      homeConfigurations =
        # Host-resolved alias; requires `--impure` so currentSystem is available.
        {
          ${userName} = warnIfPure (mkHome system userName);
        }
        # Pure-safe, explicit targets: <user>-<system> for every supported platform.
        // nixpkgs.lib.genAttrs (map (s: "${userName}-${s}") systems) (
          attr: mkHome (nixpkgs.lib.removePrefix "${userName}-" attr) userName
        );
    };
}
