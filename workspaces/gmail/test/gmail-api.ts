import { generateKeyPairSync, verify } from 'node:crypto';
import type { TestHttpReply, TestHttpRequest } from '@leyyo/test';

/** The key pair of the fake service account. */
const PAIR = generateKeyPairSync('rsa', { modulusLength: 2048 });

/** The private key of the fake service account, PEM, as its key file holds it. */
export const PRIVATE_KEY = PAIR.privateKey.export({ type: 'pkcs8', format: 'pem' });

/** The e-mail of the fake service account. */
export const CLIENT_EMAIL = 'mailer@velo-project.iam.gserviceaccount.example';

/** The claims of a JWT the fake token endpoint got, when its RS256 signature is the key's. */
export function claimsOf(request: TestHttpRequest): Readonly<Record<string, unknown>> | undefined {
  const form = new URLSearchParams(request.text);
  const [header = '', claims = '', signature = ''] = (form.get('assertion') ?? '').split('.');
  const isSigned = verify(
    'RSA-SHA256',
    Buffer.from(`${header}.${claims}`),
    PAIR.publicKey,
    Buffer.from(signature, 'base64url'),
  );
  if (!isSigned) {
    return undefined;
  }
  return JSON.parse(Buffer.from(claims, 'base64url').toString()) as Record<string, unknown>;
}

/** How Google answers the JWT grant: the token `gmail-token-<count>-<sub>`. */
export function tokenOf(request: TestHttpRequest, count: number): TestHttpReply {
  const claims = claimsOf(request);
  if (claims === undefined) {
    return {
      status: 400,
      body: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' },
    };
  }
  return {
    body: {
      access_token: `gmail-token-${String(count)}-${String(claims['sub'])}`,
      expires_in: 3599,
      token_type: 'Bearer',
    },
  };
}

/** How Gmail answers `messages.send`: the sent `Message`. */
export function sentOf(count: number): TestHttpReply {
  return {
    body: {
      id: `18f0gmail${String(count)}`,
      threadId: `18f0thread${String(count)}`,
      labelIds: ['SENT'],
    },
  };
}

/** An error answer of Google, `{ error: { code, message, errors: [{ reason }], status } }`. */
export function gmailErrorOf(code: number, reason: string, status?: string): TestHttpReply {
  return {
    status: code,
    body: {
      error: {
        code,
        message: `${reason} (fake)`,
        errors: [{ domain: 'global', reason, message: `${reason} (fake)` }],
        ...(status === undefined ? {} : { status }),
      },
    },
  };
}
