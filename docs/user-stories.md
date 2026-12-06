1.ATTENDEE 

#Browse, Search, and Sort Events

As an attendee, I want to browse, search, and sort available events so that I can quickly find events that interest me.

Acceptance Criteria

- All available events are displayed on the system.
- Search can be done based on the event title, venue, or category.
- Events can be sorted based on popularity, cost, date of the event, and available seats.
- Results are instantly updated after filtering.
- A clear "No Events Found" message is shown when there are no matches for the search criteria.

#Book Tickets and Select Seats

As an attendee, I need to choose the seats or ticket quantity and do booking so that I can attend the event.

Acceptance Criteria

- The attendee is able to choose from the available seats on seat map or ticket quantity.
- The attendee needs to agree with the terms and conditions before doing booking.
- The system does not allow two different users to book the same seat at the same time.
- In case the chosen seat is unavailable during the booking process, an appropriate error message is shown.
- The successful bookings result in a unique ticket.

#Cancel Bookings and Receive Refunds

I, as an attendee, would like to cancel my ticketing and have an eligible refund in order to get back some money spent on the purchase as I cannot attend the event.

Acceptance Criteria

- Only confirmed and not scanned tickets can be canceled.
- The refund will be provided according to the following policy:
- 100% refund in case of cancellation 7 days or more prior to the event.
- 70% refund in case of cancellation between 24 hours and 7 days prior to the event.
- 0% refund in case of cancellation less than 24 hours prior to the event.
- The ticket is automatically made available for sale again after being canceled.
- A ticket may be canceled only once.
- Canceled tickets cannot be scanned or used.

#Join Event Waitlists


As an attendee, I would like to get into a waiting list for a sold-out event because I need to secure myself with a ticket.

Acceptance Criteria

- The system enables attendees to join a waiting list for a sold-out event.
- The position of waitlist follows the First-In, First-Out principle.
- Once there is an availability in the seats, the first attendee in the waiting list gets a priority offer.
- Priority offer comes along with a countdown timer.
- In case the priority offer expires, then it is automatically offered to the next attendee in the queue.

#View Booking History

As an attendee, I want to view my booking history so that I can keep track of my tickets and past events.
Acceptance Criteria

- Attendee should be able to see all bookings within his account.
- Booking should show the future and past bookings separately.
- Canceled bookings should be easily recognizable.
- Booking should provide ticket details.

2.ORGANIZER

#Create and manage events

An organizer needs to create, edit, and delete events to be able to organize his event list.

Acceptance Criteria

- Validation is done for all the required details before posting the event.
- The organizer can set up details like venue, date, capacity, and pricing levels of the event.
- The organizer can create categories of tickets such as VIP, Center, and Standard.
- The organizer can edit his own events.
- The organizer can delete his own events.
- The organizer cannot edit someone else’s event.

#Monitor Event Performance


As an organizer, I want to view booking and ticket statistics for my events so that I can monitor performance.

Acceptance Criteria

- Organizers can view ticket sales for their own events.
- Organizers can view remaining seat capacity.
- Organizers can view booking statistics for their own events only.
- Organizers cannot view data belonging to other organizers.

3.Staff

#Verify Tickets at Event Entry

As a staff member, I want to verify tickets at the event entrance so that only valid ticket holders can enter.

Acceptance Criteria

- Staff can scan a QR code or enter a Ticket ID manually.
- The system validates ticket authenticity.
- A valid ticket can only be scanned once.
- The first successful scan marks the ticket as used.
- Duplicate scans are rejected.
- Cancelled tickets are rejected.
- Invalid or forged tickets are rejected.
- Staff can only verify tickets for events they are assigned to.





