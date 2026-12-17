import {
  dataSourcePools,
  DeveloperError,
  type DataSourceClass,
  type DataSourcePool,
} from '@leyyo/core';
import type { EmailBase } from './base.ts';
import { emailHooks, type EmailHook } from './hooks.ts';

/**
 * A class of e-mail connections, abstract ones included. Only its prototype and name are needed, so
 * classes with a protected constructor (every driver) fit too.
 */
export type EmailBaseClass<D extends EmailBase> = DataSourceClass<D>;

/**
 * The e-mail connections of the process, by name: the pool of `@leyyo/core`.
 * A read attaches the setups left without `.attach()` first.
 */
export type EmailPool = DataSourcePool<EmailBase, EmailHook>;

/** The e-mail connections of the process: `emails.get('reports')`. */
export const emails: EmailPool = dataSourcePools.create<EmailBase, EmailHook>({
  hooks: emailHooks,
  resetKey: 'leyyo.email.emails',
  errors: {
    notFound: (name) =>
      new DeveloperError('leyyo.email.not-found', 'No e-mail connection of this name', {
        name,
        hint: 'Only the connections the application attached (or set up and built at start) are in the pool.',
        fix: `Attach it in the setup of the application: EmailSmtp.named('${name}').configure({ ... }).attach(), or ask for a name it has.`,
      }),
    wrongClass: (name, expected, found) =>
      new DeveloperError(
        'leyyo.email.wrong-class',
        'The e-mail connection of this name is of another class',
        {
          name,
          expected,
          actual: found.constructor.name,
          hint: 'The pool holds one connection per name; the class asked for must be its driver class or a parent of it.',
          fix: `Ask for emails.get(${found.constructor.name}, '${name}'), or attach a ${expected} under another name.`,
        },
      ),
    duplicateName: (connection) =>
      new DeveloperError(
        'leyyo.email.duplicate-name',
        'An e-mail connection of this name is already attached',
        {
          name: connection.name,
          hint: 'Names are unique in the pool; a second connection of one name would hide the first.',
          fix: "Give each connection its own name: EmailSmtp.named('reports').configure({ ... }), or attach the setup once.",
        },
      ),
  },
});
