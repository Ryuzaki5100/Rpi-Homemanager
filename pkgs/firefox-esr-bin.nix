# Mozilla's own Firefox ESR build for macOS. nixpkgs' firefox-esr often has no
# cached darwin build, and compiling it locally takes hours or never finishes.
#
# To update: change `version`, and take the hash of "mac/en-US/Firefox <version>.dmg" from
# https://releases.mozilla.org/pub/firefox/releases/<version>/SHA512SUMS
{ lib, firefox-esr, firefox-bin-unwrapped, wrapFirefox, fetchurl }:
let
  version = "153.9.0esr";
  unwrapped = (firefox-bin-unwrapped.override { applicationName = "Firefox ESR"; }).overrideAttrs (_: {
    pname = "firefox-esr-bin-unwrapped";
    inherit version;
    src = fetchurl {
      name = "firefox-${version}.dmg";
      url = "https://releases.mozilla.org/pub/firefox/releases/${version}/mac/en-US/Firefox%20${version}.dmg";
      sha512 = "471e851548b55036461f326f7d44726ae8015d45275843ad53bfd92f1227cee901c19cab3f86ca9c03baf142e83e5db70e17a74c0d0bcc512cbcf1612c481526";
    };
  });
in
lib.warnIf (lib.versionOlder (lib.removeSuffix "esr" version) (lib.removeSuffix "esr" firefox-esr.version))
  "firefox-esr-bin is ${version} but nixpkgs has ${firefox-esr.version}: update pkgs/firefox-esr-bin.nix for its security fixes"
  (wrapFirefox unwrapped { pname = "firefox-esr-bin"; nameSuffix = "-esr"; })
