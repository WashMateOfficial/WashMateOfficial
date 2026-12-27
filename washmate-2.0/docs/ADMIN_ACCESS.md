# WashMate administrator access

## Existing washer review portal

The washer application review portal is available at:

- `/admin/washers`

The signed-in user must have `public.profiles.role = 'admin'`. The customer account page displays the administrator links only after that role is present. The portal and its API independently check the role; hiding a link is not the security boundary.

## Establish the primary administrator

Do not allow a user to promote their own account. Do not grant the role based only on a browser-supplied email or user metadata.

1. Have the owner sign in to the intended WashMate account.
2. In the Supabase dashboard for the correct WashMate project, open Authentication → Users and verify the exact owner login email and user UUID.
3. Confirm the UUID belongs to the owner's account. Do not rely on display name alone.
4. In the SQL editor, promote only that verified UUID:

```sql
update public.profiles
set role = 'admin', updated_at = now()
where id = 'PASTE_THE_VERIFIED_OWNER_AUTH_USER_UUID'::uuid;
```

5. Confirm exactly one row was updated. Then sign out and back in and open `/admin/washers`.

The profile table restricts ordinary authenticated users from updating the `role` column. This is an owner-controlled administrative operation and must be performed only after identity verification.

## Adding another administrator

Only the primary owner should authorize additional administrators. Verify the person's identity and intended account first, then update that account's verified UUID to `admin` using the same controlled process. Keep the list of administrators small and remove access promptly when it is no longer needed.

## Important

- Never set `role = 'admin'` for all users or from client-side code.
- Never expose the Supabase service-role key in the browser.
- Do not grant admin access through signup metadata, query parameters, or an unverified email string.
- This setup document does not grant anyone access by itself.
