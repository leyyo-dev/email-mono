// The shared tests (they need Vitest); `@leyyo/email/testing` loads without it, so a script or
// an example can take its memory drivers and helpers next to those of other packages.
export {
  emailSuite,
  type EmailSuiteFactory,
  type EmailSuiteFailure,
  type EmailSuiteRefusal,
  type EmailSuiteTarget,
} from './suite.ts';
