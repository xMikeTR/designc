// A rooms and bookings screen with two show-only scenarios and one with an effect: the example domain of the show checks (see, gone).
const rooms = { screen: 'bookings', component: 'BookingsPage', file: 'src/pages/BookingsPage.tsx',
  data: { bookings: { shape: 'table', source: 'GET /api/bookings', sample: [{ Guest: 'Ann Lee', Room: 'R1', Status: 'Open' }, { Guest: 'Bo Chan', Room: 'R2', Status: 'Open' }] } },
  slots: { filters: [{ id: 'guest', component: 'FilterBar', locator: { role: 'searchbox', name: 'Search guests' } }],
    main: [{ id: 'list', component: 'DataTable', locator: { role: 'table', name: 'Bookings' } }, { id: 'who', component: 'Select', locator: { role: 'combobox', name: 'Guest' } }, { id: 'cancel', component: 'Button', locator: { role: 'button', name: 'Cancel booking' } }] },
  states: { ready: { initial: true } } };
const specs = [{ path: 'ui/specs/bookings.json', text: JSON.stringify(rooms) }];
const operations = id => ({ cancelBooking: { method: 'POST', path: '/bookings/cancel' } })[id] || null;
// Filtering by guest lists only that guest's bookings.
const FILTER = { id: 'RM-1-ts-01', requirement: 'RM-1', title: 'Filtering lists only the matching bookings', screen: 'bookings', status: 'bound',
  steps: [{ fill: { role: 'searchbox', name: 'Search guests' }, value: '{guest}' },
    { see: { role: 'table', name: 'Bookings' }, contains: '{guest} {room}' },
    { see: { role: 'table', name: 'Bookings' }, lacks: '{other}' },
    { gone: { role: 'row', name: '{other} {other_room} Open' } }],
  examples: [{ title: 'Ann', guest: 'Ann Lee', room: 'R1', other: 'Bo Chan', other_room: 'R2' }, { title: 'Bo', guest: 'Bo Chan', room: 'R2', other: 'Ann Lee', other_room: 'R1' }], by: 'grill' };
// Cancelling one guest's booking sends the call, shows it Cancelled and leaves the other guest's booking alone (the counter-example).
const CANCEL = { id: 'RM-1-ts-02', requirement: 'RM-1', title: 'Cancelling one booking leaves the others open', screen: 'bookings', status: 'bound',
  steps: [{ select: { role: 'combobox', name: 'Guest' }, value: '{guest}' }, { click: { role: 'button', name: 'Cancel booking' } },
    { see: { role: 'table', name: 'Bookings' }, contains: '{guest} {room} Cancelled' },
    { see: { role: 'table', name: 'Bookings' }, lacks: '{other} {other_room} Cancelled' }],
  effect: { operation: 'cancelBooking', body: { guest: '{guest}' } },
  examples: [{ title: 'Ann', guest: 'Ann Lee', room: 'R1', other: 'Bo Chan', other_room: 'R2' }], by: 'grill' };
module.exports = { rooms, specs, operations, FILTER, CANCEL };
