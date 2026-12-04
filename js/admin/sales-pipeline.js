/* ==========================================================================
   SALES PIPELINE  -  the list of every job, from estimate to paid

   One row per job. Each job is ONE document that moves through:
     Estimate (draft) -> Quote (approved / sent) -> Payment (invoiced) -> Job (paid)

   Pure functions only - no Firebase, no page state. the admin (js/admin/) passes in
   the quotes and the helpers (esc, attr, money) and wires the clicks.
   ========================================================================== */

import { owesMoney } from './messages.js?v=941'; // who still owes money
import { isBooked, pickLineProgress } from './stock.js?v=941';

/* which of the 4 steps a job has reached, and how it shows in the list */
const STAGES = {
    draft: {
        step: 1,
        tab: 'estimates',
        status: ['Estimate', 'grey'],
        next: ['doc', 'orange', 'Review estimate', 'Approve to send to client']
    },
    approved: { step: 2, tab: 'quotes', status: ['Quote ready', 'blue'], next: ['send', 'orange', 'Send quote', 'Approved, not sent yet'] },
    sent: { step: 2, tab: 'quotes', status: ['Quote sent', 'blue'], next: ['send', 'blue', 'Waiting on client', 'Quote sent'] },
    accepted: {
        step: 3,
        tab: 'payment',
        status: ['Accepted', 'amber'],
        next: ['dollar', 'amber', 'Awaiting payment', 'Deposit outstanding']
    },
    invoiced: {
        step: 3,
        tab: 'payment',
        status: ['Invoice - unpaid', 'amber'],
        next: ['dollar', 'amber', 'Awaiting payment', 'Deposit outstanding']
    },
    paid: { step: 4, tab: 'confirmed', status: ['Confirmed', 'green'], next: ['cal', 'green', 'Job ready', 'Paid in full'] },
    declined: { step: 2, tab: 'archived', status: ['Declined', 'red'], next: ['doc', 'grey', 'Archived', 'Customer declined'] },
    cancelled: { step: 1, tab: 'archived', status: ['Cancelled', 'grey'], next: ['doc', 'grey', 'Archived', 'Cancelled'] }
};

const OPEN_STATUSES = ['approved', 'sent', 'accepted', 'invoiced']; // quoted or invoiced, not paid yet

/* Delete forever is only for estimates / quotes with no money and no invoice
   number - tax invoices must be kept (ATO: 5 years), so those get Archive. */
function canDelete(q) {
    return (
        ['draft', 'approved', 'sent', 'declined', 'cancelled'].includes(q.status) &&
        !q.invoiceNumber &&
        !(q.amountPaidCents > 0) &&
        q.kind !== 'invoice'
    );
}

/*  LATE PAYMENT CHARGE DUE? - same rule as lateFeeState() in
    functions/index.js: unpaid more than 28 days after the due date (7 days
    before the event), then every further full month. Returns the next 2%
    amount in cents, or 0.                                                  */
function isoAdd(iso, n) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)).toISOString().slice(0, 10);
}
export function lateFeeDue(q) {
    const owing = Math.round(q.totalCents || 0) + Math.round(q.lateFeeCents || 0) - Math.round(q.amountPaidCents || 0);
    if (owing <= 0 || q.vendor || q.status === 'cancelled' || q.status === 'declined' || q.paymentStatus === 'paid') return 0;
    if (!(q.kind === 'invoice' || ['accepted', 'invoiced'].includes(q.status))) return 0;
    const due = isoAdd(q.hire && q.hire.startDate, -7);
    if (!due) return 0;
    const first = isoAdd(due, 29); // more than 28 days after the due date
    const now = new Date();
    const today = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0') + '-' + String(now.getDate()).padStart(2, '0');
    if (today < first) return 0;
    const [fy, fm, fd] = first.split('-').map(Number);
    const [ty, tm, td] = today.split('-').map(Number);
    const allowed = 1 + Math.max(0, (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0));
    return allowed > (q.lateFees || []).length ? Math.round(owing * 0.02) : 0;
}

/* how far the crew's pick list has got, for booked jobs that have one */
function packingText(q) {
    const pp = isBooked(q) && q.crewToken ? pickLineProgress(q) : null;
    if (!pp || !pp.lines) return '';
    if (pp.returned === pp.lines) return 'All gear back in';
    if (pp.packed) return pp.packed + ' of ' + pp.lines + ' packed';
    return 'Pick list ready';
}

export function stageOf(q) {
    // TEMPLATES: a DJ gig invoice to copy - never sent
    if (q.isTemplate)
        return { step: 1, tab: 'templates', status: ['Template', 'grey'], next: ['doc', 'grey', 'Template', 'Copied for DJ gig invoices'] };
    /*  A vendor's tax invoice: always paid, and has its own Vendors tab so
      it never counts as a job for the crew.                             */
    if (q.vendor) {
        return {
            step: 4,
            tab: 'vendors',
            status: ['Paid', 'green'],
            next: ['doc', 'green', 'Invoice issued', q.emailedAt ? 'Emailed to vendor' : 'Not emailed yet']
        };
    }
    if (q.status === 'cancelled' && q.jobCancelled) {
        return {
            step: 1,
            tab: 'cancelled',
            status: ['Job cancelled', 'red'],
            next: ['doc', 'red', 'Job cancelled', 'Called off - Restore from the menu']
        };
    }
    const s = STAGES[q.status] || STAGES.draft;
    const packing = packingText(q);
    if (s.step === 4) return packing ? { ...s, next: [s.next[0], s.next[1], s.next[2], packing] } : s;
    if (s.step === 3 && q.jobConfirmedAt && !q.paymentStatus) {
        return { ...s, next: ['cal', 'green', 'Job confirmed', 'Paying later' + (packing ? ' · ' + packing : '')] };
    }
    if (s.step === 3) {
        let sub = 'Deposit outstanding';
        if (q.paymentStatus === 'deposit') sub = 'Final payment due' + (packing ? ' · ' + packing : '');
        else if (q.paymentStatus === 'bank') sub = 'Bank transfer expected';
        const late = lateFeeDue(q);
        if (late) return { ...s, next: ['dollar', 'red', 'Late fee due', 'Add 2% ($' + (late / 100).toFixed(2) + ') from the menu'] };
        return { ...s, next: [s.next[0], s.next[1], s.next[2], sub] };
    }
    return s;
}

/* the tabs along the top: [key, label, which jobs] */
const TABS = [
    ['all', 'All', (q) => stageOf(q).tab !== 'archived' && !q.isTemplate],
    ['action', 'Needs action', (q) => !q.isTemplate && (q.status === 'draft' || q.status === 'approved')],
    ['estimates', 'Estimates', (q) => stageOf(q).tab === 'estimates'],
    ['quotes', 'Quotes', (q) => stageOf(q).tab === 'quotes'],
    ['payment', 'Awaiting payment', (q) => stageOf(q).tab === 'payment' || isOverdue(q)], // invoices + anything unpaid after the event
    ['confirmed', 'Jobs confirmed', (q) => stageOf(q).tab === 'confirmed'],
    ['vendors', 'Vendors', (q) => !!q.vendor],
    ['archived', 'Archived', (q) => stageOf(q).tab === 'archived'],
    ['templates', 'Templates', (q) => !!q.isTemplate]
];

/* small line icons for the "next step" pills and the stat cards */
const ICON = {
    doc: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v4h4M10 12h5M10 16h5"/>',
    send: '<path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="M10 13 21 3"/>',
    dollar: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.3 1.8 3 2 3 .8 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11"/>',
    cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'
};
const svg = (k) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + ICON[k] + '</svg>';

/* "2026-10-20" -> sortable number; text dates give 0 */
function eventSortKey(q) {
    const iso = q.hire && q.hire.startDate;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return Date.parse(iso + 'T00:00:00');
    // a date typed as words ("Tue 22 June 2027", "11 Sep 2027") counts too
    const m = String((q.customer && q.customer.eventDate) || '').match(
        /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(20\d\d)\b/i
    );
    if (m) return new Date(+m[3], 'janfebmaraprmayjunjulaugsepoctnovdec'.indexOf(m[2].toLowerCase()) / 3, +m[1]).getTime();
    return 0;
}
/* OVERDUE: the event has passed and it is still not paid in full */
function isOverdue(q) {
    const t = eventSortKey(q);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    return !!t && t < now.getTime() && !q.isTemplate && !q.vendor && q.paymentStatus !== 'paid' && OPEN_STATUSES.includes(q.status);
}
function eventDateText(q) {
    const t = eventSortKey(q);
    if (t) return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    return (q.customer && q.customer.eventDate) || '';
}
function createdKey(q) {
    const c = q.createdAt;
    if (!c) return 0;
    if (typeof c === 'number') return c;
    if (c.seconds != null) return c.seconds * 1000;
    if (typeof c.toMillis === 'function') return c.toMillis();
    return 0;
}

/* date order: by event date; jobs with no event date yet always go to the BOTTOM, newest made first (Max, 3 Dec 2026) */
function byEventDate(a, b, dir) {
    const x = eventSortKey(a),
        y = eventSortKey(b);
    if (!x !== !y) return x ? -1 : 1;
    if (!x) return createdKey(b) - createdKey(a);
    return (x - y) * dir;
}

/* search + tab + date filter + sort, all from the view's filter state */
function filterJobs(jobs, f) {
    const tab = TABS.find((t) => t[0] === f.tab) || TABS[0];
    const words = String(f.search || '')
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const today = now.getTime();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();

    const out = jobs.filter(tab[2]).filter((q) => {
        if (words.length) {
            const c = q.customer || {};
            const hay = [c.name, c.business, c.email, c.eventName, c.eventType, q.number, q.invoiceNumber].join(' ').toLowerCase();
            if (!words.every((w) => hay.includes(w))) return false;
        }
        const t = eventSortKey(q);
        if (f.dates === 'upcoming') return t >= today;
        if (f.dates === 'month') return t >= monthStart && t < monthEnd;
        if (f.dates === 'past') return t && t < today;
        return true;
    });

    /*  DEFAULT ("when"): in order of the event, furthest-out first; no event date yet at the bottom.
        The orange "today" line sits between upcoming and past.            */
    if (f.sort === 'when') return out.sort((a, b) => byEventDate(a, b, -1));
    const dir = f.sortDir === 'asc' ? 1 : -1;
    if (f.sort === 'date') return out.sort((a, b) => byEventDate(a, b, dir));
    const by =
        {
            customer: (q) => String((q.customer && (q.customer.name || q.customer.business)) || '').toLowerCase(),
            total: (q) => q.totalCents || 0,
            status: (q) => stageOf(q).step
        }[f.sort] || createdKey;
    return out.sort((a, b) => {
        const x = by(a),
            y = by(b);
        if (x < y) return -dir;
        if (x > y) return dir;
        return 0;
    });
}

function counts(jobs) {
    const n = {};
    TABS.forEach(([k, , test]) => {
        n[k] = jobs.filter(test).length;
    });
    return n;
}

/* the whole view (header, stat cards, tabs, empty table body) */
export function pipelineHtml(jobs, f, h) {
    const n = counts(jobs);
    const stat = (tab, icon, tone, num, title, sub) => `
    <button type="button" class="ad-tile" data-sp-tab="${tab}">
      <span class="ad-tile-ico is-${tone}">${svg(icon)}</span>
      <span class="ad-tile-body"><b class="ad-tile-value">${num}</b><span class="ad-tile-label">${title}</span><em class="ad-tile-note">${sub}</em></span>
    </button>`;
    const withClient = jobs.filter((q) => !q.isTemplate && (q.status === 'approved' || q.status === 'sent')).length;
    const head = (key, label) => {
        const on = f.sort === key || (key === 'date' && f.sort === 'when'); // the default sort is by event date
        return `<th><button type="button" class="sp-sort${on ? ' is-on' : ''}" data-sp-sort="${key}">${label}
      <span aria-hidden="true">${on ? (f.sortDir === 'asc' ? '&#8593;' : '&#8595;') : '&#8645;'}</span></button></th>`;
    };
    const dateOpt = (v, l) => `<option value="${v}"${f.dates === v ? ' selected' : ''}>${l}</option>`;
    return `
    <div class="sp">
      <div class="sp-top">
        <div>
          <h1>Sales Pipeline</h1>
          <p>From enquiry to paid and job ready</p>
        </div>
        <label class="sp-search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
          <input type="search" id="sp-search" placeholder="Search quotes, customers or events…" value="${h.attr(f.search || '')}">
        </label>
        ${f.tab === 'templates' ? '<button type="button" class="ad-btn sp-new" id="q-new-tpl">+ New template</button>' : ''}<button type="button" class="ad-btn ad-btn-primary sp-new" id="q-new">+ New quote</button>
      </div>

      <div class="ad-tiles">
        ${stat('estimates', 'doc', 'orange', n.estimates, 'Need review', 'Estimates waiting for approval')}
        ${stat('quotes', 'send', 'blue', withClient, 'With client', 'Quotes sent or awaiting acceptance')}
        ${stat('payment', 'dollar', 'amber', n.payment, 'Awaiting payment', 'Deposit or payment outstanding')}
        ${stat('confirmed', 'cal', 'green', n.confirmed, 'Jobs confirmed', 'Paid and ready for crew')}
      </div>

      <div class="sp-bar">
        <div class="ad-tabs" role="tablist">
          ${TABS.map(([k, label]) => `<button type="button" role="tab" class="ad-tab${f.tab === k ? ' is-on' : ''}" data-sp-tab="${k}">${label}${k === 'archived' ? '' : ' (' + n[k] + ')'}</button>`).join('')}
        </div>
        <select id="sp-dates" class="ad-select sp-dates" aria-label="Event dates">
          ${dateOpt('all', 'All dates')}${dateOpt('upcoming', 'Upcoming')}${dateOpt('month', 'This month')}${dateOpt('past', 'Past')}
        </select>
      </div>

      ${vendorSendBar(jobs, h)}
      <div class="sp-table-wrap">
        <table class="ad-table sp-table">
          <thead><tr>
            ${head('customer', 'Customer / event')}
            ${head('date', 'Event date')}
            <th>Progress</th>
            <th>Next step</th>
            ${head('total', 'Total')}
            <th></th>
          </tr></thead>
          <tbody id="q-rows"></tbody>
        </table>
      </div>
    </div>`;
}

/*  VENDOR INVOICES NOT EMAILED YET: one button sends every paid vendor
    their invoice & event guide (asks first).                            */
function vendorSendBar(jobs, h) {
    const unsent = jobs.filter((q) => q.vendor && !q.emailedAt).length;
    if (!unsent) return '';
    return `<div class="sp-vendor-send"><span><b>${unsent} vendor${unsent === 1 ? '' : 's'}</b> haven&rsquo;t been emailed their invoice &amp; event guide yet.</span>
    <button type="button" class="ad-btn ad-btn-primary" data-sp-sendall>Email all ${unsent}</button></div>`;
}

/* the class on one progress step */
function stepClass(skipped, done, step) {
    if (skipped) return ' is-skip';
    if (!done) return '';
    return step === 4 ? ' is-done is-green' : ' is-done';
}

/* the job number shown under the name - templates show their name, not a number */
function jobNumber(q) {
    if (q.isTemplate) return '';
    return q.kind === 'invoice' && q.invoiceNumber ? q.invoiceNumber : q.number;
}

const MORE_SUMMARY = '<summary aria-label="More"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></summary>';

/*  ROW COLOUR: green = paid in full, light green = deposit paid, red = event
    has passed and it is still not paid in full; past events are faded.     */
function rowTone(q, today) {
    const t = eventSortKey(q);
    const past = !!t && t < today;
    if (q.isTemplate || ['cancelled', 'declined'].includes(q.status)) return past ? ' is-past' : '';
    if (q.vendor || q.status === 'paid' || q.paymentStatus === 'paid') return ' is-paid' + (past ? ' is-past' : '');
    if (isOverdue(q)) return ' is-overdue';
    if (q.paymentStatus === 'deposit') return ' is-deposit' + (past ? ' is-past' : '');
    return past ? ' is-past' : '';
}

/* the table rows */
function rowsHtml(rows, f, h) {
    if (!rows.length) {
        const msg = f.search ? 'Nothing matches that search.' : 'Nothing here yet. Hit &ldquo;New quote&rdquo; to start one.';
        return `<tr><td colspan="6" class="sp-empty">${msg}</td></tr>`;
    }
    const steps = ['Estimate', 'Quote', 'Payment', 'Job'];
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const today = now.getTime();
    // the orange "today" line: between the last upcoming job and the first past one (date sorts only)
    let lineDone = !['when', 'date'].includes(f.sort);
    const todayLine = () =>
        `<tr class="ad-today"><td colspan="6"><span>Today &middot; ${now.toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })}</span></td></tr>`;
    return rows
        .map((q, i) => {
            let before = '';
            const t = eventSortKey(q);
            if (!lineDone && t && i > 0) {
                const prev = eventSortKey(rows[i - 1]);
                if (prev && prev >= today !== t >= today) {
                    before = todayLine();
                    lineDone = true;
                }
            }
            return before + jobRow(q, h, steps, rowTone(q, today));
        })
        .join('');
}

/* who's working the job (same crew as the dashboard); booked jobs with nobody say so */
function crewLine(q, h) {
    const crew = q.crewAssigned || [];
    if (crew.length) return '<span class="sp-crew">&#128119; ' + h.esc(crew.map((x) => x.name).join(', ')) + '</span>';
    return isBooked(q) && !q.isTemplate && q.status !== 'cancelled' ? '<span class="sp-crew is-none">No crew yet</span>' : '';
}

/* one job's row */
function jobRow(q, h, steps, rowCls) {
    const st = stageOf(q);
    const c = q.customer || {};
    const id = h.attr(q.id);
    const num = jobNumber(q);
    // only the website bot makes estimates - a quote Max made himself skips that step
    const fromBot = q.source === 'bot' || q.createdBy === 'bot';
    const progress = steps
        .map((label, i) => {
            const done = i < st.step;
            const skipped = q.vendor || (i === 0 && !fromBot); // vendors don't use these steps at all - all greyed
            return `<span class="sp-step${stepClass(skipped, done, st.step)}"${skipped ? ' title="Made as a quote - no estimate step"' : ''}><b>${done && !skipped ? '&#10003;' : ''}</b><em>${label}</em></span>`;
        })
        .join('');
    const [ico, tone, nTitle, nSub] = st.next;
    const nextCell = `<td><span class="sp-next sp-${tone}">${svg(ico)}<span><b>${h.esc(nTitle)}</b><em>${h.esc(nSub)}</em></span></span></td>`;
    const dateCell = `<td class="sp-date">${h.esc(eventDateText(q) || '—')}</td>`;
    if (q.vendor) {
        const vendorBtn = (kind, label) => `<button type="button" data-sp-vendor="${kind}" data-id="${id}">${label}</button>`;
        return `
      <tr data-open-q="${id}" class="${rowCls}${q.jobCancelled && q.status === 'cancelled' ? ' sp-is-cancelled' : ''}">
        <td class="sp-cust">
          <strong>${h.esc(c.name || 'Vendor')}<span class="ad-bot-tag">Vendor</span></strong>
          <span>${h.esc(c.eventName || '')}${q.invoiceNumber ? ' <i>' + h.esc(q.invoiceNumber) + '</i>' : ''}</span>
        </td>
        ${dateCell}
        <td><div class="sp-progress sp-off" title="Not used for vendors">${progress}</div></td>
        ${nextCell}
        <td class="sp-total">${h.esc(h.money(q.totalCents || 0))}</td>
        <td class="sp-act">
          <button type="button" class="sp-view">View</button>
          <details class="sp-more" data-no-open>
            ${MORE_SUMMARY}
            <div class="sp-menu">
              ${vendorBtn('view', 'Open invoice &amp; event guide')}
              ${vendorBtn('copy', 'Copy vendor link')}
              ${vendorBtn('test', 'Email test to me')}
            </div>
          </details>
        </td>
      </tr>`;
    }
    const btn = (act, label, cls) =>
        `<button type="button"${cls ? ` class="${cls}"` : ''} data-sp-act="${act}" data-id="${id}">${label}</button>`;
    const isOpen = OPEN_STATUSES.includes(q.status);
    const shelved = st.tab === 'archived' || st.tab === 'cancelled';
    const late = lateFeeDue(q);
    let links = '<span>Save it first to get a link</span>';
    if (q.token) {
        links = `<a href="/quote?t=${h.attr(q.token)}" target="_blank" rel="noopener">Open customer page</a>
              <button type="button" data-sp-copy="${h.attr('https://www.soundzgood.com.au/quote?t=' + q.token)}">Copy customer link</button>
              <a href="/quote?t=${h.attr(q.token)}&print=1" target="_blank" rel="noopener">Download PDF</a>`;
    }
    let crew = '';
    if (q.status !== 'cancelled' && !q.isTemplate) {
        crew = q.crewToken
            ? `<a href="/picklist?t=${h.attr(q.crewToken)}" target="_blank" rel="noopener">Open pick list</a>
              <button type="button" data-sp-copy="${h.attr('https://www.soundzgood.com.au/picklist?t=' + q.crewToken)}">Copy crew link</button>`
            : btn('picklist', 'Make pick list');
        crew = btn('crew', (q.crewAssigned || []).length ? 'Change crew' : 'Assign crew') + crew;
        crew += btn('gearlist', 'Email gear list');
    }
    // THE ▾ MENU in groups (Max, 2 Dec 2026): the money step first, then customer,
    // crew & gear, the job, and the red ones on their own at the bottom
    // send (or re-send) the quote / invoice without opening it first
    const sendBtn = q.status !== 'draft' && !q.isTemplate && c.email && !shelved ? btn('send', 'Preview &amp; send&hellip;') : '';
    const group = (title, inner) => (String(inner).trim() ? `<div class="sp-mgroup"><p class="sp-mhead">${title}</p>${inner}</div>` : '');
    // only the next step: a quote can be accepted; anything not fully paid can take a payment
    const payBtns =
        (['approved', 'sent'].includes(q.status) && !q.isTemplate ? btn('accept', 'Accept quote &rarr; make invoice') : '') +
        (isOpen && !q.isTemplate ? btn('recordpay', 'Record a payment&hellip;') : '') +
        // an accepted quote is already locked in, so "Confirm job" is only for quotes not yet accepted
        (!isBooked(q) && ['approved', 'sent'].includes(q.status) && !q.isTemplate
            ? btn('confirmjob', 'Confirm job &ndash; pay later')
            : '') +
        (late ? btn('latefee', `Add 2% late fee ($${(late / 100).toFixed(2)})`) : '') +
        (q.jobConfirmedAt && q.status !== 'paid' && !q.paymentStatus ? btn('unconfirmjob', 'Undo job confirmation') : '') +
        // undo only when money was actually recorded ('bank' just means a transfer is expected)
        ((['deposit', 'paid'].includes(q.paymentStatus) || q.status === 'paid') &&
        q.paymentMethod !== 'card' &&
        !(q.stripeSessions && q.stripeSessions.length)
            ? btn('undopay', 'Undo deposit / payment')
            : '') +
        ((q.lateFees || []).length ? btn('unlatefee', 'Remove last late fee') : '');
    const danger =
        (shelved ? '' : btn('canceljob', 'Cancel job', 'sp-danger')) +
        (canDelete(q) || shelved ? btn('delete', 'Delete forever', 'sp-danger') : '');
    return `
      <tr data-open-q="${id}" class="${rowCls}">
        <td class="sp-cust">
          <strong>${h.esc(q.isTemplate ? q.templateName || 'Untitled template' : (c.eventName || c.eventType || c.name || c.business || 'No name yet') + (q.gigDj && q.gigDj.name ? ' · ' + q.gigDj.name : ''))}${q.source === 'bot' ? '<span class="ad-bot-tag">Bot</span>' : ''}${q.detailsReceivedAt && ['draft', 'approved'].includes(q.status) ? '<span class="ad-bot-tag sp-details-tag">Details in</span>' : ''}</strong>
          <span>${h.esc(q.isTemplate ? '' : c.eventName || c.eventType ? c.name || c.business || '' : '')}${num ? ' <i>' + h.esc(num) + '</i>' : ''}</span>
          ${crewLine(q, h)}
        </td>
        ${dateCell}
        <td><div class="sp-progress">${progress}</div></td>
        ${nextCell}
        <td class="sp-total">${h.esc(h.money((q.totalCents || 0) + (q.lateFeeCents || 0)))}${q.lateFeeCents ? '<span class="sp-late">incl. late fees</span>' : ''}</td>
        <td class="sp-act">
          ${owesMoney(q) && c.email ? `<button type="button" class="sp-remind" data-sp-act="remind" data-id="${id}" data-no-open title="Email them a payment reminder">Send reminder</button>` : ''}
          <button type="button" class="sp-view">View</button>
          <details class="sp-more" data-no-open>
            ${MORE_SUMMARY}
            <div class="sp-menu">
              ${group('Payment', payBtns)}
              ${group('Customer', sendBtn + links)}
              ${group('Crew &amp; gear', crew)}
              ${group('Job', btn('duplicate', 'Duplicate') + (shelved ? btn('restore', 'Restore') : btn('archive', 'Archive')))}
              ${danger ? `<div class="sp-mgroup is-danger">${danger}</div>` : ''}
            </div>
          </details>
        </td>
      </tr>`;
}

/* the clicks: tabs, stat cards, sort headers, search, dates, copy link,
   and opening a job. f is the view's filter state (kept by the caller so it
   survives re-renders). act = { open(id), newQuote(), duplicate(id),
   archive(id), restore(id), del(id), paid(id) } - the admin page does the real work. */
let atToday = false; // the list has been scrolled to the Today line on this visit
window.addEventListener('hashchange', () => {
    atToday = false; // left the list (or opened a job) - next time it opens at today again
});
export function wirePipeline(getJobs, f, h, act) {
    const body = document.getElementById('q-rows');
    const paint = () => {
        if (body) body.innerHTML = rowsHtml(filterJobs(getJobs(), f), f, h);
    };
    const repaintAll = () => {
        const root = document.querySelector('.sp');
        if (!root) return;
        const fresh = document.createElement('div');
        fresh.innerHTML = pipelineHtml(getJobs(), f, h);
        root.replaceWith(fresh.firstElementChild);
        wirePipeline(getJobs, f, h, act);
    };
    paint();
    // opens at today, not at the oldest job (once each time you come to the list, not on every live update)
    const line = body && f.sort === 'when' && body.querySelector('.ad-today');
    if (line && !atToday) {
        line.scrollIntoView({ block: 'center' });
        atToday = true;
    }

    const root = document.querySelector('.sp');
    if (!root) return;
    root.addEventListener('click', (e) => {
        const tab = e.target.closest('[data-sp-tab]');
        if (tab) {
            f.tab = tab.getAttribute('data-sp-tab');
            repaintAll();
            return;
        }
        const sort = e.target.closest('[data-sp-sort]');
        if (sort) {
            const k = sort.getAttribute('data-sp-sort');
            if (f.sort === k) f.sortDir = f.sortDir === 'asc' ? 'desc' : 'asc';
            else {
                f.sort = k;
                f.sortDir = k === 'customer' ? 'asc' : 'desc';
            }
            repaintAll();
            return;
        }
        const copy = e.target.closest('[data-sp-copy]');
        if (copy) {
            const link = copy.getAttribute('data-sp-copy');
            (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject())
                .then(() => {
                    copy.textContent = 'Copied!';
                })
                .catch(() => {
                    window.prompt('Copy the customer link:', link);
                });
            return;
        }
        const sa = e.target.closest('[data-sp-sendall]');
        if (sa) {
            act.sendAllVendors(sa);
            return;
        }
        const vb = e.target.closest('[data-sp-vendor]');
        if (vb) {
            act.vendorInvoice(vb.getAttribute('data-id'), vb.getAttribute('data-sp-vendor'), vb);
            return;
        }
        const a = e.target.closest('[data-sp-act]');
        if (a) {
            const fn = {
                duplicate: act.duplicate,
                archive: act.archive,
                canceljob: act.canceljob,
                restore: act.restore,
                delete: act.del,
                paid: act.paid,
                deposit: act.deposit,
                picklist: act.picklist,
                undopay: act.undopay,
                latefee: act.latefee,
                unlatefee: act.unlatefee,
                gearlist: act.gearlist,
                geartest: act.geartest,
                remind: act.remind,
                accept: act.accept,
                recordpay: act.recordpay,
                send: act.send,
                confirmjob: act.confirmjob,
                unconfirmjob: act.unconfirmjob,
                crew: act.crew
            }[a.getAttribute('data-sp-act')];
            if (fn) fn(a.getAttribute('data-id'));
            return;
        }
        if (e.target.closest('[data-no-open]')) return; // the ⌄ menu
        if (e.target.closest('#q-new')) {
            act.newQuote();
            return;
        }
        if (e.target.closest('#q-new-tpl')) {
            location.hash = '#/quoteDocs?q=new&template=1';
            return;
        } // Templates tab
        const row = e.target.closest('[data-open-q]');
        if (row) {
            const id = row.getAttribute('data-open-q');
            if (id.startsWith('vendor:')) act.vendorInvoice(id, 'view');
            else act.open(id);
        }
    });
    const search = document.getElementById('sp-search');
    if (search)
        search.addEventListener('input', () => {
            f.search = search.value;
            paint();
        });
    const dates = document.getElementById('sp-dates');
    if (dates)
        dates.addEventListener('change', () => {
            f.dates = dates.value;
            paint();
        });
    // close any open ⌄ menu when clicking elsewhere (added once)
    if (!window.__spMenuCloser) {
        window.__spMenuCloser = true;
        document.addEventListener('click', (e) => {
            document.querySelectorAll('.sp-more[open]').forEach((d) => {
                if (!d.contains(e.target)) d.open = false;
            });
        });
    }
}
