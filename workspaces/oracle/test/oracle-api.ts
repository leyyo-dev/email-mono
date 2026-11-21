import { generateKeyPairSync } from 'node:crypto';
import type { TestHttpReply } from '@leyyo/test';

/** The API signing key and the OCIDs of the tests. */
export const KEYS = {
  tenancyId: 'ocid1.tenancy.oc1..velo',
  userId: 'ocid1.user.oc1..velo',
  fingerprint: '12:34:56:78:90:ab:cd:ef:12:34:56:78:90:ab:cd:ef',
  privateKey: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    type: 'pkcs8',
    format: 'pem',
  }),
  region: 'eu-frankfurt-1',
  compartmentId: 'ocid1.compartment.oc1..velo',
};

/** How OCI answers `SubmitRawEmail`: the envelope id, the suppressed recipients. */
export function sentOf(count: number, suppressed: readonly string[] = []): TestHttpReply {
  return {
    body: {
      messageId: `<oci-${String(count)}@velo.example>`,
      envelopeId: `envelope-${String(count)}`,
      suppressedRecipients: suppressed,
    },
  };
}

/** OCI's error answer, `{ code, message }`. */
export function errorOf(status: number, code: string): TestHttpReply {
  return {
    status,
    headers: { 'opc-request-id': 'req-1' },
    body: { code, message: `${code} (fake)` },
  };
}
