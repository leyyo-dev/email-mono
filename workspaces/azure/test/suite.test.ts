import { EmailAzure } from '@leyyo/email-azure';
import { emailSuite, type EmailSuiteFailure } from '@leyyo/email/testing';
import { attachFetch, useFakeApi, type FakeAnswer } from './fake-api.ts';
import { graphErrorOf, sentOf, TENANT_ID, tokenOf } from './azure-api.ts';

/** Graph's answer for each failure the suite asks for. */
const FAILURES: Readonly<Record<EmailSuiteFailure, FakeAnswer>> = {
  authentication: graphErrorOf(401, 'InvalidAuthenticationToken'),
  quota: graphErrorOf(429, 'ApplicationThrottled'),
  timeout: 'hang',
  rejected: graphErrorOf(400, 'ErrorInvalidRecipients'),
  provider: graphErrorOf(500, 'generalException'),
  unavailable: graphErrorOf(503, 'ServiceNotAvailable'),
};

const login = useFakeApi(() => tokenOf(login.delivered));
const graph = useFakeApi((request) => sentOf(request, graph.delivered));

// The behaviour of every driver, against fakes of Entra ID and Graph.
emailSuite(1, async () => {
  attachFetch();
  const email = EmailAzure.create('suite')
    .configure({
      tenantId: TENANT_ID,
      clientId: 'client-1',
      clientSecret: 'secret-1',
      loginUrl: login.url(),
      graphUrl: graph.url(),
      from: 'Velo <noreply@velo.example>',
      callTimeoutMs: 1000,
    })
    .attach();
  await email.connect();
  return {
    email,
    // No stored templates over its API.
    refuses: ['template'],
    failNext: (failure) => graph.next.push(FAILURES[failure]),
    deliveries: () => graph.delivered,
  };
});
