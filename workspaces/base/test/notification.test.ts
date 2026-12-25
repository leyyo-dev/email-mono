import { afterEach, beforeEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import {
  EntityNotification,
  NOTIFICATION_TOPIC,
  notifier,
  type NotificationContent,
  type NotificationDelivery,
  type NotificationRecipient,
} from '@leyyo/entity';
import { testTool } from '@leyyo/core/testing';
import { emails, EmailTimeoutError } from '@leyyo/email';
import { EmailNotificationChannel } from '@leyyo/email/notification';
import { EmailMemory } from '@leyyo/email/testing';
import { FakeEmail, fakeLibraryError } from './fake.ts';

class OrderShipped extends EntityNotification {
  readonly name = 'velo.shop.OrderShipped';
  override readonly channels = ['inbox', 'mail'];

  constructor(private readonly _orderId: string) {
    super();
  }

  override render(channel: string, recipient: NotificationRecipient): NotificationContent {
    return channel === 'mail'
      ? {
          subject: `Order ${this._orderId} shipped`,
          text: `Hello ${recipient.id}, your order is on its way.`,
          html: `<p>Your order <b>${this._orderId}</b> is on its way.</p>`,
          tags: ['orders'],
          orderId: this._orderId,
        }
      : this.toData();
  }

  toData(): NotificationContent {
    return { orderId: this._orderId };
  }
}

/** The deliveries of a notification for the mail channel, as the outbox hands them over. */
const mailDeliveries = (recipients: readonly NotificationRecipient[]): NotificationDelivery[] =>
  notifier
    .eventsOf('velo.shop.Order', recipients, new OrderShipped('o-7'))
    .map((i) => i.data as unknown as NotificationDelivery)
    .filter((i) => i.channel === 'mail');

let mail: EmailMemory;

beforeEach(async () => {
  mail = EmailMemory.create().configure({ from: 'noreply@velo.example' }).attach();
  await mail.connect();
});

afterEach(() => {
  notifier.$testReset();
  emails.$testReset();
});

describe('EmailNotificationChannel', () => {
  test('[email-t308] sends a delivery of the notifier by mail, with the subject and body the notification renders for it', async () => {
    notifier.use(new EmailNotificationChannel());
    const [delivery] = mailDeliveries([{ id: 'u-1', addresses: { mail: 'ada@velo.example' } }]);
    assert.ok(delivery !== undefined);
    await notifier.handle(NOTIFICATION_TOPIC, delivery);
    const [sent] = mail.sent;
    assert.equal(mail.sent.length, 1);
    assert.deepEqual(
      sent?.to.map((i) => i.address),
      ['ada@velo.example'],
    );
    assert.equal(sent.subject, 'Order o-7 shipped');
    assert.equal(sent.text, 'Hello u-1, your order is on its way.');
    assert.equal(sent.html, '<p>Your order <b>o-7</b> is on its way.</p>');
    assert.deepEqual(sent.tags, ['orders']);
  });

  test('[email-t309] finds the address with addressOf when the recipient gave none, and skips a delivery left without one', async () => {
    const found = new Map([['u-1', 'ada@velo.example']]);
    const channel = new EmailNotificationChannel({
      addressOf: (d) => found.get(d.recipient.id),
    });
    for (const delivery of mailDeliveries([{ id: 'u-1' }, { id: 'u-2' }])) {
      await channel.send(delivery);
    }
    assert.deepEqual(
      mail.sent.map((i) => i.to.map((t) => t.address)),
      [['ada@velo.example']],
    );
  });

  test('[email-t310] sends through the connection, sender and name it is given, with a Message-ID made from the delivery id', async () => {
    const alerts = EmailMemory.named('alerts').configure({ from: 'noreply@velo.example' }).attach();
    await alerts.connect();
    const channel = new EmailNotificationChannel({
      name: 'email',
      connection: 'alerts',
      from: 'shop@velo.example',
      messageIdDomain: 'velo.example',
    });
    assert.equal(channel.name, 'email');
    const [delivery] = mailDeliveries([{ id: 'u-1', addresses: { mail: 'ada@velo.example' } }]);
    assert.ok(delivery !== undefined);
    await channel.send(delivery);
    assert.equal(mail.sent.length, 0);
    assert.equal(alerts.sent[0]?.from.address, 'shop@velo.example');
    assert.equal(alerts.sent[0].messageId, `<${delivery.id}@velo.example>`);
  });

  test('[email-t311] rejects content without a subject or body, so the delivery stays in the outbox', async () => {
    const channel = new EmailNotificationChannel();
    const [delivery] = mailDeliveries([{ id: 'u-1', addresses: { mail: 'ada@velo.example' } }]);
    assert.ok(delivery !== undefined);
    await assert.rejects(channel.send({ ...delivery, content: { orderId: 'o-7' } }));
    assert.equal(mail.sent.length, 0);
  });

  test('[email-t334] says whether a failed mail may have gone; with a Message-ID of its own it may be sent again', async () => {
    const fake = FakeEmail.create('fake').configure({ from: 'noreply@velo.example' }).attach();
    await fake.connect();
    const channel = new EmailNotificationChannel({ connection: 'fake' });
    const [delivery] = mailDeliveries([{ id: 'u-1', addresses: { mail: 'ada@velo.example' } }]);
    assert.ok(delivery !== undefined);
    const failWith = (failure: Error): Promise<unknown> => {
      fake.native.next = failure;
      return testTool.rejectionOf(channel.send(delivery));
    };
    const lost = await failWith(fakeLibraryError({ code: 'ECONNRESET' }));
    assert.equal(channel.isUncertain(lost), true);
    assert.equal(
      new EmailNotificationChannel({ messageIdDomain: 'velo.example' }).isUncertain(lost),
      false,
    );
    assert.equal(
      channel.isUncertain(await failWith(fakeLibraryError({ code: 'ECONNREFUSED' }))),
      false,
    );
    assert.equal(channel.isUncertain(new EmailTimeoutError({ op: 'connect' })), false);
  });
});
