/* ==========================================================================
   EMAIL LOOK (Max, 9 Dec 2026) - the clean white letterhead every customer
   email shares: "soundzgood." wordmark, a grey card for the money, one black
   button, and a short sign-off. Inline styles only (email apps strip <style>).
   ========================================================================== */

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = '#1a1a1a';
const SOFT = '#555555';
const CARD = '#f4f3f1';
const ORANGE = '#c2410c'; // links: darker than the brand orange so it reads on white

function esc(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

/*  The whole email: wordmark + label (INVOICE / QUOTE) on top, body, sign-off. */
function page({ label, body, legal }) {
    return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><style>:root{color-scheme:light only;supported-color-schemes:light only}</style></head>
<body style="margin:0;padding:0;background:#ffffff;">
  <div style="max-width:760px;margin:0 auto;padding:28px 20px;font-family:${FONT};color:${INK};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 32px;"><tr>
      <td style="vertical-align:top;">
        <img src="https://www.soundzgood.com.au/data/images/logo-quote.png" width="190" height="61" alt="SoundzGood Whitsundays" style="display:block;border:0;width:190px;height:auto;">
      </td>
      <td style="vertical-align:middle;text-align:right;font-size:11px;letter-spacing:1px;color:${SOFT};text-transform:uppercase;">${esc(label || '')}</td>
    </tr></table>
    ${body}
    <div style="border-top:1px solid #e5e5e5;margin:32px 0 0;padding:20px 0 0;">
      <p style="margin:0 0 16px;font-size:14px;color:${SOFT};">Need a hand? Simply reply to this email.</p>
      <p style="margin:0 0 4px;font-size:14px;font-weight:700;color:${INK};">SoundzGood Whitsundays</p>
      <p style="margin:0 0 16px;font-size:14px;color:${SOFT};">Sound, lighting, staging &amp; entertainment.</p>
      <p style="margin:0;font-size:12px;color:#888;line-height:1.6;">${legal || ''}</p>
    </div>
  </div>
</body></html>`;
}

/*  Plain paragraphs (keeps the line breaks the message was typed with). */
function para(text) {
    return `<p style="margin:0 0 24px;font-size:15px;line-height:1.6;color:${INK};white-space:pre-wrap;">${esc(text)}</p>`;
}

/*  The grey money card. o = { label, ref, amount, amountColor, sub, note, title, when (event date), button: {url, text} } */
function card(o) {
    return `<div style="background:${CARD};border-radius:14px;padding:24px 20px;margin:0 0 32px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td style="font-size:14px;color:${SOFT};">${esc(o.label)}</td>
        <td style="font-size:14px;color:${SOFT};text-align:right;">${esc(o.ref || '')}</td>
      </tr></table>
      <div style="font-size:44px;font-weight:500;letter-spacing:-1px;line-height:1.15;margin:10px 0 2px;color:${o.amountColor || INK};">${esc(o.amount)}</div>
      ${o.sub ? `<div style="font-size:13px;color:${SOFT};">${o.sub}</div>` : ''}
      ${o.note ? `<div style="font-size:13px;color:${SOFT};margin-top:4px;">${o.note}</div>` : ''}
      <div style="border-top:1px solid #dddad5;margin:22px 0 18px;"></div>
      ${o.title ? `<p style="margin:0 0 ${o.when ? 2 : 14}px;font-size:15px;font-weight:700;color:${INK};">${esc(o.title)}</p>` : ''}
      ${o.when ? `<p style="margin:0 0 14px;font-size:14px;color:${SOFT};">${esc(o.when)}</p>` : ''}
      ${o.button ? button(o.button.url, o.button.text) : ''}
    </div>`;
}

/*  The one black button, full width, arrow on the right. */
function button(url, text) {
    return `<a href="${esc(url)}" style="display:block;background:${INK};color:#ffffff;text-decoration:none;border-radius:10px;padding:15px 18px;font-size:15px;font-weight:700;text-align:center;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
          <td width="20"></td>
          <td style="text-align:center;color:#ffffff;font-size:15px;font-weight:700;">${text}</td>
          <td width="20" style="text-align:right;color:#ffffff;">&rarr;</td>
        </tr></table>
      </a>`;
}

/*  A section with a small grey icon tile (e.g. Share your equipment list). */
function section({ icon, title, body, link }) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 8px;"><tr>
      <td width="56" style="vertical-align:top;"><div style="width:40px;height:40px;border-radius:10px;background:${CARD};text-align:center;line-height:40px;font-size:18px;">${icon}</div></td>
      <td style="vertical-align:top;">
        <p style="margin:6px 0 10px;font-size:17px;font-weight:600;color:${INK};">${esc(title)}</p>
        ${body}
        ${link ? `<a href="${esc(link.url)}" style="color:${ORANGE};font-weight:700;font-size:14px;text-decoration:none;">${esc(link.text)} &nbsp;&rarr;</a>` : ''}
      </td>
    </tr></table>`;
}

const small = (t) => `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:${SOFT};">${t}</p>`;

module.exports = { page, para, card, button, section, small, esc, FONT, INK, SOFT, CARD, ORANGE };
