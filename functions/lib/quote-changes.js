/* ==========================================================================
   WHAT'S CHANGED (Max, 28 Nov 2026)

   Each time a quote / invoice is emailed, adminSendQuote keeps a copy of it
   (quotes/{id}.sentSnapshot). The next Preview & send compares that copy with
   the job now: the message explains the change in plain sentences and the
   email shows a neat "Summary of changes" table (was / now).
   No AI - plain comparisons, so it never makes anything up.
   Kit parts (included cables etc.) and the booking fee (locked) are left out.
   ========================================================================== */

const money = (c) =>
    (c < 0 ? '-$' : '$') +
    (Math.abs(Math.round(c || 0)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const lineCents = (l) =>
    l.type === 'discount'
        ? -Math.max(0, Math.round(l.amountCents || 0))
        : Math.round((Number(l.qty) || 0) * (l.unitCents || 0) * Math.max(1, l.days || 1));

/*  setup / pack-down keep their place even when the date in the name changes */
const keyOf = (l) =>
    l.type === 'labour'
        ? 'labour:' + (/^pack/i.test(l.name || '') ? 'pack' : 'setup')
        : (l.type || '') + ':' + (l.itemId || String(l.name || '').toLowerCase());

const counts = (l) => !['kit', 'fee'].includes(l.type) && String(l.name || '').trim();

/*  The copy kept at send time - small, only what the comparison needs. */
function snapshot(q) {
    return {
        totalCents: Math.round(q.totalCents || 0),
        lines: (q.lines || []).filter(counts).map((l) => ({
            key: keyOf(l),
            name: String(l.name || '').trim(),
            desc: String(l.description || ''),
            qty: Number(l.qty) || 0,
            cents: lineCents(l)
        }))
    };
}

/*  "8:00am–11:30am · 3.5 hrs @ $80/hr + 25% Saturday weekend surcharge"
    -> { times: '8:00am–11:30am', hrs: '3.5 hrs', hours: 3.5, rate: '$80/hr + 25% Saturday weekend surcharge' } */
function labourBits(desc) {
    const [left, rate = ''] = String(desc || '').split(' @ ');
    const parts = left.split(' · ');
    const hrs = parts.length > 1 ? parts[1] : parts[0];
    return { times: parts.length > 1 ? parts[0] : '', hrs, hours: parseFloat(hrs) || 0, rate };
}

/*  [{ name, was, now, wasCents, nowCents, note }] since `prev`, or null if no copy.
    note = a plain sentence explaining it (setup / pack-down). */
function changes(prev, q) {
    if (!prev || !Array.isArray(prev.lines)) return null;
    const now = snapshot(q).lines;
    const before = new Map(prev.lines.map((l) => [l.key, l]));
    const out = [];
    const qtyName = (l) => (l.qty > 1 ? l.qty + ' x ' : '') + l.name;
    now.forEach((l) => {
        const o = before.get(l.key);
        before.delete(l.key);
        if (!o) return out.push({ name: qtyName(l), was: 'Not included', now: 'Added', wasCents: 0, nowCents: l.cents });
        if (l.key.startsWith('labour:')) {
            if (o.cents === l.cents && o.desc === l.desc) return;
            const a = labourBits(o.desc);
            const b = labourBits(l.desc);
            const what = l.name.split(' – ')[0]; // "Setup" / "Pack-down"
            const day = l.name.split(' – ')[1] || '';
            const longer = b.hours > a.hours;
            const note =
                b.hours !== a.hours
                    ? `${what}${day ? ' on ' + day : ''} took ${longer ? 'longer' : 'less time'} than quoted. ` +
                      (b.times ? `Our crew were on site from ${b.times.replace('–', ' to ')} (${b.hrs}), ` : `It took ${b.hrs}, `) +
                      `rather than the ${a.hrs} originally allowed.` +
                      (b.rate ? ` This is charged at ${b.rate}.` : '')
                    : '';
            return out.push({
                name: l.name,
                was: a.hrs,
                now: b.times ? b.hrs + ' (' + b.times + ')' : b.hrs,
                wasCents: o.cents,
                nowCents: l.cents,
                note
            });
        }
        if (o.qty !== l.qty)
            return out.push({ name: l.name, was: 'Qty ' + o.qty, now: 'Qty ' + l.qty, wasCents: o.cents, nowCents: l.cents });
        if (o.cents !== l.cents) out.push({ name: l.name, was: '', now: '', wasCents: o.cents, nowCents: l.cents });
    });
    before.forEach((o) => out.push({ name: qtyName(o), was: 'Included', now: 'Removed', wasCents: o.cents, nowCents: 0 }));
    return out;
}

module.exports = { snapshot, changes, money };
