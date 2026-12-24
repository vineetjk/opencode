# Desktop app

RockyCode Desktop is a chat app for your projects, in the style of the Claude desktop app. Pick a project folder,
describe what you want, and RockyCode reads, edits and runs things in that folder while you watch.

## Open it

- **Windows:** Start menu > **RockyCode** (installed by the MSI or `install.ps1`, next to `rockycode.exe`).
- **Ubuntu and Debian:** the app menu's **RockyCode** entry, or run `rockycode-desktop`.

It starts the installed `rockycode` command in the background as its local server, so it uses the same endpoints,
keys, models, network allowlist, web mode and permission rules as the terminal UI and the VS Code extension. There is
no second set of settings.

## Work in a folder

1. On **Home**, choose **Add project** (`Ctrl+O`) and pick a folder. Recent projects and their sessions are listed on
   Home, newest first.
2. Choose **New session** and type your request. Use `@` to point at files and `/` for commands.
3. Answers stream in as they are written. Switch sessions in the sidebar or the tabs; each project keeps its history.

## Review changes and approve steps

- File edits appear as diffs in the chat. Open the review panel to see every change in the session side by side.
- When an agent wants to run a command or edit a file and your permission rules say to ask, the composer shows the
  request with **Deny** and **Allow always**; the arrow beside **Allow always** has the other choices.
- Attach pictures with the **+** button or by pasting them. With a text-only model, the picture is described by the
  model you chose in Setup > Models (see [Images and vision models](./images)).

## Models and settings

- The model picker under the message box lists the models from your endpoints.
- **Help > RockyCode Setup...**, the Home page's **RockyCode Setup** link or the `/setup` command opens RockyCode Setup,
  where you change endpoints, models, the network allowlist, web mode and permissions.
- Settings inside the app cover its own look and behaviour: theme, font size, shortcuts and notifications.

## Privacy

The app makes no outside connections of its own. Its requests go only to this computer, private addresses, internal
names and the hosts on your allowlist, like the CLI's [network guard](../admin/network-guard). It never checks for
updates; new versions come with your installer. Its own settings and window state are kept in a `rockycode-desktop`
folder in your user profile.
