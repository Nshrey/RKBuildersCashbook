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

## 3. Add a firm

Do this for the first firm and for every new one.

1. In the dashboard: **Authentication > Users > Add user > Create new user**.
   - Email: the firm admin's 10-digit phone number followed by `@cashbook.invalid`, for
     example `9876543210@cashbook.invalid`
   - Password: at least 8 characters
   - Tick **Auto Confirm User**
2. In the **SQL Editor**, with the firm's name, the same number and the admin's name:

   ```sql
   select private.create_firm('Firm name', '9876543210', 'Admin name');
   ```

That admin adds everyone else in the app, on the Team screen, and can change the firm's name
under Settings. People log in with only their phone number and password. A phone number
belongs to one person in one firm.

To shut a firm out, for example when it stops paying, untick **active** for it in the
**Table Editor > firms**. Its data is kept, and ticking it again brings everything back.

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
