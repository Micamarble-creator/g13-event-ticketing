import { DatabaseSync } from 'node:sqlite';
import { DB_PATH } from '../config/env.js';
import { hashPassword } from '../auth/password.js';

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('attendee', 'publisher', 'staff'))
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    publisher_email TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    venue TEXT NOT NULL,
    event_date TEXT NOT NULL,
    description TEXT NOT NULL,
    base_price_cents INTEGER NOT NULL,
    center_price_cents INTEGER NOT NULL,
    vip_price_cents INTEGER NOT NULL,
    total_seats INTEGER NOT NULL,
    published INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS staff_assignments (
    event_id TEXT NOT NULL,
    staff_email TEXT NOT NULL,
    PRIMARY KEY (event_id, staff_email),
    FOREIGN KEY(event_id) REFERENCES events(id)
  );

  CREATE TABLE IF NOT EXISTS seats (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    seat_label TEXT NOT NULL,
    tier TEXT NOT NULL,
    price_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'BOOKED')),
    owner_email TEXT,
    booking_id TEXT,
    FOREIGN KEY(event_id) REFERENCES events(id)
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    user_name TEXT NOT NULL,
    seat_label TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    refund_cents INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'CONFIRMED' CHECK(status IN ('CONFIRMED', 'CANCELLED')),
    qr_signature TEXT NOT NULL,
    scanned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY(event_id) REFERENCES events(id)
  );

  CREATE TABLE IF NOT EXISTS waitlist (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL,
    user_email TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    offer_expires_at INTEGER,
    UNIQUE(event_id, user_email)
  );
`);

export function buildSeatLayout(eventId, totalSeats, baseCents, centerCents, vipCents, bookedCount = 0) {
  const insSeat = db.prepare(
    'INSERT INTO seats (id, event_id, seat_label, tier, price_cents, status, owner_email, booking_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const cols = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(totalSeats))));
  const totalRows = Math.ceil(totalSeats / cols);
  let created = 0;

  for (let rIdx = 0; rIdx < totalRows; rIdx++) {
    const rowLetter = String.fromCharCode(65 + (rIdx % 26)) + (rIdx >= 26 ? Math.floor(rIdx / 26) : '');
    let tier = 'Standard';
    let price = baseCents;
    if (rIdx === 0) {
      tier = 'VIP Front Row';
      price = vipCents;
    } else if (rIdx === 1 && totalRows >= 3) {
      tier = 'Center Row';
      price = centerCents;
    }

    for (let c = 1; c <= cols && created < totalSeats; c++) {
      const label = `${rowLetter}${c}`;
      const isBooked = created < bookedCount;
      insSeat.run(
        `${eventId}-${label}`,
        eventId,
        label,
        tier,
        price,
        isBooked ? 'BOOKED' : 'OPEN',
        isBooked ? 'seed@g13.et' : null,
        isBooked ? 'SEED-BK' : null
      );
      created++;
    }
  }
}

export function seedDatabase() {
  const existingEvents = db.prepare('SELECT COUNT(*) AS c FROM events').get().c;
  if (existingEvents > 0) return;

  const insertUser = db.prepare(
    'INSERT OR IGNORE INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)'
  );
  insertUser.run('Selamawit Tadesse', 'organizer@g13.et', hashPassword('org123'), 'publisher');
  insertUser.run('Dawit Bekele', 'guest@g13.et', hashPassword('guest123'), 'attendee');

  for (let i = 1; i <= 10; i++) {
    insertUser.run(`Gate Staff ${i}`, `staff${i}@g13.et`, hashPassword(`staff${i}`), 'staff');
  }

  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;

  const seedEvents = [
    { id: 'EVT-01', title: 'Addis Jazz Nights at Fendika', cat: 'Music', venue: 'Fendika Cultural Center, Kazanchis', offsetDays: 10, base: 80000, center: 110000, vip: 160000, seats: 24, left: 0, desc: 'Live Ethio-jazz fusion with traditional krar and masinko ensembles.' },
    { id: 'EVT-02', title: 'Millennium Hall Afro-Fusion Fest', cat: 'Concert', venue: 'Millennium Hall, Bole', offsetDays: 14, base: 150000, center: 220000, vip: 350000, seats: 30, left: 0, desc: 'Headlining Ethiopian vocalists and full brass orchestra under one roof.' },
    { id: 'EVT-03', title: 'Edna Mall IMAX Premiere: Zemene', cat: 'Cinema', venue: 'Century / Edna Cinema, Bole', offsetDays: 5, base: 45000, center: 65000, vip: 95000, seats: 24, left: 0, desc: 'Exclusive red-carpet screening of the historical Addis drama.' },
    { id: 'EVT-04', title: 'Entoto Sunrise Acoustic Session', cat: 'Music', venue: 'Entoto Park Amphitheater', offsetDays: 12, base: 70000, center: 95000, vip: 140000, seats: 20, left: 0, desc: 'Open-air morning acoustic melodies overlooking Addis Ababa.' },
    { id: 'EVT-05', title: 'Sheger Comedy Gala: Laugh Addis', cat: 'Comedy', venue: 'National Theatre, Churchill Ave', offsetDays: 9, base: 60000, center: 85000, vip: 130000, seats: 24, left: 0, desc: 'Top stand-up comedians from across Ethiopia in a two-hour showcase.' },
    { id: 'EVT-06', title: 'Habesha Couture Runway 2026', cat: 'Fashion', venue: 'Skylight Grand Ballroom, Bole', offsetDays: 16, base: 200000, center: 300000, vip: 450000, seats: 24, left: 0, desc: 'Handwoven tilf and modern Ethiopian luxury fashion collections.' },
    { id: 'EVT-07', title: 'Unity Park Symphony Under Stars', cat: 'Concert', venue: 'Unity Park, Arat Kilo', offsetDays: 8, base: 120000, center: 170000, vip: 250000, seats: 24, left: 5, desc: 'Orchestral arrangements of classic Tizita and Bati compositions.' },
    { id: 'EVT-08', title: 'Bole Tech & Startup Demo Night', cat: 'Tech', venue: 'Hyatt Regency, Meskel Square', offsetDays: 11, base: 50000, center: 75000, vip: 110000, seats: 24, left: 6, desc: 'Live pitches from Addis Ababa fintech, health, and AI founders.' },
    { id: 'EVT-09', title: 'Vampire Cinema Midnight Marathon', cat: 'Cinema', venue: 'Gast Cinema, CMC', offsetDays: 6, base: 40000, center: 60000, vip: 90000, seats: 24, left: 7, desc: 'Back-to-back Sci-Fi and fantasy screenings with reclining VIP rows.' },
    { id: 'EVT-10', title: 'Zoma Museum Contemporary Art Night', cat: 'Arts', venue: 'Zoma Museum, Mekanisa', offsetDays: 15, base: 55000, center: 80000, vip: 120000, seats: 24, left: 8, desc: 'Guided twilight tour of earth architecture, installations, and live poetry.' },
    { id: 'EVT-11', title: 'African Jazz Village Soul Showcase', cat: 'Music', venue: 'Ghion Hotel, Stadium', offsetDays: 13, base: 90000, center: 130000, vip: 190000, seats: 24, left: 9, desc: 'Soulful saxophone and bass grooves in the historic Ghion gardens.' },
    { id: 'EVT-12', title: 'Addis Coffee Roasters Championship', cat: 'Culture', venue: 'Friendship Park, Bole', offsetDays: 18, base: 35000, center: 55000, vip: 85000, seats: 24, left: 10, desc: 'Specialty Yirgacheffe & Sidama cupping battles and live Buna ceremony.' },
    { id: 'EVT-13', title: 'Abrehot Library Book & Film Forum', cat: 'Arts', venue: 'Abrehot Library Auditorium, 4 Kilo', offsetDays: 20, base: 25000, center: 40000, vip: 60000, seats: 24, left: 14, desc: 'Panel discussion with Ethiopian authors followed by short film screenings.' },
    { id: 'EVT-14', title: 'Kuriftu Resort Lakeside DJ Sunset', cat: 'Music', venue: 'Kuriftu Diplomat Lounge, Bole', offsetDays: 21, base: 110000, center: 150000, vip: 220000, seats: 24, left: 15, desc: 'Afro-house and Ethiopian electronic beats with panoramic city views.' },
    { id: 'EVT-15', title: 'Hager Fikir Traditional Dance Night', cat: 'Culture', venue: 'Hager Fikir Theatre, Piazza', offsetDays: 19, base: 45000, center: 65000, vip: 100000, seats: 24, left: 16, desc: 'Eskista and regional folk dances performed by veteran stage troupes.' },
    { id: 'EVT-16', title: 'Meskel Square Indie Cinema Fest', cat: 'Cinema', venue: 'Alem Cinema, Bole Medhanialem', offsetDays: 22, base: 38000, center: 55000, vip: 80000, seats: 24, left: 17, desc: 'Independent East African directors premiere new documentary shorts.' },
    { id: 'EVT-17', title: 'Sheraton Addis Classical Recital', cat: 'Concert', venue: 'Sheraton Lalibela Ballroom', offsetDays: 25, base: 180000, center: 240000, vip: 340000, seats: 24, left: 18, desc: 'Chamber music evening featuring solo piano and string quartet.' },
    { id: 'EVT-18', title: 'Piassa Heritage Photography Walk & Talk', cat: 'Arts', venue: 'Taitu Hotel Courtyard, Piazza', offsetDays: 17, base: 30000, center: 45000, vip: 70000, seats: 20, left: 14, desc: 'Archival photo exhibition celebrating a century of Addis architecture.' },
    { id: 'EVT-19', title: 'Canal+ Ethiopia Sports Watch Gala', cat: 'Entertainment', venue: 'Radisson Blu, Kazanchis', offsetDays: 4, base: 65000, center: 90000, vip: 135000, seats: 24, left: 19, desc: 'Big-screen live sports night with halftime trivia and prizes.' },
    { id: 'EVT-20', title: 'Yeka Hills Acoustic & Poetry Campfire', cat: 'Music', venue: 'Yeka Eco Lodge, Addis Ababa', offsetDays: 28, base: 50000, center: 70000, vip: 105000, seats: 24, left: 20, desc: 'Spoken word Amharic & English poetry paired with acoustic guitar.' }
  ];

  const insertEvent = db.prepare(`
    INSERT INTO events (id, publisher_email, title, category, venue, event_date, description, base_price_cents, center_price_cents, vip_price_cents, total_seats, published)
    VALUES (?, 'organizer@g13.et', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);
  const insertAssignment = db.prepare(
    'INSERT OR IGNORE INTO staff_assignments (event_id, staff_email) VALUES (?, ?)'
  );

  for (const ev of seedEvents) {
    const eventDateIso = new Date(now + ev.offsetDays * day).toISOString();
    insertEvent.run(ev.id, ev.title, ev.cat, ev.venue, eventDateIso, ev.desc, ev.base, ev.center, ev.vip, ev.seats);
    buildSeatLayout(ev.id, ev.seats, ev.base, ev.center, ev.vip, ev.seats - ev.left);
    for (let i = 1; i <= 10; i++) {
      insertAssignment.run(ev.id, `staff${i}@g13.et`);
    }
  }
}