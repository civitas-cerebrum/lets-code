# Updating

```bash
npx @civitas-cerebrum/lets-code@latest update   # the latest release, from npm
lets-code update             # the same, from the installed command
lets-code update --snapshot  # the latest commit on main
lets-code upgrade            # the same as update, under the other name
lets-code --version          # what you have: a release, main-<commit>, or dev
```

`lets-code update`: an npm install is updated with `npm install -g`. A
copied script (what setup and `install` put into `~/.local/bin` or
`/usr/local/bin`) is replaced in place: the release tarball is checked
against the registry's sha512, a snapshot is pinned to the commit it was
read at, and the download must parse as bash before it replaces the old
file. A git checkout is left to `git pull`. Extensions and themes are
rewritten on the next launch.

`npx ...@latest update` runs the new release from npx's cache, and that
release updates the command you have, not npx's copy:

| the `lets-code` on your PATH | what happens |
| --- | --- |
| a copied script | replaced where it is by the release npx fetched (npm checked the download; no second one is made) |
| an npm global install | `npm install -g @civitas-cerebrum/lets-code@<that version>` |
| a git checkout | refused: `git pull` |
| none | installed, as `npx @civitas-cerebrum/lets-code install` does |
| Windows | always `npm install -g` (the `.cmd` and `.ps1` shims are npm's) |

It says `already up to date` when the versions are equal. `install` decides
by the same table. `npx ... update --snapshot` puts the latest main over the
installed command.

Each update is recorded with what it changed (see
[About and what's new](about.md#about-and-whats-new)): `lets-code about --new`.
