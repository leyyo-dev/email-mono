# Todo

## Mail (user, 2026-11-15)

- [1][low] Add mail classes like Laravel's Mailables: a class per mail (`OrderShippedMail`) with
  its recipients, subject, body from a template of leyyo/template-mono (HTML and text) and its
  attachments; sent through the provider of the area (`workspaces.md`), or put on a queue
  (leyyo/queue-mono) and sent later; a preview of the rendered mail in development.
