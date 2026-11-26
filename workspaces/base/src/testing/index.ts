// A memory connection for tests of code that sends mail; the shared tests of e-mail drivers (they
// need Vitest) are in `@leyyo/email/testing/suite`.
export {
  EmailMemory,
  EmailMemorySetup,
  type EmailMemoryMessage,
  type EmailMemoryOptions,
} from './memory.ts';
