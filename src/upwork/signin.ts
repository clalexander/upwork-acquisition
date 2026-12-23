// One-time Upwork sign-in: registers this client, opens the browser, waits for the callback, stores tokens.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { errorText } from '../text.ts';
import { FileOAuthProvider, REDIRECT_PORT, UPWORK_MCP_URL } from './oauth.ts';

const file = resolve(process.env.DATA_DIR ?? 'data', 'upwork-auth.json');
const open = !process.argv.includes('--no-open');

const provider = new FileOAuthProvider(file, (url) => {
  console.log(`Open this address to sign in to Upwork:\n${url.href}`);
  if (open) spawn('rundll32', ['url.dll,FileProtocolHandler', url.href], { detached: true, stdio: 'ignore' }).unref();
});

const code = Promise.withResolvers<string>();
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', provider.redirectUrl);
  if (url.pathname !== '/callback') return void res.writeHead(404).end();
  const ok = url.searchParams.get('state') === provider.read().state && url.searchParams.has('code');
  res.writeHead(ok ? 200 : 400, { 'content-type': 'text/plain' });
  res.end(ok ? 'Upwork sign-in complete. You can close this tab.' : 'Sign-in failed. Check the terminal.');
  if (ok) code.resolve(url.searchParams.get('code')!);
  else code.reject(new Error(`Callback error: ${url.searchParams.get('error') ?? 'state mismatch or missing code'}`));
});

try {
  if ((await auth(provider, { serverUrl: UPWORK_MCP_URL })) === 'AUTHORIZED') {
    console.log('Already signed in; tokens are valid or were refreshed.');
  } else {
    server.listen(REDIRECT_PORT, 'localhost');
    const timer = setTimeout(() => code.reject(new Error('Timed out waiting for the sign-in')), 60 * 60_000);
    const authorizationCode = await code.promise;
    clearTimeout(timer);
    console.log('Result:', await auth(provider, { serverUrl: UPWORK_MCP_URL, authorizationCode }));
  }
  const t = provider.read().tokens;
  console.log('Token expires_in:', t?.expires_in, '| refresh token:', Boolean(t?.refresh_token), '| scope:', t?.scope);
} catch (error) {
  console.error('Sign-in failed:', errorText(error));
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
