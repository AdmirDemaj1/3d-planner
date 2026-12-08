import { Injectable, Logger, type OnModuleDestroy } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import nodemailer, { type Transporter } from "nodemailer";
import type { Env } from "../config/env.js";
import type { RenderedMail } from "./templates.js";

/**
 * Sends transactional email over SMTP. Locally SMTP_URL points at Mailpit (http://localhost:8025).
 * The production provider is an open question (docs/open-questions.md Q11).
 * Recipient addresses are never logged (rule 6).
 */
@Injectable()
export class MailService implements OnModuleDestroy {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly from: string;

  constructor(config: ConfigService<Env, true>) {
    this.transporter = nodemailer.createTransport(config.get("SMTP_URL", { infer: true }));
    this.from = config.get("MAIL_FROM", { infer: true });
  }

  /** Sends an email. Returns false (and logs) on failure instead of failing the request. */
  async send(to: string, mail: RenderedMail): Promise<boolean> {
    try {
      await this.transporter.sendMail({ from: this.from, to, ...mail });
      return true;
    } catch (error) {
      this.logger.error(`Email "${mail.subject}" could not be sent: ${(error as Error).message}`);
      return false;
    }
  }

  onModuleDestroy(): void {
    this.transporter.close();
  }
}
