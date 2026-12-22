import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env.ts';
import type { Connection, Project, ProjectSpec, ChatMessage, UserSettings } from '../types';
import { decryptSecret, encryptSecret } from '../security/vault';

export class AccountDurableObject extends DurableObject<Env> {
  private state: DurableObjectState;
  override env: Env;

  constructor(state: DurableObjectState, env: Env) {
    super(state, env);
    this.state = state;
    this.env = env;
  }

  async initializeAccount(accountId: string, userInfo: any, refreshToken?: string): Promise<void> {
    const existing = await this.state.storage.get('account');
    if (existing) return;

    await this.state.storage.put('account', {
      id: accountId,
      email: userInfo.email,
      name: userInfo.name,
      picture: userInfo.picture,
      locale: userInfo.locale,
      refresh_token: refreshToken,
      created_at: new Date().toISOString(),
    });

    // Initialize default settings
    await this.state.storage.put('settings', {
      account_id: accountId,
      language: userInfo.locale?.startsWith('ar') ? 'ar' : 'en',
      theme: 'dark',
      budget_mode: 'normal',
      private_repos: false,
      notifications: { browser: true, push: true, email: true },
      lease_default_hours: 12,
      max_lease_hours: 72,
      strict_mode: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    // Initialize empty connections
    await this.state.storage.put('connections', {});
    await this.state.storage.put('sessions', []);
  }

  async validateSession(token: string): Promise<{ valid: boolean; accountId?: string }> {
    // In real implementation, verify JWT or check KV
    // For DO, we can check if the token matches our account
    const account = await this.state.storage.get('account') as any;
    if (!account) return { valid: false };

    // Simplified - in production, verify properly
    return { valid: true, accountId: account.id };
  }

  async handleAgentWebSocket(ws: WebSocket, accountId: string): Promise<void> {
    ws.accept();

    ws.addEventListener('message', async (event) => {
      try {
        const message = JSON.parse(event.data as string);
        await this.handleAgentMessage(ws, accountId, message);
      } catch (error) {
        console.error('[AccountDO] WebSocket message error:', error);
        ws.send(JSON.stringify({ type: 'error', error: 'Invalid message format' }));
      }
    });

    ws.addEventListener('close', () => {
      console.log('[AccountDO] Agent WebSocket closed for', accountId);
    });
  }

  private async handleAgentMessage(ws: WebSocket, accountId: string, message: any): Promise<void> {
    switch (message.type) {
      case 'heartbeat':
        ws.send(JSON.stringify({ type: 'heartbeat_ack', timestamp: new Date().toISOString() }));
        break;

      case 'browser_task':
        // Forward to browser handler
        const result = await this.executeBrowserTask(accountId, message);
        ws.send(JSON.stringify({ type: 'browser_result', task_id: message.task_id, result }));
        break;

      case 'get_connections':
        const connections = await this.getConnections(accountId);
        ws.send(JSON.stringify({ type: 'connections', connections }));
        break;

      default:
        ws.send(JSON.stringify({ type: 'error', error: 'Unknown message type' }));
    }
  }

  private async executeBrowserTask(accountId: string, message: any): Promise<any> {
    // This would coordinate with the local agent's browser hands
    // For now, return a placeholder
    return {
      success: false,
      error: 'Browser execution not implemented in DO - requires local agent',
    };
  }

  async getConnections(accountId: string): Promise<Connection[]> {
    const connections = await this.state.storage.get('connections') as Record<string, Connection> || {};
    return Object.values(connections);
  }

  async createConnection(accountId: string, platform: string, method: string, credentials: any): Promise<Connection> {
    const connections = await this.state.storage.get('connections') as Record<string, Connection> || {};

    const connection: Connection = {
      id: `conn_${platform}_${Date.now()}`,
      account_id: accountId,
      platform,
      method: method as any,
      scopes: credentials.scopes || [],
      status: 'connected',
      expires_at: credentials.expires_at,
      created_at: new Date().toISOString(),
      last_used_at: new Date().toISOString(),
    };

    connections[platform] = connection;
    await this.state.storage.put('connections', connections);

    // Store the credential encrypted, scoped to this account. A plaintext key is
    // never persisted; without VAULT_KEY the connection is recorded but the key
    // is rejected rather than written in the clear.
    if (typeof credentials.api_key === 'string' && credentials.api_key.length > 0) {
      await this.storeProviderKey(accountId, platform, credentials.api_key);
    }

    return connection;
  }

  /** Encrypts and stores a provider key for this account. */
  async storeProviderKey(accountId: string, platform: string, plaintextKey: string): Promise<void> {
    const encrypted = await encryptSecret(this.env, plaintextKey);
    const keys = (await this.state.storage.get('provider_keys')) as Record<string, { encrypted: string; created_at: string }> || {};
    keys[platform] = { encrypted, created_at: new Date().toISOString() };
    await this.state.storage.put('provider_keys', keys);
  }

  /** Returns the decrypted provider key for this account, or null if none. */
  async getProviderKey(accountId: string, platform: string): Promise<string | null> {
    const keys = (await this.state.storage.get('provider_keys')) as Record<string, { encrypted: string; created_at: string }> | null;
    const entry = keys?.[platform];
    if (!entry) return null;
    return decryptSecret(this.env, entry.encrypted);
  }

  /** True when this account has a stored key for the platform. */
  async hasProviderKey(accountId: string, platform: string): Promise<boolean> {
    const keys = (await this.state.storage.get('provider_keys')) as Record<string, unknown> | null;
    return Boolean(keys?.[platform]);
  }

  /** Removes the stored key for a platform from the vault. */
  async removeProviderKey(accountId: string, platform: string): Promise<void> {
    const keys = (await this.state.storage.get('provider_keys')) as Record<string, unknown> | null;
    if (!keys || !keys[platform]) return;
    delete keys[platform];
    await this.state.storage.put('provider_keys', keys);
  }

  async revokeConnection(accountId: string, platform: string): Promise<void> {
    const connections = await this.state.storage.get('connections') as Record<string, Connection> || {};
    delete connections[platform];
    await this.state.storage.put('connections', connections);

    // A revoked connection must not leave its key retrievable. Purge the
    // encrypted key from the vault at the same time as the connection record.
    await this.removeProviderKey(accountId, platform);
  }

  async getChatHistory(accountId: string, sessionId?: string): Promise<ChatMessage[]> {
    const sessions = await this.state.storage.get('sessions') as any[] || [];
    if (sessionId) {
      const session = sessions.find(s => s.id === sessionId);
      return session?.messages || [];
    }
    // Return all messages from all sessions (flattened)
    return sessions.flatMap(s => s.messages || []);
  }

  async saveChatMessage(accountId: string, sessionId: string, message: ChatMessage): Promise<void> {
    const sessions = await this.state.storage.get('sessions') as any[] || [];
    let session = sessions.find(s => s.id === sessionId);

    if (!session) {
      session = { id: sessionId, title: message.text.slice(0, 50), messages: [], updated_at: new Date().toISOString() };
      sessions.push(session);
    }

    session.messages.push(message);
    session.updated_at = new Date().toISOString();

    // Keep only last 40 sessions, 100 messages each
    if (sessions.length > 40) sessions.shift();
    if (session.messages.length > 100) session.messages.shift();

    await this.state.storage.put('sessions', sessions);
  }

  async createProject(accountId: string, spec: ProjectSpec): Promise<Project> {
    // Projects are stored in D1 and have their own DOs
    // This just returns a reference
    return {
      id: spec.id,
      account_id: accountId,
      session_id: spec.id,
      type: spec.type,
      state: 'intake',
      spec_version: 1,
      confidential: spec.confidential || false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  async getProjects(accountId: string): Promise<Project[]> {
    // Query from D1 in real implementation
    return [];
  }

  async getProject(accountId: string, projectId: string): Promise<Project | null> {
    // Query from D1 in real implementation
    return null;
  }

  async getSettings(): Promise<UserSettings | null> {
    return await this.state.storage.get('settings') as UserSettings || null;
  }

  async updateSettings(updates: Partial<UserSettings>): Promise<UserSettings> {
    const settings = await this.getSettings() || {} as UserSettings;
    const updated = { ...settings, ...updates, updated_at: new Date().toISOString() };
    await this.state.storage.put('settings', updated);
    return updated;
  }
}
