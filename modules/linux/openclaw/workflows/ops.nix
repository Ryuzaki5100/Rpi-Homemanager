{ home, pkgs, ... }:

# Pi health and housekeeping: lives in the "ops" forum topic.
{
  name = "ops";
  topic = "ops";

  systemPrompt = ''
    This topic is for operating the Raspberry Pi gateway itself: health, disk,
    temperature, services, the dotfiles repo, rebuild advice. Prefer running a
    command and quoting its output over describing what you would run. Host
    paths outside the sandbox mounts are not reachable; say so instead of
    guessing.
  '';

  command = {
    command = "pistatus";
    description = "Pi + gateway health check";
  };

  automations = [
    {
      name = "ops-daily";
      cron = "0 8 * * *";
      tz = "Asia/Kolkata";
      timeoutSeconds = 600;
      message = ''
        Daily Pi check. Inside the sandbox, report in at most 6 short lines:
        disk usage of /repos and /workspace (df -h), whether /repos/dotfiles has
        uncommitted changes or unpushed commits (git status -sb), and anything
        that looks wrong. If everything is fine, say so in one line.
      '';
    }
  ];
}
