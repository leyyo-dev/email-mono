import { beforeAll, beforeEach, vi } from 'vitest';
import { gcpCredentials, type GcpCredentialsOptions } from '@leyyo/cloud-gcp';

/** What the fake token endpoint does on the next token: refuse with a status, be down or hang. */
type FakeGoogleAnswer = { readonly status: number; readonly error: string } | 'down' | 'hang';

/** The fake Google auth of a test file: the auths made, the tokens given, what comes next. */
export interface FakeGoogle {
  /** How many tokens it gave: each is `gmail-token-<n>-<subject>`. */
  readonly delivered: number;
  /** The options of every auth `authOf` made, in order (one per mailbox). */
  readonly auths: readonly GcpCredentialsOptions[];
  /** What the next token requests do instead of answering. */
  readonly next: FakeGoogleAnswer[];
}

/** An error as google-auth-library throws it: a Gaxios error with Google's answer, or a network one. */
function tokenError(answer: Exclude<FakeGoogleAnswer, 'hang'>): Error {
  if (answer === 'down') {
    return Object.assign(new Error('request to https://oauth2.googleapis.com/token failed'), {
      code: 'ECONNREFUSED',
    });
  }
  return Object.assign(new Error(answer.error), {
    name: 'GaxiosError',
    response: { status: answer.status, data: { error: answer.error } },
  });
}

/**
 * Replaces `gcpCredentials.authOf` of `@leyyo/cloud-gcp` with an auth per mailbox whose token is
 * `gmail-token-<n>-<subject>`, kept by the auth as google-auth-library keeps it. Options with a
 * credentials JSON that is no JSON go to the real `authOf`, which refuses them.
 */
export function useFakeGoogle(): FakeGoogle {
  const state = {
    delivered: 0,
    auths: [] as GcpCredentialsOptions[],
    next: [] as FakeGoogleAnswer[],
  };
  const real = gcpCredentials.authOf.bind(gcpCredentials);
  const install = (): void => {
    vi.spyOn(gcpCredentials, 'authOf').mockImplementation(async (options) => {
      if (options.credentialsJson !== undefined && !options.credentialsJson.startsWith('{')) {
        return real(options);
      }
      state.auths.push(options);
      let kept: string | undefined;
      const auth = {
        getAccessToken: (): Promise<string> => {
          if (kept !== undefined) {
            return Promise.resolve(kept);
          }
          const answer = state.next.shift();
          if (answer === 'hang') {
            return new Promise<string>(() => undefined);
          }
          if (answer !== undefined) {
            return Promise.reject(tokenError(answer));
          }
          state.delivered++;
          kept = `gmail-token-${String(state.delivered)}-${options.subject ?? ''}`;
          return Promise.resolve(kept);
        },
      };
      return Promise.resolve(auth as unknown as Awaited<ReturnType<typeof real>>);
    });
  };
  // Before every test (the setup restores the mocks after each) and before a suite's own setup.
  beforeAll(install);
  beforeEach(install);
  return state;
}
