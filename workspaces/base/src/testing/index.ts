// A memory connection for tests of code that sends mail, and the shared tests of e-mail drivers
// (the suite needs Vitest).
export {
  EmailMemory,
  EmailMemorySetup,
  type EmailMemoryMessage,
  type EmailMemoryOptions,
} from './memory.ts';
export {
  emailSuite,
  type EmailSuiteFactory,
  type EmailSuiteFailure,
  type EmailSuiteRefusal,
  type EmailSuiteTarget,
} from './suite.ts';
