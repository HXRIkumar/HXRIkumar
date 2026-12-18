// Fetch public GitHub data for the profile cards and save it to profile/data/github.json.
// Usage: GITHUB_TOKEN=... node profile/fetch.mjs
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const ROOT = new URL('./', import.meta.url);
const config = JSON.parse(await readFile(new URL('config.json', ROOT), 'utf8'));
const login = config.username;
const token = process.env.GITHUB_TOKEN;

if (!token) {
  console.log('fetch: GITHUB_TOKEN is not set, skipping. render.mjs will use the last saved data or sample data.');
  process.exit(0);
}

async function gql(query, variables = {}) {
  const res = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'profile-cards' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GitHub GraphQL ${res.status}: ${await res.text()}`);
  const body = await res.json();
  if (body.errors) throw new Error(`GitHub GraphQL: ${JSON.stringify(body.errors)}`);
  return body.data;
}

// 1. Profile, contribution calendar (last year) and contribution years
const { user } = await gql(
  `query($login: String!) {
    user(login: $login) {
      followers { totalCount }
      contributionsCollection {
        contributionYears
        contributionCalendar {
          totalContributions
          weeks { contributionDays { date contributionCount contributionLevel } }
        }
      }
    }
  }`,
  { login },
);
if (!user) throw new Error(`No GitHub user called ${login}`);

// 2. Own public non-fork repositories: stars and language sizes
const repos = [];
for (let after = null; ; ) {
  const data = await gql(
    `query($login: String!, $after: String) {
      user(login: $login) {
        repositories(first: 100, after: $after, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
          pageInfo { hasNextPage endCursor }
          nodes {
            name
            stargazerCount
            languages(first: 25, orderBy: { field: SIZE, direction: DESC }) { edges { size node { name color } } }
          }
        }
      }
    }`,
    { login, after },
  );
  const page = data.user.repositories;
  repos.push(...page.nodes);
  if (!page.pageInfo.hasNextPage) break;
  after = page.pageInfo.endCursor;
}

// 3. All-time commits to public repositories, one contribution year at a time
let commits = 0;
for (const year of user.contributionsCollection.contributionYears) {
  const data = await gql(
    `query($login: String!, $from: DateTime!, $to: DateTime!) {
      user(login: $login) {
        contributionsCollection(from: $from, to: $to) {
          commitContributionsByRepository(maxRepositories: 100) {
            repository { isPrivate }
            contributions { totalCount }
          }
        }
      }
    }`,
    { login, from: `${year}-01-01T00:00:00Z`, to: `${year}-12-31T23:59:59Z` },
  );
  for (const r of data.user.contributionsCollection.commitContributionsByRepository) {
    if (!r.repository.isPrivate) commits += r.contributions.totalCount;
  }
}

// 4. Public pull requests and issues opened, all time
const counts = await gql(
  `query($prs: String!, $issues: String!) {
    prs: search(query: $prs, type: ISSUE, first: 1) { issueCount }
    issues: search(query: $issues, type: ISSUE, first: 1) { issueCount }
  }`,
  { prs: `author:${login} type:pr is:public`, issues: `author:${login} type:issue is:public` },
);

const cal = user.contributionsCollection.contributionCalendar;
const LEVELS = { NONE: 0, FIRST_QUARTILE: 1, SECOND_QUARTILE: 2, THIRD_QUARTILE: 3, FOURTH_QUARTILE: 4 };
const out = {
  login,
  fetchedAt: new Date().toISOString(),
  commits,
  pullRequests: counts.prs.issueCount,
  issues: counts.issues.issueCount,
  stars: repos.reduce((sum, r) => sum + r.stargazerCount, 0),
  repos: repos.length,
  followers: user.followers.totalCount,
  repositories: repos.map((r) => ({
    name: r.name,
    stars: r.stargazerCount,
    languages: r.languages.edges.map((e) => ({ name: e.node.name, color: e.node.color, size: e.size })),
  })),
  calendar: {
    total: cal.totalContributions,
    days: cal.weeks.flatMap((w) => w.contributionDays).map((d) => ({ date: d.date, count: d.contributionCount, level: LEVELS[d.contributionLevel] ?? 0 })),
  },
};

await mkdir(new URL('data/', ROOT), { recursive: true });
await writeFile(new URL('data/github.json', ROOT), JSON.stringify(out, null, 2) + '\n');
console.log(
  `fetch: saved profile/data/github.json — ${out.commits} commits, ${out.pullRequests} PRs, ${out.issues} issues, ${out.stars} stars, ` +
    `${out.repos} repos, ${out.followers} followers, ${out.calendar.total} contributions in the last year`,
);
