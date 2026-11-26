# Easy Rental 🚗

A simple car-rental web app: browse cars, filter by type and price, pick your dates and book.

## Features
- Car list with search, type filter and max-price slider
- Booking form with pick-up / return dates, name and phone
- Automatic price calculation (optional insurance +$12/day, 10% off for 7+ days)
- Blocks double-booking the same car on overlapping dates
- "My bookings" page with cancel
- Works on phone and desktop

Bookings are saved in the browser (localStorage), so there's no server or database needed.

## Run it
- **Online:** enable GitHub Pages (Settings → Pages → Branch: `main`, folder `/root`) and open `https://salamah609.github.io/easy-rental/`
- **Locally:** just open `index.html` in a browser.

## Files
- `index.html` — page layout
- `style.css` — design
- `app.js` — cars data and app logic (edit the `CARS` list to change cars and prices)
