/* ==========================================================================
   JOB BOARD  -  /job-board?t=<token>

   The crew's view of what's coming up. The admin draws its own "Next 30
   days" list in staff mode (no buttons, prices, invoices or phone numbers)
   and saves it to jobBoard/{token} whenever admin is open
   (js/admin/messages-dashboard.js, publishJobBoard). This page just reads
   that one doc - Firestore REST, no SDK - and shows it.
   ========================================================================== */

import { firebaseConfig } from './firebase-config.js?v=987';

const TOKEN = new URLSearchParams(location.search).get('t') || '';
const root = document.getElementById('jb-root');

async function load() {
    if (!/^[a-f0-9]{20,}$/.test(TOKEN)) throw new Error('bad link');
    const r = await fetch(
        'https://firestore.googleapis.com/v1/projects/' +
            firebaseConfig.projectId +
            '/databases/(default)/documents/jobBoard/' +
            TOKEN +
            '?key=' +
            firebaseConfig.apiKey
    );
    if (!r.ok) throw new Error('bad link');
    const f = (await r.json()).fields || {};
    return {
        html: (f.html && f.html.stringValue) || '',
        updatedAt: Number((f.updatedAt && (f.updatedAt.integerValue || f.updatedAt.doubleValue)) || 0)
    };
}

/* "Updated 2 hrs ago" - so the crew know how fresh it is */
function ago(t) {
    if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 2) return 'updated just now';
    if (m < 60) return 'updated ' + m + ' min ago';
    const h = Math.round(m / 60);
    if (h < 24) return 'updated ' + h + ' hr' + (h === 1 ? '' : 's') + ' ago';
    return 'updated ' + new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short' });
}

load()
    .then((d) => {
        document.getElementById('jb-updated').textContent = 'SoundzGood · the next 30 days' + (d.updatedAt ? ' · ' + ago(d.updatedAt) : '');
        // our own HTML, built and escaped by the admin; only admins can write it (firestore.rules)
        root.innerHTML = d.html || '<p class="db-empty">Nothing on in the next 30 days.</p>';
    })
    .catch(() => {
        root.innerHTML = '<p class="db-empty">This link isn’t working. Ask Max for the new Job Board link.</p>';
    });
