/**
 * Outbound email.
 *
 * Netlify does not provide an SMTP/email primitive, so this goes through
 * Resend's REST API over plain fetch — no SDK, so nothing extra to install or
 * keep on the Node runtime. Set RESEND_API_KEY and RESEND_FROM in the site's
 * environment variables (see DEPLOYMENT.md).
 *
 * Failures are returned, not thrown: an invoice send has to record *that* it
 * failed and why, permanently, before the error reaches the user.
 */

export const EMAIL_NOT_CONFIGURED_MESSAGE =
  "Email is not configured for this site yet, so the invoice cannot be delivered. Add RESEND_API_KEY and RESEND_FROM to your Netlify environment variables (Site configuration → Environment variables), then try again.";

export function isEmailConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.RESEND_FROM);
}

export function isValidEmail(value: unknown): value is string {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value.trim());
}

export interface EmailAttachment {
  filename: string;
  content: Uint8Array;
  contentType?: string;
}

export interface SendEmailParams {
  to: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  /** Display name on the From address; the address itself is always RESEND_FROM. */
  fromName?: string;
  attachments?: EmailAttachment[];
}

export interface SendEmailResult {
  ok: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

function fromHeader(fromName?: string) {
  const address = String(process.env.RESEND_FROM || "").trim();
  if (!fromName) return address;
  // If the operator already configured "Name <a@b.c>", leave it alone.
  if (address.includes("<")) return address;
  return `${fromName.replace(/["<>]/g, "")} <${address}>`;
}

export async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  if (!isEmailConfigured()) {
    return { ok: false, provider: "none", error: EMAIL_NOT_CONFIGURED_MESSAGE };
  }

  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromHeader(params.fromName),
        to: [params.to],
        subject: params.subject,
        html: params.html,
        ...(params.text ? { text: params.text } : {}),
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        ...(params.attachments?.length
          ? {
              attachments: params.attachments.map((a) => ({
                filename: a.filename,
                content: Buffer.from(a.content).toString("base64"),
                ...(a.contentType ? { content_type: a.contentType } : {}),
              })),
            }
          : {}),
      }),
    });

    const body = (await response.json().catch(() => null)) as
      | { id?: string; message?: string; name?: string }
      | null;

    if (!response.ok) {
      return {
        ok: false,
        provider: "resend",
        error: body?.message || `The email provider rejected the message (HTTP ${response.status}).`,
      };
    }

    return { ok: true, provider: "resend", messageId: body?.id };
  } catch (e) {
    return {
      ok: false,
      provider: "resend",
      error: e instanceof Error ? e.message : "The email provider could not be reached.",
    };
  }
}
