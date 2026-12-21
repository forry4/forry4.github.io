# Database backups

Every day the private repo `forry4/forrestgames-backups` collects an encrypted copy of the whole
database and keeps it as a release: the last 14 days, plus the first of each month for a year.
Sign-in sessions are left out, so after a restore everyone signs in again.

**The private key is the only way to open one.** It is not on any server and not in any repo. If it
is lost, every existing backup is unreadable: make a new pair (below) and take a new backup.

## Restore

1. Download `site.db.gz.cms` from the release you want.
2. Open it into a new SQLite file (needs `openssl`; on Windows run it from Git Bash):

   ```
   python -m core.backup restore site.db.gz.cms backup-private-key.pem restored.db
   ```

   It checks the file and prints how many rows each table has.
3. To look around first, run the site on it locally: set `SITE_DB_PATH` to `restored.db`.
4. To put it live, import it as a NEW Turso database, then point Render's `TURSO_DATABASE_URL` and
   `TURSO_AUTH_TOKEN` at it. The old database stays as it was.

   ```
   turso db create forrestgames-restored --from-file restored.db
   ```

## A new key

```
openssl req -x509 -newkey rsa:4096 -nodes -sha256 -days 36500 -subj "/CN=Forrest Games backup" -keyout backup-private-key.pem -out backup_public.pem
```

Commit `backup_public.pem` as `core/backup_public.pem`. Never commit the private one.
