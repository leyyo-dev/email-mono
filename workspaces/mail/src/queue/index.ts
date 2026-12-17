// Sending mail later through a job queue of @leyyo/queue (an optional peer): only this entry
// loads it, so a process that never queues a mail never needs it.
export {
  MAIL_QUEUE,
  mailQueue,
  type MailJobAttachment,
  type MailJobData,
  type MailQueue,
  type MailQueueAddInput,
  type MailQueueOptions,
  type MailQueueProcessOptions,
} from './mail-queue.ts';
