{ config, lib, pkgs, ... }:

# Local tooling for agent-driven video editing (raw footage -> edited video).
# ffmpeg itself comes from packages.nix; this adds speech-to-text, silence
# cutting, scene/audio analysis, animation engines and `vedit`, which turns an
# edit plan into a video. Footage never leaves the machine.
# The editing judgement lives in skills/video-editor.
let
  isDarwin = pkgs.stdenv.hostPlatform.isDarwin;

  whisperRev = "5359861c739e955e79d9a303bcbc70fb988958b1";
  fetchWhisper =
    name: sha256:
    pkgs.fetchurl {
      inherit name sha256;
      url = "https://huggingface.co/ggerganov/whisper.cpp/resolve/${whisperRev}/${name}";
    };

  # Apple Silicon runs the 1.6 GB turbo model on the GPU; the Pi gets the
  # 490 MB model, which is what its CPU and disk can reasonably take.
  whisperModel =
    if isDarwin then
      fetchWhisper "ggml-large-v3-turbo.bin" "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69"
    else
      fetchWhisper "ggml-small.bin" "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b";

  # Voice activity detection: stops Whisper inventing words over game audio
  # and silence.
  vadModel = pkgs.fetchurl {
    url = "https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/ggml-silero-v5.1.2.bin";
    sha256 = "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf";
  };

  # Exposed only as `video-python`, so it does not collide with the plain
  # python3 from epub.nix.
  pythonEnv = pkgs.python3.withPackages (
    ps: with ps; [
      numpy
      pillow
      opencv4 # frames, faces, motion
      scenedetect # shot boundaries
      librosa # beats, loudness peaks, laughs/screams
      soundfile
    ]
  );
  videoPython = pkgs.writeShellScriptBin "video-python" ''exec ${pythonEnv}/bin/python3 "$@"'';

  videoTranscribe = pkgs.writeShellApplication {
    name = "video-transcribe";
    runtimeInputs = [
      pkgs.ffmpeg
      pkgs.whisper-cpp
    ];
    text = ''
      export VIDEO_WHISPER_MODEL="''${VIDEO_WHISPER_MODEL:-${whisperModel}}"
      export VIDEO_VAD_MODEL="''${VIDEO_VAD_MODEL:-${vadModel}}"
      exec ${lib.getExe pkgs.python3} ${./video-editor/transcribe.py} "$@"
    '';
  };

  # Animation libraries, pinned and read-only. Bump rev + hash together.
  pixelfx = pkgs.fetchFromGitHub {
    owner = "patch-gg";
    repo = "pixelfx";
    rev = "5294518ce7c72e48b6100a744596e0acf57f2826";
    hash = "sha256-dS0IuRwoOQYoPgDqCtgueyo9KPk5uAo6awhYjneaXsU=";
  };
  shotcraft = pkgs.fetchFromGitHub {
    owner = "Vincentwei1021";
    repo = "video-shotcraft";
    rev = "ea1eaab4ede71761e7c12ae0ddfb00d364e845b0";
    hash = "sha256-QJeuPdO2dEoC5/CFLqNbGWobD5NnSJ69kAMjDVWfYZk=";
  };
  opuscar = pkgs.fetchFromGitHub {
    owner = "lemomo-ai";
    repo = "lemo-opuscar";
    rev = "439b98af08b04400f8fd8a8dd19cd773c0c96532";
    hash = "sha256-JX/IJxf8Tx8Yb0eO9Gk+mdXPS8QPNOn8GPv/kTgWxCY=";
  };

  # Remotion project template; the caption font is bundled so renders do not
  # depend on what is installed.
  motionKit = pkgs.runCommandLocal "video-motion-kit" { } ''
    cp -r ${./video-editor/motion} $out
    chmod -R u+w $out
    mkdir $out/public
    cp ${pkgs.montserrat}/share/fonts/otf/Montserrat-Black.otf $out/public/
  '';

  remocn = pkgs.fetchFromGitHub {
    owner = "Remocn";
    repo = "remocn";
    rev = "7a7e03f67858f1959d5d404eada792ccca212bd1";
    hash = "sha256-Uys0UGqdI83+fSOGn04LDdhN/+Dr1Z7TwdO9WnpExbk=";
  };

  vedit = pkgs.writeShellApplication {
    name = "vedit";
    runtimeInputs = [
      pkgs.ffmpeg
      pkgs.nodejs
      pkgs.manim
      videoTranscribe
    ];
    text = ''
      export VEDIT_PIXELFX="${pixelfx}"
      export VEDIT_MOTION_KIT="${motionKit}"
      export VEDIT_REMOCN="${remocn}"
      export VEDIT_PLAYER="${./video-editor/player.html}"
      export VIDEO_FONTS_DIR="${pkgs.montserrat}/share/fonts"
      exec ${pythonEnv}/bin/python3 ${./video-editor/vedit.py} "$@"
    '';
  };
in
{
  home.packages = [
    vedit
    pkgs.whisper-cpp # whisper-cli
    pkgs.auto-editor # silence cutting, Resolve/Premiere timeline export
    pkgs.sox # sound effects and audio measurement
    pkgs.mediainfo
    pkgs.montserrat # bold caption font
    videoPython
    videoTranscribe
  ];

  home.sessionVariables = {
    VIDEO_WHISPER_MODEL = "${whisperModel}";
    VIDEO_VAD_MODEL = "${vadModel}";
    # A writable checkout, not the store: edits teach it.
    VIDEO_STYLE_DIR = "${config.home.homeDirectory}/dotfiles/video-style";
    # Read by the video-editor skill for recipes and styles.
    VIDEO_SHOTCRAFT = "${shotcraft}";
    VIDEO_OPUSCAR = "${opuscar}";
    VIDEO_PIXELFX = "${pixelfx}";
    VIDEO_FONTS_DIR = "${pkgs.montserrat}/share/fonts";
  };
}
