Ai log

Build 1 — Domain core in the terminal: As part of the first milestone, we instructed the AI program to create the domain core of G-13 that would cover such aspects as events, ticket classes (VIP Front Row, Center Row, and Standard), prices in whole cents of ETB, seating capacities, and FIFO (first-in-first-out) waiting list. In place of developing the src/domain/ folder and demo/benchmark programs for the terminal, we have implemented the pricing columns and seats layout right into the backend and database. All monetary fields are in whole cents (base\_price\_cents, center\_price\_cents, vip\_price\_cents, amount\_cents, and refund\_cents), and the formatBirr is included in the public/app.js file.



\##Build 2 — Search, sorting and the initial tests: For searching and sorting, we requested the AI to screen and sort events based on popularity/most sold, price from low to high, price from high to low, closest date and least available seats. Testing the search without having any result showed that there was no proper empty state message, so we told the AI to include one and included #notFoundBanner in public/index.html and public/style.css along with renderEventsList() and renderPopularCarousel() in public/app.js.

\##Build 3 – Architecture, State Machine and Server Skeleton: For the skeleton of the server and multi-view, we asked the AI to create a Node HTTP server along with health routes and static files served with views for landing page, attendee homepage, event view, terms  and conditions page, my tickets page, publisher and staff views. During the course of making these pages, there was a need to improve the spacing among the views, sections and cards, also navigation between views required smooth scroll action, therefore, we instructed the AI to improve the layout.

\##Build 4 - REST API working (in-memory): On reaching the REST API milestone, we requested the AI to provide endpoints that can list events, load seating layout information, book seats, un-book seats, and create, edit, and delete events. In looking at event creations and modifications, we informed the AI to make sure that required fields are entered and valid numbers are entered so that no title, category, venue, date, description, invalid price, and seating capacity return a 400 error in POST /api/publisher/events inside server.js.

\##Build 5 — SQLite and solving the problem of overselling: For the case of SQLite persistence and overselling, the task given to the AI was that it should store information in SQLite and ensure that two customers don’t book the last available seat at the exact same time. In order to avoid a race condition in booking seats, we made the AI execute seat booking as an atomic operation and used the BEGIN IMMEDIATE TRANSACTION along with COMMIT/ROLLBACK and WHERE id = ? AND status = 'OPEN' in POST /api/bookings on g13.db (with WAL mode and foreign keys enabled).

\##Build 6 – Frontend using mock data: In case of attendee booking UI, we requested the AI to provide us an interactive seat map, quantity input for tickets, agreement with the Terms \& Conditions prior to any payment and the ticket receipt along with the QR Code. As we tried this out, we found that typing of quantity and clicking seats were supposed to stay synchronized, the payment process was not supposed to begin without the agreement with the terms and without selecting seats and the QR Code box beside the receipt had a bad alignment, therefore, we corrected it and integrated renderSeatMap() and updateCheckoutSummary() methods and added checkout validation alerts, and styled .ticket-receipt, .ticket-body, and .qr-box in public/style.css.



\##Build 7 – Login, roles, and a connected app: For authentication and roles, we asked the AI to give us signup and login flows for Attendee, Publisher (Organizer), and Staff roles with accounts seeded (organizer@g13.et, guest@g13.et, and staff1@g13.et to staff10@g13.et). Role switching and getting logged in to the correct view required more role hints and better role enforcement, so we instructed the AI to beef up its role management system by adding syncAuthRoleHints(), applyRoleUI(), openAuthModal(), updateUserHeader(), SHA-256 password hashing, and isValidStaffEmail().

\##Build 8 - Refunds, Waitlist, Expiry, and Proper Test Suite: For refunds and waitlists, we instructed the AI to implement a tiered refund system of cancellation (100% refund after 7 days, 70% from 24 hours to 7 days, and 0% before 24 hours), release of one cancelled seat only, and offer the cancelled seats to the #1 FIFO waitlist person within a specific window of time before moving on to the next person. Given that waitlist timers and seat/offer changes had to be done in real-time, we made the AI to include live checks in the POST /api/bookings method, a 1 second timer update, a 4 second syncLiveSeatAndWaitlistState() check, and expired notification cleanup.

\##Build 9 - QR verification, CI and Security: For gate check-in, security, and cleanup, we requested HMAC signed QR verification that prevents any kind of tampering or duplication of checks by the AI, ability for publishers to have ticket purchases count for their events, preventing refunds for scanned tickets, and standalone clean files along with package.json. Early builds suffered from problems in file copying and pasting, could not provide bought ticket count for publishers, and had ways through which a scanned ticket could get refunded; therefore, we directed the AI to sort out all three of the above problems, including  separating server.js, public/app.js, public/index.html, public/style.css, and package.json,  adding bought ticket count (sold\_count), and syncPublisherBookingNotifications() for publishers, and  adding isBookingScanned() in public/app.js, and if (booking.scanned === 1) in POST /api/bookings/cancel in server.js.



\## Update — Refactor, Security \& CI

\- Merged password hashing and CI workflow updates (`fix/auth-and-ci`)

\- Refactored monolithic `server.js` into `src/config/`, `src/db/`, `src/http/`, `src/routes/`, and a thin `server.js` entrypoint merged into `main`

\- Verified all 6 `node --test` checks pass locally and in GitHub Actions CI

\- Remaining items: live deployment link and demo video walkthrough

