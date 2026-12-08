/** Transactional email templates in English and Arabic. Keep them short and plain. */

export type MailLocale = "en" | "ar";

export interface RenderedMail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function layout(locale: MailLocale, paragraphs: string[], link?: { href: string; label: string }) {
  const dir = locale === "ar" ? "rtl" : "ltr";
  const body = paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join("");
  const button = link
    ? `<p><a href="${escapeHtml(link.href)}" style="display:inline-block;padding:10px 16px;background:#1f5e4b;color:#fff;border-radius:6px;text-decoration:none">${escapeHtml(link.label)}</a></p><p style="font-size:12px;color:#666">${escapeHtml(link.href)}</p>`
    : "";
  const html = `<!doctype html><html lang="${locale}" dir="${dir}"><body style="font-family:system-ui,sans-serif;line-height:1.5">${body}${button}</body></html>`;
  const text = [...paragraphs, ...(link ? [link.href] : [])].join("\n\n");
  return { html, text };
}

export function asMailLocale(locale: string | null | undefined): MailLocale {
  return locale === "ar" ? "ar" : "en";
}

export const templates = {
  passwordReset(locale: MailLocale, link: string, ttlMinutes: number): RenderedMail {
    if (locale === "ar") {
      return {
        subject: "إعادة تعيين كلمة المرور في هوم كرافت",
        ...layout(
          "ar",
          [
            "طلبتَ إعادة تعيين كلمة المرور.",
            `ينتهي هذا الرابط خلال ${ttlMinutes} دقيقة. إذا لم تطلب ذلك، تجاهل هذه الرسالة.`,
          ],
          { href: link, label: "إعادة تعيين كلمة المرور" },
        ),
      };
    }
    return {
      subject: "Reset your HomeCraft password",
      ...layout(
        "en",
        [
          "You asked to reset your password.",
          `This link expires in ${ttlMinutes} minutes. If you did not ask for this, ignore this email.`,
        ],
        { href: link, label: "Reset password" },
      ),
    };
  },

  vendorInvitation(locale: MailLocale, vendorName: string, link: string): RenderedMail {
    if (locale === "ar") {
      return {
        subject: `دعوة للانضمام إلى ${vendorName} على هوم كرافت`,
        ...layout("ar", [`تمت دعوتك للانضمام إلى فريق ${vendorName} في بوابة البائعين.`], {
          href: link,
          label: "قبول الدعوة",
        }),
      };
    }
    return {
      subject: `You're invited to join ${vendorName} on HomeCraft`,
      ...layout(
        "en",
        [`You have been invited to join the ${vendorName} team in the vendor portal.`],
        {
          href: link,
          label: "Accept invitation",
        },
      ),
    };
  },

  vendorDecision(
    locale: MailLocale,
    vendorName: string,
    decision: "approved" | "rejected" | "suspended",
    link: string,
    reason?: string | null,
  ): RenderedMail {
    const ar = locale === "ar";
    const subjects = {
      approved: ar ? "تمت الموافقة على طلب البائع" : "Your vendor application was approved",
      rejected: ar ? "لم تتم الموافقة على طلب البائع" : "Your vendor application was not approved",
      suspended: ar ? "تم تعليق حساب البائع" : "Your vendor account was suspended",
    };
    const lines = {
      approved: ar
        ? `تمت الموافقة على ${vendorName}. يمكنك الآن تسجيل الدخول إلى بوابة البائعين.`
        : `${vendorName} has been approved. You can now sign in to the vendor portal.`,
      rejected: ar
        ? `لم تتم الموافقة على طلب ${vendorName}. يمكنك تعديل البيانات وإعادة التقديم.`
        : `The application for ${vendorName} was not approved. You can correct the details and apply again.`,
      suspended: ar
        ? `تم تعليق ${vendorName}. تواصل مع الدعم لمزيد من المعلومات.`
        : `${vendorName} has been suspended. Contact support for more information.`,
    };
    const paragraphs = [lines[decision]];
    if (reason) paragraphs.push(`${ar ? "السبب" : "Reason"}: ${reason}`);
    return {
      subject: subjects[decision],
      ...layout(locale, paragraphs, { href: link, label: ar ? "فتح هوم كرافت" : "Open HomeCraft" }),
    };
  },

  orderPlaced(locale: MailLocale, number: string, total: string, link: string): RenderedMail {
    if (locale === "ar") {
      return {
        subject: `تم استلام طلبك ${number}`,
        ...layout(
          "ar",
          [
            `شكرًا لك! استلمنا طلبك ${number} بإجمالي ${total}.`,
            "الدفع عند التسليم. سنراسلك عند شحن الطلب.",
          ],
          { href: link, label: "عرض الطلب" },
        ),
      };
    }
    return {
      subject: `We received your order ${number}`,
      ...layout(
        "en",
        [
          `Thank you! We received order ${number}, total ${total}.`,
          "You pay on delivery. We'll email you when it ships.",
        ],
        { href: link, label: "View your order" },
      ),
    };
  },

  orderStatus(
    locale: MailLocale,
    number: string,
    status: "confirmed" | "shipped" | "delivered" | "cancelled",
    link: string,
    extra?: string | null,
  ): RenderedMail {
    const ar = locale === "ar";
    const text = {
      confirmed: ar
        ? `تم تأكيد طلبك ${number} ويجري تجهيزه.`
        : `Your order ${number} is confirmed and being prepared.`,
      shipped: ar ? `تم شحن طلبك ${number}.` : `Your order ${number} has shipped.`,
      delivered: ar
        ? `تم تسليم طلبك ${number}. نتمنى أن ينال إعجابك!`
        : `Your order ${number} was delivered. Enjoy!`,
      cancelled: ar ? `تم إلغاء طلبك ${number}.` : `Your order ${number} was cancelled.`,
    }[status];
    const paragraphs = [text];
    if (extra)
      paragraphs.push(
        status === "shipped" ? `${ar ? "رقم التتبع" : "Tracking number"}: ${extra}` : extra,
      );
    return {
      subject: ar ? `تحديث على طلبك ${number}` : `Update on your order ${number}`,
      ...layout(locale, paragraphs, { href: link, label: ar ? "عرض الطلب" : "View your order" }),
    };
  },
};
