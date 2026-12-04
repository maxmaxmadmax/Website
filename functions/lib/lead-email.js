/* ==========================================================================
   LEAD OUTREACH EMAIL

   One email goes out when Max presses Send in the admin panel's lead
   generator: a personal outreach message to a prospect, drafted in the panel
   and edited by hand first. NEVER auto-sends - it is always a human pressing
   the button.

   The body is plain text the admin wrote/edited, and it reads like a normal
   email Max typed himself - no letterhead, no colours (Max, 17 Nov 2026) -
   with his usual email signature under it (Max, 4 Dec 2026).

   SENDING NEVER THROWS to the caller beyond a returned { sent:false }.
   ========================================================================== */

const nodemailer = require('nodemailer');
const logger = require('firebase-functions/logger');

const SELLER = {
    name: 'SoundzGood Whitsundays',
    email: process.env.SG_FROM_EMAIL || 'bookings@soundzgood.com.au'
};
const OFFICE = process.env.SG_OFFICE_EMAIL || 'info@soundzgood.com.au';

function esc(value) {
    return String(value == null ? '' : value)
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

/*  MAX'S EMAIL SIGNATURE (Max, 4 Dec 2026: "it's not including my Gmail signature") - the same block as his
    Gmail one, built as real text + the logo file (not a picture), so the phone and website stay tappable.
    The message itself stays plain, like an email he typed.                                               */
const SIG = {
    logo: 'https://www.soundzgood.com.au/data/images/logo.png',
    brand: 'SoundzGood',
    team: 'Sounds Good Team',
    phone: '0422 393 022',
    web: 'www.soundzgood.com.au',
    street: '34a Williams St',
    town: 'Bowen, QLD 4805'
};
const SIG_TEXT = ['', '--', SIG.brand, SIG.team, SIG.phone, SIG.web, `${SIG.street}, ${SIG.town}`].join('\n');
const SIG_HTML = `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;border-collapse:collapse;font-family:Georgia,'Times New Roman',serif;color:#111111;">
  <tr>
    <td style="padding:0 14px 0 0;vertical-align:middle;"><img src="${SIG.logo}" width="64" height="64" alt="SoundzGood" style="display:block;border:0;width:64px;height:64px;"></td>
    <td style="padding:0 18px 0 0;vertical-align:middle;font-size:12px;line-height:1.5;">
      <div>${SIG.brand}</div>
      <div style="font-size:16px;font-weight:bold;">${SIG.team}</div>
      <div><a href="tel:+61422393022" style="color:#111111;text-decoration:none;">${SIG.phone}</a></div>
      <div><a href="https://${SIG.web}" style="color:#1a0dab;">${SIG.web}</a></div>
    </td>
    <td style="vertical-align:middle;font-size:12px;line-height:1.5;">
      <div>${SIG.street}</div>
      <div>${SIG.town}</div>
    </td>
  </tr>
</table>`;

/*  The message as HTML: the typed text as-is (line breaks kept), then the signature. Light only, so phones
    in dark mode don't turn it murky (same as the other emails).                                          */
function leadHtml(body) {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><style>:root{color-scheme:light only}</style></head>
<body style="margin:0;padding:0;background:#ffffff;"><div style="white-space:pre-wrap;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#111111;">${esc(body)}</div>${SIG_HTML}</body></html>`;
}

/*  Send one outreach email. Returns { sent, reason?, error? }. */
async function sendLeadEmail({ to, subject, body }) {
    const tx = transport();
    if (!tx) {
        logger.warn('lead email: SMTP not configured');
        return { sent: false, reason: 'no-smtp' };
    }
    if (!to) return { sent: false, reason: 'no-address' };

    try {
        await tx.sendMail({
            kind: 'lead',
            from: `${SELLER.name} <${SELLER.email}>`,
            to,
            replyTo: OFFICE,
            subject: subject || 'SoundzGood Whitsundays',
            text: String(body || '') + SIG_TEXT, // plain-text copy for mail apps that want it
            html: leadHtml(body) // the message + Max's signature
        });
        return { sent: true };
    } catch (err) {
        logger.error('lead email failed', { to, smtpError: err && err.message, smtpCode: err && (err.code || err.responseCode) });
        return { sent: false, reason: 'smtp-error', error: err && err.message };
    }
}

module.exports = { sendLeadEmail, leadHtml };
