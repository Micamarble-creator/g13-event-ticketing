import crypto from 'node:crypto';
import { db, buildSeatLayout } from '../db/index.js';
import { HMAC_SECRET } from '../config/env.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { readBody, sendJson } from '../http/helpers.js';

function signTicket(bookingId, eventId, userEmail) {
  return crypto
    .createHmac('sha256', HMAC_SECRET)
    .update(`${bookingId}|${eventId}|${userEmail}`)
    .digest('hex')
    .slice(0, 16)
    .toUpperCase();
}

function isValidStaffEmail(email) {
  return /^staff([1-9]|10)@g13\.et$/i.test(email.trim());
}

function computeOfferDurationMs(eventIso) {
  const hoursUntilEvent = (new Date(eventIso).getTime() - Date.now()) / (1000 * 60 * 60);
  if (hoursUntilEvent >= 168) return 5 * 60 * 1000;
  if (hoursUntilEvent >= 24) return 3 * 60 * 1000;
  return 2 * 60 * 1000;
}

function syncWaitlistForEvent(eventId) {
  const now = Date.now();
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!event) return;

  db.prepare('DELETE FROM waitlist WHERE event_id = ? AND offer_expires_at IS NOT NULL AND offer_expires_at <= ?').run(eventId, now);

  const openCount = db.prepare("SELECT COUNT(*) AS c FROM seats WHERE event_id = ? AND status = 'OPEN'").get(eventId).c;
  if (openCount <= 0) return;

  const first = db.prepare('SELECT * FROM waitlist WHERE event_id = ? ORDER BY joined_at ASC LIMIT 1').get(eventId);
  if (first && !first.offer_expires_at) {
    const expiresAt = now + computeOfferDurationMs(event.event_date);
    db.prepare('UPDATE waitlist SET offer_expires_at = ? WHERE id = ?').run(expiresAt, first.id);
  }
}

export async function handleApiRoute(req, res, url, pathname) {
  if (req.method === 'GET' && pathname === '/health') {
    return sendJson(res, 200, { ok: true, service: 'G-13 Ticketing API', timestamp: new Date().toISOString() });
  }

  if (req.method === 'POST' && pathname === '/api/auth/signup') {
    const { name, email, password, role } = await readBody(req);
    if (!email || !email.trim()) return sendJson(res, 400, { field: 'email', error: 'Please enter an email address.' });
    if (!password || !password.trim()) return sendJson(res, 400, { field: 'password', error: 'Please enter a password.' });

    const cleanEmail = email.trim().toLowerCase();
    const chosenRole = ['attendee', 'publisher', 'staff'].includes(role) ? role : 'attendee';

    if (chosenRole === 'staff') {
      if (!isValidStaffEmail(cleanEmail)) {
        return sendJson(res, 403, { field: 'email', error: 'Staff emails must be staff1@g13.et through staff10@g13.et.' });
      }
      const expectedPw = cleanEmail.split('@')[0];
      if (password !== expectedPw) {
        return sendJson(res, 400, { field: 'password', error: `For ${cleanEmail}, password must be "${expectedPw}".` });
      }
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) return sendJson(res, 409, { field: 'email', error: 'This account is already made. Please log in instead.' });

    const displayName = (name && name.trim()) || cleanEmail.split('@')[0];
    db.prepare('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)').run(
      displayName, cleanEmail, hashPassword(password), chosenRole
    );
    return sendJson(res, 201, { user: { name: displayName, email: cleanEmail, role: chosenRole } });
  }

  if (req.method === 'POST' && pathname === '/api/auth/login') {
    const { email, password, expectedRole } = await readBody(req);
    if (!email || !email.trim()) return sendJson(res, 400, { field: 'email', error: 'Please enter an email address.' });
    if (!password || !password.trim()) return sendJson(res, 400, { field: 'password', error: 'Please enter a password.' });

    const cleanEmail = email.trim().toLowerCase();
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    if (!user || !verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { field: 'password', error: 'Invalid email or password.' });
    }
    if (expectedRole && user.role !== expectedRole) {
      return sendJson(res, 403, { field: 'email', error: `This email belongs to "${user.role}", not "${expectedRole}".` });
    }
    return sendJson(res, 200, { user: { name: user.name, email: user.email, role: user.role } });
  }

  if (req.method === 'GET' && pathname === '/api/events') {
    const events = db.prepare('SELECT * FROM events WHERE published = 1 ORDER BY rowid ASC').all();
    const seatStats = db.prepare(`
      SELECT event_id,
             COUNT(*) AS total,
             SUM(CASE WHEN status = 'OPEN' THEN 1 ELSE 0 END) AS seats_left
      FROM seats GROUP BY event_id
    `).all();
    const statMap = new Map(seatStats.map(s => [s.event_id, s]));

    const enriched = events.map(ev => {
      const st = statMap.get(ev.id) || { total: ev.total_seats, seats_left: 0 };
      return { ...ev, seats_left: st.seats_left, sold_count: st.total - st.seats_left };
    });
    return sendJson(res, 200, { events: enriched });
  }

  if (req.method === 'GET' && pathname.startsWith('/api/events/')) {
    const eventId = pathname.split('/')[3];
    const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
    if (!event) return sendJson(res, 404, { error: 'Event not found' });

    syncWaitlistForEvent(eventId);
    const seats = db.prepare('SELECT id, seat_label, tier, price_cents, status FROM seats WHERE event_id = ?').all(eventId);
    const waitlist = db.prepare('SELECT user_email, joined_at, offer_expires_at FROM waitlist WHERE event_id = ? ORDER BY joined_at ASC').all(eventId);
    return sendJson(res, 200, { event, seats, waitlist });
  }

  if (req.method === 'POST' && pathname === '/api/bookings') {
    const { eventId, userEmail, userName, seatLabels, agreedTerms } = await readBody(req);
    if (!userEmail) return sendJson(res, 401, { error: 'You must be signed in to complete payment.' });
    if (!agreedTerms) return sendJson(res, 400, { error: 'You must agree to the Terms and Conditions before paying.' });
    if (!Array.isArray(seatLabels) || seatLabels.length === 0) {
      return sendJson(res, 400, { error: 'Select at least one seat or enter a quantity greater than 0.' });
    }

    try {
      db.exec('BEGIN IMMEDIATE TRANSACTION');
      syncWaitlistForEvent(eventId);

      const cleanEmail = userEmail.toLowerCase();
      const firstInQueue = db.prepare('SELECT * FROM waitlist WHERE event_id = ? ORDER BY joined_at ASC LIMIT 1').get(eventId);
      if (firstInQueue && firstInQueue.offer_expires_at && firstInQueue.offer_expires_at > Date.now() && firstInQueue.user_email !== cleanEmail) {
        db.exec('ROLLBACK');
        return sendJson(res, 409, { error: 'This released seat is currently on a priority timer for the #1 person in the waitlist queue.' });
      }

      const seats = [];
      for (const label of seatLabels) {
        const seat = db.prepare('SELECT * FROM seats WHERE event_id = ? AND seat_label = ?').get(eventId, label);
        if (!seat || seat.status !== 'OPEN') {
          db.exec('ROLLBACK');
          return sendJson(res, 409, { error: `Seat ${label} is already taken! Another buyer booked it first.` });
        }
        seats.push(seat);
      }

      const ownerDisplay = (userName && userName.trim()) || cleanEmail.split('@')[0];
      const updateSeat = db.prepare("UPDATE seats SET status = 'BOOKED', owner_email = ?, booking_id = ? WHERE id = ? AND status = 'OPEN'");
      const insertBooking = db.prepare(`
        INSERT INTO bookings (id, event_id, user_email, user_name, seat_label, amount_cents, refund_cents, status, qr_signature, scanned, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, 'CONFIRMED', ?, 0, ?)
      `);

      const issuedBookings = [];
      const nowIso = new Date().toISOString();

      for (const s of seats) {
        const ticketId = 'G13-' + crypto.randomBytes(3).toString('hex').toUpperCase();
        const info = updateSeat.run(cleanEmail, ticketId, s.id);
        if (info.changes === 0) {
          db.exec('ROLLBACK');
          return sendJson(res, 409, { error: 'Seat is already taken!' });
        }
        const sig = signTicket(ticketId, eventId, cleanEmail);
        insertBooking.run(ticketId, eventId, cleanEmail, ownerDisplay, s.seat_label, s.price_cents, sig, nowIso);
        issuedBookings.push(db.prepare('SELECT * FROM bookings WHERE id = ?').get(ticketId));
      }

      db.prepare('DELETE FROM waitlist WHERE event_id = ? AND user_email = ?').run(eventId, cleanEmail);
      syncWaitlistForEvent(eventId);
      db.exec('COMMIT');

      return sendJson(res, 201, { bookings: issuedBookings });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/waitlist') {
    const { eventId, userEmail } = await readBody(req);
    if (!userEmail) return sendJson(res, 401, { error: 'Sign in first to join the waitlist.' });
    const cleanEmail = userEmail.toLowerCase();
    db.prepare('INSERT OR IGNORE INTO waitlist (event_id, user_email, joined_at) VALUES (?, ?, ?)').run(eventId, cleanEmail, Date.now());
    syncWaitlistForEvent(eventId);
    const pos = db.prepare('SELECT COUNT(*) AS p FROM waitlist WHERE event_id = ? AND joined_at <= (SELECT joined_at FROM waitlist WHERE event_id = ? AND user_email = ?)').get(eventId, eventId, cleanEmail).p;
    return sendJson(res, 200, { message: `Added to FIFO waitlist at position #${pos}.` });
  }

  if (req.method === 'GET' && pathname === '/api/bookings') {
    const eventId = (url.searchParams.get('eventId') || '').trim();
    if (eventId) {
      const requesterEmail = (url.searchParams.get('publisherEmail') || '').trim().toLowerCase();
      const ev = db.prepare('SELECT publisher_email FROM events WHERE id = ?').get(eventId);
      if (!ev) return sendJson(res, 404, { error: 'Event not found.' });
      if (!requesterEmail || ev.publisher_email.toLowerCase() !== requesterEmail) {
        return sendJson(res, 403, { error: 'Organizers can only view bookings for their own events.' });
      }
      const rows = db.prepare(`
        SELECT b.*, e.title AS event_title, e.venue, e.event_date
        FROM bookings b JOIN events e ON b.event_id = e.id
        WHERE b.event_id = ?
        ORDER BY b.created_at DESC
      `).all(eventId);
      return sendJson(res, 200, { bookings: rows });
    }

    const email = (url.searchParams.get('email') || '').trim().toLowerCase();
    if (!email) return sendJson(res, 400, { error: 'Email query parameter is required.' });
    const rows = db.prepare(`
      SELECT b.*, e.title AS event_title, e.venue, e.event_date
      FROM bookings b JOIN events e ON b.event_id = e.id
      WHERE b.user_email = ?
      ORDER BY b.created_at DESC
    `).all(email);
    return sendJson(res, 200, { bookings: rows });
  }

  if (req.method === 'POST' && pathname === '/api/bookings/cancel') {
    const { bookingId, userEmail } = await readBody(req);
    if (!bookingId || !userEmail) return sendJson(res, 400, { error: 'Booking ID and user email are required.' });
    db.exec('BEGIN IMMEDIATE TRANSACTION');
    try {
      const booking = db.prepare('SELECT * FROM bookings WHERE id = ? AND user_email = ?').get(bookingId, userEmail.toLowerCase());
      if (!booking) {
        db.exec('ROLLBACK');
        return sendJson(res, 404, { error: 'Booking not found.' });
      }
      if (booking.scanned === 1) {
        db.exec('ROLLBACK');
        return sendJson(res, 400, { error: 'This ticket has already been scanned at the gate and cannot be refunded.' });
      }
      if (booking.status === 'CANCELLED') {
        db.exec('ROLLBACK');
        return sendJson(res, 400, { error: 'Booking is already cancelled; seat was already released.' });
      }

      const event = db.prepare('SELECT * FROM events WHERE id = ?').get(booking.event_id);
      const hoursUntilEvent = (new Date(event.event_date).getTime() - Date.now()) / (1000 * 60 * 60);

      let refundPct = 0;
      let policyNote = 'Less than 24 hours before event: 0% refund (late cancellation penalty).';
      if (hoursUntilEvent >= 168) {
        refundPct = 100;
        policyNote = '7+ days before event: 100% full refund.';
      } else if (hoursUntilEvent >= 24) {
        refundPct = 70;
        policyNote = '24 hours to 7 days before event: 70% refund (30% administrative fee).';
      }

      const refundCents = Math.round((booking.amount_cents * refundPct) / 100);
      db.prepare("UPDATE bookings SET status = 'CANCELLED', refund_cents = ? WHERE id = ?").run(refundCents, bookingId);
      db.prepare("UPDATE seats SET status = 'OPEN', owner_email = NULL, booking_id = NULL WHERE booking_id = ?").run(bookingId);
      syncWaitlistForEvent(booking.event_id);

      db.exec('COMMIT');
      return sendJson(res, 200, { refundCents, refundPct, policyNote });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/publisher/events') {
    const {
      id, publisherEmail, title, category, venue, eventDate,
      description, basePriceBirr, centerPriceBirr, vipPriceBirr, totalSeats
    } = await readBody(req);

    if (!publisherEmail) return sendJson(res, 401, { error: 'Publisher login required.' });
    if (!title || !String(title).trim()) return sendJson(res, 400, { error: 'Please fill in the Event Title.' });
    if (!category || !String(category).trim()) return sendJson(res, 400, { error: 'Please select a Category.' });
    if (!venue || !String(venue).trim()) return sendJson(res, 400, { error: 'Please fill in the Venue.' });
    if (!eventDate || !String(eventDate).trim()) return sendJson(res, 400, { error: 'Please choose an Event Date & Time.' });
    if (vipPriceBirr === '' || vipPriceBirr === null || vipPriceBirr === undefined || Number.isNaN(Number(vipPriceBirr)) || Number(vipPriceBirr) < 0) {
      return sendJson(res, 400, { error: 'Please enter a valid VIP Front Row price.' });
    }
    if (centerPriceBirr === '' || centerPriceBirr === null || centerPriceBirr === undefined || Number.isNaN(Number(centerPriceBirr)) || Number(centerPriceBirr) < 0) {
      return sendJson(res, 400, { error: 'Please enter a valid Center Row price.' });
    }
    if (basePriceBirr === '' || basePriceBirr === null || basePriceBirr === undefined || Number.isNaN(Number(basePriceBirr)) || Number(basePriceBirr) < 0) {
      return sendJson(res, 400, { error: 'Please enter a valid Standard Seat price.' });
    }
    if (!description || !String(description).trim()) return sendJson(res, 400, { error: 'Please fill in the Event Description.' });

    const baseCents = Math.round(Number(basePriceBirr) * 100);
    const centerCents = Math.round(Number(centerPriceBirr) * 100);
    const vipCents = Math.round(Number(vipPriceBirr) * 100);
    const cleanPub = publisherEmail.toLowerCase();

    if (id) {
      const existing = db.prepare('SELECT * FROM events WHERE id = ? AND publisher_email = ?').get(id, cleanPub);
      if (!existing) return sendJson(res, 403, { error: 'You can only edit your own events.' });

      db.prepare(`
        UPDATE events
        SET title = ?, category = ?, venue = ?, event_date = ?, description = ?,
            base_price_cents = ?, center_price_cents = ?, vip_price_cents = ?
        WHERE id = ?
      `).run(String(title).trim(), String(category).trim(), String(venue).trim(), String(eventDate).trim(), String(description).trim(), baseCents, centerCents, vipCents, id);

      db.prepare("UPDATE seats SET price_cents = ? WHERE event_id = ? AND tier = 'Standard' AND status = 'OPEN'").run(baseCents, id);
      db.prepare("UPDATE seats SET price_cents = ? WHERE event_id = ? AND tier = 'Center Row' AND status = 'OPEN'").run(centerCents, id);
      db.prepare("UPDATE seats SET price_cents = ? WHERE event_id = ? AND tier = 'VIP Front Row' AND status = 'OPEN'").run(vipCents, id);
      return sendJson(res, 200, { message: 'Event updated successfully.' });
    }

    if (totalSeats === '' || totalSeats === null || totalSeats === undefined || Number.isNaN(Number(totalSeats)) || parseInt(totalSeats, 10) < 1) {
      return sendJson(res, 400, { error: 'Please enter Total Seats (at least 1).' });
    }

    const newId = 'EVT-' + crypto.randomBytes(2).toString('hex').toUpperCase();
    const seatTotal = parseInt(totalSeats, 10);

    db.prepare(`
      INSERT INTO events (id, publisher_email, title, category, venue, event_date, description, base_price_cents, center_price_cents, vip_price_cents, total_seats, published)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(newId, cleanPub, String(title).trim(), String(category).trim(), String(venue).trim(), String(eventDate).trim(), String(description).trim(), baseCents, centerCents, vipCents, seatTotal);

    buildSeatLayout(newId, seatTotal, baseCents, centerCents, vipCents, 0);
    db.prepare('INSERT OR IGNORE INTO staff_assignments (event_id, staff_email) VALUES (?, ?)').run(newId, 'staff1@g13.et');
    return sendJson(res, 201, { id: newId, message: 'Event published!' });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/publisher/events/')) {
    const eventId = pathname.split('/')[4];
    const publisherEmail = (url.searchParams.get('email') || '').toLowerCase();
    if (!publisherEmail) return sendJson(res, 401, { error: 'Publisher login required.' });

    const existing = db.prepare('SELECT * FROM events WHERE id = ? AND publisher_email = ?').get(eventId, publisherEmail);
    if (!existing) return sendJson(res, 403, { error: 'You can only delete your own events.' });

    db.exec('BEGIN IMMEDIATE TRANSACTION');
    try {
      db.prepare('DELETE FROM waitlist WHERE event_id = ?').run(eventId);
      db.prepare('DELETE FROM seats WHERE event_id = ?').run(eventId);
      db.prepare('DELETE FROM bookings WHERE event_id = ?').run(eventId);
      db.prepare('DELETE FROM staff_assignments WHERE event_id = ?').run(eventId);
      db.prepare('DELETE FROM events WHERE id = ?').run(eventId);
      db.exec('COMMIT');
      return sendJson(res, 200, { message: 'Event deleted.' });
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch {}
      return sendJson(res, 500, { error: err.message });
    }
  }

  if (req.method === 'POST' && pathname === '/api/staff/verify') {
    const { code, staffEmail } = await readBody(req);
    if (!staffEmail) return sendJson(res, 401, { error: 'Staff sign-in required.' });
    const cleanStaff = staffEmail.trim().toLowerCase();
    if (!isValidStaffEmail(cleanStaff)) {
      return sendJson(res, 403, { valid: false, status: 'FORBIDDEN', message: 'Unauthorized staff account.' });
    }

    const raw = (code || '').trim().toUpperCase();
    const parts = raw.split('|');
    const bookingId = parts[0];
    const providedSig = parts[2] || null;

    const booking = db.prepare(`
      SELECT b.*, e.title AS event_title, e.venue
      FROM bookings b JOIN events e ON b.event_id = e.id
      WHERE b.id = ?
    `).get(bookingId);

    if (!booking || booking.status !== 'CONFIRMED') {
      return sendJson(res, 404, { valid: false, status: 'INVALID', message: 'Invalid or cancelled ticket ID.' });
    }

    const assigned = db.prepare('SELECT 1 FROM staff_assignments WHERE event_id = ? AND staff_email = ?').get(booking.event_id, cleanStaff);
    if (!assigned) {
      return sendJson(res, 403, { valid: false, status: 'UNASSIGNED', message: 'Staff is not assigned to this event.' });
    }

    if (providedSig && providedSig !== booking.qr_signature) {
      return sendJson(res, 403, { valid: false, status: 'FORGED', message: 'Forged QR signature rejected.' });
    }
    if (booking.scanned === 1) {
      return sendJson(res, 409, {
        valid: false,
        status: 'ALREADY_SCANNED',
        message: 'Denied, ticket has already been scanned',
        booking
      });
    }

    db.prepare('UPDATE bookings SET scanned = 1 WHERE id = ?').run(bookingId);
    return sendJson(res, 200, { valid: true, status: 'VERIFIED', message: 'Verified', booking });
  }

  return false;
}