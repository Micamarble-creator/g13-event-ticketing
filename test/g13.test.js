import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = 3113;
const baseUrl = `http://127.0.0.1:${PORT}`;
const dbFile = path.resolve(process.cwd(), 'g13.db');
const backupFile = path.resolve(process.cwd(), 'g13.db.test-bak');

let serverProc;

function removeSqliteSidecars() {
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const p = `${dbFile}${suffix}`;
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        // ignore if locked
      }
    }
  }
}

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (serverProc && serverProc.exitCode !== null) {
      throw new Error(`server.js exited early with code ${serverProc.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) return;
    } catch {
      // retry until server is listening
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not become healthy in time');
}

before(async () => {
  if (fs.existsSync(dbFile)) {
    fs.copyFileSync(dbFile, backupFile);
    fs.unlinkSync(dbFile);
  }
  removeSqliteSidecars();

  serverProc = spawn(process.execPath, ['server.js'], {
    env: {
      ...process.env,
      PORT: String(PORT)
    },
    stdio: 'pipe'
  });

  await waitForServer();
});

after(async () => {
  if (serverProc && !serverProc.killed && serverProc.exitCode === null) {
    serverProc.kill();
    await new Promise((resolve) => serverProc.once('exit', resolve));
  }
  if (fs.existsSync(dbFile)) {
    try {
      fs.unlinkSync(dbFile);
    } catch {
      // ignore if locked
    }
  }
  removeSqliteSidecars();
  if (fs.existsSync(backupFile)) {
    fs.copyFileSync(backupFile, dbFile);
    fs.unlinkSync(backupFile);
  }
});

test('health endpoint returns ok', async () => {
  const res = await fetch(`${baseUrl}/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
});

test('missing email on attendee bookings is rejected', async () => {
  const eventsRes = await fetch(`${baseUrl}/api/events`);
  assert.equal(eventsRes.status, 200);
  const { events } = await eventsRes.json();
  assert.ok(events.length > 0, 'Expected seeded events');

  const eventWithOpenSeat = events.find((e) => e.seats_left > 0) ?? events[0];
  const detail = await (await fetch(`${baseUrl}/api/events/${eventWithOpenSeat.id}`)).json();
  const openSeat = detail.seats.find((s) => s.status === 'OPEN');
  assert.ok(openSeat, 'Expected an open seat');

  const res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: eventWithOpenSeat.id,
      userName: 'No Email User',
      seatLabels: [openSeat.seat_label],
      agreedTerms: true
    })
  });
  assert.ok([400, 401].includes(res.status), `Expected 400 or 401, got ${res.status}`);
});

test('concurrent last-seat booking allows only one buyer', async () => {
  const pubRes = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'Single Seat Rush',
      category: 'Tech',
      venue: 'Addis',
      eventDate: new Date(Date.now() + 8 * 24 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 1,
      description: 'Only one seat available'
    })
  });
  assert.equal(pubRes.status, 201);
  const { id: eventId } = await pubRes.json();
  const detail = await (await fetch(`${baseUrl}/api/events/${eventId}`)).json();
  const seat = detail.seats.find((s) => s.status === 'OPEN');
  assert.ok(seat, 'Expected 1 open seat');

  const [r1, r2] = await Promise.all([
    fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId,
        userEmail: 'buyer1@g13.et',
        userName: 'Buyer One',
        seatLabels: [seat.seat_label],
        agreedTerms: true
      })
    }),
    fetch(`${baseUrl}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventId,
        userEmail: 'buyer2@g13.et',
        userName: 'Buyer Two',
        seatLabels: [seat.seat_label],
        agreedTerms: true
      })
    })
  ]);

  const statuses = [r1.status, r2.status].sort((a, b) => a - b);
  assert.equal(statuses[0], 201);
  assert.equal(statuses[1], 409);
});

test('organizer bookings query blocks non-owners and allows owner', async () => {
  const pubRes = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'owner@g13.et',
      title: 'Owner Private Event',
      category: 'Arts',
      venue: 'Bole',
      eventDate: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1200,
      centerPriceBirr: 900,
      basePriceBirr: 600,
      totalSeats: 4,
      description: 'Owner access test'
    })
  });
  assert.equal(pubRes.status, 201);
  const { id: eventId } = await pubRes.json();

  const nonOwnerRes = await fetch(
    `${baseUrl}/api/bookings?eventId=${encodeURIComponent(eventId)}&publisherEmail=${encodeURIComponent('stranger@g13.et')}`
  );
  assert.ok([401, 403].includes(nonOwnerRes.status), `Expected 401 or 403, got ${nonOwnerRes.status}`);

  const ownerRes = await fetch(
    `${baseUrl}/api/bookings?eventId=${encodeURIComponent(eventId)}&publisherEmail=${encodeURIComponent('owner@g13.et')}`
  );
  assert.equal(ownerRes.status, 200);
});

test('refund tiers apply 100% (>=7d), 70% (1-7d), and 0% (<24h)', async () => {
  // 1. >= 7 days -> 100% refund
  const pub10Res = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'Ten Day Event',
      category: 'Music',
      venue: 'Bole',
      eventDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 8,
      description: '100% refund tier'
    })
  });
  assert.equal(pub10Res.status, 201);
  const ev10Id = (await pub10Res.json()).id;
  const seat10 = (await (await fetch(`${baseUrl}/api/events/${ev10Id}`)).json()).seats.find(
    (s) => s.status === 'OPEN'
  );
  assert.ok(seat10);

  const bk10Res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: ev10Id,
      userEmail: 'refund100@g13.et',
      userName: 'Refund 100',
      seatLabels: [seat10.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bk10Res.status, 201);
  const bk10 = (await bk10Res.json()).bookings[0];
  const ref10 = await (
    await fetch(`${baseUrl}/api/bookings/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId: bk10.id, userEmail: 'refund100@g13.et' })
    })
  ).json();
  assert.equal(ref10.refundPct, 100);
  assert.equal(ref10.refundCents, bk10.amount_cents);

  // 2. 1-7 days -> 70% refund
  const pub3Res = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'Three Day Event',
      category: 'Music',
      venue: 'Bole',
      eventDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 8,
      description: '70% refund tier'
    })
  });
  assert.equal(pub3Res.status, 201);
  const ev3Id = (await pub3Res.json()).id;
  const seat3 = (await (await fetch(`${baseUrl}/api/events/${ev3Id}`)).json()).seats.find(
    (s) => s.status === 'OPEN'
  );
  assert.ok(seat3);

  const bk3Res = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: ev3Id,
      userEmail: 'refund70@g13.et',
      userName: 'Refund 70',
      seatLabels: [seat3.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bk3Res.status, 201);
  const bk3 = (await bk3Res.json()).bookings[0];
  const ref3 = await (
    await fetch(`${baseUrl}/api/bookings/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId: bk3.id, userEmail: 'refund70@g13.et' })
    })
  ).json();
  assert.equal(ref3.refundPct, 70);
  assert.equal(ref3.refundCents, Math.round((bk3.amount_cents * 70) / 100));

  // 3. < 24 hours -> 0% refund
  const pubSoonRes = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'Soon Event',
      category: 'Music',
      venue: 'Bole',
      eventDate: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 8,
      description: '0% refund tier'
    })
  });
  assert.equal(pubSoonRes.status, 201);
  const soonEvId = (await pubSoonRes.json()).id;
  const seatSoon = (await (await fetch(`${baseUrl}/api/events/${soonEvId}`)).json()).seats.find(
    (s) => s.status === 'OPEN'
  );
  assert.ok(seatSoon);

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
  const refSoon = await (
    await fetch(`${baseUrl}/api/bookings/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId: bkSoon.id, userEmail: 'refund0@g13.et' })
    })
  ).json();
  assert.equal(refSoon.refundPct, 0);
  assert.equal(refSoon.refundCents, 0);
});

test('staff QR verification verifies once, rejects replay (409), and rejects forged signature (403)', async () => {
  const pubRes = await fetch(`${baseUrl}/api/publisher/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      publisherEmail: 'organizer@g13.et',
      title: 'QR Gate Event',
      category: 'Music',
      venue: 'Millennium Hall',
      eventDate: new Date(Date.now() + 4 * 24 * 60 * 60 * 1000).toISOString(),
      vipPriceBirr: 1000,
      centerPriceBirr: 800,
      basePriceBirr: 500,
      totalSeats: 6,
      description: 'QR verification test'
    })
  });
  assert.equal(pubRes.status, 201);
  const evId = (await pubRes.json()).id;
  const seat = (await (await fetch(`${baseUrl}/api/events/${evId}`)).json()).seats.find(
    (s) => s.status === 'OPEN'
  );
  assert.ok(seat);

  const bkRes = await fetch(`${baseUrl}/api/bookings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      eventId: evId,
      userEmail: 'qrguest@g13.et',
      userName: 'QR Guest',
      seatLabels: [seat.seat_label],
      agreedTerms: true
    })
  });
  assert.equal(bkRes.status, 201);
  const booking = (await bkRes.json()).bookings[0];
  const validCode = `${booking.id}|${booking.event_id}|${booking.qr_signature}`;
  const forgedCode = `${booking.id}|${booking.event_id}|0000000000000000`;

  const okVerify = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: validCode, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(okVerify.status, 200);

  const replayVerify = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: validCode, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(replayVerify.status, 409);

  const forgedVerify = await fetch(`${baseUrl}/api/staff/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: forgedCode, staffEmail: 'staff1@g13.et' })
  });
  assert.equal(forgedVerify.status, 403);
});