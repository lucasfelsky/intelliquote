import { logger } from '../lib/logger';
import type { Mailer, MailMessage, MailSendResult } from './Mailer';

/**
 * Mailer do ambiente de demonstracao: nao envia nada. Loga SO o assunto e
 * contagens (nunca e-mail, corpo, token ou link).
 */
export class DemoMailer implements Mailer {
  async send(msg: MailMessage): Promise<MailSendResult> {
    logger.info(
      {
        subject: msg.subject,
        toCount: msg.to.length,
        ccCount: msg.cc?.length ?? 0,
        attachmentCount: msg.attachments?.length ?? 0,
      },
      'demo_mail_simulated',
    );
    return {
      providerMessageId: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      status: 'sent',
    };
  }

  async sendBulk(msgs: MailMessage[]): Promise<MailSendResult[]> {
    const results: MailSendResult[] = [];
    for (const msg of msgs) {
      results.push(await this.send(msg));
    }
    return results;
  }
}
