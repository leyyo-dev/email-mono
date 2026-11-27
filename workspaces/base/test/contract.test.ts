import { connections } from '@leyyo/core';
import {
  EmailHost,
  EmailUnavailableError,
  emailMetrics,
  emails,
  InjectEmail,
  type EmailBase,
} from '@leyyo/email';
import { EmailMemory } from '@leyyo/email/testing';
import { dataSourceContractSuite } from '@leyyo/test/vitest';

// The contract of a data source area (the leyyo `dsr` rule), through the memory connection.
dataSourceContractSuite<EmailBase>(9, {
  area: 'email',
  tech: 'memory',
  pool: emails,
  setup: (name) => EmailMemory.create(name).configure({ from: 'noreply@velo.example' }),
  bare: (name) => EmailMemory.create(name),
  host: () => new EmailHost(),
  operate: (connection) =>
    connection.send({ to: 'zofia.wojcik@mail.example', subject: 'Hi', text: 'Hi' }),
  unavailable: EmailUnavailableError,
  failOpen: (connection, isFailing) => {
    if (connection instanceof EmailMemory) {
      connection.failOpen(
        isFailing
          ? new EmailUnavailableError({ connection: connection.name, op: 'connect' })
          : undefined,
      );
    }
  },
  drop: (connection, isDropped) => {
    if (connection instanceof EmailMemory) {
      connection.$testDrop(
        isDropped
          ? new EmailUnavailableError({ connection: connection.name, op: 'ping' })
          : undefined,
      );
    }
  },
  inject: (name) => InjectEmail(name),
  // Health checks and metrics through the core contracts, read from testTool.infra().
  infra: true,
  reset: () => {
    connections.$testReset();
    // Forgets the metrics; they are created again at their first use.
    emailMetrics.$testReset();
  },
});
