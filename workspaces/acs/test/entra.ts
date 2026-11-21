import { beforeAll, beforeEach, vi } from 'vitest';
import { azureCredentials, type AzureCredentialsOptions } from '@leyyo/cloud-azure';

/** A token as a credential of `@azure/identity` gives it. */
interface AccessToken {
  readonly token: string;
  readonly expiresOnTimestamp: number;
}

/** What the fake Entra ID does on the next token: refuse, have no credential, be down or hang. */
type FakeEntraAnswer = 'refuse' | 'no-credential' | 'down' | 'hang';

/** The fake Entra ID of a test file: the tokens it gave, the options it got, what comes next. */
export interface FakeEntra {
  /** How many tokens it gave: the last one is `<prefix>-<delivered>`. */
  readonly delivered: number;
  /** The options `credentialOf` was called with, in order. */
  readonly options: readonly AzureCredentialsOptions[];
  /** The scopes of every token asked for, in order. */
  readonly scopes: readonly (string | string[])[];
  /** What the next token requests do instead of answering. */
  readonly next: FakeEntraAnswer[];
}

/** An error of `@azure/identity`, by its name; `down` carries the network code in its cause. */
function identityError(answer: Exclude<FakeEntraAnswer, 'hang'>): Error {
  if (answer === 'down') {
    return Object.assign(new Error('connect ECONNREFUSED'), {
      name: 'AuthenticationError',
      cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
        code: 'ECONNREFUSED',
      }),
    });
  }
  return Object.assign(new Error(answer === 'refuse' ? 'AADSTS7000215' : 'no credential'), {
    name: answer === 'refuse' ? 'AuthenticationError' : 'CredentialUnavailableError',
  });
}

/**
 * Replaces `azureCredentials.credentialOf` of `@leyyo/cloud-azure` with a credential that gives
 * `<prefix>-<n>` (valid for an hour), or does what `next` asks.
 */
export function useFakeEntra(prefix = 'graph-token'): FakeEntra {
  const state = {
    delivered: 0,
    options: [] as AzureCredentialsOptions[],
    scopes: [] as (string | string[])[],
    next: [] as FakeEntraAnswer[],
  };
  const install = (): void => {
    vi.spyOn(azureCredentials, 'credentialOf').mockImplementation((options) => {
      state.options.push(options);
      return {
        getToken: (scopes): Promise<AccessToken> => {
          state.scopes.push(scopes);
          const answer = state.next.shift();
          if (answer === 'hang') {
            return new Promise<AccessToken>(() => undefined);
          }
          if (answer !== undefined) {
            return Promise.reject(identityError(answer));
          }
          state.delivered++;
          return Promise.resolve({
            token: `${prefix}-${String(state.delivered)}`,
            expiresOnTimestamp: Date.now() + 3_600_000,
          });
        },
      };
    });
  };
  // Before every test (the setup restores the mocks after each) and before a suite's own setup.
  beforeAll(install);
  beforeEach(install);
  return state;
}
