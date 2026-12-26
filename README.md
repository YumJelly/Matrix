# Matrix

*do they know?*

**English** | [繁體中文](README.zh-TW.md)

Turn the work of your AI agents into a city.

![The city by day](docs/en/city-day.jpg)

| At night | Click a building: its agents and subagents, and a box to hand out a task |
| --- | --- |
| ![The city at night](docs/en/city-night.jpg) | ![Building panel](docs/en/building-panel.jpg) |

The screenshots use the sample data from `npm run demo`, not real projects.

- The **city** is all of your projects, growing outward ring by ring from **City Hall** in the centre.
- Each **project** is a building. Depending on its size it is a shophouse, an apartment block, an office tower or a skyscraper, and together they form the skyline.
- Each **agent** (one session of Claude Code, Codex CLI, Gemini CLI or any agent you connect) is a resident who lives by its real state: working, strolling, resting, going home to sleep at night.
- The streets are normally empty of traffic. A car appears only when a resident drives to City Hall to see you.
- **You are the mayor.** When an agent needs permission it walks to City Hall and waits; you approve or deny on screen.
- **Residents with a problem come to you too**: an agent that asked you a question and is waiting (a yellow "?" above its head), or stopped on an error (a red "!"), walks to City Hall. Click City Hall to see who is waiting. Once you reply it goes back to work.
- Click a building for the project, click a resident to see which agent it is and its full conversation.
- **Hand out tasks from the city**: send a new Claude Code resident into a building, or continue a resident's conversation.
- **Subagents** started by an agent are residents too: smaller figures near their parent's building.

Matrix reads the session logs already on your machine. It does not modify your projects.

## Start

Requires Node.js 18 or later. There are no dependencies.

```bash
npm start
```

Then open <http://127.0.0.1:4317>.

To look around without any session logs, use the demo data:

```bash
npm run demo
```

## Controls

| Action | Effect |
|---|---|
| Drag | Pan |
| Scroll | Zoom |
| `Q` / `E`, or ⟲ ⟳ | Rotate the map 90° around City Hall, so a tall building never hides another for good |
| Click a building | Project details and the agents living there |
| Click a resident | Agent platform, model, state and conversation, with a box below to tell it what to do next |
| ⤢ at the top right of the panel | Expand the panel to nearly full screen; click again to shrink it |
| Drag the bar at the top of a panel | Move the mayor's desk or the panel anywhere on screen. Double-click the bar to put it back at its original place and size |
| Drag the bottom-right corner of a panel | Resize the panel. Position and size are remembered |
| Click City Hall | City overview, connected platforms, residents at work |
| "Time" button | Auto (follows your clock) / day / night |
| "Backdrop" button | Green code rain (default) / sky. The choice is remembered in this browser |
| "中文" / "English" button | Switch the interface language |

## Supported agents

| Platform | How it connects | Status |
|---|---|---|
| Claude Code | Reads `~/.claude/projects` | Tested against real sessions |
| Codex CLI | Reads `~/.codex/sessions` | Tested against sample files only (see note) |
| Gemini CLI | Reads `~/.gemini/tmp/*/chats` | Tested against sample files only (see note) |
| Anything else | Sends events to `POST /api/ingest` | Tested |

Sessions from different platforms that work in the same folder live in the same building. Each resident wears a cap in its platform's colour.

> **Note on Codex and Gemini.** Neither tool publishes a specification for its session files, and the formats change between versions. The readers here follow community descriptions of those formats and were checked with hand-written sample files, not with files produced by the real tools. They skip anything they do not understand instead of failing, so the worst case is a missing title or message. If something looks wrong with your version, please open an issue.

### Connect any other agent

Any program that can make an HTTP request can put a resident in the city. Send one event per message or tool call:

```bash
curl -X POST http://127.0.0.1:4317/api/ingest \
  -H "Content-Type: application/json" \
  -d '{"source":"my-agent","sessionId":"run-1","project":"inventory-bot","model":"local-llm","role":"user","text":"Count the stock"}'
```

| Field | Required | Meaning |
|---|---|---|
| `source` | yes | Name of the platform, shown on the resident |
| `sessionId` | yes | One resident per session id |
| `project` or `cwd` | no | Which building. `cwd` (a folder path) merges with other platforms working in that folder |
| `title` | no | Session title |
| `model` | no | Model name |
| `role` | no | `user` or `assistant` |
| `text` | no | Message text |
| `tool` | no | `{"name": "...", "summary": "..."}` for a tool call |

Events are stored in `~/.matrix/ingest`.

To add a reader for another tool's log files, add a file in `server/providers/` that exports `id`, `label`, `scan()` and `read()`, and list it in `server/city.js`. `claude.js` is the reference.

## City rules

**Building names.** A building is named after its folder. If the folder name is machine-generated (for example `scratch-2026-10-24-ee7320`), the building is named after its latest conversation instead. Two folders with the same name get their parent folder appended. To choose a name yourself, click the building and press the pencil next to its name (Enter saves, Esc cancels, an empty name goes back to the automatic one); your names are kept in `~/.matrix/names.json`.

**Demolishing.** When a project is finished, click its building and press **Demolish this building** (it asks once more before doing it). This only removes the building from the city: no conversation is deleted and nothing in the project changes. The lot stays empty and the other buildings stay where they are; the next new project is built on the empty lot. A demolished building comes back on its own when its project becomes active again, and you can rebuild it by hand from the City Hall panel. When you press demolish, a crew (bulldozer, crane, truck) drives from City Hall to the building, takes it down floor by floor from the top, loads the rubble and drives back.

**Looking inside.** Click a building: the top of its panel is a floor plan of the office inside. Every main agent has a private office. The subagents they sent out share the large open office below: those at work sit typing at their desks, the others sit at the meeting table and now and then change chairs. Click an office or a person to open that conversation.

**When nobody is working.** A building where nobody works keeps its lights off. An agent with nothing to do slacks off at its own front door: in a deck chair with a drink, dozing, on its phone, or keeping a ball up.

**The chiefs.** A row of faces at the top of the mayor's desk, one per connected platform, shows how many agents it has and how many are working. Click a face to use a picture of your own (it is shrunk in the browser, then kept on the host in `~/.matrix/chiefs/`, so every connected device sees the same faces; a LAN device needs control before it can change one); the × in the corner brings the default back.

**More work, more money, a better building.** The building comes from a score: total log size in MB plus half the number of sessions. Click a building to see the "wealth" its project has built up.

| Score | What stands on the lot |
|---|---|
| under 0.6 | A shack, with grass and trees around it |
| 0.6 to 2 | A cottage with a pitched roof |
| 2 to 8 | Three or four houses |
| 8 to 20 | A shopping street: shops and homes of two or three floors |
| 20 to 60 | An apartment block (5 to 10 floors) with shops in front |
| 60 to 150 | An office tower, with flats and shops beside it |
| 150 and up | A skyscraper (three setbacks and a pointed roof; the crown glows at night), with flats and shops beside it |

A lot holds more than one building: the bigger the project, the taller the main building and the more buildings around it.

**A project left alone for too long gets shabby.** After 14 days with no activity the building looks worn: dirty walls, some broken windows, weeds at the foot of the wall, hardly any lights at night. After 60 days it is derelict: windows boarded up and no lights at all. As soon as the project sees new work, the building is restored.

A project always gets the same building: colour, setbacks and roof are derived from its identity. A building with an agent at work has more lit windows, and they flicker.

**Placement** follows the order in which projects first appeared; older ones are closer to City Hall. An axis in front of City Hall (a plaza, then lawn) is kept clear.

**Resident state** comes from when the session was last written to:

| Since last activity | State | Behaviour |
|---|---|---|
| under 90 seconds | Working | Goes indoors to work, and the building's lights are on. Click the building to look inside |
| under 30 minutes | Idle | Strolls the nearby streets |
| under 24 hours | Resting | Stays close to home |
| over 24 hours | Asleep | Not on the street, but listed in the building panel |

At night, residents who are not working go home to sleep and "Zz" appears by the building.

## Enable mayor approval

**Tasks sent from Matrix need no setup.** Matrix passes the approval hook to each task for that run only, so when the agent needs permission the request appears on the mayor's desk and runs only after you click Approve; denied, or not decided within ten minutes, it does not run. The permission mode is not loosened and nothing is allowed automatically.

The setup below is for **conversations you open yourself in a terminal or the desktop app**, if you want their permission requests on the desk too.

For Claude Code, Matrix receives permission requests through the `PermissionRequest` hook. Add this to `~/.claude/settings.json` (or a project's `.claude/settings.json`), with the path to where you put this repository:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "node \"C:/path/to/matrix/hooks/matrix-approve.js\"",
            "timeout": 600
          }
        ]
      }
    ]
  }
}
```

From then on, when an agent needs permission:

1. The request appears on the Mayor's desk and the resident walks to City Hall.
2. You press **Approve** or **Deny**, and the decision goes back to Claude Code.
3. If Matrix is not running, or you do not decide within ten minutes, Claude Code shows its own permission dialog as usual. Nothing gets stuck.

> The hook was verified with the real `claude` command in non-interactive mode (the way tasks are sent), for both approve and deny. Interactive mode (a conversation in a terminal or the desktop app) has not been verified.

Other platforms can use the same desk: `POST /api/hook/permission` with `{"session_id", "cwd", "tool_name", "tool_input"}`. The response is held until you decide and is `{"decision": "allow" | "deny" | "pass", "message"}`.

## Send tasks to agents

You can tell agents what to do from the city. Claude Code is supported for now:

- **Send a new resident**: click a building and write the task under "Hand out a new task". Matrix starts a new Claude Code session in that project's folder.
- **Continue a conversation**: click a resident and type below its conversation; the same session is resumed. You cannot send to a resident that is working, so two runs never write to the same conversation.
- Progress and results appear under "Your requests" on the mayor's desk, with a Stop button. Up to 3 tasks run at once, each for at most 30 minutes.

Things to know first:

- The `claude` command must be installed on this computer and **signed in itself** (run `claude` in a terminal and use `/login`). Being signed in to the desktop app is not enough.
- Matrix starts the agent with `claude -p`. **The permission mode is Claude Code's default; Matrix never loosens it.** Actions that need permission (editing files, running commands) go through the usual approval: with mayor approval enabled (below) the request arrives on the mayor's desk; without it the action is simply blocked, and the task card shows how many actions were blocked.
- By default tasks can only be sent from the computer that runs Matrix. A device connected over the local network must first ask for control and be allowed on this computer (see "Let a device on your network take control" below).
- The conversation view renders the Markdown in an agent's replies (headings, bold, lists, tables, code blocks, links).
- When a task is sent to an existing conversation, its resident runs to City Hall for the new paper (one already waiting there just takes it) and runs home with it to start working.
- **Pictures**: paste a screenshot into the box, or press "Picture" to pick files, up to 4 at a time. They are shrunk in the browser before they are sent.
- **Choices**: when the agent needs you to pick, the options become buttons; one click answers. Only the newest question can be answered.
- **Slash commands**: the ones the agent itself reports it can run (skills, custom commands, `/compact`, `/context` ...) are sent as they are, and typing `/` lists them. Terminal-only ones (`/permissions`, `/login`, `/model`, `/clear` ...) are refused with what to do instead: permissions are decided on the mayor's desk, and to start over you send the building a new task. To switch model use the model menu under the box.
- **Model**: the menu under the box picks the model for this task (`opus`, `sonnet`, `haiku`, or the agent's own default); the choice is remembered in this browser. Set `MATRIX_MODELS` at startup to list more.
- **Sending a resident home**: a resident waiting for you at City Hall (it asked something, or stopped on an error) leaves when you press "Send home" in the City Hall list or on its conversation panel; it comes back if it asks something new. One waiting for an approval cannot be sent home: approve or deny it. A question nobody answers for 6 hours sends the resident home by itself.
- Tasks go out through the `claude` command on this computer, on whatever account and plan that command is signed in to; Matrix itself carries no API key. If the command is not signed in, or its sign-in expired, the task fails and the task box says why; run `claude` in a terminal, sign in with `/login`, and try again. Signing in to the desktop app does not sign in the command.
- A building whose folder is not on this computer cannot be given tasks or replies, and its panel says why. The usual cases are a conversation that worked on another machine over SSH, or a temporary folder that has since been deleted.
- A subagent cannot be given tasks directly; send the task to the agent that started it. Codex CLI and Gemini CLI residents can be watched but not given tasks yet.

> This feature was verified end to end with a signed-in `claude` command: sending a task, the permission request reaching the desk, and the agent finishing the work after approval.

## Privacy and security

- By default the server binds to `127.0.0.1` only and rejects requests coming from other websites.
- Matrix itself only reads session logs. When you send a task, the log is written by Claude Code, not by Matrix.
- Matrix sends nothing anywhere. When you send a task, Claude Code connects the way it normally does.
- Conversations can contain secrets. Mind this before sharing your screen or a screenshot.

## Let other devices on your network watch

By default only this computer can see the city. To let a phone or another computer on the same local network watch too, start with:

```
npm run lan
```

It prints the address for other devices (for example `http://192.168.1.20:4317`) and a password. The password is regenerated on every start; set the `MATRIX_PASSWORD` environment variable to keep one.

- Other devices are view-only by default. To let one act, see the next section.
- Only private-network addresses are opened (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`). If the computer also has a public IP, that side stays closed.
- The connection is not encrypted, so the password and the conversations travel in plain text. Use it only on a network you trust, never on public Wi-Fi.
- With "Remember this device" ticked at login (the default), that browser on that device never needs the password again, even after a restart or a password change. Remembered devices are listed in `~/.matrix/devices.json`; delete that file and restart to revoke them all. Clearing the browser's cookies also makes the device forgotten.
- Five wrong passwords in a row lock that device out for 5 minutes.
- On Windows the firewall may ask the first time; allow "Private networks" or other devices cannot connect.

### Let a device on your network take control

A LAN device is view-only after it logs in. To let it act as well:

1. On that device, press "Request control" at the top of the page.
2. On the computer that runs Matrix, a card appears on the mayor's desk with the device's IP and browser. Press "Allow" or "Deny". **Only this computer can make that decision**; a LAN device cannot allow itself or anyone else.
3. Once allowed, the device can hand out tasks, stop tasks, rename, demolish and rebuild, and **approve or deny agents' permission requests**.

- While any device has control, two small islands appear outside the city, each with a bridge that carries the street across: an **airport** and a **station**. With the map unturned they are behind the city (top left and top right of the view), and they turn with the map. Commands from that device arrive there, with a label saying what kind of command it is: new tasks and stopping a task come by train, renaming, demolishing and approvals come by plane. Both islands disappear when control is taken back.
- When a LAN device demolishes a building, the crew sets off from the airport after the plane has landed and drives over the bridge to pull the building down, then drives back to the airport.
- You can press "Take control back" on the mayor's desk at any time. Grants are kept in memory only: restarting Matrix withdraws them all, and devices must ask again.
- Think before you allow: a device with control can approve agents editing files and running commands on your behalf. The connection is not encrypted, so someone able to eavesdrop on the same network could reuse that device's login. Do this only on a network you trust, for a device you trust.

## Configuration

| Environment variable | Default | Purpose |
|---|---|---|
| `MATRIX_PORT` | `4317` | Server port (the hook script reads it too) |
| `MATRIX_HOME` | `~/.matrix` | Matrix's own data: building names, demolished buildings, lot assignments, ingested events |
| `MATRIX_CLAUDE_DIR` | `~/.claude/projects` | Claude Code session logs |
| `CODEX_HOME` | `~/.codex` | Codex CLI home |
| `GEMINI_HOME` | `~/.gemini` | Gemini CLI home |
| `MATRIX_DEMO` | unset | Set to `1` for demo data |
| `MATRIX_CLAUDE_BIN` | `claude` | Command used to start Claude Code when you send a task |
| `MATRIX_PERMISSION_MODE` | `ask` | How much a task may do without asking: `ask` (everything goes to the desk), `acceptEdits` (file edits go ahead), `auto` (Claude Code's own safety check decides). Set only by the host at startup; neither the page nor a LAN device can change it, and modes that skip checks are not accepted |
| `MATRIX_MODELS` | (empty) | Extra models to list in the model menu, comma separated (for example full model IDs) |
| `MATRIX_LAN` | unset | Set to `1` for LAN mode (same as `npm run lan`) |
| `MATRIX_PASSWORD` | random on every start | Password for LAN mode |

## Layout

```
server/index.js          Local server, API, approval queue
server/city.js           Groups sessions from all providers into a city
server/providers/        One reader per platform (claude, codex, gemini, ingest)
server/dispatch.js       Sending tasks: starts the agent's CLI and tracks progress
server/demo.js           Demo data
hooks/matrix-approve.js  Claude Code PermissionRequest hook
public/                  The city (Canvas 2D, no image files, no build step)
```

## Not done yet

- "Has a question for you" is worked out from the Claude Code log: the agent used its ask-the-user tool, or its last words end in a question mark. A question that does not end in one is not recognised. Codex CLI and Gemini CLI residents are not checked for this yet.
- Codex CLI and Gemini CLI readers are unverified against real installations (neither tool is installed on the development machine), and tasks cannot be sent to them yet.
- The mayor-approval hook was verified only in the non-interactive mode used for tasks, not in interactive mode.
