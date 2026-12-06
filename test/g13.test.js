import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const port = 3199;
const baseUrl = `http://127.0.0.1:${port}`;
const dbPath = path.join(process.cwd(), 'g13.db');

let proc;

test.before(async () => {
  for (const suffix of ['', '-wal', '-shm']) {
    const target = dbPath + suffix;
    if (fs.existsSync(target)) fs.unlinkSync(target);
  }

  proc = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'pipe'
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Server start timeout')), 5000);
    proc.stdout.on('data', chunk => {
      if (String(chunk).includes(String(port))) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});

test.after(() => {
  if (proc) proc.kill();
});

test('health endpoint returns ok', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('missing email on attendee bookings returns 400', async () => {
  const res = await fetch(`${baseUrl}/api/bookings`);
  assert.equal(res.status, 400);
});

test('concurrent last-seat booking allows only one buyer', async () => {
  const evRes = await fetch(`${baseUrl}/api/events/EVT-07`);
  const evData = await evRes.json();
  const openSeat = evData.seats.find(s => s.status === 'OPEN');
  assert.ok(openSeat, 'Expected an open seat on EVT-07');

  const attempts = await Promise.all([
    fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'EVT-07',
        userEmail: 'guest@g13.et',
        userName: 'Dawit',
        seatLabels: [openSeat.seat_label],
        agreedTerms: true
      })
    }),
    fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId: 'EVT-07',
        userEmail: 'other@g13.et',
        userName: 'Other',
        seatLabels: [openSeat.seat_label],
        agreedTerms: true
      })
    })
  ]);

  const statuses = attempts.map(r => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);
});

test('organizer bookings query blocks non-owners and allows owner', async () => {
  const denied = await fetch(`${baseUrl}/api/bookings?eventId=EVT-07&publisherEmail=stranger@g13.et`);
  assert.equal(denied.status, 403);

  const allowed = await fetch(`${baseUrl}/api/bookings?eventId=EVT-07&publisherEmail=organizer@g13.et`);
  assert.equal(allowed.status, 200);
});

test('refund tiers apply 100% (>=7d), 70% (1-7d), and 0% (<24h)', async () => {
  // EVT-01 is seeded 10 days ahead -> 100% refund
  const ev1 = await (await fetch(`${baseUrl}/api/events/EVT-01`)).json();
  const seat1 = ev1.seats.find(s => s.status === 'OPEN');
  const bk1Res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: 'EVT-01',
      userEmail: 'refund100@g13.et',
      userName: 'Refund 100',
      seatLabels: [seat1.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bk1Res.status, 201);
  const bk1 = (await bk1Res.json()).bookings[0];
  const ref1 = await (await fetch(`${baseUrl}/api/bookings/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: bk1.id, userEmail: 'refund100@g13.et' })
  })).json();
  assert.equal(ref1.refundPct, 100);
  assert.equal(ref1.refundCents, bk1.amount_cents);

  // EVT-03 is seeded 5 days ahead -> 70% refund
  const ev3 = await (await fetch(`${baseUrl}/api/events/EVT-03`)).json();
  const seat3 = ev3.seats.find(s => s.status === 'OPEN');
  const bk3Res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: 'EVT-03',
      userEmail: 'refund70@g13.et',
      userName: 'Refund 70',
      seatLabels: [seat3.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bk3Res.status, 201);
  const bk3 = (await bk3Res.json()).bookings[0];
  const ref3 = await (await fetch(`${baseUrl}/api/bookings/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: bk3.id, userEmail: 'refund70@g13.et' })
  })).json();
  assert.equal(ref3.refundPct, 70);
  assert.equal(ref3.refundCents, Math.round((bk3.amount_cents * 70) / 100));

  // Publish an event starting in 2 hours -> 0% refund
  const soonDate = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const pubRes = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'Soon Event',
      category: 'Music',
      venue: 'Bole',
      eventDate: soonDate,
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 8,
      description: 'Starting soon'
    })
  });
  assert.equal(pubRes.status, 201);
  const soonEvId = (await pubRes.json()).id;
  const soonSeats = (await (await fetch(`${baseUrl}/api/events/${soonEvId}`)).json()).seats;
  const seatSoon = soonSeats.find(s => s.status === 'OPEN');

  const bkSoonRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: soonEvId,
      userEmail: 'refund0@g13.et',
      userName: 'Refund 0',
      seatLabels: [seatSoon.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bkSoonRes.status, 201);
  const bkSoon = (await bkSoonRes.json()).bookings[0];
  const refSoon = await (await fetch(`${baseUrl}/api/bookings/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId: bkSoon.id, userEmail: 'refund0@g13.et' })
  })).json();
  assert.equal(refSoon.refundPct, 0);
  assert.equal(refSoon.refundCents, 0);
});

test('staff QR verification verifies once, rejects replay (409), and rejects forged signature (403)', async () => {
  const evRes = await fetch(`${baseUrl}/api/events/EVT-08`);
  const evData = await evRes.json();
  const openSeat = evData.seats.find(s => s.status === 'OPEN');

  const bkRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: 'EVT-08',
      userEmail: 'scanner@g13.et',
      userName: 'Scanner Test',
      seatLabels: [openSeat.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bkRes.status, 201);
  const booking = (await bkRes.json()).bookings[0];
  const validPayload = `${booking.id}|${booking.event_id}|${booking.qr_signature}`;
  const forgedPayload = `${booking.id}|${booking.event_id}|DEADFAKESIG12345`;

  const forgedRes = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: forgedPayload, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(forgedRes.status, 403);

  const firstScan = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: validPayload, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(firstScan.status, 200);

  const replayScan = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: validPayload, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(replayScan.status, 409);
});