/* ==========================================================================
   QUOTE / INVOICE EMAIL

   Sends the customer the link to view and accept their quote (or to see an
   invoice). Same letterhead as the other mail. Never throws - the caller
   decides what to do with { sent }.
   ========================================================================== */

const nodemailer = require('nodemailer');
const logger = require('firebase-functions/logger');

const SELLER = {
    name: 'SoundzGood Whitsundays',
    legal: process.env.SG_LEGAL_NAME || '',
    abn: process.env.SG_ABN || '',
    email: process.env.SG_FROM_EMAIL || 'bookings@soundzgood.com.au',
    site: 'www.soundzgood.com.au',
    // bank transfer details - KEEP IN STEP with SELLER in js/site/quote-view.js
    bankName: 'SoundzGood Whitsundays',
    bankBsb: '014504',
    bankAcc: '815818305'
};
const OFFICE = process.env.SG_OFFICE_EMAIL || 'info@soundzgood.com.au';

const money = (c) => '$' + (Math.round(c || 0) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function esc(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function transport() {
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
    if (!user || !pass) return null;
    return nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
}

/*  Production jobs (not DJ bookings): the customer can share the gear list
    (no prices) with their band, tour manager or tech from their quote page. */

function docLabel(q) {
    return q.kind === 'invoice' ? 'invoice' : 'quote';
}

/*  The words Max can change in Preview & send: subject, heading and message.
    opts.updated: it went out before, so the wording says "updated".
    opts.subject / opts.heading / opts.message: his edits (plain text) win.
    An update lists what changed since the last send (lib/quote-changes.js). */
function wording(q, opts = {}) {
    // the customer's purchase order number, if they gave one ("4471" or "PO-4471" -> "PO 4471" / "PO-4471")
    const poRaw = String((q.customer && q.customer.poNumber) || '').trim();
    const po = poRaw ? ', ' + (/^PO\b/i.test(poRaw) ? poRaw : 'PO ' + poRaw) : '';
    const docRef = q.kind === 'invoice' ? q.invoiceNumber || q.number : q.number;
    const ref = docRef + po;
    const who = greetName(q.customer && q.customer.name);
    const ev = q.customer && q.customer.eventName ? ' for ' + q.customer.eventName : '';
    const ch = whatChanged(q, opts);
    // an update: plain sentences explaining it; the was / now table sits under the message
    const changed = ch
        ? `\n\nWe've updated your ${docLabel(q)}${ev} (${ref}) to reflect the final details of your event.` +
          ch.items.map((c) => (c.note ? '\n\n' + c.note : '')).join('') +
          '\n\nA summary of the changes is below.'
        : '';
    const pick = (v, d, max) =>
        String(v || '')
            .trim()
            .slice(0, max) || d;
    return {
        subject: pick(opts.subject, `Your ${opts.updated ? 'updated ' : ''}${docLabel(q)} ${docRef}${po} from SoundzGood`, 200),
        heading: pick(opts.heading, `Your ${docLabel(q)} ${opts.updated ? 'has been updated' : 'is ready'}`, 120),
        message: pick(
            opts.message,
            changed
                ? `Hi ${who},${changed}`
                : `Hi ${who},

Here's your ${opts.updated ? 'updated ' : ''}${docLabel(q)}${ev} (${ref}).`,
            3000
        ),
        changes: ch
    };
}

/*  "Emma WHYBIRD" -> "Emma"; a business name ("Grand View Hotel - Bowen") stays whole. */
function greetName(name) {
    const n = String(name || '').trim();
    if (!n) return 'there';
    const words = n.split(/\s+/);
    const business =
        /\b(hotel|club|pty|ltd|inc|council|school|church|bar|pub|tavern|resort|group|events?|productions?|association|farmers|services|co)\b|[-&@\d]/i;
    if (words.length < 2 || words.length > 3 || business.test(n)) return n;
    const w = words[0];
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/*  What changed since the last send: { items, wasCents, nowCents } or null. */
function whatChanged(q, opts) {
    if (!opts.updated) return null;
    const items = require('./quote-changes').changes(q.sentSnapshot, q);
    if (!items || !items.length) return null;
    return { items, wasCents: (q.sentSnapshot || {}).totalCents || 0, nowCents: Math.round(q.totalCents || 0) };
}

/*  The "Summary of changes" box: one column, so it reads on a phone.
    Each change: name / what it was -> what it is / $was -> $now. */
function changesTable(ch) {
    if (!ch) return '';
    const row = 'padding:10px 14px;border-bottom:1px solid #eee;font-size:14px;color:#111;line-height:1.5;';
    const rows = ch.items
        .map(
            (c) =>
                `<div style="${row}"><b>${esc(c.name)}</b>` +
                (c.was || c.now ? `<br><span style="color:#555;">${esc(c.was)} &rarr; ${esc(c.now)}</span>` : '') +
                `<br><span style="color:#888;text-decoration:line-through;">${esc(money(c.wasCents))}</span> &nbsp;<b>${esc(money(c.nowCents))}</b> <span style="color:#888;font-size:12px;">ex GST</span></div>`
        )
        .join('');
    return `<div style="border:1px solid #eee;border-radius:10px;margin:0 0 20px;overflow:hidden;">
        <p style="margin:0;padding:10px 14px;background:#fafafa;border-bottom:1px solid #eee;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#b25b00;">Summary of changes</p>
        ${rows}
        <div style="padding:10px 14px;font-size:14px;color:#111;"><b>Total (incl GST)</b><br><span style="color:#888;text-decoration:line-through;">${esc(money(ch.wasCents))}</span> &nbsp;<b>${esc(money(ch.nowCents))}</b></div>
      </div>`;
}

/*  How to accept: quotes not yet accepted only. Pay-in-full quotes skip the deposit words. */
function acceptSteps(q) {
    if (q.kind === 'invoice' || q.acceptedAt || payState(q).paid > 0) return null;
    return {
        steps: [
            'Tap <b>View &amp; accept your quote</b> above.',
            'Scroll to <b>Accept &amp; secure your booking</b> at the bottom.',
            q.payFull
                ? 'Choose how you&rsquo;d like to pay: bank transfer or card.'
                : 'Choose how you&rsquo;d like to pay: bank transfer or card, deposit or in full.',
            'Agree to the <b>Terms &amp; Conditions</b>, then press <b>Accept</b>.'
        ],
        after: 'Your date is secured once you accept your quote. Please pay by the due dates on your invoice to avoid late fees.'
    };
}
/*  Paid so far (Max, 9 Dec 2026): a paid job shows PAID, not the total as if it's owing.
    { paid, owing, full } - full = nothing left to pay. */
function payState(q) {
    const paid = Math.max(0, Math.round(q.amountPaidCents || 0));
    const owing = Math.max(0, Math.round(q.totalCents || 0) + Math.round(q.lateFeeCents || 0) - paid);
    return { paid, owing, full: paid > 0 && owing === 0 };
}
const plain = (h) =>
    h
        .replace(/<[^>]+>/g, '')
        .replace(/&amp;/g, '&')
        .replace(/&rsquo;/g, "'");

function html(q, link, opts = {}) {
    const pay = payState(q);
    const verb = pay.paid > 0 || q.kind === 'invoice' ? 'View your ' + docLabel(q) : 'View &amp; accept your quote';
    const w = wording(q, opts);
    const how = acceptSteps(q);

    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><style>:root{color-scheme:light only;supported-color-schemes:light only}</style></head><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:auto;background:#fff;border-radius:10px;overflow:hidden;">
    <div style="background:#111;padding:24px;">
      <p style="margin:0;color:#ff6b00;font-size:12px;letter-spacing:2px;text-transform:uppercase;">SoundzGood Whitsundays</p>
      <h1 style="margin:6px 0 0;color:#fff;font-size:22px;">${esc(w.heading)}</h1>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 16px;font-size:15px;color:#111;line-height:1.6;white-space:pre-wrap;">${esc(w.message)}</p>
      ${changesTable(w.changes)}
      ${
          pay.full
              ? `<div style="background:#ecfdf3;border:1px solid #abefc6;border-radius:10px;padding:16px 20px;margin:0 0 20px;text-align:center;">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#067647;">Paid in full</p>
        <p style="margin:0;font-size:28px;font-weight:bold;color:#067647;">&#10003; ${esc(money(pay.paid))}</p>
        <p style="margin:6px 0 0;font-size:13px;color:#555;">Thank you &mdash; nothing more to pay.</p>
      </div>`
              : `<div style="background:#fff7ef;border:1px solid #ffd9b3;border-radius:10px;padding:16px 20px;margin:0 0 20px;text-align:center;">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#b25b00;">${pay.paid ? 'Balance owing' : 'Total (incl GST)'}</p>
        <p style="margin:0;font-size:28px;font-weight:bold;color:#111;">${esc(money(pay.paid ? pay.owing : q.totalCents))}</p>
        ${pay.paid ? '<p style="margin:6px 0 0;font-size:13px;color:#555;">Total ' + esc(money(q.totalCents)) + ' &middot; Paid ' + esc(money(pay.paid)) + '</p>' : ''}
      </div>`
      }
      ${opts.pdf ? '<p style="margin:0 0 16px;font-size:14px;color:#555;text-align:center;">Your invoice is attached as a PDF.</p>' : ''}
      <p style="text-align:center;margin:0 0 22px;">
        <a href="${esc(link)}" style="display:inline-block;background:#ff6b00;color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:13px 26px;border-radius:10px;">${verb} &rarr;</a>
      </p>
      ${
          how
              ? `<p style="margin:0 0 6px;font-size:15px;font-weight:bold;color:#111;">To accept your quote:</p>
      <ol style="margin:0 0 10px;padding-left:22px;font-size:14px;color:#111;line-height:1.7;">${how.steps.map((t) => '<li>' + t + '</li>').join('')}</ol>
      <p style="margin:0 0 20px;font-size:14px;color:#555;line-height:1.6;">${how.after}</p>`
              : ''
      }
      ${
          (q.customer || {}).eventType === 'sale'
              ? ''
              : `<div style="border:1px solid #eee;border-radius:10px;padding:14px 18px;margin:0 0 20px;">
        <p style="margin:0 0 4px;font-size:15px;font-weight:bold;color:#111;">Share the itemised gear list</p>
        <p style="margin:0 0 10px;font-size:13px;color:#555;line-height:1.5;">It lists the exact make and model of everything we&rsquo;re supplying &mdash; amps, in-ears, microphones and cables. Add your venue manager, event coordinator, band or tech and we&rsquo;ll email it to them when you accept your quote, and again 3 days before your event.</p>
        <a href="${esc(link)}#qp-team" style="color:#ff6b00;font-weight:bold;font-size:14px;text-decoration:none;">Add your team &rarr;</a>
      </div>`
      }
      <p style="margin:0 0 20px;font-size:15px;color:#111;line-height:1.6;">
        Any questions, just reply to this email.<br><br>
        Cheers,<br>Max<br>SoundzGood Whitsundays &middot; 0422 393 022
      </p>
      <p style="margin:0;font-size:13px;color:#666;line-height:1.6;">
        Or paste this link into your browser:<br>
        <a href="${esc(link)}" style="color:#ff6b00;word-break:break-all;">${esc(link)}</a>
      </p>
    </div>
    <div style="padding:18px 24px;background:#fafafa;border-top:1px solid #eee;">
      <p style="margin:0;font-size:12px;color:#777;">
        ${esc(SELLER.name)}${SELLER.legal ? ' &middot; ' + esc(SELLER.legal) : ''}${SELLER.abn ? ' &middot; ABN ' + esc(SELLER.abn) : ''}<br>
        34a Williams St, Bowen QLD 4805<br>
        ${esc(SELLER.email)} &middot; ${esc(SELLER.site)}
      </p>
    </div>
  </div>
</body></html>`;
}

function text(q, link, opts = {}) {
    const w = wording(q, opts);
    const how = acceptSteps(q);
    return [
        w.heading + ' - SoundzGood Whitsundays',
        '',
        w.message,
        '',
        ...(w.changes
            ? [
                  'SUMMARY OF CHANGES',
                  ...w.changes.items.map(
                      (c) =>
                          `- ${c.name}${c.was || c.now ? ' (' + c.was + ' -> ' + c.now + ')' : ''}: ${money(c.wasCents)} -> ${money(c.nowCents)}`
                  ),
                  `- Total (incl GST): ${money(w.changes.wasCents)} -> ${money(w.changes.nowCents)}`,
                  ''
              ]
            : []),
        ...(() => {
            const pay = payState(q);
            if (pay.full) return [`PAID IN FULL: ${money(pay.paid)} - thank you, nothing more to pay.`];
            if (pay.paid)
                return [`Total (incl GST): ${money(q.totalCents)}`, `Paid: ${money(pay.paid)}`, `Balance owing: ${money(pay.owing)}`];
            return [`Total (incl GST): ${money(q.totalCents)}`];
        })(),
        '',
        ...(opts.pdf ? ['Your invoice is attached as a PDF.', ''] : []),
        `View it here: ${link}`,
        '',
        ...(how ? ['To accept your quote:', ...how.steps.map((t, i) => i + 1 + '. ' + plain(t)), '', plain(how.after), ''] : []),
        `Share the itemised gear list (exact make and model of everything we're supplying) with your venue manager, event coordinator, band or tech: ${link}#qp-team`,
        '',
        'Any questions, just reply to this email.',
        '',
        'Cheers,',
        'Max',
        'SoundzGood Whitsundays - 0422 393 022',
        '',
        `${SELLER.name} - ${SELLER.email} - ${SELLER.site}`
    ].join('\n');
}

async function sendQuoteLinkEmail(q, link, opts = {}) {
    const tx = transport();
    if (!tx) {
        logger.warn('quote email: SMTP not configured');
        return { sent: false, reason: 'no-smtp' };
    }
    const to = q.customer && q.customer.email;
    if (!to) return { sent: false, reason: 'no-address' };

    try {
        await tx.sendMail({
            kind: 'quote',
            from: `${SELLER.name} <${SELLER.email}>`,
            to,
            // the customer's CC addresses (comma separated, e.g. their accounts team)
            // get a copy; never the main address twice
            ...(() => {
                const cc = String((q.customer && q.customer.ccEmail) || '')
                    .split(/[,;\s]+/)
                    .map((e) => e.trim())
                    .filter((e) => e && e.toLowerCase() !== String(to).toLowerCase());
                return cc.length ? { cc: cc.join(', ') } : {};
            })(),
            // a copy of every email goes to the office
            bcc: OFFICE,
            replyTo: OFFICE,
            subject: wording(q, opts).subject,
            text: text(q, link, opts),
            html: html(q, link, opts),
            // the invoice PDF, when admin's Preview & send made one
            ...(opts.pdf ? { attachments: [{ filename: (q.invoiceNumber || q.number) + '.pdf', content: opts.pdf }] } : {})
        });
        return { sent: true, pdf: !!opts.pdf };
    } catch (err) {
        logger.error('quote email failed', { to, smtpError: err && err.message });
        return { sent: false, reason: 'smtp-error', error: err && err.message };
    }
}

/* --------------------------------------------------------------------------
   PAYMENT REMINDER - Messages > Reminders, or "Send reminder" beside View
   in the Sales Pipeline. Only sent when an admin presses the button.
   info = { dueCents, dueLabel, isDeposit, balanceDue }
   -------------------------------------------------------------------------- */
function reminderHtml(q, link, info) {
    const isInvoice = q.kind === 'invoice';
    const ref = isInvoice ? q.invoiceNumber || q.number : q.number;
    const who = String((q.customer && q.customer.name) || '').split(' ')[0] || 'there';
    const what = q.customer && q.customer.eventName ? ' for ' + esc(q.customer.eventName) : '';
    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><style>:root{color-scheme:light only;supported-color-schemes:light only}</style></head><body style="margin:0;padding:24px;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:600px;margin:auto;background:#fff;border-radius:10px;overflow:hidden;">
    <div style="background:#111;padding:24px;">
      <p style="margin:0;color:#ff6b00;font-size:12px;letter-spacing:2px;text-transform:uppercase;">SoundzGood Whitsundays</p>
      <h1 style="margin:6px 0 0;color:#fff;font-size:22px;">A friendly payment reminder</h1>
    </div>
    <div style="padding:24px;">
      <p style="margin:0 0 16px;font-size:15px;color:#111;line-height:1.6;">
        Hi ${esc(who)}, just a quick reminder about your ${esc(docLabel(q))} <strong>${esc(ref)}</strong>${what}.
        ${info.isDeposit ? 'Your date is held once the deposit is received.' : 'Payment is now due.'}
      </p>
      <div style="background:#fff7ef;border:1px solid #ffd9b3;border-radius:10px;padding:16px 20px;margin:0 0 20px;text-align:center;">
        <p style="margin:0 0 4px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#b25b00;">${esc(info.dueLabel)}</p>
        <p style="margin:0;font-size:28px;font-weight:bold;color:#111;">${esc(money(info.dueCents))}</p>
        ${info.balanceDue ? '<p style="margin:6px 0 0;font-size:13px;color:#666;">Balance due ' + esc(info.balanceDue) + '</p>' : ''}
      </div>
      <p style="text-align:center;margin:0 0 22px;">
        <a href="${esc(link)}" style="display:inline-block;background:#ff6b00;color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:13px 26px;border-radius:10px;">View &amp; pay &rarr;</a>
      </p>
      <p style="margin:0 0 12px;font-size:13px;color:#666;line-height:1.6;">You can pay by bank transfer or card on that page. If you've already paid, thank you, and please ignore this email.</p>
      <p style="margin:0;font-size:13px;color:#666;line-height:1.6;">
        Questions? Just reply to this email or call Max on 0422 393 022.<br>
        <a href="${esc(link)}" style="color:#ff6b00;word-break:break-all;">${esc(link)}</a>
      </p>
    </div>
    <div style="padding:18px 24px;background:#fafafa;border-top:1px solid #eee;">
      <p style="margin:0;font-size:12px;color:#777;">
        ${esc(SELLER.name)}${SELLER.legal ? ' &middot; ' + esc(SELLER.legal) : ''}${SELLER.abn ? ' &middot; ABN ' + esc(SELLER.abn) : ''}<br>
        34a Williams St, Bowen QLD 4805<br>
        ${esc(SELLER.email)} &middot; ${esc(SELLER.site)}
      </p>
    </div>
  </div>
</body></html>`;
}
function reminderSubject(q) {
    return 'Payment reminder - ' + (q.kind === 'invoice' ? q.invoiceNumber || q.number : q.number) + ' from SoundzGood';
}
async function sendPaymentReminderEmail(q, link, info) {
    const tx = transport();
    if (!tx) return { sent: false, reason: 'no-smtp' };
    const to = q.customer && q.customer.email;
    if (!to) return { sent: false, reason: 'no-address' };
    const cc = String((q.customer && q.customer.ccEmail) || '')
        .split(/[,;\s]+/)
        .map((e) => e.trim())
        .filter((e) => e && e.toLowerCase() !== String(to).toLowerCase());
    const who = String((q.customer && q.customer.name) || '').split(' ')[0] || 'there';
    try {
        await tx.sendMail({
            from: `${SELLER.name} <${SELLER.email}>`,
            to,
            ...(cc.length ? { cc: cc.join(', ') } : {}),
            bcc: OFFICE,
            replyTo: OFFICE,
            subject: reminderSubject(q),
            text: [
                'Hi ' + who + ', just a quick reminder about your ' + docLabel(q) + '.',
                info.dueLabel + ': ' + money(info.dueCents),
                '',
                'View & pay: ' + link,
                '',
                "If you've already paid, thank you - please ignore this.",
                SELLER.name + ' - 0422 393 022'
            ].join('\n'),
            html: reminderHtml(q, link, info)
        });
        return { sent: true };
    } catch (err) {
        logger.error('reminder email failed', { to, smtpError: err && err.message });
        return { sent: false, reason: 'smtp-error', error: err && err.message };
    }
}
function renderPaymentReminder(q, link, info) {
    return { subject: reminderSubject(q), html: reminderHtml(q, link, info) };
}

/*  For the previews: the email plus its editable words. */
function renderQuoteLinkEmail(q, link, opts = {}) {
    const w = wording(q, opts);
    return { subject: w.subject, html: html(q, link, opts), fields: w };
}

module.exports = {
    sendQuoteLinkEmail,
    renderQuoteLinkEmail,
    sendPaymentReminderEmail,
    renderPaymentReminder,
    SELLER,
    OFFICE,
    transport,
    esc,
    money
};
