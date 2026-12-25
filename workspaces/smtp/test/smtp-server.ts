import { createServer, type AddressInfo, type Socket } from 'node:net';
import { simpleParser, type ParsedMail } from 'mailparser';
import { SMTPServer, type SMTPServerAddress } from 'smtp-server';

/** A message the test server took: its envelope and its MIME, parsed. */
interface TestMail {
  readonly mailFrom: string;
  readonly rcptTo: readonly string[];
  readonly raw: string;
  readonly parsed: ParsedMail;
}

/** Where the test server fails the next message, and with which reply. */
export interface TestFailure {
  readonly at: 'mail-from' | 'data';
  readonly code: number;
  readonly text: string;
}

/** Options of the test server. */
export interface TestSmtpOptions {
  /** The user and password it takes; anyone without them. */
  readonly login?: { readonly user: string; readonly password: string };
  /** Recipients it refuses with 550. */
  readonly refused?: readonly string[];
}

/** An in-process SMTP server on `127.0.0.1` and a free port, plain (no STARTTLS). */
export interface TestSmtp {
  readonly port: number;
  readonly mails: TestMail[];
  /** The next message fails with this reply. */
  failNext: TestFailure | undefined;
  /** The next messages are taken but never answered, until `close`. */
  isHanging: boolean;
  /** How long the server takes to answer a message, in milliseconds. */
  delayMs: number;
  close(): Promise<void>;
}

/** An SMTP error reply of the server; smtp-server reads `responseCode`. */
function reply(code: number, text: string): Error {
  return Object.assign(new Error(text), { responseCode: code });
}

/** Starts a test server. */
export async function startSmtp(options: TestSmtpOptions = {}): Promise<TestSmtp> {
  const { login, refused = [] } = options;
  const held: (() => void)[] = [];
  const state: TestSmtp = {
    port: 0,
    mails: [],
    failNext: undefined,
    isHanging: false,
    delayMs: 0,
    close: () => Promise.resolve(),
  };
  /** The failure of `at`, taken once. */
  const failureAt = (at: TestFailure['at']): Error | undefined => {
    const next = state.failNext;
    if (next?.at !== at) {
      return undefined;
    }
    state.failNext = undefined;
    return reply(next.code, next.text);
  };
  const server = new SMTPServer({
    disabledCommands: login === undefined ? ['STARTTLS', 'AUTH'] : ['STARTTLS'],
    allowInsecureAuth: true,
    authOptional: login === undefined,
    closeTimeout: 100,
    logger: false,
    onAuth(auth, _session, callback) {
      if (login !== undefined && auth.username === login.user && auth.password === login.password) {
        callback(null, { user: auth.username });
        return;
      }
      callback(reply(535, '5.7.8 Authentication credentials invalid'));
    },
    onMailFrom(_address, _session, callback) {
      callback(failureAt('mail-from'));
    },
    onRcptTo(address: SMTPServerAddress, _session, callback) {
      callback(
        refused.includes(address.address) ? reply(550, '5.1.1 Mailbox unavailable') : undefined,
      );
    },
    onData(stream, session, callback) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        if (state.isHanging) {
          held.push(() => {
            callback();
          });
          return;
        }
        const failure = failureAt('data');
        if (failure !== undefined) {
          callback(failure);
          return;
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        const { mailFrom, rcptTo } = session.envelope;
        void simpleParser(raw).then((parsed) => {
          state.mails.push({
            mailFrom: mailFrom === false ? '' : mailFrom.address,
            rcptTo: rcptTo.map((r) => r.address),
            raw,
            parsed,
          });
          setTimeout(callback, state.delayMs);
        });
      });
    },
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = (server as unknown as { server: { address(): AddressInfo } }).server.address();
  return Object.assign(state, {
    port: address.port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const release of held.splice(0)) {
          release();
        }
        server.close(resolve);
      }),
  });
}

/** A port of `127.0.0.1` nothing listens on. */
export async function closedPort(): Promise<number> {
  const server = new SMTPServer({ logger: false });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = (server as unknown as { server: { address(): AddressInfo } }).server.address();
  await new Promise<void>((resolve) => {
    server.close(resolve);
  });
  return port;
}

/**
 * An SMTP server that drops the connection of a message: at `MAIL FROM`, when `DATA` comes, in the
 * middle of the body, or once the whole message came, without an answer.
 */
export async function startCutting(
  cutAt: 'MAIL FROM' | 'DATA' | 'body' | 'end',
): Promise<{ readonly port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.write('220 cutting.example ESMTP\r\n');
    let isBody = false;
    let tail = '';
    socket.on('data', (chunk: Buffer) => {
      const text = chunk.toString('latin1');
      if (isBody) {
        tail = (tail + text).slice(-5);
        if (cutAt === 'body' || tail === '\r\n.\r\n') {
          socket.destroy();
        }
        return;
      }
      for (const line of text.split('\r\n').filter((i) => i !== '')) {
        if (cutAt !== 'body' && cutAt !== 'end' && line.startsWith(cutAt)) {
          socket.destroy();
          return;
        }
        isBody = line === 'DATA';
        socket.write(isBody ? '354 Go on\r\n' : '250 Ok\r\n');
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** Where a stalling server stops answering; `body`: it stops reading the message. */
export type StallPoint = 'greeting' | 'EHLO' | 'MAIL' | 'RCPT' | 'DATA' | 'body' | 'end';

/** An SMTP server that stops at a point for a while and then goes on, as a slow one does. */
export interface StallingSmtp {
  readonly port: number;
  /** Where it stalls from now on. */
  at: StallPoint | undefined;
  /** How many whole messages came, their end included. */
  readonly received: number;
  close(): Promise<void>;
}

/** Starts a server that answers everything `delayMs` late once it reached its point. */
export async function startStalling(delayMs: number, isPipelining: boolean): Promise<StallingSmtp> {
  const sockets = new Set<Socket>();
  const state = { port: 0, at: undefined as StallPoint | undefined, received: 0 };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    const answer = (point: StallPoint, text: string): void => {
      if (state.at === point) {
        setTimeout(() => socket.write(text), delayMs);
      } else {
        socket.write(text);
      }
    };
    answer('greeting', '220 stalling.example ESMTP\r\n');
    let isBody = false;
    let tail = '';
    socket.on('data', (chunk: Buffer) => {
      const text = chunk.toString('latin1');
      if (isBody) {
        tail = (tail + text).slice(-5);
        if (tail === '\r\n.\r\n') {
          state.received++;
          isBody = false;
          answer('end', '250 Queued\r\n');
        }
        return;
      }
      for (const line of text.split('\r\n').filter((i) => i !== '')) {
        if (line.startsWith('EHLO')) {
          const more = isPipelining ? '250-stalling.example\r\n250 PIPELINING\r\n' : '250 Ok\r\n';
          answer('EHLO', more);
        } else if (line === 'DATA') {
          isBody = true;
          tail = '';
          answer('DATA', '354 Go on\r\n');
          if (state.at === 'body') {
            socket.pause();
            setTimeout(() => socket.resume(), delayMs);
          }
        } else {
          answer(line.startsWith('MAIL') ? 'MAIL' : 'RCPT', '250 Ok\r\n');
        }
      }
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return Object.assign(state, {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) {
          socket.destroy();
        }
        server.close(() => {
          resolve();
        });
      }),
  });
}
