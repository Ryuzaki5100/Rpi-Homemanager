{ pkgs, ... }:

# Linux-only packages (no aarch64-darwin build available).
# macOS equivalents: fastfetch (for nitch), native Bluetooth/Wi-Fi, native exFAT.
{
  home.packages = with pkgs; [
   #  code-server
    nitch
    bluetuith
    wifitui
    exfatprogs
    foliate # GTK/WebKitGTK ebook reader; webkitgtk is broken on aarch64-darwin

    # `enable-linger [user]`: start systemd user services at boot without a
    # login (needs sudo once per machine; see scripts/enable-linger.sh).
    (writeShellApplication {
      name = "enable-linger";
      text = builtins.readFile ../../scripts/enable-linger.sh;
    })
  ] ++ pkgs.lib.optionals (pkgs.stdenv.hostPlatform.system == "x86_64-linux") [
    vial # keyboard configurator; x86_64-linux build only in nixpkgs
  ];
}
