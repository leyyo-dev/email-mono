import { builtin, connections, registry } from '@leyyo/core';
import type { EmailBase } from './base.ts';
import { emails, type EmailBaseClass } from './pool.ts';
import { FQN } from './leyyo/namespace.ts';

/** What `@InjectEmail` was given. */
interface InjectEmailOptions {
  readonly cls?: EmailBaseClass<EmailBase>;
  readonly name?: string;
}

const injectEmailDef = builtin(FQN.of('InjectEmail'), () =>
  registry.define<InjectEmailOptions, 'accessor'>({
    fqn: FQN.of('InjectEmail'),
    targets: ['accessor'],
    category: 'di',
    tags: ['email'],
    replace: ({ cls, name }) => ({
      get(this: object): EmailBase {
        const connection = cls === undefined ? emails.get(name) : emails.get(cls, name);
        // The class that injects it uses it (`usedBy` of /infra/ready).
        connections.find('email', connection.name)?.use(this.constructor.name);
        return connection;
      },
    }),
  }),
);

/** The accessor decorator of `@InjectEmail`. */
type EmailAccessorDecorator<T> = <This>(
  target: ClassAccessorDecoratorTarget<This, T>,
  context: ClassAccessorDecoratorContext<This, T>,
) => ClassAccessorDecoratorResult<This, T>;

/**
 * Injects an e-mail connection of the pool, read on every access, so the order of setup and
 * bootstrap does not matter: `@InjectEmail('alerts') accessor alerts!: EmailBase`, typed with
 * `@InjectEmail(EmailSmtp, 'alerts') accessor smtp!: EmailSmtp`. Without a name it is
 * `main`; a missing connection, or one of another class, throws on access.
 */
export const InjectEmail = injectEmailDef.factory(
  <D extends EmailBase = EmailBase>(
    clsOrName?: EmailBaseClass<D> | string,
    name?: string,
  ): EmailAccessorDecorator<D> => {
    const options: InjectEmailOptions =
      typeof clsOrName === 'string'
        ? { name: clsOrName }
        : clsOrName === undefined
          ? {}
          : { cls: clsOrName, ...(name === undefined ? {} : { name }) };
    return injectEmailDef.decorate(options) as unknown as EmailAccessorDecorator<D>;
  },
);
