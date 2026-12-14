{ home, pkgs, ... }:

# Job search: job-grabber + job-search-resume-tailor, in the "jobs" topic.
# The my_resumes repo is cloned on the host at ~/repos/job-search/my_resumes
# and mounted at /home/sandbox/job-search, so the skills' ~/job-search/...
# paths resolve unchanged inside the sandbox (HOME=/home/sandbox).
let
  # Exactly the TeX set compile_resume.sh would otherwise fetch via nix shell
  # (the sandbox has no nix), plus poppler for its page/text checks.
  resumeTex = pkgs.texliveBasic.withPackages (
    ps: with ps; [ enumitem titlesec geometry hyperref ec cm-super ]
  );
in
{
  name = "jobs";
  topic = "jobs";

  skills = [ "job-grabber" "job-search-resume-tailor" ];

  systemPrompt = ''
    This topic is for job search. Use the job-grabber skill for searches and
    the job-search-resume-tailor skill for a single role. The resume repo is
    ~/job-search/my_resumes (a git checkout: commit and push ledger, report and
    resume changes at the end of a run). Firecrawl is available through its
    REST API with $FIRECRAWL_API_KEY (curl https://api.firecrawl.dev/v2/...);
    there is no Node or MCP in the sandbox. If you cannot spawn a sub-agent for
    tailoring, tailor inline, at most 3 roles per run. Never apply to jobs or
    contact anyone; applying happens only in the "apply" topic (/apply), so end a
    sweep by suggesting "/apply top 3" there. When a resume PDF is produced, attach it in this topic.
    Keep the chat summary short: top roles with score, company, title, link.
  '';

  command = {
    command = "jobs";
    description = "Run a job search sweep now";
  };

  binds = [ "${home}/repos/job-search:/home/sandbox/job-search:rw" ];

  # Files copied into the sandbox's secrets dir; exported as env vars there.
  secrets = {
    FIRECRAWL_API_KEY = "${home}/.config/firecrawl/api-key";
  };

  sandboxPackages = [ resumeTex pkgs.poppler-utils ];

  automations = [
    {
      name = "jobs-weekly";
      cron = "0 9 * * 0";
      tz = "Asia/Kolkata";
      timeoutSeconds = 5400;
      message = ''
        Run the weekly job-grabber sweep now, following the skill exactly
        (ledger dedupe, verification, scoring, report, persistence). Commit
        and push the my_resumes changes. Then reply with: number of new
        verified roles, the top 5 (score, company, title, apply link), any
        resume PDFs produced, and the report path.
      '';
    }
  ];
}
