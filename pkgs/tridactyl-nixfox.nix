{
  lib,
  stdenv,
  fetchurl,
  unzip,
  zip,
  python3,
}:
# Tridactyl from AMO with its `chrome_url_overrides.newtab` removed so the
# NIXFOX WebExtension owns the new-tab page. Tridactyl's content scripts cannot
# run inside another extension's page anyway; the start page implements its own
# palette + MRU shortcuts. Re-signing is not required: ESR runs with
# xpinstall.signatures.required=false in the managed NIXFOX profile.
let
  addonId = "tridactyl.vim@cmcaine.co.uk";
  version = "1.25.2";
in
stdenv.mkDerivation {
  pname = "tridactyl";
  inherit version;

  src = fetchurl {
    name = "tridactyl-${version}.xpi";
    url = "https://addons.mozilla.org/firefox/downloads/file/5404885/tridactyl_vim-1.25.2.xpi";
    hash = "sha256-d6Dc3wtq/hcI+72QxVWOxLk7gcVWgDVMory24+zZa/k=";
  };

  dontUnpack = true;
  nativeBuildInputs = [
    unzip
    zip
    python3
  ];

  buildPhase = ''
    runHook preBuild
    mkdir -p xpi
    unzip -q "$src" -d xpi
    chmod -R u+w xpi
    python3 - <<'PY'
    import json
    p = "xpi/manifest.json"
    with open(p) as f:
        manifest = json.load(f)
    manifest.pop("chrome_url_overrides", None)
    scripts = manifest.setdefault("background", {}).setdefault("scripts", [])
    if "nixfox-bridge.js" not in scripts:
        scripts.append("nixfox-bridge.js")
    with open(p, "w") as f:
        json.dump(manifest, f, separators=(",", ":"))

    # Tridactyl themes every document from userconfig.customthemes[theme]. When
    # the NIXFOX bridge updates that theme live, the styling module must also be
    # notified when customthemes changes (Tridactyl only listened to `theme`).
    for name in ("content.js", "commandline_frame.js"):
        path = "xpi/" + name
        with open(path) as f:
            src = f.read()
        needle = 'addChangeListener("theme", retheme);'
        extra = needle + '\n  addChangeListener("customthemes", retheme);'
        if 'addChangeListener("customthemes", retheme);' not in src:
            if needle not in src:
                raise SystemExit("theme listener needle missing in " + name)
            src = src.replace(needle, extra, 1)
            with open(path, "w") as f:
                f.write(src)

    # Fast insert-mode chords: jk leaves insert mode to normal mode, jl leaves
    # insert mode and opens the command line. Unlike a plain Tridactyl imap,
    # jo is only treated as a chord when k/l arrives within a short timeout, so
    # typing words containing j/k/l still works in inputs.
    chord_helpers = r"""
      var __nixfoxChordJAt = 0;
      var __nixfoxChordMs = 200;

      function __nixfoxIsEditableTarget(target) {
        try {
          var el = target;
          if (el && el.nodeType && el.nodeType !== 1) el = el.parentElement;
          if (!el || !el.tagName) return false;
          var tag = (el.tagName || "").toLowerCase();
          if (tag === "textarea" || tag === "input") return true;
          if (el.isContentEditable) return true;
          var node = el;
          while (node && node.nodeType === 1) {
            var ce = node.getAttribute && node.getAttribute("contenteditable");
            if (ce !== null && ce !== "false") return true;
            node = node.parentElement;
          }
          return false;
        } catch (_e2) {
          return false;
        }
      }

      function __nixfoxIsPlainChar(ke) {
        return (
          ke &&
          ke.type === "keydown" &&
          !ke.repeat &&
          !ke.ctrlKey &&
          !ke.metaKey &&
          !ke.altKey &&
          !ke.shiftKey &&
          typeof ke.key === "string" &&
          ke.key.length === 1
        );
      }

      function __nixfoxRemoveTypedJ(target) {
        try {
          var el = target;
          if (el && el.nodeType && el.nodeType !== 1) el = el.parentElement;
          if (!el || !el.tagName) el = document.activeElement;
          if (!el) return;
          var tag = (el.tagName || "").toLowerCase();
          if (tag === "input" || tag === "textarea") {
            var start = el.selectionStart;
            var end = el.selectionEnd;
            if (
              typeof start === "number" &&
              start === end &&
              start > 0 &&
              typeof el.value === "string" &&
              el.value.charAt(start - 1) === "j"
            ) {
              var next = el.value.slice(0, start - 1) + el.value.slice(start);
              var proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
              var desc = Object.getOwnPropertyDescriptor(proto, "value");
              if (desc && desc.set) desc.set.call(el, next);
              else el.value = next;
              try { el.setSelectionRange(start - 1, start - 1); } catch (_e3) {}
              try {
                el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "deleteContentBackward", data: null }));
              } catch (_e4) {}
            }
            return;
          }
          if (el.isContentEditable) {
            var sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
              try { sel.modify("extend", "backward", "character"); } catch (_e5) {}
              try { if (!sel.isCollapsed) document.execCommand("delete"); } catch (_e6) {}
            }
          }
        } catch (_e7) {}
      }

      function __nixfoxTryChord(keyevent) {
        if (!keyevent || keyevent.type !== "keydown") return false;
        if (keyevent.isComposing) return false;
        var editable = contentState.mode === "insert" || __nixfoxIsEditableTarget(keyevent.target);
        if (!editable) {
          __nixfoxChordJAt = 0;
          return false;
        }
        if (!__nixfoxIsPlainChar(keyevent)) {
          if (keyevent.key !== "j") __nixfoxChordJAt = 0;
          return false;
        }
        var key = keyevent.key;
        if (key === "j") {
          __nixfoxChordJAt = performance.now();
          return false;
        }
        if (key === "k" || key === "l") {
          var dt = performance.now() - __nixfoxChordJAt;
          var hadJ = __nixfoxChordJAt > 0 && dt <= __nixfoxChordMs;
          __nixfoxChordJAt = 0;
          if (!hadJ) return false;
          try {
            keyevent.preventDefault();
            keyevent.stopImmediatePropagation();
          } catch (_e8) {}
          __nixfoxRemoveTypedJ(keyevent.target);
          try {
            if (key === "k") acceptExCmd("composite unfocus ; mode normal", "content");
            else acceptExCmd("composite unfocus ; mode normal ; fillcmdline_notrail", "content");
          } catch (_e9) {}
          return true;
        }
        __nixfoxChordJAt = 0;
        return false;
      }
    """
    path = "xpi/content.js"
    with open(path) as f:
        src = f.read()
    needle = "  function acceptKey(keyevent) {\n"
    if "__nixfoxTryChord" not in src:
        if needle not in src:
            raise SystemExit("acceptKey needle missing in content.js")
        src = src.replace(
            needle,
            chord_helpers + needle + "    if (__nixfoxTryChord(keyevent)) return;\n",
            1,
        )
        with open(path, "w") as f:
            f.write(src)
    PY

    # NIXFOX live-theme bridge: talks to the NIXFOX native host (persistent
    # native-messaging port), builds Tridactyl's custom theme from its bundled
    # dark.css + the active NIXFOX palette, and keeps customthemes.nixfox in
    # storage in sync so the `:` command line, completions, hints and mode
    # indicator follow the theme without restarting Firefox.
    cat > xpi/nixfox-bridge.js <<'JS'
    "use strict";
    (function () {
      var THEME_NAME = "nixfox";
      var desiredCss = "";
      var darkCss = "";
      var lastCss = "";
      var port = null;
      var seq = 0;
      var pending = {};

      function applyCss(css) {
        if (typeof css !== "string" || !css) return Promise.resolve(false);
        return browser.storage.local
          .get("userconfig")
          .then(function (stored) {
            var config = (stored && stored.userconfig) || {};
            var themes = Object.assign({}, config.customthemes || {});
            if (themes[THEME_NAME] === css) return false;
            themes[THEME_NAME] = css;
            config.customthemes = themes;
            return browser.storage.local
              .set({ userconfig: config })
              .then(function () {
                return true;
              });
          })
          .catch(function () {
            return false;
          });
      }

      function setThemeCss(css) {
        if (typeof css !== "string" || !css) return Promise.resolve(false);
        desiredCss = css;
        return applyCss(css);
      }

      // If the rc file re-sources `colourscheme nixfox` (writing the static
      // build-time theme), put the live active-palette theme back.
      browser.storage.onChanged.addListener(function (changes, area) {
        if (area !== "local" || !desiredCss || !changes.userconfig) return;
        var next = changes.userconfig.newValue || {};
        var current = next.customthemes && next.customthemes[THEME_NAME];
        if (current !== desiredCss) {
          setTimeout(function () {
            if (desiredCss) applyCss(desiredCss);
          }, 50);
        }
      });

      function connectNative() {
        if (port) return port;
        try {
          port = browser.runtime.connectNative("nixfox");
          port.onMessage.addListener(function (msg) {
            if (!msg || typeof msg !== "object") return;
            var id = msg._id;
            if (id != null && pending[id]) {
              var done = pending[id];
              delete pending[id];
              done(msg);
            }
          });
          port.onDisconnect.addListener(function () {
            port = null;
            Object.keys(pending).forEach(function (id) {
              var done = pending[id];
              delete pending[id];
              try {
                done({ ok: false });
              } catch (_e) {}
            });
            setTimeout(refresh, 1500);
          });
        } catch (_e) {
          port = null;
        }
        return port;
      }

      function requestState() {
        var p = connectNative();
        if (!p) return Promise.resolve({ ok: false });
        var id = ++seq;
        return new Promise(function (resolve) {
          var timer = setTimeout(function () {
            delete pending[id];
            resolve({ ok: false });
          }, 5000);
          pending[id] = function (msg) {
            clearTimeout(timer);
            resolve(msg);
          };
          try {
            p.postMessage({ cmd: "getState", _id: id });
          } catch (_e) {
            clearTimeout(timer);
            delete pending[id];
            resolve({ ok: false });
          }
        });
      }

      function buildCss(theme) {
        if (!darkCss || !theme) return "";
        var v = function (key, fallback) {
          return typeof theme[key] === "string" && theme[key]
            ? theme[key]
            : fallback;
        };
        var fg = v("fg", "#ffb000");
        var bg = v("bg", "#0a0a08");
        var fgBright = v("fg_bright", "#ffcc00");
        var fgDim = v("fg_dim", "#996600");
        var border = v("border", "#805500");
        var glow = v("glow", "rgba(255, 176, 0, 0.55)");
        var accent = v("accent", "#ffbb00");
        var bgAlt = v("bg_alt", "#12100c");
        var bgFloat = v("bg_float", "#1a1612");
        var selectionBg = v("selection_bg", "#2a1f00");
        var overrides = [
          "/* NIXFOX live palette overrides for Tridactyl's dark theme. */",
          ":root {",
          "  --tridactyl-fg: " + fg + " !important;",
          "  --tridactyl-bg: " + bg + " !important;",
          "  --tridactyl-cmdl-fg: " + fg + " !important;",
          "  --tridactyl-cmdl-bg: " + bg + " !important;",
          "  --tridactyl-cmplt-fg: " + fg + " !important;",
          "  --tridactyl-cmplt-bg: " + bg + " !important;",
          "  --tridactyl-url-fg: " + bg + " !important;",
          "  --tridactyl-url-bg: " + fg + " !important;",
          "  --tridactyl-hintspan-fg: " + bg + " !important;",
          "  --tridactyl-hintspan-bg: " + fg + " !important;",
          "  --tridactyl-hint-active-fg: " + bg + " !important;",
          "  --tridactyl-hint-active-bg: " + fgBright + " !important;",
          "  --tridactyl-hint-active-outline: 1px solid " + border + " !important;",
          "  --tridactyl-hint-bg: " + bgFloat + " !important;",
          "  --tridactyl-hint-outline: 1px solid " + fg + " !important;",
          "  --tridactyl-highlight-element-color: " + glow + " !important;",
          "  --tridactyl-scrollbar-color: " + border + " " + bg + " !important;",
          "  --tridactyl-photon-colours-in-content-page-color: " + fg + " !important;",
          "  --tridactyl-photon-colours-in-content-page-background: " + bg + " !important;",
          "  --tridactyl-photon-colours-in-content-text-color: " + fg + " !important;",
          "  --tridactyl-photon-colours-in-content-selected-text: " + fgBright + " !important;",
          "  --tridactyl-photon-colours-in-content-box-background: " + bgAlt + " !important;",
          "  --tridactyl-photon-colours-in-content-box-background-hover: " + bgFloat + " !important;",
          "  --tridactyl-photon-colours-in-content-box-border-color: " + border + " !important;",
          "  --tridactyl-photon-colours-in-content-border-highlight: " + accent + " !important;",
          "  --tridactyl-photon-colours-in-content-border-focus: " + accent + " !important;",
          "  --tridactyl-photon-colours-in-content-border-color: " + border + " !important;",
          "  --tridactyl-photon-colours-in-content-link-color: " + accent + " !important;",
          "  --tridactyl-photon-colours-in-content-link-color-hover: " + fgBright + " !important;",
          "  --tridactyl-photon-colours-in-content-category-text: " + fgDim + " !important;",
          "  --tridactyl-photon-colours-in-content-category-text-selected: " + fgBright + " !important;",
          "  --tridactyl-photon-colours-in-content-item-hover: " + selectionBg + " !important;",
          "  --tridactyl-photon-colours-in-content-item-selected: " + selectionBg + " !important;",
          "  --tridactyl-photon-colours-theme-selection-background: " + selectionBg + " !important;",
          "  --tridactyl-photon-colours-theme-selection-background-hover: " + selectionBg + " !important;",
          "}",
        ].join("\n");
        return darkCss + "\n" + overrides;
      }

      function refresh() {
        return requestState()
          .then(function (res) {
            if (!res || !res.ok || !res.theme) return;
            var css = buildCss(res.theme);
            if (!css || css === lastCss) return;
            lastCss = css;
            return setThemeCss(css);
          })
          .catch(function () {});
      }

      fetch(browser.runtime.getURL("static/themes/dark/dark.css"))
        .then(function (r) {
          return r.text();
        })
        .then(function (text) {
          darkCss = text;
          return refresh();
        })
        .catch(function () {});
      setInterval(refresh, 1000);
    })();
    JS

    outxpi="$PWD/dist/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/${addonId}.xpi"
    mkdir -p "$(dirname "$outxpi")"
    (cd xpi && zip -qr -X "$outxpi" .)
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    cp -r dist/share "$out/"
    runHook postInstall
  '';

  passthru = {
    inherit addonId version;
    addonVersion = version;
    addonFileName = "${addonId}.xpi";
  };

  meta = {
    description = "Tridactyl — Vim keybindings for Firefox (NIXFOX new-tab patch)";
    platforms = lib.platforms.all;
  };
}
