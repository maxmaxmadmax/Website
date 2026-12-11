/* SOUNDZGOOD ADMIN - leads.js
   Leads: the gig lead generator.
   A plain script: every admin file shares one page scope, loaded in order by admin.html. */
'use strict';

/* =========================================================================
   LEADS — the gig lead generator, built into the admin panel.

   A lead is a prospect for work: production hire, a DJ/performance booking,
   or a venue/regular slot. They arrive from four places (auto-found events,
   manual add, website enquiries, a venue directory), you rate each one
   yourself with 1-5 stars, move it along a pipeline (New -> Contacted ->
   Quoted -> Negotiating -> Won/Lost), link a quote once you build one, and
   email them straight from here (draft + send, never auto-send). Styled to
   match Inventory and Crew & Vehicles.
   ========================================================================= */

const LEAD_TYPES = { production: 'Production hire', dj: 'DJ / Performance', venue: 'Venue / regular' };
const LEAD_SOURCES = { manual: 'Manual', auto: 'Auto-found', website: 'Website', directory: 'Directory' };
const LEAD_STAGE_ORDER = ['new', 'researching', 'contacted', 'quoted', 'negotiating', 'won', 'lost'];
const LEAD_STAGES = {
    new: 'New',
    researching: 'Researching',
    contacted: 'Contacted',
    quoted: 'Quote Sent',
    negotiating: 'In Discussion',
    won: 'Won',
    lost: 'Lost'
};

/*  Heat rating carried over from the research import (Grok's Hot/Warm/...).
    Kept apart from Max's own 5-star rating, which is his call alone.
    Existing = a job SoundzGood already has/won; Locked = someone else is on
    it. Both are flags only - nothing is blocked.                          */
const GROK_ORDER = ['Hot', 'Existing', 'Warm', 'Cool', 'Locked', 'Skip'];
const GROK_PILL = {
    Hot: 'ad-pill-red',
    Existing: 'ad-pill-green',
    Warm: 'ad-pill-amber',
    Cool: 'ad-pill-blue',
    Locked: 'ad-pill-grey',
    Skip: 'ad-pill-grey'
};

function blankLead(type) {
    return {
        type: LEAD_TYPES[type] ? type : 'production',
        title: '',
        contactName: '',
        phone: '',
        email: '',
        website: '',
        socials: '',
        eventName: '',
        eventDate: '',
        dateText: '',
        venue: '',
        town: '',
        crowd: '',
        source: 'manual',
        sourceUrl: '',
        ticketUrl: '',
        budget: '',
        needs: '',
        rating: 0,
        stage: 'new',
        category: '',
        grokRating: '',
        winPct: '',
        nextAction: '',
        incumbent: '',
        haul: '',
        whyFit: '',
        decisionMaker: '',
        linkedQuoteId: '',
        linkedQuoteNumber: '',
        lastContacted: '',
        notes: '',
        importBatch: '',
        estValueCents: 0,
        followUp: '',
        target: false,
        contacts: [],
        files: [],
        history: [],
        km: '',
        organiser: '',
        startTime: '',
        imageUrl: '',
        imageBroken: false,
        eoiDate: '',
        eoiNote: '',
        recurrence: '',
        lastEdition: '',
        venueSetup: '',
        power: '',
        summary: '',
        liveMusic: '',
        pitch: '',
        // the acts, from Phil (Max, 4 Dec 2026): [{ name, info, following, url, image, bio }]
        artists: []
    };
}

/*  No phone and no email = can't be worked yet. Worked out live, so it
    clears itself the moment a contact detail is added.                    */
function leadNeedsContact(r) {
    return !String(r.email || '').trim() && !String(r.phone || '').trim();
}

/*  Which month a lead sits in, as 'YYYY-MM' - from the exact date when
    there is one, else read out of the date as the research listed it
    ("Oct 2026", "~Jun/Jul 2027", "May annual"). A month with no year is
    taken as its next occurrence. '' when there is no month at all
    ("TBC 2027", "Recurring / seasonal").                                  */
const LEAD_MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function leadMonthKey(r) {
    if (r.eventDate && /^\d{4}-\d{2}/.test(r.eventDate)) return r.eventDate.slice(0, 7);
    const s = String(r.dateText || '');
    const m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i);
    if (!m) return '';
    const mon = LEAD_MON.indexOf(m[1].toLowerCase()) + 1;
    const y = s.match(/\b(20\d\d)\b/);
    let year = y ? Number(y[1]) : 0;
    if (!year) {
        const now = new Date();
        year = now.getFullYear() + (mon < now.getMonth() + 1 ? 1 : 0);
    }
    return year + '-' + String(mon).padStart(2, '0');
}

/*  Real week-of-year numbers (ISO: weeks start Monday, week 1 is the one
    holding the year's first Thursday - 52 or 53 a year). A week belongs
    to the month its Thursday is in, so a week that straddles two months
    sits under the one with most of its days, and every week shows once.  */
function isoWeekInfo(date) {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    const dow = d.getUTCDay() || 7; // Mon=1 .. Sun=7
    const thu = new Date(d);
    thu.setUTCDate(d.getUTCDate() + 4 - dow);
    const mon = new Date(d);
    mon.setUTCDate(d.getUTCDate() + 1 - dow);
    const yearStart = Date.UTC(thu.getUTCFullYear(), 0, 1);
    const week = Math.ceil(((thu - yearStart) / 86400000 + 1) / 7);
    return {
        key: thu.getUTCFullYear() + '-W' + String(week).padStart(2, '0'),
        week,
        monthKey: thu.getUTCFullYear() + '-' + String(thu.getUTCMonth() + 1).padStart(2, '0'),
        monday: new Date(mon.getUTCFullYear(), mon.getUTCMonth(), mon.getUTCDate())
    };
}

/*  The week a lead falls in ('2026-W39'), exact dates only - a lead that
    only knows its month has no week and stays off the week rows.        */
function leadWeekKey(r) {
    if (!r.eventDate || !/^\d{4}-\d{2}-\d{2}/.test(r.eventDate)) return '';
    const [y, m, d] = r.eventDate.slice(0, 10).split('-').map(Number);
    return isoWeekInfo(new Date(y, m - 1, d)).key;
}

/*  LAST TIME IT RAN, read out of "Last year's edition" ("Sat 11 Oct 2025 ·
    ~2,800 people", "Fri 15 - Sun 17 May 2026", "2026 · 3–5 Jul"): an exact
    'YYYY-MM-DD' when there's a day, 'YYYY-MM' for a month only, else ''.
    Only past months count - it's the calendar's history of annual events. */
const LEAD_MON_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
function leadLastIso(r) {
    const s = String(r.lastEdition || '');
    if (!s) return '';
    const pad = (n) => String(n).padStart(2, '0');
    const mon = (m) => LEAD_MON.indexOf(m.slice(0, 3).toLowerCase()) + 1;
    let iso = '';
    let m = s.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/);
    if (m) iso = m[0];
    // "11 Oct 2025", "15 - Sun 17 May 2026", "22–24 Mar 2019" -> the first day
    if (
        !iso &&
        (m = s.match(new RegExp('\\b(\\d{1,2})(?:\\s*[–-]\\s*(?:[a-z]{3}\\s+)?\\d{1,2})?\\s+' + LEAD_MON_RE + ',?\\s+(20\\d\\d)\\b', 'i')))
    )
        iso = m[3] + '-' + pad(mon(m[2])) + '-' + pad(m[1]);
    // "2026 · 3–5 Jul"
    if (!iso && (m = s.match(new RegExp('\\b(20\\d\\d)\\b[^0-9]{0,6}(\\d{1,2})(?:\\s*[–-]\\s*\\d{1,2})?\\s+' + LEAD_MON_RE, 'i'))))
        iso = m[1] + '-' + pad(mon(m[3])) + '-' + pad(m[2]);
    // "Oct 2025"
    if (!iso && (m = s.match(new RegExp('\\b' + LEAD_MON_RE + '\\s+(20\\d\\d)\\b', 'i')))) iso = m[2] + '-' + pad(mon(m[1]));
    const now = new Date();
    const nowKey = now.getFullYear() + '-' + pad(now.getMonth() + 1);
    return iso && iso.slice(0, 7) < nowKey ? iso : '';
}
function leadLastWeekKey(r) {
    const iso = leadLastIso(r);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return isoWeekInfo(new Date(y, m - 1, d)).key;
}

/*  "21–27 Sep 2026" for the week starting on the given Monday. */
function weekRangeLabel(monday) {
    const sun = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    const mon3 = (dt) => LEAD_MON[dt.getMonth()].charAt(0).toUpperCase() + LEAD_MON[dt.getMonth()].slice(1);
    return monday.getMonth() === sun.getMonth()
        ? `${monday.getDate()}–${sun.getDate()} ${mon3(sun)} ${sun.getFullYear()}`
        : `${monday.getDate()} ${mon3(monday)} – ${sun.getDate()} ${mon3(sun)} ${sun.getFullYear()}`;
}

/*  High / medium / low for the calendar dots. Max's own stars win once he
    has rated a lead; until then the research heat stands in.             */
function leadPriority(r) {
    const n = Math.round(r.rating || 0);
    if (n >= 4) return 'high';
    if (n === 3) return 'medium';
    if (n >= 1) return 'low';
    if (r.grokRating === 'Hot' || r.grokRating === 'Existing') return 'high';
    if (r.grokRating === 'Warm') return 'medium';
    return 'low';
}

let leadDraft = blankLead();

/*  The rating deck redraws on outside changes, but not mid-save or while a tip is typed. */
function rateDeckCanRedraw() {
    if (state.view !== 'leadRate') return false;
    if (state.rate && (state.rate.busy || state.rate.edit || state.rate.tip || state.rate.sheet)) return false;
    const a = document.activeElement;
    return !(a && a.matches && a.matches('[data-rate-tip-text]'));
}

function subscribeToScout() {
    const { doc, onSnapshot } = fb.f;
    unsubscribes.push(
        onSnapshot(
            doc(fb.db, 'scout', 'state'),
            (d) => {
                state.scoutState = d.exists() ? d.data() : {};
                if (rateDeckCanRedraw()) render();
            },
            (err) => console.error('scout', err)
        )
    );
}

function subscribeToLeads() {
    const { collection, onSnapshot } = fb.f;
    unsubscribes.push(
        onSnapshot(
            collection(fb.db, 'leads'),
            (snap) => {
                let rows = snapRows(snap);
                // older Findo / Tell finds stay with Phil until he's checked them; Findo now fills in as he finds (findoFilled), so those show straight away
                const withPhil = (r) => (r.foundBy === 'Findo' || r.foundBy === 'Tell') && !r.enrichedAt && !r.findoFilled;
                state.withPhil = rows.filter(withPhil).length;
                // "Delete" only archives: kept so Findo won't re-add them, restorable from the menu
                state.archivedLeads = rows.filter((r) => r.archived);
                rows = rows.filter((r) => !withPhil(r) && !r.archived);
                /*  Open leads first (by pipeline order), then Max's stars, then the
          imported heat (Hot first) and win %, then name. Won/Lost fall to
          the bottom - they are done with.                                 */
                const grokRank = (r) => {
                    const i = GROK_ORDER.indexOf(r.grokRating);
                    return i < 0 ? 99 : i;
                };
                rows.sort(
                    (a, b) =>
                        LEAD_STAGE_ORDER.indexOf(a.stage || 'new') - LEAD_STAGE_ORDER.indexOf(b.stage || 'new') ||
                        (b.rating || 0) - (a.rating || 0) ||
                        grokRank(a) - grokRank(b) ||
                        (Number(b.winPct) || 0) - (Number(a.winPct) || 0) ||
                        (a.title || '').localeCompare(b.title || '', undefined, { numeric: true, sensitivity: 'base' })
                );
                state.leads = rows;
                if (state.view === 'leads') {
                    if (state.openLeadId) renderLeadListParts(true);
                    else render();
                }
                if (rateDeckCanRedraw()) render();
            },
            (err) => console.error('leads', err)
        )
    );
}

VIEWS.leads = {
    html() {
        const open = state.openLeadId != null;
        return `<div class="inv-wrap${open ? ' has-detail' : ''}">
      ${leadMainHtml()}
      ${open ? leadDetailHtml() : ''}
      ${state.leadCompose ? leadComposeHtml() : ''}
    </div>`;
    },
    wire() {
        wireLeadImageErrors();
        wireLeadList();
        if (state.openLeadId != null) wireLeadDetail();
        if (state.leadCompose) wireLeadCompose();
    }
};

/*  The categories actually in use, for the filter - so it grows with the
    data instead of being a hard-coded list.                              */
function leadCategories() {
    const set = new Set();
    (state.leads || []).forEach((r) => {
        if (r.category) set.add(r.category);
    });
    return [...set].sort((a, b) => a.localeCompare(b));
}

/*  The calendar shows EVERY lead, whatever chip is on, and picking a month /
    week on it lists everything then (Follow-ups would hide nearly all) - so
    the big number on the month always matches the list (Max, 4 Dec 2026). */
function leadFiltered(ignoreMonth, ignoreChip) {
    const rows = !ignoreChip && state.leadChip === 'deleted' ? state.archivedLeads || [] : state.leads || [];
    const f = state.leadFilter || 'all';
    const tf = state.leadTypeFilter || 'all';
    const cf = state.leadCatFilter || 'all';
    const gf = state.leadGrokFilter || 'all';
    const kf = state.leadContactFilter || 'all';
    const rf = state.leadRegionFilter || 'all';
    const sf = state.leadSizeFilter || 'all';
    const chip = ignoreChip || (!ignoreMonth && (state.leadMonth || state.leadWeek)) ? 'all' : state.leadChip || 'all';
    const needle = (state.leadSearch || '').trim().toLowerCase();
    return rows.filter((r) => {
        if (f !== 'all' && (r.stage || 'new') !== f) return false;
        if (tf !== 'all' && (r.type || 'production') !== tf) return false;
        if (cf !== 'all' && (r.category || '') !== cf) return false;
        if (gf !== 'all' && (r.grokRating || '') !== gf) return false;
        if (kf === 'needs' && !leadNeedsContact(r)) return false;
        if (kf === 'email' && !String(r.email || '').trim()) return false;
        if (kf === 'phone' && !String(r.phone || '').trim()) return false;
        if (rf !== 'all' && leadRegion(r) !== rf) return false;
        if (sf !== 'all' && leadSize(r) !== sf) return false;
        if (!leadChipMatch(r, chip)) return false;
        if ((state.leadRange || 'all') !== 'all' && !leadInRange(r, state.leadRange)) return false;
        if (!ignoreMonth && state.leadMonth && leadMonthKey(r) !== state.leadMonth && leadLastIso(r).slice(0, 7) !== state.leadMonth)
            return false;
        if (!ignoreMonth && state.leadWeek && leadWeekKey(r) !== state.leadWeek && leadLastWeekKey(r) !== state.leadWeek) return false;
        if (!needle) return true;
        return [
            r.title,
            r.organiser,
            r.contactName,
            r.decisionMaker,
            r.eventName,
            r.town,
            r.venue,
            r.email,
            r.phone,
            r.category,
            r.nextAction,
            r.incumbent,
            ...(r.contacts || []).map((c) => c.name + ' ' + c.email)
        ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(needle);
    });
}

/*  The quick-filter chips (and the KPI tiles, which share them). */
function leadChipMatch(r, chip) {
    const st = r.stage || 'new';
    switch (chip) {
        case 'all':
            return true;
        case 'targets':
            return !!r.target;
        case 'flagged':
            return !!r.outreachFlag;
        case 'deleted':
            return !!r.archived;
        case 'hot':
        case 'high':
            return !!Number(r.rating) && leadPriority(r) === 'high';
        case 'medium':
        case 'low':
            return !!Number(r.rating) && leadPriority(r) === chip;
        case 'needs':
            return leadNeedsContact(r);
        case 'stale':
            return !!r.imageBroken;
        case 'followups':
            return leadFollowState(r) !== '';
        case 'quotes':
            return st === 'quoted';
        case 'inplay':
            return st === 'contacted' || st === 'quoted' || st === 'negotiating';
        default:
            return st === chip; // won / lost
    }
}

/*  Follow-ups: 'overdue' (date has passed), 'due' (within the next 7 days),
    or '' - and never for leads already won or lost. Shown on screen only;
    nothing is emailed or notified.                                        */
function leadFollowState(r) {
    const fu = String(r.followUp || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fu)) return '';
    const st = r.stage || 'new';
    if (st === 'won' || st === 'lost') return '';
    if (fu < todayIso()) return 'overdue';
    const wk = new Date();
    wk.setDate(wk.getDate() + 7);
    return fu <= isoDay(wk) ? 'due' : '';
}

/*  A published supplier deadline (EOI / tender): when it closes and how
    close that is. null when there isn't one.                           */
function leadEoi(r) {
    const d = String(r.eoiDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const days = Math.round((new Date(d + 'T00:00:00') - new Date(todayIso() + 'T00:00:00')) / 86400000);
    let when = 'later';
    if (days < 0) when = 'closed';
    else if (days <= 30) when = 'soon';
    return { date: d, days, state: when, note: String(r.eoiNote || '').trim() };
}
const LEAD_POWER = { mains: 'Mains power on site', generator: 'Generator needed', unknown: 'Power unknown' };

/*  Region, read from the venue / town / name. North QLD focused.        */
const LEAD_REGIONS = [
    [
        'whitsundays',
        'Whitsundays & Bowen',
        /bowen|airlie|proserpine|cannonvale|whitsunday|hamilton island|hayman|daydream|collinsville|jubilee pocket|shute harbour|cape gloucester|hydeaway|dingo beach|gumlu|guthalungra|merinda|scottville|ben bolt/i
    ],
    [
        'mackay',
        'Mackay & Isaac',
        /mackay|sarina|moranbah|nebo|clermont|dysart|middlemount|glenden|eungella|finch hatton|marian|mirani|walkerston|seaforth|st lawrence|calen|farleigh|palmyra|isaac|bucasia|ooralea|harrup/i
    ],
    [
        'townsville',
        'Townsville & Burdekin',
        /townsville|\bayr\b|home hill|burdekin|giru|brandon|charters towers|ingham|cardwell|hinchinbrook|magnetic island|lucinda|ravenswood|halifax|bluewater|kirwan|the ville|brothers leagues/i
    ],
    [
        'cairns',
        'Cairns & Far North',
        /cairns|mareeba|atherton|yungaburra|port douglas|innisfail|tully|mission beach|kuranda|malanda|ravenshoe|herberton|cooktown|tablelands|gordonvale|babinda|kerribee|cazaly/i
    ],
    [
        'central',
        'Central QLD',
        /rockhampton|yeppoon|gladstone|emerald|biloela|blackwater|capricorn|moura|springsure|fitzroy|frenchville|sapphire|rubyvale/i
    ],
    [
        'outback',
        'Outback',
        /mount isa|mt isa|winton|longreach|barcaldine|richmond|hughenden|cloncurry|julia creek|isisford|blackall|charleville|boulia|birdsville|tambo|aramac|muttaburra|prairie|torrens creek|pentland|ewan|georgetown|croydon|normanton|karumba|camooweal|bedourie|windorah|quilpie|jericho|\balpha\b|ilfracombe|kynuna|mckinlay|outback/i
    ]
];
function leadRegion(r) {
    const t = [r.venue, r.town, r.title, r.eventName].filter(Boolean).join(' ');
    const hit = LEAD_REGIONS.find(([, , re]) => re.test(t));
    return hit ? hit[0] : 'other';
}

/*  Size, from the expected attendance text ("~3,000 expected").         */
const LEAD_SIZES = [
    ['small', 'Under 300'],
    ['medium', '300–2,000'],
    ['large', '2,000–10,000'],
    ['major', '10,000+'],
    ['unknown', 'Size unknown']
];
function leadCrowdNum(r) {
    const m = String(r.crowd || '')
        .replace(/,/g, '')
        .match(/(\d+(?:\.\d+)?)\s*(k\b)?/i);
    if (!m) return 0;
    return Math.round(parseFloat(m[1]) * (m[2] ? 1000 : 1));
}
function leadSize(r) {
    const n = leadCrowdNum(r);
    if (!n) return 'unknown';
    if (n < 300) return 'small';
    if (n < 2000) return 'medium';
    if (n < 10000) return 'large';
    return 'major';
}

/*  The next thing to do on a lead, worked out from where it's up to.
    Clicking it does that thing.                                          */
function leadNextAct(r) {
    const st = r.stage || 'new';
    if (st === 'won' || st === 'lost') return null;
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(r.email || '').trim());
    const phone = !!String(r.phone || '').trim();
    if (!email && !phone) return { k: 'contact', label: 'Find contact', rank: 2 };
    const reach = (label, rank) =>
        email ? { k: 'email', label, rank } : { k: 'call', label: label === 'Follow up' ? 'Call to follow up' : 'Call', rank };
    if (leadFollowState(r) === 'overdue') return { ...reach('Follow up', 0), overdue: true };
    if (st === 'researching') return { k: 'research', label: 'Research', rank: 3 };
    if (st === 'quoted') return { k: 'quote', label: r.linkedQuoteId ? 'Send quote' : 'Create quote', rank: 4 };
    if (st === 'contacted' || st === 'negotiating') return reach('Follow up', 5);
    return reach('Prepare outreach', 1);
}
function leadNextActHtml(r) {
    const a = leadNextAct(r);
    if (!a) return '<span class="ad-cell-muted">—</span>';
    const ico = { email: '✉', call: '📞', contact: '🔍', research: '🔎', quote: '▦' }[a.k] || '›';
    const cls = `lead-nact is-${a.k}${a.overdue ? ' is-overdue' : ''}`;
    const q = (s) => encodeURIComponent(s.replace(/\s+/g, ' ').trim());
    if (a.k === 'call') {
        return `<a class="${cls}" href="tel:${attr(String(r.phone).replace(/[^\d+]/g, ''))}" title="Call ${attr(r.phone)}">${ico} ${esc(a.label)}</a>`;
    }
    if (a.k === 'contact' || a.k === 'research') {
        const what =
            a.k === 'contact'
                ? `${r.contactName || r.title || ''} ${r.venue || ''} contact email phone`
                : `${r.title || r.eventName || ''} ${r.venue || ''}`;
        return `<a class="${cls}" href="https://www.google.com/search?q=${q(what)}" target="_blank" rel="noopener noreferrer" title="Search the web">${ico} ${esc(a.label)}</a>`;
    }
    return `<button type="button" class="${cls}" data-lead-nact="${a.k}" data-id="${attr(r.id)}">${ico} ${esc(a.label)}</button>`;
}

/*  Contacts: the main contact (the lead's own fields) plus any extras. */
function leadContactCount(r) {
    const main = [r.contactName, r.phone, r.email].some((v) => String(v || '').trim()) ? 1 : 0;
    return main + (Array.isArray(r.contacts) ? r.contacts.length : 0);
}

/*  A real date when there is one; otherwise the date as the research listed
    it ("TBC 2027", "Sep annual") rather than inventing a day.            */
function leadWhen(r) {
    return r.eventDate ? fmtLeadDate(r.eventDate) : r.dateText || '';
}

/*  The list's short date: "13 Feb 2027", "~Feb 2027", "2027" or "TBC" -
    the full date note stays in the lead's details (Max, 3 Dec 2026).   */
function leadShortWhen(r) {
    if (leadHasExactDate(r)) return fmtLeadDate(r.eventDate.slice(0, 10));
    const k = leadMonthKey(r);
    if (k) {
        const [y, m] = k.split('-').map(Number);
        return '~' + new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'short', year: 'numeric' });
    }
    const y = String(r.dateText || '').match(/\b(20\d\d)\b/);
    return y ? y[1] : r.dateText ? 'TBC' : '';
}

/*  The list's place: the town and how far - "Bowen · local", "Mackay · 189 km". */
function leadShortWhere(r) {
    const town =
        String(r.town || '').trim() ||
        String(r.venue || '')
            .split(',')[0]
            .trim();
    const km = leadKm(r);
    const far = km == null ? '' : km === 0 ? 'local' : km.toLocaleString('en-AU') + ' km';
    return [town, far].filter(Boolean).join(' · ');
}

function grokPill(g) {
    return GROK_PILL[g] ? `<span class="ad-pill ${GROK_PILL[g]}">${esc(g)}</span>` : '';
}

function fmtLeadDate(iso) {
    if (!iso) return '';
    const d = new Date(iso + 'T00:00:00');
    if (isNaN(d)) return iso;
    return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
}

/* ---- the month strip across the top: a dot per lead, coloured by
        priority. Click a month to filter to it, click again to clear. ---- */
const LEAD_CAL_MONTHS = 12;

/*  Financial-year week numbers, as Max works them: Week 1 is the first week
    of July (the Mon-Sun week holding July's first Thursday), counting on to
    52 or 53 at the end of June. A week belongs to the FY and the month its
    Thursday falls in, so every week appears exactly once.                */
function leadFyWeek(monday) {
    const thu = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
    const fyYear = thu.getMonth() >= 6 ? thu.getFullYear() : thu.getFullYear() - 1; // FY that starts July fyYear
    const jul1 = new Date(fyYear, 6, 1);
    const firstThu = new Date(fyYear, 6, 1 + ((4 - jul1.getDay() + 7) % 7));
    const week = Math.round((thu - firstThu) / (7 * 86400000)) + 1;
    const label = 'FY' + String(fyYear % 100).padStart(2, '0') + '/' + String((fyYear + 1) % 100).padStart(2, '0');
    return { week, fyYear, label };
}

const VERDICT_LANE = { chase: 'high', save: 'medium', pass: 'low' };
const LANE_WORD = { won: 'won', high: 'chase', medium: 'maybe', low: 'skip', quoted: 'quoted', past: 'ran then' };

/*  Quotes / jobs with an event date (picked, or typed like "Tue 22 June 2027"):
    [{ q, iso, booked }]. Booked = deposit in or paid. Cancelled, declined,
    expired, vendor sites and templates are left off.                     */
function leadCalQuotes() {
    const out = [];
    (state.quoteDocs || []).forEach((q) => {
        if (q.vendor || q.isTemplate || ['cancelled', 'declined', 'expired'].includes(q.status)) return;
        let iso = q.hire && q.hire.startDate;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) {
            const m = String((q.customer && q.customer.eventDate) || '').match(
                new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+' + LEAD_MON_RE + ',?\\s+(20\\d\\d)\\b', 'i')
            );
            iso = m
                ? m[3] + '-' + String(LEAD_MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1).padStart(2, '0') + '-' + m[1].padStart(2, '0')
                : '';
        }
        if (iso) out.push({ q, iso, booked: q.status === 'paid' || q.paymentStatus === 'deposit' || q.paymentStatus === 'paid' });
    });
    return out;
}

/*  Picked a month / week on the calendar: its quotes and booked jobs too,
    above the leads, so a gold badge always leads somewhere.              */
function leadPickedQuotesHtml() {
    if (!state.leadMonth && !state.leadWeek) return '';
    const inPick = (iso) => (state.leadWeek ? leadWeekKey({ eventDate: iso }) === state.leadWeek : iso.slice(0, 7) === state.leadMonth);
    const hits = leadCalQuotes()
        .filter(({ iso }) => inPick(iso))
        .sort((a, b) => a.iso.localeCompare(b.iso));
    // OUR EVENTS in the picked week / month (the purple weeks), drafts = proposed
    const ours = (state.events || [])
        .filter(
            (ev) =>
                /^\d{4}-\d{2}-\d{2}$/.test(String(ev.dateISO || '')) && !['archived', 'cancelled'].includes(ev.status) && inPick(ev.dateISO)
        )
        .sort((a, b) => a.dateISO.localeCompare(b.dateISO));
    if (!hits.length && !ours.length) return '';
    const oursHtml = ours
        .map(
            (ev) => `<a class="lead-pq-row is-ours" href="#/event?id=${attr(ev.id)}">
          <i class="lead-cours">&#9873;</i>
          <span class="lead-pq-name">${esc(ev.name || ev.id)}</span>
          <span class="lead-pq-when">${esc(fmtLeadDate(ev.dateISO))}</span>
          <span class="lead-pq-st">${ev.status === 'draft' ? 'Our event · proposed' : 'Our event'}</span></a>`
        )
        .join('');
    if (!hits.length)
        return `<div class="lead-pq"><p class="lead-pq-h">Our events in ${esc(leadCalPicked())} (${ours.length})</p>${oursHtml}</div>`;
    return `<div class="lead-pq">
      ${ours.length ? `<p class="lead-pq-h">Our events in ${esc(leadCalPicked())} (${ours.length})</p>${oursHtml}` : ''}
      <p class="lead-pq-h">Quotes &amp; jobs in ${esc(leadCalPicked())} (${hits.length})</p>
      ${hits
          .map(({ q, iso, booked }) => {
              const c = q.customer || {};
              const name = c.eventName || c.business || c.name || q.number || 'Quote';
              return `<a class="lead-pq-row" href="#/quoteDocs?q=${attr(q.id)}">
          <i class="lead-dot ${booked ? 'is-won' : 'is-quoted'}"></i>
          <span class="lead-pq-name">${esc(name)}</span>
          <span class="lead-pq-when">${esc(fmtLeadDate(iso))}</span>
          <span class="lead-pq-st">${booked ? 'Booked' : esc(q.number || 'Quote')}</span></a>`;
          })
          .join('')}
    </div>`;
}

function leadCalendarHtml() {
    const now = new Date();
    const nowKey = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
    const today = isoWeekInfo(now);
    const todayFy = leadFyWeek(today.monday);
    const start = new Date(now.getFullYear(), now.getMonth() + (state.leadCalOffset || 0), 1);
    const monthKeys = [];
    for (let i = 0; i < LEAD_CAL_MONTHS; i++) {
        const d = new Date(start.getFullYear(), start.getMonth() + i, 1);
        monthKeys.push(d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'));
    }

    // the real weeks in view, filed under the month their Thursday is in
    const weeksByMonth = {};
    monthKeys.forEach((k) => {
        weeksByMonth[k] = [];
    });
    const endLimit = new Date(start.getFullYear(), start.getMonth() + LEAD_CAL_MONTHS, 7);
    for (let mon = isoWeekInfo(start).monday; mon < endLimit; mon = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7)) {
        const w = isoWeekInfo(mon);
        if (weeksByMonth[w.monthKey]) weeksByMonth[w.monthKey].push(w);
    }

    // leads matching every other filter: by month, and (exact dates) by week
    const byMonth = {};
    const byWeek = {};
    const wonWeek = {}; // won jobs per week - a gold trophy sits above that week's dots
    // every lead per month / week - the SAME rule the list uses when you pick it (19 vs 21 fix, 3 Dec 2026)
    const monthLeads = {};
    const weekLeads = {};
    // last time it ran: a grey "last year" dot for EVERY lead (any chip), so going back reads as a history of annual events
    leadFiltered(true, true).forEach((r) => {
        const lk = leadLastIso(r).slice(0, 7);
        const lw = leadLastWeekKey(r);
        if (!lk || lk === leadMonthKey(r)) return;
        monthLeads[lk] = (monthLeads[lk] || 0) + 1;
        (byMonth[lk] = byMonth[lk] || []).push('past');
        if (lw && lw !== leadWeekKey(r)) {
            weekLeads[lw] = (weekLeads[lw] || 0) + 1;
            (byWeek[lw] = byWeek[lw] || []).push('past');
        }
    });
    leadFiltered(true, true).forEach((r) => {
        const k = leadMonthKey(r);
        if (!k) return;
        const wk = leadWeekKey(r);
        monthLeads[k] = (monthLeads[k] || 0) + 1;
        if (wk) weekLeads[wk] = (weekLeads[wk] || 0) + 1;
        // only leads Max has sorted get a dot: Won / Chase / Maybe (saved) / Skip (passed)
        const p = r.stage === 'won' ? 'won' : VERDICT_LANE[r.verdict] || '';
        if (p) {
            (byMonth[k] = byMonth[k] || []).push(p);
            if (wk) (byWeek[wk] = byWeek[wk] || []).push(p);
        }
        if (wk && r.stage === 'won') wonWeek[wk] = (wonWeek[wk] || 0) + 1;
    });
    /*  JOBS WON: every booked job in the Sales Pipeline
      (deposit in or paid) shows on this calendar as won - a gold dot and a
      trophy on its event week. A job already counted through a won lead
      that links to it isn't counted twice.                              */
    const wonViaLead = new Set((state.leads || []).filter((l) => l.stage === 'won' && l.linkedQuoteId).map((l) => l.linkedQuoteId));
    /*  QUOTED (Max, 4 Dec 2026): any other quote with an event date (picked,
        or typed like "Tue 22 June 2027") gets a gold-outlined badge on its week. */
    leadCalQuotes().forEach(({ q, iso, booked }) => {
        if (wonViaLead.has(q.id)) return;
        const r = { eventDate: iso };
        const k = leadMonthKey(r);
        const wk = leadWeekKey(r);
        if (!k) return;
        const lane = booked ? 'won' : 'quoted';
        (byMonth[k] = byMonth[k] || []).push(lane);
        if (wk) {
            (byWeek[wk] = byWeek[wk] || []).push(lane);
            if (booked) wonWeek[wk] = (wonWeek[wk] || 0) + 1;
        }
    });

    /*  OUR EVENTS (Max, 11 Dec 2026): our own events - Eatz & Beatz and the
        rest, drafts included (they're the proposed days) - get a purple
        flag on their week, so a clash with a gig is easy to see.          */
    const oursWeek = {};
    let oursCount = 0;
    (state.events || [])
        .filter((ev) => /^\d{4}-\d{2}-\d{2}$/.test(String(ev.dateISO || '')) && !['archived', 'cancelled'].includes(ev.status))
        .forEach((ev) => {
            const wk = leadWeekKey({ eventDate: ev.dateISO });
            if (!wk) return;
            (oursWeek[wk] = oursWeek[wk] || []).push(ev);
            if (monthKeys.includes(ev.dateISO.slice(0, 7))) oursCount++;
        });

    const rank = { won: -1, high: 0, medium: 1, low: 2, quoted: 3, past: 4 };
    const tally = { won: 0, high: 0, medium: 0, low: 0, quoted: 0, past: 0 };
    let cells = '';

    monthKeys.forEach((key) => {
        const [y, m] = key.split('-').map(Number);
        const all = byMonth[key] || [];
        all.forEach((p) => {
            tally[p]++;
        });
        const nLeads = monthLeads[key] || 0; // the big number = what the list shows for this month
        const monthSel = key === state.leadMonth;
        const cls = ['lead-cal-m', key === nowKey ? 'is-now' : '', monthSel ? 'is-sel' : '', nLeads || all.length ? '' : 'is-empty']
            .filter(Boolean)
            .join(' ');
        const longName = new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });

        //  One slot per week, spaced across the month; up to three dots stacked
        //  in each (highest priority first), so the year reads as 52 weeks.
        const slots = weeksByMonth[key]
            .map((w) => {
                const list = (byWeek[w.key] || []).slice().sort((a, b) => rank[a] - rank[b]);
                const fy = leadFyWeek(w.monday);
                const range = weekRangeLabel(w.monday);
                const on = state.leadWeek === w.key;
                const isToday = w.key === today.key;
                const ours = oursWeek[w.key] || [];
                const oursTip = ours
                    .map(
                        (ev) =>
                            'Our event: ' +
                            (ev.name || 'Event') +
                            ' (' +
                            fmtLeadDate(ev.dateISO) +
                            ')' +
                            (ev.status === 'draft' ? ' - proposed' : '')
                    )
                    .join(' · ');
                const cnt = { won: 0, high: 0, medium: 0, low: 0, quoted: 0, past: 0 };
                list.forEach((p) => {
                    cnt[p]++;
                });
                // fixed lanes - high on top, medium in the middle, low at the bottom -
                // so each colour lines up across the whole year
                const dots = list.length
                    ? ['won', 'high', 'medium', 'low']
                          .map((p) => (cnt[p] ? `<i class="lead-cdot is-${p}">${cnt[p]}</i>` : '<i class="lead-cdot is-empty"></i>'))
                          .join('') +
                      (cnt.quoted ? `<i class="lead-cdot is-quoted">${cnt.quoted}</i>` : '') +
                      (cnt.past ? `<i class="lead-cdot is-past">${cnt.past}</i>` : '')
                    : '';
                const breakdown = ['won', 'high', 'medium', 'low', 'quoted', 'past']
                    .filter((p) => cnt[p])
                    .map((p) => `${cnt[p]} ${LANE_WORD[p]}`)
                    .join(', ');
                return `<button type="button" class="lead-wslot${on ? ' is-sel' : ''}${isToday ? ' is-today' : ''}${list.length ? '' : ' is-empty'}${ours.length ? ' is-ours' : ''}"
                data-lead-week="${w.key}" aria-pressed="${on}"
                title="${oursTip ? attr(oursTip) + ' · ' : ''}Week ${fy.week} (${fy.label}) · ${range}${isToday ? ' · this week' : ''}${wonWeek[w.key] ? ' · ' + wonWeek[w.key] + ' won' : ''} · ${weekLeads[w.key] || 0} lead${weekLeads[w.key] === 1 ? '' : 's'} with this date${breakdown ? ' (sorted: ' + breakdown + ')' : ''}"><span class="lead-wslot-no">${fy.week}</span><span class="lead-wslot-dots">${wonWeek[w.key] ? '<i class="lead-ctrophy" aria-label="Won">🏆</i>' : ''}${dots || '<i class="lead-cdot is-empty"></i><i class="lead-cdot is-empty"></i><i class="lead-cdot is-empty"></i><i class="lead-cdot is-empty"></i>'}</span></button>`;
            })
            .join('');

        cells += `
      <div class="${cls}">
        <button type="button" class="lead-cal-head" data-lead-month="${key}" aria-pressed="${monthSel}"
                aria-label="${longName}: ${nLeads} lead${nLeads === 1 ? '' : 's'}">
          <span class="lead-cal-mon">${LEAD_MON[m - 1].toUpperCase()}</span>
          <span class="lead-cal-yr">${y}</span>
          <strong class="lead-cal-big">${nLeads || '—'}</strong>
        </button>
        <div class="lead-wkrow">${slots}</div>
      </div>`;
    });

    const picked = leadCalPicked();

    return `
    <div class="lead-cal lead-cal-v3">
      <button type="button" class="lead-cal-arrow" data-lead-cal="-3" aria-label="Earlier months">&#8249;</button>
      <div class="lead-cal-track">${cells}</div>
      <button type="button" class="lead-cal-arrow" data-lead-cal="3" aria-label="Later months">&#8250;</button>
    </div>
    <div class="lead-cal-legend">
      <span class="lead-cal-today">Today: Week ${todayFy.week} · ${todayFy.label}</span>
      <span class="lead-leg-ours"><i class="lead-cours">&#9873;</i> Our events (${oursCount})</span>
      <span><i class="lead-dot is-won"></i> Won (${tally.won})</span>
      <span><i class="lead-dot is-quoted"></i> Quoted (${tally.quoted})</span>
      <span><i class="lead-dot is-high"></i> Chase (${tally.high})</span>
      <span><i class="lead-dot is-medium"></i> Maybe (${tally.medium})</span>
      <span><i class="lead-dot is-low"></i> Skip (${tally.low})</span>
      <span><i class="lead-dot is-past"></i> Last time it ran (${tally.past})</span>
      ${state.leadCalOffset ? '' : '<button type="button" class="lead-cal-link" data-lead-cal="-12">‹ Look back a year</button>'}
      ${state.leadCalOffset ? '<button type="button" class="lead-cal-link" data-lead-cal="today">Back to this month</button>' : ''}
      ${picked ? `<button type="button" class="lead-cal-clear" data-lead-clear="1">Showing ${esc(picked)} &times;</button>` : ''}
    </div>`;
}

/*  The strip and the rows both follow the filters, so any filter change
    redraws both. The strip wires itself by delegation on its host, which
    survives the redraw.                                                  */
function renderLeadListParts(keepPage) {
    if (!keepPage) {
        state.leadPage = 1;
        const wrap = document.querySelector('.lead-table-wrap');
        if (wrap) wrap.scrollTop = 0;
    }
    const cal = document.getElementById('lead-cal');
    if (cal) cal.innerHTML = leadCalendarHtml();
    const chips = document.getElementById('lead-chips');
    if (chips) chips.innerHTML = leadChipBarHtml();
    renderLeadRows();
}

function wireLeadCalendar() {
    const cal = document.getElementById('lead-cal');
    if (!cal) return;
    cal.addEventListener('click', (e) => {
        const clear = e.target.closest('[data-lead-clear]');
        if (clear) {
            state.leadMonth = '';
            state.leadWeek = '';
            renderLeadListParts();
            return;
        }
        const wk = e.target.closest('[data-lead-week]');
        if (wk) {
            const key = wk.getAttribute('data-lead-week');
            state.leadWeek = state.leadWeek === key ? '' : key;
            state.leadMonth = '';
            renderLeadListParts();
            return;
        }
        const m = e.target.closest('[data-lead-month]');
        if (m) {
            const key = m.getAttribute('data-lead-month');
            state.leadMonth = state.leadMonth === key ? '' : key;
            state.leadWeek = '';
            renderLeadListParts();
            return;
        }
        const a = e.target.closest('[data-lead-cal]');
        if (a) {
            const v = a.getAttribute('data-lead-cal');
            state.leadCalOffset = v === 'today' ? 0 : (state.leadCalOffset || 0) + Number(v);
            renderLeadListParts();
        }
    });
}

/* ---- look & feel helpers for the Event Opportunities (Leads) screen ---- */

/*  A coloured tile + icon per category stands in for a photo until real
    images arrive. Unknown categories fall back to the lead's type.      */
const LEAD_CAT_STYLE = {
    'Race days': ['🏇', 'lc-race'],
    'Rodeos/campdraft': ['🤠', 'lc-rodeo'],
    'Ag shows': ['🐄', 'lc-ag'],
    'Fishing/sports': ['🎣', 'lc-fish'],
    'Tourism/chamber': ['🌴', 'lc-tour'],
    'Council/civic': ['🏛️', 'lc-civic'],
    'Formal/debutante': ['💃', 'lc-formal'],
    'Corporate/mining': ['⛏️', 'lc-corp'],
    'Sport finals': ['🏆', 'lc-sport'],
    'Festivals/concerts': ['🎤', 'lc-fest'],
    'Pubs/live music': ['🍻', 'lc-pub']
};
const LEAD_TYPE_STYLE = { production: ['🎛️', 'lc-prod'], dj: ['🎧', 'lc-dj'], venue: ['🍻', 'lc-venue'] };
function leadCatStyle(r) {
    return LEAD_CAT_STYLE[r.category] || LEAD_TYPE_STYLE[r.type] || LEAD_TYPE_STYLE.production;
}
/*  A lead's photo is a LINK to the image on their own site - nothing is
    stored. If it stops loading, they've changed their site, so the lead is
    flagged "may be out of date" and queued for the research to re-check. */
function leadImageUrl(r) {
    const u = String(r.imageUrl || '').trim();
    if (/^https:\/\//i.test(u)) return u;
    if (/^http:\/\//i.test(u)) return 'https://' + u.slice(7); // a secure page can't show http images
    return '';
}
function leadCatTile(r, big) {
    const [icon, cls] = leadCatStyle(r);
    const url = r.imageBroken ? '' : leadImageUrl(r);
    const img = url
        ? `<img src="${attr(url)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-lead-img="${attr(r.id || '')}">`
        : '';
    return `<span class="lead-tile ${cls}${big ? ' is-big' : ''}${img ? ' has-img' : ''}${r.imageBroken ? ' is-stale' : ''}" aria-hidden="true">${icon}${img}${r.imageBroken && big ? '<em class="lead-stale-badge">!</em>' : ''}</span>`;
}

/*  One page-wide listener catches any lead photo that fails to load. */
let leadImgErrWired = false;
function wireLeadImageErrors() {
    if (leadImgErrWired) return;
    leadImgErrWired = true;
    document.addEventListener(
        'error',
        (e) => {
            const img = e.target;
            if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-lead-img')) return;
            const holder = img.parentElement;
            const id = img.getAttribute('data-lead-img');
            img.remove();
            if (holder) {
                holder.classList.remove('has-img');
                holder.classList.add('is-stale');
                if (holder.classList.contains('lead-tile') && !holder.querySelector('.lead-stale-badge')) {
                    holder.insertAdjacentHTML('beforeend', '<em class="lead-stale-badge">!</em>');
                }
            }
            if (navigator.onLine !== false) markLeadImageBroken(id); // offline isn't "out of date"
        },
        true
    );
}

async function markLeadImageBroken(id) {
    if (!id || id === '__new__') return;
    const cur = (state.leads || []).find((x) => x.id === id);
    if (!cur || cur.imageBroken) return;
    cur.imageBroken = true;
    if (state.openLeadId === id) leadDraft.imageBroken = true;
    try {
        const e = { at: Date.now(), text: 'Photo link stopped working — info may be out of date (queued for re-check)' };
        const { doc, setDoc, arrayUnion } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { imageBroken: true, imageBrokenAt: Date.now(), history: arrayUnion(e) }, { merge: true });
        cur.history = [...(cur.history || []), e];
    } catch (err) {
        console.error('photo flag', err);
    }
}

const LEAD_PRIO_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };

function leadStagePill2(stage) {
    const s = LEAD_STAGES[stage] ? stage : 'new';
    return `<span class="ad-pill lead-stage is-${s}">${esc(LEAD_STAGES[s])}</span>`;
}

/*  Value: the linked quote's total when there is one, else Max's estimate. */
function leadValue(r) {
    if (r.linkedQuoteId) {
        const q = (state.quoteDocs || []).find((x) => x.id === r.linkedQuoteId);
        if (q && q.totalCents > 0) return { cents: q.totalCents, src: 'quote', number: q.number || '' };
    }
    const e = Math.round(r.estValueCents || 0);
    return e > 0 ? { cents: e, src: 'est' } : null;
}
function leadDollars(cents) {
    return '$' + Math.round((cents || 0) / 100).toLocaleString('en-AU');
}
/*  Contact details as a row of small clickable icons under the lead name:
    phone (tap to call), email, website and social pages. Hover shows the
    number / address; clicking an icon does its job without opening the lead. */
const LEAD_SVG = {
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/></svg>',
    mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    web: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>',
    facebook:
        '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 8h3V4h-3a4 4 0 0 0-4 4v2H8v4h2v8h4v-8h3l1-4h-4V8.5a.5.5 0 0 1 .5-.5z"/></svg>',
    instagram:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r=".8" fill="currentColor"/></svg>',
    tiktok: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M14 3h3a4 4 0 0 0 4 4v3a7 7 0 0 1-4-1.3V15a6 6 0 1 1-6-6h.5v3.2A3 3 0 1 0 14 15z"/></svg>',
    youtube:
        '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M22 8.2a3 3 0 0 0-2.1-2.1C18 5.6 12 5.6 12 5.6s-6 0-7.9.5A3 3 0 0 0 2 8.2 31 31 0 0 0 1.6 12 31 31 0 0 0 2 15.8a3 3 0 0 0 2.1 2.1c1.9.5 7.9.5 7.9.5s6 0 7.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .4-3.8 31 31 0 0 0-.4-3.8zM10 15V9l5.2 3z"/></svg>',
    spotify:
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M7 9.5c3.5-1 7.2-.6 10 1M7.6 12.6c2.8-.8 5.8-.4 8 .9M8.3 15.5c2.2-.5 4.3-.2 6 .7"/></svg>',
    person: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>'
};
const LEAD_SOCIAL_HOSTS = [
    ['facebook', /(^|\.)(facebook\.com|fb\.com|fb\.me)$/i],
    ['instagram', /(^|\.)instagram\.com$/i],
    ['tiktok', /(^|\.)tiktok\.com$/i],
    ['youtube', /(^|\.)(youtube\.com|youtu\.be)$/i],
    ['spotify', /(^|\.)spotify\.com$/i] // artists' Spotify (Max, 4 Dec 2026)
];

/*  A web address as a safe http(s) URL, or null. */
function leadSafeUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return null;
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    try {
        const x = new URL(u);
        return x.protocol === 'http:' || x.protocol === 'https:' ? x : null;
    } catch (e) {
        return null;
    }
}
function leadSocialKind(x) {
    const host = x.hostname.replace(/^www\./, '');
    const hit = LEAD_SOCIAL_HOSTS.find(([, re]) => re.test(host));
    return hit ? hit[0] : '';
}

/*  Website + social pages, read from the website and Socials fields.
    Socials can be links ("facebook.com/xyz") or an @handle (Instagram). */
function leadLinks(r) {
    const out = [];
    const seen = new Set();
    // one icon per kind: the website, then the first Facebook / Instagram / TikTok / YouTube page
    const add = (kind, x) => {
        if (seen.has(kind)) return;
        seen.add(kind);
        out.push({ kind, x });
    };
    const web = leadSafeUrl(r.website);
    if (web) add(leadSocialKind(web) || 'web', web);
    String(r.socials || '')
        .split(/[\s,;|]+/)
        .filter(Boolean)
        .forEach((tok) => {
            if (/^@[\w.]{2,}$/.test(tok)) {
                const x = leadSafeUrl('instagram.com/' + tok.slice(1));
                if (x) add('instagram', x);
                return;
            }
            if (!/\.[a-z]{2,}/i.test(tok)) return;
            const x = leadSafeUrl(tok);
            const kind = x && leadSocialKind(x);
            if (kind) add(kind, x); // other links (X, LinkedIn, sub-sites) aren't shown as extra globes
        });
    return out;
}

/*  The socials field split into one box each: the first Facebook /
    Instagram / TikTok / YouTube link, everything else under Other.       */
const LEAD_SOCIAL_BOXES = [
    ['facebook', 'Facebook', 'https://facebook.com/…'],
    ['instagram', 'Instagram', 'https://instagram.com/… or @handle'],
    ['tiktok', 'TikTok', 'https://tiktok.com/@…'],
    ['youtube', 'YouTube', 'https://youtube.com/…'],
    ['spotify', 'Spotify', 'https://open.spotify.com/…'],
    ['other', 'Other links', 'Any other links, space between']
];
function leadSocialParts(r) {
    const out = { facebook: '', instagram: '', tiktok: '', youtube: '', spotify: '', other: [] };
    String(r.socials || '')
        .split(/[\s,;|]+/)
        .filter(Boolean)
        .forEach((tok) => {
            let kind = /^@[\w.]{2,}$/.test(tok) ? 'instagram' : '';
            if (!kind && /\.[a-z]{2,}/i.test(tok)) {
                const x = leadSafeUrl(tok);
                kind = (x && leadSocialKind(x)) || '';
            }
            if (kind && kind in out && kind !== 'other' && !out[kind]) out[kind] = tok;
            else out.other.push(tok);
        });
    out.other = out.other.join(' ');
    return out;
}

function leadContactIconsHtml(r) {
    const ic = [];
    const phone = String(r.phone || '').trim();
    if (phone) {
        ic.push(
            `<a class="lead-ic is-phone" href="tel:${attr(phone.replace(/[^\d+]/g, ''))}" title="Call ${attr(phone)}" aria-label="Call ${attr(phone)}">${LEAD_SVG.phone}</a>`
        );
    }
    const email = String(r.email || '').trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        ic.push(
            `<a class="lead-ic is-mail" href="mailto:${attr(email)}" title="Email ${attr(email)}" aria-label="Email ${attr(email)}">${LEAD_SVG.mail}</a>`
        );
    }
    const names = {
        web: 'Website',
        facebook: 'Facebook',
        instagram: 'Instagram',
        tiktok: 'TikTok',
        youtube: 'YouTube',
        spotify: 'Spotify'
    };
    leadLinks(r).forEach(({ kind, x }) => {
        const label = x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? x.pathname.replace(/\/$/, '') : '');
        ic.push(
            `<a class="lead-ic is-${kind}" href="${attr(x.href)}" target="_blank" rel="noopener noreferrer" title="${attr(names[kind] + ': ' + label)}" aria-label="${attr(names[kind] + ': ' + label)}">${LEAD_SVG[kind]}</a>`
        );
    });
    const crowd = r.crowd ? `<span class="lead-ev-crowd" title="Expected attendance">👥 ${esc(r.crowd)}</span>` : '';
    return ic.length || crowd ? `<span class="lead-ev-icons">${ic.join('')}${crowd}</span>` : '';
}

function leadValueHtml(r) {
    const v = leadValue(r);
    if (!v) return '<span class="ad-cell-muted">—</span>';
    return v.src === 'quote'
        ? `<span class="lead-val" title="Linked quote ${attr(v.number)}">${leadDollars(v.cents)}</span>`
        : `<span class="lead-val is-est" title="Your estimate">~${leadDollars(v.cents)}</span>`;
}

/*  How fresh a lead's info is: when the research last checked it (green
    under a month, amber under 3 months, red older) and when Max last
    changed it himself (the newest History entry).                     */
function leadFreshHtml(r) {
    const at = String(r.enrichedAt || '').slice(0, 10);
    let cls = 'is-none';
    let txt = "Phil hasn't checked this yet";
    if (/^\d{4}-\d{2}-\d{2}$/.test(at)) {
        const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at + 'T00:00:00')) / 86400000);
        if (days <= 30) cls = 'is-fresh';
        else if (days <= 90) cls = 'is-aging';
        else cls = 'is-stale';
        const rel = leadRelDay(at);
        txt = 'Phil checked ' + fmtLeadDate(at) + (/ago|Today|Yesterday/.test(rel) ? ' · ' + rel.toLowerCase() : '');
    }
    const mine = (r.history || []).reduce((m, e) => Math.max(m, Number(e && e.at) || 0), 0);
    const you = mine ? ' · you updated ' + leadRelDay(new Date(mine).toLocaleDateString('en-CA')).toLowerCase() : '';
    return `<p class="lead-fresh ${cls}"><span aria-hidden="true">🔍</span> ${esc(txt + you)}</p>`;
}

/*  "Last updated 3 Dec 2026" - the newest of any edit, Phil's check or a
    history line. Quiet, at the foot of the Overview.                     */
function leadUpdatedHtml(r) {
    const hist = (r.history || []).reduce((m, e) => Math.max(m, Number(e && e.at) || 0), 0);
    const phil = Date.parse(String(r.enrichedAt || '').slice(0, 10)) || 0;
    const t = Math.max(Number(r.updatedAt) || 0, hist, phil);
    if (!t) return '';
    const iso = new Date(t).toLocaleDateString('en-CA');
    const rel = leadRelDay(iso);
    return `<p class="lead-updated">Last updated ${esc(/ago|Today|Yesterday/.test(rel) ? rel.toLowerCase() : fmtLeadDate(iso))}</p>`;
}

function leadRelDay(iso) {
    if (!iso) return '';
    const d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d)) return String(iso);
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    const n = Math.round((t - d) / 86400000);
    if (n < 0) return fmtLeadDate(String(iso).slice(0, 10));
    if (n === 0) return 'Today';
    if (n === 1) return 'Yesterday';
    if (n < 7) return n + ' days ago';
    if (n < 35) {
        const w = Math.round(n / 7);
        return w + ' week' + (w === 1 ? '' : 's') + ' ago';
    }
    return fmtLeadDate(String(iso).slice(0, 10));
}

function leadHasExactDate(r) {
    return !!(r.eventDate && /^\d{4}-\d{2}-\d{2}/.test(r.eventDate));
}
/*  A month-only lead is taken as mid-month (the 15th) - the same day it
    sorts on - so late in a month, "Sep annual" counts as been and gone.  */
function leadIsPast(r) {
    if (leadHasExactDate(r)) return r.eventDate.slice(0, 10) < todayIso();
    const k = leadMonthKey(r);
    return !!k && k + '-15' < todayIso();
}

/*  The "Showing:" range. Past events never count as upcoming, even when
    they fall earlier in this month.                                       */
function leadInRange(r, rg) {
    const k = leadMonthKey(r);
    if (rg === 'nodate') return !k;
    if (!k) return false;
    const past = leadIsPast(r);
    if (rg === 'past') return past;
    if (past) return false;
    const now = new Date();
    const span = { month: 1, next3: 3 }[rg] || 12;
    const end = new Date(now.getFullYear(), now.getMonth() + span - 1, 1);
    const endKey = end.getFullYear() + '-' + String(end.getMonth() + 1).padStart(2, '0');
    return k <= endKey;
}

/*  Sort key date: the exact day, else mid-month for a month-only lead. */
function leadSortDate(r) {
    if (leadHasExactDate(r)) return r.eventDate.slice(0, 10);
    const k = leadMonthKey(r);
    return k ? k + '-15' : '';
}

/*  Column sorting, built like the Inventory table: click a header to sort
    by it, click the active one again to flip. Each column starts in its
    natural direction (soonest date, High heat, biggest value, most recent
    contact, else A-Z), and blanks always sit at the bottom.              */
const LEAD_SORT_DIR = {
    date: 'asc',
    name: 'asc',
    location: 'asc',
    category: 'asc',
    priority: 'asc',
    stage: 'asc',
    value: 'desc',
    last: 'desc',
    updated: 'desc',
    nextact: 'asc',
    followup: 'asc',
    fit: 'desc'
};
const LEAD_SORT_LABEL = {
    date: 'Date (soonest)',
    nextact: 'Next action',
    followup: 'Follow-up date',
    fit: 'Fit (5 first)',
    value: 'Est. value',
    location: 'Distance from Bowen',
    name: 'Name (A–Z)',
    category: 'Category',
    stage: 'Stage',
    last: 'Last contact',
    updated: 'Recently updated'
};

/*  The value a column sorts on; '' or null = blank (always last). */
function leadSortValue(r, key) {
    switch (key) {
        case 'name':
            return r.title || r.contactName || '';
        case 'date':
            return leadSortDate(r);
        case 'location': {
            const k = leadKm(r);
            return k == null ? null : k;
        }
        case 'fit':
            return Math.round(r.rating || 0) || null;
        case 'category':
            return r.category || LEAD_TYPES[r.type] || '';
        case 'priority': {
            const p = { high: 0, medium: 1, low: 2 }[leadPriority(r)];
            const g = GROK_ORDER.indexOf(r.grokRating);
            return p * 1000 + (5 - Math.round(r.rating || 0)) * 100 + (g < 0 ? 99 : g) * 1 - (Number(r.winPct) || 0) / 1000;
        }
        case 'stage':
            return LEAD_STAGE_ORDER.indexOf(r.stage || 'new');
        case 'value': {
            const v = leadValue(r);
            return v ? v.cents : null;
        }
        case 'last':
            return r.lastContacted || '';
        case 'updated':
            return r.updatedAt || null;
        case 'nextact': {
            const a = leadNextAct(r);
            return a ? a.rank : null;
        }
        case 'followup':
            return /^\d{4}-\d{2}-\d{2}/.test(String(r.followUp || '')) ? String(r.followUp).slice(0, 10) : '';
        default:
            return '';
    }
}

function leadSorted(rows) {
    const key = LEAD_SORT_DIR[state.leadSort] ? state.leadSort : 'date';
    const dir = state.leadSortDir === 'asc' || state.leadSortDir === 'desc' ? state.leadSortDir : LEAD_SORT_DIR[key];
    const out = rows.slice();
    const byName = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { numeric: true, sensitivity: 'base' });

    //  "Date (soonest)": upcoming first, then no-date-yet, then past (most
    //  recent first) - so the top of the list is always what's next.
    if (key === 'date' && dir === 'asc') {
        const grp = (r) => {
            if (!leadMonthKey(r)) return 1;
            return leadIsPast(r) ? 2 : 0;
        };
        return out.sort((a, b) => {
            const g = grp(a) - grp(b);
            if (g) return g;
            const da = leadSortDate(a),
                db = leadSortDate(b);
            if (grp(a) === 2) return db.localeCompare(da) || byName(a, b);
            return da.localeCompare(db) || leadSortValue(a, 'priority') - leadSortValue(b, 'priority') || byName(a, b);
        });
    }

    const mul = dir === 'desc' ? -1 : 1;
    const blank = (v) => v === null || v === undefined || v === '';
    return out.sort((a, b) => {
        const va = leadSortValue(a, key),
            vb = leadSortValue(b, key);
        const ea = blank(va),
            eb = blank(vb);
        if (ea && eb) return byName(a, b);
        if (ea) return 1;
        if (eb) return -1;
        const c =
            typeof va === 'number' && typeof vb === 'number'
                ? va - vb
                : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: 'base' });
        return c * mul || byName(a, b);
    });
}

/*  A sortable header, same look as Inventory's (inv-th-sort / inv-caret). */
function leadTh(key, label, cls) {
    const on = state.leadSort === key;
    const dir = state.leadSortDir || LEAD_SORT_DIR[key];
    const glyph = on ? (dir === 'asc' ? '▲' : '▼') : '⇅';
    return `<th class="${cls ? cls + ' ' : ''}inv-th-sort${on ? ' is-sorted' : ''}" data-lead-sort="${key}"
              aria-sort="${on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}">${esc(label)}<span class="inv-caret${on ? '' : ' inv-caret-idle'}">${glyph}</span></th>`;
}

/*  Refresh the carets and the Sort menu in place after a sort change. */
function updateLeadSortHeaders() {
    const dir = state.leadSortDir || LEAD_SORT_DIR[state.leadSort] || 'asc';
    document.querySelectorAll('.lead-table thead [data-lead-sort]').forEach((th) => {
        const on = th.getAttribute('data-lead-sort') === state.leadSort;
        th.classList.toggle('is-sorted', on);
        th.setAttribute('aria-sort', on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
        const caret = th.querySelector('.inv-caret');
        if (caret) {
            caret.textContent = on ? (dir === 'asc' ? '▲' : '▼') : '⇅';
            caret.classList.toggle('inv-caret-idle', !on);
        }
    });
    const sel = document.getElementById('lead-sort');
    if (sel) sel.value = state.leadSort;
    const wrap = document.querySelector('.lead-table-wrap');
    if (wrap) wrap.scrollTop = 0;
}

/*  Counts for the KPI tiles and the quick-filter chips - always over every
    lead, so they stay steady while you filter.                           */
function leadChipCounts() {
    const rows = state.leads || [];
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const year = now.getFullYear();
    const c = {
        all: rows.length,
        targets: 0,
        flagged: 0,
        deleted: (state.archivedLeads || []).length,
        hot: 0,
        needs: 0,
        stale: 0,
        followups: 0,
        quotes: 0,
        inplay: 0,
        won: 0,
        lost: 0,
        hotNew: 0,
        needsHot: 0,
        overdue: 0,
        quotesCents: 0,
        wonYear: 0,
        wonCents: 0
    };
    rows.forEach((r) => {
        const st = r.stage || 'new';
        if (r.outreachFlag) c.flagged++;
        const hot = !!Number(r.rating) && leadPriority(r) === 'high';
        if (r.target) c.targets++;
        if (r.imageBroken) c.stale++;
        if (hot) {
            c.hot++;
            if ((r.createdAt || 0) >= monthStart) c.hotNew++;
        }
        if (leadNeedsContact(r)) {
            c.needs++;
            if (hot) c.needsHot++;
        }
        const fu = leadFollowState(r);
        if (fu) {
            c.followups++;
            if (fu === 'overdue') c.overdue++;
        }
        if (st === 'quoted') {
            c.quotes++;
            const v = leadValue(r);
            if (v) c.quotesCents += v.cents;
        }
        if (st === 'contacted' || st === 'quoted' || st === 'negotiating') c.inplay++;
        if (st === 'won') {
            c.won++;
            if (new Date(r.updatedAt || 0).getFullYear() === year) {
                c.wonYear++;
                const v = leadValue(r);
                if (v) c.wonCents += v.cents;
            }
        }
        if (st === 'lost') c.lost++;
    });
    return c;
}

/* ---- history: a timeline per lead (added, researched, stage changes,
        follow-ups, emails, quotes, files). Entries are appended, never
        edited, so it is a true record.                                ---- */
async function leadLog(id, text) {
    if (!id || id === '__new__') return;
    try {
        const e = { at: Date.now(), text: String(text).slice(0, 300) };
        const { doc, setDoc, arrayUnion } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { history: arrayUnion(e) }, { merge: true });
        const cur = (state.leads || []).find((x) => x.id === id);
        if (cur) cur.history = [...(cur.history || []), e];
    } catch (err) {
        console.error('lead log', err);
    }
}

/*  The stored log plus the moments we can read off the lead itself
    (when it was added / imported, when it was researched).             */
function leadTimeline(r) {
    const out = (Array.isArray(r.history) ? r.history : []).map((h) => ({ at: Number(h.at) || 0, text: h.text || '' }));
    if (r.createdAt) out.push({ at: r.createdAt, text: r.importBatch ? 'Imported from the Grok research list' : 'Lead added' });
    if (r.enrichedAt) {
        const chk = (LEAD_CHECK[r.contactCheck] || [])[1];
        out.push({
            at: new Date(String(r.enrichedAt).slice(0, 10) + 'T12:00:00').getTime(),
            text: 'Researched online' + (chk ? ' — ' + chk.toLowerCase() : '')
        });
    }
    return out.filter((h) => h.at).sort((a, b) => b.at - a.at);
}

/* ---- the research log written by the web research pass ---- */
const LEAD_CHECK = {
    verified: ['is-green', 'Contacts verified'],
    added: ['is-blue', 'Contacts added'],
    updated: ['is-amber', 'Contact corrected'],
    partial: ['is-amber', 'Partly verified'],
    unverified: ['is-red', 'Contacts unverified'],
    none: ['is-slate', 'No public contact'],
    skipped: ['is-slate', 'Not researched']
};
const LEAD_FIELD_LABEL = {
    dateText: 'date',
    contactName: 'contact',
    phone: 'phone',
    email: 'email',
    website: 'website',
    venue: 'venue',
    crowd: 'attendance',
    needs: 'need',
    whyFit: 'why it fits',
    ticketUrl: 'ticket link'
};
function leadResearchHtml(doc) {
    if (!doc || !doc.enrichedAt) return '';
    const [cls, label] = LEAD_CHECK[doc.contactCheck] || LEAD_CHECK.partial;
    const prev = doc.enrichPrev && typeof doc.enrichPrev === 'object' ? Object.entries(doc.enrichPrev) : [];
    const sources = (Array.isArray(doc.enrichSources) ? doc.enrichSources : []).filter((u) => /^https?:\/\//i.test(String(u)));
    const host = (u) => {
        try {
            return new URL(u).hostname.replace(/^www\./, '');
        } catch (e) {
            return u;
        }
    };
    return `
        <div class="lead-research">
          <div class="lead-research-head">
            <strong>🔎 Researched ${esc(fmtLeadDate(String(doc.enrichedAt).slice(0, 10)))}</strong>
            <span class="lead-check ${cls}">${esc(label)}</span>
          </div>
          ${doc.enrichNotes ? `<p class="lead-research-notes">${esc(doc.enrichNotes)}</p>` : ''}
          ${prev.length ? `<p class="lead-research-prev">Replaced: ${prev.map(([k, v]) => `${esc(LEAD_FIELD_LABEL[k] || k)} was “${esc(v)}”`).join(' · ')}</p>` : ''}
          ${sources.length ? `<p class="lead-research-src">Sources: ${sources.map((u) => `<a href="${attr(u)}" target="_blank" rel="noopener noreferrer">${esc(host(u))}</a>`).join(' · ')}</p>` : ''}
        </div>`;
}

/* ---- quick actions ---- */

/*  An all-day calendar entry for the event, downloaded as an .ics file. */
function leadIcsDownload(r, id) {
    if (!leadHasExactDate(r)) return;
    const day = r.eventDate.slice(0, 10);
    const start = day.replace(/-/g, '');
    const n = new Date(day + 'T00:00:00');
    n.setDate(n.getDate() + 1);
    const end = isoDay(n).replace(/-/g, '');
    const ic = (s) =>
        String(s || '')
            .replace(/\\/g, '\\\\')
            .replace(/;/g, '\\;')
            .replace(/,/g, '\\,')
            .replace(/\r?\n/g, '\\n');
    const stamp = new Date()
        .toISOString()
        .replace(/[-:]/g, '')
        .replace(/\.\d{3}/, '');
    const desc = [r.dateText, r.contactName, r.phone, r.email, r.needs ? 'Needs: ' + r.needs : ''].filter(Boolean).join('\n');
    const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//SoundzGood//Leads//EN',
        'BEGIN:VEVENT',
        'UID:lead-' + (id || day) + '@soundzgood.com.au',
        'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + start,
        'DTEND;VALUE=DATE:' + end,
        'SUMMARY:' + ic(r.title || r.eventName || 'Event'),
        'LOCATION:' + ic(r.venue || r.town),
        'DESCRIPTION:' + ic(desc),
        'END:VEVENT',
        'END:VCALENDAR'
    ].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
    a.download =
        (r.title || 'event')
            .replace(/[^\w]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) + '.ics';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        URL.revokeObjectURL(a.href);
        a.remove();
    }, 1000);
}

/*  Start a new quote already filled in from the lead. When that quote is
    first saved, saveQuoteDoc links it back here (state.quoteFromLeadId). */
function createQuoteFromLead() {
    const r = leadDraft;
    quoteDraft = blankQuote();
    quoteDraft.customer = {
        ...quoteDraft.customer,
        name: r.contactName || r.decisionMaker || '',
        email: r.email || '',
        phone: r.phone || '',
        address: r.venue || r.town || '',
        eventName: r.eventName || r.title || '',
        eventDate: leadHasExactDate(r) ? r.eventDate.slice(0, 10) : ''
    };
    if (leadHasExactDate(r)) {
        quoteDraft.hire.startDate = r.eventDate.slice(0, 10);
        quoteDraft.hire.endDate = r.eventDate.slice(0, 10);
    }
    state.quoteFromLeadId = state.openLeadId;
    quoteCustomerId = '';
    state.openLeadId = null;
    state.openQuoteId = '__new__';
    location.hash = '#/quoteDocs?q=new';
}

/*  Called once the quote made from a lead is first saved: link it, and move
    a New/Contacted lead on to Quoted.                                      */
async function linkQuoteToLead(leadId, quoteId, number) {
    try {
        const cur = (state.leads || []).find((x) => x.id === leadId);
        const early = !cur || !cur.stage || cur.stage === 'new' || cur.stage === 'researching' || cur.stage === 'contacted';
        const stage = early ? 'quoted' : cur.stage;
        const patchData = { linkedQuoteId: quoteId, linkedQuoteNumber: number || '', stage, updatedAt: Date.now() };
        const { doc, setDoc } = fb.f;
        await setDoc(doc(fb.db, 'leads', leadId), patchData, { merge: true });
        if (cur) Object.assign(cur, patchData);
        await leadLog(leadId, `Quote ${number || ''} created and linked${early ? ' — stage: Quote Sent' : ''}`);
    } catch (err) {
        console.error('link quote to lead', err);
    }
}

/*  GIG OPPORTUNITIES, SIMPLE (Max, 3 Dec 2026): the lead list comes first.
    Three views stay in sight (Follow-ups, My Targets, All Leads); the rest
    sit under "More views" and the filters under "Filters". The calendar
    stays on top, as before (Max wanted it back, 3 Dec 2026).            */
const LEAD_MAIN_CHIPS = ['all', 'flagged', 'followups', 'targets']; // All Leads first + on by default (Max, 4 Dec 2026)
const LEAD_MORE_CHIPS = [
    ['hot', 'Hot'],
    ['needs', 'Need contact'],
    ['stale', '⚠ Out of date'],
    ['quotes', 'Quotes'],
    ['inplay', 'In Play'],
    ['won', 'Won'],
    ['lost', 'Lost'],
    ['deleted', '🗑 Deleted']
];
const LEAD_CHIP_NAME = { flagged: '⚑ Flagged', followups: 'Follow-ups', targets: '☆ My Targets', all: 'All Leads' };

/*  How many of the tucked-away filters are on (shown on the Filters button). */
function leadFiltersOn() {
    return [
        (state.leadFilter || 'all') !== 'all',
        (state.leadCatFilter || 'all') !== 'all',
        (state.leadRegionFilter || 'all') !== 'all',
        (state.leadSizeFilter || 'all') !== 'all',
        (state.leadRange || 'all') !== 'all'
    ].filter(Boolean).length;
}

function leadChipBarHtml() {
    const c = leadChipCounts();
    const ch = state.leadChip || 'all';
    const chip = (k, label, note) => `
          <button type="button" class="lead-chip${ch === k ? ' is-active' : ''}" data-lead-chip="${k}">
            ${label} <span>(${c[k]})</span>${note ? `<em class="lead-chip-note">${note}</em>` : ''}
          </button>`;
    const more = LEAD_MORE_CHIPS.filter(([k]) => k !== 'stale' || c.stale);
    const moreOn = more.find(([k]) => k === ch);
    const picked =
        state.leadWeek || state.leadMonth
            ? `<button type="button" class="lead-chip is-active lead-chip-cal" data-lead-clear="1" title="Clear the calendar pick">📅 ${esc(leadCalPicked())} &times;</button>`
            : '';
    return `
          ${chip('all', 'All Leads')}${chip('flagged', '⚑ Flagged')}${chip('followups', 'Follow-ups', c.overdue ? `${c.overdue} overdue` : '')}${chip('targets', '☆ My Targets')}
          ${moreOn ? chip(moreOn[0], moreOn[1]) : ''}
          <details class="lead-moreviews">
            <summary>More views ▾</summary>
            <div class="lead-moreviews-menu" role="menu">
              ${more.map(([k, l]) => `<button type="button" role="menuitem" class="${ch === k ? 'is-active' : ''}" data-lead-chip="${k}">${l} <span>(${c[k]})</span></button>`).join('')}
            </div>
          </details>
          ${picked}`;
}

function leadMainHtml() {
    const f = state.leadFilter;
    const cf = state.leadCatFilter;
    const rf = state.leadRegionFilter || 'all';
    const sf = state.leadSizeFilter || 'all';
    const opt = (cur, v, l) => `<option value="${attr(v)}"${cur === v ? ' selected' : ''}>${esc(l)}</option>`;
    const rg = state.leadRange || 'all';
    const so = state.leadSort || 'date';
    const nf = leadFiltersOn();

    return `
      <div class="inv-main lead-page">
        <div class="lead-top">
          <div>
            <h1>Gig Opportunities</h1>
          </div>
          <div class="lead-add">
            <button type="button" class="lead-cta" id="lead-add-btn" aria-haspopup="true" aria-expanded="false">＋ Add Lead <span class="lead-cta-caret" aria-hidden="true">▾</span></button>
            <div class="lead-add-menu" id="lead-add-menu" role="menu">
              <button type="button" role="menuitem" data-lead-new="production">🎛️ Production hire</button>
              <button type="button" role="menuitem" data-lead-new="dj">🎧 DJ / performance</button>
              <button type="button" role="menuitem" data-lead-new="venue">🍻 Venue / regular</button>
            </div>
          </div>
        </div>

        <div id="lead-cal">${leadCalendarHtml()}</div>

        <div class="lead-chipbar">
          <div class="lead-chips" id="lead-chips">${leadChipBarHtml()}</div>
        </div>

        <div class="inv-toolbar lead-toolbar">
          <input type="search" id="lead-search" class="ad-search" placeholder="Search leads, events, organisers..."
                 value="${attr(state.leadSearch)}" aria-label="Search leads">
          <button type="button" class="lead-filter-btn${nf ? ' is-on' : ''}" id="lead-filter-btn" aria-expanded="${!!state.leadFiltersOpen}" aria-controls="lead-filters">
            Filters${nf ? ` <span>${nf}</span>` : ''} ▾</button>
        </div>
        <div class="lead-filters" id="lead-filters"${state.leadFiltersOpen ? '' : ' hidden'}>
          <label>Dates
            <select id="lead-range" class="ad-select" aria-label="Date range">
              ${opt(rg, 'all', 'All dates')}${opt(rg, 'next12', 'Next 12 months')}${opt(rg, 'next3', 'Next 3 months')}${opt(rg, 'month', 'This month')}${opt(rg, 'nodate', 'No date yet')}${opt(rg, 'past', 'Past')}
            </select></label>
          <label>Sort
            <select id="lead-sort" class="ad-select" aria-label="Sort leads">
              ${Object.keys(LEAD_SORT_LABEL)
                  .map((k) => opt(so, k, LEAD_SORT_LABEL[k]))
                  .join('')}
            </select></label>
          <label>Stage
            <select id="lead-f-stage" class="ad-select" aria-label="Filter by stage">
              ${opt(f, 'all', 'All stages')}${LEAD_STAGE_ORDER.map((k) => opt(f, k, LEAD_STAGES[k])).join('')}
            </select></label>
          <label>Category
            <select id="lead-f-cat" class="ad-select" aria-label="Filter by category">
              ${opt(cf, 'all', 'All categories')}${leadCategories()
                  .map((x) => opt(cf, x, x))
                  .join('')}
            </select></label>
          <label>Location
            <select id="lead-f-region" class="ad-select" aria-label="Filter by location">
              ${opt(rf, 'all', 'Any location')}${LEAD_REGIONS.map(([k, l]) => opt(rf, k, l)).join('')}${opt(rf, 'other', 'Other / unknown')}
            </select></label>
          <label>Size
            <select id="lead-f-size" class="ad-select" aria-label="Filter by size">
              ${opt(sf, 'all', 'Any size')}${LEAD_SIZES.map(([k, l]) => opt(sf, k, l)).join('')}
            </select></label>
          ${nf ? '<button type="button" class="lead-cal-link" data-lead-reset="filters">Clear filters</button>' : ''}
        </div>

        <div id="lead-pq"></div>
        <div class="lead-mcards" id="lead-mcards"></div>
        <div class="ad-table-wrap inv-table-wrap lead-table-wrap">
          <table class="ad-table lead-table lead-table-v2">
            <thead>
              <tr>
                ${leadTh('name', 'Event', 'lead-evcol')}
                ${leadTh('date', 'Date', 'lead-datecol')}
                ${leadTh('location', 'Location', 'lead-where')}
                ${leadTh('value', 'Est. Value', 'lead-num')}
                ${leadTh('nextact', 'Next Action', 'lead-nactcol')}
              </tr>
            </thead>
            <tbody id="lead-rows"></tbody>
          </table>
        </div>

        <div class="lead-foot" id="lead-foot"></div>
      </div>`;
}

/*  Page numbers: first, last and the current page's neighbours, with …

    where pages are skipped.                                             */
function leadPageList(page, pages) {
    const want = new Set([1, pages, page - 1, page, page + 1]);
    if (page <= 3) [2, 3, 4, 5].forEach((n) => want.add(n));
    if (page >= pages - 2) [pages - 4, pages - 3, pages - 2].forEach((n) => want.add(n));
    const list = [...want].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
    const out = [];
    list.forEach((n, i) => {
        if (i && n - list[i - 1] > 1) out.push('…');
        out.push(n);
    });
    return out;
}

/*  Approximate road km from Bowen for towns outside the delivery zones - only
    used to sort leads by distance and show "~km from Bowen" (not for pricing). */
const LEAD_TOWN_KM = {
    'Hamilton Island': 100,
    'Cape Gloucester': 60,
    'Hydeaway Bay': 60,
    'Dingo Beach': 70,
    Gumlu: 60,
    'Magnetic Island': 210,
    Walkerston: 200,
    Marian: 205,
    Sarina: 225,
    Eungella: 250,
    Nebo: 280,
    Carmila: 290,
    Ravenswood: 240,
    Dysart: 380,
    Middlemount: 390,
    Capella: 470,
    Blackwater: 560,
    Springsure: 560,
    Rockhampton: 520,
    Yeppoon: 560,
    'Emu Park': 565,
    Biloela: 640,
    Gladstone: 620,
    Ingham: 310,
    Cardwell: 360,
    Tully: 410,
    'Mission Beach': 430,
    Innisfail: 460,
    Cairns: 550,
    Kuranda: 575,
    'Port Douglas': 620,
    Mareeba: 600,
    Atherton: 620,
    Yungaburra: 630,
    Malanda: 640,
    'Ellis Beach': 575,
    Laura: 850,
    Cooktown: 880,
    Greenvale: 500,
    Georgetown: 850,
    Normanton: 1100,
    Karumba: 1170,
    Aramac: 850,
    Ilfracombe: 840,
    Isisford: 1000,
    Blackall: 900,
    Tambo: 1000,
    Jundah: 1120,
    Boulia: 1200,
    Bedourie: 1400,
    Birdsville: 1500,
    Charleville: 1250,
    Quilpie: 1300,
    Noccundra: 1500,
    'Cameron Corner': 1800,
    'Daydream Island': 95,
    'Long Island': 95,
    'Hayman Island': 110,
    Whitehaven: 110,
    'St Lawrence': 300,
    Clairview: 290,
    Lucinda: 340,
    'Twin Hills': 350,
    'Clarke Creek': 400,
    Prairie: 500,
    Bouldercombe: 540,
    'Mount Surprise': 750,
    Forsayth: 820,
    Bundaberg: 800,
    Camooweal: 1200,
    Weipa: 1400,
    Cunnamulla: 1500
};

/*  Road km from Bowen: Max's own figure if he set one, else the delivery-zone
    or known-town distance of a town named in the venue / town / title, else
    the km in the research's haul note. null = unknown, 0 = local.          */
function leadKm(r) {
    const own = Number(r.km);
    if (String(r.km || '').trim() !== '' && own >= 0) return Math.round(own);
    const text = [r.town, r.venue, r.title].filter(Boolean).join(' ');
    // the longest town name found in the text wins
    const named = (name) => new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(text);
    let best = null;
    DELIVERY_ZONES.forEach((z) => {
        const name = String(z.town || '')
            .replace(/\s*\(.*\)\s*/, '')
            .trim();
        if (!name || !(z.km >= 0)) return;
        if (named(name) && (!best || name.length > best.name.length)) best = { name, km: z.km };
    });
    if (best) return best.km;
    Object.entries(LEAD_TOWN_KM).forEach(([name, km]) => {
        if (named(name) && (!best || name.length > best.name.length)) best = { name, km };
    });
    if (best) return best.km;
    // the imported travel note (e.g. "~0.5 hr / 40 km") only when the town isn't known - it is often wrong
    const haul = String(r.haul || '');
    const h = haul.match(/(\d[\d,]*)\s*km/i);
    if (h) return Number(h[1].replace(/,/g, ''));
    if (/\blocal\b/i.test(haul)) return 0;
    return null;
}
function leadKmText(r) {
    const km = leadKm(r);
    if (km == null) return '';
    return km === 0 ? 'Local (Bowen)' : km.toLocaleString('en-AU') + ' km from Bowen';
}

/*  Fit, 1-5, set by Max: five bars. Click a bar to set it; click the top
    lit bar again to step down one. Saves straight away.                  */
function leadFitRater(n, editable, id) {
    const v = Math.max(0, Math.min(5, Math.round(n || 0)));
    let bars = '';
    for (let i = 1; i <= 5; i++) {
        bars += `<span class="lead-fr${i <= v ? ' on' : ''}"${editable ? ` data-fit="${i}" role="button" tabindex="0" aria-label="Fit ${i} of 5"` : ''}></span>`;
    }
    return `<span class="lead-fitr${editable ? ' is-edit' : ''}${v ? ' is-' + v : ' is-unset'}"${id ? ` data-fit-id="${attr(id)}"` : ''}
                title="${v ? 'Fit ' + v + ' / 5' : 'Fit not set'}${editable ? ' — click to set' : ''}"><span class="lead-frs">${bars}</span><em>${v ? v + '/5' : 'Set'}</em></span>`;
}

async function setLeadFit(id, n) {
    const cur = (state.leads || []).find((x) => x.id === id);
    if (!cur) return;
    const v = Math.max(0, Math.min(5, Math.round(n)));
    const next = Math.round(cur.rating || 0) === v ? v - 1 : v;
    cur.rating = next;
    if (state.openLeadId === id) leadDraft.rating = next;
    renderLeadListParts(true);
    document.querySelectorAll(`.lead-detail .lead-fitr[data-fit-id="${CSS.escape(id)}"]`).forEach((el) => {
        el.outerHTML = leadFitRater(next, true, id);
    });
    try {
        const e = { at: Date.now(), text: next ? `Fit set to ${next}/5` : 'Fit cleared' };
        const { doc, setDoc, arrayUnion } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { rating: next, updatedAt: Date.now(), history: arrayUnion(e) }, { merge: true });
        cur.history = [...(cur.history || []), e];
    } catch (err) {
        console.error('fit', err);
    }
}

/*  The organiser (club / committee / company): Max's own field if set,
    else read off the contact - "Helen Daley (Bowen Turf Club)" or
    "Andrew Watts — Longreach Jockey Club" give the organisation; a plain
    name is shown as it is.                                               */
function leadOrganiser(r) {
    const own = String(r.organiser || '').trim();
    if (own) return own;
    const c = String(r.contactName || '').trim();
    if (!c) return '';
    const paren = c.match(/\(([^()]+)\)\s*$/);
    if (paren) {
        // "(Bowen Turf Club)" is the organisation; "(functions/events)", "(Sec)"
        // or "(organiser)" is a role, so the name in front of it is used instead
        const inside = paren[1].trim();
        const role =
            /^(pres|president|sec|secretary|treasurer|chair|organi[sz]er|manager|owner|office|events?|functions?|admin|ops|contact|booking)/i;
        if (/^[A-Z]/.test(inside) && !role.test(inside)) return inside;
        return c.slice(0, paren.index).trim() || inside;
    }
    const parts = c.split(/\s[—–-]\s/);
    return parts.length > 1 ? parts[parts.length - 1].trim() : c;
}

/*  Start times: Max's own field if set, else the times written into the
    date text ("Sat 31 Oct 2026 — gates 5pm, main event 7pm" -> "gates 5pm,
    main event 7pm"; "Sat 17 Oct 2026, 12–5pm" -> "12–5pm").              */
function leadStartTime(r) {
    const own = String(r.startTime || '').trim();
    if (own) return own;
    const t = String(r.dateText || '');
    const m = t.match(/(?:\b[A-Za-z][A-Za-z-]*\s){0,3}\b\d{1,2}(?::\d{2})?\s*(?:[–-]\s*\d{1,2}(?::\d{2})?\s*)?(?:am|pm)\b/gi);
    return m ? m.map((s) => s.trim()).join(', ') : '';
}

/*  Website + social pages as small clickable icons (no phone / email). */
function leadWebIconsHtml(r) {
    const names = {
        web: 'Website',
        facebook: 'Facebook',
        instagram: 'Instagram',
        tiktok: 'TikTok',
        youtube: 'YouTube',
        spotify: 'Spotify'
    };
    const ic = leadLinks(r).map(({ kind, x }) => {
        const label = x.hostname.replace(/^www\./, '') + (x.pathname.length > 1 ? x.pathname.replace(/\/$/, '') : '');
        return `<a class="lead-ic is-${kind}" href="${attr(x.href)}" target="_blank" rel="noopener noreferrer" title="${attr(names[kind] + ': ' + label)}" aria-label="${attr(names[kind] + ': ' + label)}">${LEAD_SVG[kind]}</a>`;
    });
    return ic.length ? `<span class="lead-ev-icons">${ic.join('')}</span>` : '';
}

/* -------------------------------------------------------------------------
   Leads on a phone: one card per lead, always the same eight boxes in the
   same order, so a gap ("Not provided") is obvious. Buttons: Email, Call,
   SMS (opens the phone's Messages with an intro already written), View,
   Next (rate it in Lead Rating).
   ------------------------------------------------------------------------- */
function leadIsMobile(phone) {
    const d = String(phone || '').replace(/[^\d+]/g, '');
    return /^(\+?61|0)4\d{8}$/.test(d);
}
function leadFirstName(r) {
    const c = String(r.contactName || '')
        .split('(')[0]
        .trim();
    if (
        !c ||
        /club|council|society|committee|association|events?|team|inc|pty|ltd|festival|shire|rotary|ops|park|hotel|resort|venue|leagues|pub|bar|centre|center|stadium|racecourse|turf|functions|office|admin/i.test(
            c
        )
    )
        return '';
    return c.split(/\s+/)[0];
}
function leadEventYear(r) {
    const y = leadHasExactDate(r) ? Number(r.eventDate.slice(0, 4)) : new Date().getFullYear();
    return leadIsPast(r) ? y + 1 : y;
}
/*  Intro SMS rules:
    1. ONE simple question. No either/or, no package upsell, no extra pitch.
    2. Default: "Do you have your entertainment booked for this event?"
       (outdoor community events: "stage, sound and entertainment").
    3. A similar job we've done goes in as proof - two points max + a link
       (fishing comps: the Stonka Fishing Challenge).
    4. Council / civic events never get an SMS - email, listing what we do.
    5. No named contact: ask who the right person is.
    6. Target '27 leads: contact them after this year's event.            */
const LEAD_PROOF_LINK = 'www.soundzgood.com.au/services.html#sgs-annual-h';
const LEAD_SAMPLE_JOBS = [
    {
        match: /fish|barra|angl/i,
        line: 'We recently did the production for the Stonka Fishing Challenge, including our live online scoreboard on a large LED screen for the leaderboard',
        ask: 'Would something like that suit your comp and presentation night?'
    },
    {
        match: /\bshow\b|agricultural|pastoral/i,
        line: 'We recently provided the audio and event production for the Don River Dash in Bowen'
    },
    { match: /festival|music|concert|country|folk|rodeo/i, line: 'We recently worked on Paradise Country at Cape Gloucester' }
];
function leadIsCouncil(r) {
    return /council|civic/i.test(String(r.category || '')) || /\bcouncil\b|\bshire\b|\bMECC\b/i.test(String(r.organiser || ''));
}
function leadSampleJob(r) {
    const text = [r.title, r.eventName, r.category, r.summary].join(' ');
    return LEAD_SAMPLE_JOBS.find((j) => j.match.test(text)) || null;
}
/*  The intro SMS: Scout's draft if Max asked for one, otherwise written
    from what the lead holds - the event, the year, what they need.       */
function leadSmsBody(r) {
    if (r.smsDraft && String(r.smsDraft).trim()) return String(r.smsDraft).trim();
    const who = leadFirstName(r);
    const ev = String(r.eventName || r.title || 'your event')
        .replace(/\s+\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b.*$/i, '')
        .replace(/\s+20\d\d\b.*$/, '')
        .replace(/\s*[—–-]\s*$/, '')
        .trim();
    const nextYear = leadIsPast(r) || r.verdict === 'nextyear';
    let when = '';
    if (!nextYear && leadHasExactDate(r)) {
        const d = new Date(r.eventDate.slice(0, 10) + 'T00:00:00');
        when =
            ' on ' +
            d.toLocaleDateString('en-AU', { weekday: 'short' }) +
            ' ' +
            d.getDate() +
            ' ' +
            d.toLocaleDateString('en-AU', { month: 'short' });
    }
    const where =
        r.town || r.venue
            ? ' in ' +
              String(r.town || r.venue)
                  .split(',')[0]
                  .replace(/\s+(QLD|Queensland)$/i, '')
                  .trim()
            : '';
    const evFull = nextYear ? `${ev} ${leadEventYear(r)}` : ev;
    const job = leadSampleJob(r);
    // street parties, parks, foreshores - community events that need a stage (race days / venues don't)
    const outdoor =
        /street|park\b|foreshore/i.test(String(r.venueSetup || '') + ' ' + String(r.venue || '')) &&
        !/racecourse|race ?day|turf/i.test(String(r.venueSetup || '') + ' ' + String(r.venue || '') + ' ' + String(r.title || ''));
    let middle;
    const recent = leadHasExactDate(r) && leadIsPast(r) && Date.now() - new Date(r.eventDate.slice(0, 10) + 'T00:00:00') < 95 * 864e5;
    // regular live-music venue (pub / club): ask about production for their bands
    if (r.type === 'venue' || /pubs\/live music/i.test(String(r.category || ''))) {
        const venue = String(r.title || r.venue || 'your venue')
            .split(/\s+[—–-]\s+/)[0]
            .split(',')[0]
            .trim();
        return [
            `Hi ${who || 'there'},`,
            '',
            'My name is Max from SoundzGood in North Queensland. We provide production services for events: www.soundzgood.com.au/services.html',
            '',
            `I'm just reaching out regarding the live music at ${venue}. Do you have someone looking after sound and production for your bands?`,
            '',
            'When you have some time, would love to discuss this further.',
            '',
            'Cheers,',
            'Max'
        ].join('\n');
    }
    let evWord = 'event';
    if (/cup/i.test(ev)) evWord = 'Cup';
    else if (/rodeo/i.test(ev)) evWord = 'Rodeo Weekend';
    else if (/\bshow\b/i.test(ev)) evWord = 'Show';
    const opener = nextYear && (recent || !leadIsPast(r)) ? `Hope this year's ${evWord} went well. ` : '';
    if (!who) {
        middle = `${opener}I'm just reaching out regarding ${evFull}${where}${when}. Who would be the best person to speak with about the event production and entertainment for it?`;
    } else if (job) {
        const show = /\bshow\b|agricultural|pastoral/i.test([r.title, r.eventName, r.category].join(' '));
        const ask =
            job.ask ||
            (show
                ? `Do you have your audio and AV sorted for ${nextYear ? "next year's Show" : 'the Show'}?`
                : `Do you have your event production sorted for ${nextYear ? 'next year' : 'this event'}?`);
        const lead = nextYear
            ? `${opener}I'm just reaching out ${opener ? 'regarding' : 'ahead of'} ${evFull}${where}.`
            : `I'm just reaching out regarding ${evFull}${where}${when}.`;
        middle = `${lead} ${job.line}, which you can see here: ${LEAD_PROOF_LINK}\n\n${ask}`;
    } else if (nextYear) {
        middle = `${opener}I'm just reaching out ${opener ? 'regarding' : 'ahead of'} ${evFull}${where}. Do you have your event production and entertainment sorted for next year?`;
    } else if (outdoor) {
        middle = `I'm just reaching out regarding ${evFull}${where}${when}. Do you have your stage, sound and entertainment sorted for this year?`;
    } else {
        middle = `I'm just reaching out regarding ${evFull}${where}${when}. Do you have your event production and entertainment sorted for this event?`;
    }
    return [
        `Hi ${who || 'there'},`,
        '',
        job
            ? 'My name is Max from SoundzGood in North Queensland. We provide production services for events.'
            : 'My name is Max from SoundzGood in North Queensland. We provide production services for events: www.soundzgood.com.au/services.html',
        '',
        middle,
        '',
        'When you have some time, would love to discuss this further.',
        '',
        'Cheers,',
        'Max'
    ].join('\n');
}

function leadSmsHref(r) {
    const num = String(r.phone || '').replace(/[^\d+]/g, '');
    // iPhone reads "&body=", Android "?body="
    const sep = /iPad|iPhone|iPod/.test(navigator.userAgent) ? '&' : '?';
    return `sms:${num}${sep}body=${encodeURIComponent(leadSmsBody(r))}`;
}
/*  The card's SMS button: off for council events and non-mobiles; a
    next-year target says when to send it.                               */
function leadSmsButtonHtml(r, phone, mobile) {
    if (leadIsCouncil(r)) return '<span class="lead-mc-btn is-sms is-off" title="Council event - email, not SMS">💬 SMS</span>';
    if (!mobile)
        return `<span class="lead-mc-btn is-sms is-off" title="${phone ? 'Not a mobile number' : 'No phone number'}">💬 SMS</span>`;
    const later = r.verdict === 'nextyear' && !leadIsPast(r) && leadHasExactDate(r);
    let label = r.smsDraft ? 'SMS ✓' : 'SMS';
    let title = '';
    if (later) {
        const when = fmtLeadDate(r.eventDate.slice(0, 10));
        label = 'After ' + esc(when.replace(/\s+20\d\d$/, ''));
        title = ` title="Target next year - best sent after ${attr(when)}"`;
    }
    return `<a class="lead-mc-btn is-sms${r.smsDraft ? ' is-checked' : ''}" href="${attr(leadSmsHref(r))}"${title}>💬 ${label}</a>`;
}

function leadMobileCardHtml(r) {
    const verified = ['verified', 'added', 'updated'].includes(r.contactCheck);
    const tick = verified ? '<i class="lead-mc-ok" title="Checked on an official page">✓</i>' : '';
    const none = '<span class="lead-mc-none">Not provided</span>';
    const box = (ico, label, val, extra = '') =>
        `<div class="lead-mc-box"><span class="lead-mc-ico" aria-hidden="true">${ico}</span><div><span class="lead-mc-lbl">${label}</span>${val || none}${extra}</div></div>`;
    const name = r.title || r.eventName || 'Untitled lead';
    const org = leadOrganiser(r);
    const img = r.imageBroken ? '' : leadImageUrl(r);
    const [icon, cls] = leadCatStyle(r);
    let date = '';
    if (leadHasExactDate(r)) {
        const d = new Date(r.eventDate.slice(0, 10) + 'T00:00:00');
        date = `<b>${esc(fmtLeadDate(r.eventDate.slice(0, 10)))}</b><em>(${d.toLocaleDateString('en-AU', { weekday: 'short' })})</em>`;
    } else if (leadWhen(r)) date = `<b>${esc(leadWhen(r))}</b>`;
    const where = r.venue || r.town || '';
    const km = leadKmText(r);
    const type =
        `<span class="ad-pill lead-cat">${esc(r.category || LEAD_TYPES[r.type] || 'Lead')}</span>` +
        (r.verdict ? `<span class="lead-verdict is-${attr(r.verdict)}">${esc(LEAD_VERDICT[r.verdict] || r.verdict)}</span>` : '') +
        (r.stage === 'won' ? '<span class="lead-verdict is-won">🏆 Won</span>' : '');
    const contact = String(r.contactName || '').trim();
    const phone = String(r.phone || '').trim();
    const email = String(r.email || '').trim();
    const okEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    const web = leadSafeUrl(r.website);
    const notes = String(r.summary || r.needs || '').trim();
    const mobile = leadIsMobile(phone);
    return `
  <article class="lead-mc${state.openLeadId === r.id ? ' is-open' : ''}">
    <header class="lead-mc-head">
      <span class="lead-mc-img ${cls}">${img ? `<img src="${attr(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-lead-img="${attr(r.id)}">` : `<i aria-hidden="true">${icon}</i>`}</span>
      <div class="lead-mc-title">
        <h3>${esc(name)}${r.target ? ' <span class="lead-ev-star">★</span>' : ''}</h3>
        ${org ? `<p>${esc(org)}</p>` : ''}
      </div>
      <span class="lead-mc-stage">${esc(LEAD_STAGES[r.stage || 'new'] || 'New')}</span>
    </header>
    <div class="lead-mc-grid">
      ${box('📅', 'Date', date)}
      ${box('📍', 'Location', where ? `<b>${esc(where)}</b>` : '', km ? `<em>${esc(km)}</em>` : '')}
      ${box('🏷️', 'Event type', type)}
      ${box('👥', 'Est. attendance', r.crowd ? `<b>${esc(r.crowd)}</b>` : '')}
    </div>
    <div class="lead-mc-grid">
      ${box('👤', 'Contact name', contact ? `<b>${esc(contact.split(' — ')[0].split('(')[0].trim() || contact)}</b>` : '')}
      ${box('📞', 'Phone', phone ? `<a href="tel:${attr(phone.replace(/[^\d+]/g, ''))}">${esc(phone)}</a>${tick}` : '')}
      ${box('✉️', 'Email', okEmail ? `<a href="mailto:${attr(email)}">${esc(email)}</a>${tick}` : '')}
      ${box('🌐', 'Website', web ? `<a href="${attr(web.href)}" target="_blank" rel="noopener noreferrer">${esc(web.hostname.replace(/^www\./, ''))}</a>${tick}` : '')}
    </div>
    <p class="lead-mc-notes"><span>Event notes</span>${notes ? esc(notes.length > 180 ? notes.slice(0, 177) + '…' : notes) : '<span class="lead-mc-none">Not provided</span>'}</p>
    <div class="lead-mc-acts">
      <button type="button" class="lead-mc-btn is-email" data-mc-email="${attr(r.id)}"${okEmail ? '' : ' disabled'}>✉️ Email</button>
      ${phone ? `<a class="lead-mc-btn is-call" href="tel:${attr(phone.replace(/[^\d+]/g, ''))}">📞 Call</a>` : '<span class="lead-mc-btn is-call is-off">📞 Call</span>'}
      ${leadSmsButtonHtml(r, phone, mobile)}
      <button type="button" class="lead-mc-btn is-view" data-mc-view="${attr(r.id)}">View</button>
    </div>
  </article>`;
}

function renderLeadRows() {
    const host = document.getElementById('lead-rows');
    const foot = document.getElementById('lead-foot');
    if (!host) return;
    const all = leadSorted(leadFiltered());
    const pq = document.getElementById('lead-pq');
    if (pq) pq.innerHTML = leadPickedQuotesHtml();
    const per = state.leadPerPage || 10;
    const pages = Math.max(1, Math.ceil(all.length / per));
    if (state.leadPage > pages) state.leadPage = pages;
    if (!state.leadPage || state.leadPage < 1) state.leadPage = 1;
    const start = (state.leadPage - 1) * per;
    const rows = all.slice(start, start + per);
    // Est. Value only when a lead in this list has one (a quote or Max's estimate)
    const showVal = all.some((r) => leadValue(r));
    const table = host.closest('table');
    if (table) {
        table.classList.toggle('no-val', !showVal);
        table.classList.toggle('is-slim', !!state.openLeadId);
    }

    host.innerHTML = rows.length
        ? rows
              .map((r) => {
                  const when = leadShortWhen(r);
                  const where = leadShortWhere(r);
                  const fu = leadFollowState(r);
                  const name = r.title || r.eventName || r.contactName || 'Untitled lead';
                  const org = leadOrganiser(r);
                  return `
    <tr class="lead-row${state.openLeadId === r.id ? ' is-open' : ''}" data-open-lead="${attr(r.id)}">
      <td class="lead-evcol">
        <div class="lead-ev">
          ${leadCatTile(r)}
          <span class="lead-ev-text">
            <span class="lead-ev-name" title="${attr(name)}">${esc(name)}${r.target ? ' <span class="lead-ev-star" title="My target">★</span>' : ''}</span>
            ${org ? `<span class="lead-ev-org" title="${attr(org)}">${esc(org)}</span>` : ''}
          </span>
        </div>
      </td>
      <td class="lead-when" title="${attr(leadWhen(r))}">${when ? esc(when) : '<span class="ad-cell-muted">—</span>'}</td>
      <td class="lead-where" title="${attr(r.venue || r.town || '')}">${where ? esc(where) : '<span class="ad-cell-muted">—</span>'}</td>
      <td class="lead-num">${leadValueHtml(r)}</td>
      <td class="lead-nactcol">${r.archived ? `<button type="button" class="lead-nact" data-lead-restore="${attr(r.id)}">↩ Restore</button>` : r.outreachFlag ? `<button type="button" class="lead-flag-tag" data-lead-nact="email" data-id="${attr(r.id)}" title="Open the draft - edit and send">⚑ Check draft</button>` : leadNextActHtml(r)}${fu ? `<span class="lead-fu is-${fu}">${fu === 'overdue' ? 'Overdue ' : 'Due '}${esc(fmtLeadDate(String(r.followUp).slice(0, 10)))}</span>` : ''}${(() => {
          const e = leadEoi(r);
          return e && e.state !== 'closed'
              ? `<span class="lead-eoi is-${e.state}" title="${attr(e.note || 'Supplier deadline')}">EOI closes ${esc(fmtLeadDate(e.date))}</span>`
              : '';
      })()}</td>
    </tr>`;
              })
              .join('')
        : `<tr class="lead-empty-row"><td colspan="5">${leadEmptyHtml()}</td></tr>`;
    const mc = document.getElementById('lead-mcards');
    if (mc) mc.innerHTML = rows.length ? rows.map(leadMobileCardHtml).join('') : leadEmptyHtml();

    if (foot) {
        if (!all.length) {
            foot.innerHTML = ''; // the empty message says it all - no "Showing 0–0 of 0"
            return;
        }
        const from = start + 1;
        const to = Math.min(start + per, all.length);
        const pager = leadPageList(state.leadPage, pages)
            .map((n) =>
                n === '…'
                    ? '<span class="ad-pg-gap">…</span>'
                    : `<button type="button" class="ad-pg${n === state.leadPage ? ' is-on' : ''}" data-lead-page="${n}"${n === state.leadPage ? ' aria-current="page"' : ''}>${n}</button>`
            )
            .join('');
        const perOpt = (n) => `<option value="${n}"${per === n ? ' selected' : ''}>${n} per page</option>`;
        foot.innerHTML = `
      <div class="lead-foot-count"><strong>${all.length} lead${all.length === 1 ? '' : 's'}</strong>
        ${pages > 1 ? `<span>Showing ${from}–${to}</span>` : ''}</div>
      ${
          pages > 1
              ? `<div class="ad-pages">
        <button type="button" class="ad-pg" data-lead-page="${state.leadPage - 1}"${state.leadPage <= 1 ? ' disabled' : ''} aria-label="Previous page">&#8249;</button>
        ${pager}
        <button type="button" class="ad-pg" data-lead-page="${state.leadPage + 1}"${state.leadPage >= pages ? ' disabled' : ''} aria-label="Next page">&#8250;</button>
      </div>`
              : ''
      }
      <select class="lead-mini-select lead-per" id="lead-per" aria-label="Leads per page">${[10, 25, 50, 100].map(perOpt).join('')}</select>`;
    }
}

/*  Nothing to show: say why in plain words and offer the way out. */
function leadEmptyHtml() {
    if (state.leads == null) return '<div class="lead-empty"><p class="lead-empty-tip">Loading leads…</p></div>'; // not "No leads yet" while they load
    const search = (state.leadSearch || '').trim();
    const chip = state.leadChip || 'all';
    const picked = state.leadWeek || state.leadMonth ? leadCalPicked() : '';
    const nf = leadFiltersOn();
    const why = [];
    if (search) why.push(`matching “${esc(search)}”`);
    if (chip !== 'all' && !picked)
        why.push(`in ${esc(LEAD_CHIP_NAME[chip] || (LEAD_MORE_CHIPS.find(([k]) => k === chip) || ['', chip])[1])}`);
    if (picked) why.push(`in ${esc(picked)}`);
    if (nf) why.push(`with ${nf} filter${nf === 1 ? '' : 's'} on`);
    const btn = (k, l) => `<button type="button" class="lead-cta lead-empty-btn" data-lead-reset="${k}">${l}</button>`;
    const title =
        chip === 'followups' && !search && !picked && !nf
            ? 'No follow-ups due 🎉'
            : (state.leads || []).length
              ? 'No leads ' + (why.join(', ') || 'here')
              : 'No leads yet';
    const tip =
        chip === 'followups' && !search && !picked && !nf
            ? 'Nothing is overdue or due in the next 7 days. Set a follow-up date on a lead and it shows here.'
            : why.length
              ? 'Try a wider search, or show every lead.'
              : 'Add one with ＋ Add Lead.';
    return `<div class="lead-empty">
      <p class="lead-empty-title">${title}</p>
      <p class="lead-empty-tip">${tip}</p>
      <div class="lead-empty-acts">${search ? btn('search', 'Clear search') : ''}${nf ? btn('filters', 'Clear filters') : ''}${picked ? btn('cal', 'Clear ' + esc(picked)) : ''}${why.length ? btn('all', 'Show all leads') : ''}</div>
    </div>`;
}

/*  "December 2026" or "Week 24 · 7–13 Dec 2026" - the calendar pick. */
function leadCalPicked() {
    if (state.leadWeek) {
        const [wy, wn] = state.leadWeek.split('-W').map(Number);
        const w1 = isoWeekInfo(new Date(wy, 0, 4)).monday;
        const monday = new Date(w1.getFullYear(), w1.getMonth(), w1.getDate() + (wn - 1) * 7);
        return `Week ${leadFyWeek(monday).week} · ${weekRangeLabel(monday)}`;
    }
    if (state.leadMonth) {
        const [y, m] = state.leadMonth.split('-').map(Number);
        return new Date(y, m - 1, 1).toLocaleDateString('en-AU', { month: 'long', year: 'numeric' });
    }
    return '';
}

let leadAddMenuWired = false;

/*  Open a lead in the side panel (on a given tab). */
function openLead(id, tab) {
    const doc = (state.leads || []).find((x) => x.id === id);
    if (!doc) return false;
    leadDraft = leadFromDoc(doc);
    state.openLeadId = id;
    state.leadTab = tab || 'overview';
    state.leadOvRow = ''; // the Overview line being edited
    state.leadOvAll = false; // show the empty Overview lines too
    state.leadArtistOpen = -1; // the artist card that's open
    return true;
}

/*  Up / Down arrow keys step through the leads on screen, opening each
    in the side panel (ignored while typing in a field). */
let leadKeysWired = false;
function wireLeadKeys() {
    if (leadKeysWired) return;
    leadKeysWired = true;
    document.addEventListener('keydown', (e) => {
        if (state.view !== 'leads' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
        if (e.altKey || e.ctrlKey || e.metaKey || e.target.closest('input, select, textarea, [contenteditable]')) return;
        const ids = [...document.querySelectorAll('.lead-table tr.lead-row[data-open-lead]')].map((tr) =>
            tr.getAttribute('data-open-lead')
        );
        if (!ids.length) return;
        e.preventDefault();
        const at = ids.indexOf(state.openLeadId);
        const next = at < 0 ? ids[0] : ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
        if (next === state.openLeadId) return;
        if (!openLead(next, state.leadTab || 'overview')) return;
        render();
        const row = document.querySelector('.lead-table tr.lead-row.is-open');
        if (row) row.scrollIntoView({ block: 'nearest' });
    });
}

function wireLeadList() {
    wireLeadKeys();
    renderLeadRows();
    wireLeadCalendar();

    // ＋ Add Lead ▾ - pick the kind of lead
    const addBtn = document.getElementById('lead-add-btn');
    const addMenu = document.getElementById('lead-add-menu');
    if (addBtn && addMenu) {
        addBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = !addMenu.classList.contains('is-open');
            addMenu.classList.toggle('is-open', open);
            addBtn.setAttribute('aria-expanded', String(open));
        });
        if (!leadAddMenuWired) {
            // one page-wide listener: a click anywhere outside closes the menu
            leadAddMenuWired = true;
            document.addEventListener('click', (e) => {
                if (e.target.closest('.lead-add')) return;
                const m = document.getElementById('lead-add-menu');
                const b = document.getElementById('lead-add-btn');
                if (m) m.classList.remove('is-open');
                if (b) b.setAttribute('aria-expanded', 'false');
            });
        }
    }
    document.querySelectorAll('[data-lead-new]').forEach((b) =>
        b.addEventListener('click', () => {
            leadDraft = blankLead(b.getAttribute('data-lead-new'));
            state.openLeadId = '__new__';
            state.leadTab = 'details';
            render();
        })
    );

    const onSel = (id, key) => {
        const el = document.getElementById(id);
        if (el)
            el.addEventListener('change', () => {
                state[key] = el.value;
                render(); // redraws the Filters count + Clear filters (the panel stays open)
            });
    };
    onSel('lead-f-stage', 'leadFilter');
    onSel('lead-f-cat', 'leadCatFilter');
    onSel('lead-f-region', 'leadRegionFilter');
    onSel('lead-f-size', 'leadSizeFilter');
    onSel('lead-range', 'leadRange');
    const sortSel = document.getElementById('lead-sort');
    if (sortSel)
        sortSel.addEventListener('change', () => {
            state.leadSort = sortSel.value;
            state.leadSortDir = '';
            state.leadPage = 1;
            updateLeadSortHeaders();
            renderLeadRows();
        });
    const search = document.getElementById('lead-search');
    if (search)
        search.addEventListener('input', () => {
            state.leadSearch = search.value;
            renderLeadListParts();
        });

    const thead = document.querySelector('.lead-table thead');
    if (thead)
        thead.addEventListener('click', (e) => {
            const th = e.target.closest('[data-lead-sort]');
            if (!th) return;
            const k = th.getAttribute('data-lead-sort');
            if (state.leadSort === k) {
                const cur = state.leadSortDir || LEAD_SORT_DIR[k];
                state.leadSortDir = cur === 'asc' ? 'desc' : 'asc';
            } else {
                state.leadSort = k;
                state.leadSortDir = '';
            }
            state.leadPage = 1;
            updateLeadSortHeaders();
            renderLeadRows();
        });

    // chips and KPI tiles share the same quick filters
    const page = document.querySelector('.lead-page');
    if (page)
        page.addEventListener('click', (e) => {
            // Filters ▾ - open / close the tucked-away filters
            if (e.target.closest('#lead-filter-btn')) {
                state.leadFiltersOpen = !state.leadFiltersOpen;
                const box = document.getElementById('lead-filters');
                if (box) box.hidden = !state.leadFiltersOpen;
                document.getElementById('lead-filter-btn').setAttribute('aria-expanded', String(!!state.leadFiltersOpen));
                return;
            }
            // the calendar pick pill (outside the calendar)
            if (e.target.closest('#lead-chips [data-lead-clear]')) {
                state.leadMonth = '';
                state.leadWeek = '';
                renderLeadListParts();
                return;
            }
            // empty list: Clear search / filters / the month, or Show all leads
            const rs = e.target.closest('[data-lead-reset]');
            if (rs) {
                const k = rs.getAttribute('data-lead-reset');
                if (k === 'search' || k === 'all') state.leadSearch = '';
                if (k === 'filters' || k === 'all') {
                    state.leadFilter = 'all';
                    state.leadCatFilter = 'all';
                    state.leadRegionFilter = 'all';
                    state.leadSizeFilter = 'all';
                    state.leadRange = 'all';
                }
                if (k === 'cal' || k === 'all') {
                    state.leadMonth = '';
                    state.leadWeek = '';
                }
                if (k === 'all') state.leadChip = 'all';
                state.leadPage = 1;
                render();
                return;
            }
            const b = e.target.closest('[data-lead-chip]');
            if (!b) return;
            const k = b.getAttribute('data-lead-chip');
            state.leadChip = state.leadChip === k && k !== 'all' ? 'all' : k;
            renderLeadListParts();
        });

    const foot = document.getElementById('lead-foot');
    if (foot) {
        foot.addEventListener('click', (e) => {
            const b = e.target.closest('[data-lead-page]');
            if (!b || b.disabled) return;
            state.leadPage = Number(b.getAttribute('data-lead-page')) || 1;
            renderLeadRows();
            const wrap = document.querySelector('.lead-table-wrap');
            if (wrap) {
                wrap.scrollTop = 0;
                // on a phone the page scrolls, not the list, so bring the list into view
                if (!window.matchMedia('(min-width: 900px)').matches) wrap.scrollIntoView({ block: 'nearest' });
            }
        });
        foot.addEventListener('change', (e) => {
            if (e.target.id !== 'lead-per') return;
            state.leadPerPage = Number(e.target.value) || 10;
            state.leadPage = 1;
            renderLeadRows();
        });
    }

    const mcHost = document.getElementById('lead-mcards');
    if (mcHost)
        mcHost.addEventListener('click', (e) => {
            const b = e.target.closest('[data-mc-view], [data-mc-email]');
            if (!b) return;
            if (b.hasAttribute('data-mc-view')) {
                if (openLead(b.getAttribute('data-mc-view'), 'overview')) {
                    render();
                    window.scrollTo(0, 0);
                }
                return;
            }
            if (b.hasAttribute('data-mc-email')) {
                if (openLead(b.getAttribute('data-mc-email'), 'overview')) {
                    render();
                    openLeadCompose();
                }
            }
        });
    const host = document.getElementById('lead-rows');
    if (!host) return;
    host.addEventListener('keydown', (e) => {
        const el = e.target.closest('.lead-fitr.is-edit [data-fit]');
        if (el && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            el.click();
        }
    });
    host.addEventListener('click', (e) => {
        if (e.target.closest('a')) return; // contact icons / search links open themselves
        const fitBar = e.target.closest('.lead-fitr.is-edit [data-fit]');
        if (fitBar) {
            const id = fitBar.closest('[data-fit-id]').getAttribute('data-fit-id');
            setLeadFit(id, Number(fitBar.getAttribute('data-fit')));
            return;
        }
        const back = e.target.closest('[data-lead-restore]');
        if (back) {
            // RESTORE a deleted lead: back on the list (the snapshot moves it)
            const { doc, setDoc } = fb.f;
            back.disabled = true;
            setDoc(
                doc(fb.db, 'leads', back.getAttribute('data-lead-restore')),
                { archived: false, updatedAt: Date.now() },
                { merge: true }
            ).catch((err) => {
                back.disabled = false;
                console.error('restore', err);
            });
            return;
        }
        const act = e.target.closest('[data-lead-nact]');
        if (act) {
            // the Next Action button: open the lead and do the thing
            if (!openLead(act.getAttribute('data-id'), 'overview')) return;
            const k = act.getAttribute('data-lead-nact');
            if (k === 'email') {
                openLeadCompose();
                return;
            }
            if (k === 'quote') {
                if (leadDraft.linkedQuoteId) {
                    state.openLeadId = null;
                    location.hash = '#/quoteDocs?q=' + leadDraft.linkedQuoteId;
                } else {
                    createQuoteFromLead();
                }
                return;
            }
            render();
            return;
        }
        const r = e.target.closest('[data-open-lead]');
        if (!r) return;
        // the row's More button reads Less while its lead is open, and closes the side panel
        if (r.classList.contains('lead-more') && r.getAttribute('data-open-lead') === state.openLeadId) {
            state.openLeadId = null;
            render();
            return;
        }
        if (openLead(r.getAttribute('data-open-lead'), 'overview')) render();
    });
}

function leadFromDoc(doc) {
    const b = blankLead(doc.type);
    Object.keys(b).forEach((k) => {
        if (doc[k] != null) b[k] = doc[k];
    });
    b.rating = Math.max(0, Math.min(5, Math.round(doc.rating || 0)));
    b.artists = (Array.isArray(doc.artists) ? doc.artists : []).map((a) => ({ ...a })); // a copy, so Cancel drops edits
    b.stage = LEAD_STAGES[doc.stage] ? doc.stage : 'new';
    b.source = LEAD_SOURCES[doc.source] ? doc.source : 'manual';
    b.estValueCents = Math.max(0, Math.round(doc.estValueCents || 0));
    b.target = !!doc.target;
    // copies, so editing the draft never touches the live list until saved
    b.contacts = (Array.isArray(doc.contacts) ? doc.contacts : []).map((c) => ({
        name: c.name || '',
        role: c.role || '',
        phone: c.phone || '',
        email: c.email || ''
    }));
    b.files = Array.isArray(doc.files) ? doc.files.slice() : [];
    b.history = Array.isArray(doc.history) ? doc.history.slice() : [];
    return b;
}

/* ---- the side panel: compact header + tabs, laid out like the mockup ---- */
const LEAD_OV_SVG = {
    users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14a6.5 6.5 0 0 1 3 6"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/></svg>',
    money: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v20M17 6.5c-1-1.3-2.8-2-5-2-2.8 0-4.5 1.4-4.5 3.3 0 4.5 10 2.3 10 7 0 2-1.8 3.4-5 3.4-2.4 0-4.3-.8-5.3-2.2"/></svg>',
    road: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    org: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 10h4a1 1 0 0 1 1 1v10M8 8h3M8 12h3M8 16h3M3 21h18"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.7 2.7L16.5 9.5"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/></svg>'
};

function leadNeedItems(needs) {
    return String(needs || '')
        .split(/\s*(?:\/|,|\+|&|;|\||\band\b)\s*/i)
        .map((s) => s.trim())
        .filter((s) => s.length > 1)
        .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
        .slice(0, 8);
}

function leadOvItem(icon, value, label) {
    return `<div class="lead-ov-item"><span class="lead-ov-ico" aria-hidden="true">${icon}</span>
    <span class="lead-ov-txt"><strong>${value}</strong><em>${esc(label)}</em></span></div>`;
}

/*  "About the event": the opening of the research notes (they lead with
    what the event is), else the why-it-fits line.                        */
function leadAbout(r, doc) {
    // the research's plain-English 'what is this event' wins when there is one
    const sum = String(r.summary || (doc && doc.summary) || '').trim();
    if (sum) return sum;
    const notes = String((doc && doc.enrichNotes) || '').trim();
    if (notes) {
        const parts = notes.match(/[^.!?]+[.!?]+/g) || [notes];
        let out = '';
        for (const p of parts) {
            if ((out + p).length > 230) break;
            out += p;
        }
        return (out || notes.slice(0, 230)).trim();
    }
    return '';
}

/*  EVENT OVERVIEW (Max, 3 Dec 2026): one tidy block that answers "is it
    worth chasing, and what would we supply?" in this order - what it is,
    when, where, how big, what they'd need, who does it now, money, last
    year, why it fits. A line only shows when we know it. The contact, km,
    next step and actions sit above it (leadSurfaceHtml).
    TAP A LINE TO EDIT IT (Max, 4 Dec 2026): just that line turns into its
    box(es), with Save / Cancel under it. "+ Add missing details" shows the
    empty lines so they can be filled in too.                             */
const LEAD_OV_ROWS = [
    ['about', 'What it is', [['summary', '', 'area', 'One or two plain sentences']]],
    [
        'when',
        'When',
        [
            ['eventDate', 'Exact date', 'date'],
            ['dateText', 'Date as listed', '', 'e.g. TBC Mar 2027'],
            ['startTime', 'Start time', '', 'e.g. Gates 5pm']
        ]
    ],
    ['runs', 'Runs', [['recurrence', '', '', 'e.g. Mid-March, every year']]],
    [
        'where',
        'Where',
        [
            ['venue', 'Venue'],
            ['town', 'Town'],
            ['venueSetup', 'Setup', '', 'e.g. outdoor showground'],
            ['power', 'Power', 'power']
        ]
    ],
    ['big', 'How big', [['crowd', '', '', 'e.g. ~3,000']]],
    ['need', "They'd need", [['needs', '', '', 'e.g. PA / stage / lighting / MC']]],
    ['who', 'Who does it now', [['incumbent', '', '', 'Current supplier']]],
    [
        'money',
        'Money',
        [
            ['estValue', 'Estimated value $', 'money'],
            ['budget', 'Budget signals']
        ]
    ],
    ['last', 'Last year', [['lastEdition', '', '', 'e.g. Sat 11 Oct 2025 · ~2,800 people']]],
    ['acts', 'Past acts', [['liveMusic', '', '', 'Bands / DJs who played before']]],
    ['why', 'Why it fits', [['whyFit', '', '', 'Why it suits us']]]
];

/*  One line's box(es). Save / Cancel sit in the panel's sticky bottom bar. */
function leadOvFieldsHtml(r, doc, fields) {
    const box = ([k, label, kind, ph]) => {
        let el;
        if (kind === 'area')
            el = `<textarea class="ad-input" data-lf="${k}" rows="3" placeholder="${attr(ph || '')}">${esc(r[k] || leadAbout(r, doc) || '')}</textarea>`;
        else if (kind === 'date')
            el = `<input class="ad-input" type="date" data-lf="${k}" value="${attr(String(r[k] || '').slice(0, 10))}">`;
        else if (kind === 'money')
            el = `<input class="ad-input" type="number" min="0" step="100" data-lf="${k}" value="${attr(r.estValueCents ? r.estValueCents / 100 : '')}" placeholder="e.g. 5000">`;
        else if (kind === 'power')
            el = `<select class="ad-select" data-lf="${k}">${[['', '—'], ...Object.entries(LEAD_POWER)]
                .map(([v, l]) => `<option value="${v}"${(r[k] || '') === v ? ' selected' : ''}>${esc(l)}</option>`)
                .join('')}</select>`;
        else el = `<input class="ad-input" data-lf="${k}" value="${attr(r[k] || '')}" placeholder="${attr(ph || '')}">`;
        return label ? `<label class="lead-ov-f"><span>${label}</span>${el}</label>` : el;
    };
    return fields.map(box).join('');
}

function leadOverviewHtml(r, doc) {
    const v = leadValue(r);
    const about = leadAbout(r, doc);
    const exact = leadHasExactDate(r) ? fmtLeadDate(r.eventDate.slice(0, 10)) : '';
    const time = leadStartTime(r);
    const when = [exact || r.dateText || '', time && !String(r.dateText || '').includes(time) ? time : ''].filter(Boolean).join(' · ');
    const where = [r.venue || r.town || '', r.venueSetup || '', LEAD_POWER[r.power] || ''].filter(Boolean).join(' · ');
    const money = [
        v ? (v.src === 'quote' ? leadDollars(v.cents) + ' (our quote)' : '~' + leadDollars(v.cents) + ' (estimate)') : '',
        String(r.budget || '').trim()
    ]
        .filter(Boolean)
        .join(' · ');
    const why = [r.whyFit, r.pitch].map((x) => String(x || '').trim()).filter(Boolean);
    const shown = {
        about,
        when,
        runs: r.recurrence,
        where,
        big: r.crowd,
        need: r.needs,
        who: /soundzgood/i.test(r.incumbent || '') ? 'Us — ' + r.incumbent : r.incumbent,
        money,
        last: r.lastEdition,
        acts: r.liveMusic, // who played in past years (Phil)
        why: why.join(' ')
    };
    let empty = 0;
    const rows = LEAD_OV_ROWS.map(([key, label, fields]) => {
        const val = String(shown[key] || '').trim();
        if (state.leadOvRow === key)
            return `<div class="lead-ov-row is-editing"><dt>${label}</dt><dd>${leadOvFieldsHtml(r, doc, fields)}</dd></div>`;
        if (!val) empty++;
        if (!val && !state.leadOvAll) return '';
        return `<div class="lead-ov-row is-tap" data-ov-row="${key}" tabindex="0" role="button" title="Tap to edit"><dt>${label}</dt><dd>${val ? esc(val) : '<span class="lead-ov-add">＋ Add</span>'}</dd></div>`;
    }).join('');
    const addAll =
        empty && !state.leadOvAll
            ? `<button type="button" class="lead-cal-link lead-ov-more" data-lead-act="ovall">＋ Add missing details (${empty})</button>`
            : '';

    return `
    ${rows ? `<dl class="lead-ov-list">${rows}</dl>` : ''}
    ${addAll}
    ${leadTipsHtml(doc || r)}
    ${leadUpdatedHtml(doc || r)}`;
}

/*  THE LEAD, SIMPLE (Max's keep / go deep, 3 Dec 2026): on top only what
    matters - the next step, km, organiser and the contact (only what we
    have - nothing says "not provided") - and one ··· menu for the actions.
    The tabs with everything else follow straight under it.               */
function leadSurfaceHtml(r, doc) {
    const linkedQ = r.linkedQuoteId ? (state.quoteDocs || []).find((x) => x.id === r.linkedQuoteId) : null;
    const links = leadLinks(r);
    const web = links.find((l) => l.kind === 'web');
    const socials = links.filter((l) => l.kind !== 'web');
    const socialNames = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', spotify: 'Spotify' };
    const a = (x, text) => `<a href="${attr(x.href)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
    const phone = String(r.phone || '').trim();
    const email = String(r.email || '').trim();
    const who = String(r.contactName || '')
        .split(' — ')[0]
        .split('(')[0]
        .trim();
    const org = leadOrganiser(r);
    const km = leadKmText(r);
    // checked on an official page by the research - a small tick, not a pill
    const ok = ['verified', 'added', 'updated'].includes((doc || r).contactCheck)
        ? ' <i class="lead-sf-ok" title="Checked on an official page">✓</i>'
        : '';
    const sameAsOrg = who && org && (org.toLowerCase().includes(who.toLowerCase()) || who.toLowerCase().includes(org.toLowerCase()));
    const row = (ico, html) => `<li><span class="lead-sf-ico" aria-hidden="true">${ico}</span><span>${html}</span></li>`;
    const rows = [
        km ? row('🚚', esc(km)) : '',
        org ? row('🏢', esc(org)) : '',
        who && !sameAsOrg ? row('👤', esc(who)) : '',
        phone ? row('📞', `<a href="tel:${attr(phone.replace(/[^\d+]/g, ''))}">${esc(phone)}</a>${ok}`) : '',
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? row('✉', `<a href="mailto:${attr(email)}">${esc(email)}</a>${ok}`) : '',
        web ? row('🌐', a(web.x, web.x.hostname.replace(/^www\./, ''))) : '',
        // socials: just the icons (Max, 4 Dec 2026)
        socials.length
            ? `<li class="lead-sf-socials">${socials
                  .map(
                      (x) =>
                          `<a class="lead-ic is-${x.kind}" href="${attr(x.x.href)}" target="_blank" rel="noopener noreferrer" title="${attr(socialNames[x.kind] || 'Social')}" aria-label="${attr(socialNames[x.kind] || 'Social')}">${LEAD_SVG[x.kind] || '🔗'}</a>`
                  )
                  .join('')}</li>`
            : ''
    ].join('');

    // the next step: follow-up date, supplier deadline, your note
    const fu = leadFollowState(r);
    const fuDate = /^\d{4}-\d{2}-\d{2}/.test(String(r.followUp || '')) ? fmtLeadDate(String(r.followUp).slice(0, 10)) : '';
    const eoi = leadEoi(r);
    let eoiLeft = '';
    if (eoi && eoi.state === 'closed') eoiLeft = ' (closed)';
    else if (eoi && eoi.state === 'soon') eoiLeft = ` — ${eoi.days} day${eoi.days === 1 ? '' : 's'} left`;
    let fuTag = '';
    if (fu === 'overdue') fuTag = ' <span class="lead-fu is-overdue">overdue</span>';
    else if (fu === 'due') fuTag = ' <span class="lead-fu is-due">this week</span>';
    const next =
        fuDate || r.nextAction || eoi
            ? `<div class="lead-next${fu === 'overdue' || (eoi && eoi.state === 'soon') ? ' is-overdue' : ''}">
      ${eoi ? `<p title="${attr(eoi.note)}"><strong>Supplier deadline:</strong> ${esc(fmtLeadDate(eoi.date))}${eoiLeft}${eoi.note ? ' · ' + esc(eoi.note) : ''}</p>` : ''}
      ${fuDate ? `<p><strong>Follow up:</strong> ${esc(fuDate)}${fuTag}</p>` : ''}
      ${r.nextAction ? `<p class="lead-next-note"><strong>Next step:</strong> ${esc(r.nextAction)}</p>` : ''}
    </div>`
            : '';

    return `
    <div class="lead-surface">
      ${next}
      ${rows ? `<ul class="lead-sf-list">${rows}</ul>` : ''}
      ${leadOutreachHtml(doc)}
      <div class="lead-sf-bar">
        <span class="lead-more-wrap">
          <button type="button" class="lead-act lead-act-more" data-lead-act="more" aria-label="Actions" aria-haspopup="true">··· Actions</button>
          <span class="lead-more-menu" role="menu">
            <button type="button" role="menuitem" data-lead-act="email">✉ Prepare outreach</button>
            <button type="button" role="menuitem" data-lead-act="quote">${linkedQ ? '▦ Open ' + esc(linkedQ.number || 'quote') : '＋ Create quote'}</button>
            <button type="button" role="menuitem" data-lead-act="ics"${leadHasExactDate(r) ? '' : ' disabled title="Needs an exact event date"'}>📅 Add to calendar</button>
            <button type="button" role="menuitem" data-lead-act="won"${r.stage === 'won' ? ' disabled' : ''}>${r.stage === 'won' ? '🎉 Won' : '✓ Mark as won'}</button>
            <button type="button" role="menuitem" data-lead-act="delete">Delete lead</button>
          </span>
        </span>
      </div>
    </div>`;
}

/*  FLAGGED FOR OUTREACH (Max, 4 Dec 2026): the agent (ChatGPT, signed in as
    the agents' admin login) opens Prepare outreach, writes the email in the
    emailer and presses Save draft - that flags the lead. Max sees a slim
    "draft ready" bar here: Open draft (the same emailer, draft filled in,
    he presses Send) or Not this one. Nothing sends itself.               */
function leadOutreachHtml(doc) {
    if (!doc || !doc.outreachFlag) return '';
    const ready = !!String((doc.outreachDraft && doc.outreachDraft.body) || '').trim();
    return `
    <div class="lead-flagbar">
      <p class="lead-flag-h">${ready ? '⚑ Outreach draft ready' : '⚑ Flagged for outreach'}</p>
      ${doc.outreachWhy ? `<p class="lead-flag-why">${esc(doc.outreachWhy)}</p>` : ''}
      <div class="lead-flag-acts">
        <button type="button" class="lead-cta" data-lead-act="email">${ready ? '✉ Open draft' : '✉ Write email'}</button>
        <button type="button" class="lead-act lead-flag-no" data-lead-act="unflag">Not this one</button>
      </div>
    </div>`;
}

/*  Save the flag / draft straight to the lead (no Save changes needed). */
async function leadOutreachWrite(id, patch, logText) {
    if (!id || id === '__new__') return false;
    const { doc, setDoc } = fb.f;
    await setDoc(doc(fb.db, 'leads', id), { ...patch, updatedAt: Date.now() }, { merge: true });
    const cur = (state.leads || []).find((x) => x.id === id);
    if (cur) Object.assign(cur, patch);
    if (logText) await leadLog(id, logText);
    return true;
}

/* ---- contacts: the main contact plus any number of others ---- */
function leadOtherContactsHtml(r) {
    const list = Array.isArray(r.contacts) ? r.contacts : [];
    return (
        list
            .map(
                (c, i) => `
      <div class="lead-oc">
        <div class="inv-fgrid">
          <label class="ad-field"><span>Name</span><input class="ad-input" data-lc-i="${i}" data-lc-f="name" value="${attr(c.name)}"></label>
          <label class="ad-field"><span>Role</span><input class="ad-input" data-lc-i="${i}" data-lc-f="role" value="${attr(c.role)}" placeholder="e.g. Secretary"></label>
          <label class="ad-field"><span>Phone</span><input class="ad-input" data-lc-i="${i}" data-lc-f="phone" value="${attr(c.phone)}"></label>
          <label class="ad-field"><span>Email</span><input class="ad-input" type="email" data-lc-i="${i}" data-lc-f="email" value="${attr(c.email)}"></label>
        </div>
        <button type="button" class="lead-oc-rm" data-lead-act="rmcontact" data-i="${i}" aria-label="Remove this contact">Remove</button>
      </div>`
            )
            .join('') || '<p class="lead-ov-empty">No other contacts yet.</p>'
    );
}

/*  ARTISTS (Max, 4 Dec 2026): one profile card per act - photo, name,
    genre · from. Click a card to open it: following, link, a short bio,
    and the boxes to fix them. Phil fills these in; Save in the bottom bar. */
/*  An artist's website + socials, as one row of icons. */
function leadArtistLinksHtml(a, u) {
    const ic = (kind, href, label) =>
        `<a class="lead-ic is-${kind}" href="${attr(href)}" target="_blank" rel="noopener noreferrer" title="${attr(label)}" aria-label="${attr(label)}">${LEAD_SVG[kind] || '🔗'}</a>`;
    const names = { facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', spotify: 'Spotify' };
    const web = u && !leadSocialKind(u) ? ic('web', u.href, 'Website: ' + u.hostname.replace(/^www\./, '')) : '';
    const soc = leadLinks({ socials: [a.socials, u && leadSocialKind(u) ? u.href : ''].filter(Boolean).join(' ') })
        .map(({ kind, x }) => ic(kind, x.href, names[kind] || kind))
        .join('');
    return web || soc ? `<p class="lead-ar-socials">${web}${soc}</p>` : '';
}
/*  Who books them: agent / manager, phone, email - each on its own line. */
function leadArtistBookingHtml(a) {
    const ph = String(a.bookingPhone || '').trim();
    const em = String(a.bookingEmail || '').trim();
    const rows = [
        a.booking ? `<li><span aria-hidden="true">👤</span>${esc(a.booking)}</li>` : '',
        ph ? `<li><span aria-hidden="true">📞</span><a href="tel:${attr(ph.replace(/[^\d+]/g, ''))}">${esc(ph)}</a></li>` : '',
        em ? `<li><span aria-hidden="true">✉</span><a href="mailto:${attr(em)}">${esc(em)}</a></li>` : ''
    ].join('');
    return rows ? `<div class="lead-ar-book"><p class="lead-src-h">Bookings</p><ul>${rows}</ul></div>` : '';
}

function leadArtistsHtml(r) {
    const list = Array.isArray(r.artists) ? r.artists : [];
    const open = state.leadArtistOpen;
    const cards = list
        .map((a, i) => {
            const u = leadSafeUrl(a.url);
            const img = /^https:\/\//i.test(a.image || '')
                ? `<img class="lead-ar-img" src="${attr(a.image)}" alt="" loading="lazy">`
                : `<span class="lead-ar-img is-none" aria-hidden="true">${esc((a.name || '?').trim().charAt(0).toUpperCase())}</span>`;
            const box = (f, label, ph, area) =>
                `<label class="lead-ov-f"><span>${label}</span>${
                    area
                        ? `<textarea class="ad-input" rows="3" data-ar-i="${i}" data-ar-f="${f}" placeholder="${attr(ph || '')}">${esc(a[f] || '')}</textarea>`
                        : `<input class="ad-input" data-ar-i="${i}" data-ar-f="${f}" value="${attr(a[f] || '')}" placeholder="${attr(ph || '')}">`
                }</label>`;
            return `
      <div class="lead-ar${open === i ? ' is-open' : ''}">
        <button type="button" class="lead-ar-head" data-ar-open="${i}" aria-expanded="${open === i}">
          ${img}
          <span class="lead-ar-txt"><strong>${esc(a.name || 'New artist')}</strong>${a.info ? `<span>${esc(a.info)}</span>` : ''}</span>
          <span class="lead-ar-chev" aria-hidden="true">${open === i ? '▴' : '▾'}</span>
        </button>
        ${
            open === i
                ? `<div class="lead-ar-body">
          ${leadArtistLinksHtml(a, u)}
          ${a.following ? `<p class="lead-ar-follow">${esc(a.following)}</p>` : ''}
          ${a.bio ? `<p>${esc(a.bio)}</p>` : ''}
          ${leadArtistBookingHtml(a)}
          <details class="lead-ar-edit"${a.name ? '' : ' open'}><summary>✎ Edit</summary>
            ${box('name', 'Name')}${box('info', 'Genre · from', 'e.g. Country · from Gympie QLD')}${box('following', 'Following', 'e.g. 52k Spotify monthly listeners')}${box('url', 'Website', 'Their own site')}${box('bio', 'About', 'One or two lines', true)}${box('socials', 'Socials', 'Facebook / Instagram / Spotify links, space between')}${box('booking', 'Booking agent / manager', 'e.g. Sam Lee · Lemon Tree Music')}${box('bookingEmail', 'Booking email')}${box('bookingPhone', 'Booking phone')}
            <button type="button" class="lead-oc-rm" data-lead-act="rmartist" data-i="${i}">Remove artist</button>
          </details>
        </div>`
                : ''
        }
      </div>`;
        })
        .join('');
    return `${cards || '<p class="lead-ov-empty">No artists yet — Phil adds them when there is an act.</p>'}
      <button type="button" class="lead-act lead-act-wide lead-oc-add" data-lead-act="addartist">＋ Add artist</button>`;
}

/* ---- history: the timeline ---- */
/*  WHERE IT CAME FROM, on top of History: who found it (Findo, Tell, the
    Grok list, by hand), when, the page it was found on, and Phil's check.
    The source link can be fixed right here.                              */
function leadSourceHtml(r) {
    const by =
        r.foundBy || (/grok/i.test(r.importBatch || '') ? 'the Grok research list' : '') || LEAD_SOURCES[r.source] || 'Added by hand';
    const atMs = Number(r.createdAt) || Date.parse(String(r.foundAt || '').slice(0, 10)) || 0;
    const at = atMs ? fmtLeadDate(new Date(atMs).toLocaleDateString('en-CA')) : '';
    const srcOpt = (v) => `<option value="${v}"${(r.source || 'manual') === v ? ' selected' : ''}>${LEAD_SOURCES[v]}</option>`;
    // the actual pages: where it was found, its listing, and every page Phil read
    const seen = new Set();
    const link = (u) => {
        const x = leadSafeUrl(u);
        if (!x || seen.has(x.href)) return '';
        seen.add(x.href);
        const path = x.pathname.length > 1 ? x.pathname.replace(/\/$/, '') : '';
        const short = x.hostname.replace(/^www\./, '') + (path.length > 40 ? path.slice(0, 38) + '…' : path);
        return `<a href="${attr(x.href)}" target="_blank" rel="noopener noreferrer" title="${attr(x.href)}">${esc(short)}</a>`;
    };
    const found = link(r.sourceUrl);
    const listing = link(r.ticketUrl);
    const phil = (Array.isArray(r.enrichSources) ? r.enrichSources : []).map(link).filter(Boolean);
    return `
    <div class="lead-src">
      <p class="lead-src-h">Where it came from</p>
      <p>Found by <strong>${esc(by)}</strong>${at ? ' · ' + esc(at) : ''}</p>
      ${found ? `<p>Found on ${found}</p>` : ''}
      ${listing ? `<p>Listing ${listing}</p>` : ''}
      ${phil.length ? `<p class="lead-src-pages">Phil read<span>${phil.join('')}</span></p>` : ''}
      ${!found && !listing && !phil.length ? '<p class="lead-src-none">No source page saved.</p>' : ''}
      ${leadFreshHtml(r)}
      <details class="lead-src-edit">
        <summary>Change source</summary>
        <div class="inv-fgrid">
          <label class="ad-field"><span>Source</span>
            <select class="ad-select" data-lf="source">${Object.keys(LEAD_SOURCES).map(srcOpt).join('')}</select></label>
          <label class="ad-field"><span>Source link</span>
            <input class="ad-input" data-lf="sourceUrl" value="${attr(r.sourceUrl || '')}" placeholder="Where it was found"></label>
        </div>
      </details>
    </div>`;
}

function leadHistoryHtml(r) {
    const items = leadTimeline(r);
    if (!items.length) return leadSourceHtml(r) + '<p class="lead-ov-empty">Nothing recorded yet.</p>';
    return (
        leadSourceHtml(r) +
        `<ol class="lead-tl">${items
            .map((h) => {
                const d = new Date(h.at);
                const when =
                    d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) +
                    ' · ' +
                    d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
                return `<li><span class="lead-tl-dot" aria-hidden="true"></span><div><strong>${esc(h.text)}</strong><em>${esc(when)}</em></div></li>`;
            })
            .join('')}</ol>`
    );
}

/* ---- files: briefs, maps, stage plots - private to the admin ---- */
function leadFileSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return Math.round(n / 1024) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
}
function leadFilesHtml(r) {
    const files = Array.isArray(r.files) ? r.files : [];
    return `
      <label class="lead-upload">
        <input type="file" id="lead-file-input" multiple>
        <span>＋ Upload files</span>
      </label>
      <p class="lead-upload-hint">Event maps, briefs, stage plots, run sheets — up to 20 MB each. Only admins can see them.</p>
      <p class="ad-quote-msg" id="lead-file-msg"></p>
      ${
          files.length
              ? `<ul class="lead-files">${files
                    .slice()
                    .sort((a, b) => (b.at || 0) - (a.at || 0))
                    .map(
                        (f) => `
        <li>
          <span class="lead-file-ico" aria-hidden="true">${LEAD_OV_SVG.file}</span>
          <span class="lead-file-txt">
            ${/^https:\/\//.test(String(f.url || '')) ? `<a href="${attr(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.name)}</a>` : esc(f.name)}
            <em>${esc(leadFileSize(f.size))} · ${esc(fmtLeadDate(new Date(f.at || 0).toISOString().slice(0, 10)))}</em>
          </span>
          <button type="button" class="lead-file-rm" data-lead-act="rmfile" data-path="${attr(f.path)}" aria-label="Delete ${attr(f.name)}">✕</button>
        </li>`
                    )
                    .join('')}</ul>`
              : '<p class="lead-ov-empty">No files yet.</p>'
      }`;
}

/*  UPLOAD A PHOTO: shrunk to 1200px, stored with the lead's files, and
    saved as its photo straight away (no Save changes needed).            */
async function uploadLeadPhoto(file) {
    const id = state.openLeadId;
    const msg = document.getElementById('lead-photo-msg');
    if (!file) return;
    if (!id || id === '__new__') {
        setMsg(msg, 'Save the lead first, then add a photo.', 'is-bad');
        return;
    }
    if (!/^image\//.test(file.type)) {
        setMsg(msg, 'That is not a photo.', 'is-bad');
        return;
    }
    setMsg(msg, 'Uploading…', '');
    try {
        const blob = typeof shrinkPhoto === 'function' ? await shrinkPhoto(file, 1200) : file;
        const { ref, uploadBytes, getDownloadURL } = fb.st;
        const path = `lead-files/${id}/photo-${Date.now()}.${/webp/.test(blob.type || '') ? 'webp' : 'jpg'}`;
        await uploadBytes(ref(fb.storage, path), blob, { contentType: blob.type || file.type || 'image/jpeg' });
        const url = await getDownloadURL(ref(fb.storage, path));
        const { doc, setDoc } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { imageUrl: url, imageBroken: false, updatedAt: Date.now() }, { merge: true });
        const cur = (state.leads || []).find((x) => x.id === id);
        if (cur) Object.assign(cur, { imageUrl: url, imageBroken: false });
        leadDraft.imageUrl = url;
        await leadLog(id, 'Photo uploaded');
        render();
    } catch (err) {
        setMsg(msg, (err && err.message) || 'Could not upload.', 'is-bad');
    }
}

async function uploadLeadFiles(fileList) {
    const id = state.openLeadId;
    const msg = document.getElementById('lead-file-msg');
    const say = (t, cls) => setMsg(msg, t, cls);
    if (!id || id === '__new__') {
        say('Save the lead first, then add files.', 'is-bad');
        return;
    }
    const files = [...(fileList || [])];
    if (!files.length) return;
    const tooBig = files.filter((f) => f.size > 20 * 1024 * 1024);
    const ok = files.filter((f) => f.size <= 20 * 1024 * 1024);
    if (!ok.length) {
        say('Files must be under 20 MB.', 'is-bad');
        return;
    }
    say(`Uploading ${ok.length} file${ok.length === 1 ? '' : 's'}…`);
    try {
        const { ref, uploadBytes, getDownloadURL } = fb.st;
        const added = [];
        for (const file of ok) {
            const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-80);
            const path = `lead-files/${id}/${Date.now()}-${safe}`;
            await uploadBytes(ref(fb.storage, path), file, { contentType: file.type || 'application/octet-stream' });
            const url = await getDownloadURL(ref(fb.storage, path));
            added.push({ name: file.name.slice(0, 160), path, url, size: file.size, type: file.type || '', at: Date.now() });
        }
        const cur = (state.leads || []).find((x) => x.id === id);
        const all = [...((cur && cur.files) || []), ...added];
        const log = added.map((f, i) => ({ at: Date.now() + i, text: 'File added: ' + f.name }));
        const { doc, setDoc, arrayUnion } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { files: all, history: arrayUnion(...log), updatedAt: Date.now() }, { merge: true });
        if (cur) {
            cur.files = all;
            cur.history = [...(cur.history || []), ...log];
        }
        leadDraft.files = all;
        leadDraft.history = cur ? cur.history : leadDraft.history;
        render();
        if (tooBig.length) say(`${tooBig.length} file${tooBig.length === 1 ? ' was' : 's were'} over 20 MB and skipped.`, 'is-bad');
    } catch (err) {
        say(err.message || 'Upload failed.', 'is-bad');
    }
}

async function deleteLeadFile(path) {
    const id = state.openLeadId;
    const cur = (state.leads || []).find((x) => x.id === id);
    const f = ((cur && cur.files) || []).find((x) => x.path === path);
    if (!f || !window.confirm(`Delete "${f.name}"? This cannot be undone.`)) return;
    try {
        const { ref, deleteObject } = fb.st;
        try {
            await deleteObject(ref(fb.storage, path));
        } catch (e) {
            /* already gone */
        }
        const all = cur.files.filter((x) => x.path !== path);
        const e = { at: Date.now(), text: 'File removed: ' + f.name };
        const { doc, setDoc, arrayUnion } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { files: all, history: arrayUnion(e), updatedAt: Date.now() }, { merge: true });
        cur.files = all;
        cur.history = [...(cur.history || []), e];
        leadDraft.files = all;
        leadDraft.history = cur.history;
        render();
    } catch (err) {
        const msg = document.getElementById('lead-file-msg');
        setMsg(msg, err.message || 'Could not delete.', 'is-bad');
    }
}

/*  ☆ My Targets - saved straight away, it's a quick toggle. */
async function toggleLeadTarget() {
    leadDraft.target = !leadDraft.target;
    const btn = document.querySelector('.lead-target');
    if (btn) {
        btn.classList.toggle('is-on', leadDraft.target);
        btn.textContent = leadDraft.target ? '★' : '☆';
    }
    const id = state.openLeadId;
    if (!id || id === '__new__') return;
    try {
        const { doc, setDoc } = fb.f;
        await setDoc(doc(fb.db, 'leads', id), { target: leadDraft.target, updatedAt: Date.now() }, { merge: true });
        const cur = (state.leads || []).find((x) => x.id === id);
        if (cur) cur.target = leadDraft.target;
        await leadLog(id, leadDraft.target ? 'Added to My Targets' : 'Removed from My Targets');
        renderLeadRows();
    } catch (err) {
        console.error('target', err);
    }
}

function leadDetailHtml() {
    const isNew = state.openLeadId === '__new__';
    const r = leadDraft;
    const doc = isNew ? null : (state.leads || []).find((x) => x.id === state.openLeadId);
    const type = LEAD_TYPES[r.type] ? r.type : 'production';
    const typeOpt = (v) => `<option value="${v}"${type === v ? ' selected' : ''}>${LEAD_TYPES[v]}</option>`;
    const stageOpt = (v) => `<option value="${v}"${r.stage === v ? ' selected' : ''}>${LEAD_STAGES[v]}</option>`;
    const quotes = (state.quoteDocs || []).filter((q) => q && q.number);
    const qOpt = (q) =>
        `<option value="${attr(q.id)}"${r.linkedQuoteId === q.id ? ' selected' : ''}>${esc(q.number)}${q.customer && q.customer.name ? ' — ' + esc(q.customer.name) : ''}</option>`;
    const linkedQ = r.linkedQuoteId ? (state.quoteDocs || []).find((x) => x.id === r.linkedQuoteId) : null;
    const prio = leadPriority(r);
    const when = r.dateText || leadWhen(r);
    // just the venue's name on top - "YWAM Youth Precinct", not the whole address
    const where =
        String(r.venue || '')
            .split(/\s*[(,]/)[0]
            .trim() ||
        r.town ||
        '';
    const recurring = /annual|recurring|seasonal|every|weekly|monthly/i.test(r.dateText || '');
    const est = r.estValueCents ? r.estValueCents / 100 : '';
    const nContacts = leadContactCount(r);
    const nFiles = (r.files || []).length;
    const tabs = isNew
        ? [
              ['details', 'Details'],
              ['contacts', 'Contacts'],
              ['notes', 'Notes']
          ]
        : [
              ['overview', 'Overview'],
              ['details', 'Details'],
              ['artists', `Artists${(r.artists || []).length ? ` (${r.artists.length})` : ''}`],
              ['contacts', `Contacts${nContacts ? ` (${nContacts})` : ''}`],
              ['history', 'History'],
              ['notes', 'Notes'],
              ['files', `Files${nFiles ? ` (${nFiles})` : ''}`]
          ];
    const tab = tabs.some(([k]) => k === state.leadTab) ? state.leadTab : tabs[0][0];
    const pane = (k, html) =>
        `<section class="lead-pane${tab === k ? ' is-on' : ''}" data-lead-pane="${k}" role="tabpanel">${html}</section>`;

    const details = `
      <div class="inv-fgrid">
        <label class="ad-field"><span>Type</span>
          <select class="ad-select" data-lf="type">${typeOpt('production')}${typeOpt('dj')}${typeOpt('venue')}</select></label>
        <label class="ad-field"><span>Stage</span>
          <select class="ad-select" data-lf="stage">${LEAD_STAGE_ORDER.map(stageOpt).join('')}</select></label>
        <label class="ad-field inv-span2"><span>Lead name / headline</span>
          <input class="ad-input" data-lf="title" value="${attr(r.title)}" placeholder="e.g. Airlie Beach Festival 2027, or The Reef Hotel"></label>
        <label class="ad-field inv-span2"><span>What it is</span>
          <textarea class="ad-input" data-lf="summary" rows="3" placeholder="One or two plain sentences: what the event is">${esc(r.summary || '')}</textarea></label>
        <label class="ad-field"><span>Date</span>
          <input class="ad-input" type="date" data-lf="eventDate" value="${attr(r.eventDate)}"></label>
        <label class="ad-field"><span>Date as listed</span>
          <input class="ad-input" data-lf="dateText" value="${attr(r.dateText)}" placeholder="e.g. Sat 10 Oct, gates 12pm"></label>
        <label class="ad-field inv-span2"><span>Start time(s)</span>
          <input class="ad-input" data-lf="startTime" value="${attr(r.startTime)}" placeholder="${attr(leadStartTime(r) ? 'auto: ' + leadStartTime(r) : 'e.g. Gates 5pm · main event 7pm')}"></label>
        <label class="ad-field"><span>Follow up on</span>
          <input class="ad-input" type="date" data-lf="followUp" value="${attr(r.followUp)}"></label>
        <label class="ad-field"><span>Last contacted</span>
          <input class="ad-input" type="date" data-lf="lastContacted" value="${attr(r.lastContacted)}"></label>
        <label class="ad-field inv-span2"><span>Next step (your note)</span>
          <input class="ad-input" data-lf="nextAction" value="${attr(r.nextAction)}" placeholder="e.g. Call the secretary about the 2027 season"></label>
        <label class="ad-field"><span>Expected attendance</span>
          <input class="ad-input" data-lf="crowd" value="${attr(r.crowd)}" placeholder="e.g. ~3,000"></label>
        <label class="ad-field"><span>Estimated value $</span>
          <input class="ad-input" type="number" min="0" step="100" data-lf="estValue" value="${attr(est)}" placeholder="e.g. 5000"></label>
        <label class="ad-field inv-span2"><span>Linked quote</span>
          <select class="ad-select" data-lf="linkedQuoteId">
            <option value="">— none —</option>
            ${quotes.map(qOpt).join('')}
          </select></label>
        ${linkedQ ? `<p class="lead-quote-note inv-span2">Quote ${esc(linkedQ.number || '')}: <strong>${leadDollars(linkedQ.totalCents)}</strong> — shown as the value instead of the estimate.</p>` : ''}
        <label class="ad-field"><span>Venue</span>
          <input class="ad-input" data-lf="venue" value="${attr(r.venue)}" placeholder="Where"></label>
        <label class="ad-field"><span>Town</span>
          <input class="ad-input" data-lf="town" value="${attr(r.town)}" placeholder="e.g. Airlie Beach"></label>
        <label class="ad-field inv-span2"><span>Likely requirements</span>
          <input class="ad-input" data-lf="needs" value="${attr(r.needs)}" placeholder="e.g. PA / stage / lighting / MC"></label>
        <label class="ad-field inv-span2"><span>Why it fits</span>
          <input class="ad-input" data-lf="whyFit" value="${attr(r.whyFit)}"></label>
        <label class="ad-field inv-span2"><span>Budget signals</span>
          <input class="ad-input" data-lf="budget" value="${attr(r.budget)}" placeholder="Ticketed? Sponsored? Council-backed?"></label>
        <label class="ad-field"><span>Category</span>
          <input class="ad-input" data-lf="category" value="${attr(r.category)}" list="lead-cat-list" placeholder="e.g. Race days"></label>
        <label class="ad-field"><span>Research heat</span>
          <select class="ad-select" data-lf="grokRating">
            <option value="">—</option>
            ${GROK_ORDER.map((g) => `<option value="${g}"${r.grokRating === g ? ' selected' : ''}>${g}</option>`).join('')}
          </select></label>
        <label class="ad-field"><span>Win chance %</span>
          <input class="ad-input" type="number" min="0" max="100" data-lf="winPct" value="${attr(r.winPct)}"></label>
        <label class="ad-field"><span>Km from Bowen</span>
          <input class="ad-input" type="number" min="0" step="1" data-lf="km" value="${attr(r.km)}" placeholder="${attr(leadKm(r) == null ? 'e.g. 340' : 'auto: ' + leadKm(r))}"></label>
        <label class="ad-field inv-span2"><span>Current / previous supplier</span>
          <input class="ad-input" data-lf="incumbent" value="${attr(r.incumbent)}" placeholder="Who does their AV now, if known"></label>
        <label class="ad-field"><span>Supplier deadline (EOI / tender)</span>
          <input class="ad-input" type="date" data-lf="eoiDate" value="${attr(r.eoiDate)}"></label>
        <label class="ad-field"><span>Deadline note</span>
          <input class="ad-input" data-lf="eoiNote" value="${attr(r.eoiNote)}" placeholder="e.g. Council EOI via VendorPanel"></label>
        <label class="ad-field inv-span2"><span>Runs (recurring pattern)</span>
          <input class="ad-input" data-lf="recurrence" value="${attr(r.recurrence)}" placeholder="e.g. 2nd Saturday of October, every year"></label>
        <label class="ad-field inv-span2"><span>Last year's edition</span>
          <input class="ad-input" data-lf="lastEdition" value="${attr(r.lastEdition)}" placeholder="e.g. Sat 11 Oct 2025 · ~2,800 people · lineup: …"></label>
        <label class="ad-field inv-span2"><span>Past acts</span>
          <input class="ad-input" data-lf="liveMusic" value="${attr(r.liveMusic || '')}" placeholder="Bands / DJs who played before"></label>
        <label class="ad-field"><span>Venue setup</span>
          <input class="ad-input" data-lf="venueSetup" value="${attr(r.venueSetup)}" placeholder="e.g. Outdoor showground, marquee"></label>
        <label class="ad-field"><span>Power</span>
          <select class="ad-select" data-lf="power">${[
              ['', '—'],
              ['mains', 'Mains power on site'],
              ['generator', 'Generator needed'],
              ['unknown', 'Unknown']
          ]
              .map(([v, l]) => `<option value="${v}"${(r.power || '') === v ? ' selected' : ''}>${l}</option>`)
              .join('')}</select></label>
        <label class="ad-field inv-span2"><span>Ticket / listing link</span>
          <input class="ad-input" data-lf="ticketUrl" value="${attr(r.ticketUrl)}" placeholder="Eventbrite / Humanitix / etc."></label>
        <div class="ad-field inv-span2 lead-photo-up">
          <span>Photo</span>
          <div class="lead-photo-row">
            ${/^https?:\/\//i.test(r.imageUrl || '') ? `<img src="${attr(r.imageUrl)}" alt="" class="lead-photo-thumb">` : ''}
            <label class="lead-act lead-photo-btn">📷 Upload photo<input type="file" id="lead-photo-input" accept="image/*" hidden></label>
            <span class="lead-photo-msg" id="lead-photo-msg" role="status"></span>
          </div>
        </div>
        <label class="ad-field inv-span2"><span>…or photo link</span>
          <input class="ad-input" data-lf="imageUrl" value="${attr(r.imageUrl)}" placeholder="https://…  (on their site: right-click the photo → Copy image address)"></label>
        ${/fbcdn|cdninstagram|scontent\./i.test(r.imageUrl || '') ? '<p class="lead-quote-note inv-span2">Facebook / Instagram photo links expire within days on their own — use a photo from their website if you can.</p>' : ''}
      </div>
      <datalist id="lead-cat-list">${leadCategories()
          .map((x) => `<option value="${attr(x)}">`)
          .join('')}</datalist>`;

    const contacts = `
      ${isNew ? '' : leadContactIconsHtml(r)}
      <h4 class="lead-sub">Main contact</h4>
      <div class="inv-fgrid">
        <label class="ad-field inv-span2"><span>Organiser (club / committee / company)</span>
          <input class="ad-input" data-lf="organiser" value="${attr(r.organiser)}" placeholder="${attr(leadOrganiser(r) ? 'auto: ' + leadOrganiser(r) : 'e.g. Bowen Turf Club')}"></label>
        <label class="ad-field"><span>Contact person</span>
          <input class="ad-input" data-lf="contactName" value="${attr(r.contactName)}" placeholder="Who you deal with"></label>
        <label class="ad-field"><span>Decision maker</span>
          <input class="ad-input" data-lf="decisionMaker" value="${attr(r.decisionMaker)}"></label>
        <label class="ad-field"><span>Phone</span>
          <input class="ad-input" data-lf="phone" value="${attr(r.phone)}" placeholder="Mobile"></label>
        <label class="ad-field"><span>Email</span>
          <input class="ad-input" type="email" data-lf="email" value="${attr(r.email)}" placeholder="name@example.com"></label>
        <label class="ad-field inv-span2"><span>Website</span>
          <input class="ad-input" data-lf="website" value="${attr(r.website)}" placeholder="https://"></label>
        ${(() => {
            const sp = leadSocialParts(r);
            return LEAD_SOCIAL_BOXES.map(
                ([k, label, ph]) => `<label class="ad-field inv-span2"><span>${label}</span>
          <input class="ad-input" data-soc="${k}" value="${attr(sp[k])}" placeholder="${attr(ph)}"></label>`
            ).join('');
        })()}
      </div>
      <h4 class="lead-sub">Other contacts</h4>
      <div id="lead-oc-list">${leadOtherContactsHtml(r)}</div>
      <button type="button" class="lead-act lead-act-wide lead-oc-add" data-lead-act="addcontact">＋ Add another contact</button>`;

    const notes = `
      ${r.imageBroken ? '<p class="lead-flag is-stale lead-notes-flag">⚠ Their photo link stopped working — the info may be out of date. Queued for the research to re-check.</p>' : ''}
      ${leadResearchHtml(doc)}
      <label class="ad-field"><span>Your notes</span>
        <textarea class="ad-input lead-notes" rows="6" data-lf="notes" placeholder="Anything worth remembering...">${esc(r.notes)}</textarea></label>
`;

    return `
    <aside class="inv-detail lead-detail" aria-label="Lead details">
      <div class="lead-hero ${leadCatStyle(r)[1]}">
        <span class="lead-hero-ico" aria-hidden="true">${leadCatStyle(r)[0]}</span>
        ${!isNew && !r.imageBroken && leadImageUrl(r) ? `<img class="lead-hero-img" src="${attr(leadImageUrl(r))}" alt="" referrerpolicy="no-referrer" data-lead-img="${attr(state.openLeadId)}">` : ''}
        ${isNew ? '' : `<span class="lead-prio is-${prio}">${LEAD_PRIO_LABEL[prio]} priority</span>`}
        <button type="button" class="lead-hero-close" id="lead-close" aria-label="Close">&times;</button>
      </div>

      <div class="lead-dhead">
        <div class="lead-dtitle">
          <h2>${isNew ? 'New lead' : esc(r.title || r.contactName || 'Lead')}</h2>
          ${
              isNew
                  ? ''
                  : `<button type="button" class="lead-flagtop${doc && doc.outreachFlag ? ' is-on' : ''}" data-lead-act="${doc && doc.outreachFlag ? 'unflag' : 'flag'}" title="${doc && doc.outreachFlag ? 'Flagged for outreach - tap to unflag' : 'Flag for outreach'}" aria-pressed="${!!(doc && doc.outreachFlag)}">⚑</button>`
          }
          <button type="button" class="lead-target${r.target ? ' is-on' : ''}" data-lead-act="target" title="My Targets" aria-pressed="${!!r.target}" aria-label="Add to My Targets">${r.target ? '★' : '☆'}</button>
        </div>
        ${
            !isNew && (when || where)
                ? `<p class="lead-dmeta">
          ${when ? `<span><span class="lead-ico" aria-hidden="true">📅</span>${esc(when)}</span>` : ''}
          ${where ? `<span><span class="lead-ico" aria-hidden="true">📍</span>${esc(where)}</span>` : ''}</p>`
                : ''
        }
        ${
            !isNew
                ? `<p class="lead-dline">${[
                      r.category || LEAD_TYPES[type],
                      LEAD_STAGES[r.stage || 'new'] || 'New',
                      (doc || r).verdict
                          ? { chase: 'Chase', save: 'Saved for later', ...LEAD_VERDICT }[(doc || r).verdict] || (doc || r).verdict
                          : '',
                      r.grokRating ? r.grokRating + (r.winPct ? ' ' + r.winPct + '% win' : '') : '',
                      recurring ? 'Recurring' : ''
                  ]
                      .filter(Boolean)
                      .map(esc)
                      .join(' · ')}</p>${leadSurfaceHtml(r, doc)}`
                : `<div class="lead-drate"><span>Fit</span>${leadFitRater(r.rating, true, '')}</div>`
        }
      </div>

      <nav class="ad-linetabs" role="tablist" aria-label="Lead sections">
        ${tabs.map(([k, label]) => `<button type="button" role="tab" class="ad-linetab${tab === k ? ' is-on' : ''}" data-lead-tab="${k}" aria-selected="${tab === k}">${label}</button>`).join('')}
      </nav>

      <div class="lead-panes">
        ${isNew ? '' : pane('overview', leadOverviewHtml(r, doc))}
        ${isNew ? '' : pane('artists', leadArtistsHtml(r))}
        ${pane('details', details)}
        ${pane('contacts', contacts)}
        ${isNew ? '' : pane('history', leadHistoryHtml(doc || r))}
        ${pane('notes', notes)}
        ${isNew ? '' : pane('files', leadFilesHtml(r))}
      </div>

      <footer class="inv-detail-foot"${isNew ? '' : ' hidden'}>
        <span class="ad-quote-msg" id="lead-msg"></span>
        ${isNew ? '' : '<button type="button" class="ad-btn" id="lead-cancel">Cancel</button>'}
        <button type="button" class="ad-btn ad-btn-primary" id="lead-save">${isNew ? 'Add lead' : 'Save changes'}</button>
      </footer>
    </aside>`;
}

function wireLeadDetail() {
    const panel = document.querySelector('.lead-detail');
    if (!panel) return;
    const doc = (state.leads || []).find((x) => x.id === state.openLeadId);

    const close = document.getElementById('lead-close');
    if (close)
        close.addEventListener('click', () => {
            state.openLeadId = null;
            render();
        });

    const showTab = (k) => {
        state.leadTab = k;
        panel.querySelectorAll('.ad-linetab[data-lead-tab]').forEach((b) => {
            const on = b.getAttribute('data-lead-tab') === k;
            b.classList.toggle('is-on', on);
            b.setAttribute('aria-selected', String(on));
        });
        panel.querySelectorAll('[data-lead-pane]').forEach((p) => p.classList.toggle('is-on', p.getAttribute('data-lead-pane') === k));
        // the Overview is a read-out of the draft, so redraw it with any edits
        if (k === 'overview') {
            const ov = panel.querySelector('[data-lead-pane="overview"]');
            if (ov) ov.innerHTML = leadOverviewHtml(leadDraft, doc);
        }
        panel.scrollTop = 0;
    };
    const redrawOverview = () => {
        const ov = panel.querySelector('[data-lead-pane="overview"]');
        if (ov) ov.innerHTML = leadOverviewHtml(leadDraft, doc);
    };
    const redrawArtists = () => {
        const p = panel.querySelector('[data-lead-pane="artists"]');
        if (p) p.innerHTML = leadArtistsHtml(leadDraft);
        const t = panel.querySelector('.ad-linetab[data-lead-tab="artists"]');
        const n = (leadDraft.artists || []).length;
        if (t) t.textContent = 'Artists' + (n ? ` (${n})` : '');
    };
    const contactsTabLabel = () => {
        const t = panel.querySelector('.ad-linetab[data-lead-tab="contacts"]');
        const n = leadContactCount(leadDraft);
        if (t) t.textContent = 'Contacts' + (n ? ` (${n})` : '');
    };

    // Save changes shows once something is edited
    const showSave = () => {
        const f = panel.querySelector('.inv-detail-foot');
        if (f) f.hidden = false;
    };
    panel.addEventListener('input', (e) => {
        const t = e.target;
        if (t.dataset.lf || t.dataset.lcI != null || t.dataset.soc || t.dataset.arI != null) showSave();
        if (t.dataset.arI != null) {
            const a = (leadDraft.artists || [])[Number(t.dataset.arI)];
            if (a) a[t.dataset.arF] = t.value;
            return;
        }
        if (t.dataset.soc) {
            leadDraft.socials = [...panel.querySelectorAll('[data-soc]')]
                .map((x) => x.value.trim())
                .filter(Boolean)
                .join(' ');
            return;
        }
        if (t.dataset.lcI != null) {
            const c = leadDraft.contacts[Number(t.dataset.lcI)];
            if (c) c[t.dataset.lcF] = t.value;
            return;
        }
        if (!t.dataset.lf) return;
        if (t.dataset.lf === 'estValue') leadDraft.estValueCents = toCents(t.value);
        else leadDraft[t.dataset.lf] = t.value;
        if (t.dataset.lf === 'contactName' || t.dataset.lf === 'phone' || t.dataset.lf === 'email') contactsTabLabel();
    });
    panel.addEventListener('change', (e) => {
        const t = e.target;
        if (t.dataset.lf) showSave();
        if (t.id === 'lead-photo-input') {
            uploadLeadPhoto(t.files && t.files[0]);
            t.value = '';
            return;
        }
        if (t.id === 'lead-file-input') {
            uploadLeadFiles(t.files);
            t.value = '';
            return;
        }
        if (t.dataset.lf === 'linkedQuoteId') {
            leadDraft.linkedQuoteId = t.value;
            const q = (state.quoteDocs || []).find((x) => x.id === t.value);
            leadDraft.linkedQuoteNumber = q ? q.number || '' : '';
            render();
        } else if (t.dataset.lf === 'type') {
            leadDraft.type = t.value;
        }
    });

    // keyboard: Enter / Space on a Fit bar sets it
    panel.addEventListener('keydown', (e) => {
        const row = e.target.closest('[data-ov-row]');
        if (row && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            row.click();
            return;
        }
        if (e.target.closest('.lead-ov-row.is-editing')) {
            if (e.key === 'Escape') document.getElementById('lead-cancel').click();
            else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
                e.preventDefault();
                document.getElementById('lead-save').click();
            }
            return;
        }
        const el = e.target.closest('.lead-fitr.is-edit [data-fit]');
        if (el && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            el.click();
        }
    });

    panel.addEventListener('click', (e) => {
        const fitBar = e.target.closest('.lead-fitr.is-edit [data-fit]');
        if (fitBar) {
            const n = Number(fitBar.getAttribute('data-fit'));
            if (state.openLeadId && state.openLeadId !== '__new__') {
                setLeadFit(state.openLeadId, n);
                return;
            }
            // a new lead: just the draft, saved with the lead
            leadDraft.rating = Math.round(leadDraft.rating || 0) === n ? n - 1 : n;
            const holder = fitBar.closest('.lead-fitr');
            if (holder) holder.outerHTML = leadFitRater(leadDraft.rating, true, '');
            return;
        }
        const arOpen = e.target.closest('[data-ar-open]');
        if (arOpen) {
            const i = Number(arOpen.getAttribute('data-ar-open'));
            state.leadArtistOpen = state.leadArtistOpen === i ? -1 : i;
            redrawArtists();
            return;
        }
        const ovRow = e.target.closest('[data-ov-row]');
        if (ovRow && !e.target.closest('a')) {
            state.leadOvRow = ovRow.getAttribute('data-ov-row');
            redrawOverview();
            showSave();
            const first = panel.querySelector('.lead-ov-row.is-editing .ad-input, .lead-ov-row.is-editing .ad-select');
            if (first) first.focus();
            return;
        }
        const tabBtn = e.target.closest('[data-lead-tab]');
        if (tabBtn) {
            showTab(tabBtn.getAttribute('data-lead-tab'));
            return;
        }
        const menu = panel.querySelector('.lead-more-menu');
        const act = e.target.closest('[data-lead-act]');
        if (!act || act.disabled) {
            if (menu) menu.classList.remove('is-open');
            return;
        }
        const what = act.getAttribute('data-lead-act');
        if (what !== 'more' && menu) menu.classList.remove('is-open');
        if (what === 'email') openLeadCompose();
        else if (what === 'addartist' || what === 'rmartist') {
            showSave();
            leadDraft.artists = Array.isArray(leadDraft.artists) ? leadDraft.artists : [];
            if (what === 'addartist') {
                leadDraft.artists.push({
                    name: '',
                    info: '',
                    following: '',
                    url: '',
                    image: '',
                    bio: '',
                    socials: '',
                    booking: '',
                    bookingEmail: '',
                    bookingPhone: ''
                });
                state.leadArtistOpen = leadDraft.artists.length - 1;
            } else {
                leadDraft.artists.splice(Number(act.getAttribute('data-i')), 1);
                state.leadArtistOpen = -1;
            }
            redrawArtists();
        } else if (what === 'ovall') {
            state.leadOvAll = true;
            redrawOverview();
        } else if (what === 'flag' || what === 'unflag')
            leadOutreachWrite(
                state.openLeadId,
                what === 'flag' ? { outreachFlag: true, flaggedAt: Date.now() } : { outreachFlag: false },
                what === 'flag' ? 'Flagged for outreach' : 'Not this one - outreach flag removed'
            ).then(() => render());
        else if (what === 'ics') leadIcsDownload(leadDraft, state.openLeadId);
        else if (what === 'won') {
            leadDraft.stage = 'won';
            saveLead(act);
        } else if (what === 'more') {
            if (menu) menu.classList.toggle('is-open');
        } else if (what === 'delete') deleteLead(act);
        else if (what === 'target') toggleLeadTarget();
        else if (what === 'rmfile') deleteLeadFile(act.getAttribute('data-path'));
        else if (what === 'addcontact' || what === 'rmcontact') {
            showSave();
            leadDraft.contacts = Array.isArray(leadDraft.contacts) ? leadDraft.contacts : [];
            if (what === 'addcontact') leadDraft.contacts.push({ name: '', role: '', phone: '', email: '' });
            else leadDraft.contacts.splice(Number(act.getAttribute('data-i')), 1);
            const list = panel.querySelector('#lead-oc-list');
            if (list) list.innerHTML = leadOtherContactsHtml(leadDraft);
            contactsTabLabel();
            if (what === 'addcontact') {
                const first = panel.querySelector('#lead-oc-list .lead-oc:last-child input');
                if (first) first.focus();
            }
        } else if (what === 'quote') {
            if (leadDraft.linkedQuoteId) {
                state.openLeadId = null;
                location.hash = '#/quoteDocs?q=' + leadDraft.linkedQuoteId;
            } else {
                createQuoteFromLead();
            }
        }
    });

    const save = document.getElementById('lead-save');
    if (save)
        save.addEventListener('click', () => {
            state.leadOvRow = '';
            saveLead(save);
        });
    // CANCEL: drop every unsaved edit, back to reading
    const cancel = document.getElementById('lead-cancel');
    if (cancel)
        cancel.addEventListener('click', () => {
            state.leadOvRow = '';
            leadDraft = leadFromDoc(doc);
            render();
        });
}

function leadClean(r) {
    const type = LEAD_TYPES[r.type] ? r.type : 'production';
    const s = (v, n) =>
        String(v == null ? '' : v)
            .trim()
            .slice(0, n);
    return {
        type,
        title: s(r.title, 160),
        contactName: s(r.contactName, 120),
        phone: s(r.phone, 40),
        email: s(r.email, 200),
        website: s(r.website, 300),
        socials: s(r.socials, 500),
        eventName: s(r.eventName, 200),
        eventDate: s(r.eventDate, 20),
        venue: s(r.venue, 160),
        town: s(r.town, 80),
        crowd: s(r.crowd, 80),
        source: LEAD_SOURCES[r.source] ? r.source : 'manual',
        sourceUrl: s(r.sourceUrl, 500),
        ticketUrl: s(r.ticketUrl, 500),
        budget: s(r.budget, 300),
        needs: s(r.needs, 500),
        rating: Math.max(0, Math.min(5, Math.round(r.rating || 0))),
        stage: LEAD_STAGES[r.stage] ? r.stage : 'new',
        linkedQuoteId: s(r.linkedQuoteId, 60),
        linkedQuoteNumber: s(r.linkedQuoteNumber, 40),
        lastContacted: s(r.lastContacted, 20),
        notes: s(r.notes, 6000),
        dateText: s(r.dateText, 120),
        category: s(r.category, 80),
        grokRating: GROK_PILL[r.grokRating] ? r.grokRating : '',
        winPct: s(r.winPct, 4),
        nextAction: s(r.nextAction, 1000),
        incumbent: s(r.incumbent, 1000),
        haul: s(r.haul, 120),
        whyFit: s(r.whyFit, 1000),
        decisionMaker: s(r.decisionMaker, 300),
        importBatch: s(r.importBatch, 60),
        estValueCents: Math.max(0, Math.round(Number(r.estValueCents) || 0)),
        followUp: /^\d{4}-\d{2}-\d{2}$/.test(s(r.followUp, 10)) ? s(r.followUp, 10) : '',
        target: !!r.target,
        organiser: s(r.organiser, 160),
        startTime: s(r.startTime, 120),
        imageUrl: /^https?:\/\//i.test(s(r.imageUrl, 1000)) ? s(r.imageUrl, 1000) : '',
        eoiDate: /^\d{4}-\d{2}-\d{2}$/.test(s(r.eoiDate, 10)) ? s(r.eoiDate, 10) : '',
        eoiNote: s(r.eoiNote, 300),
        recurrence: s(r.recurrence, 160),
        lastEdition: s(r.lastEdition, 400),
        summary: s(r.summary, 1000),
        liveMusic: s(r.liveMusic, 600),
        artists: (Array.isArray(r.artists) ? r.artists : [])
            .map((a) => ({
                name: s(a.name, 120),
                info: s(a.info, 200),
                following: s(a.following, 200),
                url: /^https?:\/\//i.test(s(a.url, 500)) ? s(a.url, 500) : '',
                image: /^https:\/\//i.test(s(a.image, 1000)) ? s(a.image, 1000) : '',
                bio: s(a.bio, 400),
                socials: s(a.socials, 600),
                booking: s(a.booking, 200),
                bookingEmail: s(a.bookingEmail, 200),
                bookingPhone: s(a.bookingPhone, 40)
            }))
            .filter((a) => a.name)
            .slice(0, 12),
        venueSetup: s(r.venueSetup, 200),
        power: ['mains', 'generator', 'unknown'].includes(r.power) ? r.power : '',
        km: String(r.km == null ? '' : r.km).trim() === '' ? '' : Math.max(0, Math.round(Number(r.km) || 0)),
        contacts: (Array.isArray(r.contacts) ? r.contacts : [])
            .map((c) => ({ name: s(c.name, 120), role: s(c.role, 80), phone: s(c.phone, 40), email: s(c.email, 200) }))
            .filter((c) => c.name || c.phone || c.email)
            .slice(0, 12),
        updatedAt: Date.now()
    };
}

/*  What changed, in words, for the History timeline. */
function leadChanges(prev, next) {
    if (!prev) return ['Lead added'];
    const out = [];
    const st = (x) => LEAD_STAGES[x || 'new'] || x;
    if ((prev.stage || 'new') !== next.stage) out.push(`Stage: ${st(prev.stage)} → ${st(next.stage)}`);
    if ((prev.followUp || '') !== next.followUp)
        out.push(next.followUp ? `Follow-up set for ${fmtLeadDate(next.followUp)}` : 'Follow-up cleared');
    if (Math.round(prev.rating || 0) !== next.rating) out.push(next.rating ? `Fit set to ${next.rating}/5` : 'Fit cleared');
    if ((prev.linkedQuoteId || '') !== next.linkedQuoteId && next.linkedQuoteId) out.push(`Quote ${next.linkedQuoteNumber || ''} linked`);
    const pc = (prev.contacts || []).length;
    if (pc !== next.contacts.length) out.push(next.contacts.length > pc ? 'Contact added' : 'Contact removed');
    if ((prev.email || '') !== next.email || (prev.phone || '') !== next.phone) out.push('Contact details updated');
    if ((prev.lastContacted || '') !== next.lastContacted && next.lastContacted)
        out.push(`Marked contacted on ${fmtLeadDate(next.lastContacted)}`);
    if ((prev.imageUrl || '') !== next.imageUrl) out.push(next.imageUrl ? 'Photo link updated' : 'Photo link removed');
    if ((prev.eoiDate || '') !== next.eoiDate && next.eoiDate) out.push(`Supplier deadline noted: ${fmtLeadDate(next.eoiDate)}`);
    return out;
}

async function saveLead(btn) {
    const msg = document.getElementById('lead-msg');
    const r = leadDraft;
    if (!String(r.title || '').trim() && !String(r.contactName || '').trim()) {
        setMsg(msg, 'Give it a name or a contact first.', 'is-bad');
        return;
    }
    const clean = leadClean(r);
    setMsg(msg, 'Saving…', '');
    if (btn) btn.disabled = true;
    try {
        const { collection, doc, setDoc, addDoc, arrayUnion } = fb.f;
        state.leads = state.leads || [];
        const isNew = state.openLeadId === '__new__';
        const prev = isNew ? null : state.leads.find((x) => x.id === state.openLeadId);
        if (!prev || (prev.imageUrl || '') !== clean.imageUrl) clean.imageBroken = false; // a new link gets a fresh chance
        const log = leadChanges(prev, clean).map((text, i) => ({ at: Date.now() + i, text }));
        if (isNew) {
            clean.createdAt = Date.now();
            clean.history = log;
            const ref = await addDoc(collection(fb.db, 'leads'), clean);
            state.openLeadId = ref.id;
            state.leads.push({ id: ref.id, ...clean });
            if (state.leadTab === 'details') state.leadTab = 'overview';
        } else {
            const id = state.openLeadId;
            const payload = { ...clean };
            if (log.length) payload.history = arrayUnion(...log);
            await setDoc(doc(fb.db, 'leads', id), payload, { merge: true });
            const cur = state.leads.find((x) => x.id === id);
            if (cur) {
                Object.assign(cur, clean);
                cur.history = [...(cur.history || []), ...log];
            } else state.leads.push({ id, ...clean, history: log });
        }
        setMsg(msg, 'Saved.', 'is-ok');
        render();
    } catch (err) {
        setMsg(msg, err.message || 'Could not save.', 'is-bad');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function deleteLead(btn) {
    if (!window.confirm('Delete this lead? This cannot be undone.')) return;
    const id = state.openLeadId;
    if (id === '__new__') {
        state.openLeadId = null;
        render();
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const { doc, deleteDoc } = fb.f;
        await deleteDoc(doc(fb.db, 'leads', id));
        state.leads = (state.leads || []).filter((x) => x.id !== id);
        state.openLeadId = null;
        render();
    } catch (err) {
        const msg = document.getElementById('lead-msg');
        setMsg(msg, err.message || 'Could not delete.', 'is-bad');
        if (btn) btn.disabled = false;
    }
}

/* ---- email composer: draft + send, never auto-send ---- */
/*  Council / civic events: an introduction that lists what we do. */
function leadCouncilEmail(r, who, ev) {
    return [
        `Hi ${who},`,
        '',
        `My name is Max from SoundzGood in North Queensland. I'm reaching out to introduce ourselves ahead of ${ev}.`,
        '',
        'We provide event production across the region, including:',
        '• Sound systems (PA) for stages, parks and street events',
        '• Lighting and staging',
        '• Large LED screens (live leaderboards, sponsors, video)',
        '• DJs and MCs',
        '• Crew and technicians, bump-in to bump-out',
        '',
        'You can see more of what we do here: www.soundzgood.com.au/services.html',
        '',
        'When you have some time, would love to discuss this further.',
        '',
        'Cheers,',
        'Max',
        'SoundzGood Whitsundays',
        'www.soundzgood.com.au'
    ].join('\n');
}

function openLeadCompose() {
    const r = leadDraft;
    const who = (r.contactName || '').trim().split(/\s+/)[0] || 'there';
    const ev = r.eventName || r.title || 'your event';
    // Scout's draft (asked for in Lead Rating) wins over the standard template
    const draft = ((state.leads || []).find((x) => x.id === state.openLeadId) || {}).outreachDraft;
    if (draft && String(draft.body || '').trim()) {
        state.leadCompose = {
            to: String(r.email || '').trim(), // blank is fine: a draft can be saved, Send checks the address
            subject: draft.subject || `SoundzGood Whitsundays — ${ev}`,
            body: draft.body,
            why: ((state.leads || []).find((x) => x.id === state.openLeadId) || {}).outreachWhy || '',
            leadId: state.openLeadId
        };
        render();
        return;
    }
    if (leadIsCouncil(r)) {
        state.leadCompose = {
            to: String(r.email || '').trim(), // blank is fine: a draft can be saved, Send checks the address
            subject: `SoundzGood — event production for ${ev}`,
            body: leadCouncilEmail(r, who, ev),
            leadId: state.openLeadId
        };
        render();
        return;
    }
    const subject = `SoundzGood Whitsundays — ${r.eventName || r.title || 'your event'}`;
    const body = `Hi ${who},

I'm Max from SoundzGood Whitsundays — we do sound, lighting, staging and DJ/entertainment for events around the Whitsundays and beyond.

I came across ${ev} and wanted to see whether you've got your audio/production sorted. We're local, reliable, and can put together a package to suit whatever you're planning.

If you'd like a quick quote or a chat, just reply here or give me a call.

Cheers,
Max
SoundzGood Whitsundays
www.soundzgood.com.au`;
    state.leadCompose = { to: String(r.email || '').trim(), subject, body, leadId: state.openLeadId };
    render();
}

function leadComposeHtml() {
    const c = state.leadCompose;
    return `
    <div class="lead-compose-back" id="lead-compose-back">
      <div class="lead-compose" role="dialog" aria-label="Email lead">
        <header class="lead-compose-head">
          <h3>Email lead</h3>
          <button type="button" class="inv-detail-close" id="lead-compose-close" aria-label="Close">&times;</button>
        </header>
        <div class="lead-compose-body">
          <label class="ad-field"><span>Why chase it <em class="lead-compose-opt">(note for Max)</em></span><input class="ad-input" id="lc-why" value="${attr(c.why || '')}" placeholder="One line: why this is a good job for us"></label>
          <label class="ad-field"><span>To</span><input class="ad-input" id="lc-to" value="${attr(c.to)}"></label>
          <label class="ad-field"><span>Subject</span><input class="ad-input" id="lc-subject" value="${attr(c.subject)}"></label>
          <label class="ad-field"><span>Message</span><textarea class="ad-input" id="lc-body" rows="12">${esc(c.body)}</textarea></label>
          <p class="lead-compose-note">Sends from bookings@soundzgood.com.au. Nothing goes out until you press Send. Save draft keeps it on the lead and puts it on the ⚑ Flagged list.</p>
        </div>
        <footer class="lead-compose-foot">
          <button type="button" class="ad-btn" id="lc-cancel">Cancel</button>
          <button type="button" class="ad-btn" id="lc-copy">Copy wording</button>
          <button type="button" class="ad-btn" id="lc-test" title="Send it to yourself first, to see how it looks">Send test to me</button>
          <button type="button" class="ad-btn" id="lc-save">Save draft</button>
          <button type="button" class="ad-btn ad-btn-primary" id="lc-send">Send email</button>
          <span class="ad-quote-msg" id="lc-msg"></span>
        </footer>
      </div>
    </div>`;
}

function wireLeadCompose() {
    const close = () => {
        state.leadCompose = null;
        render();
    };
    const x = document.getElementById('lead-compose-close');
    const cancel = document.getElementById('lc-cancel');
    const back = document.getElementById('lead-compose-back');
    if (x) x.addEventListener('click', close);
    if (cancel) cancel.addEventListener('click', close);
    if (back)
        back.addEventListener('click', (e) => {
            if (e.target === back) close();
        });

    // SAVE DRAFT: keep it on the lead and flag it for Max to check
    const saveDraft = document.getElementById('lc-save');
    if (saveDraft)
        saveDraft.addEventListener('click', async () => {
            const msg = document.getElementById('lc-msg');
            const v = (id, n) =>
                String((document.getElementById(id) || {}).value || '')
                    .trim()
                    .slice(0, n);
            const body = v('lc-body', 6000);
            if (!body) {
                setMsg(msg, 'Write the email first.', 'is-bad');
                return;
            }
            saveDraft.disabled = true;
            try {
                await leadOutreachWrite(
                    state.leadCompose.leadId,
                    {
                        outreachFlag: true,
                        flaggedAt: Date.now(),
                        outreachWhy: v('lc-why', 300),
                        outreachDraft: { subject: v('lc-subject', 200), body, at: Date.now() }
                    },
                    'Outreach draft saved - flagged for Max to check'
                );
                state.leadCompose = null;
                render();
                setMsg(document.getElementById('lead-msg'), 'Draft saved - on the ⚑ Flagged list.', 'is-ok');
            } catch (err) {
                setMsg(msg, (err && err.message) || 'Could not save.', 'is-bad');
                saveDraft.disabled = false;
            }
        });
    // COPY WORDING: to text it instead
    const copy = document.getElementById('lc-copy');
    if (copy)
        copy.addEventListener('click', async () => {
            const msg = document.getElementById('lc-msg');
            try {
                await navigator.clipboard.writeText(document.getElementById('lc-body').value || '');
                setMsg(msg, 'Copied - paste it into a text.', 'is-ok');
            } catch {
                setMsg(msg, 'Could not copy - select the text and copy it.', 'is-bad');
            }
        });
    // SEND TEST TO ME (Max, 4 Dec 2026): the email exactly as it will look, to the signed-in admin only -
    // marked [TEST], and the lead isn't touched (no leadId: not stamped contacted, stays flagged)
    const test = document.getElementById('lc-test');
    if (test)
        test.addEventListener('click', async () => {
            const msg = document.getElementById('lc-msg');
            const me = (fb.auth.currentUser && fb.auth.currentUser.email) || '';
            const subject = (document.getElementById('lc-subject').value || '').trim();
            const body = document.getElementById('lc-body').value || '';
            if (!me) return setMsg(msg, 'Sign in again to send a test.', 'is-bad');
            if (!subject || !body.trim()) return setMsg(msg, 'Add a subject and a message.', 'is-bad');
            test.disabled = true;
            setMsg(msg, 'Sending a test to ' + me + '…', '');
            try {
                await call('sendLeadEmail', { to: me, subject: '[TEST] ' + subject, body, leadId: '' });
                setMsg(msg, 'Test sent to ' + me + ' - nothing went to the club.', 'is-ok');
            } catch (err) {
                setMsg(msg, (err && err.message) || 'Could not send the test.', 'is-bad');
            } finally {
                test.disabled = false;
            }
        });

    const send = document.getElementById('lc-send');
    if (send)
        send.addEventListener('click', async () => {
            const to = (document.getElementById('lc-to').value || '').trim();
            const subject = (document.getElementById('lc-subject').value || '').trim();
            const body = document.getElementById('lc-body').value || '';
            const msg = document.getElementById('lc-msg');
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
                setMsg(msg, 'That email does not look right.', 'is-bad');
                return;
            }
            if (!subject || !body.trim()) {
                setMsg(msg, 'Add a subject and a message.', 'is-bad');
                return;
            }
            setMsg(msg, 'Sending…', '');
            send.disabled = true;
            try {
                await call('sendLeadEmail', { to, subject, body, leadId: state.leadCompose.leadId || '' });
                // record that we made contact: stamp the date and nudge the stage forward
                const today = new Date().toISOString().slice(0, 10);
                leadDraft.lastContacted = today;
                if (leadDraft.stage === 'new') leadDraft.stage = 'contacted';
                const id = state.leadCompose.leadId;
                if (id && id !== '__new__') {
                    const { doc, setDoc } = fb.f;
                    await setDoc(
                        doc(fb.db, 'leads', id),
                        // sent = off the Flagged list
                        {
                            lastContacted: today,
                            stage: leadDraft.stage,
                            outreachFlag: false,
                            outreachSentAt: Date.now(),
                            updatedAt: Date.now()
                        },
                        { merge: true }
                    );
                    const cur = (state.leads || []).find((x) => x.id === id);
                    if (cur) {
                        cur.lastContacted = today;
                        cur.stage = leadDraft.stage;
                        cur.outreachFlag = false;
                    }
                    await leadLog(id, `Outreach email sent to ${to} — “${subject}”`);
                }
                state.leadCompose = null;
                render();
                const m2 = document.getElementById('lead-msg');
                setMsg(m2, 'Email sent.', 'is-ok');
            } catch (err) {
                setMsg(msg, (err && err.message) || 'Could not send.', 'is-bad');
                send.disabled = false;
            }
        });
}
