import type { Env } from '../env';
import type { ProviderKeyResolver } from '../types';

/**
 * Builds a key resolver backed by an account's per-account vault.
 *
 * The router asks this for the account's own key before falling back to the
 * deployer's shared secret. Keys never leave the account that stored them: the
 * resolver reads from the account's Durable Object, which is scoped to that one
 * account, and the vault decrypts only with the server-side VAULT_KEY.
 */
export function createAccountKeyResolver(env: Env, accountId: string): ProviderKeyResolver {
  return {
    async resolve(provider: string): Promise<string | undefined> {
      const stub = env.ACCOUNT_DO.get(env.ACCOUNT_DO.idFromName(accountId));
      const key = await stub.getProviderKey(accountId, provider);
      return key ?? undefined;
    },
  };
}
