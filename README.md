# Poa for GNOME

Your list, one click away in the top bar. The desktop companion of
[Poa](https://github.com/firkowski/poa-notes), an Android notes app that keeps notes as plain Markdown
files in a folder you choose.

<p><img src="docs/dropdown.png" width="340" alt="A shopping list that drops down from the GNOME top bar"></p>

- **Tick and add** right in the menu. After Enter, the next item can be typed straight away.
- **Always up to date:** changes from Syncthing, Obsidian or any other editor appear by themselves.
- **Made for syncing:** if the file changes while you tick something, both changes are kept.
- **Private:** no account and no internet access. It only reads the folder you pick.

## Install

Needs GNOME 46 to 51, and your notes in a folder on this computer, for example one that Syncthing shares
with your phone.

1. Download `poa-notes-desktop-….zip` from [Releases](../../releases) and unpack it.
2. Open a terminal in the unpacked folder and run:

   ```bash
   ./install.sh
   ```

3. Log out and in again. GNOME only finds new extensions at login.
4. Click the new icon in the top bar, then **Open Settings**, and choose your folder and a list.

To update, do the same with the newer version. To remove Poa, run `./install.sh --remove`.

## Good to know

- New items go below the last open task, so finished ones can stay at the end of the note.
- Clicking the title opens the whole note in your usual app for Markdown files.
- Very long notes are cut off after 250 lines in the menu.

## Development

The code is plain JavaScript for GJS, so there is nothing to compile. `core/` doesn't depend on GNOME and
is ported from the Android app.

```bash
./install.sh               # install from the source code
npm test                   # core
gjs -m tests/files.js      # reading and writing files
tests/shell/run.sh         # the menu, in a real GNOME Shell without a screen
```

The last one also needs `python3-dbusmock`. It uses its own settings and leaves your session alone.

## License

[GNU GPL v3](LICENSE)
