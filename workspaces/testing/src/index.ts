// The shared tests of the email packages. They need Vitest, so they live in this test-only
// package (a dev dependency); the fakes that need no Vitest stay in `@leyyo/email/testing`.
import './leyyo/guard.ts';

export {
  emailSuite,
  type EmailSuiteFactory,
  type EmailSuiteFailure,
  type EmailSuiteRefusal,
  type EmailSuiteTarget,
} from './suite.ts';
export { emailTransportCheck, type EmailTransportCase } from './transport.ts';
