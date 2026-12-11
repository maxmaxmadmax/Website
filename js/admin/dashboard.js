/* ==========================================================================
   DASHBOARD  -  the first thing you see in /admin
   Money cards, to-dos, the next 30 days of jobs, the next event card,
   sales per month and quick buttons. No leads (those are on Gig Opportunities).

   Pure functions: the admin (js/admin/) passes in the live data (ctx) and the helpers
   (esc, attr, money). Nothing here reads Firebase.

   "MONEY IN": a quote keeps the total paid, not each payment, so a payment
   counts in the month it was last paid (lastPaidAt / paidAt / acceptedAt).
   ========================================================================== */

import { isBooked, pickLineProgress } from './stock.js?v=981';
import { lateFeeDue } from './sales-pipeline.js?v=981';
import { SPONSOR_LEVELS, SPONSOR_GOAL_CENTS } from '../site/sponsor-data.js?v=981';

const LEVEL = Object.fromEntries(SPONSOR_LEVELS.map((l) => [l.key, l]));
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/* ---------- small helpers ---------- */
function ms(t) {
    if (!t) return 0;
    if (typeof t === 'number') return t;
    if (typeof t.toMillis === 'function') return t.toMillis();
    if (t.seconds != null) return t.seconds * 1000;
    const n = Date.parse(t);
    return Number.isFinite(n) ? n : 0;
}
/* a local Date -> 'yyyy-mm-dd' */
const isoOf = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const isoToday = () => isoOf(new Date());
function isoAdd(iso, n) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    if (!m) return '';
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n)).toISOString().slice(0, 10);
}
/* quotes that are real jobs (not vendor invoices, archived or templates) */
const realJobs = (ctx) => (ctx.quotes || []).filter((q) => !q.vendor && !q.archived && !q.isTemplate);
const dead = (q) => q.status === 'cancelled' || q.status === 'declined';
const owingOf = (q) => Math.round(q.totalCents || 0) + Math.round(q.lateFeeCents || 0) - Math.round(q.amountPaidCents || 0);
const soldAt = (q) => ms(q.acceptedAt) || (['accepted', 'invoiced', 'paid'].includes(q.status) ? ms(q.invoicedAt) || ms(q.paidAt) : 0);
const paidAt = (q) => ms(q.lastPaidAt) || ms(q.paidAt) || ms(q.acceptedAt);
const who = (q) => {
    const c = q.customer || {};
    return c.business || c.name || 'No name yet';
};
const shortDate = (iso) => {
    const t = Date.parse(iso + 'T00:00:00');
    return t ? new Date(t).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
};
/* "21:30" or "9:30 PM" -> minutes after midnight; null if blank */
function clockMins(t) {
    if (typeof t === 'number') return t;
    const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(String(t || ''));
    if (!m) return null;
    let h = Number(m[1]) % 12;
    if (!m[3]) h = Number(m[1]);
    else if (/pm/i.test(m[3])) h += 12;
    return h * 60 + Number(m[2] || 0);
}
/* minutes -> "9:30pm" (wraps past midnight) */
/* 1 -> "1 hr", 2.5 -> "2.5 hrs" */
const hrs = (n) => n + (n === 1 ? ' hr' : ' hrs');
function clock(min) {
    const x = ((min % 1440) + 1440) % 1440;
    const h = Math.floor(x / 60),
        mm = x % 60;
    return (h % 12 || 12) + (mm ? ':' + String(mm).padStart(2, '0') : '') + (h < 12 ? 'am' : 'pm');
}
/* a gig's start / finish: the pub invoice's, else the booking's "9:30 PM – 1:30 AM" */
function gigTimes(pq, bookingTime) {
    const c = (pq && pq.customer) || {};
    if (c.eventStartTime && c.eventEndTime) return { start: c.eventStartTime, end: c.eventEndTime };
    const [start, end] = String(bookingTime || '').split(/\s*[–-]\s*/);
    let e = clockMins(end);
    const st = clockMins(start);
    if (st != null && e != null && e < st) e += 1440; // finishes after midnight
    return { start, end: e == null ? end : e };
}
const paidBooking = (b) => b.status === 'confirmed' || b.paymentStatus === 'paid';
const bookingCents = (b) => (b.totalCents != null ? b.totalCents : b.amountCents);

/*  A pub's name boiled down, so "Grand View Hotel, Bowen" matches "Grand View".
    KEEP IN STEP with pubCore() in js/admin/core.js + functions/index.js */
const PUB_WORDS = /\b(hotel|tavern|pub|bar|club|the|inn|bowen|qld|queensland)\b/g;
function pubCore(v) {
    return String(v || '')
        .toLowerCase()
        .split(',')[0]
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9 ]+/g, ' ')
        .replace(PUB_WORDS, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
const samePub = (a, b) => {
    const x = pubCore(a),
        y = pubCore(b);
    return !!x && !!y && (x.includes(y) || y.includes(x));
};
/*  REGULAR NIGHTS: every pub night in the window with nobody booked.
    No list saved yet = the Grand View every Friday.
    skips = nights Max marked "No gig" (e.g. Christmas Day), as
    noGigKey(date, venue) - djSettings/noGigNights.                        */
export const noGigKey = (iso, venue) => iso + '|' + pubCore(venue);
export function openRegularNights(schedule, nights, days, skips) {
    const skip = new Set(skips || []);
    const list = nights && nights.length ? nights : [{ venue: 'Grand View Hotel, Bowen', weekday: 5 }];
    const out = [];
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    for (let i = 0; i <= days; i++) {
        const x = new Date(d.getTime() + i * 86400000);
        const iso = isoOf(x);
        list.filter((n) => Number(n.weekday) === x.getDay()).forEach((n) => {
            if (!skip.has(noGigKey(iso, n.venue)) && !(schedule || []).some((b) => b.date === iso && samePub(b.venue, n.venue)))
                out.push({ iso, venue: n.venue, weekday: n.weekday });
        });
    }
    return out;
}
const dayWord = (w) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][Number(w)] || '';

/* the first day of a month, `back` months ago */
function monthStart(back) {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth() - back, 1).getTime();
}

/* ---------- the numbers ---------- */
export function dashboardData(ctx) {
    const jobs = realJobs(ctx);
    const thisM = monthStart(0),
        nextM = monthStart(-1),
        lastM = monthStart(1);
    const inMonth = (t, from, to) => t >= from && t < to;
    const sum = (list, f) => list.reduce((t, q) => t + Math.max(0, Math.round(f(q) || 0)), 0);

    const sold = jobs.filter((q) => !dead(q) && soldAt(q));
    const salesNow = sum(
        sold.filter((q) => inMonth(soldAt(q), thisM, nextM)),
        (q) => q.totalCents
    );
    const salesLast = sum(
        sold.filter((q) => inMonth(soldAt(q), lastM, thisM)),
        (q) => q.totalCents
    );

    const paid = jobs.filter((q) => (q.amountPaidCents || 0) > 0);
    const inNow = sum(
        paid.filter((q) => inMonth(paidAt(q), thisM, nextM)),
        (q) => q.amountPaidCents
    );
    const inLast = sum(
        paid.filter((q) => inMonth(paidAt(q), lastM, thisM)),
        (q) => q.amountPaidCents
    );

    const owed = jobs
        .filter((q) => !dead(q) && (isBooked(q) || ['accepted', 'invoiced'].includes(q.status)) && owingOf(q) > 0)
        .sort((a, b) => owingOf(b) - owingOf(a));

    const today = isoToday(),
        until = isoAdd(today, 30);
    /*  Next 30 days: booked jobs, accepted jobs, quotes that are out
      (approved / sent), and our own events like Eatz & Beatz.          */
    const inWindow = (d) => d && d >= today && d <= until;
    const events = (ctx.events || [])
        .filter((ev) => inWindow(ev.dateISO) && !['archived', 'cancelled', 'draft'].includes(ev.status))
        .map((ev) => ({
            id: 'ev:' + ev.id,
            isEvent: true,
            ev,
            hire: { startDate: ev.dateISO },
            customer: {
                name: ev.name || 'Our event',
                eventName: ev.subtitle || '',
                eventVenue: [ev.venue, ev.location].filter(Boolean).join(', ')
            }
        }));
    // entertainment gigs - the Grand View and everywhere else
    const actName = (slug) => ((ctx.talent || []).find((t) => t.slug === slug) || {}).name || slug || 'Act';
    const gigs = (ctx.schedule || [])
        .filter((b) => inWindow(b.date))
        .map((b) => ({
            id: 'gig:' + b.id,
            isGig: true,
            bookingId: b.id,
            customerId: b.customerId || '',
            hire: { startDate: b.date },
            gigStatus: b.status || 'confirmed',
            customer: { name: actName(b.slug), eventName: b.time || '', eventVenue: b.venue || '' }
        }));
    const openFridays = ctx.schedule
        ? openRegularNights(ctx.schedule, ctx.regularNights, 30, ctx.noGigNights).map((n) => ({
              id: 'fri:' + n.iso + ':' + pubCore(n.venue),
              isGig: true,
              noDj: true,
              hire: { startDate: n.iso },
              customer: { name: String(n.venue).split(',')[0], eventName: dayWord(n.weekday) + ' night', eventVenue: n.venue }
          }))
        : [];
    const ourJobs = jobs
        .filter((q) => !dead(q) && (isBooked(q) || ['approved', 'sent', 'accepted', 'invoiced'].includes(q.status)))
        .filter((q) => inWindow(q.hire && q.hire.startDate));
    // a pub night invoice shows as a tag on its gig row, not as its own row
    const upcoming = ourJobs
        .filter((q) => !q.pubNight)
        .concat(events, gigs, openFridays)
        .sort((a, b) => String(a.hire.startDate).localeCompare(String(b.hire.startDate)));
    const bookedSoon = ourJobs.filter(isBooked);
    const next30 = sum(bookedSoon, (q) => q.totalCents);

    const vendorCents = sum((ctx.bookings || []).filter(paidBooking), bookingCents);

    // sales per month this year
    const year = new Date().getFullYear();
    const chart = MONTHS.map((m, i) => ({
        label: m,
        cents: sum(
            sold.filter((q) => {
                const d = new Date(soldAt(q));
                return d.getFullYear() === year && d.getMonth() === i;
            }),
            (q) => q.totalCents
        ),
        now: i === new Date().getMonth()
    }));

    return {
        salesNow,
        salesLast,
        inNow,
        inLast,
        owed,
        owedCents: sum(owed, owingOf),
        upcoming,
        next30,
        next30Jobs: bookedSoon.length,
        vendorCents,
        chart,
        year
    };
}

/* ---------- to-dos ---------- */
function todoGroups(ctx) {
    const jobs = realJobs(ctx);
    const today = isoToday();
    const weekAgo = Date.now() - 7 * 86400000;
    const out = [];
    const add = (key, label, items, href) => {
        if (items.length) out.push({ key, label, items, href });
    };

    if (ctx.schedule)
        add(
            'dj',
            'Book a DJ',
            openRegularNights(ctx.schedule, ctx.regularNights, 30, ctx.noGigNights).map((n) => ({
                text: shortDate(n.iso) + ' · ' + String(n.venue).split(',')[0] + ' - nobody booked yet',
                href: '#/entertainment'
            }))
        );
    // PUB INVOICES: the night's been played - ready for Max's OK
    add(
        'pub',
        'DJ gig invoices to check & send',
        jobs
            .filter((q) => q.pubNight && q.status === 'approved' && String(q.pubDate || '') <= today)
            .map((q) => {
                const dj = (q.lines || [])
                    .filter((l) => l.pubDj && /^DJ performance/.test(l.name || ''))
                    .map((l) => String(l.name).replace(/^DJ performance - /, '') + ' ' + String(l.description || '').split(' @')[0])
                    .join(', ');
                return {
                    text:
                        String(q.pubVenue || '').split(',')[0] +
                        ' · ' +
                        shortDate(q.pubDate) +
                        ' · ' +
                        ctx.h.money(q.totalCents) +
                        (dj ? ' · ' + dj : '') +
                        ((q.pubNoRate || []).length ? ' · add a rate for ' + q.pubNoRate.join(', ') : '') +
                        (q.gigHours > 4 ? ' · over 4 hrs - check it' : ''),
                    href: '#/quoteDocs?q=' + q.id,
                    btns:
                        ((q.pubBookings || [])[0]
                            ? '<button type="button" class="ad-btn db-mini" data-pub-times="' +
                              ctx.h.attr(q.pubBookings[0]) +
                              '">&#128241; DJ times</button>'
                            : '') +
                        '<button type="button" class="ad-btn ad-btn-primary db-mini" data-pub-send="' +
                        ctx.h.attr(q.id) +
                        '">Send</button>'
                };
            })
    );
    add(
        'approve',
        'Quotes to approve',
        jobs
            .filter((q) => q.status === 'draft')
            .map((q) => ({ text: who(q) + (q.source === 'bot' ? ' · from the website bot' : ''), href: '#/quoteDocs?q=' + q.id }))
    );
    add(
        'details',
        'Details just in',
        jobs
            .filter((q) => q.detailsReceivedAt && ['draft', 'approved'].includes(q.status))
            .map((q) => ({ text: who(q) + ' filled in their details', href: '#/quoteDocs?q=' + q.id }))
    );
    add(
        'overdue',
        'Overdue payments',
        jobs
            .filter(
                (q) =>
                    !dead(q) &&
                    owingOf(q) > 0 &&
                    (q.kind === 'invoice' || ['accepted', 'invoiced'].includes(q.status)) &&
                    (lateFeeDue(q) > 0 ||
                        (q.hire && q.hire.startDate && isoAdd(q.hire.startDate, -7) < today && q.paymentStatus !== 'deposit'))
            )
            .map((q) => ({
                text: who(q) + ' owes ' + ctx.h.money(owingOf(q)) + (lateFeeDue(q) ? ' · late fee due' : ''),
                href: '#/quoteDocs?q=' + q.id
            }))
    );
    add(
        'messages',
        'Messages to approve',
        (ctx.messages || [])
            .filter((m) => m.status === 'review')
            .map((m) => ({ text: m.name || m.subject || 'A message', href: '#/vendorEmail' }))
    );
    add(
        'failed',
        'Emails that failed',
        (ctx.emailLog || [])
            .filter((e) => e.ok === false && !e.test && ms(e.at) > weekAgo)
            .map((e) => ({ text: (e.subject || 'Email') + ' → ' + (e.to || ''), href: '#/vendorEmail' }))
    );
    add(
        'waitlist',
        'Waitlist offers out',
        (ctx.waitlist || [])
            .filter((w) => w.status === 'offered')
            .map((w) => ({ text: (w.name || 'A vendor') + ' has been offered a spot', href: '#/vendorEmail' }))
    );
    return out;
}

/* ---------- the next event ---------- */
function eventCard(ctx) {
    const ev = (ctx.events || []).find((e) => e.id === ctx.activeEventId);
    if (!ev) return null;
    const today = isoToday();
    const days = ev.dateISO ? Math.round((Date.parse(ev.dateISO + 'T00:00:00') - Date.parse(today + 'T00:00:00')) / 86400000) : null;
    const sites = ctx.sites || [];
    const sold = sites.filter((s) => s.status === 'booked').length;
    const vendorCents = (ctx.bookings || []).filter(paidBooking).reduce((t, b) => t + Math.round(bookingCents(b) || 0), 0);
    const sponsorCents = (ctx.sponsors || [])
        .filter((p) => p.status === 'yes')
        .reduce((t, p) => t + (p.amountCents || (LEVEL[p.level] && LEVEL[p.level].priceCents) || 0), 0);
    return { ev, days, sold, total: sites.length, vendorCents, sponsorCents, goal: SPONSOR_GOAL_CENTS };
}

/* ---------- event-day weather ----------
    The forecast as a small card, left of the Quote button. Amber when wet
    or windy, red for heavy rain, strong gusts or storms.                  */
const WX_SVG = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    part: '<path d="M8 3v1.5M3.5 7.5H5M4.8 4.3l1 1M11.2 4.3l-1 1"/><path d="M5.5 10a3 3 0 0 1 5.6-1.6"/><path d="M8 19h9a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.6 1.4A2.8 2.8 0 0 0 8 19z"/>',
    cloud: '<path d="M7 18h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.7A3.2 3.2 0 0 0 7 18z"/>',
    rain: '<path d="M7 14h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.7A3.2 3.2 0 0 0 7 14z"/><path d="M8 17l-1 3M12 17l-1 3M16 17l-1 3"/>',
    storm: '<path d="M7 13h10a4 4 0 0 0 0-8 6 6 0 0 0-11.5 1.7A3.2 3.2 0 0 0 7 13z"/><path d="M12 14l-2 4h3l-2 4"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    wind: '<path d="M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8"/>',
    cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>'
};
const wxSvg = (k) => '<svg viewBox="0 0 24 24" aria-hidden="true">' + WX_SVG[k] + '</svg>';
function wxKind(code) {
    if (code == null) return 'cloud';
    if (code === 0) return 'sun';
    if (code <= 2) return 'part';
    if (code >= 95) return 'storm';
    if (code >= 51) return 'rain';
    return 'cloud';
}
function weatherBox(w, esc) {
    if (!w) return '';
    if (w.later) {
        const from = new Date(Date.parse(w.date + 'T00:00:00') - 15 * 86400000);
        return (
            '<div class="db-wxbox is-later" title="Forecasts reach about 15 days ahead">' +
            wxSvg('cal') +
            '<p class="wx-later">Forecast<br><span>from ' +
            esc(isNaN(from) ? '' : from.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) +
            '</span></p></div>'
        );
    }
    if (w.rain == null && w.gust == null) return '';
    const wet = (w.rain || 0) >= 50 || (w.mm || 0) >= 5,
        windy = (w.gust || 0) >= 40;
    const bad = (w.rain || 0) >= 70 || (w.mm || 0) >= 15 || (w.gust || 0) >= 55 || w.code >= 95;
    let tone = '';
    if (bad) tone = ' is-bad';
    else if (wet || windy) tone = ' is-warn';
    let mm = '';
    if (w.mm != null) mm = (w.mm >= 10 ? Math.round(w.mm) : Math.round(w.mm * 10) / 10) + 'mm';
    return (
        '<div class="db-wxbox' +
        tone +
        '" title="Forecast for the event day">' +
        '<div class="wx-top">' +
        wxSvg(wxKind(w.code)) +
        (w.temp != null
            ? '<p class="wx-temp">' +
              Math.round(w.temp) +
              '&deg;' +
              (w.low != null ? '<span>' + Math.round(w.low) + '&deg;</span>' : '') +
              '</p>'
            : '') +
        '</div>' +
        '<p class="wx-row">' +
        wxSvg('drop') +
        Math.round(w.rain || 0) +
        '%' +
        (mm ? '<em>' + mm + '</em>' : '') +
        '</p>' +
        '<p class="wx-row">' +
        wxSvg('wind') +
        Math.round(w.wind || 0) +
        (w.gust != null ? '&ndash;' + Math.round(w.gust) : '') +
        '<em>km/h</em></p>' +
        '</div>'
    );
}

/*  WEEK SEPARATORS: "This week", "Next week", "Later".
    Weeks run Monday to Sunday.                                           */
function withWeeks(list, row) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    const toSun = (7 - d.getDay()) % 7; // days until Sunday (0 on a Sunday)
    const endThis = isoOf(new Date(d.getTime() + toSun * 86400000));
    const endNext = isoOf(new Date(d.getTime() + (toSun + 7) * 86400000));
    const groupOf = (q) => {
        if (q.hire.startDate <= endThis) return 'This week';
        if (q.hire.startDate <= endNext) return 'Next week';
        return 'Later';
    };
    const groups = list.map(groupOf);
    const sizes = {};
    groups.forEach((g) => {
        sizes[g] = (sizes[g] || 0) + 1;
    });
    return list
        .map((q, i) => {
            const g = groups[i];
            const sep =
                g !== groups[i - 1]
                    ? '<li class="db-sep' + (g === 'This week' ? ' is-now' : '') + '"><span>' + g + '</span><em>' + sizes[g] + '</em></li>'
                    : '';
            return sep + row(q);
        })
        .join('');
}

/*  CONFIRMED vs WAITING: confirmed rows get a green glow, waiting rows
    grey diagonal stripes, and a word under the date.                     */
const stateTag = (ok) => (ok ? '<span class="db-state is-ok">&#10003; Confirmed</span>' : '<span class="db-state is-wait">Waiting</span>');

/* days to the event, as words */
function countdown(days) {
    if (days == null) return '';
    if (days > 1) return '<b>' + days + '</b> days to go';
    if (days === 1) return '<b>Tomorrow</b>';
    if (days === 0) return '<b>Today!</b>';
    return 'Finished';
}

/*  THE JOB LIST - "Next 30 days" on the Dashboard and the Job Board tab.
    Grouped This week / Next week / Later.
    Max (11 Dec 2026): the dashboard shows EXACTLY what the crew see - no
    amounts, invoices or client phone numbers anywhere in this list.
    staff = the crew's copy: also drops the admin-only buttons (Crew picker,
    Quote, Vendors, Map) that only work signed in. Pick list stays. */
export function jobsListHtml(ctx, upcoming, staff = false) {
    const { esc, attr } = ctx.h;
    const pickBtn = (t) => (t ? `<a class="ad-btn" href="/picklist?t=${attr(t)}" target="_blank" rel="noopener">Pick list</a>` : '');
    const acts = (html) => (html.trim() ? '<div class="db-job-acts">' + html + '</div>' : '');
    const eventRow = (q) => {
        const c = q.customer;
        const sitesNote =
            q.ev.id === ctx.activeEventId && (ctx.sites || []).length
                ? (ctx.sites || []).filter((x) => x.status === 'booked').length + ' of ' + ctx.sites.length + ' sites sold'
                : '';
        return `
        <li class="db-job is-event is-confirmed">
          <div class="db-job-date"><b>${esc(shortDate(q.hire.startDate))}</b>${stateTag(true)}</div>
          <div class="db-job-main">
            <p class="db-job-who">${esc(c.name)}${c.eventName ? ' &middot; <span>' + esc(c.eventName) + '</span>' : ''}</p>
            ${c.eventVenue ? `<p class="db-job-sub">${esc(c.eventVenue)}</p>` : ''}
            <p class="db-job-tags">
              <span class="ad-pill db-pill-ours">Our event</span>
              ${sitesNote ? `<span class="ad-pill ad-pill-grey">${esc(sitesNote)}</span>` : ''}
            </p>
          </div>
          <div class="db-job-wx">${weatherBox(ctx.weather && ctx.weather[q.id], esc)}</div>
          ${staff ? '' : acts('<a class="ad-btn" href="#/vendors">Vendors</a> <a class="ad-btn" href="#/map">Map</a>')}
        </li>`;
    };
    // a gig night's quote is its pub invoice; its pick list once crew are on it
    const pubQuote = (q) => (ctx.quotes || []).find((x) => (x.pubBookings || []).includes(q.bookingId) && x.status !== 'cancelled');
    /*  SHIFTS from the quote (Max, 11 Dec 2026): one job shows as separate
        cards because each part has its own people and times:
          Bump in   labour lines (Setup)       ends when the gig/event starts
          Gig       the DJ's hourly set         (the hire job itself otherwise)
          Bump out  Pack-down / bump-out lines  starts when it finishes
        Hours come from the quote's own lines, never guessed; rates never
        show. Staff hired by the day go on the main card.                   */
    const shiftInfo = (lines, times) => {
        const hrsOf = (l) => {
            const m = /([\d.]+)\s*hrs?/i.exec(l.description || '');
            return m ? Number(m[1]) * (Number(l.qty) || 1) : 0;
        };
        const x = { bumpIn: 0, bumpOut: 0, set: 0, staffDays: [], start: clockMins(times.start), end: clockMins(times.end) };
        (lines || []).forEach((l) => {
            const name = String(l.name || '').trim();
            if (l.type === 'labour') {
                if (/pack|bump.?out|strike/i.test(name)) x.bumpOut += hrsOf(l);
                else x.bumpIn += hrsOf(l);
            } else if (l.resType === 'staff') {
                const d = (Number(l.days) || 1) * (Number(l.qty) || 1);
                x.staffDays.push(name + ' ' + d + ' day' + (d === 1 ? '' : 's'));
            } else if (/^DJ performance/.test(name) && /hourly/i.test(l.description || '')) x.set += Number(l.qty) || 0;
        });
        return x;
    };
    // the quote, times and crew behind a row
    const jobInfo = (q) => {
        if (q.isGig) {
            const pq = q.bookingId ? pubQuote(q) : null;
            return {
                pq,
                info: shiftInfo(pq ? pq.lines : [], gigTimes(pq, q.customer.eventName)),
                crew: (((ctx.gigCrew || {})[q.bookingId] || {}).crewAssigned || []).map((x) => x.name),
                pick: pq && pq.crewToken
            };
        }
        const c = q.customer || {};
        return {
            info: shiftInfo(q.lines, { start: c.eventStartTime, end: c.eventEndTime }),
            crew: (q.crewAssigned || []).map((x) => x.name),
            pick: q.crewToken
        };
    };
    /*  A Bump in / Bump out STEP on the job's timeline: the label, its time,
        hours and who's on - nothing repeated from the job card (Max, 11 Dec). */
    const bumpStep = (q, kind) => {
        const { info, crew } = jobInfo(q);
        const isIn = kind === 'in';
        const h = isIn ? info.bumpIn : info.bumpOut;
        let from = isIn ? info.start : info.end;
        if (isIn && from != null) from -= h * 60;
        return `
          <li class="db-run-step is-${kind}">
            <span class="db-run-time">${from == null ? '' : clock(from)}</span><span class="db-run-dot"></span>
            <div class="db-run-bump">
              <span class="db-shift-k">${isIn ? 'Bump in' : 'Bump out'}</span>
              ${from == null ? '' : clock(from) + '&ndash;' + clock(from + h * 60) + ' &middot; '}<b>${hrs(h)}</b>
              ${crew.length ? '<span class="db-run-who">&#128119; ' + esc(crew.join(', ')) + '</span>' : ''}
            </div>
          </li>`;
    };
    const gigPills = (q) => {
        if (q.noDj) return '<span class="ad-pill ad-pill-red">No DJ booked</span>';
        let extra = '';
        if (q.gigStatus === 'unconfirmed') extra = ' <span class="ent-unconf-tag">Unconfirmed &middot; unpaid</span>';
        else if (q.gigStatus === 'pending') extra = ' <span class="ad-pill ad-pill-amber">Pending</span>';
        return '<span class="ad-pill db-pill-gig">Gig</span>' + extra;
    };
    const gigRow = (q) => {
        const c = q.customer;
        const ok = !q.noDj && q.gigStatus === 'confirmed';
        const { info, crew, pick } = jobInfo(q);
        let crewTag = '';
        if (crew.length) crewTag = `<span class="ad-pill ad-pill-grey db-crewtag">&#128119; ${esc(crew.join(', '))}</span>`;
        else if (!q.noDj) crewTag = '<span class="ad-pill ad-pill-red">Needs crew</span>';
        return `
        <li class="db-job is-gig ${ok ? 'is-confirmed' : 'is-pending'}">
          <div class="db-job-date"><b>${esc(shortDate(q.hire.startDate))}</b>${stateTag(ok)}</div>
          <div class="db-job-main">
            <p class="db-job-who">${esc(c.name)}${c.eventName ? ' &middot; <span>' + esc(c.eventName) + '</span>' : ''}</p>
            ${c.eventVenue ? `<p class="db-job-sub">${esc(c.eventVenue)}</p>` : ''}
            <p class="db-job-tags">${gigPills(q)}${info.set ? '<span class="ad-pill ad-pill-grey">DJ set &middot; ' + hrs(info.set) + '</span>' : ''}${crewTag}</p>
          </div>
          <div class="db-job-wx">${weatherBox(ctx.weather && ctx.weather[q.id], esc)}</div>
          ${acts(
              (q.bookingId && !staff
                  ? `<button type="button" class="ad-btn" data-gig-crew="${attr(q.bookingId)}">&#128119; Crew</button>`
                  : '') + pickBtn(pick)
          )}
        </li>`;
    };
    const mainRow = (q) => {
        if (q.isEvent) return eventRow(q);
        if (q.isGig) return gigRow(q);
        const c = q.customer || {};
        const { info } = jobInfo(q);
        const pp = q.crewToken ? pickLineProgress(q) : null;
        const booked = isBooked(q);
        const pill = booked ? 'Booked' : 'Not confirmed yet';
        let crewTag = '';
        if ((q.crewAssigned || []).length) {
            crewTag = `<span class="ad-pill ad-pill-grey db-crewtag">&#128119; ${esc(q.crewAssigned.map((x) => x.name.split(' ')[0]).join(', '))}</span>`;
        } else if (booked) crewTag = '<span class="ad-pill ad-pill-red">Needs crew</span>';
        const times = info.start != null && info.end != null ? clock(info.start) + '&ndash;' + clock(info.end) : '';
        return `
        <li class="db-job ${booked ? 'is-confirmed' : 'is-pending'}">
          <div class="db-job-date"><b>${esc(shortDate(q.hire.startDate))}</b>${stateTag(booked)}</div>
          <div class="db-job-main">
            <p class="db-job-who">${esc(who(q))}${c.eventName ? ' &middot; <span>' + esc(c.eventName) + '</span>' : ''}${times ? ' &middot; <span>' + times + '</span>' : ''}</p>
            ${c.eventVenue ? `<p class="db-job-sub">${esc(c.eventVenue)}</p>` : ''}
            ${info.staffDays.length ? `<p class="db-job-sub">Staff: ${esc(info.staffDays.join(', '))}</p>` : ''}
            <p class="db-job-tags">
              <span class="ad-pill ad-pill-${booked ? 'green' : 'grey'}">${esc(pill)}</span>
              ${pp && pp.lines ? `<span class="ad-pill ad-pill-grey">${pp.returned === pp.lines ? 'All gear back' : pp.packed + ' of ' + pp.lines + ' packed'}</span>` : ''}
              ${crewTag}
            </p>
          </div>
          <div class="db-job-wx">${weatherBox(ctx.weather && ctx.weather[q.id], esc)}</div>
          ${acts(`
            ${staff ? '' : `<button type="button" class="ad-btn" data-crew="${attr(q.id)}">&#128119; Crew</button>`}
            ${staff ? '' : `<a class="ad-btn" href="#/quoteDocs?q=${attr(q.id)}">Quote</a>`}
            ${pickBtn(q.crewToken)}`)}
        </li>`;
    };
    /*  RUN SHEET: a job with bump hours shows as one block - a timeline down
        the left with the start time of each part: Bump in, the job, Bump out. */
    const row = (q) => {
        const info = q.isEvent ? null : jobInfo(q).info;
        if (!info || (!info.bumpIn && !info.bumpOut)) return mainRow(q);
        const ok = q.isGig ? !q.noDj && q.gigStatus === 'confirmed' : isBooked(q);
        return `
        <li class="db-run">
          <ol class="db-run-list">
            ${info.bumpIn ? bumpStep(q, 'in') : ''}
            <li class="db-run-step is-main ${ok ? 'is-ok' : ''}">
              <span class="db-run-time">${info.start == null ? '' : clock(info.start)}</span><span class="db-run-dot"></span>
              <ul class="db-run-card">${mainRow(q)}</ul>
            </li>
            ${info.bumpOut ? bumpStep(q, 'out') : ''}
          </ol>
        </li>`;
    };

    return upcoming.length
        ? '<ul class="db-jobs">' + withWeeks(upcoming, row) + '</ul>'
        : '<p class="db-empty">No jobs in the next 30 days.</p>';
}

/* ---------- the page ---------- */
export function dashboardHtml(ctx) {
    const { esc, attr, money } = ctx.h;
    const d = dashboardData(ctx);
    const todos = todoGroups(ctx);
    const evc = eventCard(ctx);
    const trend = (now, last) => {
        if (!last && !now) return '<span class="db-trend">&nbsp;</span>';
        if (!last) return '<span class="db-trend is-up">&#9650; new this month</span>';
        const pct = Math.round(((now - last) / last) * 100);
        return `<span class="db-trend ${pct >= 0 ? 'is-up' : 'is-down'}">${pct >= 0 ? '&#9650;' : '&#9660;'} ${Math.abs(pct)}% vs last month</span>`;
    };
    const card = (label, cents, sub, extra = '') => `
      <div class="ad-tile">
        <span class="ad-tile-body"><b class="ad-tile-value">${money(cents)}</b><span class="ad-tile-label">${label}</span>${sub}${extra}</span>
      </div>`;
    const hour = new Date().getHours();
    let greeting = 'Evening';
    if (hour < 12) greeting = 'Morning';
    else if (hour < 17) greeting = 'Afternoon';

    const max = Math.max(1, ...d.chart.map((m) => m.cents));
    const rems = ctx.reminders || [];
    const remHtml = `
          <div class="db-todo db-rem">
            <p class="db-todo-h">Reminders ${rems.length ? '<span class="db-count">' + rems.length + '</span>' : ''}</p>
            <ul>${rems.map((r) => `<li><label><input type="checkbox" data-rem-done="${attr(r.id)}"> <span>${esc(r.text)}</span></label></li>`).join('')}</ul>
            <form class="db-rem-add" data-rem-add><input type="text" placeholder="Add a reminder and press Enter" maxlength="300" aria-label="Add a reminder"></form>
          </div>`;
    const shownOf = (g) => (g.key === 'pub' ? 20 : 4);
    const todoHtml = (g) => `
          <div class="db-todo">
            <p class="db-todo-h"><a href="${attr(g.href)}">${esc(g.label)}</a> <span class="db-count">${g.items.length}</span></p>
            <ul>${g.items
                .slice(0, shownOf(g))
                .map(
                    (it) =>
                        `<li><a href="${attr(it.href)}">${esc(it.text)}</a>${it.btns ? '<span class="db-todo-btns">' + it.btns + '</span>' : ''}</li>`
                )
                .join('')}
              ${g.items.length > shownOf(g) ? `<li><a href="${attr(g.href)}">+ ${g.items.length - shownOf(g)} more</a></li>` : ''}</ul>
          </div>`;
    let todosHtml = todos.map(todoHtml).join('');
    if (!todos.length && !rems.length) todosHtml = '<p class="db-empty">All caught up. Nothing waiting on you.</p>';
    return `
  <section class="db">
    <header class="db-head">
      <div>
        <h1>${greeting}, Max</h1>
        <p>${esc(new Date().toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}${ctx.fyWeek ? ` <span class="db-week">Week ${esc(ctx.fyWeek.week)} &middot; ${esc(ctx.fyWeek.label)}</span>` : ''}</p>
      </div>
      <div class="db-quick">
        <a class="ad-btn ad-btn-primary" href="#/quoteDocs?q=new">+ New quote</a>
        <a class="ad-btn" href="#/events">+ New event</a>
        <a class="ad-btn" href="#/vendorEmail">Send message</a>
      </div>
    </header>

    <div class="ad-tiles">
      ${card('Sales this month', d.salesNow, trend(d.salesNow, d.salesLast))}
      ${card('Money in this month', d.inNow, trend(d.inNow, d.inLast))}
      ${card('Money owed', d.owedCents, `<span class="db-trend">${d.owed.length} job${d.owed.length === 1 ? '' : 's'}${d.owed.length ? ': ' + esc(d.owed.slice(0, 2).map(who).join(', ')) + (d.owed.length > 2 ? '&hellip;' : '') : ''}</span>`)}
      ${card('Next 30 days', d.next30, `<span class="db-trend">${d.next30Jobs} confirmed job${d.next30Jobs === 1 ? '' : 's'}</span>`)}
      ${card('Vendor site fees', d.vendorCents, `<span class="db-trend">${esc(evc ? evc.ev.name || 'This event' : 'This event')}</span>`)}
    </div>

    <div class="db-cols">
      <div class="ad-card db-panel">
        <h2>To-dos ${todos.length || rems.length ? '<span class="db-count">' + (todos.reduce((t, g) => t + g.items.length, 0) + rems.length) + '</span>' : ''}</h2>
        ${remHtml}
        ${todosHtml}
      </div>

      <div class="ad-card db-panel">
        <h2>Next 30 days ${d.upcoming.length ? '<span class="db-count">' + d.upcoming.length + '</span>' : ''}</h2>
        ${jobsListHtml(ctx, d.upcoming)}
      </div>
    </div>

    <div class="db-foot">
    ${
        evc
            ? `
    <div class="ad-card db-panel db-event">
      <div class="db-event-head">
        <h2>${esc(evc.ev.name || 'Next event')}${evc.ev.subtitle ? ' <span>' + esc(evc.ev.subtitle) + '</span>' : ''}</h2>
        <p class="db-countdown">${countdown(evc.days)}</p>
      </div>
      <div class="db-event-grid">
        <div><p class="db-stat-label">Sites sold</p><p class="db-stat-num">${evc.sold} <small>of ${evc.total}</small></p>
          <div class="db-bar"><i style="width:${evc.total ? Math.round((evc.sold / evc.total) * 100) : 0}%"></i></div></div>
        <div><p class="db-stat-label">Vendor money</p><p class="db-stat-num">${money(evc.vendorCents)}</p></div>
        <div><p class="db-stat-label">Sponsorship</p><p class="db-stat-num">${money(evc.sponsorCents)} <small>of ${money(evc.goal)}</small></p>
          <div class="db-bar"><i style="width:${Math.min(100, Math.round((evc.sponsorCents / evc.goal) * 100))}%"></i></div></div>
      </div>
      <p class="db-event-links"><button type="button" class="ad-btn db-copy" data-copy="${attr('https://www.soundzgood.com.au/vendor-signup?event=' + evc.ev.id + '&waitlist=1')}">Copy waitlist link</button> <button type="button" class="ad-btn db-copy" data-copy="${attr('https://www.soundzgood.com.au/vendor-signup?event=' + evc.ev.id)}">Copy vendor signup link</button> &nbsp; <a href="#/vendors">Vendors</a> &middot; <a href="#/map">Sites &amp; Map</a> &middot; <a href="#/vendorEmail">Messages</a></p>
    </div>`
            : ''
    }

    <div class="ad-card db-panel">
      <h2>Sales by month, ${d.year}</h2>
      <div class="db-chart" role="img" aria-label="Sales by month">
        ${d.chart
            .map(
                (m) => `
          <div class="db-col${m.now ? ' is-now' : ''}" title="${attr(m.label + ': ' + money(m.cents))}">
            <span class="db-col-val">${m.cents ? '$' + (m.cents >= 100000 ? Math.round(m.cents / 100000) + 'k' : Math.round(m.cents / 100)) : ''}</span>
            <i style="height:${Math.round((m.cents / max) * 100)}%"></i>
            <span class="db-col-lab">${m.label}</span>
          </div>`
            )
            .join('')}
      </div>
    </div>
    </div>
  </section>`;
}
