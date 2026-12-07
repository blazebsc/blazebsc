// Local check: runs the worker against the real GitHub API.
//   GH_TOKEN=$(gh auth token) node test-worker.mjs
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const mod = await import("./worker.js");
const env = { GITHUB_TOKEN: process.env.GH_TOKEN };
const ctx = { waitUntil() {} };

for (const q of ["?username=blazebsc", "?username=blazebsc&type=languages"]) {
  const res = await mod.default.fetch(new Request("https://x.test/api" + q), env, ctx);
  if (!res.ok) throw new Error(`${q} -> HTTP ${res.status}`);
  const svg = await res.text();
  if (!svg.startsWith("<svg")) throw new Error(`${q}: not svg`);
  if (/NaN|undefined|Infinity/.test(svg)) throw new Error(`${q}: bad value in svg`);
  if (!/fill="#[0-9a-f]{6}"/.test(svg)) throw new Error(`${q}: no colors`);
  console.log("ok", q, res.headers.get("content-type"), `${svg.length} bytes`);
}
// input validation: junk username must be refused
const bad = await mod.default.fetch(new Request("https://x.test/api?username=<script>"), env, ctx);
if (bad.status !== 400) throw new Error("junk username not rejected");
console.log("ok input validation (400 on junk username)");
