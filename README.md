# polar plate

Bowdoin dining hall menus and ratings. `backend/` is the API (Express, Postgres); `polar-plate-frontend/` is the site (Next.js).

## Run it on your computer
Needs Node 24. In each folder: copy `.env.example` (to `.env` in `backend/`, to `.env.local` in `polar-plate-frontend/`), fill it in, then `npm install` and `npm run dev`.

## Deploy
The site runs on Vercel at `polarplate.me`; the API runs on Heroku at `api.polarplate.me`; the database is on Supabase.

### 1. API on Heroku
```bash
heroku login
heroku create YOUR-APP-NAME
heroku config:set DATABASE_URL='...' SECRET_KEY="$(openssl rand -hex 32)"
git subtree push --prefix backend heroku main   # sends only backend/; repeat for every release
heroku ps:type basic                            # always on; "eco" sleeps
heroku domains:add api.polarplate.me            # prints the DNS target for step 3
heroku certs:auto:enable
```
Run these from the repo's top folder. New migrations: run `npm run db:migrate` in `backend/` before the release.

### 2. Site on Vercel
Import the GitHub repo and set:
- Root Directory: `polar-plate-frontend`
- Environment variable: `NEXT_PUBLIC_API_URL` = `https://api.polarplate.me`
- Settings > Domains: add `polarplate.me` and `www.polarplate.me`

### 3. DNS on Namecheap
Domain List > Manage > Advanced DNS. Delete the GitHub Pages records first (four A records `185.199.x.153`, and `www`).

| Type | Host | Value |
|---|---|---|
| A | `@` | the address Vercel shows |
| CNAME | `www` | the name Vercel shows |
| CNAME | `api` | the `...herokudns.com` name Heroku shows |
