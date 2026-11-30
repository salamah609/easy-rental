#!/usr/bin/env python3
"""Generates tests/db/local/00_base.sql: the original Easy Rental tables that existed in production BEFORE the
repository migrations (companies, memberships, cars, customers, rentals, car_insurances, invitations).

Source: production catalog, read-only (columns, defaults, constraints of these 7 tables, 2026-11-30).
Everything a repository migration adds (columns, constraints) is removed here, so replaying the migrations on top
reproduces production; tests/db/local/compare.sql then checks the result against production checksums.
"""
import pathlib, re

R = pathlib.Path(__file__).resolve().parents[3]
COLS = {
 "companies": "id uuid not null, name text not null, currency text not null, locale text not null, plan text not null, trial_ends_at timestamp with time zone not null, created_at timestamp with time zone not null, phone text, address text, contract_terms text, next_contract_no integer not null, slug text, logo_path text, email text, website text, tax_id text, timezone text not null, settings jsonb not null, booking_enabled boolean not null, subscription_ends_at timestamp with time zone, next_receipt_no integer not null",
 "memberships": "company_id uuid not null, user_id uuid not null, role member_role not null, display_name text, created_at timestamp with time zone not null, branch_id uuid",
 "invitations": "id uuid not null, company_id uuid not null, role member_role not null, token text not null, created_by uuid, expires_at timestamp with time zone not null, accepted_by uuid, accepted_at timestamp with time zone, created_at timestamp with time zone not null, branch_id uuid",
 "cars": "id uuid not null, company_id uuid not null, name text not null, plate text not null, year integer, color text, daily_rate numeric(12,2) not null, maintenance boolean not null, notes text, created_at timestamp with time zone not null, odometer_km integer, fuel_level smallint, next_service_km integer, km_per_day integer, extra_km_rate numeric(12,2), damages jsonb not null, deposit numeric(12,2), brand text, model text, trim_level text, vin text, engine text, transmission text, fuel_type text, seats smallint, purchase_date date, purchase_price numeric(12,2), hourly_rate numeric(10,2), weekly_rate numeric(10,2), monthly_rate numeric(10,2), status text not null, sold_date date, sold_price numeric(12,2), depreciation_method text not null, depreciation_rate numeric(5,2), useful_life_years numeric(4,1), salvage_value numeric(12,2), branch_id uuid, photo_path text, public_listing boolean not null, qr_token uuid not null, gps_provider text, gps_device_id text",
 "customers": "id uuid not null, company_id uuid not null, name text not null, phone text, id_number text, notes text, created_at timestamp with time zone not null, license_no text, email text, nationality text, address text, date_of_birth date, id_expiry date, license_expiry date, license_country text, blacklisted boolean not null, blacklist_reason text, created_by uuid",
 "rentals": "id uuid not null, company_id uuid not null, car_id uuid not null, customer_id uuid, customer_name text not null, customer_phone text, start_date date not null, due_date date not null, daily_rate numeric(12,2) not null, deposit numeric(12,2), notes text, returned_at date, extra_charges numeric(12,2) not null, total numeric(12,2), created_by uuid, created_at timestamp with time zone not null, contract_no integer, customer_id_number text, customer_license text, out_km integer, out_fuel smallint, out_damages jsonb not null, km_per_day integer, extra_km_rate numeric(12,2), in_km integer, in_fuel smallint, in_damages jsonb not null, extra_km_charge numeric(12,2) not null, advance_paid numeric(12,2) not null, deposit_deduction numeric(12,2) not null, signed_contract_path text, signed_uploaded_at timestamp with time zone, status text not null, pickup_at timestamp with time zone not null, return_due_at timestamp with time zone not null, actual_return_at timestamp with time zone, pickup_location text, return_location text, branch_id uuid, return_branch_id uuid, pricing_mode text not null, unit_rate numeric(12,2), units numeric(10,2), rental_amount numeric(12,2), discount numeric(12,2) not null, late_fee numeric(12,2) not null, charges jsonb not null, cancelled_at timestamp with time zone, cancel_reason text, extensions jsonb not null, source text not null, paid_total numeric(12,2) not null, deposit_held numeric(12,2) not null, contract_language text",
 "car_insurances": "id uuid not null, company_id uuid not null, car_id uuid not null, kind text not null, start_date date not null, end_date date not null, insurer text, policy_no text, cost numeric(12,2), notes text, created_at timestamp with time zone not null, payment_date date, currency text not null, exchange_rate numeric(14,4) not null, payment_method text not null, document_path text, created_by uuid",
}
PK = {"memberships": "(company_id, user_id)"}
DEFAULTS = """car_insurances.created_at = now()
car_insurances.created_by = auth.uid()
car_insurances.currency = 'USD'::text
car_insurances.exchange_rate = 1
car_insurances.id = gen_random_uuid()
car_insurances.payment_method = 'cash'::text
cars.created_at = now()
cars.daily_rate = 0
cars.damages = '[]'::jsonb
cars.depreciation_method = 'straight_line'::text
cars.extra_km_rate = 0.20
cars.id = gen_random_uuid()
cars.km_per_day = 200
cars.maintenance = false
cars.public_listing = true
cars.qr_token = gen_random_uuid()
cars.status = 'available'::text
companies.booking_enabled = false
companies.created_at = now()
companies.currency = '$'::text
companies.id = gen_random_uuid()
companies.locale = 'ar'::text
companies.next_contract_no = 1
companies.next_receipt_no = 1
companies.plan = 'trial'::text
companies.settings = '{}'::jsonb
companies.timezone = 'Asia/Beirut'::text
companies.trial_ends_at = (now() + '14 days'::interval)
customers.blacklisted = false
customers.created_at = now()
customers.created_by = auth.uid()
customers.id = gen_random_uuid()
invitations.created_at = now()
invitations.created_by = auth.uid()
invitations.expires_at = (now() + '7 days'::interval)
invitations.id = gen_random_uuid()
invitations.role = 'staff'::member_role
invitations.token = encode(extensions.gen_random_bytes(18), 'hex'::text)
memberships.created_at = now()
memberships.role = 'staff'::member_role
rentals.advance_paid = 0
rentals.charges = '[]'::jsonb
rentals.created_at = now()
rentals.created_by = auth.uid()
rentals.deposit_deduction = 0
rentals.deposit_held = 0
rentals.discount = 0
rentals.extensions = '[]'::jsonb
rentals.extra_charges = 0
rentals.extra_km_charge = 0
rentals.id = gen_random_uuid()
rentals.in_damages = '[]'::jsonb
rentals.late_fee = 0
rentals.out_damages = '[]'::jsonb
rentals.paid_total = 0
rentals.pricing_mode = 'daily'::text
rentals.source = 'office'::text
rentals.status = 'active'::text"""
CONS = """car_insurances car_insurances_car_id_company_id_fkey: FOREIGN KEY (car_id, company_id) REFERENCES cars(id, company_id) ON DELETE CASCADE
car_insurances car_insurances_check: CHECK ((end_date >= start_date))
car_insurances car_insurances_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
car_insurances car_insurances_cost_check: CHECK ((cost >= (0)::numeric))
car_insurances car_insurances_insurer_check: CHECK ((char_length(insurer) <= 120))
car_insurances car_insurances_kind_check: CHECK ((kind = ANY (ARRAY['CP'::text, 'MO'::text, 'FC'::text])))
car_insurances car_insurances_notes_check: CHECK ((char_length(notes) <= 1000))
car_insurances car_insurances_policy_no_check: CHECK ((char_length(policy_no) <= 60))
cars cars_color_check: CHECK ((char_length(color) <= 40))
cars cars_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
cars cars_company_id_plate_key: UNIQUE (company_id, plate)
cars cars_daily_rate_check: CHECK ((daily_rate >= (0)::numeric))
cars cars_damages_check: CHECK (((jsonb_typeof(damages) = 'array'::text) AND (jsonb_array_length(damages) <= 60)))
cars cars_deposit_check: CHECK ((deposit >= (0)::numeric))
cars cars_extra_km_rate_check: CHECK ((extra_km_rate >= (0)::numeric))
cars cars_fuel_level_check: CHECK (((fuel_level >= 0) AND (fuel_level <= 8)))
cars cars_id_company_id_key: UNIQUE (id, company_id)
cars cars_km_per_day_check: CHECK (((km_per_day >= 0) AND (km_per_day <= 100000)))
cars cars_name_check: CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120)))
cars cars_next_service_km_check: CHECK (((next_service_km >= 0) AND (next_service_km <= 5000000)))
cars cars_notes_check: CHECK ((char_length(notes) <= 2000))
cars cars_odometer_km_check: CHECK (((odometer_km >= 0) AND (odometer_km <= 5000000)))
cars cars_plate_check: CHECK (((char_length(plate) >= 1) AND (char_length(plate) <= 30)))
cars cars_year_check: CHECK (((year >= 1950) AND (year <= 2100)))
companies companies_address_check: CHECK ((char_length(address) <= 200))
companies companies_contract_terms_check: CHECK ((char_length(contract_terms) <= 5000))
companies companies_currency_check: CHECK (((char_length(currency) >= 1) AND (char_length(currency) <= 6)))
companies companies_locale_check: CHECK ((locale = ANY (ARRAY['ar'::text, 'en'::text])))
companies companies_name_check: CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120)))
companies companies_phone_check: CHECK ((char_length(phone) <= 40))
customers customers_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
customers customers_id_company_id_key: UNIQUE (id, company_id)
customers customers_id_number_check: CHECK ((char_length(id_number) <= 60))
customers customers_license_no_check: CHECK ((char_length(license_no) <= 60))
customers customers_name_check: CHECK (((char_length(name) >= 1) AND (char_length(name) <= 120)))
customers customers_notes_check: CHECK ((char_length(notes) <= 2000))
customers customers_phone_check: CHECK ((char_length(phone) <= 40))
invitations invitations_accepted_by_fkey: FOREIGN KEY (accepted_by) REFERENCES auth.users(id) ON DELETE SET NULL
invitations invitations_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
invitations invitations_created_by_fkey: FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
invitations invitations_token_key: UNIQUE (token)
memberships memberships_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
memberships memberships_display_name_check: CHECK ((char_length(display_name) <= 80))
memberships memberships_user_id_fkey: FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE
rentals rentals_advance_paid_check: CHECK ((advance_paid >= (0)::numeric))
rentals rentals_car_id_company_id_fkey: FOREIGN KEY (car_id, company_id) REFERENCES cars(id, company_id) ON DELETE CASCADE
rentals rentals_check1: CHECK (((returned_at IS NULL) OR (returned_at >= start_date)))
rentals rentals_check: CHECK ((due_date >= start_date))
rentals rentals_company_id_fkey: FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
rentals rentals_created_by_fkey: FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL
rentals rentals_customer_id_company_id_fkey: FOREIGN KEY (customer_id, company_id) REFERENCES customers(id, company_id) ON DELETE SET NULL (customer_id)
rentals rentals_customer_id_number_check: CHECK ((char_length(customer_id_number) <= 60))
rentals rentals_customer_license_check: CHECK ((char_length(customer_license) <= 60))
rentals rentals_customer_name_check: CHECK (((char_length(customer_name) >= 1) AND (char_length(customer_name) <= 120)))
rentals rentals_customer_phone_check: CHECK ((char_length(customer_phone) <= 40))
rentals rentals_daily_rate_check: CHECK ((daily_rate >= (0)::numeric))
rentals rentals_deduction_within_deposit: CHECK ((deposit_deduction <= COALESCE(deposit, (0)::numeric)))
rentals rentals_deposit_check: CHECK ((deposit >= (0)::numeric))
rentals rentals_deposit_deduction_check: CHECK ((deposit_deduction >= (0)::numeric))
rentals rentals_extra_charges_check: CHECK ((extra_charges >= (0)::numeric))
rentals rentals_extra_km_charge_check: CHECK ((extra_km_charge >= (0)::numeric))
rentals rentals_extra_km_rate_check: CHECK ((extra_km_rate >= (0)::numeric))
rentals rentals_in_damages_check: CHECK (((jsonb_typeof(in_damages) = 'array'::text) AND (jsonb_array_length(in_damages) <= 60)))
rentals rentals_in_fuel_check: CHECK (((in_fuel >= 0) AND (in_fuel <= 8)))
rentals rentals_in_km_check: CHECK (((in_km >= 0) AND (in_km <= 5000000)))
rentals rentals_in_km_not_below_out: CHECK (((in_km IS NULL) OR (out_km IS NULL) OR (in_km >= out_km)))
rentals rentals_km_per_day_check: CHECK (((km_per_day >= 0) AND (km_per_day <= 100000)))
rentals rentals_notes_check: CHECK ((char_length(notes) <= 2000))
rentals rentals_out_damages_check: CHECK (((jsonb_typeof(out_damages) = 'array'::text) AND (jsonb_array_length(out_damages) <= 60)))
rentals rentals_out_fuel_check: CHECK (((out_fuel >= 0) AND (out_fuel <= 8)))
rentals rentals_out_km_check: CHECK (((out_km >= 0) AND (out_km <= 5000000)))
rentals rentals_signed_contract_path_check: CHECK ((char_length(signed_contract_path) <= 300))
rentals rentals_total_check: CHECK ((total >= (0)::numeric))"""


# original helper functions that the migrations use but never define (production definitions and privileges)
ORIGINAL_FUNCTIONS = """
create or replace function private.assign_contract_no() returns trigger language plpgsql security definer set search_path to '' as $function$
begin
  update public.companies set next_contract_no = next_contract_no + 1
   where id = new.company_id
  returning next_contract_no - 1 into new.contract_no;
  return new;
end $function$;
create or replace function private.is_member(cid uuid) returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.memberships m where m.company_id = cid and m.user_id = (select auth.uid()))
$function$;
create or replace function private.is_owner(cid uuid) returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.memberships m
                 where m.company_id = cid and m.user_id = (select auth.uid()) and m.role = 'owner')
$function$;
revoke all on function private.assign_contract_no(), private.is_member(uuid), private.is_owner(uuid) from public;
grant execute on function private.is_member(uuid), private.is_owner(uuid) to authenticated;
"""


def migration_text():
    return "\n".join(p.read_text(encoding="utf8") for p in sorted((R / "supabase/migrations").glob("*.sql")))


def main():
    mig = migration_text().lower()
    # columns added by migrations: "alter table public.<t> ... add column if not exists <c>" (also multi-line alter blocks)
    added = {t: set() for t in COLS}
    for m in re.finditer(r"alter table (?:if exists )?public\.(\w+)(.*?);", mig, re.S):
        t = m.group(1)
        if t in added:
            for c in re.findall(r"add column (?:if not exists )?(\w+)", m.group(2)):
                added[t].add(c)
    out = ["-- GENERATED by tests/db/local/base_schema.py: original tables before the repository migrations.",
           "create type public.member_role as enum ('owner', 'staff');",
           "create schema private;", "grant usage on schema private to authenticated;"]
    defaults = {}
    for line in DEFAULTS.splitlines():
        k, v = line.split(" = ", 1); defaults[k] = v
    kept_cols = {}
    for t, spec in COLS.items():
        cols = []
        for c in spec.split(", "):
            name = c.split(" ", 1)[0]
            if name in added[t]:
                continue
            d = defaults.get(f"{t}.{name}")
            cols.append(f"  {c}" + (f" default {d}" if d else ""))
        kept_cols[t] = {c.split()[0] for c in cols}
        pk = PK.get(t, "(id)")
        out.append(f"create table public.{t} (\n" + ",\n".join(cols) + f",\n  primary key {pk}\n);")
    order = ["companies", "memberships", "invitations", "cars", "customers", "rentals", "car_insurances"]
    for line in sorted(CONS.splitlines(), key=lambda l: "FOREIGN KEY" in l):  # unique keys before the foreign keys using them
        t, rest = line.split(" ", 1)
        name, d = rest.split(": ", 1)
        if name.lower() in mig:
            continue  # created (or re-created) by a migration
        refcols = re.findall(r"\((\w+)", d)
        out.append(f"alter table public.{t} add constraint {name} {d};")
    out.append(ORIGINAL_FUNCTIONS)
    sql = "\n".join(out) + "\n"
    (R / "tests/db/local/00_base.sql").write_text(sql, encoding="utf8")
    print({t: sorted(a) for t, a in added.items() if a})


if __name__ == "__main__":
    main()
