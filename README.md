# orca-azure-devops

An [Orca](https://github.com/stablyai/orca) panel that shows an Azure Boards board beside your agents: one band per column of the board, your work items and the team's, moving an item from column to column, reading and writing its comments, and handing it to an agent.

Orca reads pull requests from Azure DevOps but not its work items, and a plugin cannot add a source to Orca's own Tasks view. This panel fills the gap in the right sidebar.

## What you see

| Part | Content |
|---|---|
| **Head** | The team and the board shown; pick another board of the team, or another organization, project or team. The team's current sprint, when one runs. |
| **Tabs** | **Me**, **Team** (everyone else, and nobody) and **All**, each with its count over the whole board. |
| **Columns** | One band per column, built from the board's own definition, so any process and any column layout show as they are. Empty columns, the first one (the backlog) and the last one start folded. The last column keeps the items that reached it within 14 days, as a board does. |
| **Rows** | Type, title, number, area, how many comments, how long since it changed, who has it. A column loads 20 rows at a time. |
| **A row unfolded** | Where the item stands on the board, a list to move it to another column, a link to open it in Azure DevOps in Orca's browser, its first fields, and a button to its details. |
| **The details of an item** | All its short fields that hold something, those your team added first, then its comments, newest first, and a box to write one. |
| **The robot on a row or a comment** | Hands the item to an agent, as a whole or from that comment. Once handed over, the row or the comment names the agent or the workspace it went to, and a press on that name shows it. |
| **Status bar** | The organization and project, when the board was read, and a button to read it again. While the panel is open it reads the board again every three minutes. |

The panel takes the colours of your Orca theme, and speaks French when Orca does.

Moving an item sets the board's column and the state that column takes for the item's type. A column that takes no item of that type is greyed out. If the item changed meanwhile, the move is refused rather than overwriting the change.

## Comments

A comment is written in Markdown and published in your name. Type `@` and the start of a name to mention someone: arrows and Enter pick, Ctrl + Enter publishes. Azure DevOps has no threads on work items, so **Reply** starts a comment that mentions the author. What you typed is kept when you go back to the board, until the panel closes.

Only people your organization already knows are offered. Pictures show as links, which open in Orca's browser: the panel loads nothing from the network.

## Handing an item to an agent

The menu offers the agents open in the focused workspace, a new agent there, and a new workspace of one of your Git projects, named after the item, with an agent started in it. An agent that waits for your answer is refused: it would take the prompt as that answer.

The agent gets the item's number, title, link and board, and is told to read its description, its acceptance criteria and its comments first. It reads them itself, so it needs its own access to Azure DevOps, such as its MCP server or the Azure CLI. Handing an item over changes nothing in Azure DevOps; with the mod below, Claude then moves the card as it works.

From a comment, the agent is also told to do what that comment asks, then to draft a reply and show it to you before publishing it.

The panel remembers where an item went until it reaches the last column or leaves the board.

## Letting Claude move the card

This repository also holds a Claude Code mod, `azure-boards`. In a session launched from the panel, it gives Claude a `move_card` tool and asks it to keep the card in the column where the work stands. Other sessions are left as they are.

- Claude reads the board's columns with the description your team gave each one in Azure Boards (its definition of done), and goes by them. Without a description, it goes by the column's name and place.
- It may use every column. It brings the card to the last one only once it has seen the deployment to production succeed.
- When someone else moved the card meanwhile, nothing moves: Claude is told where it is now, and decides again.
- When Azure DevOps refuses a move, because of a rule of your process for instance, Claude tells you why.

An open panel shows each move at once.

The mod signs in with the Azure CLI only: the token typed in the panel stays in Orca. Claude Code may ask you before a move, unless you allow `mcp__azure-boards__move_card` in your permissions.

## Requirements

- Orca 1.4.321 or later, on Linux or Windows.
- Access to an Azure DevOps organization, through one of:
  - the [Azure CLI](https://learn.microsoft.com/cli/azure/install-azure-cli), signed in with `az login`;
  - a [personal access token](https://learn.microsoft.com/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate) with the **Work Items (Read & write)** scope, typed in the panel. Orca keeps it in its encrypted secrets, which needs a system keyring.
- For the mod: Claude Code with mods support, and the Azure CLI signed in.

## Install

```bash
orca-ide plugin install https://github.com/phvn-orga/orca-azure-devops --ref main
```

`--ref main` lets `orca-ide plugin update` follow new versions. Orca asks you to approve what the plugin may do, and asks again when an update needs more. On Windows the CLI is `orca`.

Open the **Azure Boards** panel in the right sidebar, then pick the organization, project and team.

To let Claude move the cards, install the mod too, then start new sessions:

```bash
claude plugin marketplace add https://github.com/phvn-orga/orca-azure-devops.git
claude plugin install azure-boards@orca-azure-devops
```

## How it reads the board

The worker asks the Azure CLI for a token when it needs one (`az account get-access-token`), keeps it in memory only, and falls back to the saved personal access token. Neither is logged nor sent to the panel.

For the board shown, it reads the board's columns, the team's area and backlog iteration, then one WIQL query per column, which returns ids only. Rows are read as the panel opens columns, 200 at most per call, and kept until the next fresh read. The fields shown come from the form of each work item type.

A session that moved a card tells the worker over a local address, `127.0.0.1` on a free port, with a token kept in `~/.cache/orca-azure-boards/api.json`, which only you can read. The request says nothing but "read the board again".

The search for people uses the call the web portal makes, which Azure DevOps does not document.

## Develop

The panel and the worker are TypeScript that Orca loads without a build step; so is the mod, in `plugin/`, for Claude Code.

```bash
orca-ide plugin types .          # Orca's typings, in .orca/types
orca-ide plugin test .           # the panel's tests; plugin/tests fails there, it is the mod's
claude plugin test plugin        # the mod's tests
claude --plugin-dir plugin       # a session with this folder's mod
orca-ide plugin dev load .       # load this folder into Orca
node tests/harness.mjs           # the panel in a browser, on invented data: http://127.0.0.1:4871/
```

The harness takes `theme` (dark, light), `lang` (en, fr), `width`, `scene` (board, setup, signin, problem, nocomments) and `slow` in its address.

Without Orca installed, as in the CI, `node scripts/test-orca.mjs <a checkout of stablyai/orca>` writes the typings and runs the tests from Orca's repository.

## License

MIT. Geist is under the SIL Open Font License (`assets/Geist-OFL.txt`); the icons are [Lucide](https://lucide.dev)'s, under the ISC license.
