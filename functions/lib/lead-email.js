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
const SIG_TEXT = ['', '', SIG.brand, SIG.team, SIG.phone, SIG.web, SIG.street, SIG.town].join('\n');
/*  Small and tight, like a Gmail signature: serif, logo on the left, two little columns. */
const SIG_HTML =
    `<table cellpadding="0" cellspacing="0" border="0" style="font-family:'Times New Roman',Times,serif;color:#222222"><tbody><tr>` +
    `<td style="padding-right:10px;vertical-align:middle"><img src="${SIG.logo}" width="48" height="48" alt="SoundzGood" style="display:block;border:0"></td>` +
    `<td style="padding-right:14px;vertical-align:middle;font-size:12px">${SIG.brand}<br><b style="font-size:14px">${SIG.team}</b><br>${SIG.phone}<br><a href="https://${SIG.web}">${SIG.web}</a></td>` +
    `<td style="vertical-align:middle;font-size:12px">${SIG.street}<br>${SIG.town}</td>` +
    `</tr></tbody></table>`;

/*  THE MESSAGE, THE WAY GMAIL WRITES IT: one <div> per line, an empty <div><br></div> for a blank line, no
    fonts or sizes set (the reader's mail app uses its normal one), then the signature in Gmail's own wrapper.
    So it looks like Max typed it in Gmail - not a designed / bulk email.                                    */
function leadHtml(body) {
    const lines = String(body || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => (l.trim() ? `<div>${esc(l)}</div>` : '<div><br></div>'))
        .join('');
    return `<div dir="ltr">${lines}<br clear="all"><div><br></div><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature">${SIG_HTML}</div></div>`;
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
