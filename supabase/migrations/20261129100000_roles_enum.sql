-- New company roles. Enum values must be committed before use, so this is its own migration.
-- Existing 'staff' is kept for backward compatibility (treated like a receptionist).
alter type public.member_role add value if not exists 'manager';
alter type public.member_role add value if not exists 'accountant';
alter type public.member_role add value if not exists 'receptionist';
alter type public.member_role add value if not exists 'maintenance';
