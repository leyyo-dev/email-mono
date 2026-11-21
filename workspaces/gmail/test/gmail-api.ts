import type { TestHttpReply } from '@leyyo/test';

/** The key file of the fake service account, as `EMAIL_GMAIL_CREDENTIALS_JSON` holds it. */
export const KEY_JSON = JSON.stringify({
  type: 'service_account',
  client_email: 'mailer@velo-project.iam.gserviceaccount.example',
  private_key: '-----BEGIN PRIVATE KEY-----\\nfake\\n-----END PRIVATE KEY-----\\n',
});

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
