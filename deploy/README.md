# Run it on a home server

## Start it
Make a folder, put `compose.yaml` from here in it, then from that folder:

    mkdir data && sudo chown 1000:1000 data
    sudo docker compose up -d
    sudo docker compose exec sheets node server.js set-password

Nothing opens until a password is set. Run the second command again to change it; that logs every device out.

Then choose who can reach it:

    sudo tailscale funnel --bg 3000        anyone with the address, from any device (they still need the password)
    sudo tailscale serve --bg 3000         only devices on your Tailscale network

Either one prints an https://....ts.net address. Running one replaces the other.

## Your data
Everything is in `data/`:

- `data/sheets/` is a readable copy: one .csv per sheet and one .md per text file, plus Help.md, updated a moment after each change. The server overwrites edits made here.
- `data/backups/` has one exact backup a day for the last 30 days. Open one in the app with Menu > Files and backup.
- `data/store/` is what the app itself uses. Don't edit it.

Back up the `data/` folder to another drive or computer. The daily backups are on the same disk.

## Security
- The address is public with Funnel. Expect strangers and bots to find the login page, because certificate names are listed publicly.
- The password is the only thing protecting your data, so make it long and don't reuse it. Only a hash of it is stored.
- Wrong guesses are slowed down per address and written to the log.
- A device stays logged in for 180 days. Menu > Log out also removes its copy of the data.
- Lost a phone? Set a new password. That logs it out, but can't erase the copy already on it.
- Keep the server updated: sudo apt update && sudo apt upgrade, and let this one update itself (below).

To take it off the internet: `sudo tailscale funnel reset`

## Everyday commands
    sudo docker compose logs -f            see what it's doing
    sudo docker compose restart            restart it
    sudo docker compose down               stop it (data stays)
    sudo docker compose up -d              start it

## Updates
GitHub tests each change and then builds a new image. To fetch the newest one:

    sudo docker compose pull && sudo docker compose up -d

To do that every night at 4:15, run `sudo crontab -e` and add this line, with your own folder:

    15 4 * * * cd /home/you/nested-tracker && docker compose pull -q && docker compose up -d && docker image prune -f

Your password and data are kept. To go back to an earlier version, replace `latest` in `compose.yaml` with the first 12 characters of an older commit.
If the log says EACCES or permission denied: `sudo chown -R 1000:1000 data`
