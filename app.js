// Easy Rental — simple car rental app (no backend; bookings saved in localStorage)

const CARS = [
  { id: 1, name: "Kia Picanto",       type: "Economy", seats: 4, gear: "Automatic", price: 25,  icon: "🚗", color: "#ffe9e3" },
  { id: 2, name: "Hyundai i10",       type: "Economy", seats: 4, gear: "Manual",    price: 22,  icon: "🚗", color: "#e3f6ff" },
  { id: 3, name: "Toyota Corolla",    type: "Sedan",   seats: 5, gear: "Automatic", price: 40,  icon: "🚘", color: "#eef2ff" },
  { id: 4, name: "Hyundai Elantra",   type: "Sedan",   seats: 5, gear: "Automatic", price: 38,  icon: "🚘", color: "#f0ffe9" },
  { id: 5, name: "Nissan X-Trail",    type: "SUV",     seats: 5, gear: "Automatic", price: 65,  icon: "🚙", color: "#fff6e0" },
  { id: 6, name: "Toyota Land Cruiser", type: "SUV",   seats: 7, gear: "Automatic", price: 110, icon: "🚙", color: "#f3e9ff" },
  { id: 7, name: "Mercedes E-Class",  type: "Luxury",  seats: 5, gear: "Automatic", price: 130, icon: "🏎️", color: "#e9fff8" },
  { id: 8, name: "BMW 5 Series",      type: "Luxury",  seats: 5, gear: "Automatic", price: 140, icon: "🏎️", color: "#ffe9f4" },
  { id: 9, name: "Kia Carnival",      type: "Van",     seats: 8, gear: "Automatic", price: 85,  icon: "🚐", color: "#e9f0ff" },
];

const INSURANCE_PER_DAY = 12;
const STORAGE_KEY = "easyRentalBookings";

// ---------- storage ----------
function loadBookings() {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; }
  catch { return []; }
}
function saveBookings(list) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* ignore */ }
}
let bookings = loadBookings();

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const money = (n) => "$" + n.toLocaleString("en-US");
const todayISO = () => new Date().toISOString().slice(0, 10);

function daysBetween(start, end) {
  const ms = new Date(end) - new Date(start);
  return Math.round(ms / 86400000);
}

// Two date ranges overlap if one starts before the other ends.
function isCarAvailable(carId, start, end) {
  return !bookings.some(
    (b) => b.carId === carId && start < b.end && b.start < end
  );
}

function priceFor(car, days, insurance) {
  const base = car.price * days;
  const ins = insurance ? INSURANCE_PER_DAY * days : 0;
  // 10% off for rentals of 7 days or more
  const discount = days >= 7 ? Math.round((base + ins) * 0.1) : 0;
  return { base, ins, discount, total: base + ins - discount };
}

function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => t.classList.add("hidden"), 2500);
}

// ---------- browse ----------
function renderCars() {
  const q = $("search").value.trim().toLowerCase();
  const type = $("typeFilter").value;
  const max = Number($("maxPrice").value);

  const list = CARS.filter(
    (c) =>
      (type === "all" || c.type === type) &&
      c.price <= max &&
      c.name.toLowerCase().includes(q)
  );

  $("carGrid").innerHTML = list
    .map(
      (c) => `
      <article class="car">
        <div class="pic" style="background:${c.color}">${c.icon}</div>
        <div class="body">
          <span class="tag">${c.type}</span>
          <h3>${c.name}</h3>
          <div class="meta">${c.seats} seats · ${c.gear}</div>
          <div class="foot">
            <div class="rate">${money(c.price)} <small>/ day</small></div>
            <button class="primary" data-book="${c.id}">Book</button>
          </div>
        </div>
      </article>`
    )
    .join("");

  $("noResults").classList.toggle("hidden", list.length > 0);
}

// ---------- modal / booking ----------
let currentCar = null;

function openModal(carId) {
  currentCar = CARS.find((c) => c.id === carId);
  $("modalCar").innerHTML = `
    <div class="icon">${currentCar.icon}</div>
    <div><h3>${currentCar.name}</h3>
    <div class="meta">${currentCar.type} · ${money(currentCar.price)} / day</div></div>`;
  $("bookingForm").reset();
  const t = todayISO();
  $("startDate").min = t;
  $("endDate").min = t;
  $("formError").classList.add("hidden");
  updateSummary();
  $("modal").classList.remove("hidden");
}

function closeModal() {
  $("modal").classList.add("hidden");
  currentCar = null;
}

function updateSummary() {
  if (!currentCar) return;
  const start = $("startDate").value;
  const end = $("endDate").value;
  if (start) $("endDate").min = start;
  const days = start && end ? daysBetween(start, end) : 0;
  if (days <= 0) {
    $("summary").textContent = "Choose your dates to see the total.";
    return;
  }
  const p = priceFor(currentCar, days, $("insurance").checked);
  $("summary").innerHTML = `
    <div class="line"><span>${days} day${days > 1 ? "s" : ""} × ${money(currentCar.price)}</span><span>${money(p.base)}</span></div>
    ${p.ins ? `<div class="line"><span>Insurance</span><span>${money(p.ins)}</span></div>` : ""}
    ${p.discount ? `<div class="line"><span>Weekly discount (10%)</span><span>−${money(p.discount)}</span></div>` : ""}
    <div class="line grand"><span>Total</span><span>${money(p.total)}</span></div>`;
}

function submitBooking(e) {
  e.preventDefault();
  const start = $("startDate").value;
  const end = $("endDate").value;
  const name = $("custName").value.trim();
  const phone = $("custPhone").value.trim();
  const err = $("formError");

  const fail = (msg) => { err.textContent = msg; err.classList.remove("hidden"); };

  if (start < todayISO()) return fail("Pick-up date can't be in the past.");
  const days = daysBetween(start, end);
  if (days <= 0) return fail("Return date must be after the pick-up date.");
  if (!name) return fail("Please enter your name.");
  if (!/^[0-9+\s-]{6,}$/.test(phone)) return fail("Please enter a valid phone number.");
  if (!isCarAvailable(currentCar.id, start, end))
    return fail("Sorry, this car is already booked for some of those dates.");

  const p = priceFor(currentCar, days, $("insurance").checked);
  bookings.push({
    id: Date.now(),
    carId: currentCar.id,
    start, end, days, name, phone,
    insurance: $("insurance").checked,
    total: p.total,
  });
  saveBookings(bookings);
  updateBookingCount();
  closeModal();
  showToast("Booking confirmed ✔");
}

// ---------- my bookings ----------
function renderBookings() {
  const sorted = [...bookings].sort((a, b) => a.start.localeCompare(b.start));
  $("bookingList").innerHTML = sorted
    .map((b) => {
      const car = CARS.find((c) => c.id === b.carId) || { name: "Car", icon: "🚗" };
      return `
      <div class="booking">
        <div class="info">
          <div class="icon">${car.icon}</div>
          <div>
            <strong>${car.name}</strong>
            <div class="when">${b.start} → ${b.end} · ${b.days} day${b.days > 1 ? "s" : ""}${b.insurance ? " · insured" : ""}</div>
            <div class="when">${escapeHtml(b.name)} · ${escapeHtml(b.phone)}</div>
          </div>
        </div>
        <div class="info">
          <span class="total">${money(b.total)}</span>
          <button class="ghost" data-cancel="${b.id}">Cancel</button>
        </div>
      </div>`;
    })
    .join("");
  $("noBookings").classList.toggle("hidden", bookings.length > 0);
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function updateBookingCount() {
  $("bookingCount").textContent = bookings.length;
}

// ---------- navigation ----------
function showView(name) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  if (name === "bookings") renderBookings();
}

// ---------- events ----------
document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => showView(t.dataset.view))
);
$("search").addEventListener("input", renderCars);
$("typeFilter").addEventListener("change", renderCars);
$("maxPrice").addEventListener("input", () => {
  $("maxPriceLabel").textContent = money(Number($("maxPrice").value));
  renderCars();
});
$("carGrid").addEventListener("click", (e) => {
  const id = e.target.dataset.book;
  if (id) openModal(Number(id));
});
$("bookingList").addEventListener("click", (e) => {
  const btn = e.target;
  const id = btn.dataset.cancel;
  if (!id) return;
  // First click asks, second click cancels (no browser pop-up needed)
  if (!btn.dataset.armed) {
    btn.dataset.armed = "1";
    btn.textContent = "Tap again to cancel";
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Cancel"; }, 3000);
    return;
  }
  {
    bookings = bookings.filter((b) => b.id !== Number(id));
    saveBookings(bookings);
    updateBookingCount();
    renderBookings();
    showToast("Booking cancelled");
  }
});
["startDate", "endDate", "insurance"].forEach((id) => $(id).addEventListener("change", updateSummary));
$("bookingForm").addEventListener("submit", submitBooking);
$("closeModal").addEventListener("click", closeModal);
$("modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

// ---------- start ----------
renderCars();
updateBookingCount();
