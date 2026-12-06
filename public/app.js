const state = {
  role: 'attendee',
  user: null,
  events: [],
  myTickets: [],
  currentEvent: null,
  currentSeats: [],
  currentWaitlist: [],
  selectedSeatLabels: [],
  previousView: 'attendee-home',
  authMode: 'login',
  priorityOffer: null,
  notifications: []
};

const formatBirr = (cents) => `${(cents / 100).toLocaleString()} ETB`;

function formatRemainingTime(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

function showView(viewName) {
  document.querySelectorAll('.page-view').forEach(v => v.classList.remove('active-view'));
  const target = document.getElementById(`view-${viewName}`);
  if (target) target.classList.add('active-view');

  const appHeader = document.getElementById('appHeader');
  if (viewName === 'landing') {
    appHeader.classList.add('hidden');
  } else {
    appHeader.classList.remove('hidden');
  }
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function drawQrMatrix(canvas, payload) {
  const ctx = canvas.getContext('2d');
  const size = 21;
  const cell = Math.floor(canvas.width / size);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let hash = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  ctx.fillStyle = '#231F20';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const isFinder = (r < 7 && c < 7) || (r < 7 && c >= size - 7) || (r >= size - 7 && c < 7);
      if (isFinder) {
        const border = r === 0 || r === 6 || c === 0 || c === 6 || r === size - 7 || r === size - 1 || c === size - 7 || c === size - 1;
        const inner = (r >= 2 && r <= 4 && c >= 2 && c <= 4) ||
                      (r >= 2 && r <= 4 && c >= size - 5 && c <= size - 3) ||
                      (r >= size - 5 && r <= size - 3 && c >= 2 && c <= 4);
        if (border || inner) ctx.fillRect(c * cell, r * cell, cell, cell);
      } else {
        hash = (hash * 1664525 + 1013904223) >>> 0;
        if ((hash & 1) === 1) ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
  }
}

function isBookingScanned(b) {
  return (
    Number(b.scanned) === 1 ||
    b.status === 'CHECKED_IN' ||
    b.status === 'SCANNED' ||
    Boolean(b.checked_in_at) ||
    Boolean(b.scanned_at)
  );
}

function upsertWaitlistNotification(offer, remainingMs) {
  if (!state.user || state.role !== 'attendee') return;
  const notifId = `waitlist_offer_${offer.eventId}_${offer.expiresAt}`;
  const timeText = formatRemainingTime(remainingMs);
  const message = `A cancelled seat opened up for "${offer.eventTitle}". Claim it before time runs out (${timeText}) per Terms & Conditions.`;

  const existing = state.notifications.find(n => n.id === notifId);
  if (existing) {
    existing.message = message;
  } else {
    state.notifications = state.notifications.filter(n => !n.id.startsWith(`waitlist_offer_${offer.eventId}_`));
    state.notifications.unshift({
      id: notifId,
      eventId: offer.eventId,
      title: 'You are #1 on the waitlist!',
      message,
      read: false
    });
  }
  renderNotifications();
}

function removeExpiredWaitlistNotifications(now) {
  const before = state.notifications.length;
  state.notifications = state.notifications.filter(n => {
    if (!n.id.startsWith('waitlist_offer_')) return true;
    if (!state.priorityOffer) return false;
    return state.priorityOffer.expiresAt > now;
  });
  if (state.notifications.length !== before) {
    renderNotifications();
  }
}

async function syncPublisherBookingNotifications() {
  if (!state.user || state.role !== 'publisher') return;

  const myEvents = state.events.filter(
    e => (e.publisher_email || '').toLowerCase() === state.user.email.toLowerCase()
  );

  for (const ev of myEvents) {
    try {
      const res = await fetch(
        `/api/bookings?eventId=${encodeURIComponent(ev.id)}&publisherEmail=${encodeURIComponent(state.user.email)}`
      );
      if (!res.ok) continue;
      const data = await res.json();
      const allEventBookings = data.bookings || [];
      const activeBookings = allEventBookings.filter(
        b => b.status === 'CONFIRMED' || isBookingScanned(b)
      );
      if (activeBookings.length === 0) continue;

      const seatLabels = activeBookings.map(b => b.seat_label);
      const seatList = seatLabels.join(', ');
      const notifId = `pub_booked_${ev.id}_${activeBookings.length}_${seatList}`;

      if (!state.notifications.some(n => n.id === notifId)) {
        state.notifications = state.notifications.filter(n => !n.id.startsWith(`pub_booked_${ev.id}_`));
        state.notifications.unshift({
          id: notifId,
          eventId: ev.id,
          title: `Bookings for ${ev.title}`,
          message: `${activeBookings.length} ticket(s) bought: ${seatList}.`,
          read: false
        });
      }
    } catch {}
  }

  renderNotifications();
}

function renderNotifications() {
  const badge = document.getElementById('notifBadgeCount');
  const list = document.getElementById('notificationsList');
  if (!badge || !list) return;

  if (!state.user || (state.role !== 'attendee' && state.role !== 'publisher')) {
    badge.classList.add('hidden');
    list.innerHTML = '<div class="notif-empty">Sign in to view notifications.</div>';
    return;
  }

  const unread = state.notifications.filter(n => !n.read).length;
  if (unread > 0) {
    badge.textContent = String(unread);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  if (state.notifications.length === 0) {
    list.innerHTML = state.role === 'publisher'
      ? '<div class="notif-empty">No tickets bought on your events yet.</div>'
      : '<div class="notif-empty">No cancelled-ticket opportunities right now.</div>';
    return;
  }

  list.innerHTML = state.notifications.map(n => `
    <div class="notif-item ${n.read ? '' : 'unread'}" data-notif-id="${n.id}">
      <strong>${n.title}</strong>
      <p>${n.message}</p>
      ${n.eventId && state.role === 'attendee'
        ? `<button type="button" class="btn btn-pink notif-action-btn" data-grab-event="${n.eventId}">Grab Ticket</button>`
        : ''}
    </div>
  `).join('');
}

async function checkPriorityOffers() {
  const banner = document.getElementById('waitlistPriorityBanner');
  if (!state.user || state.role !== 'attendee') {
    state.priorityOffer = null;
    banner.classList.add('hidden');
    renderNotifications();
    return;
  }

  const candidateEvents = state.events.length
    ? state.events
    : ((await (await fetch('/api/events')).json()).events || []);

  for (const ev of candidateEvents) {
    try {
      const res = await fetch(`/api/events/${ev.id}`);
      if (!res.ok) continue;
      const data = await res.json();
      const wl = data.waitlist || [];
      if (
        wl.length > 0 &&
        wl[0].user_email === state.user.email.toLowerCase() &&
        wl[0].offer_expires_at &&
        wl[0].offer_expires_at > Date.now()
      ) {
        state.priorityOffer = {
          eventId: ev.id,
          eventTitle: ev.title,
          expiresAt: wl[0].offer_expires_at
        };
        banner.classList.remove('hidden');
        upsertWaitlistNotification(state.priorityOffer, wl[0].offer_expires_at - Date.now());
        return;
      }
    } catch {}
  }

  state.priorityOffer = null;
  banner.classList.add('hidden');
  removeExpiredWaitlistNotifications(Date.now());
  renderNotifications();
}

setInterval(() => {
  const now = Date.now();
  const banner = document.getElementById('waitlistPriorityBanner');

  if (state.priorityOffer) {
    const rem = state.priorityOffer.expiresAt - now;
    if (rem <= 0) {
      state.priorityOffer = null;
      banner.classList.add('hidden');
      removeExpiredWaitlistNotifications(now);
      loadEvents();
    } else {
      document.getElementById('waitlistPriorityTitle').textContent = 'You are #1 in the waitlist queue!';
      document.getElementById('waitlistPriorityTimer').textContent =
        `Time left to book (${state.priorityOffer.eventTitle}) before it passes to the next person: ${formatRemainingTime(rem)}.`;
      upsertWaitlistNotification(state.priorityOffer, rem);
    }
  }

  const detailBanner = document.getElementById('detailWaitlistBanner');
  if (state.currentEvent && state.user && state.currentWaitlist.length > 0) {
    const first = state.currentWaitlist[0];
    if (first.user_email === state.user.email.toLowerCase() && first.offer_expires_at && first.offer_expires_at > now) {
      detailBanner.classList.remove('hidden');
      document.getElementById('detailWaitlistTitle').textContent = 'You are #1 in the waitlist queue!';
      document.getElementById('detailWaitlistTimer').textContent =
        `Time left to book before it passes to the next person: ${formatRemainingTime(first.offer_expires_at - now)}.`;
    } else {
      detailBanner.classList.add('hidden');
    }
  } else {
    detailBanner.classList.add('hidden');
  }
}, 1000);

async function loadEvents() {
  try {
    const res = await fetch('/api/events');
    if (!res.ok) return;
    const data = await res.json();
    state.events = data.events || [];
    renderPopularCarousel();
    renderEventsList();
    if (state.role === 'publisher') {
      renderPublisherEvents();
      await syncPublisherBookingNotifications();
    }
    await checkPriorityOffers();
  } catch (err) {
    console.error('Failed to load events:', err);
  }
}

function renderPopularCarousel() {
  const track = document.getElementById('popularCarouselTrack');
  const top5 = state.events
    .filter(ev => ev.seats_left > 0)
    .sort((a, b) => a.seats_left - b.seats_left || b.sold_count - a.sold_count)
    .slice(0, 5);

  track.innerHTML = top5.map(ev => `
    <article class="popular-card" data-open-event="${ev.id}">
      <span class="pill-badge">${ev.category} • ONLY ${ev.seats_left} LEFT</span>
      <h3>${ev.title}</h3>
      <p class="event-venue">${ev.venue}</p>
      <div class="event-bottom">
        <strong>From ${formatBirr(ev.base_price_cents)}</strong>
        <span class="status-tag status-low">Popular</span>
      </div>
    </article>
  `).join('');
}

function renderEventsList() {
  const query = document.getElementById('eventSearchInput').value.trim().toLowerCase();
  const sortBy = document.getElementById('eventSortSelect').value;

  let filtered = state.events.filter(ev =>
    ev.title.toLowerCase().includes(query) ||
    ev.venue.toLowerCase().includes(query) ||
    ev.category.toLowerCase().includes(query)
  );

  if (sortBy === 'price-asc') filtered.sort((a, b) => a.base_price_cents - b.base_price_cents);
  else if (sortBy === 'price-desc') filtered.sort((a, b) => b.base_price_cents - a.base_price_cents);
  else if (sortBy === 'date-asc') filtered.sort((a, b) => new Date(a.event_date) - new Date(b.event_date));
  else if (sortBy === 'seats-asc') filtered.sort((a, b) => a.seats_left - b.seats_left);
  else filtered.sort((a, b) => b.sold_count - a.sold_count);

  const grid = document.getElementById('eventsGrid');
  const notFound = document.getElementById('notFoundBanner');

  if (filtered.length === 0) {
    grid.innerHTML = '';
    notFound.classList.remove('hidden');
    return;
  }

  notFound.classList.add('hidden');
  grid.innerHTML = filtered.map(ev => {
    let badgeClass = 'status-open';
    let badgeText = `${ev.seats_left} seats left`;
    if (ev.seats_left === 0) {
      badgeClass = 'status-soldout';
      badgeText = 'Sold Out (Waitlist Open)';
    } else if (ev.seats_left <= 10) {
      badgeClass = 'status-low';
      badgeText = `Popular (${ev.seats_left} left)`;
    }

    return `
      <article class="event-card" data-open-event="${ev.id}">
        <div>
          <span class="pill-badge">${ev.category}</span>
          <h3>${ev.title}</h3>
          <p class="event-venue">${ev.venue}</p>
          <p class="event-venue">${new Date(ev.event_date).toLocaleDateString('en-ET', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</p>
        </div>
        <div class="event-bottom">
          <strong>From ${formatBirr(ev.base_price_cents)}</strong>
          <span class="status-tag ${badgeClass}">${badgeText}</span>
        </div>
      </article>
    `;
  }).join('');
}

async function openEventDetail(eventId) {
  const res = await fetch(`/api/events/${eventId}`);
  const data = await res.json();
  state.currentEvent = data.event;
  state.currentSeats = data.seats;
  state.currentWaitlist = data.waitlist || [];
  state.selectedSeatLabels = [];

  document.getElementById('detailCategory').textContent = data.event.category;
  document.getElementById('detailTitle').textContent = data.event.title;
  document.getElementById('detailMeta').textContent = `${data.event.venue} • ${new Date(data.event.event_date).toLocaleString()}`;
  document.getElementById('detailDesc').textContent = data.event.description;

  document.getElementById('legendVipPrice').textContent = formatBirr(data.event.vip_price_cents);
  document.getElementById('legendCenterPrice').textContent = formatBirr(data.event.center_price_cents);
  document.getElementById('legendBasePrice').textContent = formatBirr(data.event.base_price_cents);

  document.getElementById('issuedTicketsWrapper').classList.add('hidden');
  document.getElementById('bookingAlertBox').classList.add('hidden');
  document.getElementById('ticketQtyInput').value = 0;

  const openSeats = data.seats.filter(s => s.status === 'OPEN');
  const waitlistBtn = document.getElementById('joinWaitlistBtn');
  if (openSeats.length === 0) {
    waitlistBtn.classList.remove('hidden');
  } else {
    waitlistBtn.classList.add('hidden');
  }

  renderSeatMap();
  updateCheckoutSummary(true);
  showView('event-detail');
}

function renderSeatMap() {
  const container = document.getElementById('seatMapContainer');
  container.innerHTML = state.currentSeats.map(s => {
    const isSelected = state.selectedSeatLabels.includes(s.seat_label);
    let tierClass = '';
    if (s.tier.includes('VIP')) tierClass = 'vip-seat';
    else if (s.tier.includes('Center')) tierClass = 'center-seat';

    return `
      <button type="button"
        class="seat-btn ${tierClass} ${isSelected ? 'selected' : ''}"
        data-seat="${s.seat_label}"
        ${s.status === 'BOOKED' ? 'disabled' : ''}>
        ${s.seat_label}<br><small>${s.price_cents / 100} ETB</small>
      </button>
    `;
  }).join('');
}

function updateCheckoutSummary(syncQtyInput = true) {
  const selectedObjs = state.currentSeats.filter(s => state.selectedSeatLabels.includes(s.seat_label));
  const totalCents = selectedObjs.reduce((sum, s) => sum + s.price_cents, 0);
  document.getElementById('summarySeats').textContent = state.selectedSeatLabels.length ? state.selectedSeatLabels.join(', ') : 'None';
  document.getElementById('summaryTotal').textContent = formatBirr(totalCents);
  if (syncQtyInput) {
    document.getElementById('ticketQtyInput').value = state.selectedSeatLabels.length;
  }
}

function syncAuthRoleHints(role) {
  const hintBox = document.getElementById('roleDemoHintBox');
  const emailInput = document.getElementById('authEmail');
  const pwInput = document.getElementById('authPassword');

  if (role === 'staff') {
    hintBox.innerHTML = `
      <strong>Staff Demo Credentials:</strong><br />
      Type <code>staff1@g13.et</code> through <code>staff10@g13.et</code>.<br />
      Password is the email without <code>@g13.et</code> (e.g., <code>staff1</code>).
    `;
    emailInput.placeholder = 'e.g., staff1@g13.et';
    pwInput.placeholder = 'e.g., staff1';
  } else if (role === 'publisher') {
    hintBox.innerHTML = `
      <strong>Organizer Demo Credentials:</strong><br />
      Email: <code>organizer@g13.et</code> &bull; Password: <code>org123</code> (or sign up with any email).
    `;
    emailInput.placeholder = 'e.g., organizer@g13.et';
    pwInput.placeholder = 'e.g., org123';
  } else {
    hintBox.innerHTML = `
      <strong>Attendee Demo Credentials:</strong><br />
      Email: <code>guest@g13.et</code> &bull; Password: <code>guest123</code> (or sign up with any email).
    `;
    emailInput.placeholder = 'e.g., guest@g13.et';
    pwInput.placeholder = 'e.g., guest123';
  }
}

function applyRoleUI(role) {
  state.role = role;
  document.getElementById('activeRoleBadge').textContent = role.charAt(0).toUpperCase() + role.slice(1);
  document.getElementById('authRoleSelect').value = role;
  syncAuthRoleHints(role);

  const myTicketsBtn = document.getElementById('myTicketsNavBtn');
  const notifWrapper = document.getElementById('notifWrapper');
  if (role === 'attendee') {
    myTicketsBtn.classList.remove('hidden');
    if (notifWrapper) notifWrapper.classList.remove('hidden');
  } else if (role === 'publisher') {
    myTicketsBtn.classList.add('hidden');
    if (notifWrapper) notifWrapper.classList.remove('hidden');
  } else {
    myTicketsBtn.classList.add('hidden');
    if (notifWrapper) notifWrapper.classList.add('hidden');
    document.getElementById('notificationsPanel').classList.add('hidden');
  }

  updateUserHeader();

  if (role === 'attendee') {
    showView('attendee-home');
    checkPriorityOffers();
  } else if (role === 'publisher') {
    if (!state.user || state.user.role !== 'publisher') openAuthModal('login', 'publisher');
    renderPublisherEvents();
    syncPublisherBookingNotifications();
    showView('publisher');
  } else if (role === 'staff') {
    if (!state.user || state.user.role !== 'staff') openAuthModal('login', 'staff');
    showView('staff');
  }
  renderNotifications();
}

function openAuthModal(mode = 'login', forcedRole = null) {
  state.authMode = mode;
  const activeRole = forcedRole || state.role;
  document.getElementById('authRoleSelect').value = activeRole;
  syncAuthRoleHints(activeRole);

  document.getElementById('authErrorBox').classList.add('hidden');
  document.getElementById('tabLoginBtn').classList.toggle('active', mode === 'login');
  document.getElementById('tabSignupBtn').classList.toggle('active', mode === 'signup');
  document.getElementById('nameFieldGroup').classList.toggle('hidden', mode === 'login');
  document.getElementById('authSubmitBtn').textContent = mode === 'login' ? 'Log In' : 'Create Account';
  document.getElementById('authModal').classList.remove('hidden');
}

function updateUserHeader() {
  const loggedLabel = document.getElementById('loggedUserLabel');
  const openAuthBtn = document.getElementById('openAuthBtn');
  const logoutBtn = document.getElementById('logoutBtn');

  if (state.user) {
    loggedLabel.textContent = `${state.user.name}`;
    loggedLabel.classList.remove('hidden');
    openAuthBtn.classList.add('hidden');
    logoutBtn.classList.remove('hidden');
    if (state.user.role === 'attendee') {
      refreshMyTickets();
      checkPriorityOffers();
    } else if (state.user.role === 'publisher') {
      syncPublisherBookingNotifications();
    }
  } else {
    loggedLabel.classList.add('hidden');
    openAuthBtn.classList.remove('hidden');
    logoutBtn.classList.add('hidden');
    document.getElementById('myTicketCount').textContent = '0';
  }
  renderNotifications();
}

async function refreshMyTickets() {
  const container = document.getElementById('myTicketsList');
  if (!state.user) {
    state.myTickets = [];
    container.innerHTML = '<p class="muted-text">Sign in to view your purchased tickets, cancellations, and refund history.</p>';
    return;
  }
  const res = await fetch(`/api/bookings?email=${encodeURIComponent(state.user.email)}`);
  const data = await res.json();
  const list = data.bookings || [];
  state.myTickets = list;
  document.getElementById('myTicketCount').textContent = list.filter(b => b.status === 'CONFIRMED').length;

  if (list.length === 0) {
    container.innerHTML = '<p class="muted-text">No ticket transactions yet. Book an event to see your passes and refund history here.</p>';
    return;
  }

  const nowMs = Date.now();
  const upcoming = list.filter(b => new Date(b.event_date).getTime() >= nowMs);
  const past = list.filter(b => new Date(b.event_date).getTime() < nowMs);

  const renderBookingCard = (b) => {
    const scanned = isBookingScanned(b);
    const badgeLabel = scanned ? 'SCANNED / USED' : b.status;
    const badgeClass = b.status === 'CONFIRMED' && !scanned ? 'status-open' : 'status-soldout';
    const canRefund = b.status === 'CONFIRMED' && !scanned;

    return `
      <div class="pub-item">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong>${b.event_title} — Ticket ID: ${b.id}</strong>
          <span class="status-tag ${badgeClass}">${badgeLabel}</span>
        </div>
        <p class="event-venue">
          Date: <strong>${new Date(b.event_date).toLocaleString()}</strong> &bull; Owner: <strong>${b.user_name}</strong> &bull; Seat: <strong>${b.seat_label}</strong> &bull; Paid: ${formatBirr(b.amount_cents)}
          ${b.status === 'CANCELLED' ? ` &bull; Refunded: <strong>${formatBirr(b.refund_cents)}</strong>` : ''}
          ${scanned ? ' &bull; <strong>Already scanned at gate (refund unavailable)</strong>' : ''}
        </p>
        ${canRefund ? `<button type="button" class="btn btn-outline" style="margin-top:8px;" data-cancel-booking="${b.id}">Cancel &amp; Request Refund</button>` : ''}
      </div>
    `;
  };

  const upcomingHtml = upcoming.length
    ? upcoming.map(renderBookingCard).join('')
    : '<p class="muted-text">No upcoming bookings.</p>';

  const pastHtml = past.length
    ? past.map(renderBookingCard).join('')
    : '<p class="muted-text">No past bookings.</p>';

  container.innerHTML = `
    <div style="margin-bottom:20px;">
      <h3>Upcoming / Future Bookings (${upcoming.length})</h3>
      ${upcomingHtml}
    </div>
    <div>
      <h3>Past Bookings (${past.length})</h3>
      ${pastHtml}
    </div>
  `;
}

function renderPublisherEvents() {
  const container = document.getElementById('publisherEventsList');
  if (!state.user || state.user.role !== 'publisher') {
    container.innerHTML = '<p class="muted-text">Please sign in with an Organizer account to manage your events.</p>';
    return;
  }
  const mine = state.events.filter(e => e.publisher_email === state.user.email);
  if (mine.length === 0) {
    container.innerHTML = '<p class="muted-text">You have not published any events yet.</p>';
    return;
  }
  container.innerHTML = mine.map(ev => {
    const boughtCount = ev.sold_count ?? (ev.total_seats - ev.seats_left);
    return `
      <div class="pub-item">
        <strong>${ev.title}</strong> (${ev.category})
        <p class="event-venue">${ev.venue} &bull; Tickets Bought: <strong>${boughtCount}</strong> / ${ev.total_seats} (${ev.seats_left} open)</p>
        <p class="event-venue">VIP: ${formatBirr(ev.vip_price_cents)} &bull; Center: ${formatBirr(ev.center_price_cents)} &bull; Standard: ${formatBirr(ev.base_price_cents)}</p>
        <div class="pub-actions">
          <button type="button" class="btn btn-outline" data-edit-event="${ev.id}">Edit Event</button>
          <button type="button" class="btn btn-danger-outline" data-delete-event="${ev.id}">Delete Event</button>
        </div>
      </div>
    `;
  }).join('');
}

// --- Event Listeners ---
document.getElementById('notificationsNavBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  const panel = document.getElementById('notificationsPanel');
  panel.classList.toggle('hidden');
  if (!panel.classList.contains('hidden')) {
    if (state.role === 'publisher') syncPublisherBookingNotifications();
    else renderNotifications();
  }
});

document.getElementById('markAllNotifsReadBtn').addEventListener('click', () => {
  state.notifications.forEach(n => { n.read = true; });
  renderNotifications();
});

document.getElementById('notificationsList').addEventListener('click', (e) => {
  const item = e.target.closest('[data-notif-id]');
  if (item) {
    const id = item.getAttribute('data-notif-id');
    const found = state.notifications.find(n => n.id === id);
    if (found) found.read = true;
  }
  const grabBtn = e.target.closest('[data-grab-event]');
  if (grabBtn) {
    document.getElementById('notificationsPanel').classList.add('hidden');
    openEventDetail(grabBtn.getAttribute('data-grab-event'));
  }
  renderNotifications();
});

document.addEventListener('click', (e) => {
  const wrapper = document.getElementById('notifWrapper');
  const panel = document.getElementById('notificationsPanel');
  if (wrapper && panel && !wrapper.contains(e.target)) {
    panel.classList.add('hidden');
  }
});

document.getElementById('landingGetStartedBtn').addEventListener('click', (e) => {
  e.preventDefault();
  document.getElementById('roleModal').classList.remove('hidden');
});

document.getElementById('closeRoleModalBtn').addEventListener('click', () => {
  document.getElementById('roleModal').classList.add('hidden');
  applyRoleUI('attendee');
});

document.querySelectorAll('[data-choose-role]').forEach(btn => {
  btn.addEventListener('click', () => {
    const role = btn.getAttribute('data-choose-role');
    document.getElementById('roleModal').classList.add('hidden');
    applyRoleUI(role);
  });
});

document.getElementById('logoHomeBtn').addEventListener('click', () => {
  if (state.role === 'publisher') showView('publisher');
  else if (state.role === 'staff') showView('staff');
  else showView('attendee-home');
});

document.getElementById('openAuthBtn').addEventListener('click', () => openAuthModal('login', state.role));
document.getElementById('closeAuthModalBtn').addEventListener('click', () => document.getElementById('authModal').classList.add('hidden'));
document.getElementById('tabLoginBtn').addEventListener('click', () => openAuthModal('login', document.getElementById('authRoleSelect').value));
document.getElementById('tabSignupBtn').addEventListener('click', () => openAuthModal('signup', document.getElementById('authRoleSelect').value));
document.getElementById('clearAuthErrorBtn').addEventListener('click', () => document.getElementById('authErrorBox').classList.add('hidden'));

document.getElementById('authRoleSelect').addEventListener('change', (e) => {
  syncAuthRoleHints(e.target.value);
  document.getElementById('authErrorBox').classList.add('hidden');
});

document.getElementById('logoutBtn').addEventListener('click', () => {
  state.user = null;
  state.role = 'attendee';
  state.priorityOffer = null;
  state.notifications = [];
  document.getElementById('notificationsPanel').classList.add('hidden');
  updateUserHeader();
  showView('landing');
});

document.getElementById('authForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const chosenRole = document.getElementById('authRoleSelect').value;
  const name = document.getElementById('authName').value;
  const email = document.getElementById('authEmail').value;
  const password = document.getElementById('authPassword').value;
  const endpoint = state.authMode === 'signup' ? '/api/auth/signup' : '/api/auth/login';

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password, role: chosenRole, expectedRole: chosenRole })
  });
  const data = await res.json();

  if (!res.ok) {
    document.getElementById('authErrorText').textContent = data.error;
    document.getElementById('authErrorBox').classList.remove('hidden');
    return;
  }

  state.user = data.user;
  document.getElementById('authModal').classList.add('hidden');
  updateUserHeader();
  applyRoleUI(data.user.role);
});

document.getElementById('claimPrioritySeatBtn').addEventListener('click', () => {
  if (state.priorityOffer) openEventDetail(state.priorityOffer.eventId);
});

document.getElementById('carouselLeftBtn').addEventListener('click', () => {
  document.getElementById('popularCarouselTrack').scrollBy({ left: -300, behavior: 'smooth' });
});
document.getElementById('carouselRightBtn').addEventListener('click', () => {
  document.getElementById('popularCarouselTrack').scrollBy({ left: 300, behavior: 'smooth' });
});
document.getElementById('eventSearchInput').addEventListener('input', renderEventsList);
document.getElementById('eventSortSelect').addEventListener('change', renderEventsList);

document.body.addEventListener('click', (e) => {
  const card = e.target.closest('[data-open-event]');
  if (card && !e.target.closest('[data-notif-id]')) {
    openEventDetail(card.getAttribute('data-open-event'));
  }
});

document.getElementById('seatMapContainer').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-seat]');
  if (!btn || btn.disabled) return;
  const label = btn.getAttribute('data-seat');
  if (state.selectedSeatLabels.includes(label)) {
    state.selectedSeatLabels = state.selectedSeatLabels.filter(s => s !== label);
  } else {
    state.selectedSeatLabels.push(label);
  }
  renderSeatMap();
  updateCheckoutSummary(true);
});

document.getElementById('ticketQtyInput').addEventListener('input', (e) => {
  const qty = Math.max(0, parseInt(e.target.value, 10) || 0);
  if (qty === 0) {
    state.selectedSeatLabels = [];
    renderSeatMap();
    updateCheckoutSummary(false);
    return;
  }

  const openSeats = state.currentSeats.filter(s => s.status === 'OPEN');
  const shuffled = [...openSeats].sort(() => Math.random() - 0.5);
  state.selectedSeatLabels = shuffled.slice(0, qty).map(s => s.seat_label);
  renderSeatMap();
  updateCheckoutSummary(false);
});

document.getElementById('backFromDetailBtn').addEventListener('click', () => showView('attendee-home'));
document.getElementById('openTermsFromCheckoutBtn').addEventListener('click', () => {
  state.previousView = 'event-detail';
  showView('terms');
});
document.getElementById('footerTermsLink').addEventListener('click', () => {
  state.previousView = 'attendee-home';
  showView('terms');
});
document.getElementById('backFromTermsBtn').addEventListener('click', () => showView(state.previousView));
document.getElementById('myTicketsNavBtn').addEventListener('click', () => {
  refreshMyTickets();
  showView('my-tickets');
});
document.getElementById('footerMyTicketsLink').addEventListener('click', () => {
  refreshMyTickets();
  showView('my-tickets');
});
document.getElementById('backFromTicketsBtn').addEventListener('click', () => showView('attendee-home'));
document.getElementById('footerHomeLink').addEventListener('click', () => showView('landing'));
document.getElementById('footerEventsLink').addEventListener('click', () => {
  showView('attendee-home');
  document.getElementById('all-events-anchor').scrollIntoView({ behavior: 'smooth' });
});

document.getElementById('closeBookingAlertBtn').addEventListener('click', () => {
  document.getElementById('bookingAlertBox').classList.add('hidden');
});

document.getElementById('confirmPayBtn').addEventListener('click', async () => {
  const alertBox = document.getElementById('bookingAlertBox');
  const alertText = document.getElementById('bookingAlertText');

  if (!state.user) {
    openAuthModal('login', 'attendee');
    return;
  }
  if (!document.getElementById('agreeTermsCheckbox').checked) {
    alertText.textContent = 'Please agree to the Terms and Conditions before paying.';
    alertBox.classList.remove('hidden');
    return;
  }
  if (state.selectedSeatLabels.length === 0) {
    alertText.textContent = 'Please select at least one seat or enter a ticket quantity greater than 0.';
    alertBox.classList.remove('hidden');
    return;
  }

  const res = await fetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: state.currentEvent.id,
      userEmail: state.user.email,
      userName: state.user.name,
      seatLabels: state.selectedSeatLabels,
      agreedTerms: true
    })
  });
  const data = await res.json();

  if (!res.ok) {
    alertText.textContent = data.error;
    alertBox.classList.remove('hidden');
    return;
  }

  alertBox.classList.add('hidden');
  const wrapper = document.getElementById('issuedTicketsWrapper');
  const listEl = document.getElementById('issuedTicketsList');

  listEl.innerHTML = data.bookings.map(bk => `
    <div class="ticket-receipt">
      <div class="ticket-body">
        <div>
          <small>TICKET ID</small>
          <h3>${bk.id}</h3>
          <p>${state.currentEvent.title}</p>
          <p>Seat: <strong>${bk.seat_label}</strong> (${formatBirr(bk.amount_cents)})</p>
          <p>Owner: <strong>${bk.user_name}</strong></p>
        </div>
        <div class="qr-box">
          <canvas id="qr-${bk.id}" width="112" height="112"></canvas>
          <small>Scan or enter ID</small>
        </div>
      </div>
    </div>
  `).join('');

  wrapper.classList.remove('hidden');
  for (const bk of data.bookings) {
    const c = document.getElementById(`qr-${bk.id}`);
    if (c) drawQrMatrix(c, `${bk.id}|${bk.event_id}|${bk.qr_signature}`);
  }

  await loadEvents();
  const updatedEv = await (await fetch(`/api/events/${state.currentEvent.id}`)).json();
  state.currentSeats = updatedEv.seats;
  state.currentWaitlist = updatedEv.waitlist || [];
  state.selectedSeatLabels = [];
  renderSeatMap();
  updateCheckoutSummary(true);
  refreshMyTickets();
});

document.getElementById('joinWaitlistBtn').addEventListener('click', async () => {
  if (!state.user) return openAuthModal('login', 'attendee');
  const res = await fetch('/api/waitlist', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ eventId: state.currentEvent.id, userEmail: state.user.email })
  });
  const data = await res.json();
  const updated = await (await fetch(`/api/events/${state.currentEvent.id}`)).json();
  state.currentWaitlist = updated.waitlist || [];
  document.getElementById('bookingAlertText').textContent = data.message || data.error;
  document.getElementById('bookingAlertBox').classList.remove('hidden');
});

document.getElementById('myTicketsList').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-cancel-booking]');
  if (!btn) return;
  const bookingId = btn.getAttribute('data-cancel-booking');
  const bookingObj = state.myTickets?.find(x => String(x.id) === String(bookingId));
  if (bookingObj && isBookingScanned(bookingObj)) {
    const notice = document.getElementById('refundNoticeBox');
    notice.textContent = 'This ticket has already been scanned at the gate and cannot be refunded.';
    notice.classList.remove('hidden');
    return;
  }

  const res = await fetch('/api/bookings/cancel', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, userEmail: state.user.email })
  });
  const data = await res.json();
  const notice = document.getElementById('refundNoticeBox');
  notice.textContent = res.ok
    ? `Cancelled! Refund issued: ${formatBirr(data.refundCents)} (${data.policyNote}) Seat released to next waitlist user.`
    : data.error;
  notice.classList.remove('hidden');
  await loadEvents();
  refreshMyTickets();
});

document.getElementById('closePubAlertBtn').addEventListener('click', () => {
  document.getElementById('pubAlertBox').classList.add('hidden');
});

document.getElementById('publisherEventForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!state.user || state.user.role !== 'publisher') return openAuthModal('login', 'publisher');

  const pubAlert = document.getElementById('pubAlertBox');
  const pubAlertText = document.getElementById('pubAlertText');

  const payload = {
    id: document.getElementById('editEventId').value || null,
    publisherEmail: state.user.email,
    title: document.getElementById('pubTitle').value,
    category: document.getElementById('pubCategory').value,
    venue: document.getElementById('pubVenue').value,
    eventDate: document.getElementById('pubDate').value,
    vipPriceBirr: document.getElementById('pubVipPrice').value,
    centerPriceBirr: document.getElementById('pubCenterPrice').value,
    basePriceBirr: document.getElementById('pubPrice').value,
    totalSeats: document.getElementById('pubSeats').value,
    description: document.getElementById('pubDesc').value
  };

  const res = await fetch('/api/publisher/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json();

  if (!res.ok) {
    pubAlertText.textContent = data.error || 'Please fill in every required field.';
    pubAlert.classList.remove('hidden');
    return;
  }

  pubAlert.classList.add('hidden');
  document.getElementById('publisherEventForm').reset();
  document.getElementById('editEventId').value = '';
  document.getElementById('pubSeatsGroup').classList.remove('hidden');
  document.getElementById('pubFormHeading').textContent = 'Publish a New Addis Ababa Event';
  document.getElementById('pubSubmitBtn').textContent = 'Publish & Share Event';
  document.getElementById('pubCancelEditBtn').classList.add('hidden');
  await loadEvents();
});

document.getElementById('pubCancelEditBtn').addEventListener('click', () => {
  document.getElementById('pubAlertBox').classList.add('hidden');
  document.getElementById('publisherEventForm').reset();
  document.getElementById('editEventId').value = '';
  document.getElementById('pubSeatsGroup').classList.remove('hidden');
  document.getElementById('pubFormHeading').textContent = 'Publish a New Addis Ababa Event';
  document.getElementById('pubSubmitBtn').textContent = 'Publish & Share Event';
  document.getElementById('pubCancelEditBtn').classList.add('hidden');
});

document.getElementById('publisherEventsList').addEventListener('click', async (e) => {
  const editBtn = e.target.closest('[data-edit-event]');
  if (editBtn) {
    const ev = state.events.find(x => x.id === editBtn.getAttribute('data-edit-event'));
    if (!ev) return;

    document.getElementById('pubAlertBox').classList.add('hidden');
    document.getElementById('editEventId').value = ev.id;
    document.getElementById('pubTitle').value = ev.title;
    document.getElementById('pubCategory').value = ev.category;
    document.getElementById('pubVenue').value = ev.venue;
    document.getElementById('pubDate').value = ev.event_date.slice(0, 16);
    document.getElementById('pubVipPrice').value = ev.vip_price_cents / 100;
    document.getElementById('pubCenterPrice').value = ev.center_price_cents / 100;
    document.getElementById('pubPrice').value = ev.base_price_cents / 100;
    document.getElementById('pubSeats').value = ev.total_seats;
    document.getElementById('pubSeatsGroup').classList.add('hidden');
    document.getElementById('pubDesc').value = ev.description;

    document.getElementById('pubFormHeading').textContent = `Editing: ${ev.title}`;
    document.getElementById('pubSubmitBtn').textContent = 'Save Changes';
    document.getElementById('pubCancelEditBtn').classList.remove('hidden');
    return;
  }

  const delBtn = e.target.closest('[data-delete-event]');
  if (delBtn && state.user) {
    const eventId = delBtn.getAttribute('data-delete-event');
    const res = await fetch(`/api/publisher/events/${encodeURIComponent(eventId)}?email=${encodeURIComponent(state.user.email)}`, {
      method: 'DELETE'
    });
    if (res.ok) {
      await loadEvents();
    }
  }
});

const staffInput = document.getElementById('staffCodeInput');
const staffBanner = document.getElementById('staffResultBanner');

staffInput.addEventListener('input', () => {
  if (staffInput.value.trim() === '') {
    staffBanner.classList.add('hidden');
  }
});

document.getElementById('closeStaffResultBtn').addEventListener('click', () => {
  staffBanner.classList.add('hidden');
});

document.getElementById('staffVerifyBtn').addEventListener('click', async () => {
  if (!state.user || state.user.role !== 'staff') return openAuthModal('login', 'staff');
  const code = staffInput.value.trim();
  if (!code) return;

  const res = await fetch('/api/staff/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, staffEmail: state.user.email })
  });
  const data = await res.json();

  staffBanner.classList.remove('hidden', 'verified', 'denied');
  if (data.valid) {
    staffBanner.classList.add('verified');
    document.getElementById('staffResultTitle').textContent = 'Verified';
    document.getElementById('staffResultDetails').textContent =
      `Event: ${data.booking.event_title} | Owner: ${data.booking.user_name} | Seat: ${data.booking.seat_label}`;
  } else {
    staffBanner.classList.add('denied');
    document.getElementById('staffResultTitle').textContent = data.message || 'Denied, ticket has already been scanned';
    document.getElementById('staffResultDetails').textContent = data.booking
      ? `Ticket ${data.booking.id} (${data.booking.user_name}) was already checked in.`
      : 'Check the Ticket ID and try again.';
  }
});

loadEvents();

async function syncLiveSeatAndWaitlistState() {
  if (document.hidden) return;

  const activeView = document.querySelector('.page-view.active-view');
  const activeId = activeView ? activeView.id : '';

  try {
    const res = await fetch('/api/events');
    if (res.ok) {
      const data = await res.json();
      state.events = data.events || [];
      if (activeId === 'view-attendee-home') {
        renderPopularCarousel();
        renderEventsList();
      } else if (activeId === 'view-publisher') {
        renderPublisherEvents();
      }
    }

    if (activeId === 'view-event-detail' && state.currentEvent) {
      const evRes = await fetch(`/api/events/${state.currentEvent.id}`);
      if (evRes.ok) {
        const evData = await evRes.json();
        const bookedSet = new Set(state.currentSeats.filter(s => s.status === 'BOOKED').map(s => s.seat_label));
        const newlyBooked = (evData.seats || []).filter(s => s.status === 'BOOKED' && !bookedSet.has(s.seat_label)).map(s => s.seat_label);

        state.currentEvent = evData.event;
        state.currentSeats = evData.seats || [];
        state.currentWaitlist = evData.waitlist || [];

        if (newlyBooked.length > 0) {
          state.selectedSeatLabels = state.selectedSeatLabels.filter(lbl => !newlyBooked.includes(lbl));
          updateCheckoutSummary(true);
        }

        const openSeats = state.currentSeats.filter(s => s.status === 'OPEN');
        const waitlistBtn = document.getElementById('joinWaitlistBtn');
        if (openSeats.length === 0) waitlistBtn.classList.remove('hidden');
        else waitlistBtn.classList.add('hidden');

        renderSeatMap();
      }
    }

    if (state.user && state.role === 'attendee') {
      await checkPriorityOffers();
    } else if (state.user && state.role === 'publisher') {
      await syncPublisherBookingNotifications();
    }
  } catch (err) {
    console.error('Live sync failed:', err);
  }
}

setInterval(syncLiveSeatAndWaitlistState, 4000);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    syncLiveSeatAndWaitlistState();
  }
});