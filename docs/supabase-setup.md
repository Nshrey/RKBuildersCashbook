# Putting the Cash Book online with Supabase and Vercel

Supabase holds the data, the logins and the bill photos. Vercel serves the app's screens.
One project serves many firms: each firm has its own projects, and each project its own team
members. A firm never sees another firm's data.
Run the commands from the project folder. They need Node.js 22 or newer.

## 1. Create the Supabase project

1. Sign in at https://supabase.com/dashboard and choose **New project**.
2. Region: **South Asia (Mumbai)**. It can't be changed later.
3. Save the database password somewhere safe. Never put it in the project folder.

## 2. Send the tables, rules and settings

The project ref is the 20-letter code in the project's address.

```
npx supabase login
npx supabase link --project-ref lguzfmprbnuoqdwxubmg
npx supabase db push --remote
npx supabase config push
npx supabase functions deploy team --use-api
```

`config push` shows what will change and asks first. It turns off public sign-up and makes
people give their current password to change it, so don't skip it.

## 3. Make the Super Admin

The Super Admin adds firms in the app. This is needed once; every other login is made in the
app.

1. In the dashboard: **Authentication > Users > Add user > Create new user**. Skip this if
   the person already logs in to the app.
   - Email: their 10-digit phone number followed by `@cashbook.invalid`, for example
     `9876543210@cashbook.invalid`
   - Password: at least 8 characters
   - Tick **Auto Confirm User**
2. In the **SQL Editor**, with the same number:

   ```sql
   select private.make_super_admin('9876543210');
   ```

## Who does what

- **Super Admin:** on the **Firms** screen, adds a firm with its first admin, renames firms,
  switches them on or off, and gives a firm's admin a new password or phone number. Doesn't
  see a firm's entries or money.
- **Firm admin:** does everything inside their own firm: projects, team, entries, approvals.
- **Accountant, manager, staff:** work inside their firm, as before.

Switching a firm off shuts out everyone in it and keeps its data. A phone number belongs to
one person in one firm. Someone who is a firm's admin and also Super Admin uses one login for
both.

## 4. Connect the app

Copy two values from the dashboard (**Connect**, or **Project Settings > API Keys**) into
`src/js/config.js`:

- the project URL, `https://....supabase.co`
- the **publishable** key, `sb_publishable_...`

`appName` in the same file is the name on the login screen and the browser tab. The keys above
are safe to commit. The **secret** key (`sb_secret_...`) is not: it skips every rule.

## 5. Put it on Vercel

1. Push the code to GitHub.
2. At https://vercel.com/new, import the repository and choose **Deploy**. `vercel.json`
   already has the build settings.
3. Open the link on a phone and log in.

Later pushes to the production branch go live by themselves. Changes to the database or the
`team` function don't: run `db push` or `functions deploy` again for those.

## Testing changes

With Docker Desktop running, `npx supabase start` makes a private copy on the computer.
`tools/test-rules.mjs` explains how to run the permission checks against it. Never run them
on the live project.
