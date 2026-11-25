// Sending mail at a time through @leyyo/delayed (an optional peer): import it in every pod that
// runs delayed jobs, so the job class is known there.
export { EmailSendJob, type EmailSendData, type StoredAttachment } from './email-send.job.ts';
export { emailSchedule, type EmailSchedule, type EmailScheduleOptions } from './email-schedule.ts';
