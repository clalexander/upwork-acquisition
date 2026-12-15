// Read-only probe: lists tools, calls each read tool once, stores raw results in data/fixtures/upwork.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { FileOAuthProvider, UPWORK_MCP_URL } from '../../src/upwork/oauth.ts';

const root = resolve(import.meta.dirname, '../../data');
const out = resolve(root, 'fixtures/upwork');
mkdirSync(out, { recursive: true });

const provider = new FileOAuthProvider(resolve(root, 'upwork-auth.json'), () => {
  throw new Error('Sign-in needed: run signin.ts');
});
const client = new Client({ name: 'job-acquisition-spike', version: '0.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(UPWORK_MCP_URL), { authProvider: provider }));

const { tools } = await client.listTools();
writeFileSync(resolve(out, 'tools.json'), JSON.stringify(tools, null, 2));
console.log(tools.length, 'tools:', tools.map((t) => t.name).join(', '));

async function call(label: string, name: string, args: Record<string, unknown>) {
  const started = Date.now();
  const result = await client.callTool({ name: `upwork__${name}`, arguments: args });
  writeFileSync(resolve(out, `${label}.json`), JSON.stringify(result, null, 2));
  const content = result.content as { type: string; text?: string }[];
  console.log(label, `${Date.now() - started}ms`, 'isError:', Boolean(result.isError), 'structured:', Boolean(result.structuredContent), 'text chars:', content?.[0]?.text?.length);
  try {
    return (result.structuredContent ?? JSON.parse(content[0].text!)) as any;
  } catch {
    console.log('  not JSON:', content?.[0]?.text?.slice(0, 300));
  }
}

const accounts = await call('list_accounts', 'list_accounts', {});
console.log('account keys:', JSON.stringify(accounts).slice(0, 300));
const org = process.env.UPWORK_ORG_UID ?? accounts?.accounts?.[0]?.org_uid ?? accounts?.[0]?.org_uid;
const feed = await call('smart_search', 'find_jobs', { action: 'smart_search', org_uid: org, params: { mode: 'most_recent', days_posted: 1, limit: 10 } });
const search = await call('search', 'find_jobs', { action: 'search', org_uid: org, params: { title: 'aws', sort: 'recency', limit: 5, include_full_details: true } });
const first = (search?.jobs ?? feed?.jobs)?.[0];
if (first) await call('job_get', 'find_jobs', { action: 'get', org_uid: org, params: { id: first.id } });
await call('dashboard', 'get_freelancer_dashboard', { action: 'check', org_uid: org });
await call('proposals', 'list_freelancer_proposals', { action: 'list', org_uid: org, params: { limit: 5 } });
await call('invitations', 'list_freelancer_proposals', { action: 'invitations', org_uid: org, params: { limit: 5 } });
await client.close();
