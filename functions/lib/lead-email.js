/* ==========================================================================
   LEAD OUTREACH EMAIL

   One email goes out when Max presses Send in the admin panel's lead
   generator: a personal outreach message to a prospect, drafted in the panel
   and edited by hand first. NEVER auto-sends - it is always a human pressing
   the button.

   The body is plain text the admin wrote/edited, and it reads like a normal
   email Max typed himself - no letterhead, no colours (Max, 17 Nov 2026) -
   with his signature under it as plain text lines (Max, 4 Dec 2026).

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

/*  MAX'S SIGNATURE (Max, 4 Dec 2026): plain text lines under the message - nothing designed. */
const SIG_TEXT = [
    '',
    '',
    'SoundzGood',
    'Sounds Good Team',
    '0422 393 022',
    'www.soundzgood.com.au',
    '34a Williams St',
    'Bowen, QLD 4805'
].join('\n');
const withSig = (body) => String(body || '').replace(/\s+$/, '') + SIG_TEXT;

/*  SIGNATURE LOOKS LIKE MAX'S GMAIL ONE (Max, 4 Dec 2026: "without changing anything else"): logo on the left,
    serif text, the address on the right. Only the signature has styles - the message above it has none, so
    the mail app shows it in its normal font, the same as the plain-text email.                            */
const SIG_HTML =
    '<table cellpadding="0" cellspacing="0" border="0" style="font-family:\'Times New Roman\',Times,serif;color:#222222"><tbody><tr>' +
    '<td style="padding-right:10px;vertical-align:middle"><img src="https://www.soundzgood.com.au/data/images/logo.png" width="48" height="48" alt="SoundzGood" style="display:block;border:0"></td>' +
    '<td style="padding-right:14px;vertical-align:middle;font-size:12px">SoundzGood<br><b style="font-size:14px">Sounds Good Team</b><br>0422 393 022<br><a href="https://www.soundzgood.com.au">www.soundzgood.com.au</a></td>' +
    '<td style="vertical-align:middle;font-size:12px">34a Williams St<br>Bowen, QLD 4805</td>' +
    '</tr></tbody></table>';
const mailHtml = (body) => '<div>' + esc(String(body || '').replace(/\s+$/, '')).replace(/\r?\n/g, '<br>') + '</div><br><br>' + SIG_HTML;

/*  Preview only (Messages page): the message as the reader sees it. */
function leadHtml(body) {
    return mailHtml(body);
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
            text: withSig(body), // plain-text copy (signature as lines)
            html: mailHtml(body) // the message unstyled + Max's signature
        });
        return { sent: true };
    } catch (err) {
        logger.error('lead email failed', { to, smtpError: err && err.message, smtpCode: err && (err.code || err.responseCode) });
        return { sent: false, reason: 'smtp-error', error: err && err.message };
    }
}

module.exports = { sendLeadEmail, leadHtml };
