// Self-hosted GitHub stats cards on Cloudflare Workers.
// Replaces github-readme-stats' public Vercel instance, which keeps getting paused.
//
//   GET /api?username=<login>                 -> stats card SVG
//   GET /api?username=<login>&type=languages  -> top-languages card SVG
//
// Auth: GITHUB_TOKEN secret binding (GitHub GraphQL). Cards are edge-cached 1h.

const FF = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

const QUERY = `query($login:String!){
  user(login:$login){
    followers{totalCount}
    repositories(privacy:PUBLIC,ownerAffiliations:OWNER,isFork:false,first:100,orderBy:{field:STARGAZERS,direction:DESC}){
      totalCount
      nodes{ stargazerCount languages(first:6){edges{size node{name}}} }
    }
    repositoriesContributedTo(first:1){totalCount}
    contributionsCollection{
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
    }
  }
}`;

// subset of GitHub's linguist colors; unknown languages fall back to grey
const COLORS = {
  JavaScript: "#f1e05a", TypeScript: "#3178c6", HTML: "#e34c26", CSS: "#563d7c",
  Python: "#3572A5", Rust: "#dea584", Go: "#00ADD8", Shell: "#89e051",
  C: "#555555", "C++": "#f34b7d", "C#": "#178600", Java: "#b07219",
  Kotlin: "#A97BFF", Swift: "#F05138", Ruby: "#701516", PHP: "#4F5D95",
  Lua: "#000080", Vue: "#41b883", Svelte: "#ff3e00", Markdown: "#083fa1",
  MDX: "#fcb32c", SCSS: "#c6538c", Zig: "#ec915c", Dockerfile: "#384d54",
  Nix: "#7e7eff", Astro: "#ff5a03", "Jupyter Notebook": "#DA5B0B",
};

const fmt = n => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : `${n}`);
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const colorFor = l => COLORS[l] || "#8b949e";

function statsCard(name, d) {
  const rows = [
    ["Total Stars", d.stars, "#e3b341"],
    ["Commits (this year)", d.commits, "#3fb950"],
    ["Total PRs", d.prs, "#58a6ff"],
    ["Total Issues", d.issues, "#f85149"],
    ["Repositories", d.repos, "#bc8cff"],
    ["Followers", d.followers, "#39c5cf"],
    ["Contributed to", d.contributedTo, "#3fb950"],
  ];
  const row = (x, y, [l, v, c]) =>
    `<text x="${x}" y="${y}" font-size="13" fill="#8b949e" font-family="${FF}">${esc(l)}</text>` +
    `<text x="${x + 195}" y="${y}" text-anchor="end" font-size="15" font-weight="700" fill="${c}" font-family="${FF}">${fmt(v)}</text>`;
  let body = "";
  rows.forEach((r, i) => (i < 4 ? (body += row(35, 78 + i * 32, r)) : (body += row(270, 78 + (i - 4) * 32, r))));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="200" viewBox="0 0 500 200" role="img">
<rect width="500" height="200" rx="10" fill="#0d1117" stroke="#30363d"/>
<text x="30" y="42" font-size="17" font-weight="700" fill="#e6edf3" font-family="${FF}">${esc(name)}'s GitHub stats</text>
${body}
</svg>`;
}

function langsCard(name, langs) {
  const total = langs.reduce((a, [, b]) => a + b, 0) || 1;
  const row = ([l, b], i) => {
    const x = 35 + (i % 2) * 235;
    const y = 78 + Math.floor(i / 2) * 26;
    return `<rect x="${x}" y="${y - 11}" width="12" height="12" rx="3" fill="${colorFor(l)}"/>` +
      `<text x="${x + 18}" y="${y}" font-size="13" fill="#e6edf3" font-family="${FF}">${esc(l)}` +
      `<tspan fill="#8b949e"> ${(100 * b / total).toFixed(1)}%</tspan></text>`;
  };
  let x = 30;
  const bar = langs.map(([l, b]) => {
    const w = (440 * b) / total;
    const seg = `<rect x="${x.toFixed(1)}" y="170" width="${w.toFixed(1)}" height="10" rx="2" fill="${colorFor(l)}"/>`;
    x += w;
    return seg;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="200" viewBox="0 0 500 200" role="img">
<rect width="500" height="200" rx="10" fill="#0d1117" stroke="#30363d"/>
<text x="30" y="42" font-size="17" font-weight="700" fill="#e6edf3" font-family="${FF}">${esc(name)}'s top languages</text>
${langs.map(row).join("\n")}
${bar}
</svg>`;
}

function langBytes(u) {
  const m = new Map();
  for (const r of u.repositories.nodes)
    for (const e of r.languages?.edges ?? [])
      m.set(e.node.name, (m.get(e.node.name) || 0) + e.size);
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, 8);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const user = (url.searchParams.get("username") || "").trim();
    const wantLangs = url.searchParams.get("type") === "languages";
    if (!/^[A-Za-z0-9-]{1,39}$/.test(user))
      return new Response("usage: /api?username=<github-login>[&type=languages]", { status: 400 });

    const cacheKey = new Request(url.toString(), { method: "GET" });
    const hit = await caches.default.match(cacheKey);
    if (hit) return hit;

    let j;
    try {
      const r = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: {
          Authorization: `bearer ${env.GITHUB_TOKEN}`,
          "Content-Type": "application/json",
          "User-Agent": "gh-stats-card",
        },
        body: JSON.stringify({ query: QUERY, variables: { login: user } }),
      });
      j = await r.json();
    } catch {
      return new Response("github api unreachable", { status: 502 });
    }
    const u = j?.data?.user;
    if (!u) return new Response(j?.errors?.[0]?.message || "user not found", { status: 404 });

    const cc = u.contributionsCollection;
    const svg = wantLangs
      ? langsCard(user, langBytes(u))
      : statsCard(user, {
          stars: u.repositories.nodes.reduce((a, r) => a + r.stargazerCount, 0),
          commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
          prs: cc.totalPullRequestContributions,
          issues: cc.totalIssueContributions,
          repos: u.repositories.totalCount,
          followers: u.followers.totalCount,
          contributedTo: u.repositoriesContributedTo.totalCount,
        });

    const res = new Response(svg, {
      headers: {
        "Content-Type": "image/svg+xml",
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      },
    });
    ctx.waitUntil(caches.default.put(cacheKey, res.clone()));
    return res;
  },
};
