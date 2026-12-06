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

test('organizer bookings query blocks non-owners', async () => {
  const res = await fetch(`${baseUrl}/api/bookings?eventId=EVT-07&publisherEmail=stranger@g13.et`);
  assert.equal(res.status, 403);
});