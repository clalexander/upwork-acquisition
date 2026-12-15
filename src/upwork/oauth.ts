import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import type { OAuthClientProvider, OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';

export const UPWORK_MCP_URL = 'https://mcp.upwork.com/mcp';
export const REDIRECT_PORT = 8765;

interface StoredAuth {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  tokens_saved_at?: string;
  verifier?: string;
  state?: string;
  discovery?: OAuthDiscoveryState;
}

/** Keeps the OAuth registration and tokens in one local JSON file, outside git. */
export class FileOAuthProvider implements OAuthClientProvider {
  readonly redirectUrl = `http://localhost:${REDIRECT_PORT}/callback`;
  private readonly file: string;
  private readonly onRedirect: (url: URL) => void;

  constructor(file: string, onRedirect: (url: URL) => void) {
    this.file = file;
    this.onRedirect = onRedirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Job acquisition service (local)',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    };
  }

  read(): StoredAuth {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as StoredAuth;
    } catch {
      return {};
    }
  }

  private update(patch: Partial<StoredAuth>): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ ...this.read(), ...patch }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  state(): string {
    const state = randomBytes(16).toString('hex');
    this.update({ state });
    return state;
  }
  clientInformation() {
    return this.read().client;
  }
  saveClientInformation(client: OAuthClientInformationMixed): void {
    this.update({ client });
  }
  tokens() {
    return this.read().tokens;
  }
  saveTokens(tokens: OAuthTokens): void {
    this.update({ tokens, tokens_saved_at: new Date().toISOString() });
  }
  redirectToAuthorization(url: URL): void {
    this.onRedirect(url);
  }
  saveCodeVerifier(verifier: string): void {
    this.update({ verifier });
  }
  codeVerifier(): string {
    return this.read().verifier ?? '';
  }
  saveDiscoveryState(discovery: OAuthDiscoveryState): void {
    this.update({ discovery });
  }
  discoveryState() {
    return this.read().discovery;
  }
  invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): void {
    if (scope === 'all') this.update({ client: undefined, tokens: undefined, verifier: undefined, discovery: undefined });
    else this.update({ [scope]: undefined });
  }
}
