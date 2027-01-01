# Poa for GNOME

> [!WARNING]
> This app is fully vibe-coded and made for my very specific use case. You have been warned.

Your list, one click away in the top bar, and a small app for all your other notes. The desktop companion
of [Poa](https://github.com/firkowski/poa-notes), an Android notes app that keeps notes as plain Markdown
files in a folder you choose.

<p><img src="docs/dropdown.png" width="340" alt="A shopping list that drops down from the GNOME top bar">
<img src="docs/app.png" width="640" alt="The Poa Notes app with a list of notes and an editor"></p>

- **Tick, add and delete** right in the menu. After Enter, the next item can be typed straight away.
- **Switch notes** with the button next to the settings.
- **All notes in one app:** search, write, rename and delete. Everything is saved while you type.
- **Always up to date:** changes from Syncthing, Obsidian or any other editor appear by themselves.
- **Made for syncing:** if a note changes on two devices at once, both changes are kept. If they touch
  the same line, the other version goes into a copy.
- **Private:** no account and no internet access. It only reads the folder you pick.

## Install

Needs GNOME 46 to 51, and your notes in a folder on this computer, for example one that Syncthing shares
with your phone.

1. Download `poa-notes-desktop-….zip` from [Releases](../../releases) and unpack it.
2. Open a terminal in the unpacked folder and run:

   ```bash
   ./install.sh
   ```

3. Open **Poa Notes** from your apps and choose your notes folder.
4. Open the note you want in the top bar and pick **Show in Top Bar** from its menu.
5. Log out and in again. GNOME only finds new extensions at login.

To update, do the same with the newer version. To remove Poa, run `./install.sh --remove`.

## Good to know

- New items go below the last open task, so finished ones can stay at the end of the note.
- Deleting a task in the menu also deletes what is indented below it. **Undo** brings everything back.
- Clicking the title in the top bar opens the whole note in the app.
- Deleted notes go to the `.trash` folder inside your notes folder, where Obsidian puts them too.
- In the app, click an underlined web link to open it in your browser.
- Very long notes are cut off after 250 lines in the menu.

### Shortcuts in the app

| Keys | |
| --- | --- |
| Ctrl+N | New note |
| Ctrl+F | Search |
| Ctrl+Enter, or a click on the box | Tick, or turn a line into a task |
| Tab, Shift+Tab | Make a list item a subtask of the one above, and back |
| Ctrl+B, Ctrl+I | Bold, italic |
| Ctrl+Z, Ctrl+Shift+Z | Undo, redo |
| F2 | Rename |

## Development

The code is plain JavaScript for GJS, so there is nothing to compile. `core/` doesn't depend on GNOME and
is ported from the Android app.

```bash
./install.sh               # install from the source code
npm test                   # core
gjs -m tests/files.js      # reading and writing files
gjs -m tests/notes.js      # what the app does with files
tests/shell/run.sh         # the menu, in a real GNOME Shell without a screen
tests/shell/run.sh app.js  # the app, likewise
```

The last two also need `python3-dbusmock`. They use their own settings and leave your session alone.

## License

[GNU GPL v3](LICENSE)
