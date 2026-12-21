const jobs = {
  "whatsapp-followups": {
    path: "/api/cron/whatsapp-followups",
    method: "POST",
  },
  "refresh-stays": {
    path: "/api/cron/refresh-stays",
    method: "GET",
  },
  "lead-analysis": {
    path: "/api/cron/lead-analysis",
    method: "GET",
  },
  "agent-team": {
    path: "/api/cron/agent-team",
    method: "GET",
  },
};

const jobName = process.argv[2];
const job = jobs[jobName];

if (!job) {
  console.error("Unknown job. Allowed jobs:", Object.keys(jobs).join(", "));
  process.exit(2);
}

const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error("CRON_SECRET is not configured; refusing to call a cron endpoint.");
  process.exit(2);
}

const baseUrl = (process.env.APP_INTERNAL_URL || "http://127.0.0.1:3000").replace(/\/$/, "");
const url = new URL(job.path, baseUrl);

try {
  const response = await fetch(url, {
    method: job.method,
    headers: {
      authorization: `Bearer ${secret}`,
      "cache-control": "no-store",
    },
    signal: AbortSignal.timeout(55_000),
  });

  // Do not print response bodies or the bearer secret into cron logs.
  console.log(`[${new Date().toISOString()}] ${jobName}: HTTP ${response.status}`);
  await response.body?.cancel();

  if (!response.ok) process.exitCode = 1;
} catch (error) {
  console.error(`[${new Date().toISOString()}] ${jobName}: request failed (${error instanceof Error ? error.name : "unknown"})`);
  process.exitCode = 1;
}
