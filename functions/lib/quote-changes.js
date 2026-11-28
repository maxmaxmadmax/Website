/* ==========================================================================
   WHAT'S CHANGED (Max, 28 Nov 2026)

   Each time a quote / invoice is emailed, adminSendQuote keeps a copy of it
   (quotes/{id}.sentSnapshot). The next Preview & send compares that copy with
   the job now and writes the "What's changed" list into the message, e.g.
     - Setup – Sat 28 Nov: 1 hr → 8:00am–11:30am · 3.5 hrs ($100 → $350)
     - Removed: 2 x 70" Smart TV
   No AI - plain comparisons, so it never makes anything up.
   Kit parts (included cables etc.) and the booking fee (locked) are left out.
   ========================================================================== */

const money = (c) =>
    (c < 0 ? '-$' : '$') +
    (Math.abs(Math.round(c || 0)) / 100).toLocaleString('en-AU', { minimumFractionDigits: 0, maximumFractionDigits: 2 });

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

/*  "8:00am–11:30am · 3.5 hrs @ $80/hr + 25% ..." -> "8:00am–11:30am · 3.5 hrs" */
const shortDesc = (d) => String(d || '').split(' @ ')[0];

/*  [ '...', '...' ] - what changed since `prev` (a snapshot), or null if no copy. */
function changes(prev, q) {
    if (!prev || !Array.isArray(prev.lines)) return null;
    const now = snapshot(q).lines;
    const before = new Map(prev.lines.map((l) => [l.key, l]));
    const out = [];
    now.forEach((l) => {
        const o = before.get(l.key);
        before.delete(l.key);
        if (!o) return out.push('Added: ' + (l.qty > 1 ? l.qty + ' x ' : '') + l.name);
        if (l.key.startsWith('labour:')) {
            if (o.cents !== l.cents || shortDesc(o.desc) !== shortDesc(l.desc))
                out.push(
                    l.name + ': ' + shortDesc(o.desc) + ' → ' + shortDesc(l.desc) + ' (' + money(o.cents) + ' → ' + money(l.cents) + ')'
                );
            return;
        }
        if (o.qty !== l.qty) return out.push(l.name + ': ' + o.qty + ' → ' + l.qty);
        if (o.cents !== l.cents) out.push(l.name + ': ' + money(o.cents) + ' → ' + money(l.cents));
    });
    before.forEach((o) => out.push('Removed: ' + (o.qty > 1 ? o.qty + ' x ' : '') + o.name));
    return out;
}

module.exports = { snapshot, changes, money };
