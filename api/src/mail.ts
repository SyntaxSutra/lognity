// Sends plain text emails over any SMTP service. Without SMTP_URL nothing is sent, and
// people copy the links by hand.
import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}
export type Send = (mail: Mail) => Promise<void>;
export interface MailSettings {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
  from: string;
  plain: boolean;
}

export function smtp(s: MailSettings): Send {
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.secure,
    requireTLS: !s.plain, // never the password over an open line, except to this computer
    ...(s.user && { auth: { user: s.user, pass: s.password } }),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return async (mail) => void (await transport.sendMail({ from: s.from, ...mail }));
}

const PER_PERSON = 5; // an hour
const PER_DAY = 200; // for the whole server, so nobody can use it to flood others

export class Mailer {
  private hour = 0;
  private day = 0;
  private people = new Map<string, number>();
  private today = 0;
  constructor(
    private readonly send: Send,
    private readonly publicUrl: string,
  ) {}

  // True if the mail service took it. Never throws, and never writes an address or a link to the log.
  async post(to: string, subject: string, lines: string[]): Promise<boolean> {
    const [hour, day] = [Math.floor(Date.now() / 3_600_000), Math.floor(Date.now() / 86_400_000)];
    if (hour !== this.hour) [this.hour, this.people] = [hour, new Map()];
    if (day !== this.day) [this.day, this.today] = [day, 0];
    const sent = this.people.get(to) ?? 0;
    if (sent >= PER_PERSON || this.today >= PER_DAY) return false;
    this.people.set(to, sent + 1);
    this.today++;
    try {
      await this.send({ to, subject, text: [...lines, `Lognity, ${this.publicUrl}`].join("\n\n") + "\n" });
      return true;
    } catch (err) {
      console.error(`an email was not sent: ${(err as { code?: string }).code ?? "unknown reason"}`);
      return false;
    }
  }
  // A short note that something about the account changed. Nobody waits for it.
  tell(to: string, what: string): void {
    void this.post(to, what, [
      `${what}.`,
      "If this was you, there is nothing to do. If not, set a new password now and tell an admin.",
    ]);
  }
}

// A name that somebody chose must not put a link or a second message into our email.
export const plainName = (name: string) => (/^[\p{L}\p{N} &'’_-]+$/u.test(name) ? name : "a business");
